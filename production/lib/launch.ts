/* A-Z launch services: durable dispatch queue, audit/alert hooks,
   invites, account tokens, suppressions, migration ledger,
   server-confirmed analytics milestones and support diagnostics.
   All tenant-scoped; secrets are hashed or redacted, never returned. */

import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { alertWebhookUrl, config, killSwitchOn, positiveIntEnv } from "./config.js";
import { nowMs, num, str, type Db } from "./db.js";
import { queueAdmissionProblem, structuredLog } from "../../server/src/launchSafety.js";
import { redactDeep } from "../../server/src/runner.js";

export const correlationId = (): string => `corr_${randomUUID()}`;
export const tokenHash = (token: string): string =>
  createHmac("sha256", config.sessionSecret || "flowcheck-local-only").update(token).digest("hex");
export const newToken = (): string => randomBytes(32).toString("hex");

/* --- L: audit + structured log + alert hook --- */

export async function recordAudit(
  db: Db,
  event: string,
  opts: { tenantId?: string | null; userId?: string | null; resource?: string;
          detail?: Record<string, unknown>; correlationId?: string } = {},
): Promise<void> {
  const corr = opts.correlationId ?? correlationId();
  console.log(structuredLog(event, {
    tenantId: opts.tenantId ?? null, userId: opts.userId ?? null,
    resource: opts.resource ?? null, correlationId: corr,
    ...(opts.detail ?? {}),
  }));
  await db.query(
    `INSERT INTO audit_events (id, tenant_id, user_id, event, resource, detail, correlation_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [`aud_${randomUUID()}`, opts.tenantId ?? null, opts.userId ?? null, event,
     opts.resource ?? null, JSON.stringify(redactDeep(opts.detail ?? {})), corr, nowMs()],
  ).catch(() => undefined); // audit table may predate 0007 in a partial deploy
}

export async function listAudit(db: Db, tenantId: string, limit = 100) {
  const rows = await db.query(
    "SELECT id, user_id, event, resource, detail, correlation_id, created_at FROM audit_events WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?",
    [tenantId, Math.min(200, Math.max(1, limit))]);
  return rows.map((r) => ({
    id: str(r.id), userId: r.user_id ? str(r.user_id) : null, event: str(r.event),
    resource: r.resource ? str(r.resource) : null,
    detail: (() => { try { return JSON.parse(str(r.detail || "{}")) as unknown; } catch { return {}; } })(),
    correlationId: r.correlation_id ? str(r.correlation_id) : null,
    createdAt: num(r.created_at),
  }));
}

export async function sendAlert(
  event: string, detail: Record<string, unknown>,
  fetchFn: typeof fetch = fetch,
): Promise<{ sent: boolean; reason: string }> {
  const url = alertWebhookUrl();
  console.error(structuredLog(`alert.${event}`, detail));
  if (!url) return { sent: false, reason: "FC_ALERT_WEBHOOK_URL is not configured; alert was logged only." };
  try {
    const res = await fetchFn(url, {
      method: "POST", redirect: "manual",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ event, at: new Date().toISOString(), detail: redactDeep(detail) }),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok ? { sent: true, reason: "" }
      : { sent: false, reason: `Alert webhook returned ${res.status}.` };
  } catch {
    return { sent: false, reason: "Alert webhook could not be reached; alert was logged." };
  }
}

/* --- A/J/Y: durable dispatch queue with leases --- */

export type JobStatus = "queued" | "claimed" | "running" | "waiting" |
  "succeeded" | "failed" | "canceled" | "dead_letter";

export async function enqueueJob(
  db: Db,
  input: { tenantId: string; workflowId?: string; runId?: string; kind: string;
           payload: Record<string, unknown>; idempotencyKey: string;
           maxAttempts?: number; availableAt?: number; correlationId?: string },
): Promise<{ id: string; duplicate: boolean }> {
  if (killSwitchOn("dispatch"))
    throw new Error("Automation dispatch is paused by the operator kill switch. Nothing was queued.");
  const maxQueued = positiveIntEnv("FC_MAX_QUEUED_JOBS", 10000, 1_000_000);
  const queued = num((await db.one(
    "SELECT COUNT(*) AS n FROM dispatch_jobs WHERE status IN ('queued','claimed','running','waiting')"))?.n);
  const running = num((await db.one(
    "SELECT COUNT(*) AS n FROM dispatch_jobs WHERE status IN ('claimed','running')"))?.n);
  const problem = queueAdmissionProblem({
    queued, running, maxQueued,
    maxConcurrent: positiveIntEnv("FC_WORKER_CONCURRENCY", 10, 1000),
  });
  if (problem && queued >= maxQueued) throw new Error(problem);
  const id = `job_${randomUUID()}`;
  const inserted = await db.query(
    `INSERT INTO dispatch_jobs
       (id, tenant_id, workflow_id, run_id, kind, payload, status, attempts, max_attempts,
        available_at, idempotency_key, correlation_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tenant_id, idempotency_key) DO NOTHING RETURNING id`,
    [id, input.tenantId, input.workflowId ?? null, input.runId ?? null, input.kind,
     JSON.stringify(redactDeep(input.payload)), input.maxAttempts ?? 5,
     input.availableAt ?? nowMs(), input.idempotencyKey,
     input.correlationId ?? correlationId(), nowMs(), nowMs()]);
  if (inserted.length) return { id, duplicate: false };
  const existing = await db.one(
    "SELECT id FROM dispatch_jobs WHERE tenant_id = ? AND idempotency_key = ?",
    [input.tenantId, input.idempotencyKey]);
  return { id: str(existing?.id), duplicate: true };
}

export type DispatchJob = {
  id: string; tenantId: string; workflowId: string | null; runId: string | null;
  kind: string; payload: Record<string, unknown>; status: JobStatus;
  attempts: number; maxAttempts: number; availableAt: number;
  leaseOwner: string | null; leaseExpiresAt: number | null;
  heartbeatAt: number | null; lastError: string | null; correlationId: string | null;
};
const toJob = (r: Record<string, unknown>): DispatchJob => ({
  id: str(r.id), tenantId: str(r.tenant_id),
  workflowId: r.workflow_id ? str(r.workflow_id) : null,
  runId: r.run_id ? str(r.run_id) : null,
  kind: str(r.kind),
  payload: (() => { try { return JSON.parse(str(r.payload)) as Record<string, unknown>; } catch { return {}; } })(),
  status: str(r.status) as JobStatus,
  attempts: num(r.attempts), maxAttempts: num(r.max_attempts),
  availableAt: num(r.available_at),
  leaseOwner: r.lease_owner ? str(r.lease_owner) : null,
  leaseExpiresAt: r.lease_expires_at ? num(r.lease_expires_at) : null,
  heartbeatAt: r.heartbeat_at ? num(r.heartbeat_at) : null,
  lastError: r.last_error ? str(r.last_error) : null,
  correlationId: r.correlation_id ? str(r.correlation_id) : null,
});

/** Claim one due job, or reclaim one whose worker lease expired
    (crash recovery). One conditional UPDATE, so two workers can
    never claim the same job. */
export async function claimJob(
  db: Db, workerId: string, leaseMs = 60_000, now = nowMs(), tenantId?: string,
): Promise<DispatchJob | null> {
  if (killSwitchOn("dispatch")) return null;
  const candidates = tenantId
    ? await db.query(
      `SELECT id FROM dispatch_jobs
       WHERE tenant_id = ? AND ((status = 'queued' AND available_at <= ?)
          OR (status IN ('claimed','running') AND lease_expires_at IS NOT NULL AND lease_expires_at < ?))
       ORDER BY available_at, created_at LIMIT 20`,
      [tenantId, now, now])
    : await db.query(
      `SELECT id FROM dispatch_jobs
       WHERE (status = 'queued' AND available_at <= ?)
          OR (status IN ('claimed','running') AND lease_expires_at IS NOT NULL AND lease_expires_at < ?)
       ORDER BY available_at, created_at LIMIT 20`,
      [now, now]);
  for (const candidate of candidates) {
    const claimed = await db.query(
      `UPDATE dispatch_jobs
       SET status = 'claimed', lease_owner = ?, lease_expires_at = ?,
           heartbeat_at = ?, attempts = attempts + 1, updated_at = ?
       WHERE id = ? AND ((status = 'queued' AND available_at <= ?)
          OR (status IN ('claimed','running') AND lease_expires_at < ?))
       RETURNING *`,
      [workerId, now + leaseMs, now, now, str(candidate.id), now, now]);
    if (claimed[0]) return toJob(claimed[0]);
  }
  return null;
}

/* Claim one specific job (run-record path): an older queued job must
   never be failed just because a newer run was requested. */
export async function claimJobById(
  db: Db, jobId: string, workerId: string, leaseMs = 60_000, now = nowMs(),
): Promise<DispatchJob | null> {
  if (killSwitchOn("dispatch")) return null;
  const claimed = await db.query(
    `UPDATE dispatch_jobs
     SET status = 'claimed', lease_owner = ?, lease_expires_at = ?,
         heartbeat_at = ?, attempts = attempts + 1, updated_at = ?
     WHERE id = ? AND ((status = 'queued' AND available_at <= ?)
        OR (status IN ('claimed','running') AND lease_expires_at IS NOT NULL AND lease_expires_at < ?))
     RETURNING *`,
    [workerId, now + leaseMs, now, now, jobId, now, now]);
  return claimed[0] ? toJob(claimed[0]) : null;
}

export async function processJobById(
  db: Db, jobId: string, workerId: string,
  handler: (job: DispatchJob) => Promise<void>,
): Promise<{ job: DispatchJob; status: JobStatus } | null> {
  const job = await claimJobById(db, jobId, workerId);
  if (!job) return null;
  await heartbeatJob(db, job.id, workerId);
  try {
    await handler(job);
    await completeJob(db, job.id, workerId);
    return { job, status: "succeeded" };
  } catch (e) {
    const status = await failJob(db, job.id, workerId,
      e instanceof Error ? e.message : "Job failed.", nowMs(),
      e instanceof RescheduleJobError ? e.rescheduleAt : undefined);
    return { job, status: status ?? "failed" };
  }
}

export async function heartbeatJob(
  db: Db, jobId: string, workerId: string, leaseMs = 60_000, now = nowMs(),
): Promise<boolean> {
  const rows = await db.query(
    `UPDATE dispatch_jobs SET status = 'running', heartbeat_at = ?,
       lease_expires_at = ?, updated_at = ?
     WHERE id = ? AND lease_owner = ? AND status IN ('claimed','running') RETURNING id`,
    [now, now + leaseMs, now, jobId, workerId]);
  return rows.length > 0;
}

export async function completeJob(db: Db, jobId: string, workerId: string): Promise<boolean> {
  const rows = await db.query(
    `UPDATE dispatch_jobs SET status = 'succeeded', lease_owner = NULL,
       lease_expires_at = NULL, updated_at = ?
     WHERE id = ? AND lease_owner = ? AND status IN ('claimed','running') RETURNING id`,
    [nowMs(), jobId, workerId]);
  return rows.length > 0;
}

/** Bounded retries with backoff, then a reviewable dead-letter. */
/** Handler-thrown reschedule: quiet-hours and similar waits requeue
    the job for an exact time without burning a retry attempt. */
export class RescheduleJobError extends Error {
  rescheduleAt: number;
  constructor(message: string, rescheduleAt: number) {
    super(message);
    this.rescheduleAt = rescheduleAt;
  }
}

export async function failJob(
  db: Db, jobId: string, workerId: string, error: string, now = nowMs(),
  rescheduleAt?: number,
): Promise<JobStatus | null> {
  const row = await db.one("SELECT attempts, max_attempts FROM dispatch_jobs WHERE id = ? AND lease_owner = ?",
    [jobId, workerId]);
  if (!row) return null;
  if (rescheduleAt !== undefined) {
    await db.query(
      `UPDATE dispatch_jobs SET status = 'queued', available_at = ?, lease_owner = NULL,
         lease_expires_at = NULL, attempts = CASE WHEN attempts > 0 THEN attempts - 1 ELSE 0 END,
         last_error = ?, updated_at = ?
       WHERE id = ? AND lease_owner = ?`,
      [rescheduleAt, error.slice(0, 1000), now, jobId, workerId]);
    return "queued";
  }
  const dead = num(row.attempts) >= num(row.max_attempts);
  const backoff = Math.min(3600_000, 1000 * 2 ** Math.max(0, num(row.attempts) - 1));
  await db.query(
    `UPDATE dispatch_jobs SET status = ?, available_at = ?, lease_owner = NULL,
       lease_expires_at = NULL, last_error = ?, updated_at = ?
     WHERE id = ? AND lease_owner = ?`,
    [dead ? "dead_letter" : "queued", now + backoff, error.slice(0, 1000), now, jobId, workerId]);
  if (dead) await sendAlert("job_dead_letter", { jobId, error: error.slice(0, 300) });
  return dead ? "dead_letter" : "queued";
}

export async function cancelJob(db: Db, tenantId: string, jobId: string): Promise<boolean> {
  const rows = await db.query(
    `UPDATE dispatch_jobs SET status = 'canceled', lease_owner = NULL,
       lease_expires_at = NULL, updated_at = ?
     WHERE tenant_id = ? AND id = ? AND status IN ('queued','waiting','claimed') RETURNING id`,
    [nowMs(), tenantId, jobId]);
  return rows.length > 0;
}

export async function listJobs(db: Db, tenantId: string, limit = 50): Promise<DispatchJob[]> {
  const rows = await db.query(
    "SELECT * FROM dispatch_jobs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?",
    [tenantId, Math.min(200, Math.max(1, limit))]);
  return rows.map(toJob);
}

/** Process one claimed job with an injected handler (worker entry
    points and tests share this). Handler success completes the job;
    failure retries/dead-letters; a crash leaves the lease to expire. */
export async function processOneJob(
  db: Db, workerId: string,
  handler: (job: DispatchJob) => Promise<void>,
  tenantId?: string,
): Promise<{ job: DispatchJob; status: JobStatus } | null> {
  const job = await claimJob(db, workerId, 60_000, nowMs(), tenantId);
  if (!job) return null;
  await heartbeatJob(db, job.id, workerId);
  try {
    await handler(job);
    await completeJob(db, job.id, workerId);
    return { job, status: "succeeded" };
  } catch (e) {
    const status = await failJob(db, job.id, workerId,
      e instanceof Error ? e.message : "Job failed.", nowMs(),
      e instanceof RescheduleJobError ? e.rescheduleAt : undefined);
    return { job, status: status ?? "failed" };
  }
}

/* --- M: invites --- */

export async function createInvite(
  db: Db, tenantId: string, email: string, role: string, createdBy: string,
): Promise<{ id: string; token: string }> {
  const token = newToken();
  const id = `inv_${randomUUID()}`;
  await db.query(
    `INSERT INTO workspace_invites
       (id, tenant_id, email, role, token_hash, status, expires_at, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    [id, tenantId, email.toLowerCase(), role, tokenHash(token),
     nowMs() + 7 * 24 * 3600_000, createdBy, nowMs()]);
  return { id, token };
}

export async function listInvites(db: Db, tenantId: string) {
  const rows = await db.query(
    "SELECT id, email, role, status, expires_at, created_at FROM workspace_invites WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 100",
    [tenantId]);
  return rows.map((r) => ({
    id: str(r.id), email: str(r.email), role: str(r.role), status: str(r.status),
    expiresAt: num(r.expires_at), createdAt: num(r.created_at),
  }));
}

export async function revokeInvite(db: Db, tenantId: string, inviteId: string): Promise<boolean> {
  const rows = await db.query(
    "UPDATE workspace_invites SET status = 'revoked' WHERE tenant_id = ? AND id = ? AND status = 'pending' RETURNING id",
    [tenantId, inviteId]);
  return rows.length > 0;
}

/** Accept once, atomically, only for the invited email. */
export async function acceptInvite(
  db: Db, token: string, userId: string, email: string,
): Promise<{ ok: true; tenantId: string; role: string } | { ok: false; message: string }> {
  const claimed = await db.query(
    `UPDATE workspace_invites SET status = 'accepted', accepted_at = ?
     WHERE token_hash = ? AND status = 'pending' AND expires_at > ? AND email = ?
     RETURNING tenant_id, role`,
    [nowMs(), tokenHash(token), nowMs(), email.toLowerCase()]);
  if (!claimed[0])
    return { ok: false, message: "That invite is invalid, expired, already used, or for a different email." };
  const tenantId = str(claimed[0].tenant_id);
  const role = str(claimed[0].role);
  /* Accepting an invite never changes an existing member's role:
     an invite addressed to the owner must not demote them. */
  const inserted = await db.query(
    `INSERT INTO tenant_members (tenant_id, user_id, email, role, created_at)
     VALUES (?, ?, ?, ?, ?) ON CONFLICT(tenant_id, user_id) DO NOTHING RETURNING role`,
    [tenantId, userId, email.toLowerCase(), role, nowMs()]);
  if (inserted.length) return { ok: true, tenantId, role };
  const existing = await db.one(
    "SELECT role FROM tenant_members WHERE tenant_id = ? AND user_id = ?", [tenantId, userId]);
  return { ok: true, tenantId, role: existing ? str(existing.role) : role };
}

/* --- C/E: account tokens + suppressions --- */

export async function createAccountToken(
  db: Db, userId: string, purpose: string, payload?: Record<string, unknown>, ttlMs = 3600_000,
): Promise<string> {
  const token = newToken();
  await db.query(
    `INSERT INTO account_tokens (id, user_id, purpose, token_hash, payload, expires_at, used, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
    [`tok_${randomUUID()}`, userId, purpose, tokenHash(token),
     payload ? JSON.stringify(payload) : null, nowMs() + ttlMs, nowMs()]);
  return token;
}

export async function consumeAccountToken(
  db: Db, token: string, purpose: string,
): Promise<{ userId: string; payload: Record<string, unknown> } | null> {
  const claimed = await db.query(
    `UPDATE account_tokens SET used = 1
     WHERE token_hash = ? AND purpose = ? AND used = 0 AND expires_at > ?
     RETURNING user_id, payload`,
    [tokenHash(token), purpose, nowMs()]);
  if (!claimed[0]) return null;
  let payload: Record<string, unknown> = {};
  try { payload = JSON.parse(str(claimed[0].payload || "{}")) as Record<string, unknown>; } catch { /* empty */ }
  return { userId: str(claimed[0].user_id), payload };
}

/** Consume a token only for its own account: a link opened while
    signed in as someone else must not burn the real owner's token
    (account self-service email change, v0.6.3). */
export async function consumeAccountTokenForUser(
  db: Db, token: string, purpose: string, userId: string,
): Promise<{ userId: string; payload: Record<string, unknown> } | null> {
  const claimed = await db.query(
    `UPDATE account_tokens SET used = 1
     WHERE token_hash = ? AND purpose = ? AND user_id = ? AND used = 0 AND expires_at > ?
     RETURNING user_id, payload`,
    [tokenHash(token), purpose, userId, nowMs()]);
  if (!claimed[0]) return null;
  let payload: Record<string, unknown> = {};
  try { payload = JSON.parse(str(claimed[0].payload || "{}")) as Record<string, unknown>; } catch { /* empty */ }
  return { userId: str(claimed[0].user_id), payload };
}

/** Invalidate every outstanding token of the given purposes for an
    account (a new email-change request or a cancel kills the old
    pair, so only the newest links can ever apply). Rows are
    deleted, not marked used, so a cancelled pair can never read
    back as a half-finished pending change. */
export async function invalidateAccountTokens(
  db: Db, userId: string, purposes: string[],
): Promise<void> {
  for (const purpose of purposes)
    await db.query(
      "DELETE FROM account_tokens WHERE user_id = ? AND purpose = ?",
      [userId, purpose]).catch(() => []);
}

export async function suppressEmail(db: Db, email: string, reason: string): Promise<void> {
  await db.query(
    "INSERT INTO email_suppressions (email, reason, created_at) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET reason = excluded.reason",
    [email.toLowerCase(), reason.slice(0, 200), nowMs()]);
}
export async function emailSuppressed(db: Db, email: string): Promise<boolean> {
  return Boolean(await db.one("SELECT email FROM email_suppressions WHERE email = ?", [email.toLowerCase()])
    .catch(() => null));
}

/* --- V: migration ledger --- */

export const migrationChecksum = (sql: string): string =>
  createHash("sha256").update(sql).digest("hex");

export async function recordMigration(
  db: Db, version: string, name: string, sql: string,
): Promise<{ ok: boolean; message: string }> {
  const checksum = migrationChecksum(sql);
  const existing = await db.one("SELECT checksum FROM migration_ledger WHERE version = ?", [version])
    .catch(() => null);
  if (existing) {
    return str(existing.checksum) === checksum
      ? { ok: true, message: `Migration ${version} already applied with the same checksum.` }
      : { ok: false, message: `Migration ${version} was already applied with a DIFFERENT checksum. Stop and forward-fix; do not edit an applied migration.` };
  }
  await db.query(
    "INSERT INTO migration_ledger (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)",
    [version, name, checksum, nowMs()]);
  return { ok: true, message: `Migration ${version} recorded.` };
}

/* --- X: server-confirmed milestones --- */

export const MILESTONES = [
  "signup", "first_blueprint_opened", "first_flow_saved", "connector_connected",
  "first_successful_run", "paid_conversion", "churned",
] as const;

export async function recordMilestone(
  db: Db, milestone: string, userId: string, tenantId?: string | null,
): Promise<boolean> {
  if (!(MILESTONES as readonly string[]).includes(milestone)) return false;
  const inserted = await db.query(
    `INSERT INTO analytics_milestones (id, tenant_id, user_id, milestone, created_at)
     VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, milestone) DO NOTHING RETURNING id`,
    [`ms_${randomUUID()}`, tenantId ?? null, userId, milestone, nowMs()]).catch(() => []);
  return inserted.length > 0;
}

/* --- X/L: privacy-safe support diagnostics --- */

export async function supportDiagnostics(db: Db, tenantId: string) {
  const count = async (sql: string): Promise<number> =>
    num((await db.one(sql, [tenantId]).catch(() => null))?.n);
  return {
    tenantId,
    workflows: await count("SELECT COUNT(*) AS n FROM customer_workflows WHERE tenant_id = ?"),
    runs: await count("SELECT COUNT(*) AS n FROM workflow_runs WHERE tenant_id = ?"),
    queuedJobs: await count("SELECT COUNT(*) AS n FROM dispatch_jobs WHERE tenant_id = ? AND status IN ('queued','claimed','running','waiting')"),
    deadLetterJobs: await count("SELECT COUNT(*) AS n FROM dispatch_jobs WHERE tenant_id = ? AND status = 'dead_letter'"),
    credentialsConnected: await count("SELECT COUNT(*) AS n FROM integration_credentials WHERE tenant_id = ?"),
    members: await count("SELECT COUNT(*) AS n FROM tenant_members WHERE tenant_id = ?"),
    recentAudit: await listAudit(db, tenantId, 20).catch(() => []),
  };
}

/* --- P/R: retention enforcement (worker-scheduled) ---
   Terminal jobs/audit/AI usage: 365 days. Run history follows the
   workspace owner's plan retention (keep in sync with PLAN_LIMITS
   in tenants.ts: free 30, pro/lifetime 180, agency 365 days).
   Waiting/queued work is never deleted by retention. */
export async function enforceRetention(db: Db, now = nowMs()): Promise<Record<string, number>> {
  const day = 24 * 3600_000;
  const del = async (sql: string, params: unknown[]): Promise<number> => {
    const rows = await db.query(sql, params).catch(() => []);
    return rows.length;
  };
  const out: Record<string, number> = {};
  out.jobs = await del(
    `DELETE FROM dispatch_jobs WHERE status IN ('succeeded','canceled','dead_letter','failed')
     AND updated_at < ? RETURNING id`, [now - 365 * day]);
  out.audit = await del(
    "DELETE FROM audit_events WHERE created_at < ? RETURNING id", [now - 365 * day]);
  out.aiUsage = await del(
    "DELETE FROM ai_usage WHERE created_at < ? RETURNING id", [now - 365 * day]);
  out.runs = 0;
  for (const [plan, days] of [["free", 30], ["pro", 180], ["lifetime", 180], ["agency", 365]] as const) {
    out.runs += await del(
      `DELETE FROM workflow_runs WHERE status IN ('done','succeeded','completed','failed','rejected','canceled')
       AND created_at < ? AND tenant_id IN (
         SELECT t.id FROM tenants t
         LEFT JOIN entitlements e ON e.user_id = t.owner_user_id
         WHERE COALESCE(e.plan, 'free') = ?)
       RETURNING id`, [now - days * day, plan]);
  }
  return out;
}
