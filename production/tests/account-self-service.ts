/* v0.6.3 account self-service regression suite: profile,
   plan/billing honest-disabled state, change password (revokes
   other sessions + reset tokens), change email verifying BOTH
   inboxes, sessions list (device/IP/time) revoke one/others/all,
   password-reauth JSON export with no secrets, support ticket,
   delete account (typed confirm, subscription cancel gate,
   credentials/sessions revoked, retention stated). Local SQLite
   + dummy secrets + fake fetch only. Checkout/indexing/live
   connectors stay off; no real provider or mailbox is touched. */

import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

process.env.DATABASE_PROVIDER = "sqlite-local";
process.env.SQLITE_PATH = join(import.meta.dir, "account-self-service-test.db");
process.env.SESSION_SECRET = "account-self-service-test-secret-0123456789";
process.env.PADDLE_API_KEY = "pdl_test_account_self_service";
process.env.EMAIL_PROVIDER = "webhook";
process.env.EMAIL_WEBHOOK_URL = "https://email.example/send";
process.env.SITE_URL = "https://example.com";
process.env.FC_ENCRYPTION_KEY = Buffer.from(
  Array.from({ length: 32 }, (_, i) => (3 + i * 19) % 256)).toString("base64");
for (const k of ["PAYMENTS_ENABLED", "PADDLE_CHECKOUT_READY", "SEO_INDEXING",
  "SUPPORT_EMAIL", "FC_CONNECTOR_MODE", "FC_KILL_CHECKOUT", "FC_KILL_CONNECTORS",
  "FC_KILL_INDEXING", "FC_KILL_SIGNUPS"]) delete process.env[k];
rmSync(process.env.SQLITE_PATH, { force: true });

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const sentEmails: { to: string; subject: string; text: string }[] = [];
const cancelCalls: string[] = [];
let paddleCancelStatus = 200;
globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  const url = String(input);
  if (url.startsWith("https://email.example/")) {
    sentEmails.push(JSON.parse(String(init?.body ?? "{}")) as
      { to: string; subject: string; text: string });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }
  if (/paddle\.com/.test(url)) {
    cancelCalls.push(`${init?.method ?? "GET"} ${url}`);
    return new Response(JSON.stringify({ data: { status: "canceled" } }),
      { status: paddleCancelStatus, headers: { "content-type": "application/json" } });
  }
  throw new Error(`unexpected fetch in test: ${url}`);
}) as typeof fetch;

const { getDb } = await import("../lib/db.js");
const authApi = await import("../../api/auth/[action].js");
const { config, checkoutConfigured } = await import("../lib/config.js");
const accounts = await import("../lib/accounts.js");

const db = getDb();
const MIGRATIONS = ["0001_init.sql", "0002_flop_fix.sql", "0003_security_fc31_38.sql",
  "0004_deep_qa_dec24.sql", "0005_tenants_vault_usage.sql", "0006_gemini_ai.sql",
  "0007_az_launch_fixes.sql", "0008_qa_v060_fixes.sql", "0009_qa_v061_fixes.sql",
  "0010_account_self_service.sql", "0011_llm_any_model.sql"];
for (const f of MIGRATIONS)
  await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", f), "utf8"));
check("0 fresh sqlite migrations 0001-0010 apply", true);
{
  const pg = readFileSync(join(import.meta.dir, "..", "db", "postgres",
    "0010_account_self_service.sql"), "utf8");
  check("0 postgres 0010 has display_name + session ip_address",
    /display_name/.test(pg) && /ip_address/.test(pg) && /IF NOT EXISTS/.test(pg));
}
check("0 private preview defaults: checkout off, indexing off, connectors mock",
  checkoutConfigured().ready === false && config.indexing === false &&
  config.connectorMode === "mock");

let ipSeq = 60;
const req = (path: string, body?: unknown, cookie = "",
  opts: { ip?: string; ua?: string } = {}) =>
  new Request(`http://localhost${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "content-type": "application/json",
      "x-real-ip": opts.ip ?? `198.51.100.${ipSeq}`,
      "user-agent": opts.ua ?? "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/605.1",
      ...(cookie ? { cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const cookieOf = (res: Response): string =>
  (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
const json = async (res: Response): Promise<Record<string, unknown>> =>
  (await res.json().catch(() => ({}))) as Record<string, unknown>;
const auth = async (action: string, cookie: string,
  body: Record<string, unknown> = {}, opts: { ip?: string; ua?: string } = {}) => {
  const res = await authApi.POST(req(`/api/auth/${action}`, body, cookie, opts));
  return { status: res.status, data: await json(res), cookie: cookieOf(res) };
};
async function signupLogin(email: string, password = "correct horse battery",
  opts: { ip?: string; ua?: string } = {}): Promise<string> {
  ipSeq += 1;
  await authApi.POST(req("/api/auth/signup", { email, password }, "", opts));
  const login = await authApi.POST(req("/api/auth/login", { email, password }, "", opts));
  return cookieOf(login);
}
async function login(email: string, password: string,
  opts: { ip?: string; ua?: string } = {}): Promise<{ status: number; cookie: string }> {
  ipSeq += 1;
  const res = await authApi.POST(req("/api/auth/login", { email, password }, "", opts));
  return { status: res.status, cookie: cookieOf(res) };
}
const userIdOf = async (email: string): Promise<string> =>
  String((await db.one("SELECT id FROM users WHERE email = ?", [email]))?.id ?? "");
const tokenFromEmail = (to: string, param: string): string => {
  const mail = [...sentEmails].reverse().find((m) => m.to === to && m.text.includes(`${param}=`));
  return mail?.text.match(new RegExp(`${param}=([a-f0-9]+)`))?.[1] ?? "";
};

/* Profile + account summary + billing honest-disabled state. */
const cookieA = await signupLogin("acct-alice@example.com", "correct horse battery",
  { ip: "203.0.113.10", ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/605.1" });
const aliceId = await userIdOf("acct-alice@example.com");
{
  const summary = await auth("account", cookieA);
  const acct = summary.data.account as Record<string, unknown>;
  const profile = acct?.profile as Record<string, unknown>;
  check("1 account summary: profile, free plan, portal/checkout honestly off",
    summary.status === 200 && profile?.email === "acct-alice@example.com" &&
    acct?.plan === "free" && acct?.customerPortalUrl === null &&
    acct?.checkoutEnabled === false && acct?.checkoutMode === "disabled" &&
    typeof acct?.retentionNote === "string" &&
    String(acct.retentionNote).includes("Backups are purged within 30 days"),
    JSON.stringify(summary.data).slice(0, 300));
  const saved = await auth("update-profile", cookieA, { displayName: "  Alice   Bakery  " });
  const me = await json(await authApi.GET(req("/api/auth/me", undefined, cookieA)));
  const meUser = me.user as Record<string, unknown>;
  check("1 profile display name saved, trimmed, visible in me",
    saved.status === 200 && saved.data.displayName === "Alice Bakery" &&
    meUser?.displayName === "Alice Bakery");
  const tooLong = await auth("update-profile", cookieA, { displayName: "x".repeat(81) });
  check("1 display name over 80 chars refused", tooLong.status === 400);
  const anon = await auth("account", "");
  check("1 account summary requires login", anon.status === 401);
}

/* Sessions: device/IP/time list, revoke one, revoke others. */
{
  const cookieA2 = (await login("acct-alice@example.com", "correct horse battery",
    { ip: "203.0.113.99", ua: "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0" })).cookie;
  const list = await auth("sessions", cookieA);
  const sessions = list.data.sessions as Record<string, unknown>[];
  check("2 sessions list shows device UA, IP, signed-in and last-active times",
    list.status === 200 && sessions.length === 2 &&
    sessions.some((s) => s.current === true && s.ipAddress === "203.0.113.10") &&
    sessions.some((s) => s.current === false && s.ipAddress === "203.0.113.99" &&
      String(s.userAgent).includes("Windows")) &&
    sessions.every((s) => typeof s.createdAt === "number" &&
      typeof s.lastSeenAt === "number" && typeof s.expiresAt === "number"),
    JSON.stringify(sessions));
  const other = sessions.find((s) => s.current === false)!;
  const revoked = await auth("session-revoke", cookieA, { sessionId: other.id });
  const dead = await auth("account", cookieA2);
  check("2 revoke one session signs that device out only",
    revoked.status === 200 && dead.status === 401 &&
    (await auth("account", cookieA)).status === 200);
  await login("acct-alice@example.com", "correct horse battery",
    { ip: "203.0.113.100", ua: "Mozilla/5.0 (Macintosh) Safari/605.1" });
  const others = await auth("revoke-other-sessions", cookieA);
  const after = await auth("sessions", cookieA);
  check("2 revoke other sessions keeps this device",
    others.status === 200 && others.data.revoked === 1 &&
    (after.data.sessions as unknown[]).length === 1);
}

/* Change password: wrong current, same password, success revokes
   other sessions and reset tokens. */
{
  const cookieOther = (await login("acct-alice@example.com", "correct horse battery",
    { ip: "203.0.113.101" })).cookie;
  const resetToken = "acct-reset-token-0123456789abcdef";
  await db.query(
    "INSERT INTO password_reset_tokens (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    [accounts.sha(resetToken), aliceId, Date.now() + 3600_000, Date.now()]);
  const wrong = await auth("change-password", cookieA,
    { currentPassword: "wrong password here", newPassword: "brand new password 1" });
  const same = await auth("change-password", cookieA,
    { currentPassword: "correct horse battery", newPassword: "correct horse battery" });
  const changed = await auth("change-password", cookieA,
    { currentPassword: "correct horse battery", newPassword: "brand new password 1" });
  check("3 change password: wrong current and same password refused",
    wrong.status === 401 && same.status === 400);
  check("3 change password succeeds, other session + reset link revoked",
    changed.status === 200 &&
    (await auth("account", cookieOther)).status === 401 &&
    (await auth("reset", "", { token: resetToken, password: "attacker password 1" })).status === 400 &&
    (await auth("account", cookieA)).status === 200);
  check("3 old password no longer logs in, new one does",
    (await login("acct-alice@example.com", "correct horse battery")).status === 401 &&
    (await login("acct-alice@example.com", "brand new password 1")).status === 200);
}

/* Email verification + both-inboxes email change. */
{
  const verifyReq = await auth("verify-request", cookieA);
  const verifyToken = tokenFromEmail("acct-alice@example.com", "verify");
  const verified = await auth("verify", "", { token: verifyToken });
  const summary = await auth("account", cookieA);
  const profile = (summary.data.account as Record<string, unknown>)
    ?.profile as Record<string, unknown>;
  check("4 email verification link works signed out and stamps profile",
    verifyReq.status === 200 && Boolean(verifyToken) &&
    verified.status === 200 && typeof profile?.emailVerifiedAt === "number");

  const wrongPw = await auth("change-email-request", cookieA,
    { newEmail: "alice-new@example.com", password: "wrong password here" });
  const sameEmail = await auth("change-email-request", cookieA,
    { newEmail: "acct-alice@example.com", password: "brand new password 1" });
  const cookieOther = (await login("acct-alice@example.com", "brand new password 1",
    { ip: "203.0.113.102" })).cookie;
  sentEmails.length = 0;
  const requested = await auth("change-email-request", cookieA,
    { newEmail: "alice-new@example.com", password: "brand new password 1" });
  const currentToken = tokenFromEmail("acct-alice@example.com", "changeEmailCurrent");
  const newToken = tokenFromEmail("alice-new@example.com", "changeEmail");
  const pending = requested.data.pendingEmailChange as Record<string, unknown>;
  check("4 email change sends BOTH links and reports pending state",
    wrongPw.status === 401 && sameEmail.status === 400 &&
    requested.status === 200 && Boolean(currentToken) && Boolean(newToken) &&
    pending?.newEmail === "alice-new@example.com" &&
    pending?.currentApproved === false && pending?.newConfirmed === false,
    JSON.stringify(requested.data).slice(0, 300));

  const half = await auth("change-email", cookieA, { token: newToken });
  check("4 new-inbox confirm alone does not switch the email",
    half.status === 200 && half.data.emailChanged === false &&
    Boolean(await db.one("SELECT id FROM users WHERE email = 'acct-alice@example.com'")));
  const reuse = await auth("change-email", cookieA, { token: newToken });
  check("4 email-change link is one-time", reuse.status === 400);
  const done = await auth("change-email-approve", cookieA, { token: currentToken });
  check("4 current-inbox approval completes the switch, other sessions revoked",
    done.status === 200 && done.data.emailChanged === true &&
    Boolean(await db.one("SELECT id FROM users WHERE email = 'alice-new@example.com'")) &&
    (await auth("account", cookieOther)).status === 401 &&
    (await auth("account", cookieA)).status === 200);
  check("4 login follows the new email",
    (await login("acct-alice@example.com", "brand new password 1")).status === 401 &&
    (await login("alice-new@example.com", "brand new password 1")).status === 200);

  /* Cancel path + wrong-account token does not burn the owner's. */
  sentEmails.length = 0;
  await auth("change-email-request", cookieA,
    { newEmail: "alice-third@example.com", password: "brand new password 1" });
  const thirdToken = tokenFromEmail("alice-third@example.com", "changeEmail");
  const cookieBob = await signupLogin("acct-bob@example.com");
  const stolen = await auth("change-email", cookieBob, { token: thirdToken });
  const stillWorks = await auth("change-email", cookieA, { token: thirdToken });
  check("4 another account cannot burn the owner's email-change link",
    stolen.status === 400 && stillWorks.status === 200 &&
    stillWorks.data.emailChanged === false);
  const cancelled = await auth("change-email-cancel", cookieA);
  const afterCancel = await auth("account", cookieA);
  check("4 pending email change can be cancelled",
    cancelled.status === 200 &&
    (afterCancel.data.account as Record<string, unknown>)?.pendingEmailChange === null &&
    Boolean(await db.one("SELECT id FROM users WHERE email = 'alice-new@example.com'")));
}

/* Export: password re-auth, full JSON, no secrets. */
{
  const tenantId = `ten_${aliceId}`;
  await db.query(
    `INSERT INTO customer_workflows (id, tenant_id, created_by, name, definition, folder, tags, source, archived, paused, created_at, updated_at)
     VALUES ('wf_acct_1', ?, ?, 'Bakery lead follow-up', ?, '', '[]', 'blank', 0, 0, ?, ?)`,
    [tenantId, aliceId, JSON.stringify({ steps: ["save lead"] }), Date.now(), Date.now()]);
  await db.query(
    `INSERT INTO integration_credentials (tenant_id, provider, label, ciphertext, key_id, created_by, created_at, updated_at)
     VALUES (?, 'gmail', 'Bakery Gmail', 'CIPHERTEXT-SECRET-VALUE', 'key1', ?, ?, ?)`,
    [tenantId, aliceId, Date.now(), Date.now()]);
  const noPw = await auth("export", cookieA, {});
  const wrongPw = await auth("export", cookieA, { password: "wrong password here" });
  const exported = await auth("export", cookieA, { password: "brand new password 1" });
  const data = exported.data.export as Record<string, unknown>;
  const text = JSON.stringify(exported.data);
  check("5 export requires current password",
    noPw.status === 401 && wrongPw.status === 401);
  check("5 export JSON: profile, workflows, credentials metadata, retention",
    exported.status === 200 && data?.format === "flowcheck-account-export" &&
    text.includes("Bakery lead follow-up") && text.includes("Bakery Gmail") &&
    text.includes("alice-new@example.com") &&
    Array.isArray(data?.excluded) && typeof data?.retentionNote === "string");
  check("5 export contains no secrets",
    !text.includes("CIPHERTEXT-SECRET-VALUE") && !text.includes("ciphertext") &&
    !text.includes("password_hash") && !text.includes("token_hash") &&
    !text.includes("secret_hash"));
}

/* Support ticket from account settings. */
{
  const bad = await auth("support", cookieA, { category: "nope", message: "help me please now" });
  const short = await auth("support", cookieA, { category: "account", message: "help" });
  const sent = await auth("support", cookieA,
    { category: "account", message: "I cannot change my email, both links expired." });
  const row = await db.one(
    "SELECT note, category FROM submissions WHERE kind = 'support' AND url = 'alice-new@example.com'");
  check("6 support ticket validated, stored, mailbox state honest",
    bad.status === 400 && short.status === 400 && sent.status === 200 &&
    String(sent.data.message).includes("not live yet") &&
    String(row?.note).includes("both links expired") && row?.category === "account");
}

/* Billing summary with subscription/order; portal stays honest. */
const cookieCarol = await signupLogin("acct-carol@example.com");
const carolId = await userIdOf("acct-carol@example.com");
{
  await accounts.grantEntitlement(db, carolId, "pro", "paddle", "cus_carol",
    "sub_carol", Date.now() + 30 * 24 * 3600_000, { reservedNumber: null },
    { checkoutPlan: "pro", transactionId: "txn_carol" });
  await db.query(
    `INSERT INTO orders (id, user_id, plan, amount_cents, currency, status, provider, created_at, updated_at)
     VALUES ('ord_carol', ?, 'pro', 1500, 'USD', 'paid', 'paddle', ?, ?)`,
    [carolId, Date.now(), Date.now()]);
  const summary = await auth("account", cookieCarol);
  const acct = summary.data.account as Record<string, unknown>;
  check("7 account summary: free plan, legacy rows kept, portal unavailable",
    acct?.plan === "free" &&
    (acct?.subscriptions as unknown[]).length === 1 &&
    (acct?.orders as unknown[]).length === 1 &&
    acct?.customerPortalUrl === null && acct?.checkoutEnabled === false);
}

/* Delete: typed confirm, password, shared-owner block,
   subscription cancel gate, full removal + retention. */
{
  const badConfirm = await auth("delete-account", cookieCarol,
    { password: "correct horse battery", confirm: "delete" });
  const badPw = await auth("delete-account", cookieCarol,
    { password: "wrong password here", confirm: "DELETE" });
  check("8 delete requires typed DELETE and current password",
    badConfirm.status === 400 && badPw.status === 401 &&
    Boolean(await db.one("SELECT id FROM users WHERE id = ?", [carolId])));

  paddleCancelStatus = 500;
  const blocked = await auth("delete-account", cookieCarol,
    { password: "correct horse battery", confirm: "DELETE" });
  check("8 delete blocked when subscription cancel is unconfirmed",
    blocked.status === 409 &&
    Boolean(await db.one("SELECT id FROM users WHERE id = ?", [carolId])),
    JSON.stringify(blocked.data));
  paddleCancelStatus = 200;
  await db.query(
    `INSERT INTO integration_credentials (tenant_id, provider, label, ciphertext, key_id, created_by, created_at, updated_at)
     VALUES (?, 'slack', 'Carol Slack', 'CIPHERTEXT-CAROL', 'key1', ?, ?, ?)`,
    [`ten_${carolId}`, carolId, Date.now(), Date.now()]);
  await auth("support", cookieCarol,
    { category: "billing", message: "Please cancel my subscription before deletion." });
  const deleted = await auth("delete-account", cookieCarol,
    { password: "correct horse battery", confirm: "DELETE" });
  const summary = deleted.data.deleted as Record<string, unknown>;
  check("8 delete cancels subscription, revokes credentials/sessions, removes account",
    deleted.status === 200 && summary?.subscriptionsCanceled === true &&
    summary?.credentialsRemoved === 1 &&
    cancelCalls.some((c) => c.includes("sub_carol")) &&
    !(await db.one("SELECT id FROM users WHERE id = ?", [carolId])) &&
    !(await db.one("SELECT token_hash FROM sessions WHERE user_id = ?", [carolId])) &&
    !(await db.one("SELECT provider FROM integration_credentials WHERE tenant_id = ?",
      [`ten_${carolId}`])) &&
    (await auth("account", cookieCarol)).status === 401);
  check("8 delete response states retention; audit kept, support rows removed",
    String(deleted.data.retentionNote).includes("audit events") &&
    Boolean(await db.one(
      "SELECT id FROM audit_events WHERE user_id = ? AND event = 'account.deleted'",
      [carolId])) &&
    !(await db.one(
      "SELECT id FROM submissions WHERE kind = 'support' AND url = 'acct-carol@example.com'")));

  /* Shared-workspace owner with members is blocked. */
  const cookieDave = await signupLogin("acct-dave@example.com");
  const daveId = await userIdOf("acct-dave@example.com");
  await db.query(
    "INSERT INTO tenants (id, name, owner_user_id, personal, created_at) VALUES ('ten_shared_dave', 'Dave Team', ?, 0, ?)",
    [daveId, Date.now()]);
  await db.query(
    "INSERT INTO tenant_members (tenant_id, user_id, email, role, created_at) VALUES ('ten_shared_dave', ?, 'acct-dave@example.com', 'owner', ?)",
    [daveId, Date.now()]);
  await db.query(
    "INSERT INTO tenant_members (tenant_id, user_id, email, role, created_at) VALUES ('ten_shared_dave', ?, 'alice-new@example.com', 'member', ?)",
    [aliceId, Date.now()]);
  const sharedBlocked = await auth("delete-account", cookieDave,
    { password: "correct horse battery", confirm: "DELETE" });
  check("8 shared-workspace owner with members cannot delete yet",
    sharedBlocked.status === 409 &&
    String(sharedBlocked.data.message).includes("Transfer ownership"));
}

/* Sign out everywhere. */
{
  const cookieEve = await signupLogin("acct-eve@example.com");
  const revoked = await auth("revoke-sessions", cookieEve);
  check("9 sign out everywhere revokes the current session too",
    revoked.status === 200 && (await auth("account", cookieEve)).status === 401);
}

/* Client wiring: solid mobile account settings UI. */
{
  const settings = readFileSync(join(import.meta.dir, "..", "..",
    "client", "src", "accountSettings.tsx"), "utf8");
  const dashboard = readFileSync(join(import.meta.dir, "..", "..",
    "client", "src", "dashboard.tsx"), "utf8");
  const account = readFileSync(join(import.meta.dir, "..", "..",
    "client", "src", "account.tsx"), "utf8");
  const standalone = readFileSync(join(import.meta.dir, "..", "..",
    "standalone", "src", "server.ts"), "utf8");
  const sections = ["Profile", "Plan", "Password", "Email",
    "Sessions", "Export my data", "Support", "Delete account"];
  check("10 account settings UI has every section",
    sections.every((t) => settings.includes(`title="${t}"`)) &&
    dashboard.includes("Account settings") &&
    dashboard.includes("<AccountSettings"));
  check("10 UI: both-inbox email, device/IP sessions, typed delete, JSON download",
    settings.includes("Both inboxes must verify") &&
    settings.includes("deviceLabel") && settings.includes("ipAddress") &&
    settings.includes("Sign out other devices") &&
    settings.includes("Sign out everywhere") &&
    settings.includes('deleteConfirm !== "DELETE"') &&
    settings.includes("flowcheck-export-") &&
    settings.includes("no subscription, checkout or paywall"));
  check("10 UI: mobile tap targets and stacked layout",
    settings.includes("min-h-12") && settings.includes("sm:grid-cols-2") &&
    settings.includes("break-all"));
  check("10 emailed-link handling covers current-inbox approval",
    account.includes('params.get("changeEmailCurrent")') &&
    account.includes("/api/auth/change-email-approve"));
  check("10 standalone server implements the same account actions",
    ["/api/auth/account", "/api/auth/update-profile", "/api/auth/support",
     "/api/auth/change-email-approve", "/api/auth/sessions",
     "/api/auth/revoke-other-sessions", "/api/auth/export",
     "/api/auth/delete-account", "/api/auth/invite-accept"]
      .every((r) => standalone.includes(r)));
}

console.log(`\naccount-self-service: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
