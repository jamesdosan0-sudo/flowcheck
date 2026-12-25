/* FlowCheck standalone server (Bun + SQLite, local/test mode only).
   Free for everyone, no login required, no subscription or checkout:
   monetization is clearly labelled advertising (AdSense once the
   owner configures a real publisher/slot). Legacy payment settings
   are ignored and cannot re-enable checkout. Noindex by default. */
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { Actions } from "../../server/src/actions.js";
import * as schema from "../../server/src/schema.js";
import { isAllowedAgentChoice } from "../../server/src/agentChoice.js";
import {
  agentPage, agentsHub, appPairHub, demoPage, fixToolsPage, helpPage,
  industryHub, legalPage, pricingPage, robotsTxt, sitemap, statusPage,
  notFoundPage, workflowPage, workflowsHub,
} from "../../production/lib/pages.js";
import { handleLlmApi, handleWebhookTrigger, handleWorkspace } from "../../production/lib/workspace.js";
import { csrfProblem } from "../../production/lib/http.js";
import { config } from "../../production/lib/config.js";
import { adsTxtBody } from "../../server/src/monetization.js";
import { ensurePersonalTenant } from "../../production/lib/tenants.js";
import type { Db } from "../../production/lib/db.js";

const ROOT = join(import.meta.dir, "..", "..");
const STANDALONE = join(ROOT, "standalone");
const PORT = ((): number => {
  const raw = process.env.PORT;
  if (raw === undefined || raw.trim() === "") return 3000;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1 || n > 65535)
    throw new Error(`PORT="${raw}" is not valid. Use a whole number between 1 and 65535. Refusing to start.`);
  return n;
})();
const DB_PATH = process.env.DATABASE_PATH
  ? (isAbsolute(process.env.DATABASE_PATH) ? process.env.DATABASE_PATH : join(STANDALONE, process.env.DATABASE_PATH))
  : join(STANDALONE, "flowcheck.db");
const OWNER_EMAIL = (process.env.OWNER_EMAIL ?? "").trim().toLowerCase();
const FOUNDING_CAP = 500;
const PRICES = { pro: 15, pro_annual: 120, lifetime: 150, lifetimeAfterFounding: 299, agency: 49, agency_annual: 390 };
const CHECKOUT_PLANS = ["pro", "pro_annual", "lifetime", "agency", "agency_annual"];
const entitlementPlanOf = (plan: string): string => plan === "lifetime" ? "lifetime" : plan.startsWith("agency") ? "agency" : "pro";

const isWeakSecret = (v: string): boolean => v.length < 32 || /change-?me/i.test(v) || /^(secret|password|changeme)$/i.test(v);
const WEBHOOK_SECRET = process.env.CHECKOUT_WEBHOOK_SECRET ?? "";
const mockRequested = (process.env.CHECKOUT_MODE ?? "disabled").toLowerCase() === "mock";
const mockAcked = process.env.MOCK_CHECKOUT_ACK === "private-staging";
if (mockRequested && mockAcked && isWeakSecret(WEBHOOK_SECRET)) {
  console.error("Refusing to start: mock checkout needs CHECKOUT_WEBHOOK_SECRET set to a long random value (32+ characters), never a published default.");
  process.exit(1);
}
const MOCK_ENABLED = false;
const CHECKOUT_MODE = "disabled";
if (mockRequested)
  console.error("CHECKOUT_MODE=mock ignored: FlowCheck is free and ad-supported; there is no checkout to mock.");
if (!["", "disabled", "mock", "live"].includes((process.env.CHECKOUT_MODE ?? "").toLowerCase()))
  throw new Error(`CHECKOUT_MODE="${process.env.CHECKOUT_MODE}" is not valid. Use disabled or mock. Refusing to start.`);
if ((process.env.CHECKOUT_MODE ?? "").toLowerCase() === "live")
  console.error("CHECKOUT_MODE=live ignored: FlowCheck is free and ad-supported; there is no checkout.");

const SESSION_SECRET = process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32
  ? process.env.SESSION_SECRET
  : randomBytes(32).toString("hex"); // ephemeral: sessions reset on restart, never a known default
const EMAIL_CONFIGURED = Boolean(process.env.EMAIL_WEBHOOK_URL);

const sqlite = new Database(DB_PATH, { create: true });
sqlite.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");
const migrationsDir = [join(import.meta.dir, "migrations"), join(ROOT, "drizzle")].find((d) => existsSync(d));
if (migrationsDir) {
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(join(migrationsDir, file), "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) {
      try { sqlite.exec(stmt); } catch { /* already applied */ }
    }
  }
}
sqlite.exec(`
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, failed_logins INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS reset_tokens (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS entitlements (user_id INTEGER PRIMARY KEY, plan TEXT NOT NULL DEFAULT 'free', included_agent TEXT, founding_number INTEGER, status TEXT NOT NULL DEFAULT 'active', updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, plan TEXT NOT NULL, amount INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', provider TEXT NOT NULL DEFAULT 'mock', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS webhook_events (event_id TEXT PRIMARY KEY, type TEXT NOT NULL, processed_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS founding_counter (id INTEGER PRIMARY KEY, claimed INTEGER NOT NULL DEFAULT 0, reserved INTEGER NOT NULL DEFAULT 0, cap INTEGER NOT NULL DEFAULT 500);
INSERT OR IGNORE INTO founding_counter (id, claimed, reserved, cap) VALUES (1, 0, 0, ${FOUNDING_CAP});
CREATE TABLE IF NOT EXISTS tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, owner_user_id TEXT NOT NULL, personal INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tenant_members (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, email TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member', created_at INTEGER NOT NULL, PRIMARY KEY (tenant_id, user_id));
CREATE TABLE IF NOT EXISTS customer_workflows (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, created_by TEXT NOT NULL, name TEXT NOT NULL, definition TEXT NOT NULL, folder TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT 'blank', archived INTEGER NOT NULL DEFAULT 0, paused INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS workflow_runs (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, workflow_id TEXT NOT NULL, idempotency_key TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', detail TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (tenant_id, workflow_id, idempotency_key));
CREATE TABLE IF NOT EXISTS integration_credentials (tenant_id TEXT NOT NULL, provider TEXT NOT NULL, label TEXT NOT NULL, ciphertext TEXT NOT NULL, key_id TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (tenant_id, provider));
CREATE TABLE IF NOT EXISTS engine_outbox (tenant_id TEXT NOT NULL, outbox_key TEXT NOT NULL, run_key TEXT NOT NULL, workflow_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'intent', payload TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (tenant_id, outbox_key));
CREATE TABLE IF NOT EXISTS engine_runs (tenant_id TEXT NOT NULL, run_key TEXT NOT NULL, workflow_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', payload TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (tenant_id, run_key));
CREATE TABLE IF NOT EXISTS ai_settings (tenant_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0, free_tier_acknowledged INTEGER NOT NULL DEFAULT 0, redact_pii INTEGER NOT NULL DEFAULT 1, model TEXT NOT NULL DEFAULT 'gemini-flash-lite-latest', updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ai_usage (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, task TEXT NOT NULL, source TEXT NOT NULL, model TEXT, prompt_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, total_tokens INTEGER NOT NULL DEFAULT 0, cached INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ai_usage_tenant_idx ON ai_usage(tenant_id, created_at);
CREATE TABLE IF NOT EXISTS dispatch_jobs (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, workflow_id TEXT, run_id TEXT, kind TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 5, available_at INTEGER NOT NULL, lease_owner TEXT, lease_expires_at INTEGER, heartbeat_at INTEGER, last_error TEXT, idempotency_key TEXT NOT NULL, correlation_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (tenant_id, idempotency_key));
CREATE TABLE IF NOT EXISTS audit_events (id TEXT PRIMARY KEY, tenant_id TEXT, user_id TEXT, event TEXT NOT NULL, resource TEXT, detail TEXT, correlation_id TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS account_tokens (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, purpose TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, payload TEXT, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS email_suppressions (email TEXT PRIMARY KEY, reason TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS workspace_invites (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, email TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member', token_hash TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'pending', expires_at INTEGER NOT NULL, created_by TEXT, created_at INTEGER NOT NULL, accepted_at INTEGER);
CREATE TABLE IF NOT EXISTS llm_api_keys (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, created_by TEXT NOT NULL, name TEXT NOT NULL, key_prefix TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, scopes TEXT NOT NULL, workflow_ids TEXT, rate_limit_per_hour INTEGER NOT NULL DEFAULT 60, approval_required INTEGER NOT NULL DEFAULT 1, expires_at INTEGER, last_used_at INTEGER, revoked_at INTEGER, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS llm_api_keys_tenant_idx ON llm_api_keys(tenant_id, created_at);
CREATE TABLE IF NOT EXISTS llm_provider_settings (tenant_id TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL DEFAULT '', base_url TEXT NOT NULL DEFAULT '', fallback_order INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, PRIMARY KEY (tenant_id, provider));
CREATE TABLE IF NOT EXISTS llm_api_calls (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, key_id TEXT, workflow_id TEXT, action TEXT NOT NULL, status TEXT NOT NULL, detail TEXT, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS llm_api_calls_tenant_idx ON llm_api_calls(tenant_id, created_at);
CREATE TABLE IF NOT EXISTS migration_ledger (version TEXT PRIMARY KEY, name TEXT NOT NULL, checksum TEXT, applied_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS analytics_milestones (id TEXT PRIMARY KEY, tenant_id TEXT, user_id TEXT, milestone TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (user_id, milestone));
CREATE TABLE IF NOT EXISTS connector_health (tenant_id TEXT NOT NULL, provider TEXT NOT NULL, status TEXT NOT NULL, detail TEXT, checked_at INTEGER NOT NULL, expires_at INTEGER, PRIMARY KEY (tenant_id, provider));
CREATE TABLE IF NOT EXISTS message_suppressions (tenant_id TEXT NOT NULL, recipient TEXT NOT NULL, channel TEXT NOT NULL DEFAULT 'any', reason TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (tenant_id, recipient, channel));
CREATE TABLE IF NOT EXISTS password_reset_tokens (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS subscriptions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, tenant_id TEXT, provider TEXT NOT NULL, provider_customer_id TEXT, provider_subscription_id TEXT NOT NULL, plan TEXT NOT NULL, entitlement_plan TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', current_period_end INTEGER, cancel_at INTEGER, order_id TEXT, provider_transaction_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (provider, provider_subscription_id));
CREATE TABLE IF NOT EXISTS refund_ledger (id TEXT PRIMARY KEY, provider TEXT NOT NULL, adjustment_id TEXT NOT NULL, user_id TEXT, order_id TEXT, provider_transaction_id TEXT, provider_subscription_id TEXT, amount_cents INTEGER NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'USD', status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (provider, adjustment_id));
CREATE TABLE IF NOT EXISTS workflow_triggers (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, workflow_id TEXT NOT NULL, kind TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, schedule_time TEXT, schedule_days TEXT, timezone TEXT, event_json TEXT, token_hash TEXT, secret_hash TEXT, next_run_at INTEGER, last_run_at INTEGER, created_by TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (tenant_id, workflow_id, kind));
CREATE INDEX IF NOT EXISTS workflow_triggers_due_idx ON workflow_triggers(kind, enabled, next_run_at);
CREATE UNIQUE INDEX IF NOT EXISTS workflow_triggers_token_idx ON workflow_triggers(token_hash) WHERE token_hash IS NOT NULL;
`);
for (const alter of [
  "ALTER TABLE orders ADD COLUMN founding_number INTEGER",
  "ALTER TABLE orders ADD COLUMN reserved_until INTEGER",
  "ALTER TABLE orders ADD COLUMN tenant_id TEXT",
  "ALTER TABLE orders ADD COLUMN amount_cents INTEGER",
  "ALTER TABLE orders ADD COLUMN currency TEXT NOT NULL DEFAULT 'USD'",
  "ALTER TABLE founding_counter ADD COLUMN next_number INTEGER NOT NULL DEFAULT 1",
  "ALTER TABLE users ADD COLUMN email_verified_at INTEGER",
  "ALTER TABLE users ADD COLUMN deleted_at INTEGER",
  "ALTER TABLE users ADD COLUMN mfa_enabled INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE sessions ADD COLUMN created_at INTEGER",
  "ALTER TABLE sessions ADD COLUMN user_agent TEXT",
  "ALTER TABLE sessions ADD COLUMN ip_hash TEXT",
  "ALTER TABLE sessions ADD COLUMN last_seen_at INTEGER",
  "ALTER TABLE users ADD COLUMN display_name TEXT",
  "ALTER TABLE sessions ADD COLUMN ip_address TEXT",
  "ALTER TABLE webhook_events ADD COLUMN provider TEXT",
  "ALTER TABLE webhook_events ADD COLUMN payload_hash TEXT",
  "ALTER TABLE webhook_events ADD COLUMN status TEXT",
  "ALTER TABLE webhook_events ADD COLUMN state TEXT",
  "ALTER TABLE webhook_events ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE webhook_events ADD COLUMN last_error TEXT",
  "ALTER TABLE webhook_events ADD COLUMN occurred_at INTEGER",
  "ALTER TABLE webhook_events ADD COLUMN next_retry_at INTEGER",
  "ALTER TABLE webhook_events ADD COLUMN received_at INTEGER",
  "ALTER TABLE webhook_events ADD COLUMN verified_at INTEGER",
  "ALTER TABLE webhook_events ADD COLUMN applied_at INTEGER",
  "ALTER TABLE entitlements ADD COLUMN provider TEXT",
  "ALTER TABLE entitlements ADD COLUMN provider_customer_id TEXT",
  "ALTER TABLE entitlements ADD COLUMN provider_subscription_id TEXT",
  "ALTER TABLE entitlements ADD COLUMN current_period_end INTEGER",
  "ALTER TABLE entitlements ADD COLUMN cancel_at INTEGER",
  "ALTER TABLE entitlements ADD COLUMN provider_event_at INTEGER",
  "ALTER TABLE entitlements ADD COLUMN tenant_id TEXT",
  "ALTER TABLE customer_workflows ADD COLUMN definition_version INTEGER NOT NULL DEFAULT 2",
  "ALTER TABLE workflow_runs ADD COLUMN queued_at INTEGER",
  "ALTER TABLE workflow_runs ADD COLUMN started_at INTEGER",
  "ALTER TABLE workflow_runs ADD COLUMN finished_at INTEGER",
  "ALTER TABLE orders ADD COLUMN provider_transaction_id TEXT",
  "ALTER TABLE orders ADD COLUMN provider_customer_id TEXT",
  "ALTER TABLE orders ADD COLUMN provider_subscription_id TEXT",
  "ALTER TABLE orders ADD COLUMN provider_price_id TEXT",
]) { try { sqlite.exec(alter); } catch { /* already applied */ } }
sqlite.exec("UPDATE orders SET tenant_id='ten_' || user_id WHERE tenant_id IS NULL");
sqlite.exec("UPDATE orders SET amount_cents=amount*100 WHERE amount_cents IS NULL");
/* Backfill personal workspaces for accounts created before tenants. */
sqlite.exec("INSERT OR IGNORE INTO tenants (id, name, owner_user_id, personal, created_at) SELECT 'ten_' || id, email, CAST(id AS TEXT), 1, created_at FROM users");
sqlite.exec("INSERT OR IGNORE INTO tenant_members (tenant_id, user_id, email, role, created_at) SELECT 'ten_' || id, CAST(id AS TEXT), email, 'owner', created_at FROM users");
/* Db adapter so the shared workspace handler (production/lib) runs
   unchanged on this local SQLite database. */
const workspaceDb: Db = {
  provider: "sqlite-local",
  async query(sql, params = []) {
    return sqlite.query(sql).all(...(params as never[])) as Record<string, unknown>[];
  },
  async one(sql, params = []) {
    return (sqlite.query(sql).get(...(params as never[])) as Record<string, unknown> | null) ?? null;
  },
  async exec(sql) { sqlite.exec(sql); },
};
sqlite.exec("UPDATE founding_counter SET next_number = MAX(next_number, claimed + reserved + 1) WHERE id=1");
sqlite.exec("CREATE UNIQUE INDEX IF NOT EXISTS orders_one_pending_idx ON orders(user_id, plan) WHERE status='pending'");
/* Reconcile the counter once at boot from existing entitlements, so a
   database created before the counter existed keeps its founding count. */
{
  const paid = sqlite.query("SELECT COUNT(*) AS n FROM entitlements WHERE founding_number IS NOT NULL").get() as { n: number };
  const counter = sqlite.query("SELECT claimed FROM founding_counter WHERE id=1").get() as { claimed: number };
  if (paid.n > counter.claimed)
    sqlite.query("UPDATE founding_counter SET claimed=? WHERE id=1").run(paid.n);
}
const db = drizzle(sqlite, { schema });

const now = () => Date.now();
const sha = (v: string) => createHmac("sha256", SESSION_SECRET).update(v).digest("hex");
const PASSWORD_MAX = 128; // FC-33: reject before hashing
function hashPassword(pw: string): string {
  if (pw.length > PASSWORD_MAX) throw new Error(`Password must be at most ${PASSWORD_MAX} characters.`);
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(pw, salt, 64).toString("hex")}`;
}
function verifyPassword(pw: string, stored: string): boolean {
  if (pw.length > 512) return false; // legacy >128 still verifies; unbounded never hashes
  const [salt = "", hash = ""] = stored.split(":");
  const candidate = scryptSync(pw, salt, 64);
  const expected = Buffer.from(hash, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}
type User = { id: number; email: string };
function sessionUser(req: Request): User | null {
  const cookie = req.headers.get("cookie") ?? "";
  const token = /(?:^|;\s*)fc_session=([^;]+)/.exec(cookie)?.[1];
  if (!token) return null;
  const row = sqlite.query("SELECT u.id, u.email, s.last_seen_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?")
    .get(sha(token), now()) as (User & { last_seen_at: number | null }) | null;
  if (!row) return null;
  if (now() - (row.last_seen_at ?? 0) > 5 * 60_000) {
    try { sqlite.query("UPDATE sessions SET last_seen_at=? WHERE token_hash=?").run(now(), sha(token)); } catch { /* best effort */ }
  }
  return { id: row.id, email: row.email };
}
function profileOf(userId: number): { displayName: string | null; emailVerifiedAt: number | null; createdAt: number | null } {
  const row = sqlite.query("SELECT display_name, email_verified_at, created_at FROM users WHERE id=?")
    .get(userId) as { display_name: string | null; email_verified_at: number | null; created_at: number } | null;
  return {
    displayName: row?.display_name ?? null,
    emailVerifiedAt: row?.email_verified_at ?? null,
    createdAt: row?.created_at ?? null,
  };
}
function entitlement(userId: number) {
  return sqlite.query("SELECT plan, included_agent, founding_number, status FROM entitlements WHERE user_id=?")
    .get(userId) as { plan: string; included_agent: string | null; founding_number: number | null; status: string } | null;
}
/* Free product: everyone is entitled to everything, signed in or not.
   Owner-only data uses isOwnerUser below, never this. */
function isEntitled(_user: User | null): boolean { return true; }
function isOwnerUser(user: User | null): boolean {
  return Boolean(user && OWNER_EMAIL && user.email === OWNER_EMAIL);
}
function foundingCount(): number {
  const r = sqlite.query("SELECT claimed, reserved FROM founding_counter WHERE id=1").get() as { claimed: number; reserved: number };
  return r.claimed + r.reserved;
}
/* FC-35: atomic founding reservation (single sync UPDATE; standalone is
   one process and bun:sqlite calls never interleave mid-statement). */
function reserveFounding(): number | null {
  const row = sqlite.query(
    "UPDATE founding_counter SET reserved=reserved+1, next_number=next_number+1 WHERE id=1 AND claimed+reserved<cap RETURNING next_number",
  ).get() as { next_number: number } | null;
  return row ? row.next_number - 1 : null;
}
function releaseFounding(): void {
  sqlite.query("UPDATE founding_counter SET reserved=CASE WHEN reserved>0 THEN reserved-1 ELSE 0 END WHERE id=1").run();
}
function expireStaleReservations(): void {
  const stale = sqlite.query(
    "UPDATE orders SET status='expired' WHERE status='pending' AND founding_number IS NOT NULL AND reserved_until IS NOT NULL AND reserved_until<? RETURNING id",
  ).all(now()) as { id: number }[];
  if (stale.length)
    sqlite.query("UPDATE founding_counter SET reserved=CASE WHEN reserved>=? THEN reserved-? ELSE 0 END WHERE id=1")
      .run(stale.length, stale.length);
  sqlite.query("UPDATE orders SET status='expired' WHERE status='pending' AND founding_number IS NULL AND created_at<?")
    .run(now() - 2 * 3600_000);
}

export const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy": "default-src 'self'; script-src 'self' 'unsafe-inline' https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.doubleclick.net https://*.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self' https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.doubleclick.net https://*.google.com https://*.googleadservices.com; frame-src https://googleads.g.doubleclick.net https://tpc.googlesyndication.com https://*.googlesyndication.com https://*.doubleclick.net; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "x-robots-tag": "noindex, nofollow",
};
const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...SECURITY_HEADERS, ...headers } });
const html = (body: string, status = 200) =>
  new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", ...SECURITY_HEADERS } });
/* FC-31: byte limits before parsing, declared length AND streamed
   body. Auth 16KB, checkout/choose-agent 4KB/16KB, actions 2.6MB
   (Fix Tools blueprint), webhook 1MB. */
const BODY_LIMITS = { auth: 16_384, checkout: 4_096, actions: 2_600_000, webhook: 1_000_000, workspace: 512_000 } as const;
class HttpError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }
async function readBodyLimited(req: Request, maxBytes: number): Promise<string> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes)
    throw new HttpError(413, "That request is too large. Send a smaller one and try again.");
  if (!req.body) {
    const text = await req.text();
    if (new TextEncoder().encode(text).length > maxBytes)
      throw new HttpError(413, "That request is too large. Send a smaller one and try again.");
    return text;
  }
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new HttpError(413, "That request is too large. Send a smaller one and try again.");
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(merged);
}
async function body(req: Request, maxBytes: number = BODY_LIMITS.auth): Promise<Record<string, unknown>> {
  const raw = await readBodyLimited(req, maxBytes);
  if (!raw.trim()) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v))
      throw new HttpError(400, "That request could not be read. Check it and try again.");
    return v as Record<string, unknown>;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, "That request could not be read. Check it and try again.");
  }
}
function startSession(req: Request, userId: number): string {
  const token = randomBytes(32).toString("hex");
  const ip = clientIp(req).slice(0, 64);
  try {
    sqlite.query(`INSERT INTO sessions (token_hash, user_id, expires_at, created_at, user_agent, ip_hash, ip_address, last_seen_at)
      VALUES (?,?,?,?,?,?,?,?)`)
      .run(sha(token), userId, now() + 30 * 24 * 3600_000, now(),
        (req.headers.get("user-agent") ?? "").slice(0, 300) || null,
        sha(ip), ip, now());
  } catch {
    sqlite.query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)")
      .run(sha(token), userId, now() + 30 * 24 * 3600_000);
  }
  return `fc_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${30 * 24 * 3600}${process.env.COOKIE_SECURE === "1" ? "; Secure" : ""}`;
}
async function sendEmail(to: string, subject: string, text: string): Promise<boolean> {
  const url = process.env.EMAIL_WEBHOOK_URL;
  if (!url) return false;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...(process.env.EMAIL_API_KEY ? { authorization: `Bearer ${process.env.EMAIL_API_KEY}` } : {}) },
      body: JSON.stringify({ to, subject, text }),
      signal: AbortSignal.timeout(10000),
    });
    return res.ok;
  } catch { return false; }
}

/* Per-IP rate limits (in-memory; standalone is a single local process). */
const rateBuckets = new Map<string, { start: number; count: number }>();
let lastRatePrune = 0;
function rateLimit(key: string, max: number, windowMs: number): boolean {
  const t = now();
  /* FC-34: prune expired buckets at most hourly (retention: windows
     are at most 1 hour; buckets older than 24h are always dead). */
  if (t - lastRatePrune > 3600_000) {
    lastRatePrune = t;
    for (const [k, b] of rateBuckets) if (b.start + 24 * 3600_000 <= t) rateBuckets.delete(k);
  }
  /* FC-32: check-and-increment is one synchronous step with no await,
     so concurrent requests cannot interleave inside it. */
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.start + windowMs <= t) { rateBuckets.set(key, { start: t, count: 1 }); return true; }
  if (bucket.count >= max) return false;
  bucket.count += 1;
  return true;
}
let serverRef: { requestIP: (req: Request) => { address: string } | null } | null = null;
function clientIp(req: Request): string {
  /* Spoof-resistant (24 Dec QA): without TRUST_PROXY the socket address
     is the only truth. Behind a trusted proxy, take the LAST valid
     x-forwarded-for entry (appended by that proxy), never the first
     client-supplied value, and only if it is a real IP address. */
  if (process.env.TRUST_PROXY === "1") {
    const parts = (req.headers.get("x-forwarded-for") ?? "").split(",").map((p) => p.trim()).filter(Boolean);
    for (let i = parts.length - 1; i >= 0; i--) {
      const candidate = parts[i]!.toLowerCase();
      const v4 = /^(\d{1,3}\.){3}\d{1,3}$/.test(candidate) &&
        candidate.split(".").every((p) => Number(p) <= 255 && String(Number(p)) === p);
      const v6 = candidate.length <= 45 && /^[0-9a-f:]+$/.test(candidate) && candidate.includes(":") &&
        !candidate.includes(":::") && candidate.split(":").every((g) => g.length <= 4);
      if (v4 || v6) return candidate;
    }
  }
  return serverRef?.requestIP(req)?.address ?? "local";
}

function grantEntitlement(userId: number, plan: string, reservedNumber: number | null = null): boolean {
  const existing = entitlement(userId);
  if (existing?.plan === "lifetime" && existing.status === "active" && plan !== "lifetime") {
    if (reservedNumber) releaseFounding();
    return false; // never downgrade Lifetime
  }
  let founding = existing?.founding_number ?? null;
  if (plan === "lifetime" && founding && reservedNumber) releaseFounding();
  else if (plan === "lifetime" && !founding && reservedNumber) {
    sqlite.query("UPDATE founding_counter SET claimed=claimed+1, reserved=CASE WHEN reserved>0 THEN reserved-1 ELSE 0 END WHERE id=1").run();
    founding = reservedNumber;
  } else if (plan === "lifetime" && !founding) {
    const row = sqlite.query(
      "UPDATE founding_counter SET claimed=claimed+1, next_number=next_number+1 WHERE id=1 AND claimed+reserved<cap RETURNING next_number",
    ).get() as { next_number: number } | null;
    founding = row ? row.next_number - 1 : null;
  } else if (reservedNumber) releaseFounding();
  sqlite.query(`INSERT INTO entitlements (user_id, plan, founding_number, status, updated_at) VALUES (?,?,?,'active',?)
    ON CONFLICT(user_id) DO UPDATE SET plan=excluded.plan, founding_number=COALESCE(entitlements.founding_number, excluded.founding_number), status='active', updated_at=excluded.updated_at`)
    .run(userId, plan, founding, now());
  return true;
}
function revokeEntitlement(userId: number, status: string) {
  const existing = entitlement(userId);
  if (existing?.plan === "lifetime" && status !== "refunded") return; // a subscription cancel never removes Lifetime
  sqlite.query("UPDATE entitlements SET plan='free', status=?, updated_at=? WHERE user_id=?").run(status, now(), userId);
}

async function handleWebhook(req: Request): Promise<Response> {
  if (!MOCK_ENABLED)
    return json({ ok: false, message: "Webhook is disabled. No payment provider is connected to this server." }, 503);
  let raw: string;
  try { raw = await readBodyLimited(req, BODY_LIMITS.webhook); }
  catch (e) { if (e instanceof HttpError) return json({ ok: false, message: e.message }, e.status); throw e; }
  const signature = req.headers.get("x-flowcheck-signature") ?? "";
  const expected = createHmac("sha256", WEBHOOK_SECRET).update(raw).digest("hex");
  const a = Buffer.from(signature), b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return json({ ok: false, message: "Bad signature." }, 401);
  let event: { id?: string; type?: string; userId?: number; plan?: string; orderId?: number };
  try { event = JSON.parse(raw); } catch { return json({ ok: false, message: "Bad JSON." }, 400); }
  if (!event.id || !event.type || !event.userId) return json({ ok: false, message: "Missing event fields." }, 400);
  /* FC-37: atomic claim on the event_id primary key; concurrent
     duplicate deliveries cannot both process. FC-36: an order id is
     always required here (no legacy path in standalone). */
  const claim = sqlite.query("INSERT OR IGNORE INTO webhook_events (event_id, type, processed_at) VALUES (?,?,?)")
    .run(event.id, event.type, now());
  if (!claim.changes) return json({ ok: true, duplicate: true });
  const unclaim = () => sqlite.query("DELETE FROM webhook_events WHERE event_id=?").run(event.id ?? "");
  /* Only a real user with a real matching order can change entitlement or
     take a founding place. Forged events for invented users are refused
     before anything is recorded. */
  const user = sqlite.query("SELECT id FROM users WHERE id=?").get(event.userId) as { id: number } | null;
  if (!user) { unclaim(); return json({ ok: false, message: "Unknown account. Event refused." }, 422); }
  if (event.type === "checkout.completed") {
    if (!event.plan || !CHECKOUT_PLANS.includes(event.plan)) {
      unclaim();
      return json({ ok: false, message: "Unknown plan. Event refused." }, 422);
    }
    expireStaleReservations();
    /* Atomic pending->paid: a second delivery of the same payment
       (different event id) grants nothing twice. */
    const paid = event.orderId
      ? sqlite.query(
          "UPDATE orders SET status='paid' WHERE id=? AND user_id=? AND plan=? AND status IN ('pending','expired') RETURNING founding_number, reserved_until",
        ).get(event.orderId, event.userId, event.plan) as { founding_number: number | null; reserved_until: number | null } | null
      : null;
    if (!paid) {
      const existing = event.orderId
        ? sqlite.query("SELECT status FROM orders WHERE id=? AND user_id=? AND plan=?").get(event.orderId, event.userId, event.plan) as { status: string } | null
        : null;
      if (existing?.status === "paid") return json({ ok: true, duplicate: true });
      unclaim();
      return json({ ok: false, message: "No matching order. Event refused." }, 422);
    }
    const held = paid.founding_number !== null && paid.reserved_until !== null && paid.reserved_until > now()
      ? paid.founding_number : null;
    grantEntitlement(event.userId, entitlementPlanOf(event.plan), held);
    return json({ ok: true });
  }
  if (event.type === "subscription.canceled" || event.type === "charge.refunded") {
    revokeEntitlement(event.userId, event.type === "charge.refunded" ? "refunded" : "canceled");
    return json({ ok: true });
  }
  return json({ ok: true, ignored: "unknown event type" });
}

function plainActionError(e: unknown): string {
  const err = e as { name?: string; issues?: { path?: unknown[]; message?: string }[]; message?: string };
  if (err?.name === "ZodError" && Array.isArray(err.issues) && err.issues.length) {
    const first = err.issues[0]!;
    const field = Array.isArray(first.path) && first.path.length ? String(first.path[first.path.length - 1]) : "";
    if (field === "problem") return "Describe the problem in a short sentence (at least 8 characters).";
    if (field === "url") return "Check the email or link you entered and try again.";
    return "Check what you entered and try again. One field is missing, too short or too long.";
  }
  const message = err?.message ?? "";
  return message && message.length < 200 && !message.startsWith("[") && !message.startsWith("{")
    ? message
    : "That did not go through. Check what you entered and try again.";
}

/* --- Account self-service (v0.6.3), standalone parity with
   api/auth: profile, both-inboxes email change, sessions with
   device/IP/time, password-reauth JSON export, support, delete
   with typed confirm + retention note. Checkout stays disabled
   or mock-only here; there is no live subscription to cancel. */
const RETENTION_NOTE =
  "Deleting removes your account, personal workspace, flows, runs, " +
  "encrypted credentials, sessions and tokens from FlowCheck. " +
  "Security audit events (event type and time, tied to a deleted " +
  "account id, no email or message content) and email opt-out " +
  "records are kept for fraud prevention and to honour opt-outs. " +
  "The payment provider keeps its own invoices and tax records " +
  "as the law requires. Backups are purged within 30 days.";
const emailOkLocal = (v: string): boolean =>
  v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
function accountTokenCreate(userId: number, purpose: string,
  payload: Record<string, unknown>, ttlMs: number): string {
  const token = randomBytes(32).toString("hex");
  sqlite.query(`INSERT INTO account_tokens (id, user_id, purpose, token_hash, payload, expires_at, used, created_at)
    VALUES (?,?,?,?,?,?,0,?)`)
    .run(`tok_${randomBytes(16).toString("hex")}`, String(userId), purpose,
      sha(token), JSON.stringify(payload), now() + ttlMs, now());
  return token;
}
function accountTokenConsume(userId: number, purpose: string, token: string):
  Record<string, unknown> | null {
  const row = sqlite.query(
    `UPDATE account_tokens SET used=1 WHERE token_hash=? AND purpose=? AND user_id=?
       AND used=0 AND expires_at>? RETURNING payload`)
    .get(sha(token), purpose, String(userId), now()) as { payload: string | null } | null;
  if (!row) return null;
  try { return JSON.parse(row.payload || "{}") as Record<string, unknown>; }
  catch { return {}; }
}
function accountTokensInvalidate(userId: number, purposes: string[]): void {
  for (const purpose of purposes) {
    try {
      sqlite.query("DELETE FROM account_tokens WHERE user_id=? AND purpose=?")
        .run(String(userId), purpose);
    } catch { /* table may not exist on very old DBs */ }
  }
}
type PendingChange = {
  newEmail: string; currentApproved: boolean; newConfirmed: boolean; expiresAt: number;
};
function pendingEmailChangeLocal(userId: number, includeCompleted = false): PendingChange | null {
  let rows: { purpose: string; payload: string | null; used: number; expires_at: number }[] = [];
  try {
    rows = sqlite.query(
      `SELECT purpose, payload, used, expires_at FROM account_tokens
       WHERE user_id=? AND purpose IN ('change_email_current','change_email_new')
         AND expires_at>? ORDER BY created_at DESC`)
      .all(String(userId), now()) as typeof rows;
  } catch { return null; }
  let latest: { changeId: string; newEmail: string; expiresAt: number } | null = null;
  for (const r of rows) {
    try {
      const p = JSON.parse(r.payload || "{}") as Record<string, unknown>;
      if (p.changeId && p.newEmail) {
        latest = { changeId: String(p.changeId), newEmail: String(p.newEmail), expiresAt: r.expires_at };
        break;
      }
    } catch { /* ignore */ }
  }
  if (!latest) return null;
  const side = (purpose: string): boolean => rows.some((r) => {
    if (r.purpose !== purpose || r.used !== 1) return false;
    try {
      const p = JSON.parse(r.payload || "{}") as Record<string, unknown>;
      return String(p.changeId) === latest!.changeId;
    } catch { return false; }
  });
  const currentApproved = side("change_email_current");
  const newConfirmed = side("change_email_new");
  if (currentApproved && newConfirmed && !includeCompleted) return null; // already applied
  return {
    newEmail: latest.newEmail, currentApproved, newConfirmed,
    expiresAt: latest.expiresAt,
  };
}
function applyEmailChangeLocal(user: User, currentHash: string | null):
  { applied: boolean; pending: PendingChange | null; conflict?: boolean } {
  const pending = pendingEmailChangeLocal(user.id, true);
  if (!pending || !pending.currentApproved || !pending.newConfirmed)
    return { applied: false, pending };
  const taken = sqlite.query("SELECT id FROM users WHERE email=? AND id<>?")
    .get(pending.newEmail, user.id);
  if (taken) return { applied: false, pending, conflict: true };
  sqlite.query("UPDATE users SET email=?, email_verified_at=? WHERE id=?")
    .run(pending.newEmail, now(), user.id);
  try {
    sqlite.query("UPDATE tenant_members SET email=? WHERE user_id=?")
      .run(pending.newEmail, String(user.id));
  } catch { /* best effort */ }
  accountTokensInvalidate(user.id,
    ["change_email_current", "change_email_new", "change_email", "email_verify"]);
  try { sqlite.query("DELETE FROM reset_tokens WHERE user_id=?").run(user.id); } catch { /* ok */ }
  if (currentHash)
    sqlite.query("DELETE FROM sessions WHERE user_id=? AND token_hash<>?")
      .run(user.id, currentHash);
  return { applied: true, pending: null };
}
function qAll(sql: string, ...params: unknown[]): Record<string, unknown>[] {
  try {
    return sqlite.query(sql).all(...(params as never[])) as Record<string, unknown>[];
  } catch { return []; }
}
const parseJsonLocal = (v: unknown): unknown => {
  if (typeof v !== "string") return v ?? null;
  try { return JSON.parse(v) as unknown; } catch { return v; }
};

const SPA_ROUTES = new Set(["/", "/library", "/builder", "/login", "/dashboard"]);
function ssrPage(path: string): string | null {
  if (path === "/pricing" || path === "/free") return pricingPage();
  if (path === "/help") return helpPage();
  if (path === "/status") return statusPage();
  if (path === "/demo") return demoPage();
  if (path === "/workflows") return workflowsHub();
  if (path === "/tools") return fixToolsPage();
  if (path === "/agents") return agentsHub();
  if (path === "/terms" || path === "/privacy" || path === "/refund" || path === "/acceptable-use" || path === "/support")
    return legalPage(path.slice(1) as "terms" | "privacy" | "refund" | "acceptable-use" | "support");
  const pair = /^\/apps\/([a-z0-9-]+)$/.exec(path);
  if (pair) return appPairHub(pair[1]!);
  const industry = /^\/industries\/([a-z0-9-]+)$/.exec(path);
  if (industry) return industryHub(industry[1]!);
  const agent = /^\/agents\/([a-z0-9-]+)$/.exec(path);
  if (agent) return agentPage(agent[1]!);
  const workflow = /^\/workflows\/([a-z0-9-]+)$/.exec(path);
  if (workflow) return workflowPage(workflow[1]!);
  return null;
}
const NOT_FOUND = notFoundPage(); 
const server = Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname;
    const ip = clientIp(req);
    try {
      /* Overnight QA 25 Dec: standalone had no CSRF/origin guard, so a
         cross-site POST carrying the session cookie could log a user
         out or mutate their workspace. Same guard as production;
         signature/secret-authenticated webhooks are exempt because
         they carry no cookie and providers send no Origin. */
      if (!path.startsWith("/hooks/") && path !== "/api/webhooks/checkout" && !path.startsWith("/api/llm/") && path !== "/api/mcp") {
        const csrf = csrfProblem(req);
        if (csrf) return json({ ok: false, message: csrf }, 403);
      }
      /* Trailing-slash twin of a real page redirects to the canonical
         path instead of 404ing (shared links often gain a slash). */
      if (req.method === "GET" && path.length > 1 && path.endsWith("/")) {
        const canonical = path.replace(/\/+$/, "");
        if (ssrPage(canonical) || SPA_ROUTES.has(canonical))
          return new Response(null, { status: 308, headers: { location: canonical + url.search, ...SECURITY_HEADERS } });
      }
      if (path === "/health" || path === "/health/live") {
        /* FC-38 liveness: process responding only, no dependency claims. */
        return json({ ok: true, live: true, flagshipTemplates: 100, premiumGenerated: 10000, standardGenerated: 20000, generated: 30000, ownWorkflows: 30100, agents: 12, monetization: "free-ad-supported", ads: { configured: config.ads.configured, enabled: config.ads.enabled }, checkout: { enabled: false }, indexing: "off (noindex everywhere)" });
      }
      if (path === "/health/ready") {
        let database = "ok";
        try {
          const counter = sqlite.query("SELECT claimed, reserved, next_number FROM founding_counter WHERE id=1").get() as unknown;
          if (!counter) throw new Error("founding counter row missing");
          sqlite.query("SELECT id FROM submissions LIMIT 1").get();
          sqlite.query("SELECT id FROM metric_events LIMIT 1").get();
          sqlite.query("SELECT id FROM saved_workflows LIMIT 1").get();
          sqlite.query("SELECT id FROM users LIMIT 1").get();
          sqlite.query("SELECT id, founding_number FROM orders LIMIT 1").get();
        } catch { database = "unreachable or migrations not run"; }
        const ready = database === "ok";
        return json({ ok: ready, ready, database: { state: database }, monetization: "free-ad-supported", ads: { configured: config.ads.configured, enabled: config.ads.enabled }, checkout: { enabled: false }, indexing: "off (noindex everywhere)" }, ready ? 200 : 503);
      }
      if (path === "/favicon.ico" || path === "/favicon.svg")
        return new Response("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' rx='14' fill='#1a1a20'/><path d='M18 34l10 10 18-22' stroke='#d92d57' stroke-width='8' fill='none' stroke-linecap='round' stroke-linejoin='round'/></svg>",
          { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400", ...SECURITY_HEADERS } });
      if (path === "/ads.txt") {
        const body = adsTxtBody(config.ads);
        return body
          ? new Response(body, { headers: { "content-type": "text/plain; charset=utf-8", ...SECURITY_HEADERS } })
          : new Response("ads.txt is not configured yet. FlowCheck is free and ad-supported; the owner adds a real AdSense publisher ID after domain approval.\n",
              { status: 404, headers: { "content-type": "text/plain; charset=utf-8", ...SECURITY_HEADERS } });
      }
      if (path === "/robots.txt")
        return new Response(robotsTxt(), { headers: { "content-type": "text/plain; charset=utf-8", ...SECURITY_HEADERS } });
      if (path === "/sitemap.xml" || path === "/sitemap-pages.xml" || /^\/sitemap-templates-\d+\.xml$/.test(path)) {
        const name = path === "/sitemap.xml" ? "index" : path === "/sitemap-pages.xml" ? "pages" : path.slice(1, -4);
        return new Response(sitemap(name), { headers: { "content-type": "application/xml; charset=utf-8", ...SECURITY_HEADERS } });
      }
      if (path === "/api/auth/me") {
        const user = sessionUser(req);
        const e = user ? entitlement(user.id) : null;
        return json({
          available: true, checkoutMode: CHECKOUT_MODE, checkoutEnabled: MOCK_ENABLED,
          emailConfigured: EMAIL_CONFIGURED, customerPortalUrl: null,
          foundingLeft: null, monetization: "free-ad-supported",
          user: user ? { email: user.email, ...profileOf(user.id), plan: "free", includedAgent: e?.included_agent ?? null, foundingNumber: e?.founding_number ?? null } : null,
        });
      }
      if (path === "/api/auth/signup" && req.method === "POST") {
        if (!rateLimit(`signup:${ip}`, 10, 3600_000))
          return json({ ok: false, message: "Too many signups from this connection. Try again later." }, 429);
        const b = await body(req);
        if (String(b.website ?? "").trim()) return json({ ok: true, message: "Received. Thank you." }); // honeypot
        const email = String(b.email ?? "").trim().toLowerCase();
        const password = String(b.password ?? "");
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ ok: false, message: "That doesn't look like an email address." }, 400);
        if (password.length < 10) return json({ ok: false, message: "Password must be at least 10 characters." }, 400);
        if (password.length > PASSWORD_MAX) return json({ ok: false, message: `Password must be at most ${PASSWORD_MAX} characters.` }, 400);
        /* Neutral signup, no session (v0.6.1 QA): new, existing and
           owner-reserved emails get the identical body and a dummy
           cookie; log in with the password after signing up. */
        const neutral = () => json({ ok: true, emailVerification: "not_configured",
          message: "If that email is new, your account is ready: log in with the password you just set. If you already have an account, log in instead." },
          /* Overnight QA 25 Dec: never clobber a real session. */
          200, /(?:^|;\s*)fc_session=[^;]+/.test(req.headers.get("cookie") ?? "")
            ? {} : { "set-cookie": `fc_session=${randomBytes(32).toString("hex")}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${30 * 24 * 3600}${process.env.COOKIE_SECURE === "1" ? "; Secure" : ""}` });
        if (OWNER_EMAIL && email === OWNER_EMAIL) { hashPassword(password); return neutral(); }
        if (sqlite.query("SELECT id FROM users WHERE email=?").get(email)) {
          hashPassword(password); return neutral();
        }
        const info = sqlite.query("INSERT INTO users (email, password_hash, created_at) VALUES (?,?,?)").run(email, hashPassword(password), now());
        const userId = Number(info.lastInsertRowid);
        sqlite.query("INSERT INTO entitlements (user_id, plan, status, updated_at) VALUES (?,'free','active',?)").run(userId, now());
        await ensurePersonalTenant(workspaceDb, String(userId), email);
        return neutral();
      }
      if (path === "/api/auth/login" && req.method === "POST") {
        if (!rateLimit(`login:${ip}`, 30, 900_000))
          return json({ ok: false, message: "Too many login attempts from this connection. Wait 15 minutes and try again." }, 429);
        const b = await body(req);
        const email = String(b.email ?? "").trim().toLowerCase();
        const password = String(b.password ?? "");
        const user = sqlite.query("SELECT id, email, password_hash, failed_logins, locked_until FROM users WHERE email=?")
          .get(email) as { id: number; email: string; password_hash: string; failed_logins: number; locked_until: number } | null;
        const generic = () => json({ ok: false, message: "Email or password is wrong, or too many attempts. Wait a few minutes and try again." }, 401);
        if (user && user.locked_until > now()) return generic();
        if (user && user.locked_until > 0 && user.locked_until <= now()) {
          /* Lock served: fresh counter, so one new mistake does not relock. */
          sqlite.query("UPDATE users SET failed_logins=0, locked_until=0 WHERE id=?").run(user.id);
          user.failed_logins = 0;
        }
        if (!user || !verifyPassword(password, user.password_hash)) {
          if (user) {
            const fails = user.failed_logins + 1;
            sqlite.query("UPDATE users SET failed_logins=?, locked_until=? WHERE id=?")
              .run(fails, fails >= 5 ? now() + 15 * 60_000 : 0, user.id);
          }
          return generic();
        }
        sqlite.query("UPDATE users SET failed_logins=0, locked_until=0 WHERE id=?").run(user.id);
        return json({ ok: true }, 200, { "set-cookie": startSession(req, user.id) });
      }
      if (path === "/api/auth/logout" && req.method === "POST") {
        const cookie = req.headers.get("cookie") ?? "";
        const token = /(?:^|;\s*)fc_session=([^;]+)/.exec(cookie)?.[1];
        if (token) sqlite.query("DELETE FROM sessions WHERE token_hash=?").run(sha(token));
        return json({ ok: true }, 200, { "set-cookie": "fc_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0" });
      }
      if (path === "/api/auth/reset-request" && req.method === "POST") {
        if (!rateLimit(`reset:${ip}`, 5, 3600_000))
          return json({ ok: false, message: "Too many reset requests from this connection. Try again later." }, 429);
        if (!EMAIL_CONFIGURED && !(process.env.NODE_ENV === "test" && process.env.FLOWCHECK_DEV_TOKEN === "1"))
          return json({ ok: false, message: "Password reset email is not configured on this server yet, so no link can be sent. Contact support once the mailbox is live." }, 503);
        const b = await body(req);
        const email = String(b.email ?? "").trim().toLowerCase();
        const user = sqlite.query("SELECT id FROM users WHERE email=?").get(email) as { id: number } | null;
        let devToken: string | undefined;
        if (user) {
          const token = randomBytes(32).toString("hex");
          sqlite.query("INSERT INTO reset_tokens (token_hash, user_id, expires_at) VALUES (?,?,?)").run(sha(token), user.id, now() + 3600_000);
          const link = `${process.env.PUBLIC_URL ?? `http://localhost:${PORT}`}/login?token=${token}`;
          const sent = await sendEmail(email, "Reset your FlowCheck password", `Reset your password within 1 hour: ${link}`);
          if (!sent && !(process.env.NODE_ENV === "test" && process.env.FLOWCHECK_DEV_TOKEN === "1")) console.error("password reset email not sent: provider rejected or unreachable");
          if (process.env.NODE_ENV === "test" && process.env.FLOWCHECK_DEV_TOKEN === "1") devToken = token;
        }
        return json({ ok: true, message: "If that email has an account, a password reset link is on its way. It works for 1 hour.", ...(devToken ? { devToken } : {}) });
      }
      if (path === "/api/auth/reset" && req.method === "POST") {
        const b = await body(req);
        const token = String(b.token ?? "");
        const password = String(b.password ?? "");
        if (password.length < 10) return json({ ok: false, message: "Password must be at least 10 characters." }, 400);
        if (password.length > PASSWORD_MAX) return json({ ok: false, message: `Password must be at most ${PASSWORD_MAX} characters.` }, 400);
        const row = sqlite.query("SELECT user_id FROM reset_tokens WHERE token_hash=? AND expires_at>? AND used=0")
          .get(sha(token), now()) as { user_id: number } | null;
        if (!row) return json({ ok: false, message: "That reset link is invalid or expired." }, 400);
        sqlite.query("UPDATE reset_tokens SET used=1 WHERE token_hash=?").run(sha(token));
        sqlite.query("UPDATE users SET password_hash=?, failed_logins=0, locked_until=0 WHERE id=?").run(hashPassword(password), row.user_id);
        sqlite.query("DELETE FROM sessions WHERE user_id=?").run(row.user_id);
        return json({ ok: true });
      }
      if (path === "/api/auth/revoke-sessions" && req.method === "POST") {
        const user = sessionUser(req);
        if (!user) return json({ ok: false, message: "Log in first." }, 401);
        sqlite.query("DELETE FROM sessions WHERE user_id=?").run(user.id);
        return json({ ok: true, message: "Signed out on every device." }, 200,
          { "set-cookie": "fc_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0" });
      }
      if (path === "/api/auth/change-password" && req.method === "POST") {
        if (!rateLimit(`change-password:${ip}`, 10, 3600_000))
          return json({ ok: false, message: "Too many attempts. Try again later." }, 429);
        const user = sessionUser(req);
        if (!user) return json({ ok: false, message: "Log in first." }, 401);
        const b = await body(req);
        const current = String(b.currentPassword ?? "");
        const next = String(b.newPassword ?? "");
        if (next.length < 10) return json({ ok: false, message: "Password must be at least 10 characters." }, 400);
        if (next.length > PASSWORD_MAX) return json({ ok: false, message: `Password must be at most ${PASSWORD_MAX} characters.` }, 400);
        const row = sqlite.query("SELECT password_hash FROM users WHERE id=?").get(user.id) as { password_hash: string } | null;
        if (!row || !verifyPassword(current, row.password_hash))
          return json({ ok: false, message: "Current password is wrong." }, 401);
        if (next === current)
          return json({ ok: false, message: "The new password is the same as the current one. Choose a different password." }, 400);
        sqlite.query("UPDATE users SET password_hash=? WHERE id=?").run(hashPassword(next), user.id);
        try { sqlite.query("DELETE FROM reset_tokens WHERE user_id=?").run(user.id); } catch { /* table may not exist */ }
        try { sqlite.query("DELETE FROM password_reset_tokens WHERE user_id=?").run(String(user.id)); } catch { /* table may not exist */ }
        const cookie = req.headers.get("cookie") ?? "";
        const token = /(?:^|;\s*)fc_session=([^;]+)/.exec(cookie)?.[1];
        if (token) sqlite.query("DELETE FROM sessions WHERE user_id=? AND token_hash<>?").run(user.id, sha(token));
        return json({ ok: true, message: "Password changed. Other devices were signed out and old reset links no longer work." });
      }
      if (path.startsWith("/api/auth/") && req.method === "POST" &&
          ["/api/auth/account", "/api/auth/update-profile", "/api/auth/support",
           "/api/auth/verify", "/api/auth/verify-request",
           "/api/auth/change-email-request", "/api/auth/change-email",
           "/api/auth/change-email-approve", "/api/auth/change-email-cancel",
           "/api/auth/sessions", "/api/auth/session-revoke",
           "/api/auth/revoke-other-sessions", "/api/auth/export",
           "/api/auth/delete-account", "/api/auth/invite-accept"].includes(path)) {
        const action = path.split("/").pop() ?? "";
        if (!rateLimit(`account:${action}:${ip}`, 60, 3600_000))
          return json({ ok: false, message: "Too many account requests. Try again later." }, 429);
        const b = await body(req);
        if (action === "verify") {
          /* Emailed link proves mailbox control; no session needed
             and verifying never signs anyone in. Token row carries
             the user id, so consume by hash + purpose here. */
          const row = sqlite.query(
            `UPDATE account_tokens SET used=1 WHERE token_hash=? AND purpose='email_verify'
               AND used=0 AND expires_at>? RETURNING user_id`)
            .get(sha(String(b.token ?? "")), now()) as { user_id: string } | null;
          if (!row)
            return json({ ok: false, message: "That verification link is invalid, expired or already used." }, 400);
          sqlite.query("UPDATE users SET email_verified_at=? WHERE id=?")
            .run(now(), Number(row.user_id));
          return json({ ok: true, message: "Email verified. Log in with your password to continue." });
        }
        const user = sessionUser(req);
        if (!user) return json({ ok: false, message: "Log in first." }, 401);
        const tenantId = `ten_${user.id}`;
        const cookieTokenLocal = /(?:^|;\s*)fc_session=([^;]+)/.exec(
          req.headers.get("cookie") ?? "")?.[1] ?? null;
        const passwordOkLocal = (pw: string): boolean => {
          const row = sqlite.query("SELECT password_hash FROM users WHERE id=?")
            .get(user.id) as { password_hash: string } | null;
          return Boolean(row && verifyPassword(pw, row.password_hash));
        };
        if (action === "account") {
          const e = entitlement(user.id);
          const ent = sqlite.query(
            "SELECT status, current_period_end, cancel_at FROM entitlements WHERE user_id=?")
            .get(user.id) as { status: string; current_period_end: number | null; cancel_at: number | null } | null;
          return json({ ok: true, account: {
            profile: { email: user.email, ...profileOf(user.id) },
            plan: e?.status === "active" ? e.plan : "free",
            status: ent?.status ?? "active",
            includedAgent: e?.included_agent ?? null,
            foundingNumber: e?.founding_number ?? null,
            currentPeriodEnd: ent?.current_period_end ?? null,
            cancelAt: ent?.cancel_at ?? null,
            checkoutEnabled: MOCK_ENABLED,
            checkoutMode: CHECKOUT_MODE,
            customerPortalUrl: null,
            emailConfigured: EMAIL_CONFIGURED,
            pendingEmailChange: pendingEmailChangeLocal(user.id),
            subscriptions: qAll(
              `SELECT plan, entitlement_plan AS entitlementPlan, status, provider,
                      current_period_end AS currentPeriodEnd, cancel_at AS cancelAt
               FROM subscriptions WHERE user_id=?`, String(user.id)),
            orders: qAll(
              `SELECT id, plan, COALESCE(amount_cents, amount*100) AS amountCents,
                      COALESCE(currency,'USD') AS currency, status, provider,
                      created_at AS createdAt
               FROM orders WHERE user_id=? ORDER BY created_at DESC LIMIT 50`, user.id),
            supportMailboxLive: false,
            retentionNote: RETENTION_NOTE,
          } });
        }
        if (action === "update-profile") {
          const displayName = String(b.displayName ?? "").trim().replace(/\s+/g, " ");
          if (displayName.length > 80)
            return json({ ok: false, message: "Display name must be at most 80 characters." }, 400);
          sqlite.query("UPDATE users SET display_name=? WHERE id=?")
            .run(displayName || null, user.id);
          return json({ ok: true, displayName: displayName || null,
            message: displayName ? "Profile saved." : "Display name cleared." });
        }
        if (action === "support") {
          const category = String(b.category ?? "other");
          const message = String(b.message ?? "").trim();
          if (!["setup", "error", "billing", "account", "workflow_request", "other"].includes(category))
            return json({ ok: false, message: "Pick a support category." }, 400);
          if (message.length < 10)
            return json({ ok: false, message: "Describe the problem in a sentence or two so support can help." }, 400);
          if (message.length > 2000)
            return json({ ok: false, message: "Support message must be at most 2000 characters." }, 400);
          try {
            sqlite.query(`INSERT INTO submissions (kind, url, title, note, category, created_at)
              VALUES ('support', ?, 'Support ticket', ?, ?, ?)`)
              .run(user.email, message, category, now());
          } catch {
            sqlite.query(`INSERT INTO submissions (kind, url, title, note, created_at)
              VALUES ('support', ?, 'Support ticket', ?, ?)`)
              .run(user.email, message, now());
          }
          return json({ ok: true, message: "Support ticket stored. The support mailbox is not live yet in this private preview, so replies start before launch; your ticket is saved and will be answered then. Never send passwords or API keys." });
        }
        if (action === "verify-request") {
          if (!EMAIL_CONFIGURED)
            return json({ ok: false, message: "Email verification sending is not configured yet (provider/domain held), so no link can be sent." }, 503);
          const token = accountTokenCreate(user.id, "email_verify", {}, 24 * 3600_000);
          const base = process.env.PUBLIC_URL ?? `http://localhost:${PORT}`;
          const sent = await sendEmail(user.email, "Verify your FlowCheck email",
            `Verify your email within 24 hours: ${base}/login?verify=${token}`);
          return json({ ok: sent, message: sent
            ? "Verification link sent. It works for 24 hours."
            : "Verification email could not be sent yet. Try again later." }, sent ? 200 : 503);
        }
        if (action === "change-email-request") {
          const newEmail = String(b.newEmail ?? "").trim().toLowerCase();
          if (!emailOkLocal(newEmail))
            return json({ ok: false, message: "That doesn't look like an email address." }, 400);
          if (newEmail === user.email)
            return json({ ok: false, message: "That is already the email on this account." }, 400);
          if (!passwordOkLocal(String(b.password ?? "")))
            return json({ ok: false, message: "Current password is wrong." }, 401);
          if (sqlite.query("SELECT id FROM users WHERE email=?").get(newEmail))
            return json({ ok: false, message: "That email already has an account." }, 409);
          if (!EMAIL_CONFIGURED)
            return json({ ok: false, message: "Email change is not configured yet (email provider/domain held in this private preview), so no links were sent and your email was not changed." }, 503);
          accountTokensInvalidate(user.id,
            ["change_email_current", "change_email_new", "change_email"]);
          const changeId = randomBytes(16).toString("hex");
          const payload = { changeId, newEmail, oldEmail: user.email };
          const currentToken = accountTokenCreate(
            user.id, "change_email_current", payload, 3600_000);
          const newToken = accountTokenCreate(
            user.id, "change_email_new", payload, 3600_000);
          const base = process.env.PUBLIC_URL ?? `http://localhost:${PORT}`;
          const [toCurrent, toNew] = await Promise.all([
            sendEmail(user.email, "Approve your FlowCheck email change",
              `Someone asked to change your FlowCheck email to ${newEmail}. Approve from this (current) inbox within 1 hour: ${base}/login?changeEmailCurrent=${currentToken} The change also needs confirmation from the new inbox. If this was not you, ignore this email and change your password.`),
            sendEmail(newEmail, "Confirm your new FlowCheck email",
              `Confirm this address for FlowCheck within 1 hour: ${base}/login?changeEmail=${newToken} The change also needs approval from the current inbox.`),
          ]);
          if (!toCurrent || !toNew) {
            accountTokensInvalidate(user.id, ["change_email_current", "change_email_new"]);
            return json({ ok: false, message: "Both confirmation emails could not be sent, so the email change was cancelled. Try again later." }, 503);
          }
          return json({ ok: true, pendingEmailChange: pendingEmailChangeLocal(user.id),
            message: `Two links sent: approve from ${user.email} and confirm from ${newEmail}. Your email changes only after both are opened within 1 hour.` });
        }
        if (action === "change-email" || action === "change-email-approve") {
          const purpose = action === "change-email" ? "change_email_new" : "change_email_current";
          const payload = accountTokenConsume(user.id, purpose, String(b.token ?? ""));
          const newEmail = String(payload?.newEmail ?? "").toLowerCase();
          if (!payload || !emailOkLocal(newEmail))
            return json({ ok: false, message: "That email-change link is invalid, expired, already used, or for a different account. Log in as the account that requested the change, then open the newest link." }, 400);
          const result = applyEmailChangeLocal(
            user, cookieTokenLocal ? sha(cookieTokenLocal) : null);
          if (result.conflict)
            return json({ ok: false, message: "That email now has an account, so the change was not applied. Start again with a different address." }, 409);
          if (result.applied)
            return json({ ok: true, emailChanged: true, newEmail,
              message: "Email changed and verified. Other devices were signed out; log in with the new email next time." });
          return json({ ok: true, emailChanged: false,
            pendingEmailChange: result.pending,
            message: action === "change-email"
              ? "New email confirmed. One step left: open the approval link sent to your current inbox within the hour."
              : "Current email approved. One step left: open the confirmation link sent to the new inbox within the hour." });
        }
        if (action === "change-email-cancel") {
          accountTokensInvalidate(user.id,
            ["change_email_current", "change_email_new", "change_email"]);
          return json({ ok: true, pendingEmailChange: null,
            message: "Pending email change cancelled. Your email stays as it is." });
        }
        if (action === "sessions") {
          const rows = qAll(
            `SELECT token_hash, expires_at, created_at, user_agent, ip_address, last_seen_at
             FROM sessions WHERE user_id=? AND expires_at>? ORDER BY created_at DESC`,
            user.id, now());
          return json({ ok: true, sessions: rows.map((r) => ({
            id: String(r.token_hash).slice(0, 12),
            current: cookieTokenLocal ? sha(cookieTokenLocal) === String(r.token_hash) : false,
            createdAt: r.created_at ? Number(r.created_at) : null,
            expiresAt: Number(r.expires_at),
            userAgent: r.user_agent ? String(r.user_agent) : null,
            ipAddress: r.ip_address ? String(r.ip_address) : null,
            lastSeenAt: r.last_seen_at ? Number(r.last_seen_at) : null,
          })) });
        }
        if (action === "session-revoke") {
          const prefix = String(b.sessionId ?? "").replace(/[^a-f0-9]/gi, "").slice(0, 12);
          if (prefix.length < 8)
            return json({ ok: false, message: "Pick a session to revoke." }, 400);
          const rows = qAll("SELECT token_hash FROM sessions WHERE user_id=?", user.id);
          const matches = rows.filter((r) => String(r.token_hash).startsWith(prefix));
          if (!matches.length)
            return json({ ok: false, message: "Session not found. Refresh the list and try again." }, 404);
          if (matches.length > 1)
            return json({ ok: false, message: "That session id is ambiguous. Refresh the list and try again." }, 409);
          const target = String(matches[0]!.token_hash);
          const isCurrent = cookieTokenLocal ? sha(cookieTokenLocal) === target : false;
          sqlite.query("DELETE FROM sessions WHERE user_id=? AND token_hash=?")
            .run(user.id, target);
          return json({ ok: true, signedOutCurrent: isCurrent,
            message: isCurrent ? "This device was signed out." : "That session was signed out." },
            200, isCurrent
              ? { "set-cookie": "fc_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0" }
              : {});
        }
        if (action === "revoke-other-sessions") {
          if (!cookieTokenLocal) return json({ ok: false, message: "Log in first." }, 401);
          const removed = sqlite.query(
            "DELETE FROM sessions WHERE user_id=? AND token_hash<>? RETURNING token_hash")
            .all(user.id, sha(cookieTokenLocal)) as unknown[];
          return json({ ok: true, revoked: removed.length,
            message: removed.length
              ? `Signed out ${removed.length} other session${removed.length === 1 ? "" : "s"}. This device stays signed in.`
              : "No other sessions. This is the only signed-in device." });
        }
        if (action === "invite-accept") {
          const invite = sqlite.query(
            `UPDATE workspace_invites SET status='accepted', accepted_at=?
             WHERE token_hash=? AND status='pending' AND expires_at>? AND email=?
             RETURNING tenant_id, role`)
            .get(now(), sha(String(b.token ?? "")), now(), user.email) as
            { tenant_id: string; role: string } | null;
          if (!invite)
            return json({ ok: false, message: "That invite is invalid, expired, already used, or for a different email." }, 400);
          sqlite.query(`INSERT OR IGNORE INTO tenant_members (tenant_id, user_id, email, role, created_at)
            VALUES (?,?,?,?,?)`)
            .run(invite.tenant_id, String(user.id), user.email, invite.role, now());
          const member = sqlite.query(
            "SELECT role FROM tenant_members WHERE tenant_id=? AND user_id=?")
            .get(invite.tenant_id, String(user.id)) as { role: string } | null;
          return json({ ok: true, tenantId: invite.tenant_id,
            role: member?.role ?? invite.role, message: "Workspace invite accepted." });
        }
        if (action === "export") {
          if (!passwordOkLocal(String(b.password ?? "")))
            return json({ ok: false, message: "Enter your current password to export your data." }, 401);
          const e = entitlement(user.id);
          const workflows = qAll(
            `SELECT id, tenant_id, name, definition, folder, tags, source,
                    archived, paused, created_at, updated_at
             FROM customer_workflows WHERE tenant_id=? OR created_by=?
             ORDER BY created_at ASC`, tenantId, String(user.id));
          const saved = qAll(
            `SELECT workflow_ref, title, progress, definition, source, created_at, updated_at
             FROM saved_workflows WHERE owner_key=?`, `user:${user.id}`);
          const runs = qAll(
            `SELECT id, tenant_id, workflow_id, status, detail, created_at, updated_at
             FROM workflow_runs WHERE tenant_id=? ORDER BY created_at ASC LIMIT 5000`, tenantId);
          return json({ ok: true, export: {
            format: "flowcheck-account-export",
            version: 2,
            exportedAt: new Date().toISOString(),
            profile: { id: String(user.id), email: user.email, ...profileOf(user.id) },
            plan: {
              plan: e?.status === "active" ? e.plan : "free",
              status: e?.status ?? "active",
              includedAgent: e?.included_agent ?? null,
              foundingNumber: e?.founding_number ?? null,
              currentPeriodEnd: null, cancelAt: null,
            },
            subscriptions: qAll(
              `SELECT plan, entitlement_plan AS entitlementPlan, status, provider,
                      current_period_end AS currentPeriodEnd, cancel_at AS cancelAt
               FROM subscriptions WHERE user_id=?`, String(user.id)),
            orders: qAll(
              `SELECT id, plan, COALESCE(amount_cents, amount*100) AS amount_cents,
                      COALESCE(currency,'USD') AS currency, status, provider, created_at
               FROM orders WHERE user_id=? ORDER BY created_at ASC`, user.id),
            workspaces: qAll(
              `SELECT m.tenant_id, m.role, t.name AS workspace_name, t.personal
               FROM tenant_members m LEFT JOIN tenants t ON t.id=m.tenant_id
               WHERE m.user_id=?`, String(user.id)),
            workflows: workflows.map((w) => ({
              ...w, definition: parseJsonLocal(w.definition),
              tags: parseJsonLocal(w.tags),
            })),
            savedWorkflows: saved.map((w) => ({
              ...w, definition: parseJsonLocal(w.definition),
            })),
            runs: runs.map((r) => ({ ...r, detail: parseJsonLocal(r.detail) })),
            triggers: qAll(
              `SELECT workflow_id, kind, enabled, schedule_time, schedule_days,
                      timezone, next_run_at, last_run_at, created_at, updated_at
               FROM workflow_triggers WHERE tenant_id=?`, tenantId),
            credentials: qAll(
              "SELECT provider, label, created_at, updated_at FROM integration_credentials WHERE tenant_id=?",
              tenantId).map((c) => ({
                provider: c.provider, label: c.label,
                createdAt: c.created_at, updatedAt: c.updated_at,
                note: "Secret values are never exported. Reconnect integrations after import.",
              })),
            aiSettings: qAll(
              "SELECT enabled, free_tier_acknowledged, redact_pii, model, updated_at FROM ai_settings WHERE tenant_id=?",
              tenantId)[0] ?? null,
            aiUsage: qAll(
              `SELECT task, source, model, prompt_tokens, output_tokens, total_tokens, cached, created_at
               FROM ai_usage WHERE user_id=? ORDER BY created_at ASC LIMIT 5000`, String(user.id)),
            optOuts: qAll(
              "SELECT recipient, channel, reason, created_at FROM message_suppressions WHERE tenant_id=?",
              tenantId),
            supportTickets: qAll(
              `SELECT title, note, category, created_at FROM submissions
               WHERE kind='support' AND url=? ORDER BY created_at ASC`, user.email),
            milestones: qAll(
              "SELECT milestone, created_at FROM analytics_milestones WHERE user_id=?",
              String(user.id)),
            sessions: qAll(
              `SELECT user_agent, ip_address, created_at, last_seen_at, expires_at
               FROM sessions WHERE user_id=? ORDER BY created_at DESC`, user.id),
            auditEvents: qAll(
              `SELECT event, resource, created_at FROM audit_events
               WHERE user_id=? ORDER BY created_at ASC LIMIT 5000`, String(user.id)),
            excluded: [
              "password hash and session tokens",
              "encrypted credential values and API keys",
              "webhook trigger secrets (rotate them after import)",
              "payment card details (held by the payment provider, never by FlowCheck)",
              "teammates' workflows in shared workspaces",
            ],
            retentionNote: RETENTION_NOTE,
          } });
        }
        if (action === "delete-account") {
          if (String(b.confirm ?? "") !== "DELETE")
            return json({ ok: false, message: "Type DELETE to confirm account deletion." }, 400);
          if (!passwordOkLocal(String(b.password ?? "")))
            return json({ ok: false, message: "Current password is wrong." }, 401);
          const ownedShared = qAll(
            `SELECT t.id FROM tenants t JOIN tenant_members m ON m.tenant_id=t.id
             WHERE t.owner_user_id=? AND t.personal=0 GROUP BY t.id
             HAVING COUNT(m.user_id)>1`, String(user.id));
          if (ownedShared.length)
            return json({ ok: false, message: "You own a shared workspace with other members. Transfer ownership or remove members first, then delete your account." }, 409);
          /* Standalone checkout is disabled or mock-only: no live
             subscription exists here to cancel, and mock orders
             never bill. Production cancels via the provider. */
          const credentialRows = qAll(
            `SELECT tenant_id, provider FROM integration_credentials
             WHERE tenant_id=? OR created_by=?`, tenantId, String(user.id));
          const ownedTenants = qAll(
            "SELECT id FROM tenants WHERE owner_user_id=?", String(user.id));
          const tenantIds = [...new Set(
            [tenantId, ...ownedTenants.map((t) => String(t.id))])];
          for (const tid of tenantIds) {
            for (const sql of [
              "DELETE FROM workflow_triggers WHERE tenant_id=?",
              "DELETE FROM dispatch_jobs WHERE tenant_id=?",
              "DELETE FROM workflow_runs WHERE tenant_id=?",
              "DELETE FROM llm_api_keys WHERE tenant_id=?",
              "DELETE FROM llm_provider_settings WHERE tenant_id=?",
              "DELETE FROM llm_api_calls WHERE tenant_id=?",
              "DELETE FROM customer_workflows WHERE tenant_id=?",
              "DELETE FROM integration_credentials WHERE tenant_id=?",
              "DELETE FROM ai_usage WHERE tenant_id=?",
              "DELETE FROM ai_settings WHERE tenant_id=?",
              "DELETE FROM workspace_invites WHERE tenant_id=?",
              "DELETE FROM message_suppressions WHERE tenant_id=?",
              "DELETE FROM connector_health WHERE tenant_id=?",
              "DELETE FROM engine_outbox WHERE tenant_id=?",
              "DELETE FROM engine_runs WHERE tenant_id=?",
              "DELETE FROM tenant_members WHERE tenant_id=?",
              "DELETE FROM tenants WHERE id=?",
            ]) { try { sqlite.query(sql).run(tid); } catch { /* table may not exist */ } }
          }
          const cleanup: [string, unknown][] = [
            ["DELETE FROM integration_credentials WHERE created_by=?", String(user.id)],
            ["DELETE FROM tenant_members WHERE user_id=?", String(user.id)],
            ["DELETE FROM sessions WHERE user_id=?", user.id],
            ["DELETE FROM account_tokens WHERE user_id=?", String(user.id)],
            ["DELETE FROM reset_tokens WHERE user_id=?", user.id],
            ["DELETE FROM password_reset_tokens WHERE user_id=?", String(user.id)],
            ["DELETE FROM saved_workflows WHERE owner_key=?", `user:${user.id}`],
            ["DELETE FROM analytics_milestones WHERE user_id=?", String(user.id)],
            ["DELETE FROM ai_usage WHERE user_id=?", String(user.id)],
            ["DELETE FROM submissions WHERE url=? AND kind IN ('support','waitlist','request','report')", user.email],
            ["DELETE FROM subscriptions WHERE user_id=?", String(user.id)],
            ["DELETE FROM entitlements WHERE user_id=?", user.id],
            ["DELETE FROM orders WHERE user_id=?", user.id],
            ["DELETE FROM users WHERE id=?", user.id],
          ];
          for (const [sql, param] of cleanup) {
            try { sqlite.query(sql).run(param as never); } catch { /* best effort */ }
          }
          return json({ ok: true,
            deleted: {
              subscriptionsCanceled: false,
              credentialsRemoved: credentialRows.length,
              workspacesRemoved: tenantIds.length,
              revokeNotes: [],
            },
            retentionNote: RETENTION_NOTE,
            message: "Account deleted. Credentials and sessions revoked, and your personal workspace data removed. " +
              RETENTION_NOTE,
          }, 200, { "set-cookie": "fc_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0" });
        }
        return json({ ok: false, message: "Unknown auth action." }, 404);
      }
      if (path.startsWith("/hooks/") && req.method === "POST") {
        const token = decodeURIComponent(path.slice("/hooks/".length));
        const secret = req.headers.get("x-flowcheck-secret") ??
          (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
        const b = await body(req, BODY_LIMITS.webhook);
        const outcome = await handleWebhookTrigger(workspaceDb, token, secret,
          req.headers.get("idempotency-key") ?? "", b);
        return json(outcome.body, outcome.status);
      }
      if ((path.startsWith("/api/llm/") || path === "/api/mcp") && req.method === "POST") {
        const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "") ||
          (req.headers.get("x-flowcheck-api-key") ?? "");
        const b = await body(req, BODY_LIMITS.workspace);
        const action = path === "/api/mcp" ? "mcp" : decodeURIComponent(path.split("/").pop() ?? "");
        const outcome = await handleLlmApi(workspaceDb, action, bearer, b,
          process.env.PUBLIC_URL ?? `http://localhost:${PORT}`);
        return json(outcome.body, outcome.status);
      }
      if (path.startsWith("/api/workspace/") && req.method === "POST") {
        const user = sessionUser(req);
        if (!user) return json({ ok: false, message: "Log in first." }, 401);
        if (!rateLimit(`workspace:${user.id}:${ip}`, 300, 3600_000))
          return json({ ok: false, message: "Too many workspace requests. Try again later." }, 429);
        const b = await body(req, BODY_LIMITS.workspace);
        const e = entitlement(user.id);
        const outcome = await handleWorkspace(
          workspaceDb, { id: String(user.id), email: user.email },
          path.split("/").pop() ?? "", b,
          e ? {
            plan: (["pro", "lifetime", "agency"].includes(e.plan) ? e.plan : "free") as "free" | "pro" | "lifetime" | "agency",
            status: e.status, includedAgent: e.included_agent,
            foundingNumber: e.founding_number, provider: null,
            currentPeriodEnd: null, cancelAt: null,
          } : null);
        return json(outcome.body, outcome.status);
      }
      if (path === "/api/checkout/start" && req.method === "POST") {
        return json({ ok: false, checkoutEnabled: false,
          message: "FlowCheck is free with no login and no subscription, so there is nothing to buy and no payment is taken. The site is supported by clearly labelled advertising." }, 410);
      }
      if (path === "/api/webhooks/checkout" && req.method === "POST") {
        if (!rateLimit(`webhook:${ip}`, 120, 3600_000)) return json({ ok: false, message: "Too many webhook calls." }, 429);
        return handleWebhook(req);
      }
      if ((path === "/api/agent/choose" || path === "/api/auth/choose-agent") && req.method === "POST") {
        const user = sessionUser(req);
        if (!user) return json({ ok: false, message: "Log in first." }, 401);
        if (!isEntitled(user)) return json({ ok: false, message: "All 12 agents are free; no choice is needed." }, 403);
        const b = await body(req);
        const agent = String(b.agent ?? "").trim();
        if (!isAllowedAgentChoice(agent))
          return json({ ok: false, message: "Pick one of the 12 AI agents, or one workflow agent from the library, by its exact name." }, 400);
        sqlite.query("INSERT INTO entitlements (user_id, plan, included_agent, status, updated_at) VALUES (?,'free',?,'active',?) ON CONFLICT(user_id) DO UPDATE SET included_agent=excluded.included_agent, updated_at=excluded.updated_at")
          .run(user.id, agent, now());
        return json({ ok: true, includedAgent: agent });
      }
      if (path === "/actions" && req.method === "POST") {
        const rawBody = await readBodyLimited(req, BODY_LIMITS.actions);
        let parsed: unknown;
        try { parsed = JSON.parse(rawBody) as unknown; } catch { return json({ ok: false, message: "That request could not be read. Try again." }, 400); }
        /* null/array/string bodies and prototype action names
           (toString, constructor, __proto__) are a plain 400 with no
           internal error text (24 Dec deploy QA). Own-property lookup
           only: Actions["toString"] must never resolve via prototype. */
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
          return json({ ok: false, message: "That request could not be read. Try again." }, 400);
        const b = parsed as Record<string, unknown>;
        const actionName = typeof b.action === "string" ? b.action : "";
        const action = Object.prototype.hasOwnProperty.call(Actions, actionName)
          ? (Actions as Record<string, { request: { parse: (v: unknown) => unknown }; handler: (c: unknown, a: unknown) => Promise<unknown> }>)[actionName]
          : undefined;
        if (!action) return json({ ok: false, message: "Unknown action." }, 400);
        if (b.args !== undefined && (typeof b.args !== "object" || b.args === null || Array.isArray(b.args)))
          return json({ ok: false, message: "That request could not be read. Try again." }, 400);
        const user = sessionUser(req);
        const e = user ? entitlement(user.id) : null;
        const ctx = {
          db: () => db,
          viewer: user ? {
            isOwner: isOwnerUser(user),
            isAdmin: Boolean(OWNER_EMAIL && user.email === OWNER_EMAIL),
            userId: user.id, email: user.email, includedAgent: e?.included_agent ?? null,
          } : null,
          ip,
          invalidateQueries: () => {},
        };
        try {
          const args = action.request.parse(b.args ?? {});
          return json(await action.handler(ctx, args));
        } catch (err) {
          return json({ ok: false, message: plainActionError(err) }, 400);
        }
      }
      if (path.startsWith("/api/") || path === "/actions") return json({ ok: false, message: "Not found." }, 404);
      /* Pages and static files are read-only: a POST/PUT/DELETE to a
         page URL is a 405, not a silent 200. */
      if (req.method !== "GET" && req.method !== "HEAD")
        return json({ ok: false, message: "Method not allowed." }, 405);
      const ssr = ssrPage(path);
      if (ssr) return html(ssr);
      const publicDir = join(STANDALONE, "public");
      /* Overnight QA 25 Dec: only main.js/main.css were served, so the
         media gallery images and walkthrough video 404ed in
         standalone. Serve the built public assets (basename only,
         known extensions, no path traversal), gzip text assets and
         cache hashed media immutably; main.js/css revalidate. */
      if (/^\/[A-Za-z0-9][A-Za-z0-9._-]*\.(js|css|jpg|jpeg|png|webp|gif|svg|mp4|webm|ico)$/.test(path)) {
        const file = join(publicDir, path.slice(1));
        if (existsSync(file)) {
          const hashed = /-[a-z0-9]{6,}\.[a-z0-9]+$/i.test(path);
          const headers: Record<string, string> = {
            ...SECURITY_HEADERS,
            "cache-control": hashed ? "public, max-age=31536000, immutable" : "public, max-age=3600",
          };
          if (/\.(js|css|svg)$/.test(path) && /\bgzip\b/.test(req.headers.get("accept-encoding") ?? "")) {
            const raw = readFileSync(file);
            return new Response(Bun.gzipSync(raw), {
              headers: { ...headers, "content-encoding": "gzip", vary: "accept-encoding",
                "content-type": path.endsWith(".css") ? "text/css; charset=utf-8"
                  : path.endsWith(".svg") ? "image/svg+xml" : "text/javascript; charset=utf-8" },
            });
          }
          return new Response(Bun.file(file), { headers });
        }
        return html(NOT_FOUND, 404);
      }
      if (SPA_ROUTES.has(path)) {
        const index = join(publicDir, "index.html");
        if (existsSync(index)) return new Response(Bun.file(index), { headers: { "content-type": "text/html; charset=utf-8", ...SECURITY_HEADERS } });
        return json({ ok: false, message: "Client not built. Run: bun run build" }, 503);
      }
      return html(NOT_FOUND, 404);
    } catch (err) {
      if (err instanceof HttpError) return json({ ok: false, message: err.message }, err.status);
      console.error("standalone request failed:", err instanceof Error ? err.message : "unknown");
      return json({ ok: false, message: "Server error. Please try again." }, 500);
    }
  },
});
serverRef = server as unknown as typeof serverRef;
console.log(`FlowCheck standalone on http://localhost:${server.port} db=${DB_PATH} checkout=${CHECKOUT_MODE} (noindex)`);
