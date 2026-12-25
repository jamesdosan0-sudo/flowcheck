/* v0.6.1 deep QA regression suite: money/billing verification,
   refunds, Polar/Creem payload shapes, separate subscription
   records, real-run data, schedule + webhook triggers, flagship
   calendar steps, sample time fields, signup enumeration, cron
   config, search "app", custom 404, SEO batch default and the
   ENGINE_VERSION test chain. Local SQLite + dummy secrets + fake
   fetch only. No real provider, email or customer account. */

import { createHmac, randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

process.env.DATABASE_PROVIDER = "sqlite-local";
process.env.SQLITE_PATH = join(import.meta.dir, "qa-v061-test.db");
process.env.SESSION_SECRET = "qa-v061-session-secret-0123456789abcdef";
process.env.PADDLE_WEBHOOK_SECRET = "qa-v061-paddle-webhook-secret";
process.env.PADDLE_API_KEY = "qa-v061-paddle-api-key";
process.env.CREEM_API_KEY = "qa-v061-creem-api-key";
process.env.CREEM_WEBHOOK_SECRET = "qa-v061-creem-webhook-secret";
process.env.POLAR_ACCESS_TOKEN = "qa-v061-polar-token";
const POLAR_KEY_BYTES = Buffer.from(Array.from({ length: 32 }, (_, i) => (7 + i * 13) % 256));
process.env.POLAR_WEBHOOK_SECRET = `whsec_${POLAR_KEY_BYTES.toString("base64")}`;
process.env.EMAIL_PROVIDER = "webhook";
process.env.EMAIL_WEBHOOK_URL = "https://email.example/send";
process.env.SITE_URL = "https://example.com";
process.env.FC_ENCRYPTION_KEY = Buffer.from(
  Array.from({ length: 32 }, (_, i) => (11 + i * 17) % 256)).toString("base64");
process.env.CRON_SECRET = "qa-v061-cron-secret-0123456789";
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
delete process.env.SEO_INDEXING;
delete process.env.SEO_INDEX_BATCH;
delete process.env.GEMINI_API_KEY;
for (const k of ["FC_KILL_CHECKOUT", "FC_KILL_CONNECTORS", "FC_KILL_DISPATCH",
  "FC_KILL_INDEXING", "FC_KILL_AI", "FC_KILL_SIGNUPS"]) delete process.env[k];
rmSync(process.env.SQLITE_PATH, { force: true });

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

/* Fake provider fetch: emails and subscription cancels are counted;
   anything else is refused so nothing leaves the sandbox. */
const sentEmails: Record<string, unknown>[] = [];
const cancelCalls: string[] = [];
globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  const url = String(input);
  if (url.startsWith("https://email.example/")) {
    sentEmails.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }
  if (/paddle\.com|creem\.io|polar\.sh/.test(url)) {
    cancelCalls.push(`${init?.method ?? "GET"} ${url}`);
    return new Response(JSON.stringify({ data: { status: "canceled" } }),
      { status: 200, headers: { "content-type": "application/json" } });
  }
  throw new Error(`unexpected fetch in test: ${url}`);
}) as typeof fetch;

const { getDb } = await import("../lib/db.js");
const authApi = await import("../../api/auth/[action].js");
const workspaceApi = await import("../../api/workspace/[action].js");
const cronApi = await import("../../api/cron/worker.js");
const payments = await import("../lib/payments.js");
const accounts = await import("../lib/accounts.js");
const convert = await import("../../server/src/flowConvert.js");
const library = await import("../../server/src/ownLibrary.js");
const generated = await import("../../server/src/ownGenerated.js");
const pages = await import("../lib/pages.js");
const pageApi = await import("../../api/page.js");
const safety = await import("../../server/src/launchSafety.js");
const { config } = await import("../lib/config.js");

const db = getDb();
const MIGRATIONS = ["0001_init.sql", "0002_flop_fix.sql", "0003_security_fc31_38.sql",
  "0004_deep_qa_dec24.sql", "0005_tenants_vault_usage.sql", "0006_gemini_ai.sql",
  "0007_az_launch_fixes.sql", "0008_qa_v060_fixes.sql", "0009_qa_v061_fixes.sql", "0010_account_self_service.sql", "0011_llm_any_model.sql"];
for (const f of MIGRATIONS)
  await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", f), "utf8"));
check("0 fresh sqlite migrations 0001-0010 apply", true);
{
  const pg = readFileSync(join(import.meta.dir, "..", "db", "postgres", "0009_qa_v061_fixes.sql"), "utf8");
  check("0 postgres 0009 has subscriptions, refund ledger, triggers",
    /CREATE TABLE IF NOT EXISTS subscriptions/.test(pg) &&
    /CREATE TABLE IF NOT EXISTS refund_ledger/.test(pg) &&
    /CREATE TABLE IF NOT EXISTS workflow_triggers/.test(pg) &&
    /provider_transaction_id/.test(pg));
}

const req = (path: string, body?: unknown, cookie = "", ip = "198.51.100.9") =>
  new Request(`http://localhost${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-real-ip": ip,
      ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const cookieOf = (res: Response): string =>
  (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
const json = async (res: Response): Promise<Record<string, unknown>> =>
  (await res.json().catch(() => ({}))) as Record<string, unknown>;
let ipSeq = 30;
async function signupLogin(email: string): Promise<string> {
  ipSeq += 1;
  const ip = `198.51.100.${ipSeq}`;
  await authApi.POST(req("/api/auth/signup", { email, password: "correct horse battery" }, "", ip));
  const login = await authApi.POST(req("/api/auth/login", { email, password: "correct horse battery" }, "", ip));
  return cookieOf(login);
}
const ws = async (action: string, cookie: string, body: Record<string, unknown> = {}) => {
  const res = await workspaceApi.POST(req(`/api/workspace/${action}`, body, cookie));
  return { status: res.status, data: await json(res) };
};
const userIdOf = async (email: string): Promise<string> =>
  String((await db.one("SELECT id FROM users WHERE email = ?", [email]))?.id ?? "");
async function makeOrder(userId: string, plan: string, amountCents: number, provider = "paddle"): Promise<string> {
  const id = randomUUID();
  await db.query(
    `INSERT INTO orders (id, user_id, tenant_id, plan, amount_cents, currency, status, provider, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'USD', 'pending', ?, ?, ?)`,
    [id, userId, `ten_${userId}`, plan, amountCents, provider, Date.now(), Date.now()]);
  return id;
}
const entOf = async (userId: string) => accounts.getEntitlement(db, userId);

/* --- 10: ENGINE_VERSION sync + version everywhere --- */
{
  /* In the shipped zip this manifest is the root package.json. */
  const deployPath = existsSync(join(import.meta.dir, "..", "package.deploy.json"))
    ? join(import.meta.dir, "..", "package.deploy.json")
    : join(import.meta.dir, "..", "..", "package.json");
  const deploy = JSON.parse(readFileSync(deployPath, "utf8")) as { version: string };
  const enginePkg = JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "engine", "package.json"), "utf8")) as { version: string };
  const adapter = readFileSync(join(import.meta.dir, "..", "..", "server", "src", "engineAdapter.ts"), "utf8");
  const compose = readFileSync(join(import.meta.dir, "..", "..", "engine", "docker-compose.yml"), "utf8");
  check("10 ENGINE_VERSION matches package + compose versions",
    adapter.includes(`ENGINE_VERSION = "${deploy.version}"`) &&
    enginePkg.version === deploy.version &&
    compose.includes(`flowcheck/engine:${deploy.version}`),
    `deploy=${deploy.version} engine=${enginePkg.version}`);
  const chain = (JSON.parse(readFileSync(deployPath, "utf8")) as
    { scripts: { test: string } }).scripts.test;
  check("10 full test chain includes v0.6.1, account self-service, overnight QA, readiness, free-ads last",
    chain.includes("production/tests/qa-v061-fixes.ts") &&
    chain.includes("production/tests/account-self-service.ts") &&
    chain.includes("production/tests/qa-overnight-dec25.ts") &&
    chain.includes("production/tests/readiness-dec25.ts") &&
    chain.includes("production/tests/fix-all-dec25.ts") &&
    chain.trimEnd().endsWith("production/tests/free-ads-dec25.ts"), chain);
}

/* --- Paddle helpers (real payload shape: items + details.totals) --- */
const PADDLE_PRICE: Record<string, string> = {
  pro: config.paddlePricePro, pro_annual: config.paddlePriceProAnnual,
  agency: config.paddlePriceAgency, agency_annual: config.paddlePriceAgencyAnnual,
  lifetime: config.paddlePriceLifetimeFounding,
};
const PLAN_CENTS: Record<string, number> = {
  pro: 1500, pro_annual: 12000, agency: 4900, agency_annual: 39000, lifetime: 15000,
};
function paddleEvent(id: string, type: string, data: Record<string, unknown>) {
  const raw = JSON.stringify({ event_id: id, event_type: type,
    occurred_at: new Date().toISOString(), data });
  const ts = String(Math.floor(Date.now() / 1000));
  const h1 = createHmac("sha256", process.env.PADDLE_WEBHOOK_SECRET!)
    .update(`${ts}:${raw}`).digest("hex");
  return { raw, headers: new Headers({ "paddle-signature": `ts=${ts};h1=${h1}` }) };
}
function paddlePaid(id: string, userId: string, plan: string, orderId: string,
  opts: { priceId?: string; subtotal?: number; currency?: string; subscriptionId?: string;
          customerId?: string; transactionId?: string; periodEnd?: string } = {}) {
  const cents = opts.subtotal ?? PLAN_CENTS[plan]!;
  return paddleEvent(id, "transaction.completed", {
    id: opts.transactionId ?? `txn_${id}`,
    customer_id: opts.customerId ?? `ctm_${userId.slice(0, 8)}`,
    subscription_id: plan === "lifetime" ? null : (opts.subscriptionId ?? `sub_${id}`),
    currency_code: opts.currency ?? "USD",
    custom_data: { user_id: userId, plan, order_id: orderId },
    items: [{ price: { id: opts.priceId ?? PADDLE_PRICE[plan], product_id: "pro_x",
      unit_price: { amount: String(cents), currency_code: opts.currency ?? "USD" } },
      quantity: 1, totals: { subtotal: String(cents), tax: "0", total: String(cents) } }],
    details: { totals: { subtotal: String(cents), tax: "0", total: String(cents),
      grand_total: String(cents), currency_code: opts.currency ?? "USD" } },
    ...(opts.periodEnd ? { current_billing_period: { ends_at: opts.periodEnd } } : {}),
  });
}

/* --- 1: Paddle amount/price/currency verification --- */
{
  const cookie = await signupLogin("v61-paddle@example.com");
  void cookie;
  const uid = await userIdOf("v61-paddle@example.com");
  const orderId = await makeOrder(uid, "lifetime", 15000);
  // $15 Pro price + Lifetime plan/order: the QA attack.
  let e = paddlePaid("evt_v61_wrong_price", uid, "lifetime", orderId,
    { priceId: config.paddlePricePro, subtotal: 1500 });
  let r = await payments.handleWebhook(db, "paddle", e.raw, e.headers);
  check("1 wrong price id + total does not grant Lifetime",
    r.status !== 200 && (await entOf(uid)).plan === "free", JSON.stringify(r));
  const orderRow = await db.one("SELECT status FROM orders WHERE id = ?", [orderId]);
  check("1 mismatched payment leaves order pending for the real payment",
    orderRow?.status === "pending", String(orderRow?.status));
  // Right price, wrong total.
  e = paddlePaid("evt_v61_wrong_total", uid, "lifetime", orderId, { subtotal: 100 });
  r = await payments.handleWebhook(db, "paddle", e.raw, e.headers);
  check("1 right price but wrong total does not grant",
    r.status !== 200 && (await entOf(uid)).plan === "free");
  // Wrong currency.
  e = paddlePaid("evt_v61_wrong_ccy", uid, "lifetime", orderId, { currency: "EUR" });
  r = await payments.handleWebhook(db, "paddle", e.raw, e.headers);
  check("1 wrong currency does not grant",
    r.status !== 200 && (await entOf(uid)).plan === "free");
  // Missing items/totals entirely.
  e = paddleEvent("evt_v61_no_items", "transaction.completed", {
    customer_id: "ctm_x", custom_data: { user_id: uid, plan: "lifetime", order_id: orderId },
  });
  r = await payments.handleWebhook(db, "paddle", e.raw, e.headers);
  check("1 payment without price/total proof does not grant",
    r.status !== 200 && (await entOf(uid)).plan === "free");
  // Correct payment grants and records the transaction on the order.
  e = paddlePaid("evt_v61_good", uid, "lifetime", orderId, { transactionId: "txn_v61_lifetime" });
  r = await payments.handleWebhook(db, "paddle", e.raw, e.headers);
  const paidOrder = await db.one(
    "SELECT status, provider_transaction_id FROM orders WHERE id = ?", [orderId]);
  check("1 correct price + total + currency grants and stores transaction id",
    r.status === 200 && (await entOf(uid)).plan === "lifetime" &&
    paidOrder?.status === "paid" && paidOrder?.provider_transaction_id === "txn_v61_lifetime",
    JSON.stringify({ r, paidOrder }));
}

/* --- 2 + 6: adjustment.updated, summed partial refunds --- */
{
  await signupLogin("v61-refund@example.com");
  const uid = await userIdOf("v61-refund@example.com");
  const orderId = await makeOrder(uid, "pro", 1500);
  const periodEnd = new Date(Date.now() + 30 * 24 * 3600_000).toISOString();
  let e = paddlePaid("evt_v61_refund_buy", uid, "pro", orderId,
    { subscriptionId: "sub_v61_refund", transactionId: "txn_v61_refund", periodEnd });
  await payments.handleWebhook(db, "paddle", e.raw, e.headers);
  check("2 setup: Pro granted", (await entOf(uid)).plan === "pro");
  const adjustment = (id: string, adjId: string, type: string, status: string, total: string) =>
    paddleEvent(id, "adjustment." + type, {
      id: adjId, action: "refund", status, type: "partial",
      transaction_id: "txn_v61_refund", subscription_id: "sub_v61_refund",
      customer_id: `ctm_${uid.slice(0, 8)}`, currency_code: "USD",
      totals: { subtotal: total, tax: "0", total },
    });
  // Manually approved refund: created pending, then updated approved.
  e = adjustment("evt_v61_adj1_created", "adj_v61_1", "created", "pending_approval", "750");
  await payments.handleWebhook(db, "paddle", e.raw, e.headers);
  check("2 pending_approval refund keeps access", (await entOf(uid)).plan === "pro");
  e = adjustment("evt_v61_adj1_updated", "adj_v61_1", "updated", "approved", "750");
  await payments.handleWebhook(db, "paddle", e.raw, e.headers);
  check("6 first approved 50% refund keeps access (partial)",
    (await entOf(uid)).plan === "pro" && (await entOf(uid)).status === "active");
  // Redelivery of the same adjustment must not double-count.
  e = adjustment("evt_v61_adj1_again", "adj_v61_1", "updated", "approved", "750");
  await payments.handleWebhook(db, "paddle", e.raw, e.headers);
  check("6 same adjustment redelivered is not counted twice",
    (await entOf(uid)).plan === "pro");
  // Second 50% refund: sum reaches the full transaction.
  e = adjustment("evt_v61_adj2_created", "adj_v61_2", "created", "pending_approval", "750");
  await payments.handleWebhook(db, "paddle", e.raw, e.headers);
  check("2 second refund pending keeps access", (await entOf(uid)).plan === "pro");
  e = adjustment("evt_v61_adj2_updated", "adj_v61_2", "updated", "approved", "750");
  await payments.handleWebhook(db, "paddle", e.raw, e.headers);
  const ent = await entOf(uid);
  check("6 two approved 50% refunds sum to full and revoke",
    ent.plan === "free" && ent.status === "refunded", JSON.stringify(ent));
}

/* --- 3: Polar Standard Webhooks, both key formats, webhook-id --- */
function polarEvent(id: string, type: string, data: Record<string, unknown>,
  keyMode: "standard" | "legacy" = "standard") {
  const raw = JSON.stringify({ type, data });
  const ts = String(Math.floor(Date.now() / 1000));
  const key = keyMode === "standard" ? POLAR_KEY_BYTES
    : Buffer.from(process.env.POLAR_WEBHOOK_SECRET!, "utf8");
  const sig = createHmac("sha256", key).update(`${id}.${ts}.${raw}`).digest("base64");
  return { raw, headers: new Headers({
    "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": `v1,${sig}`,
  }) };
}
{
  await signupLogin("v61-polar@example.com");
  const uid = await userIdOf("v61-polar@example.com");
  const orderId = await makeOrder(uid, "pro", 1500, "polar");
  const periodEnd = new Date(Date.now() + 30 * 24 * 3600_000).toISOString();
  const polarData = (productId: string, amount: number) => ({
    id: "ord_polar_1", amount, tax_amount: 0, currency: "usd",
    customer_id: "cus_polar_1", product_id: productId, subscription_id: "sub_polar_1",
    metadata: { user_id: uid, plan: "pro", order_id: orderId },
    product: { id: productId },
    subscription: { id: "sub_polar_1", current_period_end: periodEnd, product_id: productId },
  });
  let e = polarEvent("msg_polar_wrong", "order.paid", polarData("polar-agency", 4900));
  let r = await payments.handleWebhook(db, "polar", e.raw, e.headers);
  check("3 Polar wrong product/amount does not grant",
    r.status !== 200 && (await entOf(uid)).plan === "free", JSON.stringify(r));
  e = polarEvent("msg_polar_good", "order.paid", polarData("polar-pro", 1500));
  r = await payments.handleWebhook(db, "polar", e.raw, e.headers);
  check("3 Polar Standard Webhooks signature (whsec_ key) grants",
    r.status === 200 && (await entOf(uid)).plan === "pro", JSON.stringify(r));
  const dupe = await payments.handleWebhook(db, "polar", e.raw, e.headers);
  check("3 Polar webhook-id dedupes redelivery", dupe.body.duplicate === true);
  // Legacy key format: HMAC key is the UTF-8 bytes of the full secret.
  const order2 = await makeOrder(uid, "agency", 4900, "polar");
  e = polarEvent("msg_polar_legacy", "order.paid", {
    id: "ord_polar_2", amount: 4900, currency: "usd", customer_id: "cus_polar_1",
    product_id: "polar-agency", subscription_id: "sub_polar_2",
    metadata: { user_id: uid, plan: "agency", order_id: order2 },
    product: { id: "polar-agency" },
    subscription: { id: "sub_polar_2", current_period_end: periodEnd },
  }, "legacy");
  r = await payments.handleWebhook(db, "polar", e.raw, e.headers);
  check("3 Polar legacy key format also verifies and grants Agency",
    r.status === 200 && (await entOf(uid)).plan === "agency", JSON.stringify(r));
  // Bad signature rejected.
  const bad = polarEvent("msg_polar_bad", "order.paid", polarData("polar-pro", 1500));
  bad.headers.set("webhook-signature", "v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=");
  r = await payments.handleWebhook(db, "polar", bad.raw, bad.headers);
  check("3 Polar bad signature is 401", r.status === 401);
  // Cancel old Pro subscription: Agency must survive (matching id only).
  e = polarEvent("msg_polar_cancel_old", "subscription.canceled", {
    id: "sub_polar_1", status: "canceled", customer_id: "cus_polar_1",
    product_id: "polar-pro", current_period_end: periodEnd,
    metadata: { user_id: uid, plan: "pro" },
  });
  r = await payments.handleWebhook(db, "polar", e.raw, e.headers);
  const ent = await entOf(uid);
  check("5 cancelling old Pro does not cancel newer Agency",
    r.status === 200 && ent.plan === "agency" && ent.status === "active", JSON.stringify(ent));
}

/* --- 4: Creem docs payload shapes --- */
function creemEvent(id: string, type: string, object: Record<string, unknown>) {
  const raw = JSON.stringify({ id, eventType: type, created_at: Date.now(), object });
  const sig = createHmac("sha256", process.env.CREEM_WEBHOOK_SECRET!).update(raw).digest("hex");
  return { raw, headers: new Headers({ "creem-signature": sig }) };
}
{
  await signupLogin("v61-creem@example.com");
  const uid = await userIdOf("v61-creem@example.com");
  const orderId = await makeOrder(uid, "pro", 1500, "creem");
  const periodEnd = new Date(Date.now() + 20 * 24 * 3600_000).toISOString();
  const checkoutObject = (productId: string, amount: number, meta: Record<string, unknown>) => ({
    id: "ch_v61_1", object: "checkout", metadata: meta,
    order: { id: "ord_creem_1", customer: "cust_creem_1", product: productId,
      amount, currency: "USD", amount_paid: amount, status: "paid",
      transaction: "tran_creem_1" },
    product: { id: productId, price: amount, currency: "USD" },
    customer: { id: "cust_creem_1", email: "v61-creem@example.com" },
    subscription: { id: "sub_creem_1", product: productId, customer: "cust_creem_1",
      status: "active", current_period_end_date: periodEnd, metadata: meta },
  });
  const meta = { user_id: uid, plan: "pro", order_id: orderId };
  let e = creemEvent("evt_creem_wrong", "checkout.completed", checkoutObject("creem-agency", 4900, meta));
  let r = await payments.handleWebhook(db, "creem", e.raw, e.headers);
  check("4 Creem wrong product/amount does not grant",
    r.status !== 200 && (await entOf(uid)).plan === "free", JSON.stringify(r));
  e = creemEvent("evt_creem_good", "checkout.completed", checkoutObject("creem-pro", 1500, meta));
  r = await payments.handleWebhook(db, "creem", e.raw, e.headers);
  const sub = await db.one(
    "SELECT provider_customer_id, provider_subscription_id, current_period_end FROM subscriptions WHERE user_id = ? AND provider = 'creem'",
    [uid]).catch(() => null);
  check("4 Creem checkout grants and saves customer/subscription/period",
    r.status === 200 && (await entOf(uid)).plan === "pro" &&
    sub?.provider_customer_id === "cust_creem_1" &&
    sub?.provider_subscription_id === "sub_creem_1" &&
    Number(sub?.current_period_end) === Date.parse(periodEnd),
    JSON.stringify({ r, sub }));
  // Renewal: subscription.paid extends the period.
  const periodEnd2 = new Date(Date.now() + 50 * 24 * 3600_000).toISOString();
  e = creemEvent("evt_creem_renew", "subscription.paid", {
    id: "sub_creem_1", object: "subscription", status: "active",
    product: { id: "creem-pro", price: 1500, currency: "USD" },
    customer: { id: "cust_creem_1" },
    current_period_end_date: periodEnd2,
    last_transaction: { id: "tran_creem_2", amount: 1500, amount_paid: 1500,
      currency: "USD", status: "paid", subscription: "sub_creem_1", customer: null },
    metadata: meta,
  });
  r = await payments.handleWebhook(db, "creem", e.raw, e.headers);
  const ent2 = await entOf(uid);
  check("4 Creem subscription.paid renewal extends period end",
    r.status === 200 && ent2.plan === "pro" &&
    ent2.currentPeriodEnd === Date.parse(periodEnd2), JSON.stringify(ent2));
  // Cancel with paid days left: grace until period end, not instant loss.
  e = creemEvent("evt_creem_cancel", "subscription.canceled", {
    id: "sub_creem_1", object: "subscription", status: "canceled",
    product: { id: "creem-pro" }, customer: { id: "cust_creem_1" },
    current_period_end_date: periodEnd2, canceled_at: new Date().toISOString(),
    metadata: meta,
  });
  r = await payments.handleWebhook(db, "creem", e.raw, e.headers);
  const ent3 = await entOf(uid);
  check("4 Creem cancel keeps access until paid period end",
    r.status === 200 && ent3.plan === "pro" && ent3.status === "canceled" &&
    accounts.hasAccess({ id: uid, email: "v61-creem@example.com" }, ent3),
    JSON.stringify(ent3));
  // Refund without any metadata: lookup by transaction/subscription.
  e = creemEvent("evt_creem_refund", "refund.created", {
    id: "ref_creem_1", object: "refund", status: "succeeded",
    refund_amount: 1500, refund_currency: "USD",
    transaction: { id: "tran_creem_2", amount: 1500, amount_paid: 1500, currency: "USD",
      status: "refunded", refunded_amount: 1500, order: "ord_creem_1",
      subscription: "sub_creem_1", customer: "cust_creem_1" },
    subscription: { id: "sub_creem_1", product: "creem-pro", customer: "cust_creem_1",
      status: "canceled", current_period_end_date: periodEnd2 },
    customer: { id: "cust_creem_1" },
  });
  r = await payments.handleWebhook(db, "creem", e.raw, e.headers);
  const ent4 = await entOf(uid);
  check("4 Creem refund without metadata still revokes via lookup",
    r.status === 200 && ent4.plan === "free" && ent4.status === "refunded",
    JSON.stringify({ r, ent4 }));
}

/* --- 5: separate subscriptions, delete cancels all --- */
{
  const cookie = await signupLogin("v61-upgrade@example.com");
  const uid = await userIdOf("v61-upgrade@example.com");
  const periodEnd = new Date(Date.now() + 30 * 24 * 3600_000).toISOString();
  let orderId = await makeOrder(uid, "pro", 1500);
  let e = paddlePaid("evt_v61_up_pro", uid, "pro", orderId,
    { subscriptionId: "sub_v61_old_pro", periodEnd });
  await payments.handleWebhook(db, "paddle", e.raw, e.headers);
  orderId = await makeOrder(uid, "lifetime", 15000);
  e = paddlePaid("evt_v61_up_life", uid, "lifetime", orderId,
    { transactionId: "txn_v61_up_life" });
  await payments.handleWebhook(db, "paddle", e.raw, e.headers);
  const subs = await db.query(
    "SELECT plan, status, provider_subscription_id FROM subscriptions WHERE user_id = ? ORDER BY created_at",
    [uid]).catch(() => []);
  check("5 Pro and Lifetime tracked as separate subscription records",
    subs.length === 2 && (await entOf(uid)).plan === "lifetime", JSON.stringify(subs));
  cancelCalls.length = 0;
  const del = await authApi.POST(req("/api/auth/delete-account",
    { password: "correct horse battery", confirm: "DELETE" }, cookie));
  check("5 account deletion cancels the old Pro subscription too",
    del.status === 200 && cancelCalls.some((c) => c.includes("sub_v61_old_pro")),
    JSON.stringify(cancelCalls));
}

/* --- 7 + 10(sample): real-run data validation, CSV, sample fields --- */
const dayZone = ["UTC", "Asia/Karachi", "America/New_York", "Australia/Sydney",
  "Pacific/Kiritimati", "Pacific/Niue", "Europe/London", "Asia/Tokyo"]
  .find((tz) => !safety.isQuietTime(new Date(), tz, 21, 8)) ?? "UTC";
{
  for (const field of ["time", "date", "appointment_time", "appointment_date",
    "due_date", "service", "location", "business_name", "order_id", "link"])
    check(`10 SAMPLE_EVENT has ${field}`, field in convert.SAMPLE_EVENT);
  const cookie = await signupLogin("v61-run@example.com");
  const definition = {
    name: "Reminder with time",
    steps: [
      { id: "s1", kind: "manual", name: "Start", fields: {} },
      { id: "s2", kind: "approval", name: "Ask my approval", fields: {} },
      { id: "s3", kind: "whatsapp", name: "Send reminder",
        fields: { recipientPhoneNumber: "{{customer_phone}}",
          textBody: "Hi {{name}}, see you at {{time}} on {{date}}." } },
    ],
  };
  const created = await ws("workflow-create", cookie,
    { name: "Reminder with time", definition: JSON.stringify(definition), source: "blank" });
  const workflowId = String(created.data.workflowId ?? "");
  check("7 flow created for real-run test", created.status === 200 && Boolean(workflowId),
    JSON.stringify(created.data));
  const preview = await ws("run-preview", cookie, { workflowId, event: {} });
  const required = (preview.data.requiredFields as string[] | undefined) ?? [];
  check("7 run-preview lists required fields incl. name/time/date/customer_phone",
    ["name", "time", "date", "customer_phone"].every((f) => required.includes(f)),
    JSON.stringify(preview.data));
  const missing = await ws("run-record", cookie, {
    workflowId, test: false, idempotencyKey: `v61-missing-${Date.now()}`, event: {},
  });
  check("7 real run without customer data is refused before approval, naming fields",
    missing.status === 400 && /name/.test(String(missing.data.message)) &&
    /time/.test(String(missing.data.message)), JSON.stringify(missing.data));
  const real = await ws("run-record", cookie, {
    workflowId, test: false, idempotencyKey: `v61-real-${Date.now()}`,
    event: { name: "Sam", customer_phone: "+15550000000", phone: "+15550000000",
      time: "10:30", date: "tomorrow", timeZone: dayZone, consentConfirmed: true },
  });
  check("7 real run with supplied data reaches approval with values filled",
    real.status === 200 && String(real.data.status).includes("approval"),
    JSON.stringify(real.data).slice(0, 300));
  const sample = await ws("run-record", cookie, {
    workflowId, test: true, idempotencyKey: `v61-sample-${Date.now()}`,
  });
  check("10 sample test with {{time}}/{{date}} does not block on missing fields",
    sample.status === 200 && !/missing/i.test(JSON.stringify(sample.data)),
    JSON.stringify(sample.data).slice(0, 300));
  // CSV/list upload parsing (dashboard helper).
  let runData: { parseRunCsv?: (text: string) => { rows: Record<string, string>[]; errors: string[] } } = {};
  try { runData = await import("../../client/src/runData.js"); } catch { /* failing first */ }
  const parsed = runData.parseRunCsv?.(
    "name,customer_phone,time,date\n\"Sam, Jr\",+15550000000,10:30,tomorrow\nJo,+15550000001,11:00,tomorrow\n");
  check("7 CSV upload parses quoted rows into run data",
    parsed?.rows.length === 2 && parsed.rows[0]?.name === "Sam, Jr" &&
    parsed.errors.length === 0, JSON.stringify(parsed));
  const badCsv = runData.parseRunCsv?.("name,time\nOnlyName\n");
  check("7 CSV with a short row reports a plain error",
    (badCsv?.errors.length ?? 0) > 0, JSON.stringify(badCsv));
}

/* --- 8: schedule + webhook triggers --- */
{
  const cookie = await signupLogin("v61-trigger@example.com");
  const definition = {
    name: "Morning reminder",
    steps: [
      { id: "s1", kind: "schedule", name: "Every morning", fields: { scheduleNote: "Every day at 9am" } },
      { id: "s2", kind: "approval", name: "Ask my approval", fields: {} },
      { id: "s3", kind: "whatsapp", name: "Send reminder",
        fields: { recipientPhoneNumber: "{{customer_phone}}",
          textBody: "Hi {{name}}, your appointment is {{date}} at {{time}}." } },
    ],
  };
  const created = await ws("workflow-create", cookie,
    { name: "Morning reminder", definition: JSON.stringify(definition), source: "blank" });
  const workflowId = String(created.data.workflowId ?? "");
  const saved = await ws("trigger-save", cookie, {
    workflowId, kind: "schedule", enabled: true, time: "09:00",
    days: [0, 1, 2, 3, 4, 5, 6], timezone: "Asia/Karachi",
    event: { name: "Sam", customer_phone: "+15550000000", phone: "+15550000000",
      consentConfirmed: true, timeZone: dayZone },
  });
  check("8 schedule trigger saves with a next run time",
    saved.status === 200 && Number(saved.data.nextRunAt) > Date.now(),
    JSON.stringify(saved.data));
  // Force it due, then a cron pass must fire it exactly once.
  await db.query("UPDATE workflow_triggers SET next_run_at = ? WHERE workflow_id = ?",
    [Date.now() - 1000, workflowId]).catch(() => []);
  const pass1 = await cronApi.runCronPass(db);
  const runs1 = await ws("runs", cookie, { workflowId });
  const runRows = (runs1.data.runs as Record<string, unknown>[] | undefined) ?? [];
  check("8 cron fires the due schedule trigger into a real run",
    runRows.length >= 1 && JSON.stringify(pass1).length > 0,
    JSON.stringify({ pass1, runs: runRows.length }));
  const pass2 = await cronApi.runCronPass(db);
  const runs2 = await ws("runs", cookie, { workflowId });
  check("8 schedule does not fire twice for the same occurrence",
    ((runs2.data.runs as unknown[]) ?? []).length === runRows.length,
    JSON.stringify(pass2));
  const trigRow = await db.one(
    "SELECT next_run_at, timezone FROM workflow_triggers WHERE workflow_id = ? AND kind = 'schedule'",
    [workflowId]).catch(() => null);
  check("8 next occurrence is in the future in the chosen timezone",
    Number(trigRow?.next_run_at) > Date.now() && trigRow?.timezone === "Asia/Karachi");

  // Webhook trigger: URL + secret, idempotency, tenant isolation.
  const hook = await ws("trigger-save", cookie, { workflowId, kind: "webhook", enabled: true });
  const hookUrl = String(hook.data.webhookUrl ?? "");
  const hookSecret = String(hook.data.webhookSecret ?? "");
  check("8 webhook trigger returns a URL and one-time secret",
    hook.status === 200 && hookUrl.includes("/hooks/") && hookSecret.length >= 24,
    JSON.stringify(hook.data));
  let hooksApi: { POST?: (r: Request) => Promise<Response> } = {};
  try { hooksApi = await import("../../api/hooks/[token].js"); } catch { /* failing first */ }
  const token = hookUrl.split("/hooks/")[1] ?? "";
  const fire = (secret: string, key: string) => hooksApi.POST!(new Request(
    `http://localhost/api/hooks/${token}`, {
      method: "POST",
      headers: { "content-type": "application/json",
        "x-flowcheck-secret": secret, "idempotency-key": key },
      body: JSON.stringify({ name: "Jo", customer_phone: "+15550000001",
        phone: "+15550000001", date: "tomorrow", time: "11:00",
        consentConfirmed: true, timeZone: dayZone }),
    }));
  if (hooksApi.POST) {
    const wrongSecret = await fire("wrong-secret-wrong-secret", "v61-hook-1");
    check("8 webhook trigger rejects a wrong secret", wrongSecret.status === 401);
    const okFire = await fire(hookSecret, "v61-hook-1");
    const okBody = await json(okFire);
    check("8 webhook trigger starts a run with the posted data",
      okFire.status === 200 && okBody.ok === true, JSON.stringify(okBody));
    const dupeFire = await fire(hookSecret, "v61-hook-1");
    const dupeBody = await json(dupeFire);
    check("8 webhook trigger idempotency key prevents a second run",
      dupeBody.duplicate === true, JSON.stringify(dupeBody));
    const noKey = await hooksApi.POST(new Request(`http://localhost/api/hooks/${token}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-flowcheck-secret": hookSecret },
      body: JSON.stringify({ name: "Jo" }),
    }));
    check("8 webhook trigger without idempotency key is refused", noKey.status === 400);
  } else {
    check("8 webhook trigger endpoint exists", false, "api/hooks/[token].ts missing");
  }
}

/* --- 9: flagship calendar templates addable --- */
{
  let compileOk = 0;
  const failures: string[] = [];
  for (const t of library.LIBRARY) {
    try { convert.compileBlueprint(t.draft, { id: t.id }); compileOk += 1; }
    catch (e) { failures.push(`${t.id}: ${e instanceof Error ? e.message : String(e)}`); }
  }
  check("9 all 100 flagship templates compile for My Flows",
    library.LIBRARY.length === 100 && compileOk === 100, failures.slice(0, 3).join(" | "));
  const calendarTemplates = library.LIBRARY.filter((t) =>
    t.draft.steps.some((s) => s.kind === "calendar"));
  check("9 calendar flagship templates exist and compile via calendar connector",
    calendarTemplates.length >= 10 &&
    calendarTemplates.every((t) => {
      const wf = convert.compileBlueprint(t.draft, { id: t.id }).workflow;
      return wf.steps.some((s) => s.connector === "calendar");
    }), `${calendarTemplates.length} calendar templates`);
}

/* --- 11: signup enumeration via /api/auth/me --- */
{
  const email = "v61-enum@example.com";
  const first = await authApi.POST(req("/api/auth/signup",
    { email, password: "correct horse battery" }, "", "198.51.100.201"));
  const firstBody = await json(first.clone());
  const meFirst = await json(await authApi.GET(req("/api/auth/me", undefined, cookieOf(first))));
  const second = await authApi.POST(req("/api/auth/signup",
    { email, password: "a different password 1" }, "", "198.51.100.202"));
  const secondBody = await json(second.clone());
  const meSecond = await json(await authApi.GET(req("/api/auth/me", undefined, cookieOf(second))));
  check("11 signup body identical for new and existing email",
    JSON.stringify(firstBody) === JSON.stringify(secondBody),
    JSON.stringify({ firstBody, secondBody }));
  check("11 neither signup cookie authenticates (no auth/me enumeration)",
    meFirst.user === null && meSecond.user === null,
    JSON.stringify({ meFirst: meFirst.user, meSecond: meSecond.user }));
  check("11 verification email was sent for the new account",
    sentEmails.some((m) => JSON.stringify(m).includes(email) &&
      JSON.stringify(m).includes("verify=")),
    `${sentEmails.length} emails`);
  const verifyMail = sentEmails.find((m) => JSON.stringify(m).includes(email));
  const token = /verify=([A-Za-z0-9_-]+)/.exec(JSON.stringify(verifyMail))?.[1] ?? "";
  const verify = await authApi.POST(req("/api/auth/verify", { token }, "", "198.51.100.203"));
  check("11 emailed verify link works without a session, then login works",
    verify.status === 200 && Boolean(await signupLogin(email)) && token.length > 10,
    `verify=${verify.status}`);
}

/* --- 12: cron Hobby-safe config + Pro option docs --- */
{
  const vercel = JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "vercel.json"), "utf8")) as
    { crons?: { path: string; schedule: string }[]; rewrites?: { source: string; destination: string }[] };
  const schedules = (vercel.crons ?? []).map((c) => c.schedule);
  check("12 vercel.json cron is Hobby-safe (daily, not every minute)",
    schedules.length >= 1 && schedules.every((s) => s !== "* * * * *"),
    JSON.stringify(schedules));
  const readme = readFileSync(join(import.meta.dir, "..", "README.md"), "utf8");
  check("12 docs explain Pro per-minute cron option and env",
    /Pro/.test(readme) && readme.includes("* * * * *") && readme.includes("FC_CRON_MODE"));
  const catchAll = (vercel.rewrites ?? []).at(-1);
  check("13 vercel catch-all rewrite sends unknown addresses to the 404 page",
    catchAll?.destination.includes("/api/page") === true &&
    (catchAll?.source.includes(":path") || catchAll?.source.includes("(.*)")) === true,
    JSON.stringify(catchAll));
}

/* --- 13: search app, custom 404, SEO batch default --- */
{
  const gen = generated.searchGenerated("app", "", 1, 24, "standard");
  check("13 library search for \"app\" returns results", gen.total > 0, `total=${gen.total}`);
  const lib = library.searchLibrary("app", "");
  check("13 flagship search for \"app\" returns results", lib.length > 0, `n=${lib.length}`);
  const notFound = pageApi.GET(new Request("http://localhost/api/page?path=/no-such-page-v61"));
  const body = await notFound.text();
  check("13 unknown address gets a custom 404 page with navigation",
    notFound.status === 404 && /Page not found/.test(body) &&
    body.includes('href="/workflows"') && body.includes('href="/pricing"') &&
    /noindex/.test(body));
  check("13 SEO batch default is small (100) while indexing stays off",
    config.indexBatch === 100 && config.indexing === false,
    `batch=${config.indexBatch} indexing=${config.indexing}`);
  check("13 batch 100 is the flagship set only",
    JSON.stringify(pages.batchCounts(100)) ===
    JSON.stringify({ flagship: 100, premium: 0, normal: 0, total: 100 }));
  const readme = readFileSync(join(import.meta.dir, "..", "README.md"), "utf8");
  check("13 docs warn against indexing all 30,000 generated pages at once",
    /scaled|thin content/i.test(readme) && /100/.test(readme));
  check("13 checkout stays disabled by default",
    payments && config.paymentsEnabled === false);
}

console.log(`\nqa-v061-fixes: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
