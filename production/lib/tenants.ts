/* Tenant/workspace isolation for the FlowCheck SaaS.

   Every customer-owned record (workflow, run/history, credential,
   billing order, saved workflow) carries tenant_id. Every workspace
   API call resolves the caller's membership first and filters every
   query by that tenant_id, so tampering with an id from another
   workspace returns "not found", never the other customer's data.

   Roles: owner (everything, including billing and member roles),
   admin (manage members/workflows/credentials, no billing),
   member (create/run workflows, view credentials metadata),
   viewer (read-only). */

import { randomUUID } from "node:crypto";
import { nowMs, num, str, type Db } from "./db.js";
import { credentialAad, decryptSecret, encryptSecret, vaultConfigured, type VaultKeys } from "../../server/src/vault.js";
import { validateCredential, type CredentialFields } from "../../server/src/integrations.js";
import type { ConnectorKind } from "../../server/src/runner.js";
import { aiLimitsForPlan, isAllowedGeminiModel, DEFAULT_GEMINI_MODEL, type AiResult } from "../../server/src/gemini.js";

export type Role = "owner" | "admin" | "member" | "viewer";
export const ROLES: Role[] = ["owner", "admin", "member", "viewer"];
export type Permission =
  | "view" | "run_workflow" | "edit_workflow" | "manage_credentials"
  | "manage_members" | "manage_billing" | "delete_workspace";

const PERMISSIONS: Record<Role, Permission[]> = {
  owner: ["view", "run_workflow", "edit_workflow", "manage_credentials", "manage_members", "manage_billing", "delete_workspace"],
  admin: ["view", "run_workflow", "edit_workflow", "manage_credentials", "manage_members"],
  member: ["view", "run_workflow", "edit_workflow"],
  viewer: ["view"],
};
export const can = (role: Role, permission: Permission): boolean =>
  PERMISSIONS[role].includes(permission);

export type Membership = { tenantId: string; tenantName: string; role: Role; personal: boolean };

export const personalTenantId = (userId: string): string => `ten_${userId}`;

/** Create (or fetch) the user's personal workspace and owner grant.
 *  Deterministic id matches the 0005 migration backfill, so code and
 *  migration can both run safely in any order. */
export async function ensurePersonalTenant(db: Db, userId: string, email: string): Promise<Membership> {
  const tenantId = personalTenantId(userId);
  await db.query(
    "INSERT INTO tenants (id, name, owner_user_id, personal, created_at) VALUES (?, ?, ?, 1, ?) ON CONFLICT(id) DO NOTHING",
    [tenantId, email, userId, nowMs()]);
  await db.query(
    "INSERT INTO tenant_members (tenant_id, user_id, email, role, created_at) VALUES (?, ?, ?, 'owner', ?) ON CONFLICT(tenant_id, user_id) DO NOTHING",
    [tenantId, userId, email, nowMs()]);
  return { tenantId, tenantName: email, role: "owner", personal: true };
}

export async function membershipsForUser(db: Db, userId: string): Promise<Membership[]> {
  const rows = await db.query(
    `SELECT m.tenant_id, m.role, t.name, t.personal FROM tenant_members m
     JOIN tenants t ON t.id = m.tenant_id WHERE m.user_id = ? ORDER BY t.personal DESC, t.created_at`,
    [userId]);
  return rows.map((r) => ({
    tenantId: str(r.tenant_id),
    tenantName: str(r.name),
    role: (ROLES as string[]).includes(str(r.role)) ? (str(r.role) as Role) : "viewer",
    personal: num(r.personal) === 1,
  }));
}

/** Resolve which workspace a call acts on. A supplied tenantId the
 *  user is not a member of resolves to null (the API answers 404):
 *  cross-tenant id tampering gets nothing, not even existence. */
export async function resolveMembership(
  db: Db, user: { id: string; email: string }, tenantId?: string | null,
): Promise<Membership | null> {
  let memberships = await membershipsForUser(db, user.id);
  if (!memberships.length) memberships = [await ensurePersonalTenant(db, user.id, user.email)];
  if (tenantId) return memberships.find((m) => m.tenantId === tenantId) ?? null;
  return memberships[0] ?? null;
}

/* Usage limits by plan. Enforced server-side on create/run/connect;
   the dashboard shows the same numbers. Lifetime = Pro limits. */
export type PlanName = "free" | "pro" | "lifetime" | "agency";
export const PLAN_LIMITS: Record<PlanName, {
  workflows: number; runsPerMonth: number; credentials: number; members: number;
  activeSchedules: number; concurrentRuns: number; retentionDays: number;
}> = {
  /* Free, ad-supported: one generous fair-use allowance for everyone.
     Legacy plan names map to the same limits so old rows never lose
     access; limits exist only as abuse protection, never as a paywall. */
  free: { workflows: 100, runsPerMonth: 10000, credentials: 25, members: 10, activeSchedules: 100, concurrentRuns: 20, retentionDays: 365 },
  pro: { workflows: 100, runsPerMonth: 10000, credentials: 25, members: 10, activeSchedules: 100, concurrentRuns: 20, retentionDays: 365 },
  lifetime: { workflows: 100, runsPerMonth: 10000, credentials: 25, members: 10, activeSchedules: 100, concurrentRuns: 20, retentionDays: 365 },
  agency: { workflows: 100, runsPerMonth: 10000, credentials: 25, members: 10, activeSchedules: 100, concurrentRuns: 20, retentionDays: 365 },
};

export type Usage = {
  workflows: number; runsThisMonth: number; credentials: number; members: number;
  aiToday: number; aiThisMonth: number;
  activeSchedules: number; concurrentRuns: number;
};

export async function usageForTenant(db: Db, tenantId: string): Promise<Usage> {
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const count = async (sql: string, params: unknown[]): Promise<number> =>
    num((await db.one(sql, params).catch(() => null))?.n);
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  return {
    workflows: await count("SELECT COUNT(*) AS n FROM customer_workflows WHERE tenant_id = ?", [tenantId]),
    runsThisMonth: await count(
      "SELECT COUNT(*) AS n FROM workflow_runs WHERE tenant_id = ? AND created_at >= ?",
      [tenantId, monthStart.getTime()]),
    /* BYOK LLM keys (Gemini + llm:<provider>) do not consume an
       integration slot; they are model access, not app connectors. */
    credentials: await count("SELECT COUNT(*) AS n FROM integration_credentials WHERE tenant_id = ? AND provider != 'gemini' AND provider NOT LIKE 'llm:%'", [tenantId]),
    members: await count("SELECT COUNT(*) AS n FROM tenant_members WHERE tenant_id = ?", [tenantId]),
    /* Only real Gemini requests consume AI quota; cached answers and
       rules fallbacks are metered in ai_usage but free. */
    aiToday: await count(
      "SELECT COUNT(*) AS n FROM ai_usage WHERE tenant_id = ? AND source = 'gemini' AND cached = 0 AND created_at >= ?",
      [tenantId, dayStart.getTime()]),
    activeSchedules: await count(
      "SELECT COUNT(*) AS n FROM customer_workflows WHERE tenant_id = ? AND archived = 0 AND paused = 0",
      [tenantId]),
    /* Parked jobs are not running: waiting (approval/delay) and
       queued-for-later (quiet hours, available_at in the future)
       must not block new runs, or one overnight quiet-hours job
       would freeze a free workspace (concurrent limit 1) and
       refuse real webhook events until morning. Only due queued
       plus claimed/running jobs count; monthly run caps still
       bound total volume. */
    concurrentRuns: await count(
      `SELECT COUNT(*) AS n FROM dispatch_jobs WHERE tenant_id = ?
       AND (status IN ('claimed','running')
         OR (status = 'queued' AND available_at <= ?))`,
      [tenantId, Date.now()]),
    aiThisMonth: await count(
      "SELECT COUNT(*) AS n FROM ai_usage WHERE tenant_id = ? AND source = 'gemini' AND cached = 0 AND created_at >= ?",
      [tenantId, monthStart.getTime()]),
  };
}

export function limitProblem(
  plan: PlanName, usage: Usage,
  kind: "workflows" | "runsThisMonth" | "credentials" | "members" | "activeSchedules" | "concurrentRuns",
): string | null {
  const limits = PLAN_LIMITS[plan];
  const cap = kind === "runsThisMonth" ? limits.runsPerMonth : limits[kind];
  if (usage[kind] < cap) return null;
  const label = kind === "runsThisMonth" ? "workflow runs this month"
    : kind === "activeSchedules" ? "active flows/schedules"
    : kind === "concurrentRuns" ? "queued/running automations" : kind;
  return `This workspace is at the free fair-use limit of ${cap} ${label}. Archive or remove something to add more; FlowCheck is free, so there is no upgrade to buy.`;
}

/* --- Tenant-scoped workflows / runs --- */

export type FlowFilter = { query?: string; folder?: string; tag?: string; archived?: boolean };

const flowRow = (r: Record<string, unknown>) => ({
  id: str(r.id), name: str(r.name), folder: str(r.folder),
  tags: str(r.tags) ? str(r.tags).split(",").map((t) => t.trim()).filter(Boolean) : [],
  source: str(r.source) || "blank",
  archived: num(r.archived) === 1, paused: num(r.paused) === 1,
  createdAt: num(r.created_at), updatedAt: num(r.updated_at),
});

/** My Flows list: many flows per workspace, searchable and
 *  filterable by folder/tag/archived. Always tenant-filtered. */
export async function listWorkflows(db: Db, tenantId: string, filter: FlowFilter = {}) {
  const rows = await db.query(
    "SELECT id, name, folder, tags, source, archived, paused, created_at, updated_at FROM customer_workflows WHERE tenant_id = ? ORDER BY updated_at DESC LIMIT 500",
    [tenantId]);
  const q = (filter.query ?? "").trim().toLowerCase();
  return rows.map(flowRow).filter((f) =>
    (filter.archived === undefined || f.archived === filter.archived) &&
    (!filter.folder || f.folder === filter.folder) &&
    (!filter.tag || f.tags.includes(filter.tag)) &&
    (!q || f.name.toLowerCase().includes(q) || f.folder.toLowerCase().includes(q) ||
      f.tags.some((t) => t.toLowerCase().includes(q))));
}

export async function getWorkflow(db: Db, tenantId: string, workflowId: string) {
  const row = await db.one(
    "SELECT id, name, definition, folder, tags, source, archived, paused, created_at, updated_at FROM customer_workflows WHERE tenant_id = ? AND id = ?",
    [tenantId, workflowId]);
  if (!row) return null;
  return { ...flowRow(row), definition: str(row.definition) };
}

/** Create a flow under the plan cap atomically: the count check is
    inside the INSERT, so 20 simultaneous requests on the 3-flow
    free plan create exactly 3 (v0.6.0 QA created 13). Returns null
    when the cap is already reached. No cap means no limit check
    (internal callers only). */
export async function createWorkflow(
  db: Db, tenantId: string, userId: string, name: string, definition: string,
  opts: { folder?: string; tags?: string[]; source?: string; cap?: number } = {},
): Promise<string | null> {
  const id = `wf_${randomUUID()}`;
  const values = [id, tenantId, userId, name, definition, opts.folder ?? "",
    (opts.tags ?? []).join(","), opts.source ?? "blank", nowMs(), nowMs()];
  if (opts.cap === undefined) {
    await db.query(
      "INSERT INTO customer_workflows (id, tenant_id, created_by, name, definition, folder, tags, source, archived, paused, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)",
      values);
    return id;
  }
  const inserted = await db.query(
    `INSERT INTO customer_workflows (id, tenant_id, created_by, name, definition, folder, tags, source, archived, paused, created_at, updated_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?
     WHERE (SELECT COUNT(*) FROM customer_workflows WHERE tenant_id = ?) < ?
     RETURNING id`,
    [...values, tenantId, opts.cap]);
  return inserted.length ? id : null;
}

/** Rename / move to folder / retag / archive / restore / pause /
 *  enable / replace definition. Tenant-filtered; returns false for
 *  another workspace's flow id. */
export async function updateWorkflow(
  db: Db, tenantId: string, workflowId: string,
  patch: { name?: string; folder?: string; tags?: string[]; archived?: boolean; paused?: boolean; definition?: string },
): Promise<boolean> {
  const current = await getWorkflow(db, tenantId, workflowId);
  if (!current) return false;
  await db.query(
    "UPDATE customer_workflows SET name = ?, folder = ?, tags = ?, archived = ?, paused = ?, definition = ?, updated_at = ? WHERE tenant_id = ? AND id = ?",
    [patch.name ?? current.name, patch.folder ?? current.folder,
     patch.tags ? patch.tags.join(",") : current.tags.join(","),
     (patch.archived ?? current.archived) ? 1 : 0,
     (patch.paused ?? current.paused) ? 1 : 0,
     patch.definition ?? current.definition, nowMs(), tenantId, workflowId]);
  return true;
}

export async function duplicateWorkflow(
  db: Db, tenantId: string, userId: string, workflowId: string, cap?: number,
): Promise<string | null> {
  const current = await getWorkflow(db, tenantId, workflowId);
  if (!current) return null;
  return createWorkflow(db, tenantId, userId, `${current.name} (copy)`, current.definition,
    { folder: current.folder, tags: current.tags, source: "duplicate", cap });
}

export async function deleteWorkflow(db: Db, tenantId: string, workflowId: string): Promise<boolean> {
  const rows = await db.query(
    "DELETE FROM customer_workflows WHERE tenant_id = ? AND id = ? RETURNING id",
    [tenantId, workflowId]);
  return rows.length > 0;
}

/** Run detail stored in the DB includes a resumable engine snapshot
    (with event data) for approve/reject. That snapshot never leaves
    the server: list/get responses carry only the redacted summary. */
export function publicRunDetail(detail: string | null): string | null {
  if (!detail) return null;
  try {
    const parsed = JSON.parse(detail) as Record<string, unknown>;
    if (parsed && typeof parsed === "object" && "summary" in parsed)
      return JSON.stringify(parsed.summary);
  } catch { /* plain-text detail from older runs */ }
  return detail;
}

export async function listRuns(db: Db, tenantId: string, limit = 50, workflowId?: string) {
  const rows = workflowId
    ? await db.query(
      "SELECT id, workflow_id, idempotency_key, status, detail, created_at, updated_at FROM workflow_runs WHERE tenant_id = ? AND workflow_id = ? ORDER BY created_at DESC LIMIT ?",
      [tenantId, workflowId, Math.min(200, Math.max(1, limit))])
    : await db.query(
      "SELECT id, workflow_id, idempotency_key, status, detail, created_at, updated_at FROM workflow_runs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?",
      [tenantId, Math.min(200, Math.max(1, limit))]);
  return rows.map((r) => ({
    id: str(r.id), workflowId: str(r.workflow_id), idempotencyKey: str(r.idempotency_key),
    status: str(r.status), detail: publicRunDetail(r.detail ? str(r.detail) : null),
    createdAt: num(r.created_at), updatedAt: num(r.updated_at),
  }));
}

export async function getRun(db: Db, tenantId: string, runId: string) {
  const row = await db.one(
    "SELECT id, workflow_id, idempotency_key, status, detail, created_at, updated_at FROM workflow_runs WHERE tenant_id = ? AND id = ?",
    [tenantId, runId]);
  if (!row) return null;
  return {
    id: str(row.id), workflowId: str(row.workflow_id), idempotencyKey: str(row.idempotency_key),
    status: str(row.status), detail: publicRunDetail(row.detail ? str(row.detail) : null),
    createdAt: num(row.created_at), updatedAt: num(row.updated_at),
  };
}

/** Internal: full run row including the resumable snapshot.
    Server-side approve/reject only; never return this to a client. */
export async function getRunRaw(db: Db, tenantId: string, runId: string) {
  const row = await db.one(
    "SELECT id, workflow_id, idempotency_key, status, detail, approval_assignee, created_at, updated_at FROM workflow_runs WHERE tenant_id = ? AND id = ?",
    [tenantId, runId]).catch(async () => db.one(
      "SELECT id, workflow_id, idempotency_key, status, detail, created_at, updated_at FROM workflow_runs WHERE tenant_id = ? AND id = ?",
      [tenantId, runId]));
  if (!row) return null;
  return {
    id: str(row.id), workflowId: str(row.workflow_id), idempotencyKey: str(row.idempotency_key),
    status: str(row.status), detail: row.detail ? str(row.detail) : null,
    approvalAssignee: row.approval_assignee ? str(row.approval_assignee) : null,
    createdAt: num(row.created_at), updatedAt: num(row.updated_at),
  };
}

/** Record a run start. The (tenant, workflow, idempotency key)
 *  unique constraint makes a repeated trigger return the existing
 *  run instead of starting a second one. */
export async function recordRun(
  db: Db, tenantId: string, workflowId: string, idempotencyKey: string, status = "queued",
  caps: { runsPerMonth?: number } = {},
): Promise<{ id: string; duplicate: boolean; limited?: boolean }> {
  const id = `run_${randomUUID()}`;
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const inserted = caps.runsPerMonth === undefined
    ? await db.query(
      `INSERT INTO workflow_runs (id, tenant_id, workflow_id, idempotency_key, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(tenant_id, workflow_id, idempotency_key) DO NOTHING RETURNING id`,
      [id, tenantId, workflowId, idempotencyKey, status, nowMs(), nowMs()])
    : await db.query(
      `INSERT INTO workflow_runs (id, tenant_id, workflow_id, idempotency_key, status, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, ?
       WHERE (SELECT COUNT(*) FROM workflow_runs WHERE tenant_id = ? AND created_at >= ?) < ?
          OR EXISTS (SELECT 1 FROM workflow_runs WHERE tenant_id = ? AND workflow_id = ? AND idempotency_key = ?)
       ON CONFLICT(tenant_id, workflow_id, idempotency_key) DO NOTHING RETURNING id`,
      [id, tenantId, workflowId, idempotencyKey, status, nowMs(), nowMs(),
       tenantId, monthStart.getTime(), caps.runsPerMonth, tenantId, workflowId, idempotencyKey]);
  if (inserted.length) return { id, duplicate: false };
  const existing = await db.one(
    "SELECT id FROM workflow_runs WHERE tenant_id = ? AND workflow_id = ? AND idempotency_key = ?",
    [tenantId, workflowId, idempotencyKey]);
  if (existing) return { id: str(existing.id), duplicate: true };
  return { id: "", duplicate: false, limited: true };
}

/** Persist a hosted-engine run outcome (status + redacted detail +
    resumable snapshot) on the tenant-scoped run row. */
export async function updateRun(
  db: Db, tenantId: string, runId: string, status: string, detail: string,
): Promise<boolean> {
  const rows = await db.query(
    "UPDATE workflow_runs SET status = ?, detail = ?, updated_at = ? WHERE tenant_id = ? AND id = ? RETURNING id",
    [status, detail, nowMs(), tenantId, runId]);
  return rows.length > 0;
}

/* --- Optional Gemini AI settings + usage (migration 0006) --- */

export type AiSettings = {
  enabled: boolean; freeTierAcknowledged: boolean; redactPii: boolean; model: string;
};
export const DEFAULT_AI_SETTINGS: AiSettings = {
  enabled: false, freeTierAcknowledged: false, redactPii: true, model: DEFAULT_GEMINI_MODEL,
};

export async function getAiSettings(db: Db, tenantId: string): Promise<AiSettings> {
  const row = await db.one(
    "SELECT enabled, free_tier_acknowledged, redact_pii, model FROM ai_settings WHERE tenant_id = ?",
    [tenantId]);
  if (!row) return { ...DEFAULT_AI_SETTINGS };
  const model = str(row.model).toLowerCase();
  return {
    enabled: num(row.enabled) === 1,
    freeTierAcknowledged: num(row.free_tier_acknowledged) === 1,
    redactPii: num(row.redact_pii) === 1,
    model: isAllowedGeminiModel(model) ? model : DEFAULT_GEMINI_MODEL,
  };
}

export async function saveAiSettings(
  db: Db, tenantId: string, settings: AiSettings,
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!isAllowedGeminiModel(settings.model))
    return { ok: false, message: "Pick a free Gemini Flash, Flash-Lite or Gemma model. Paid models are not used by FlowCheck." };
  if (settings.enabled && !settings.freeTierAcknowledged)
    return { ok: false, message: "Accept the free-tier privacy note before turning Gemini on. Google may use free-tier content to improve its products and human reviewers may read it." };
  await db.query(
    `INSERT INTO ai_settings (tenant_id, enabled, free_tier_acknowledged, redact_pii, model, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET enabled = excluded.enabled,
       free_tier_acknowledged = excluded.free_tier_acknowledged,
       redact_pii = excluded.redact_pii, model = excluded.model,
       updated_at = excluded.updated_at`,
    [tenantId, settings.enabled ? 1 : 0, settings.freeTierAcknowledged ? 1 : 0,
     settings.redactPii ? 1 : 0, settings.model.toLowerCase(), nowMs()]);
  return { ok: true };
}

/** Meter one AI assist call. Labels/tokens only, never prompt content. */
export async function recordAiUsage(
  db: Db, tenantId: string, userId: string, result: AiResult,
): Promise<void> {
  await db.query(
    `INSERT INTO ai_usage (id, tenant_id, user_id, task, source, model,
       prompt_tokens, output_tokens, total_tokens, cached, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [`ai_${randomUUID()}`, tenantId, userId, result.task, result.source, result.model,
     result.usage.promptTokens, result.usage.outputTokens, result.usage.totalTokens,
     result.cached ? 1 : 0, nowMs()]);
}

/** Plain quota refusal, or null when the workspace may call Gemini. */
export function aiQuotaProblem(plan: PlanName, usage: Usage): string | null {
  const limits = aiLimitsForPlan(plan);
  if (usage.aiToday >= limits.daily)
    return `This workspace used its free fair-use allowance of ${limits.daily} Gemini AI requests today. FlowCheck rules still work; Gemini resets tomorrow (UTC).`;
  if (usage.aiThisMonth >= limits.monthly)
    return `This workspace used its free fair-use allowance of ${limits.monthly} Gemini AI requests this month. FlowCheck rules still work, and your own free Gemini key can be connected instead.`;
  return null;
}

/* --- Encrypted credentials (metadata out, secrets never out) --- */

export async function listCredentials(db: Db, tenantId: string) {
  const rows = await db.query(
    "SELECT provider, label, key_id, created_at, updated_at FROM integration_credentials WHERE tenant_id = ? ORDER BY provider",
    [tenantId]);
  return rows.map((r) => ({
    provider: str(r.provider), label: str(r.label), keyId: str(r.key_id),
    createdAt: num(r.created_at), updatedAt: num(r.updated_at),
  }));
}

/** Providers stored in the vault: the six connectors, 'gemini'
    (a workspace's own free Gemini API key, BYOK), and 'llm:<id>'
    for every other LLM provider's BYOK key (OpenAI, Anthropic,
    xAI, Llama host, Mistral, DeepSeek, Qwen, Cohere, OpenRouter,
    custom). LLM keys never consume an integration slot. */
export type CredentialProvider = ConnectorKind | "gemini" | `llm:${string}`;
export const isLlmCredential = (provider: string): boolean =>
  provider === "gemini" || provider.startsWith("llm:");

export function validateLlmKey(fields: CredentialFields): string[] {
  const errors: string[] = [];
  const key = (fields.apiKey ?? "").trim();
  if (!key) errors.push("This provider needs apiKey (your own API key, BYOK).");
  else if (key.length < 8 || key.length > 512 || /\s/.test(key))
    errors.push("That does not look like an API key. Paste the whole key with no spaces.");
  for (const field of Object.keys(fields))
    if (field !== "apiKey") errors.push(`Unknown LLM credential field "${field}".`);
  return errors;
}

export function validateGeminiKey(fields: CredentialFields): string[] {
  const errors: string[] = [];
  const key = (fields.apiKey ?? "").trim();
  if (!key) errors.push("Gemini needs apiKey (your free Gemini API key from Google AI Studio).");
  else if (key.length < 20 || key.length > 200 || /\s/.test(key))
    errors.push("That does not look like a Gemini API key. Paste the whole key with no spaces.");
  for (const field of Object.keys(fields))
    if (field !== "apiKey") errors.push(`Unknown Gemini field "${field}".`);
  return errors;
}

export async function saveCredential(
  db: Db, tenantId: string, userId: string, provider: CredentialProvider,
  label: string, fields: CredentialFields, keys: VaultKeys,
  cap?: number,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const errors = provider === "gemini" ? validateGeminiKey(fields)
    : provider.startsWith("llm:") ? validateLlmKey(fields)
    : validateCredential(provider as ConnectorKind, fields);
  if (errors.length) return { ok: false, message: errors.join(" ") };
  if (!vaultConfigured(keys))
    return {
      ok: false,
      message: "Credential storage is not configured on this server yet (FC_ENCRYPTION_KEY missing or weak), so the secret was not saved. Nothing was stored in plain text.",
    };
  const ciphertext = encryptSecret(JSON.stringify(fields), credentialAad(tenantId, provider), keys);
  const values = [tenantId, provider, label, ciphertext, keys.currentId, userId, nowMs(), nowMs()];
  if (cap === undefined || isLlmCredential(provider)) {
    await db.query(
      `INSERT INTO integration_credentials (tenant_id, provider, label, ciphertext, key_id, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(tenant_id, provider) DO UPDATE SET label = excluded.label,
         ciphertext = excluded.ciphertext, key_id = excluded.key_id, updated_at = excluded.updated_at`,
      values);
    return { ok: true };
  }
  /* Atomic integration cap: replacing an existing provider always
     works; a new provider inserts only while under the cap, inside
     the same statement, so concurrent saves cannot beat it. */
  const saved = await db.query(
    `INSERT INTO integration_credentials (tenant_id, provider, label, ciphertext, key_id, created_by, created_at, updated_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?
     WHERE EXISTS (SELECT 1 FROM integration_credentials WHERE tenant_id = ? AND provider = ?)
        OR (SELECT COUNT(*) FROM integration_credentials WHERE tenant_id = ? AND provider != 'gemini' AND provider NOT LIKE 'llm:%') < ?
     ON CONFLICT(tenant_id, provider) DO UPDATE SET label = excluded.label,
       ciphertext = excluded.ciphertext, key_id = excluded.key_id, updated_at = excluded.updated_at
     RETURNING provider`,
    [...values, tenantId, provider, tenantId, cap]);
  if (!saved.length)
    return { ok: false, message: "This workspace is at the free fair-use integration limit. Disconnect one integration to add another." };
  return { ok: true };
}

/** Decrypt for the outbound provider call only. Server-side worker
 *  use; the result must never be returned to a client or logged. */
export async function resolveCredential(
  db: Db, tenantId: string, provider: CredentialProvider, keys: VaultKeys,
): Promise<CredentialFields | null> {
  const row = await db.one(
    "SELECT ciphertext FROM integration_credentials WHERE tenant_id = ? AND provider = ?",
    [tenantId, provider]);
  if (!row) return null;
  return JSON.parse(decryptSecret(str(row.ciphertext), credentialAad(tenantId, provider), keys)) as CredentialFields;
}

export async function deleteCredential(db: Db, tenantId: string, provider: string): Promise<boolean> {
  const rows = await db.query(
    "DELETE FROM integration_credentials WHERE tenant_id = ? AND provider = ? RETURNING provider",
    [tenantId, provider]);
  return rows.length > 0;
}

/* --- Members --- */

export async function listMembers(db: Db, tenantId: string) {
  const rows = await db.query(
    "SELECT user_id, email, role, created_at FROM tenant_members WHERE tenant_id = ? ORDER BY created_at",
    [tenantId]);
  return rows.map((r) => ({
    userId: str(r.user_id), email: str(r.email), role: str(r.role) as Role,
    createdAt: num(r.created_at),
  }));
}

/** Add an existing account to the workspace by email. Adding NEVER
 *  changes an existing member's role (v0.6.0 QA: an admin demoted
 *  the only owner to viewer through member-add). Role changes go
 *  through setMemberRole with its last-owner guard. The member cap
 *  is enforced inside the INSERT. */
export async function addMember(
  db: Db, tenantId: string, email: string, role: Role, cap?: number,
): Promise<{ ok: true } | { ok: false; code: "no-account" | "exists" | "limited"; message: string }> {
  const user = await db.one("SELECT id FROM users WHERE email = ?", [email.toLowerCase()]);
  if (!user)
    return {
      ok: false, code: "no-account",
      message: "That email has no FlowCheck account yet. They get a workspace invite instead.",
    };
  const values = [tenantId, str(user.id), email.toLowerCase(), role, nowMs()];
  const inserted = cap === undefined
    ? await db.query(
      `INSERT INTO tenant_members (tenant_id, user_id, email, role, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(tenant_id, user_id) DO NOTHING RETURNING user_id`, values)
    : await db.query(
      `INSERT INTO tenant_members (tenant_id, user_id, email, role, created_at)
       SELECT ?, ?, ?, ?, ?
       WHERE (SELECT COUNT(*) FROM tenant_members WHERE tenant_id = ?) < ?
       ON CONFLICT(tenant_id, user_id) DO NOTHING RETURNING user_id`,
      [...values, tenantId, cap]);
  if (inserted.length) return { ok: true };
  const existing = await db.one(
    "SELECT role FROM tenant_members WHERE tenant_id = ? AND user_id = ?",
    [tenantId, str(user.id)]);
  if (existing)
    return {
      ok: false, code: "exists",
      message: `That person is already a workspace member (${str(existing.role)}). Adding them again does not change their role; use the role control instead.`,
    };
  return {
    ok: false, code: "limited",
    message: "This workspace is at the free fair-use member limit. Remove a member to add another.",
  };
}

export async function setMemberRole(
  db: Db, tenantId: string, userId: string, role: Role,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const members = await listMembers(db, tenantId);
  const target = members.find((m) => m.userId === userId);
  if (!target) return { ok: false, message: "That member is not in this workspace." };
  if (target.role === "owner" && role !== "owner" &&
      members.filter((m) => m.role === "owner").length <= 1)
    return { ok: false, message: "A workspace must keep at least one owner. Make someone else owner first." };
  /* The last-owner guard is also inside the UPDATE, so two
     simultaneous demotions of two owners cannot both land. */
  const updated = await db.query(
    `UPDATE tenant_members SET role = ?
     WHERE tenant_id = ? AND user_id = ?
       AND (role != 'owner' OR ? = 'owner'
         OR (SELECT COUNT(*) FROM tenant_members WHERE tenant_id = ? AND role = 'owner') > 1)
     RETURNING user_id`,
    [role, tenantId, userId, role, tenantId]);
  if (!updated.length)
    return { ok: false, message: "A workspace must keep at least one owner. Make someone else owner first." };
  return { ok: true };
}

export async function removeMember(
  db: Db, tenantId: string, userId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const members = await listMembers(db, tenantId);
  const target = members.find((m) => m.userId === userId);
  if (!target) return { ok: false, message: "That member is not in this workspace." };
  if (target.role === "owner" && members.filter((m) => m.role === "owner").length <= 1)
    return { ok: false, message: "The last owner cannot be removed. Make someone else owner first." };
  const deleted = await db.query(
    `DELETE FROM tenant_members
     WHERE tenant_id = ? AND user_id = ?
       AND (role != 'owner'
         OR (SELECT COUNT(*) FROM tenant_members WHERE tenant_id = ? AND role = 'owner') > 1)
     RETURNING user_id`,
    [tenantId, userId, tenantId]);
  if (!deleted.length)
    return { ok: false, message: "The last owner cannot be removed. Make someone else owner first." };
  return { ok: true };
}

/** Tenant-scoped billing history (orders). Cross-tenant order ids
 *  return nothing. */
export async function listOrders(db: Db, tenantId: string) {
  const rows = await db.query(
    "SELECT id, plan, amount_cents, currency, status, provider, created_at FROM orders WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 50",
    [tenantId]);
  return rows.map((r) => ({
    id: str(r.id), plan: str(r.plan), amountCents: num(r.amount_cents),
    currency: str(r.currency), status: str(r.status), provider: str(r.provider),
    createdAt: num(r.created_at),
  }));
}

/** P: downgrade behaviour. Existing data is never deleted by a plan
    change; creation/connect/member/run actions hard-stop at the new
    limit until usage is back under it. (Free product: limits are
    fair-use only, identical for every legacy plan name.) */
export function overLimitResources(plan: PlanName, usage: Usage): string[] {
  const limits = PLAN_LIMITS[plan];
  const out: string[] = [];
  if (usage.workflows > limits.workflows) out.push("workflows");
  if (usage.members > limits.members) out.push("members");
  if (usage.credentials > limits.credentials) out.push("credentials");
  if (usage.activeSchedules > limits.activeSchedules) out.push("activeSchedules");
  return out;
}
export function downgradeNote(plan: PlanName, usage: Usage): string | null {
  const over = overLimitResources(plan, usage);
  if (!over.length) return null;
  return `This workspace is over the free fair-use limit for ${over.join(", ")}. Nothing was deleted; adding more is paused until you archive or remove items.`;
}
