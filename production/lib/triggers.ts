/* Schedule + inbound webhook triggers (v0.6.1 QA: schedule/webhook
   flows never fired). Schedule triggers are claimed atomically by
   the cron worker; webhook triggers resolve tenant/workflow from a
   hashed token, never from caller-supplied ids. Secrets are stored
   only as SHA-256 hashes and shown once at creation/rotation. */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Db } from "./db.js";

export type TriggerKind = "schedule" | "webhook";
export type WorkflowTrigger = {
  id: string; tenantId: string; workflowId: string; kind: TriggerKind;
  enabled: boolean; time: string | null; days: number[];
  timeZone: string | null; event: Record<string, unknown>;
  nextRunAt: number | null; lastRunAt: number | null;
  hasSecret: boolean; createdBy: string | null;
};

export const hashTriggerValue = (value: string): string =>
  createHash("sha256").update(value).digest("hex");

export function secretMatches(provided: string, storedHash: string | null): boolean {
  if (!provided || !storedHash) return false;
  const a = Buffer.from(hashTriggerValue(provided));
  const b = Buffer.from(storedHash);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const newTriggerToken = (): string => randomBytes(24).toString("base64url");
export const newTriggerSecret = (): string => `fcwh_${randomBytes(24).toString("base64url")}`;

export function validTimeZone(timeZone: string): boolean {
  try { new Intl.DateTimeFormat("en-US", { timeZone }); return true; }
  catch { return false; }
}

/* Offset of a timezone at an instant, via Intl parts. */
function zoneOffsetMs(timeZone: string, at: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hour12: false, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(at));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"),
    get("hour") % 24, get("minute"), get("second"));
  return asUtc - Math.floor(at / 1000) * 1000;
}

/** Next occurrence of HH:MM on the chosen weekdays (0=Sunday) in the
    chosen timezone, strictly after `afterMs`. DST-safe by iterating
    the offset twice. */
export function nextScheduleRun(
  time: string, days: number[], timeZone: string, afterMs: number,
): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!m || !days.length || !validTimeZone(timeZone)) return null;
  const hour = Number(m[1]), minute = Number(m[2]);
  for (let addDays = 0; addDays < 9; addDays++) {
    /* Local date in the zone at afterMs + addDays. */
    const probe = afterMs + addDays * 86400_000;
    const local = new Date(probe + zoneOffsetMs(timeZone, probe));
    if (!days.includes(local.getUTCDay())) continue;
    const localMidnightUtc = Date.UTC(
      local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour, minute);
    let candidate = localMidnightUtc - zoneOffsetMs(timeZone, localMidnightUtc);
    candidate = localMidnightUtc - zoneOffsetMs(timeZone, candidate);
    if (candidate > afterMs) return candidate;
  }
  return null;
}

type Row = Record<string, unknown>;
const toTrigger = (r: Row): WorkflowTrigger => ({
  id: String(r.id), tenantId: String(r.tenant_id), workflowId: String(r.workflow_id),
  kind: String(r.kind) as TriggerKind, enabled: Number(r.enabled) === 1,
  time: r.schedule_time ? String(r.schedule_time) : null,
  days: (() => { try { return JSON.parse(String(r.schedule_days ?? "[]")) as number[]; } catch { return []; } })(),
  timeZone: r.timezone ? String(r.timezone) : null,
  event: (() => { try { return JSON.parse(String(r.event_json ?? "{}")) as Record<string, unknown>; } catch { return {}; } })(),
  nextRunAt: r.next_run_at ? Number(r.next_run_at) : null,
  lastRunAt: r.last_run_at ? Number(r.last_run_at) : null,
  hasSecret: Boolean(r.secret_hash),
  createdBy: r.created_by ? String(r.created_by) : null,
});

export async function listTriggers(
  db: Db, tenantId: string, workflowId: string,
): Promise<WorkflowTrigger[]> {
  const rows = await db.query(
    "SELECT * FROM workflow_triggers WHERE tenant_id = ? AND workflow_id = ? ORDER BY kind",
    [tenantId, workflowId]).catch(() => []);
  return rows.map(toTrigger);
}

export async function saveScheduleTrigger(
  db: Db, tenantId: string, workflowId: string, userId: string,
  input: { enabled: boolean; time: string; days: number[]; timeZone: string;
           event: Record<string, unknown> },
): Promise<WorkflowTrigger> {
  const nextRunAt = input.enabled
    ? nextScheduleRun(input.time, input.days, input.timeZone, Date.now()) : null;
  const now = Date.now();
  const id = `trg_${tenantId}_${workflowId}_schedule`;
  await db.query(
    `INSERT INTO workflow_triggers
       (id, tenant_id, workflow_id, kind, enabled, schedule_time, schedule_days,
        timezone, event_json, next_run_at, created_by, created_at, updated_at)
     VALUES (?, ?, ?, 'schedule', ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (tenant_id, workflow_id, kind) DO UPDATE SET
       enabled = excluded.enabled, schedule_time = excluded.schedule_time,
       schedule_days = excluded.schedule_days, timezone = excluded.timezone,
       event_json = excluded.event_json, next_run_at = excluded.next_run_at,
       updated_at = excluded.updated_at`,
    [id, tenantId, workflowId, input.enabled ? 1 : 0, input.time,
     JSON.stringify(input.days), input.timeZone, JSON.stringify(input.event),
     nextRunAt, userId, now, now]);
  const [saved] = await listTriggers(db, tenantId, workflowId);
  return (await listTriggers(db, tenantId, workflowId)).find((t) => t.kind === "schedule") ?? saved!;
}

export async function saveWebhookTrigger(
  db: Db, tenantId: string, workflowId: string, userId: string,
  input: { enabled: boolean },
): Promise<{ trigger: WorkflowTrigger; token: string; secret: string } | { trigger: WorkflowTrigger }> {
  const existing = (await listTriggers(db, tenantId, workflowId))
    .find((t) => t.kind === "webhook");
  const now = Date.now();
  if (existing && existing.hasSecret) {
    await db.query(
      "UPDATE workflow_triggers SET enabled = ?, updated_at = ? WHERE tenant_id = ? AND workflow_id = ? AND kind = 'webhook'",
      [input.enabled ? 1 : 0, now, tenantId, workflowId]);
    const trigger = (await listTriggers(db, tenantId, workflowId))
      .find((t) => t.kind === "webhook")!;
    return { trigger };
  }
  const token = newTriggerToken();
  const secret = newTriggerSecret();
  const id = `trg_${tenantId}_${workflowId}_webhook`;
  await db.query(
    `INSERT INTO workflow_triggers
       (id, tenant_id, workflow_id, kind, enabled, token_hash, secret_hash,
        created_by, created_at, updated_at)
     VALUES (?, ?, ?, 'webhook', ?, ?, ?, ?, ?, ?)
     ON CONFLICT (tenant_id, workflow_id, kind) DO UPDATE SET
       enabled = excluded.enabled, token_hash = excluded.token_hash,
       secret_hash = excluded.secret_hash, updated_at = excluded.updated_at`,
    [id, tenantId, workflowId, input.enabled ? 1 : 0,
     hashTriggerValue(token), hashTriggerValue(secret), userId, now, now]);
  const trigger = (await listTriggers(db, tenantId, workflowId))
    .find((t) => t.kind === "webhook")!;
  return { trigger, token, secret };
}

export async function rotateWebhookSecret(
  db: Db, tenantId: string, workflowId: string,
): Promise<{ token: string; secret: string } | null> {
  const existing = (await listTriggers(db, tenantId, workflowId))
    .find((t) => t.kind === "webhook");
  if (!existing) return null;
  const token = newTriggerToken();
  const secret = newTriggerSecret();
  await db.query(
    `UPDATE workflow_triggers SET token_hash = ?, secret_hash = ?, enabled = 1, updated_at = ?
     WHERE tenant_id = ? AND workflow_id = ? AND kind = 'webhook'`,
    [hashTriggerValue(token), hashTriggerValue(secret), Date.now(), tenantId, workflowId]);
  return { token, secret };
}

export async function deleteTrigger(
  db: Db, tenantId: string, workflowId: string, kind: TriggerKind,
): Promise<void> {
  await db.query(
    "DELETE FROM workflow_triggers WHERE tenant_id = ? AND workflow_id = ? AND kind = ?",
    [tenantId, workflowId, kind]).catch(() => []);
}

export async function findWebhookTrigger(
  db: Db, token: string,
): Promise<(WorkflowTrigger & { secretHash: string | null }) | null> {
  if (!token || token.length > 200) return null;
  const row = await db.one(
    "SELECT * FROM workflow_triggers WHERE kind = 'webhook' AND token_hash = ?",
    [hashTriggerValue(token)]).catch(() => null);
  if (!row) return null;
  return { ...toTrigger(row), secretHash: row.secret_hash ? String(row.secret_hash) : null };
}

/** Claim due schedule triggers atomically: next_run_at jumps to the
    next future occurrence in the same UPDATE that selects the row,
    so two cron passes cannot fire one occurrence twice and missed
    occurrences fire once, never as a catch-up storm. */
export async function claimDueScheduleTriggers(
  db: Db, nowMs: number, limit = 20,
): Promise<(WorkflowTrigger & { occurrenceAt: number })[]> {
  const rows = await db.query(
    `SELECT * FROM workflow_triggers
     WHERE kind = 'schedule' AND enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?
     ORDER BY next_run_at ASC LIMIT ?`,
    [nowMs, limit]).catch(() => []);
  const claimed: (WorkflowTrigger & { occurrenceAt: number })[] = [];
  for (const row of rows) {
    const trigger = toTrigger(row);
    const occurrenceAt = trigger.nextRunAt!;
    const next = trigger.time && trigger.timeZone
      ? nextScheduleRun(trigger.time, trigger.days, trigger.timeZone, nowMs) : null;
    const updated = await db.query(
      `UPDATE workflow_triggers SET next_run_at = ?, last_run_at = ?, updated_at = ?
       WHERE id = ? AND next_run_at = ? RETURNING id`,
      [next, nowMs, nowMs, trigger.id, occurrenceAt]).catch(() => []);
    if (updated.length) claimed.push({ ...trigger, occurrenceAt, nextRunAt: next });
  }
  return claimed;
}
