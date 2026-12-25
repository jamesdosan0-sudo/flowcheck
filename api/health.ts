import { checkoutConfigured, config, dbConfigured, dbProductionSafe, emailConfigured, sessionSecretSafe } from "../production/lib/config.js";
import { getDb, nowMs, type Db } from "../production/lib/db.js";
import { json } from "../production/lib/http.js";

/* FC-38: liveness and readiness are separate.
 * - /health and /health/live: the process is responding. Always ok,
 *   even while the database is down; never use this to route traffic.
 * - /health/ready: dependencies needed to serve users are actually
 *   working (database reachable, migrations applied, session secret
 *   safe in production). 503 when not ready.
 * Neither leaks memory, secrets, connection strings or provider keys.
 * Free/ad-supported: checkout is permanently off; unconfigured ads
 * and email are honest held states, not unreadiness. */

const counts = {
  flagshipTemplates: 100, premiumGenerated: 10000, standardGenerated: 20000,
  generated: 30000, ownWorkflows: 30100, agents: 12,
};

export function liveResponse(): Response {
  return json({
    ok: true, live: true, ...counts,
    indexing: config.indexing ? "on" : "off (noindex everywhere)",
    monetization: "free-ad-supported",
    ads: { configured: config.ads.configured, enabled: config.ads.enabled },
    checkout: { enabled: checkoutConfigured().ready },
  });
}

export async function readyResponse(db: Db = getDb()): Promise<Response> {
  const checks: Record<string, string> = {};
  let database = "not configured";
  if (dbConfigured()) {
    try {
      /* Touch every table readiness depends on, including the FC-35/37
         columns, so "migrations not run" is a readiness failure. */
      const counter = await db.one("SELECT claimed, reserved, next_number FROM founding_counter WHERE id = 1");
      if (!counter) throw new Error("founding counter row missing");
      await db.one("SELECT id FROM users LIMIT 1");
      await db.one("SELECT id, founding_number, reserved_until FROM orders LIMIT 1");
      await db.one("SELECT event_id, status FROM webhook_events LIMIT 1");
      await db.one("SELECT key FROM rate_limits LIMIT 1");
      await db.one("SELECT id FROM submissions LIMIT 1");
      await db.one("SELECT id FROM metric_events LIMIT 1");
      await db.one("SELECT id FROM saved_workflows LIMIT 1");
      await db.one("SELECT user_id FROM entitlements LIMIT 1");
      await db.one("SELECT token_hash FROM sessions LIMIT 1");
      /* 0005 tenant/vault tables: readiness fails until applied. */
      await db.one("SELECT id FROM tenants LIMIT 1");
      await db.one("SELECT tenant_id FROM tenant_members LIMIT 1");
      await db.one("SELECT id FROM customer_workflows LIMIT 1");
      await db.one("SELECT tenant_id FROM integration_credentials LIMIT 1");
      await db.one("SELECT tenant_id FROM engine_outbox LIMIT 1");
      /* 0006 AI settings/usage tables. */
      await db.one("SELECT tenant_id FROM ai_settings LIMIT 1");
      await db.one("SELECT id FROM ai_usage LIMIT 1");
      /* 0007 A-Z durable dispatch/audit/account/invite/ledger tables. */
      await db.one("SELECT id FROM dispatch_jobs LIMIT 1");
      await db.one("SELECT id FROM audit_events LIMIT 1");
      await db.one("SELECT id FROM account_tokens LIMIT 1");
      await db.one("SELECT id FROM workspace_invites LIMIT 1");
      await db.one("SELECT version FROM migration_ledger LIMIT 1");
      await db.one("SELECT id FROM analytics_milestones LIMIT 1");
      /* 0008 QA fix: epoch-ms columns must be BIGINT on Postgres.
         0007 made them 32-bit INTEGER, so paid webhooks, email
         verification and audit writes overflowed while readiness
         still said ok. Probe the real schema: every column below
         must exist, and on Postgres must be bigint. Then write and
         delete one audit row stamped with the current epoch-ms, so
         a column that cannot hold today's value fails readiness. */
      const epochMsColumns: [string, string[]][] = [
        ["account_tokens", ["created_at", "expires_at"]],
        ["analytics_milestones", ["created_at"]],
        ["audit_events", ["created_at"]],
        ["connector_health", ["checked_at", "expires_at"]],
        ["dispatch_jobs", ["available_at", "created_at", "heartbeat_at", "lease_expires_at", "updated_at"]],
        ["email_suppressions", ["created_at"]],
        ["entitlements", ["provider_event_at"]],
        ["message_suppressions", ["created_at"]],
        ["migration_ledger", ["applied_at"]],
        ["sessions", ["last_seen_at"]],
        ["users", ["deleted_at", "email_verified_at"]],
        ["webhook_events", ["applied_at", "next_retry_at", "occurred_at", "received_at", "verified_at"]],
        ["workflow_runs", ["finished_at", "queued_at", "started_at", "approval_assignee"]],
        ["workspace_invites", ["accepted_at", "created_at", "expires_at"]],
        ["orders", ["granted_at", "founding_settled"]],
      ];
      for (const [table, columns] of epochMsColumns)
        await db.one(`SELECT ${columns.join(", ")} FROM ${table} LIMIT 1`);
      if (db.provider === "neon") {
        const wanted = epochMsColumns
          .filter(([table]) => table !== "orders")
          .flatMap(([table, columns]) => columns
            .filter((c) => c !== "approval_assignee")
            .map((c) => `(table_name = '${table}' AND column_name = '${c}')`));
        const row = await db.one(
          `SELECT COUNT(*) AS n FROM information_schema.columns
           WHERE table_schema = 'public' AND data_type = 'bigint'
             AND (${wanted.join(" OR ")})`);
        if (Number(row?.n ?? 0) !== wanted.length)
          throw new Error("epoch-ms columns are not bigint; apply migration 0008");
      }
      /* 0010 account self-service columns. */
      await db.one("SELECT display_name FROM users LIMIT 1");
      await db.one("SELECT ip_address FROM sessions LIMIT 1");
      const probeId = `health_${nowMs()}_${Math.random().toString(36).slice(2, 10)}`;
      await db.query(
        "INSERT INTO audit_events (id, event, created_at) VALUES (?, 'health.schema_probe', ?)",
        [probeId, nowMs()]);
      await db.query("DELETE FROM audit_events WHERE id = ?", [probeId]);
      database = "ok";
    } catch { database = "unreachable or migrations not run"; }
  }
  checks.database = database;
  checks.databaseProductionSafe = dbProductionSafe() ? "ok" : "not configured for this deployment";
  checks.sessionSecret = sessionSecretSafe() ? "ok" : "missing or too short for production";
  const ready = database === "ok" && dbProductionSafe() && sessionSecretSafe();
  return json({
    ok: ready, ready, ...counts,
    indexing: config.indexing ? "on" : "off (noindex everywhere)",
    database: { state: database, productionSafe: dbProductionSafe() },
    email: { configured: emailConfigured() },
    monetization: "free-ad-supported",
    ads: { configured: config.ads.configured, enabled: config.ads.enabled },
    checkout: { enabled: checkoutConfigured().ready },
    checks,
  }, ready ? 200 : 503);
}

export async function GET(req?: Request): Promise<Response> {
  const mode = req ? new URL(req.url).searchParams.get("mode") : null;
  const path = req ? new URL(req.url).pathname : "";
  if (mode === "ready" || path.endsWith("/ready")) return readyResponse();
  return liveResponse();
}
