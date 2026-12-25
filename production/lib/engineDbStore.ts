/* Transactional (Postgres/Neon or libSQL/SQLite) engine store for
   the SaaS worker: tenant-scoped runs + send outbox with atomic
   claims, so multiple worker replicas can share one database
   without double-sending.

   This is the multi-process counterpart of the engine-only
   package's file store, which is single-process dev storage (one
   server per store file). The Runner's in-process EngineStore
   interface is synchronous, so this async adapter is what a SaaS
   queue worker uses around it: claim the outbox intent here first
   (exactly one replica wins), then execute, then complete it here.

   Every row is tenant-scoped; the primary keys include tenant_id,
   so the same workflow/run/outbox key in two workspaces is two
   unrelated records and neither can claim or complete the other's. */

import { nowMs, num, str, type Db } from "./db.js";

export type OutboxClaim = "claimed" | "duplicate" | "in-progress";

/** Atomically claim a send intent. One replica gets "claimed";
 *  repeats of a completed send get "duplicate"; a claim still in
 *  flight gets "in-progress" (retry later, never resend blindly).
 *  A stale intent (crashed worker) can be reclaimed after
 *  staleMs, again with one conditional UPDATE. */
export async function claimOutbox(
  db: Db, tenantId: string, outboxKey: string, runKey: string,
  workflowId: string, payload: unknown, staleMs = 5 * 60_000,
): Promise<OutboxClaim> {
  const inserted = await db.query(
    `INSERT INTO engine_outbox (tenant_id, outbox_key, run_key, workflow_id, status, payload, attempts, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'intent', ?, 1, ?, ?)
     ON CONFLICT(tenant_id, outbox_key) DO NOTHING RETURNING outbox_key`,
    [tenantId, outboxKey, runKey, workflowId, JSON.stringify(payload ?? {}), nowMs(), nowMs()]);
  if (inserted.length) return "claimed";
  const row = await db.one(
    "SELECT status, updated_at FROM engine_outbox WHERE tenant_id = ? AND outbox_key = ?",
    [tenantId, outboxKey]);
  if (!row) return "in-progress";
  if (str(row.status) === "sent") return "duplicate";
  if (str(row.status) === "unknown") return "in-progress"; // reconcile, never blind resend
  const reclaimed = await db.query(
    `UPDATE engine_outbox SET attempts = attempts + 1, updated_at = ?
     WHERE tenant_id = ? AND outbox_key = ? AND status IN ('intent', 'failed') AND updated_at < ?
     RETURNING outbox_key`,
    [nowMs(), tenantId, outboxKey, nowMs() - staleMs]);
  return reclaimed.length ? "claimed" : "in-progress";
}

export async function completeOutbox(
  db: Db, tenantId: string, outboxKey: string,
  status: "sent" | "failed" | "unknown",
): Promise<boolean> {
  const rows = await db.query(
    "UPDATE engine_outbox SET status = ?, updated_at = ? WHERE tenant_id = ? AND outbox_key = ? RETURNING outbox_key",
    [status, nowMs(), tenantId, outboxKey]);
  return rows.length > 0;
}

export async function putEngineRun(
  db: Db, tenantId: string, runKey: string, workflowId: string,
  status: string, payload: unknown,
): Promise<void> {
  await db.query(
    `INSERT INTO engine_runs (tenant_id, run_key, workflow_id, status, payload, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tenant_id, run_key) DO UPDATE SET status = excluded.status,
       payload = excluded.payload, updated_at = excluded.updated_at`,
    [tenantId, runKey, workflowId, status, JSON.stringify(payload ?? {}), nowMs(), nowMs()]);
}

export async function getEngineRun(db: Db, tenantId: string, runKey: string) {
  const row = await db.one(
    "SELECT run_key, workflow_id, status, payload, created_at, updated_at FROM engine_runs WHERE tenant_id = ? AND run_key = ?",
    [tenantId, runKey]);
  if (!row) return null;
  return {
    runKey: str(row.run_key), workflowId: str(row.workflow_id), status: str(row.status),
    payload: JSON.parse(str(row.payload) || "{}") as unknown,
    createdAt: num(row.created_at), updatedAt: num(row.updated_at),
  };
}

export async function listEngineOutbox(db: Db, tenantId: string, limit = 100) {
  const rows = await db.query(
    "SELECT outbox_key, run_key, workflow_id, status, attempts, created_at, updated_at FROM engine_outbox WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?",
    [tenantId, Math.min(500, Math.max(1, limit))]);
  return rows.map((r) => ({
    outboxKey: str(r.outbox_key), runKey: str(r.run_key), workflowId: str(r.workflow_id),
    status: str(r.status), attempts: num(r.attempts),
    createdAt: num(r.created_at), updatedAt: num(r.updated_at),
  }));
}
