/* FlowCheck dispatch worker: run as a long-lived process or cron
   (FC_WORKER_ONCE=1 for a single pass). Claims due dispatch jobs
   with leases, reconciles billing, enforces retention. Kill switch
   FC_KILL_DISPATCH pauses claiming. No job is reported successful
   until the hosted engine actually ran it. */

import { getDb } from "../lib/db.js";
import { enforceRetention } from "../lib/launch.js";
import { reconcileBilling } from "../lib/payments.js";
import { runDispatchWorkerOnce } from "../lib/workspace.js";

const db = getDb();
const once = process.env.FC_WORKER_ONCE === "1";
const intervalMs = Math.max(1000, Number(process.env.FC_WORKER_INTERVAL_MS ?? 5000) || 5000);
let lastReconcile = 0;
let lastRetention = 0;

async function pass(): Promise<void> {
  for (let i = 0; i < 50; i++) {
    const result = await runDispatchWorkerOnce(db);
    if (!result.processed) break;
    console.log(JSON.stringify({ event: "worker.job", ...result }));
  }
  const now = Date.now();
  if (now - lastReconcile > 3600_000) {
    lastReconcile = now;
    console.log(JSON.stringify({ event: "worker.reconcile", ...(await reconcileBilling(db)) }));
  }
  if (now - lastRetention > 24 * 3600_000) {
    lastRetention = now;
    console.log(JSON.stringify({ event: "worker.retention", ...(await enforceRetention(db)) }));
  }
}

await pass();
if (!once) {
  console.log(JSON.stringify({ event: "worker.started", intervalMs }));
  setInterval(() => { void pass().catch((e) =>
    console.error(JSON.stringify({ event: "worker.error", message: String(e) }))); }, intervalMs);
}
