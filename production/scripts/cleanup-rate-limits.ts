/* FC-34 scheduled retention cleanup for rate_limits.
 * Opportunistic cleanup already runs at most hourly inside rateLimit();
 * run this on a schedule (e.g. daily cron) as the guaranteed sweep:
 *   bun production/scripts/cleanup-rate-limits.ts
 * Deletes rows whose window started more than 24 hours ago (every
 * rate-limit window in FlowCheck is at most 1 hour). Safe to run any
 * time; it never touches a live window. */
import { cleanupRateLimits, RATE_LIMIT_RETENTION_MS } from "../lib/accounts.js";
import { getDb } from "../lib/db.js";

await cleanupRateLimits(getDb());
console.log(`Rate-limit rows older than ${RATE_LIMIT_RETENTION_MS / 3600_000}h deleted.`);
