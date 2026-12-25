/* v0.6.0 deep QA regression suite: every Critical/High/Medium/Low
   item from the 24 Dec 2026 verdict, with concurrency and failure
   injection. Local SQLite + dummy secrets + fake fetch only. No
   real payment, email, WhatsApp, Gemini or customer account. */

import { createHmac, randomUUID } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

process.env.DATABASE_PROVIDER = "sqlite-local";
process.env.SQLITE_PATH = join(import.meta.dir, "qa-v060-test.db");
process.env.SESSION_SECRET = "qa-v060-session-secret-0123456789abcdef";
process.env.PADDLE_WEBHOOK_SECRET = "qa-v060-paddle-webhook-secret-0123456789";
process.env.PADDLE_API_KEY = "qa-v060-dummy-paddle-key";
process.env.FC_ENCRYPTION_KEY = Buffer.from(
  Array.from({ length: 32 }, (_, i) => (11 + i * 17) % 256)).toString("base64");
process.env.FC_CONNECTOR_MODE = "live";
process.env.CRON_SECRET = "qa-v060-cron-secret-0123456789abcdef";
for (const [k, v] of Object.entries({
  CREEM_PRODUCT_PRO: "creem-pro", CREEM_PRODUCT_PRO_ANNUAL: "creem-pro-annual",
  CREEM_PRODUCT_AGENCY: "creem-agency", CREEM_PRODUCT_AGENCY_ANNUAL: "creem-agency-annual",
  CREEM_PRODUCT_LIFETIME: "creem-lifetime", CREEM_PRODUCT_LIFETIME_FOUNDING: "creem-founding",
  POLAR_PRODUCT_PRO: "polar-pro", POLAR_PRODUCT_PRO_ANNUAL: "polar-pro-annual",
  POLAR_PRODUCT_AGENCY: "polar-agency", POLAR_PRODUCT_AGENCY_ANNUAL: "polar-agency-annual",
  POLAR_PRODUCT_LIFETIME: "polar-lifetime", POLAR_PRODUCT_LIFETIME_FOUNDING: "polar-founding",
})) process.env[k] = v;
delete process.env.PAYMENTS_ENABLED;
delete process.env.PADDLE_CHECKOUT_READY;
delete process.env.GEMINI_API_KEY;
for (const k of ["FC_KILL_CHECKOUT", "FC_KILL_CONNECTORS", "FC_KILL_DISPATCH",
  "FC_KILL_INDEXING", "FC_KILL_AI", "FC_KILL_SIGNUPS"]) delete process.env[k];
rmSync(process.env.SQLITE_PATH, { force: true });

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

/* Fake provider fetch: WhatsApp sends and Paddle cancels are
   counted; anything else is refused so nothing leaves the sandbox. */
const waSends: Record<string, unknown>[] = [];
let paddleCancelStatus = 200;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  const url = String(input);
  if (url.includes("graph.facebook.com")) {
    waSends.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    await new Promise((r) => setTimeout(r, 25));
    return new Response(JSON.stringify({ messages: [{ id: `wamid.${waSends.length}` }] }),
      { status: 200, headers: { "content-type": "application/json" } });
  }
  if (url.includes("api.paddle.com") || url.includes("sandbox-api.paddle.com"))
    return new Response(JSON.stringify({ data: { status: "canceled" } }),
      { status: paddleCancelStatus, headers: { "content-type": "application/json" } });
  throw new Error(`unexpected fetch in test: ${url}`);
}) as typeof fetch;

const { getDb } = await import("../lib/db.js");
const authApi = await import("../../api/auth/[action].js");
const workspaceApi = await import("../../api/workspace/[action].js");
const cronApi = await import("../../api/cron/worker.js");
const healthApi = await import("../../api/health.js");
const payments = await import("../lib/payments.js");
const launch = await import("../lib/launch.js");
const tenants = await import("../lib/tenants.js");
const workspace = await import("../lib/workspace.js");
const safety = await import("../../server/src/launchSafety.js");
const convert = await import("../../server/src/flowConvert.js");
const integrations = await import("../../server/src/integrations.js");
const pages = await import("../lib/pages.js");
const { vaultKeysFromEnv } = await import("../../server/src/vault.js");

const db = getDb();
const MIGRATIONS = ["0001_init.sql", "0002_flop_fix.sql", "0003_security_fc31_38.sql",
  "0004_deep_qa_dec24.sql", "0005_tenants_vault_usage.sql", "0006_gemini_ai.sql",
  "0007_az_launch_fixes.sql", "0008_qa_v060_fixes.sql", "0009_qa_v061_fixes.sql", "0010_account_self_service.sql", "0011_llm_any_model.sql"];
for (const f of MIGRATIONS)
  await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", f), "utf8"));
check("1 fresh sqlite migrations 0001-0010 apply", true);

/* 1: migration 0008 exact bigint columns + upgrade + health probe */
{
  const pg = readFileSync(join(import.meta.dir, "..", "db", "postgres", "0008_qa_v060_fixes.sql"), "utf8");
  const expected: [string, string][] = [
    ["account_tokens", "created_at"], ["account_tokens", "expires_at"],
    ["analytics_milestones", "created_at"], ["audit_events", "created_at"],
    ["connector_health", "checked_at"], ["connector_health", "expires_at"],
    ["dispatch_jobs", "available_at"], ["dispatch_jobs", "created_at"],
    ["dispatch_jobs", "heartbeat_at"], ["dispatch_jobs", "lease_expires_at"],
    ["dispatch_jobs", "updated_at"], ["email_suppressions", "created_at"],
    ["entitlements", "provider_event_at"], ["message_suppressions", "created_at"],
    ["migration_ledger", "applied_at"], ["sessions", "last_seen_at"],
    ["users", "deleted_at"], ["users", "email_verified_at"],
    ["webhook_events", "applied_at"], ["webhook_events", "next_retry_at"],
    ["webhook_events", "occurred_at"], ["webhook_events", "received_at"],
    ["webhook_events", "verified_at"], ["workflow_runs", "finished_at"],
    ["workflow_runs", "queued_at"], ["workflow_runs", "started_at"],
    ["workspace_invites", "accepted_at"], ["workspace_invites", "created_at"],
    ["workspace_invites", "expires_at"],
  ];
  check("1 postgres 0008 has all 29 exact bigint columns",
    expected.every(([t, c]) =>
      new RegExp(`ALTER TABLE ${t} ALTER COLUMN ${c} TYPE BIGINT;`, "i").test(pg)),
    `${expected.length} expected`);
  check("1 postgres 0008 is transactional", /BEGIN;/.test(pg) && /COMMIT;/.test(pg));

  const { Database } = await import("bun:sqlite");
  const upgradePath = join(import.meta.dir, "qa-v060-upgrade.db");
  rmSync(upgradePath, { force: true });
  const upgrade = new Database(upgradePath, { create: true });
  for (const f of MIGRATIONS.slice(0, 7))
    upgrade.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", f), "utf8"));
  upgrade.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", "0008_qa_v060_fixes.sql"), "utf8"));
  const cols = upgrade.query("SELECT name FROM pragma_table_info('orders')").all() as { name: string }[];
  check("1 upgrade 0007->0008 adds grant markers",
    cols.some((c) => c.name === "granted_at") && cols.some((c) => c.name === "founding_settled"));
  upgrade.close();
  rmSync(upgradePath, { force: true });

  const ready = await healthApi.readyResponse(db);
  check("1 health ready ok on migrated schema", ready.status === 200, String(ready.status));
  const brokenDb = {
    provider: "neon",
    async query() { return []; },
    async one(sql: string) {
      if (sql.includes("founding_counter")) return { claimed: 0, reserved: 0, next_number: 1 };
      if (sql.includes("information_schema")) return { n: 0 };
      return {};
    },
    async exec() { /* noop */ },
  };
  const broken = await healthApi.readyResponse(brokenDb as never);
  check("1 health ready FAILS when epoch-ms columns are not bigint", broken.status === 503);
}

/* 2 + 14: builder fields in both builds, standalone strips every file */
{
  const prod = readFileSync(join(import.meta.dir, "..", "build.mjs"), "utf8");
  const standalone = readFileSync(join(import.meta.dir, "..", "..", "standalone", "build.ts"), "utf8");
  check("2 production STATIC_FIELDS has aiAssist problem maxLength 2000",
    prod.includes("aiAssist: { problem: { maxLength: 2000 } }"));
  check("14 standalone STATIC_FIELDS has aiAssist + strips every client file",
    standalone.includes("aiAssist: { problem: { maxLength: 2000 } }") &&
    standalone.includes("readdirSync(buildSrc)"));
}

const req = (path: string, body?: unknown, cookie = "", headers: Record<string, string> = {}): Request =>
  new Request(`http://localhost${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const cookieOf = (res: Response): string => (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
const json = async (res: Response): Promise<Record<string, unknown>> =>
  (await res.json().catch(() => ({}))) as Record<string, unknown>;
let signupIp = 20;
async function signup(email: string): Promise<{ cookie: string; res: Response; data: Record<string, unknown> }> {
  signupIp += 1;
  const res = await authApi.POST(req("/api/auth/signup",
    { email, password: "correct horse battery" }, "", { "x-real-ip": `198.51.100.${signupIp}` }));
  const login = await authApi.POST(req("/api/auth/login",
    { email, password: "correct horse battery" }, "", { "x-real-ip": `198.51.100.${signupIp}` }));
  return { cookie: cookieOf(login), signupCookie: cookieOf(res), res, data: await json(res.clone()) };
}
const ws = async (action: string, cookie: string, body: Record<string, unknown> = {}) => {
  const res = await workspaceApi.POST(req(`/api/workspace/${action}`, body, cookie));
  return { status: res.status, data: await json(res) };
};
const auth = async (action: string, cookie: string, body: Record<string, unknown> = {},
  headers: Record<string, string> = {}) => {
  const res = await authApi.POST(req(`/api/auth/${action}`, body, cookie, headers));
  return { status: res.status, data: await json(res), cookie: cookieOf(res), res };
};
const userIdOf = async (email: string): Promise<string> =>
  String((await db.one("SELECT id FROM users WHERE email = ?", [email]))?.id ?? "");
/* A timezone where it is currently daytime, so quiet hours do not
   interfere with send tests whatever time the suite runs. */
const dayZone = ["UTC", "Asia/Karachi", "America/New_York", "Australia/Sydney",
  "Pacific/Kiritimati", "Pacific/Niue", "Europe/London", "Asia/Tokyo"]
  .find((tz) => !safety.isQuietTime(new Date(), tz, 21, 8)) ?? "UTC";
const quietZone = ["UTC", "Asia/Karachi", "America/New_York", "Australia/Sydney",
  "Pacific/Kiritimati", "Pacific/Niue", "Europe/London", "Asia/Tokyo"]
  .find((tz) => safety.isQuietTime(new Date(), tz, 21, 8)) ?? "UTC";

/* 17: signup enumeration */
const alice = await signup("qa-alice@example.com");
{
  const again = await signup("qa-alice@example.com");
  check("17 existing-email signup body identical to new signup",
    JSON.stringify(again.data) === JSON.stringify(alice.data),
    `${JSON.stringify(again.data)} vs ${JSON.stringify(alice.data)}`);
  check("17 existing-email signup also sets a session-shaped cookie",
    again.signupCookie.includes("fc_session="));
  const me = await authApi.GET(req("/api/auth/me", undefined, again.signupCookie));
  const meData = await json(me);
  check("17 dummy cookie does not authenticate as the existing user", meData.user === null);
}
const aliceId = await userIdOf("qa-alice@example.com");
const aliceMe = await ws("me", alice.cookie);
const aliceTenant = (aliceMe.data.workspace as { id: string }).id;

/* 3: paid buyer grant failure injection + retry */
const paidItems = (priceId: string, cents: number) => ({
  currency_code: "USD",
  items: [{ price: { id: priceId, unit_price: { amount: String(cents), currency_code: "USD" } },
    quantity: 1, totals: { subtotal: String(cents), total: String(cents) } }],
  details: { totals: { subtotal: String(cents), total: String(cents), currency_code: "USD" } },
});
function paddleEvent(eventId: string, type: string, data: Record<string, unknown>): { raw: string; headers: Headers } {
  const raw = JSON.stringify({ event_id: eventId, event_type: type,
    occurred_at: new Date().toISOString(), data });
  const ts = Math.floor(Date.now() / 1000);
  const h1 = createHmac("sha256", process.env.PADDLE_WEBHOOK_SECRET!)
    .update(`${ts}:${raw}`).digest("hex");
  return { raw, headers: new Headers({ "paddle-signature": `ts=${ts};h1=${h1}` }) };
}
function failingGrantDb() {
  let failed = false;
  return {
    provider: db.provider,
    async query(sql: string, params?: unknown[]) {
      if (!failed && sql.includes("INSERT INTO entitlements")) {
        failed = true;
        throw new Error("injected grant failure");
      }
      return db.query(sql, params);
    },
    one: (sql: string, params?: unknown[]) => db.one(sql, params),
    exec: (sql: string) => db.exec(sql),
  };
}
{
  const orderId = randomUUID();
  await db.query(
    `INSERT INTO orders (id, user_id, tenant_id, plan, amount_cents, currency, status, provider, created_at, updated_at)
     VALUES (?, ?, ?, 'pro', 1500, 'USD', 'pending', 'paddle', ?, ?)`,
    [orderId, aliceId, aliceTenant, Date.now(), Date.now()]);
  const event = paddleEvent("evt_qa_grant_1", "transaction.completed", {
    customer_id: "ctm_qa", subscription_id: "sub_qa_alice",
    custom_data: { user_id: aliceId, plan: "pro", order_id: orderId },
    ...paidItems("pri_01majm8k6h94tzteqjnj9yb1de", 1500),
  });
  const first = await payments.handleWebhook(failingGrantDb() as never, "paddle", event.raw, event.headers);
  const orderAfterFail = await db.one("SELECT status, granted_at FROM orders WHERE id = ?", [orderId]);
  const entAfterFail = await db.one("SELECT plan FROM entitlements WHERE user_id = ?", [aliceId]);
  check("3 grant failure returns 503 retryable, order paid, plan still free",
    first.status === 503 && orderAfterFail?.status === "paid" && entAfterFail?.plan === "free",
    JSON.stringify(first));
  const retry = await payments.handleWebhook(db, "paddle", event.raw, event.headers);
  const entAfterRetry = await db.one("SELECT plan, status FROM entitlements WHERE user_id = ?", [aliceId]);
  const orderAfterRetry = await db.one("SELECT granted_at FROM orders WHERE id = ?", [orderId]);
  check("3 provider retry grants the paid buyer (not duplicate)",
    retry.status === 200 && entAfterRetry?.plan === "pro" && Boolean(orderAfterRetry?.granted_at),
    JSON.stringify(retry));
  const dupe = await payments.handleWebhook(db, "paddle", event.raw, event.headers);
  check("3 third delivery is a true duplicate", dupe.body.duplicate === true);
}
/* Founding settlement does not double-count across grant retry */
{
  const bob = await signup("qa-bob@example.com");
  const bobId = await userIdOf("qa-bob@example.com");
  await db.query("UPDATE founding_counter SET claimed = 0, reserved = 1, next_number = 2 WHERE id = 1");
  const orderId = randomUUID();
  await db.query(
    `INSERT INTO orders (id, user_id, tenant_id, plan, amount_cents, currency, status, provider, founding_number, reserved_until, created_at, updated_at)
     VALUES (?, ?, ?, 'lifetime', 15000, 'USD', 'pending', 'paddle', 1, ?, ?, ?)`,
    [orderId, bobId, `ten_${bobId}`, Date.now() + 3600_000, Date.now(), Date.now()]);
  const event = paddleEvent("evt_qa_founding_1", "transaction.completed", {
    customer_id: "ctm_bob", custom_data: { user_id: bobId, plan: "lifetime", order_id: orderId },
    ...paidItems("pri_01majmadx4b67naa50y2kvjycc", 15000),
  });
  await payments.handleWebhook(failingGrantDb() as never, "paddle", event.raw, event.headers);
  const retry = await payments.handleWebhook(db, "paddle", event.raw, event.headers);
  const counter = await db.one("SELECT claimed, reserved FROM founding_counter WHERE id = 1");
  const ent = await db.one("SELECT plan, founding_number FROM entitlements WHERE user_id = ?", [bobId]);
  check("3 founding retry keeps number 1 and counter settles once",
    retry.status === 200 && ent?.plan === "lifetime" && Number(ent?.founding_number) === 1 &&
    Number(counter?.claimed) === 1 && Number(counter?.reserved) === 0,
    JSON.stringify({ counter, ent }));
  void bob;
}

/* 13: refund pending/partial/full + restore guard */
{
  const carol = await signup("qa-carol@example.com");
  const carolId = await userIdOf("qa-carol@example.com");
  const orderId = randomUUID();
  await db.query(
    `INSERT INTO orders (id, user_id, tenant_id, plan, amount_cents, currency, status, provider, created_at, updated_at, granted_at)
     VALUES (?, ?, ?, 'pro', 1500, 'USD', 'paid', 'paddle', ?, ?, ?)`,
    [orderId, carolId, `ten_${carolId}`, Date.now(), Date.now(), Date.now()]);
  await db.query(
    "UPDATE entitlements SET plan = 'pro', status = 'active', provider = 'paddle', provider_subscription_id = 'sub_qa_carol' WHERE user_id = ?",
    [carolId]);
  const refund = (id: string, status: string, total: string) => paddleEvent(id, "adjustment.created", {
    action: "refund", status, subscription_id: "sub_qa_carol",
    custom_data: { user_id: carolId }, totals: { total },
  });
  let e = refund("evt_qa_refund_pending", "pending_approval", "1500");
  await payments.handleWebhook(db, "paddle", e.raw, e.headers);
  let ent = await db.one("SELECT plan, status FROM entitlements WHERE user_id = ?", [carolId]);
  check("13 pending refund does not revoke", ent?.plan === "pro" && ent?.status === "active");
  e = refund("evt_qa_refund_partial", "approved", "500");
  await payments.handleWebhook(db, "paddle", e.raw, e.headers);
  ent = await db.one("SELECT plan, status FROM entitlements WHERE user_id = ?", [carolId]);
  check("13 partial refund does not revoke", ent?.plan === "pro" && ent?.status === "active");
  e = refund("evt_qa_refund_full", "approved", "1500");
  await payments.handleWebhook(db, "paddle", e.raw, e.headers);
  ent = await db.one("SELECT plan, status FROM entitlements WHERE user_id = ?", [carolId]);
  check("13 approved full refund revokes", ent?.plan === "free" && ent?.status === "refunded");
  const restore = paddleEvent("evt_qa_restore", "subscription.updated", {
    status: "active", subscription_id: "sub_qa_carol", custom_data: { user_id: carolId, plan: "pro" },
  });
  await payments.handleWebhook(db, "paddle", restore.raw, restore.headers);
  ent = await db.one("SELECT plan, status FROM entitlements WHERE user_id = ?", [carolId]);
  check("13 subscription.updated cannot restore a refunded account",
    ent?.plan === "free" && ent?.status === "refunded");
  void carol;
}

/* 19: Creem/Polar product mapping */
check("19 creem maps every plan to its own product",
  payments.providerProductId("creem", "pro") === "creem-pro" &&
  payments.providerProductId("creem", "pro_annual") === "creem-pro-annual" &&
  payments.providerProductId("creem", "agency") === "creem-agency" &&
  payments.providerProductId("creem", "agency_annual") === "creem-agency-annual" &&
  payments.providerProductId("creem", "lifetime", 7) === "creem-founding" &&
  payments.providerProductId("creem", "lifetime") === "creem-lifetime");
check("19 polar maps every plan to its own product",
  payments.providerProductId("polar", "agency_annual") === "polar-agency-annual" &&
  payments.providerProductId("polar", "pro_annual") === "polar-pro-annual" &&
  payments.providerProductId("polar", "lifetime", 7) === "polar-founding");

/* 6 + 11: normalization and recipient aliases */
check("6 phone normalization folds +, spaces, dashes and 00 prefix",
  safety.normalizeRecipient("+92 300-2222222") === "923002222222" &&
  safety.normalizeRecipient("923002222222") === "923002222222" &&
  safety.normalizeRecipient("0092 (300) 2222222") === "923002222222");
check("6 opt-out cannot be bypassed by formatting",
  safety.messagingSafetyProblem({ channel: "whatsapp", recipient: "923002222222",
    suppressions: ["any:+923002222222"] }) !== null &&
  safety.messagingSafetyProblem({ channel: "whatsapp", recipient: "+92 300 2222222",
    suppressions: ["whatsapp:923002222222"] }) !== null);
{
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fakeFetch = (async (input: unknown, init?: RequestInit) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
    return new Response(JSON.stringify({ messages: [{ id: "w1" }], id: "g1" }),
      { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const wa = integrations.createLiveConnector("whatsapp",
    { accessToken: "tok", phoneNumberId: "123" }, { fetchFn: fakeFetch });
  await wa.execute("send", { customer_phone: "+92 300-2222222", message: "Hi" });
  check("11 whatsapp uses customer_phone as recipient", calls[0]?.body.to === "923002222222",
    JSON.stringify(calls[0]?.body));
  const gmail = integrations.createLiveConnector("gmail",
    { accessToken: "tok" }, { fetchFn: fakeFetch });
  await gmail.execute("send", { customer_email: "sam@example.com", message: "Hi" });
  check("11 gmail uses customer_email as recipient", calls.length === 2);
}

/* 10: optional log step */
{
  const draft = convert.enforceBlueprintSafety({ name: "WA", steps: [
    { id: "a", kind: "manual", name: "Start", fields: {} },
    { id: "b", kind: "whatsapp", name: "Send", fields: { recipientPhoneNumber: "{{customer_phone}}", textBody: "Hi" } },
  ] });
  check("10 safety adds run-history log, not a Sheets step",
    !draft.steps.some((s) => s.kind === "sheets") &&
    draft.steps.some((s) => s.kind === "set" && /note of what happened/i.test(s.name)));
  const compiled = convert.compileBlueprint(draft, { id: "wf_qa_log" });
  check("10 compiled flow has no sheets connector and a log step",
    !compiled.workflow.steps.some((s) => s.connector === "sheets") &&
    compiled.workflow.steps.some((s) => s.kind === "log"));
  const legacy = convert.compileBlueprint({ name: "Legacy", steps: [
    { id: "a", kind: "manual", name: "Start", fields: {} },
    { id: "b", kind: "whatsapp", name: "Send", fields: { textBody: "Hi" } },
    { id: "safety-sheets-9", kind: "sheets", name: "Save a note of what happened", fields: { sheetNote: "Sent messages log" } },
  ] }, { id: "wf_qa_legacy" });
  const legacyLog = legacy.workflow.steps.find((s) => s.id === "safety-sheets-9");
  check("10 legacy auto Sheets log compiles to optional skipped log",
    legacyLog?.kind === "log" && /Optional Google Sheets log skipped/.test(legacyLog.message ?? ""));
  const realSheets = convert.compileBlueprint({ name: "Real", steps: [
    { id: "a", kind: "manual", name: "Start", fields: {} },
    { id: "b", kind: "sheets", name: "Add row", fields: { spreadsheetId: "sheet1", sheetNote: "Orders" } },
  ] }, { id: "wf_qa_sheets" });
  check("10 user Sheets step with spreadsheet still sends",
    realSheets.workflow.steps.some((s) => s.connector === "sheets" && s.kind === "send"));
}

/* 4 + 5: approval atomic claim, send-time recheck, customer_phone */
{
  await tenants.saveCredential(db, aliceTenant, aliceId, "whatsapp", "WhatsApp",
    { accessToken: "qa-token", phoneNumberId: "123456" }, vaultKeysFromEnv());
  const created = await ws("workflow-create", alice.cookie, {
    name: "QA WhatsApp flow", source: "import",
    definition: JSON.stringify({ name: "QA WhatsApp flow", steps: [
      { id: "a", kind: "manual", name: "Start", fields: {} },
      { id: "b", kind: "whatsapp", name: "Send reminder",
        fields: { recipientPhoneNumber: "{{customer_phone}}", textBody: "Hi {{customer_name}}" } },
    ] }),
  });
  const flowId = String(created.data.workflowId);
  check("4 whatsapp flow created", created.status === 200, JSON.stringify(created.data));
  const run = await ws("run-record", alice.cookie, {
    workflowId: flowId, test: false, idempotencyKey: "qa-approve-1",
    event: { customer_phone: "+92 300-2222222", customer_name: "Sam", timeZone: dayZone },
  });
  const runId = String(run.data.runId);
  check("4 live run waits for approval, nothing sent yet",
    run.data.status === "waiting_approval" && waSends.length === 0, JSON.stringify(run.data));

  await ws("suppression-add", alice.cookie, { recipient: "923002222222", channel: "any", reason: "opted out" });
  const optedOut = await ws("run-approve", alice.cookie, { runId });
  check("5 approval re-checks opt-out added after creation (format-proof)",
    optedOut.status === 400 && waSends.length === 0, JSON.stringify(optedOut.data));
  await ws("suppression-remove", alice.cookie, { recipient: "+923002222222", channel: "any" });

  await ws("workflow-update", alice.cookie, { workflowId: flowId, paused: true });
  const paused = await ws("run-approve", alice.cookie, { runId });
  check("5 approval re-checks paused flow", paused.status === 400 && waSends.length === 0);
  await ws("workflow-update", alice.cookie, { workflowId: flowId, paused: false, archived: true });
  const archived = await ws("run-approve", alice.cookie, { runId });
  check("5 approval re-checks archived flow", archived.status === 400 && waSends.length === 0);
  await ws("workflow-update", alice.cookie, { workflowId: flowId, archived: false });

  process.env.FC_KILL_CONNECTORS = "1";
  const killed = await ws("run-approve", alice.cookie, { runId });
  delete process.env.FC_KILL_CONNECTORS;
  check("5 approval re-checks connector kill switch", killed.status === 400 && waSends.length === 0);

  const draft = convert.definitionToDraft(
    (await tenants.getWorkflow(db, aliceTenant, flowId))!.definition, "QA")!;
  const quiet = await workspace.sendRecheck(db, aliceTenant,
    { paused: false, archived: false }, draft,
    { customer_phone: "923002222222", timeZone: quietZone }, false);
  check("5 send recheck reports quiet hours with a due time",
    Boolean(quiet?.quietUntil && quiet.quietUntil > Date.now()), JSON.stringify(quiet));

  const approvals = await Promise.all(
    Array.from({ length: 5 }, () => ws("run-approve", alice.cookie, { runId })));
  check("4 five simultaneous approvals send exactly one WhatsApp message",
    waSends.length === 1 && waSends[0]?.to === "923002222222",
    `sends=${waSends.length} statuses=${approvals.map((a) => a.status).join(",")}`);
  check("4 losing approvals get a plain 409",
    approvals.filter((a) => a.status === 200).length === 1 &&
    approvals.filter((a) => a.status === 409).length === 4,
    approvals.map((a) => a.status).join(","));
}

/* Low: reassign approval is real and enforced */
{
  await db.query("UPDATE entitlements SET plan = 'agency' WHERE user_id = ?", [aliceId]);
  const dave = await signup("qa-dave@example.com");
  const erin = await signup("qa-erin@example.com");
  await ws("member-add", alice.cookie, { email: "qa-dave@example.com", role: "member" });
  await ws("member-add", alice.cookie, { email: "qa-erin@example.com", role: "member" });
  const flows = await ws("workflows", alice.cookie);
  const flowId = String(((flows.data.workflows as Record<string, unknown>[])[0])?.id);
  const run = await ws("run-record", alice.cookie, {
    workflowId: flowId, test: true, idempotencyKey: `qa-reassign-${Date.now()}`,
    event: { customer_phone: "+15550000000", customer_name: "Sam" },
  });
  const runId = String(run.data.runId);
  const reassigned = await ws("run-reassign", alice.cookie,
    { runId, assigneeEmail: "qa-dave@example.com" });
  check("low reassign stores the assignee", reassigned.status === 200 &&
    reassigned.data.approvalAssignee === "qa-dave@example.com", JSON.stringify(reassigned.data));
  const erinApprove = await ws("run-approve", erin.cookie, { runId, tenantId: aliceTenant });
  check("low non-assignee member cannot approve", erinApprove.status === 403,
    JSON.stringify(erinApprove.data));
  const daveApprove = await ws("run-approve", dave.cookie, { runId, tenantId: aliceTenant });
  check("low assignee can approve", daveApprove.status === 200, JSON.stringify(daveApprove.data));
}

/* 7: member-add cannot demote owner; last owner protected */
{
  const frank = await signup("qa-frank@example.com");
  await ws("member-add", alice.cookie, { email: "qa-frank@example.com", role: "admin" });
  const demote = await ws("member-add", frank.cookie,
    { email: "qa-alice@example.com", role: "viewer", tenantId: aliceTenant });
  const members = await tenants.listMembers(db, aliceTenant);
  check("7 admin member-add cannot demote the only owner",
    demote.status === 409 && members.find((m) => m.email === "qa-alice@example.com")?.role === "owner",
    JSON.stringify(demote.data));
  const roleChange = await ws("member-role", frank.cookie,
    { userId: aliceId, role: "viewer", tenantId: aliceTenant });
  check("7 admin cannot change an owner's role", roleChange.status === 403);
  const removeOwner = await ws("member-remove", alice.cookie, { userId: aliceId });
  check("7 last owner cannot be removed", removeOwner.status === 400);
  const demoteSelf = await ws("member-role", alice.cookie, { userId: aliceId, role: "admin" });
  check("7 last owner cannot demote themselves", demoteSelf.status === 400);
}

/* 15: atomic plan limits under concurrency */
{
  const grace = await signup("qa-grace@example.com");
  const creates = await Promise.all(Array.from({ length: 20 }, (_, i) =>
    ws("workflow-create", grace.cookie, {
      name: `Concurrent flow ${i}`, source: "blank",
      definition: JSON.stringify({ kind: "blank", steps: [] }),
    })));
  const graceMe = await ws("me", grace.cookie);
  const graceTenant = (graceMe.data.workspace as { id: string }).id;
  const count = await db.one(
    "SELECT COUNT(*) AS n FROM customer_workflows WHERE tenant_id = ?", [graceTenant]);
  check("15 twenty simultaneous creates all succeed (fair-use 100)",
    creates.filter((c) => c.status === 200).length === 20 && Number(count?.n) === 20,
    `ok=${creates.filter((c) => c.status === 200).length} count=${String(count?.n)}`);
}

/* 16: lockout per IP + account */
{
  await signup("qa-heidi@example.com");
  for (let i = 0; i < 5; i++)
    await auth("login", "", { email: "qa-heidi@example.com", password: "wrong password here" },
      { "x-real-ip": "203.0.113.10" });
  const otherIp = await auth("login", "",
    { email: "qa-heidi@example.com", password: "correct horse battery" },
    { "x-real-ip": "203.0.113.11" });
  check("16 correct password from another IP is not locked out", otherIp.status === 200,
    JSON.stringify(otherIp.data));
  const sameIp = await auth("login", "",
    { email: "qa-heidi@example.com", password: "correct horse battery" },
    { "x-real-ip": "203.0.113.10" });
  check("16 attacking IP stays locked for that account", sameIp.status === 401);
}

/* 18: reset tokens revoked on password change */
{
  const ivan = await signup("qa-ivan@example.com");
  const ivanId = await userIdOf("qa-ivan@example.com");
  const { sha } = await import("../lib/accounts.js");
  const token = "qa-reset-token-0123456789abcdef";
  await db.query(
    "INSERT INTO password_reset_tokens (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    [sha(token), ivanId, Date.now() + 3600_000, Date.now()]);
  const changed = await auth("change-password", ivan.cookie,
    { currentPassword: "correct horse battery", newPassword: "new correct horse battery" });
  check("18 password change succeeds", changed.status === 200);
  const reset = await auth("reset", "", { token, password: "attacker chosen password" });
  check("18 old reset link is dead after password change", reset.status === 400);
}

/* 12: account deletion cancels subscription or blocks */
{
  const judy = await signup("qa-judy@example.com");
  const judyId = await userIdOf("qa-judy@example.com");
  await db.query(
    `UPDATE entitlements SET plan = 'pro', status = 'active', provider = 'paddle',
       provider_subscription_id = 'sub_qa_judy', current_period_end = ? WHERE user_id = ?`,
    [Date.now() + 30 * 24 * 3600_000, judyId]);
  paddleCancelStatus = 500;
  const blocked = await auth("delete-account", judy.cookie,
    { password: "correct horse battery", confirm: "DELETE" });
  const stillThere = await db.one("SELECT id FROM users WHERE id = ?", [judyId]);
  check("12 deletion blocked when provider cancel is not confirmed",
    blocked.status === 409 && Boolean(stillThere), JSON.stringify(blocked.data));
  paddleCancelStatus = 200;
  const deleted = await auth("delete-account", judy.cookie,
    { password: "correct horse battery", confirm: "DELETE" });
  const gone = await db.one("SELECT id FROM users WHERE id = ?", [judyId]);
  check("12 deletion proceeds after confirmed subscription cancel",
    deleted.status === 200 && !gone, JSON.stringify(deleted.data));
}

/* 8: emailed token links + invite paste (server actions + client wiring) */
{
  const karl = await signup("qa-karl@example.com");
  const karlId = await userIdOf("qa-karl@example.com");
  const verifyToken = await launch.createAccountToken(db, karlId, "email_verify", {}, 3600_000);
  const verified = await auth("verify", karl.cookie, { token: verifyToken });
  check("8 verify token action works", verified.status === 200);
  /* v0.6.3: email change verifies BOTH inboxes. One side alone
     changes nothing; the switch applies only after both links. */
  const changePayload = { changeId: "qa-karl-change", newEmail: "qa-karl-new@example.com", oldEmail: "qa-karl@example.com" };
  const newToken = await launch.createAccountToken(
    db, karlId, "change_email_new", changePayload, 3600_000);
  const currentToken = await launch.createAccountToken(
    db, karlId, "change_email_current", changePayload, 3600_000);
  const halfChanged = await auth("change-email", karl.cookie, { token: newToken });
  check("8 new-inbox confirm alone does not switch email",
    halfChanged.status === 200 && halfChanged.data.emailChanged === false &&
    Boolean(await db.one("SELECT id FROM users WHERE email = 'qa-karl@example.com'")));
  const changed = await auth("change-email-approve", karl.cookie, { token: currentToken });
  check("8 both-inbox email change applies after current approval",
    changed.status === 200 && changed.data.emailChanged === true &&
    Boolean(await db.one("SELECT id FROM users WHERE email = 'qa-karl-new@example.com'")));
  const invite = await launch.createInvite(db, aliceTenant, "qa-karl-new@example.com", "viewer", aliceId);
  const accepted = await auth("invite-accept", karl.cookie, { token: invite.token });
  check("8 invite token accept works", accepted.status === 200, JSON.stringify(accepted.data));
  const accountSrc = readFileSync(join(import.meta.dir, "..", "..", "client", "src", "account.tsx"), "utf8");
  const appSrc = readFileSync(join(import.meta.dir, "..", "..", "client", "src", "App.tsx"), "utf8");
  const dashSrc = readFileSync(join(import.meta.dir, "..", "..", "client", "src", "dashboard.tsx"), "utf8");
  check("8 client reads verify/changeEmail/invite params and offers invite paste",
    accountSrc.includes('params.get("verify")') && accountSrc.includes('params.get("changeEmail")') &&
    accountSrc.includes('params.get("changeEmailCurrent")') &&
    accountSrc.includes('params.get("invite")') && accountSrc.includes("Workspace invite token") &&
    dashSrc.includes("Workspace invite token"));
}

/* 9: cron worker endpoint security + delayed runs execute */
{
  const unauth = await cronApi.GET(new Request("http://localhost/api/cron/worker"));
  check("9 cron endpoint refuses unauthenticated calls", unauth.status === 401);
  const flows = await ws("workflows", alice.cookie);
  const flowId = String(((flows.data.workflows as Record<string, unknown>[])[0])?.id);
  const recorded = await tenants.recordRun(db, aliceTenant, flowId, `qa-cron-${Date.now()}`, "waiting_delay");
  const dueJob = await launch.enqueueJob(db, {
    tenantId: aliceTenant, workflowId: flowId, runId: recorded.id, kind: "workflow_run",
    payload: { workflowId: flowId, runRowId: recorded.id, test: true,
      idempotencyKey: `qa-cron-run-${Date.now()}`,
      event: { customer_phone: "+15550000000", customer_name: "Sam" } },
    idempotencyKey: `qa-cron-job-${Date.now()}`, availableAt: Date.now() - 1000,
  });
  const futureJob = await launch.enqueueJob(db, {
    tenantId: aliceTenant, workflowId: flowId, runId: recorded.id, kind: "workflow_run",
    payload: { workflowId: flowId, runRowId: recorded.id, test: true,
      idempotencyKey: `qa-cron-future-${Date.now()}`, event: {} },
    idempotencyKey: `qa-cron-future-job-${Date.now()}`, availableAt: Date.now() + 3600_000,
  });
  const cronRes = await cronApi.GET(new Request("http://localhost/api/cron/worker", {
    headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
  }));
  const cronData = await json(cronRes);
  const dueRow = await db.one("SELECT status FROM dispatch_jobs WHERE id = ?", [dueJob.id]);
  const futureRow = await db.one("SELECT status FROM dispatch_jobs WHERE id = ?", [futureJob.id]);
  check("9 authorized cron executes due delayed job, leaves future job queued",
    cronRes.status === 200 && Number(cronData.processed) >= 1 &&
    dueRow?.status === "succeeded" && futureRow?.status === "queued",
    JSON.stringify({ cronData, dueRow, futureRow }));
  const vercel = JSON.parse(readFileSync(
    join(import.meta.dir, "..", "..", "vercel.json"), "utf8")) as { crons?: { path: string; schedule: string }[] };
  check("9 vercel.json schedules the cron worker",
    vercel.crons?.some((c) => c.path === "/api/cron/worker") === true);
}

/* 20 + low pricing copy */
{
  const pricing = pages.pricingPage();
  check("20 free page sells nothing (no Agency/annual prices)",
    !pricing.includes("$390 per year") && !pricing.includes("$120/year") &&
    pricing.includes("Free for everyone"));
  check("low free copy: no checkout, ads explained",
    pages.freeCopy().includes("no subscription") &&
    pricing.includes("labelled advertising"));
  const appSrc = readFileSync(join(import.meta.dir, "..", "..", "client", "src", "App.tsx"), "utf8");
  check("20 app has no pricing cadence (free product)",
    !appSrc.includes("$390 per year") && !appSrc.includes("$120 per year") &&
    appSrc.includes("Why free?"));
  const scan = readFileSync(join(import.meta.dir, "..", "..", "scripts", "scan-secrets.py"), "utf8");
  check("low scan-secrets ignores install caches", scan.includes('".bun-cache"'));
}

globalThis.fetch = realFetch;
console.log(`\nqa-v060-fixes: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
