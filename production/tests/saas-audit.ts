/* SaaS audit regression tests (full product): tenant isolation,
   roles, multi-flow My Flows, encrypted credentials, usage limits,
   Paddle wiring + subscription lifecycle, transactional outbox,
   version sync, strict env. Local SQLite + dummy secrets only; no
   real payment, email or integration account. */

import { createHmac } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

process.env.DATABASE_PROVIDER = "sqlite-local";
process.env.SQLITE_PATH = join(import.meta.dir, "saas-audit-test.db");
process.env.SESSION_SECRET = "saas-audit-test-session-secret-0123456789";
process.env.PADDLE_WEBHOOK_SECRET = "saas-audit-paddle-webhook-secret-0123456789";
process.env.FC_ENCRYPTION_KEY = Buffer.from(
  Array.from({ length: 32 }, (_, i) => (13 + i * 29) % 256)).toString("base64");
process.env.FC_CONNECTOR_MODE = "mock";
delete process.env.PAYMENTS_ENABLED;
delete process.env.PADDLE_CHECKOUT_READY;
delete process.env.PADDLE_API_KEY;
rmSync(process.env.SQLITE_PATH, { force: true });

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const { getDb } = await import("../lib/db.js");
const { config, checkoutConfigured } = await import("../lib/config.js");
const authApi = await import("../../api/auth/[action].js");
const workspaceApi = await import("../../api/workspace/[action].js");
const { handleWebhook, lifetimePriceId, startCheckout } = await import("../lib/payments.js");
const { getEntitlement, hasAccess } = await import("../lib/accounts.js");
const { PLAN_LIMITS } = await import("../lib/tenants.js");
const { claimOutbox, completeOutbox, getEngineRun, putEngineRun } = await import("../lib/engineDbStore.js");

const db = getDb();
for (const f of ["0001_init.sql", "0002_flop_fix.sql", "0003_security_fc31_38.sql",
  "0004_deep_qa_dec24.sql", "0005_tenants_vault_usage.sql", "0006_gemini_ai.sql", "0007_az_launch_fixes.sql", "0008_qa_v060_fixes.sql", "0009_qa_v061_fixes.sql", "0010_account_self_service.sql", "0011_llm_any_model.sql"])
  await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", f), "utf8"));
check("migrations 0001-0006 apply", true);

const req = (path: string, body?: unknown, cookie = ""): Request =>
  new Request(`http://localhost${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const cookieOf = (res: Response): string =>
  (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
const json = async (res: Response): Promise<Record<string, unknown>> =>
  (await res.json().catch(() => ({}))) as Record<string, unknown>;

async function signup(email: string): Promise<string> {
  /* Signup creates no session (v0.6.1 QA); log in for the cookie. */
  await authApi.POST(req("/api/auth/signup",
    { email, password: "correct horse battery" }));
  const res = await authApi.POST(req("/api/auth/login",
    { email, password: "correct horse battery" }));
  return cookieOf(res);
}
const cookieA = await signup("alice@example.com");
const cookieB = await signup("bob@example.com");
check("signup A and B with sessions", cookieA.includes("fc_session=") && cookieB.includes("fc_session="));

const ws = async (action: string, cookie: string, body: Record<string, unknown> = {}) => {
  const res = await workspaceApi.POST(req(`/api/workspace/${action}`, body, cookie));
  return { status: res.status, data: await json(res) };
};

const meA = await ws("me", cookieA);
const tenantA = (meA.data.workspace as { id: string }).id;
check("personal workspace created on signup with owner role",
  tenantA.startsWith("ten_") && (meA.data.workspace as { role: string }).role === "owner");
check("fair-use limits equal for everyone (100 flows, free)",
  PLAN_LIMITS.free.workflows === 100 && PLAN_LIMITS.pro.workflows === 100 &&
  PLAN_LIMITS.lifetime.workflows === 100 && PLAN_LIMITS.agency.workflows === 100);

/* Multi-flow: create from describe/blank/template/import (Free cap 3). */
const f1 = await ws("workflow-create", cookieA, {
  name: "Lead follow-up", source: "describe", folder: "Sales", tags: ["leads"],
  definition: JSON.stringify({ kind: "describe", description: "Reply to new leads" }),
});
const f2 = await ws("workflow-create", cookieA, {
  name: "Invoice reminder", source: "template", folder: "Finance", tags: ["billing", "urgent"],
  definition: JSON.stringify({ kind: "template", template: "invoice-reminder" }),
});
const f3 = await ws("workflow-create", cookieA, {
  name: "Imported flow", source: "import",
  definition: JSON.stringify({ name: "Imported flow", steps: [] }),
});
check("many flows created from describe/template/import",
  Boolean(f1.data.workflowId && f2.data.workflowId && f3.data.workflowId));
const f4 = await ws("workflow-create", cookieA, { name: "Fourth", source: "blank",
  definition: JSON.stringify({ name: "Fourth", steps: [] }) });
check("4th flow allowed (no free-plan cap of 3)", f4.status === 200 && Boolean(f4.data.workflowId), JSON.stringify(f4.data));

const listAll = await ws("workflows", cookieA, {});
check("My Flows lists all flows with folders/tags",
  ((listAll.data.workflows as unknown[]) ?? []).length === 4 &&
  ((listAll.data.folders as string[]) ?? []).includes("Sales"));
const search = await ws("workflows", cookieA, { query: "invoice" });
check("My Flows search filters", ((search.data.workflows as { name: string }[]) ?? [])
  .every((f) => f.name.toLowerCase().includes("invoice")));
const byTag = await ws("workflows", cookieA, { tag: "urgent" });
check("My Flows tag filter", ((byTag.data.workflows as unknown[]) ?? []).length === 1);
const byFolder = await ws("workflows", cookieA, { folder: "Sales" });
check("My Flows folder filter", ((byFolder.data.workflows as unknown[]) ?? []).length === 1);

const flow1 = String(f1.data.workflowId);
const renamed = await ws("workflow-update", cookieA,
  { workflowId: flow1, name: "Lead follow-up v2", folder: "Growth", tags: ["leads", "hot"] });
check("rename/move/retag flow", renamed.status === 200);
const paused = await ws("workflow-update", cookieA, { workflowId: flow1, paused: true });
const runPaused = await ws("run-record", cookieA,
  { workflowId: flow1, idempotencyKey: "run-paused-1" });
check("paused flow cannot run (test still allowed)",
  paused.status === 200 && runPaused.status === 400);
const testRun = await ws("run-record", cookieA,
  { workflowId: flow1, idempotencyKey: "test-1", test: true });
check("test run recorded for flow", testRun.status === 200 && testRun.data.duplicate === false);
const dupRun = await ws("run-record", cookieA,
  { workflowId: flow1, idempotencyKey: "test-1", test: true });
check("same idempotency key is duplicate run", dupRun.data.duplicate === true);
const history = await ws("runs", cookieA, { workflowId: flow1 });
check("per-flow run history", ((history.data.runs as unknown[]) ?? []).length === 1);
await ws("workflow-update", cookieA, { workflowId: flow1, paused: false, archived: true });
const archivedList = await ws("workflows", cookieA, { archived: true });
check("archive flow", ((archivedList.data.workflows as unknown[]) ?? []).length === 1);
await ws("workflow-update", cookieA, { workflowId: flow1, archived: false });
check("restore flow", ((await ws("workflows", cookieA, { archived: true })).data.workflows as unknown[]).length === 0);

/* Cross-tenant tamper: B must get 404 for everything of A's. */
check("B cannot get A flow", (await ws("workflow-get", cookieB, { workflowId: flow1 })).status === 404);
check("B cannot update A flow", (await ws("workflow-update", cookieB, { workflowId: flow1, name: "Hacked" })).status === 404);
check("B cannot delete A flow", (await ws("workflow-delete", cookieB, { workflowId: flow1 })).status === 404);
check("B cannot duplicate A flow", (await ws("workflow-duplicate", cookieB, { workflowId: flow1 })).status === 404);
check("B cannot run A flow", (await ws("run-record", cookieB, { workflowId: flow1, idempotencyKey: "x" })).status === 404);
check("B cannot use A tenant id", (await ws("workflows", cookieB, { tenantId: tenantA })).status === 404);
const listB = await ws("workflows", cookieB, {});
check("B flow list is empty of A flows", ((listB.data.workflows as unknown[]) ?? []).length === 0);

/* Duplicate counts toward limit; delete frees a slot. */
const dupBlocked = await ws("workflow-duplicate", cookieA, { workflowId: flow1 });
check("duplicate allowed under fair-use limit", dupBlocked.status === 200);
await ws("workflow-delete", cookieA, { workflowId: String(f3.data.workflowId) });
const dup = await ws("workflow-duplicate", cookieA, { workflowId: flow1 });
check("duplicate after delete works", dup.status === 200 && Boolean(dup.data.workflowId));

/* Credentials: encrypted at rest, metadata only, tenant isolated. */
const saved = await ws("credential-save", cookieA, {
  provider: "slack", fields: { botToken: "xoxb-secret-value-123", channel: "#sales" },
});
check("credential saved", saved.status === 200, JSON.stringify(saved.data));
const row = await db.one(
  "SELECT ciphertext FROM integration_credentials WHERE tenant_id = ? AND provider = 'slack'", [tenantA]);
check("credential ciphertext at rest, no plaintext",
  String(row?.ciphertext).startsWith("fcv1.") && !String(row?.ciphertext).includes("xoxb-secret"));
const credsA = await ws("credentials", cookieA, {});
check("credential list shows metadata only, never secret",
  !JSON.stringify(credsA.data).includes("xoxb-secret"));
check("B cannot delete A credential",
  (await ws("credential-delete", cookieB, { provider: "slack" })).status === 404);
const integrations = await ws("integrations", cookieA, {});
check("integrations list shows providers + mock mode honestly",
  ((integrations.data.providers as unknown[]) ?? []).length === 7 &&
  integrations.data.connectorMode === "mock");

/* Members and roles. */
const addViewer = await ws("member-add", cookieA, { email: "bob@example.com", role: "viewer" });
check("owner adds member (plan limit: Free 1 member, so this may refuse)",
  addViewer.status === 200 || addViewer.status === 402, JSON.stringify(addViewer.data));
if (addViewer.status === 402) {
  /* Free workspace is single-member; upgrade A in DB to test roles. */
  const userA = await db.one("SELECT id FROM users WHERE email = 'alice@example.com'");
  await db.query("UPDATE entitlements SET plan = 'agency', status = 'active' WHERE user_id = ?", [String(userA?.id)]);
  const retry = await ws("member-add", cookieA, { email: "bob@example.com", role: "viewer" });
  check("agency workspace can add members", retry.status === 200, JSON.stringify(retry.data));
}
const viewerCreate = await ws("workflow-create", cookieB,
  { tenantId: tenantA, name: "Viewer flow", definition: "{}" });
check("viewer cannot create flows in A workspace", viewerCreate.status === 403);
const viewerCred = await ws("credential-save", cookieB,
  { tenantId: tenantA, provider: "telegram", fields: { botToken: "1:abc", chatId: "1" } });
check("viewer cannot save credentials", viewerCred.status === 403);
const members = await ws("members", cookieA, {});
const bobMember = ((members.data.members as { userId: string; email: string }[]) ?? [])
  .find((m) => m.email === "bob@example.com");
check("members list shows roles", Boolean(bobMember));
await ws("member-role", cookieA, { userId: bobMember!.userId, role: "member" });
const memberCred = await ws("credential-save", cookieB,
  { tenantId: tenantA, provider: "telegram", fields: { botToken: "1:abc", chatId: "1" } });
check("member cannot manage credentials", memberCred.status === 403);
await ws("member-role", cookieA, { userId: bobMember!.userId, role: "admin" });
const adminCred = await ws("credential-save", cookieB,
  { tenantId: tenantA, provider: "telegram", fields: { botToken: "123456:abc", chatId: "42" } });
check("admin can manage credentials", adminCred.status === 200, JSON.stringify(adminCred.data));
const billingAsAdmin = await ws("billing", cookieB, { tenantId: tenantA });
check("admin cannot view billing (owner only)", billingAsAdmin.status === 403);
const removeOwner = await ws("member-remove", cookieA,
  { userId: String((await db.one("SELECT id FROM users WHERE email = 'alice@example.com'"))?.id) });
check("last owner cannot be removed", removeOwner.status === 400);

/* Paddle wiring: IDs are defaults, checkout hard-disabled. */
check("Paddle live product/price IDs wired as defaults",
  config.paddleProductPro === "pro_01majm822z1fhvdfwtjz4a8zy6" &&
  config.paddlePricePro === "pri_01majm8k6h94tzteqjnj9yb1de" &&
  config.paddlePriceProAnnual === "pri_01majm8yxs2n3g1baxx2th2rw1" &&
  config.paddlePriceLifetimeFounding === "pri_01majmadx4b67naa50y2kvjycc" &&
  config.paddlePriceLifetime === "pri_01majmbk8dkjd6gbc7jnzgabf8" &&
  config.paddlePriceAgency === "pri_01majmcpa9kdetx34c93ybyjzr" &&
  config.paddlePriceAgencyAnnual === "pri_01majmd4szg3cad5e7krfpsraq" &&
  config.paddlePortalUrl.includes("customer-portal.paddle.com"));
check("checkout disabled until verification/domain/link/webhook/API key",
  checkoutConfigured().ready === false);
const userB = await db.one("SELECT id FROM users WHERE email = 'bob@example.com'");
const checkoutAttempt = await startCheckout(db, String(userB?.id), "bob@example.com", "pro");
check("startCheckout refuses while disabled, no charge",
  checkoutAttempt.ok === false);
await db.query("UPDATE founding_counter SET claimed = 500, reserved = 0 WHERE id = 1");
check("founding cap switches Lifetime to $299 price id",
  (await lifetimePriceId(db)) === config.paddlePriceLifetime);
await db.query("UPDATE founding_counter SET claimed = 0 WHERE id = 1");

/* Subscription lifecycle via signed Paddle webhooks. */
const paddleEvent = async (event: Record<string, unknown>) => {
  const raw = JSON.stringify(event);
  const ts = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", process.env.PADDLE_WEBHOOK_SECRET!)
    .update(`${ts}:${raw}`).digest("hex");
  return handleWebhook(db, "paddle", raw,
    new Headers({ "paddle-signature": `ts=${ts};h1=${signature}` }));
};
const orderId = "order-saas-audit-1";
await db.query(
  "INSERT INTO orders (id, user_id, tenant_id, plan, amount_cents, currency, status, provider, created_at, updated_at) VALUES (?, ?, ?, 'pro_annual', 12000, 'USD', 'pending', 'paddle', ?, ?)",
  [orderId, String(userB?.id), `ten_${String(userB?.id)}`, Date.now(), Date.now()]);
const periodEnd = new Date(Date.now() + 365 * 24 * 3600_000).toISOString();
const completed = await paddleEvent({
  event_id: "evt_completed_1", event_type: "transaction.completed",
  data: {
    customer_id: "ctm_1", subscription_id: "sub_1",
    custom_data: { user_id: String(userB?.id), plan: "pro_annual", order_id: orderId },
    currency_code: "USD",
    items: [{ price: { id: "pri_01majm8yxs2n3g1baxx2th2rw1", unit_price: { amount: "12000", currency_code: "USD" } },
      quantity: 1, totals: { subtotal: "12000", total: "12000" } }],
    details: { totals: { subtotal: "12000", total: "12000", currency_code: "USD" } },
    current_billing_period: { ends_at: periodEnd },
  },
});
let entB = await getEntitlement(db, String(userB?.id));
check("annual Pro checkout webhook grants Pro", completed.status === 200 && entB.plan === "pro" && entB.status === "active");
const dupeEvent = await paddleEvent({
  event_id: "evt_completed_1", event_type: "transaction.completed",
  data: { custom_data: { user_id: String(userB?.id), plan: "pro_annual", order_id: orderId } },
});
check("webhook duplicate event id is idempotent", dupeEvent.body.duplicate === true);
const failedPay = await paddleEvent({
  event_id: "evt_failed_1", event_type: "transaction.payment_failed",
  data: { customer_id: "ctm_1", subscription_id: "sub_1", custom_data: { user_id: String(userB?.id) },
    current_billing_period: { ends_at: periodEnd } },
});
entB = await getEntitlement(db, String(userB?.id));
check("failed payment marks past_due, access until period end",
  failedPay.status === 200 && entB.status === "past_due" &&
  hasAccess({ id: String(userB?.id), email: "bob@example.com" }, entB));
const renewed = await paddleEvent({
  event_id: "evt_renewed_1", event_type: "subscription.updated",
  data: { status: "active", customer_id: "ctm_1", subscription_id: "sub_1",
    custom_data: { user_id: String(userB?.id), plan: "pro_annual" },
    current_billing_period: { ends_at: periodEnd } },
});
entB = await getEntitlement(db, String(userB?.id));
check("renewal restores active subscription", renewed.status === 200 && entB.status === "active");
const canceled = await paddleEvent({
  event_id: "evt_canceled_1", event_type: "subscription.canceled",
  data: { customer_id: "ctm_1", subscription_id: "sub_1", custom_data: { user_id: String(userB?.id) },
    current_billing_period: { ends_at: periodEnd } },
});
entB = await getEntitlement(db, String(userB?.id));
check("cancel keeps access to period end", canceled.status === 200 && entB.status === "canceled" &&
  hasAccess({ id: String(userB?.id), email: "bob@example.com" }, entB));
const badSig = await handleWebhook(db, "paddle", "{}", new Headers({ "paddle-signature": "ts=1;h1=bad" }));
check("bad webhook signature rejected", badSig.status === 401);

/* Transactional outbox tenant isolation. */
check("outbox claim wins once", (await claimOutbox(db, tenantA, "key-1", "run-1", flow1, {})) === "claimed");
check("outbox second claim in-progress", (await claimOutbox(db, tenantA, "key-1", "run-1", flow1, {})) === "in-progress");
check("same outbox key in another tenant is independent",
  (await claimOutbox(db, "ten_other", "key-1", "run-1", flow1, {})) === "claimed");
await completeOutbox(db, tenantA, "key-1", "sent");
check("completed outbox claim is duplicate", (await claimOutbox(db, tenantA, "key-1", "run-1", flow1, {})) === "duplicate");
await putEngineRun(db, tenantA, "run-1", flow1, "done", { ok: true });
check("engine run tenant-scoped read",
  (await getEngineRun(db, tenantA, "run-1"))?.status === "done" &&
  (await getEngineRun(db, "ten_other", "run-1")) === null);

/* Auth: change password + revoke sessions. */
const cookieC = await signup("carol@example.com");
const changed = await authApi.POST(req("/api/auth/change-password",
  { currentPassword: "correct horse battery", newPassword: "new correct horse battery" }, cookieC));
check("change password works", changed.status === 200);
const revoked = await authApi.POST(req("/api/auth/revoke-sessions", {}, cookieC));
check("revoke all sessions works", revoked.status === 200);
const meAfterRevoke = await json(await authApi.GET(req("/api/auth/me", undefined, cookieC)));
check("session dead after revoke", meAfterRevoke.user === null);

/* Version sync + Docker pin. */
const root = join(import.meta.dir, "..", "..");
const enginePkg = JSON.parse(readFileSync(join(root, "engine", "package.json"), "utf8")) as { version: string };
/* In the shipped zip the deploy manifest is the root package.json. */
const deployManifest = existsSync(join(root, "production", "package.deploy.json"))
  ? join(root, "production", "package.deploy.json") : join(root, "package.json");
const deployPkg = JSON.parse(readFileSync(deployManifest, "utf8")) as { version: string };
const compose = readFileSync(join(root, "engine", "docker-compose.yml"), "utf8");
const dockerfile = readFileSync(join(root, "engine", "Dockerfile"), "utf8");
const adapter = readFileSync(join(root, "server", "src", "engineAdapter.ts"), "utf8");
check("versions synced across package/compose/adapter",
  enginePkg.version === deployPkg.version &&
  compose.includes(`flowcheck/engine:${enginePkg.version}`) &&
  adapter.includes(`ENGINE_VERSION = "${enginePkg.version}"`));
check("Docker base image pinned, not floating", /FROM oven\/bun:\d+\.\d+\.\d+/.test(dockerfile));

/* Strict env in a subprocess: invalid values fail startup. */
const proc = Bun.spawnSync(["bun", "-e", "await import('./production/lib/config.ts')"], {
  cwd: root,
  env: { ...process.env, DATABASE_PROVIDER: "banana" },
});
check("invalid DATABASE_PROVIDER fails startup",
  proc.exitCode !== 0 && proc.stderr.toString().includes("DATABASE_PROVIDER"));

console.log(`\nsaas-audit: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
