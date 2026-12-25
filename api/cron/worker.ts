/* Vercel Cron dispatch worker. Shipped vercel.json schedules a
   DAILY pass so a Hobby deploy is never blocked (Hobby allows only
   daily cron). For per-minute schedule triggers and delayed runs,
   use Vercel Pro and change the vercel.json cron schedule to
   "* * * * *", or point an external scheduler at this endpoint
   every minute with Authorization: Bearer <CRON_SECRET>; set
   FC_CRON_MODE=pro to record that choice. The env alone does not
   change Vercel's schedule. Without CRON_SECRET this endpoint
   refuses every call. */

import { timingSafeEqual } from "node:crypto";
import { config } from "../../production/lib/config.js";
import { getDb, type Db } from "../../production/lib/db.js";
import { json } from "../../production/lib/http.js";
import { enforceRetention } from "../../production/lib/launch.js";
import { expireStaleReservations, reconcileBilling } from "../../production/lib/payments.js";
import { fireDueScheduleTriggers, runDispatchWorkerOnce } from "../../production/lib/workspace.js";

export function cronAuthorized(req: Request, secret = config.cronSecret): boolean {
  if (!secret || secret.length < 16) return false;
  const header = req.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function runCronPass(
  db: Db, maxJobs = 20,
): Promise<{ processed: number; statuses: string[]; triggersFired: number }> {
  /* Schedule triggers first: due flows start runs, then the queue
     pass below executes what they queued. */
  const triggers = await fireDueScheduleTriggers(db).catch(() => ({ fired: 0, results: [] }));
  const statuses: string[] = [];
  for (let i = 0; i < maxJobs; i++) {
    const result = await runDispatchWorkerOnce(db, `cron-${process.pid}`);
    if (!result.processed) break;
    statuses.push(result.status ?? "unknown");
  }
  await expireStaleReservations(db).catch(() => 0);
  return { processed: statuses.length, statuses, triggersFired: triggers.fired };
}

export async function GET(req: Request): Promise<Response> {
  if (!config.cronSecret || config.cronSecret.length < 16)
    return json({ ok: false, message: "Cron worker is not configured (CRON_SECRET missing or too short)." }, 503);
  if (!cronAuthorized(req))
    return json({ ok: false, message: "Unauthorized." }, 401);
  try {
    const db = getDb();
    const pass = await runCronPass(db);
    /* Hourly-ish housekeeping rides the same pass; both are
       idempotent and cheap at this scale. */
    const reconcile = await reconcileBilling(db).catch(() => null);
    const retention = await enforceRetention(db).catch(() => null);
    return json({ ok: true, ...pass, reconcile, retention });
  } catch {
    return json({ ok: false, message: "Cron worker pass failed. Jobs stay queued and retry on the next pass." }, 500);
  }
}

export const POST = GET;
