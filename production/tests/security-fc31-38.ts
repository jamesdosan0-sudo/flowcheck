/* FlowCheck FC-31..FC-38 security + concurrency tests (24 Dec deep QA).
   Local/test only: dummy SQLite, dummy secrets, mocked provider fetch.
   No live payment, email or account. Run:
     bun production/tests/security-fc31-38.ts */

import { createHmac, scryptSync } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

process.env.DATABASE_PROVIDER = "sqlite-local";
process.env.SQLITE_PATH = join(import.meta.dir, "security-test.db");
process.env.SESSION_SECRET = "security-test-session-secret-0123456789";
process.env.PADDLE_WEBHOOK_SECRET = "security-test-paddle-webhook-secret";
process.env.PAYMENTS_ENABLED = "1";
/* Simulate completed Paddle onboarding for checkout tests. In the
   real account this stays 0 until verification/domain/link/webhook. */
process.env.PADDLE_CHECKOUT_READY = "1";
process.env.PAYMENT_PROVIDER = "paddle";
process.env.PADDLE_ENV = "sandbox";
process.env.PADDLE_API_KEY = "dummy-paddle-key";
process.env.PADDLE_PRICE_PRO = "pri_pro_dummy";
process.env.PADDLE_PRICE_LIFETIME_FOUNDING = "pri_lifetime_founding_dummy";
process.env.PADDLE_PRICE_LIFETIME = "pri_lifetime_after_dummy";
process.env.SEO_INDEXING = "off";
process.env.OWNER_EMAIL = "owner@example.com";
delete process.env.SITE_URL;
delete process.env.ALLOW_LEGACY_WEBHOOK_ORDERS;
delete process.env.VERCEL_ENV;
rmSync(process.env.SQLITE_PATH, { force: true });

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

/* Mocked provider: captures the price id each checkout would charge. */
const chargedPriceIds: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: unknown, init?: { body?: string }) => {
  const url = String(input);
  if (url.includes("paddle.com/transactions")) {
    const body = JSON.parse(init?.body ?? "{}") as { items?: { price_id: string }[] };
    chargedPriceIds.push(body.items?.[0]?.price_id ?? "");
    return new Response(JSON.stringify({ data: { checkout: { url: "https://example.com/checkout" } } }),
      { status: 200, headers: { "content-type": "application/json" } });
  }
  return realFetch(input as never, init as never);
}) as typeof fetch;

const { getDb } = await import("../lib/db.js");
const db = getDb();
for (const f of ["0001_init.sql", "0002_flop_fix.sql", "0003_security_fc31_38.sql", "0004_deep_qa_dec24.sql", "0005_tenants_vault_usage.sql", "0006_gemini_ai.sql", "0007_az_launch_fixes.sql", "0008_qa_v060_fixes.sql", "0009_qa_v061_fixes.sql", "0010_account_self_service.sql", "0011_llm_any_model.sql"])
  await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", f), "utf8"));
check("migrations 0001-0003 apply", true);

const http = await import("../lib/http.js");
const accounts = await import("../lib/accounts.js");
const payments = await import("../lib/payments.js");
const authApi = await import("../../api/auth/[action].js");
const checkoutApi = await import("../../api/checkout/start.js");
const webhookApi = await import("../../api/webhooks/[provider].js");
const actionsApi = await import("../../api/actions.js");
const healthApi = await import("../../api/health.js");
const { dispatch } = await import("../lib/dispatch.js");

const req = (path: string, body?: unknown, cookie = "", ip = "203.0.113.1"): Request =>
  new Request(`http://localhost${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip, ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });

/* ---------- FC-31: request-size limits ---------- */
const oversizedAuth = await authApi.POST(req("/api/auth/signup",
  { email: "big@example.com", password: "x".repeat(20_000) }, "", "203.0.113.11"));
const oversizedAuthBody = (await oversizedAuth.json()) as { message: string };
check("FC-31 oversized auth body = 413 plain error",
  oversizedAuth.status === 413 && /too large/i.test(oversizedAuthBody.message));
const malformedAuth = await authApi.POST(req("/api/auth/login", "{not json", "", "203.0.113.12"));
const malformedBody = (await malformedAuth.json()) as { message: string };
check("FC-31 malformed JSON = 400 plain error, no raw parser text",
  malformedAuth.status === 400 && /could not be read/i.test(malformedBody.message) && !/SyntaxError|JSON/.test(malformedBody.message));
/* Streamed body with no content-length: the stream itself is capped. */
const chunk = new TextEncoder().encode("x".repeat(10_000));
const stream = new ReadableStream({
  start(controller) { controller.enqueue(chunk); controller.enqueue(chunk); controller.close(); },
});
let streamStatus = 0;
try {
  await http.readJson(new Request("http://localhost/api/auth/login", {
    method: "POST", body: stream, // @ts-expect-error duplex is required by undici for stream bodies
    duplex: "half",
  }), http.BODY_LIMITS.auth);
} catch (e) { streamStatus = (e as { status?: number }).status ?? 0; }
check("FC-31 streamed oversized body capped without content-length", streamStatus === 413);
let declaredStatus = 0;
try {
  await http.readBodyLimited(new Request("http://localhost/x", {
    method: "POST", headers: { "content-length": "999999" }, body: "{}",
  }), http.BODY_LIMITS.checkout);
} catch (e) { declaredStatus = (e as { status?: number }).status ?? 0; }
check("FC-31 declared content-length over limit rejected before parsing", declaredStatus === 413);

const signup = await authApi.POST(req("/api/auth/signup",
  { email: "sec@example.com", password: "security-password-1" }, "", "203.0.113.13"));
check("signup still works under the limit", signup.status === 200);
const login = await authApi.POST(req("/api/auth/login",
  { email: "sec@example.com", password: "security-password-1" }, "", "203.0.113.13"));
const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
check("login sets session cookie", login.status === 200 && cookie.startsWith("fc_session="));
const oversizedCheckout = await checkoutApi.POST(req("/api/checkout/start",
  { plan: "pro", pad: "x".repeat(5_000) }, cookie, "203.0.113.13"));
check("FC-31 checkout refused in free model (410, nothing to buy)", oversizedCheckout.status === 410);
const oversizedActions = await actionsApi.POST(req("/api/actions",
  { action: "analyzeBlueprint", args: { raw: "x".repeat(2_700_000) } }, cookie, "203.0.113.13"));
check("FC-31 oversized actions body = 413", oversizedActions.status === 413);
const oversizedRaw = await dispatch(db, req("/api/actions", undefined, cookie), "analyzeBlueprint",
  { raw: "x".repeat(2_000_001) }) as { ok: boolean; message: string };
check("FC-31 Fix Tools oversized blueprint = plain message, not truncation",
  oversizedRaw.ok === false && /too large/i.test(oversizedRaw.message));
const oversizedWebhook = await webhookApi.POST(new Request("http://localhost/api/webhooks/paddle", {
  method: "POST", headers: { "paddle-signature": "ts=1;h1=deadbeef" }, body: "x".repeat(1_100_000),
}));
check("FC-31 oversized webhook body = 413 before signature work", oversizedWebhook.status === 413);

/* ---------- FC-33: password maximum ---------- */
const longSignup = await authApi.POST(req("/api/auth/signup",
  { email: "long@example.com", password: "y".repeat(129) }, "", "203.0.113.14"));
check("FC-33 signup password over 128 rejected", longSignup.status === 400 &&
  /at most 128/.test(((await longSignup.json()) as { message: string }).message));
const maxSignup = await authApi.POST(req("/api/auth/signup",
  { email: "max@example.com", password: "y".repeat(128) }, "", "203.0.113.15"));
check("FC-33 signup password of exactly 128 accepted", maxSignup.status === 200);
const hugeLogin = await authApi.POST(req("/api/auth/login",
  { email: "sec@example.com", password: "z".repeat(600) }, "", "203.0.113.16"));
check("FC-33 huge login password refused generically, no hashing DoS", hugeLogin.status === 401);
let hashThrew = false;
try { accounts.hashPassword("y".repeat(129)); } catch { hashThrew = true; }
check("FC-33 hashPassword refuses over-long input", hashThrew);
const legacySalt = "0123456789abcdef0123456789abcdef";
const legacyPw = "L".repeat(200);
const legacyHash = `${legacySalt}:${scryptSync(legacyPw, legacySalt, 64).toString("hex")}`;
check("FC-33 legacy over-128 password still verifies (no lockout)",
  accounts.verifyPassword(legacyPw, legacyHash) === true &&
  accounts.verifyPassword("z".repeat(600), legacyHash) === false);
const secUser = await db.one("SELECT id FROM users WHERE email = ?", ["sec@example.com"]);
await db.query(
  "INSERT INTO password_reset_tokens (token_hash, user_id, expires_at, used, created_at) VALUES (?, ?, ?, 0, ?)",
  [accounts.sha("reset-token-1"), String(secUser?.id), Date.now() + 3600_000, Date.now()],
);
const longReset = await authApi.POST(req("/api/auth/reset",
  { token: "reset-token-1", password: "y".repeat(129) }, "", "203.0.113.17"));
check("FC-33 reset password over 128 rejected", longReset.status === 400);
const goodReset = await authApi.POST(req("/api/auth/reset",
  { token: "reset-token-1", password: "new-security-password" }, "", "203.0.113.17"));
check("FC-33 reset with valid password still works after rejection", goodReset.status === 200);

/* ---------- FC-32 + FC-34: atomic rate limit + retention ---------- */
const concurrent = await Promise.all(
  Array.from({ length: 50 }, () => accounts.rateLimit(db, "test:concurrent", 10, 3600_000)),
);
check("FC-32 50 concurrent requests, limit 10: exactly 10 pass",
  concurrent.filter(Boolean).length === 10, `passed=${concurrent.filter(Boolean).length}`);
await db.query("INSERT INTO rate_limits (key, window_start, count) VALUES ('test:old', ?, 99)",
  [Date.now() - 25 * 3600_000]);
/* 10ms old: fresh for 24h cleanup, deterministically expired for the
   1ms window below (same-millisecond execution made this flaky). */
await db.query("INSERT INTO rate_limits (key, window_start, count) VALUES ('test:fresh', ?, 1)", [Date.now() - 10]);
await accounts.cleanupRateLimits(db);
const oldRow = await db.one("SELECT key FROM rate_limits WHERE key = 'test:old'");
const freshRow = await db.one("SELECT key FROM rate_limits WHERE key = 'test:fresh'");
check("FC-34 cleanup deletes expired rows, keeps fresh", !oldRow && Boolean(freshRow));
const expiredWindow = await accounts.rateLimit(db, "test:fresh", 1, 1);
check("FC-32 expired window resets atomically", expiredWindow === true);

/* ---------- FC-38: health live vs ready ---------- */
const live = await healthApi.GET(req("/health/live"));
const liveBody = (await live.json()) as Record<string, unknown>;
check("FC-38 liveness ok with counts, no dependency claims",
  live.status === 200 && liveBody.live === true && liveBody.ownWorkflows === 30100);
const ready = await healthApi.GET(req("/health/ready"));
const readyBody = (await ready.json()) as { ready: boolean; database: { state: string } };
check("FC-38 readiness ok when DB + migrations present",
  ready.status === 200 && readyBody.ready === true && readyBody.database.state === "ok");
const downDb = {
  provider: "test",
  query: async () => { throw new Error("connection refused to secret-host"); },
  one: async () => { throw new Error("connection refused to secret-host"); },
  exec: async () => { throw new Error("down"); },
};
const readyDown = await healthApi.readyResponse(downDb as never);
const readyDownText = await readyDown.text();
check("FC-38 readiness 503 when DB down, no memory/secret/host leak",
  readyDown.status === 503 && !/memory|secret-host|security-test|dummy-paddle/i.test(readyDownText));
const liveStill = await healthApi.GET(req("/health/live"));
check("FC-38 liveness stays ok while readiness fails", liveStill.status === 200);

/* ---------- FC-35/36/37: founding, legacy orders, webhook races ---------- */
const paddle = (id: string, type: string, data: Record<string, unknown>): Request => {
  const raw = JSON.stringify({ event_id: id, event_type: type, data });
  const ts = String(Math.floor(Date.now() / 1000));
  const h1 = createHmac("sha256", "security-test-paddle-webhook-secret").update(`${ts}:${raw}`).digest("hex");
  return new Request("http://localhost/api/webhooks/paddle", {
    method: "POST", headers: { "paddle-signature": `ts=${ts};h1=${h1}` }, body: raw,
  });
};
const counter = async () => {
  const row = await db.one("SELECT claimed, reserved, cap FROM founding_counter WHERE id = 1");
  return { claimed: Number(row?.claimed), reserved: Number(row?.reserved), cap: Number(row?.cap) };
};

/* Free model: checkout and payment webhooks refuse and grant
   nothing, however many arrive at once. Legacy founding machinery
   stays dormant and untouched. */
const buyerA = await accounts.createUser(db, "buyer-a@example.com", "buyer-password-a");
const checkoutA = await payments.startCheckout(db, buyerA.id, buyerA.email, "lifetime");
check("FC-35 checkout refused in free model", checkoutA.ok === false);
const orderA = await db.one("SELECT id FROM orders WHERE user_id = ?", [buyerA.id]);
check("FC-35 no order created by refused checkout", !orderA);
const paidItems = (priceId: string, cents: number) => ({
  currency_code: "USD",
  items: [{ price: { id: priceId, unit_price: { amount: String(cents), currency_code: "USD" } },
    quantity: 1, totals: { subtotal: String(cents), total: String(cents) } }],
  details: { totals: { subtotal: String(cents), total: String(cents), currency_code: "USD" } },
});
const eventA = () => paddle("evt_dup_race", "transaction.completed", {
  custom_data: { user_id: buyerA.id, plan: "lifetime", order_id: "order-none" }, customer_id: "ctm_a",
  ...paidItems("pri_lifetime_founding_dummy", 15000),
});
const dupResults = await Promise.all(Array.from({ length: 20 }, () => webhookApi.POST(eventA())));
const afterDup = await counter();
const entA = await accounts.getEntitlement(db, buyerA.id);
check("FC-37 20 concurrent payment webhooks: all refused, nothing granted",
  entA.plan === "free" && afterDup.claimed === 0 && afterDup.reserved === 0 &&
  dupResults.every((r) => r.status === 410));
const buyerB = await accounts.createUser(db, "buyer-b@example.com", "buyer-password-b");
process.env.ALLOW_LEGACY_WEBHOOK_ORDERS = "1";
await webhookApi.POST(paddle("evt_legacy_2", "transaction.completed", {
  custom_data: { user_id: buyerB.id, plan: "pro" }, customer_id: "ctm_b",
  ...paidItems("pri_pro_dummy", 1500),
}));
check("FC-36 legacy flag cannot grant in free model",
  (await accounts.getEntitlement(db, buyerB.id)).plan === "free");
delete process.env.ALLOW_LEGACY_WEBHOOK_ORDERS;
const buyers = await Promise.all(Array.from({ length: 10 }, (_, i) =>
  accounts.createUser(db, `racer-${i}@example.com`, `racer-password-${i}`)));
const starts = await Promise.all(buyers.map((b) => payments.startCheckout(db, b.id, b.email, "lifetime")));
const racerOrders = await db.query(
  "SELECT id FROM orders WHERE user_id IN (SELECT id FROM users WHERE email LIKE 'racer-%')");
check("FC-35 10 concurrent checkouts: all refused, no orders",
  starts.every((s) => !s.ok) && racerOrders.length === 0);

/* ---------- Import/export round-trip + malformed builder input ---------- */
const builder = await import("../../client/src/builderLogic.js");
const { LIBRARY } = await import("../../server/src/ownLibrary.js");
const { generatedAt, searchGenerated, bestGeneratedMatch } = await import("../../server/src/ownGenerated.js");
const { analyzeImport } = await import("../../server/src/ownFix.js");

function roundTrip(draft: Parameters<typeof builder.exportWorkflowJson>[0]): boolean {
  const exported = builder.exportWorkflowJson(draft);
  const restored = builder.sanitizeDraft(JSON.parse(exported));
  if (!restored) return false;
  const reExported = JSON.parse(builder.exportWorkflowJson(restored)) as {
    name: string; steps: { kind: string; fields: Record<string, unknown> }[];
    connections: { branch: string }[]; agent?: { name: string };
  };
  const first = JSON.parse(exported) as typeof reExported;
  return reExported.name === first.name &&
    JSON.stringify(reExported.steps.map((s) => [s.kind, s.fields])) ===
      JSON.stringify(first.steps.map((s) => [s.kind, s.fields])) &&
    reExported.connections.length === first.connections.length &&
    JSON.stringify(reExported.connections.map((c) => c.branch).sort()) ===
      JSON.stringify(first.connections.map((c) => c.branch).sort()) &&
    reExported.agent?.name === first.agent?.name;
}
check("round-trip: flagship export/import preserves steps, fields, branches, agent",
  roundTrip(LIBRARY[0]!.draft));
check("round-trip: premium generated export/import preserves everything",
  roundTrip(generatedAt(0).draft));
check("round-trip: easy-mode goal draft preserves everything",
  roundTrip(builder.draftFromGoal("bookings")));
const numericDraft = {
  name: "Numeric fields",
  steps: [
    { id: "a", kind: "manual", name: "Start", fields: {} },
    { id: "b", kind: "wait", name: "Wait a day", fields: { amount: "24" } },
    { id: "c", kind: "loop", name: "Each customer", fields: { batchSize: "10" } },
  ],
  connections: [
    { fromId: "a", toId: "b", branch: "main" as const },
    { fromId: "b", toId: "c", branch: "loop" as const },
  ],
};
check("round-trip: numeric wait/loop fields survive export/import", roundTrip(numericDraft));

check("malformed builder input never crashes sanitize",
  builder.sanitizeDraft(null) === null &&
  builder.sanitizeDraft([]) === null &&
  builder.sanitizeDraft({ steps: "nope" }) === null &&
  builder.sanitizeDraft({ steps: [null, 42, { kind: "not-a-kind" }] }) === null);
const messy = builder.sanitizeDraft({
  name: "Messy",
  steps: [
    { id: "same", kind: "manual", name: "Start", fields: { note: "x".repeat(50_000) } },
    { id: "same", kind: "whatsapp", name: "Send", fields: { textBody: "hi", count: 3 } },
    null,
  ],
  connections: [
    { from: "Start", to: "Send", branch: "main" },
    { from: "Start", to: "Ghost", branch: "main" },
    { from: "Start", to: "Send", branch: "sideways" },
  ],
});
check("malformed builder input: dup ids renamed, fields capped, bad connections dropped",
  Boolean(messy) && messy!.steps.length === 2 &&
  messy!.steps[0]!.id !== messy!.steps[1]!.id &&
  (messy!.steps[0]!.fields.note ?? "").length === 10_000 &&
  messy!.steps[1]!.fields.count === "3" &&
  messy!.connections?.length === 1);
check("Fix Tools malformed/oversized input reported, never crashes",
  analyzeImport("{broken").findings[0]?.level === "error" &&
  analyzeImport("x".repeat(2_000_001)).findings[0]?.level === "error" &&
  analyzeImport(JSON.stringify({ steps: [null] })).findings.some((f) => /not a valid step/.test(f.text)));

/* ---------- Search relevance sample ---------- */
check("search sample: invoices and dentist find results",
  searchGenerated("invoices", "", 1).total > 0 && searchGenerated("dentist", "", 1).total > 0);
const plumbing = bestGeneratedMatch("plumbing company sending quotes to customers", "standard");
check("search sample: plumbing quotes matches repair/quote work",
  Boolean(plumbing) && /repair|invoice|quote|approval/i.test(plumbing!.title) && !/logistics/i.test(plumbing!.title),
  plumbing?.title ?? "null");
const clinic = bestGeneratedMatch("dental clinic appointment reminders on whatsapp", "standard");
check("search sample: clinic appointments match clinic/dental work",
  Boolean(clinic) && /clinic|dental|appointment/i.test(`${clinic!.title} ${clinic!.industry}`),
  clinic?.title ?? "null");
check("search sample: nonsense returns no match, not a wrong workflow",
  bestGeneratedMatch("underwater basket weaving championship", "standard") === null);

/* ---------- Standalone alignment (source-level; runtime in fresh zip) ---------- */
const standalone = readFileSync(join(import.meta.dir, "..", "..", "standalone", "src", "server.ts"), "utf8");
check("standalone aligned: body limits, password cap, reservation, health split",
  standalone.includes("readBodyLimited") && standalone.includes("PASSWORD_MAX = 128") &&
  standalone.includes("reserveFounding") && standalone.includes("/health/ready") &&
  standalone.includes("INSERT OR IGNORE INTO webhook_events"));

console.log(`\n${passed} PASS / ${failed} FAIL`);
rmSync(process.env.SQLITE_PATH, { force: true });
process.exit(failed ? 1 : 0);
