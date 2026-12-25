/* Use with any LLM, server side: per-tenant API keys, provider
   settings, the REST invoke/tools/status endpoints and the MCP
   JSON-RPC endpoint every LLM family can call.

   Security model:
   - A key belongs to one tenant, carries explicit scopes, an
     optional workflow allowlist, its own hourly rate limit and an
     optional expiry. Only its SHA-256 hash is stored; the full key
     is shown once at creation and never again.
   - Creating keys is free (optional account), rate-limited per key.
     Exporting formats and the prompt pack stay free for your own
     flows; library packs stay behind the existing Pro lock.
   - Invoke goes through the same run path as the dashboard
     (injected by workspace.ts): consent, missing-data, quiet-hours,
     plan limits, idempotency and human approval before any customer
     send all apply. A model cannot approve its own send unless the
     key was explicitly granted approvals:decide.
   - Every call is audit-logged (llm_api_calls + audit_events) with
     field names and status only, never message content or secrets.
   - Cross-tenant workflow/run ids answer 404, never existence. */

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { rateLimit } from "./accounts.js";
import { nowMs, num, str, type Db } from "./db.js";
import { recordAudit } from "./launch.js";
import { getRun, getWorkflow, listWorkflows } from "./tenants.js";
import {
  ALL_LLM_SCOPES, buildLlmPack, type LlmScope,
} from "../../server/src/llmExport.js";
import { definitionToDraft } from "../../server/src/flowConvert.js";
import { redactDeep } from "../../server/src/runner.js";

export type LlmKeyRow = {
  id: string; tenantId: string; createdBy: string; name: string;
  keyPrefix: string; scopes: LlmScope[]; workflowIds: string[] | null;
  rateLimitPerHour: number; approvalRequired: boolean;
  expiresAt: number | null; lastUsedAt: number | null;
  revokedAt: number | null; createdAt: number;
};

const hashKey = (key: string): string => createHash("sha256").update(key).digest("hex");

const keyRow = (r: Record<string, unknown>): LlmKeyRow => ({
  id: str(r.id), tenantId: str(r.tenant_id), createdBy: str(r.created_by),
  name: str(r.name), keyPrefix: str(r.key_prefix),
  scopes: str(r.scopes).split(",").map((x) => x.trim())
    .filter((x): x is LlmScope => (ALL_LLM_SCOPES as string[]).includes(x)),
  workflowIds: (() => {
    try {
      const v = JSON.parse(str(r.workflow_ids || "null")) as unknown;
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null;
    } catch { return null; }
  })(),
  rateLimitPerHour: num(r.rate_limit_per_hour) || 60,
  approvalRequired: num(r.approval_required) !== 0,
  expiresAt: r.expires_at == null ? null : num(r.expires_at),
  lastUsedAt: r.last_used_at == null ? null : num(r.last_used_at),
  revokedAt: r.revoked_at == null ? null : num(r.revoked_at),
  createdAt: num(r.created_at),
});

export const publicKey = (k: LlmKeyRow) => ({
  id: k.id, name: k.name, keyPrefix: `${k.keyPrefix}…`, scopes: k.scopes,
  workflowIds: k.workflowIds, rateLimitPerHour: k.rateLimitPerHour,
  approvalRequired: k.approvalRequired, expiresAt: k.expiresAt,
  lastUsedAt: k.lastUsedAt, revoked: k.revokedAt !== null, createdAt: k.createdAt,
});

export async function listLlmKeys(db: Db, tenantId: string): Promise<LlmKeyRow[]> {
  const rows = await db.query(
    "SELECT * FROM llm_api_keys WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 100",
    [tenantId]).catch(() => []);
  return rows.map(keyRow);
}

export async function createLlmKey(db: Db, opts: {
  tenantId: string; userId: string; name: string; scopes: string[];
  workflowIds?: string[] | null; rateLimitPerHour?: number;
  approvalRequired?: boolean; expiresInDays?: number | null;
  plan: string;
}): Promise<{ ok: true; key: string; record: LlmKeyRow } | { ok: false; status: number; message: string }> {
  /* Free product: LLM API keys are free for the optional account,
     rate-limited per key as abuse protection only. */
  const scopes = [...new Set(opts.scopes)]
    .filter((x): x is LlmScope => (ALL_LLM_SCOPES as string[]).includes(x));
  if (!scopes.length)
    return { ok: false, status: 400, message: "Pick at least one scope for this key (workflows:read, workflows:run, runs:read)." };
  const existing = await listLlmKeys(db, opts.tenantId);
  const active = existing.filter((k) => k.revokedAt === null).length;
  const cap = 25;
  if (active >= cap)
    return { ok: false, status: 429, message: `This workspace already has ${cap} active LLM API keys (free fair-use limit). Revoke one first.` };
  let workflowIds: string[] | null = null;
  if (opts.workflowIds?.length) {
    workflowIds = [...new Set(opts.workflowIds)].slice(0, 100);
    for (const workflowId of workflowIds)
      if (!(await getWorkflow(db, opts.tenantId, workflowId)))
        return { ok: false, status: 404, message: "One of the selected workflows was not found in this workspace." };
  }
  const prefix = `fc_llm_${randomBytes(4).toString("hex")}`;
  const secret = randomBytes(32).toString("base64url");
  const key = `${prefix}_${secret}`;
  const id = `llmk_${randomUUID()}`;
  const rateLimitPerHour = Math.min(10000, Math.max(1, Math.floor(opts.rateLimitPerHour ?? 60)));
  const expiresAt = opts.expiresInDays
    ? nowMs() + Math.min(365, Math.max(1, Math.floor(opts.expiresInDays))) * 24 * 3600_000
    : null;
  await db.query(
    `INSERT INTO llm_api_keys (id, tenant_id, created_by, name, key_prefix, key_hash,
       scopes, workflow_ids, rate_limit_per_hour, approval_required, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, opts.tenantId, opts.userId, opts.name.trim().slice(0, 120) || "LLM API key",
     prefix, hashKey(key), scopes.join(","), workflowIds ? JSON.stringify(workflowIds) : null,
     rateLimitPerHour, opts.approvalRequired === false ? 0 : 1, expiresAt, nowMs()]);
  const [record] = await db.query("SELECT * FROM llm_api_keys WHERE id = ?", [id]);
  return { ok: true, key, record: keyRow(record ?? {}) };
}

export async function revokeLlmKey(db: Db, tenantId: string, keyId: string): Promise<boolean> {
  const rows = await db.query(
    "UPDATE llm_api_keys SET revoked_at = ? WHERE tenant_id = ? AND id = ? AND revoked_at IS NULL RETURNING id",
    [nowMs(), tenantId, keyId]).catch(() => []);
  return rows.length > 0;
}

export async function logLlmCall(db: Db, entry: {
  tenantId: string; keyId?: string | null; workflowId?: string | null;
  action: string; status: string; detail?: Record<string, unknown>;
}): Promise<void> {
  await db.query(
    "INSERT INTO llm_api_calls (id, tenant_id, key_id, workflow_id, action, status, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [`llmc_${randomUUID()}`, entry.tenantId, entry.keyId ?? null, entry.workflowId ?? null,
     entry.action, entry.status, JSON.stringify(redactDeep(entry.detail ?? {})), nowMs()],
  ).catch(() => undefined);
}

export async function listLlmCalls(db: Db, tenantId: string, limit = 50) {
  const rows = await db.query(
    "SELECT id, key_id, workflow_id, action, status, detail, created_at FROM llm_api_calls WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?",
    [tenantId, Math.min(200, Math.max(1, limit))]).catch(() => []);
  return rows.map((r) => ({
    id: str(r.id), keyId: r.key_id ? str(r.key_id) : null,
    workflowId: r.workflow_id ? str(r.workflow_id) : null,
    action: str(r.action), status: str(r.status),
    detail: (() => { try { return JSON.parse(str(r.detail || "{}")) as unknown; } catch { return {}; } })(),
    createdAt: num(r.created_at),
  }));
}

/** Daily create/test quota by plan (provider calls FlowCheck makes
    on the workspace's behalf). Rules/paste/local-browser creation
    is free and uncounted; only hosted provider calls count. */
export const LLM_DAILY_LIMITS: Record<string, number> = {
  free: 200, pro: 200, lifetime: 200, agency: 200,
};
export async function llmQuotaProblem(
  db: Db, tenantId: string, plan: string,
): Promise<string | null> {
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  const row = await db.one(
    "SELECT COUNT(*) AS n FROM llm_api_calls WHERE tenant_id = ? AND action IN ('provider-test', 'provider-create') AND created_at >= ?",
    [tenantId, dayStart.getTime()]).catch(() => null);
  const used = num(row?.n);
  const limit = LLM_DAILY_LIMITS[plan] ?? LLM_DAILY_LIMITS.free!;
  return used >= limit
    ? `This workspace used its free fair-use allowance of ${limit} hosted LLM calls today. Local models in your browser, paste-from-any-LLM, the prompt pack, and built-in rules still work.`
    : null;
}

/* --- Provider settings (model/base URL/fallback order) --- */

export type LlmProviderSetting = {
  provider: string; model: string; baseUrl: string; fallbackOrder: number;
};
export async function listProviderSettings(db: Db, tenantId: string): Promise<LlmProviderSetting[]> {
  const rows = await db.query(
    "SELECT provider, model, base_url, fallback_order FROM llm_provider_settings WHERE tenant_id = ? ORDER BY fallback_order, provider",
    [tenantId]).catch(() => []);
  return rows.map((r) => ({
    provider: str(r.provider), model: str(r.model), baseUrl: str(r.base_url),
    fallbackOrder: num(r.fallback_order),
  }));
}
export async function saveProviderSetting(db: Db, tenantId: string, setting: LlmProviderSetting): Promise<void> {
  await db.query(
    `INSERT INTO llm_provider_settings (tenant_id, provider, model, base_url, fallback_order, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(tenant_id, provider) DO UPDATE SET model = excluded.model,
       base_url = excluded.base_url, fallback_order = excluded.fallback_order,
       updated_at = excluded.updated_at`,
    [tenantId, setting.provider, setting.model.slice(0, 200), setting.baseUrl.slice(0, 500),
     Math.max(0, Math.floor(setting.fallbackOrder)), nowMs()]);
}
export async function deleteProviderSetting(db: Db, tenantId: string, provider: string): Promise<void> {
  await db.query("DELETE FROM llm_provider_settings WHERE tenant_id = ? AND provider = ?",
    [tenantId, provider]).catch(() => []);
}

/* --- Authenticated LLM API (REST + MCP) --- */

export type LlmRunFn = (args: {
  tenantId: string; workflowId: string; input: Record<string, unknown>;
  test: boolean; idempotencyKey: string;
}) => Promise<{ status: number; body: Record<string, unknown> }>;
export type LlmApproveFn = (args: {
  tenantId: string; runId: string; approve: boolean;
}) => Promise<{ status: number; body: Record<string, unknown> }>;

type Outcome = { status: number; body: Record<string, unknown> };
const out = (status: number, body: Record<string, unknown>): Outcome => ({ status, body });

async function authenticate(db: Db, bearer: string): Promise<LlmKeyRow | null> {
  const key = bearer.trim();
  if (!key.startsWith("fc_llm_") || key.length < 30 || key.length > 200) return null;
  const row = await db.one("SELECT * FROM llm_api_keys WHERE key_hash = ?", [hashKey(key)])
    .catch(() => null);
  if (!row) return null;
  const record = keyRow(row);
  if (record.revokedAt !== null) return null;
  if (record.expiresAt !== null && record.expiresAt <= nowMs()) return null;
  return record;
}

const stripSecretInput = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 100)) {
    if (/(token|secret|password|passwd|apikey|api_key|authorization|credential|cookie)/i.test(k)) continue;
    result[k] = v;
  }
  return result;
};

async function toolsForKey(db: Db, key: LlmKeyRow, baseUrl: string) {
  const flows = await listWorkflows(db, key.tenantId, { archived: false });
  const allowed = flows.filter((f) => !key.workflowIds || key.workflowIds.includes(f.id)).slice(0, 100);
  const tools: Record<string, unknown>[] = [];
  for (const flow of allowed) {
    const full = await getWorkflow(db, key.tenantId, flow.id);
    const draft = full ? definitionToDraft(full.definition, full.name) : null;
    if (!draft) continue;
    const pack = buildLlmPack(
      { name: draft.name, steps: draft.steps, connections: draft.connections,
        agent: draft.agent as never },
      { workflowId: flow.id, baseUrl, scopes: key.scopes });
    tools.push({
      name: pack.toolName, workflowId: flow.id, workflowName: flow.name,
      description: `Run the FlowCheck workflow "${flow.name}" (workflowId ${flow.id}). Human approval gates customer sends.`,
      requiredFields: pack.requiredFields,
      inputSchema: {
        type: "object",
        properties: Object.fromEntries(pack.requiredFields.map((f) => [f.name, {
          type: f.name === "test" || f.name === "consent_confirmed" ? "boolean" : "string",
          description: f.description,
        }])),
        required: pack.requiredFields.filter((f) => f.required).map((f) => f.name),
        additionalProperties: false,
      },
    });
  }
  if (key.scopes.includes("runs:read"))
    tools.push({
      name: "flowcheck_run_status", workflowId: null,
      description: "Check a FlowCheck run by runId. Never assume a message sent.",
      inputSchema: {
        type: "object",
        properties: { runId: { type: "string", description: "The runId returned by a run tool." } },
        required: ["runId"], additionalProperties: false,
      },
    });
  if (key.scopes.includes("approvals:decide"))
    tools.push({
      name: "flowcheck_approve_run", workflowId: null,
      description: "Approve or reject a waiting run. Only available because this key was explicitly granted approvals:decide.",
      inputSchema: {
        type: "object",
        properties: {
          runId: { type: "string", description: "The waiting runId." },
          approve: { type: "boolean", description: "true to approve and continue, false to reject (send nothing)." },
        },
        required: ["runId", "approve"], additionalProperties: false,
      },
    });
  return tools;
}

/** Handle one authenticated LLM API call. `action` is invoke, tools,
    run-status, approve or mcp. The run/approve callbacks are injected
    by workspace.ts so execution reuses the dashboard run path. */
export async function handleLlmApi(
  db: Db,
  action: string,
  bearer: string,
  body: Record<string, unknown>,
  opts: { baseUrl?: string; run: LlmRunFn; approve: LlmApproveFn },
): Promise<Outcome> {
  const key = await authenticate(db, bearer);
  if (!key)
    return out(401, { ok: false, message: "Missing, revoked or expired FlowCheck API key. Nothing ran. Create or rotate the key in My Flows → Use with any LLM." });
  const baseUrl = opts.baseUrl ?? "";
  const audit = async (act: string, status: string, workflowId?: string | null,
    detail: Record<string, unknown> = {}) => {
    await logLlmCall(db, { tenantId: key.tenantId, keyId: key.id, workflowId, action: act, status, detail });
    await recordAudit(db, `llm.${act}`, {
      tenantId: key.tenantId, userId: key.createdBy, resource: workflowId ?? key.id,
      detail: { keyId: key.id, status, ...detail },
    }).catch(() => undefined);
  };
  if (!(await rateLimit(db, `llm-key:${key.id}`, key.rateLimitPerHour, 3600_000))) {
    await audit(action, "rate_limited");
    return out(429, { ok: false, message: `This API key hit its limit of ${key.rateLimitPerHour} calls per hour. Nothing ran; retry later with the same idempotency_key.` });
  }
  await db.query("UPDATE llm_api_keys SET last_used_at = ? WHERE id = ?", [nowMs(), key.id])
    .catch(() => []);

  const invoke = async (workflowId: string, inputRaw: unknown, testRaw: unknown): Promise<Outcome> => {
    if (!key.scopes.includes("workflows:run")) {
      await audit("invoke", "scope_denied", workflowId);
      return out(403, { ok: false, message: "This API key does not have the workflows:run scope. Nothing ran." });
    }
    if (key.workflowIds && !key.workflowIds.includes(workflowId)) {
      await audit("invoke", "workflow_not_allowed", workflowId);
      return out(404, { ok: false, message: "Workflow not found for this API key. Nothing ran." });
    }
    const flow = await getWorkflow(db, key.tenantId, workflowId);
    if (!flow) {
      await audit("invoke", "not_found", workflowId);
      return out(404, { ok: false, message: "Workflow not found. Nothing ran." });
    }
    const input = stripSecretInput(inputRaw);
    const idempotencyKey = String(input.idempotency_key ?? input.idempotencyKey ?? "").trim();
    if (!idempotencyKey) {
      await audit("invoke", "missing_idempotency", workflowId);
      return out(400, { ok: false, message: "Send input.idempotency_key (one unique key per event, for example the booking or invoice id) so a retry cannot run the workflow twice. Nothing ran." });
    }
    const test = testRaw === true || input.test === true;
    const event: Record<string, unknown> = { ...input };
    delete event.idempotency_key;
    delete event.idempotencyKey;
    delete event.test;
    const result = await opts.run({
      tenantId: key.tenantId, workflowId, input: event, test,
      idempotencyKey: `llm-${idempotencyKey.replace(/:/g, "-").slice(0, 150)}`,
    });
    await audit("invoke", result.status === 200 || result.status === 202
      ? String(result.body.status ?? "ok") : `error_${result.status}`, workflowId,
      { test, fields: Object.keys(event), duplicate: result.body.duplicate === true });
    return out(result.status, {
      ok: result.status < 300,
      workflowId, test,
      approvalRequired: key.approvalRequired,
      ...result.body,
      message: typeof result.body.message === "string" ? result.body.message
        : result.body.status === "waiting_approval"
          ? "Waiting for human approval in FlowCheck. Nothing has sent yet."
          : undefined,
    });
  };

  const runStatus = async (runId: string): Promise<Outcome> => {
    if (!key.scopes.includes("runs:read"))
      return out(403, { ok: false, message: "This API key does not have the runs:read scope." });
    const run = await getRun(db, key.tenantId, runId);
    if (!run) return out(404, { ok: false, message: "Run not found." });
    await audit("run-status", run.status, run.workflowId);
    let summary: unknown = null;
    try { summary = run.detail ? JSON.parse(run.detail) as unknown : null; } catch { summary = null; }
    return out(200, { ok: true, runId: run.id, workflowId: run.workflowId, status: run.status, run: summary });
  };

  const approve = async (runId: string, approveFlag: boolean): Promise<Outcome> => {
    if (!key.scopes.includes("approvals:decide")) {
      await audit("approve", "scope_denied");
      return out(403, { ok: false, message: "This API key cannot approve runs. A human approves in FlowCheck; approvals:decide is granted only when the workspace owner explicitly chooses it." });
    }
    const run = await getRun(db, key.tenantId, runId);
    if (!run) return out(404, { ok: false, message: "Run not found." });
    const result = await opts.approve({ tenantId: key.tenantId, runId, approve: approveFlag });
    await audit("approve", String(result.body.status ?? result.status), run.workflowId, { approve: approveFlag });
    return out(result.status, { ok: result.status < 300, ...result.body });
  };

  switch (action) {
    case "tools": {
      if (!key.scopes.includes("workflows:read"))
        return out(403, { ok: false, message: "This API key does not have the workflows:read scope." });
      const tools = await toolsForKey(db, key, baseUrl);
      await audit("tools", "ok", null, { toolCount: tools.length });
      return out(200, { ok: true, tools, scopes: key.scopes });
    }
    case "invoke":
      return invoke(String(body.workflowId ?? ""), body.input ?? body.arguments ?? {}, body.test);
    case "run-status":
      return runStatus(String(body.runId ?? ""));
    case "approve":
      return approve(String(body.runId ?? ""), body.approve !== false);
    case "mcp": {
      /* Minimal MCP JSON-RPC over HTTP: initialize, ping, tools/list,
         tools/call. Notifications (no id) answer 202 with no body
         content beyond ok. */
      const id = body.id ?? null;
      const method = String(body.method ?? "");
      const params = (body.params && typeof body.params === "object" && !Array.isArray(body.params))
        ? body.params as Record<string, unknown> : {};
      const rpc = (result: unknown): Outcome =>
        out(200, { jsonrpc: "2.0", id, result });
      const rpcError = (code: number, message: string): Outcome =>
        out(200, { jsonrpc: "2.0", id, error: { code, message } });
      if (method === "initialize")
        return rpc({
          protocolVersion: typeof params.protocolVersion === "string" ? params.protocolVersion : "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: { name: "flowcheck", version: "0.7.0" },
          instructions: "FlowCheck workflows as tools. Always test=true first. Customer sends wait for human approval in FlowCheck; never claim a message sent before the result says so.",
        });
      if (method === "ping") return rpc({});
      if (method.startsWith("notifications/")) return out(202, { ok: true });
      if (method === "tools/list") {
        if (!key.scopes.includes("workflows:read"))
          return rpcError(-32001, "This API key does not have the workflows:read scope.");
        const tools = await toolsForKey(db, key, baseUrl);
        await audit("mcp-tools-list", "ok", null, { toolCount: tools.length });
        return rpc({ tools: tools.map((t) => ({
          name: t.name, description: t.description, inputSchema: t.inputSchema,
        })) });
      }
      if (method === "tools/call") {
        const name = String(params.name ?? "");
        const args = stripSecretInput(params.arguments ?? {});
        const asToolResult = (outcome: Outcome): Outcome => rpc({
          content: [{ type: "text", text: JSON.stringify(outcome.body) }],
          isError: outcome.status >= 300,
        });
        if (name === "flowcheck_run_status")
          return asToolResult(await runStatus(String(args.runId ?? "")));
        if (name === "flowcheck_approve_run")
          return asToolResult(await approve(String(args.runId ?? ""), args.approve !== false));
        if (name === "flowcheck_list_workflows") {
          if (!key.scopes.includes("workflows:read"))
            return asToolResult(out(403, { ok: false, message: "This API key does not have the workflows:read scope." }));
          const tools = await toolsForKey(db, key, baseUrl);
          return asToolResult(out(200, { ok: true, tools }));
        }
        const tools = await toolsForKey(db, key, baseUrl);
        const tool = tools.find((t) => t.name === name && typeof t.workflowId === "string");
        if (!tool) return rpcError(-32602, `Unknown tool "${name}". Call tools/list first.`);
        return asToolResult(await invoke(String(tool.workflowId), args, args.test));
      }
      return rpcError(-32601, `Method "${method}" is not supported by the FlowCheck MCP server.`);
    }
    default:
      return out(404, { ok: false, message: "Unknown LLM API action. Use invoke, tools, run-status, approve or mcp." });
  }
}
