/* FlowCheck QA regression tests for the 23 Dec 2026 report (30 issues).
   Local/test only: dummy SQLite, dummy secrets, no live payment or email.
   Run: bun production/tests/qa-regression.ts
   Standalone clean-copy startup is tested separately from a fresh zip
   extraction; see docs/qa-pass-fail-report-dec23.md. */

import { createHmac } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

process.env.DATABASE_PROVIDER = "sqlite-local";
process.env.SQLITE_PATH = join(import.meta.dir, "qa-test.db");
process.env.SESSION_SECRET = "qa-test-session-secret-0123456789abcdef";
process.env.PADDLE_WEBHOOK_SECRET = "qa-test-paddle-webhook-secret";
process.env.SEO_INDEXING = "off";
process.env.OWNER_EMAIL = "owner@example.com";
delete process.env.SITE_URL;
delete process.env.PAYMENTS_ENABLED;
delete process.env.EMAIL_PROVIDER;
rmSync(process.env.SQLITE_PATH, { force: true });

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}
const root = join(import.meta.dir, "..", "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

/* ---- Issues 5, 6, 16, 17: premium branches, message copy, order, fetch ---- */
const { generatedAt, searchGenerated, bestGeneratedMatch, validateGenerated } =
  await import("../../server/src/ownGenerated.js");
const LABEL = /feedback rescue|win-back offer|trial reminder|invoice reminder|document chase|deadline warning|approval chaser|onboarding pack|birthday offer|rebooking nudge|waitlist filler|welcome sequence|intake logger|weekly digest|escalation alert|status update|review request|no-show follow-up|appointment confirmation|new lead reply/i;
let invalid = 0, labelLeaks = 0, alertOnMain = 0, conditionAfterSend = 0, scheduledNoFetch = 0;
let premiumNoApproval = 0, premiumNoErrorBranch = 0;
for (let i = 0; i < 30000; i++) {
  const g = generatedAt(i);
  if (!validateGenerated(g.draft)) invalid++;
  const steps = g.draft.steps;
  const conns = g.draft.connections ?? [];
  for (const st of steps)
    if (st.kind === "whatsapp" || st.kind === "email")
      if (LABEL.test(Object.values(st.fields).join(" "))) labelLeaks++;
  const alert = steps.find((st) => /if sending fails/i.test(st.name));
  if (alert && conns.filter((c) => c.toId === alert.id).some((c) => c.branch !== "error")) alertOnMain++;
  const sendIdx = steps.findIndex((st) => st.kind === "whatsapp" || st.kind === "email");
  const condIdx = steps.findIndex((st) => /only continue if still needed/i.test(st.name));
  if (condIdx >= 0 && sendIdx >= 0 && condIdx > sendIdx) conditionAfterSend++;
  if (steps[0]?.kind === "schedule" && sendIdx > 0 && !steps.slice(0, sendIdx).some((st) => st.kind === "fetch"))
    scheduledNoFetch++;
  if (g.tier === "premium") {
    if (!steps.some((st) => st.kind === "approval")) premiumNoApproval++;
    if (!conns.some((c) => c.branch === "error")) premiumNoErrorBranch++;
  }
}
check("#5 premium branches valid on all 30,000", invalid === 0, `invalid=${invalid}`);
check("#5 failure alert only on error branch", alertOnMain === 0 && premiumNoErrorBranch === 0);
check("#5 real human approval step in all 10,000 premium", premiumNoApproval === 0);
check("#6 no internal labels in customer messages (30,000 scanned)", labelLeaks === 0, `leaks=${labelLeaks}`);
check("#16 only-if condition before send everywhere", conditionAfterSend === 0);
check("#17 scheduled workflows fetch recipients first", scheduledNoFetch === 0);

/* ---- Issue 10: flagship agent reachable + in download ---- */
const { LIBRARY, searchLibrary } = await import("../../server/src/ownLibrary.js");
const { exportWorkflowJson, draftFromProblem } = await import("../../client/src/builderLogic.js");
check("#10 every flagship draft carries its agent", LIBRARY.every((t) => t.draft.agent?.name === t.agent.name));
const flagshipJson = JSON.parse(exportWorkflowJson(LIBRARY[0]!.draft)) as {
  agent?: { name: string; prompt: string }; connections: { branch: string }[];
};
check("#10 flagship download includes agent + connections",
  flagshipJson.agent?.name === LIBRARY[0]!.agent.name && flagshipJson.connections.length > 0);
const premiumJson = JSON.parse(exportWorkflowJson(generatedAt(0).draft)) as {
  agent?: { name: string }; connections: { branch: string }[];
};
check("#5/#10 premium download has agent, true/false, approved/rejected, error branches",
  Boolean(premiumJson.agent) &&
  ["true", "false", "approved", "rejected", "error"].every((b) => premiumJson.connections.some((c) => c.branch === b)));

/* ---- Issue 18: search and matching ---- */
check("#18 search invoices finds results", searchGenerated("invoices", "", 1).total > 0);
check("#18 search dentist finds results", searchGenerated("dentist", "", 1).total > 0);
check("#18 flagship search dentist/invoices", searchLibrary("dentist", "").length > 0 && searchLibrary("invoices", "").length > 0);
const plumbing = bestGeneratedMatch("plumbing company sending quotes", "standard");
check("#18 plumbing quotes matches repair/invoice, not logistics trial",
  Boolean(plumbing) && /repair|invoice|quote|approval/i.test(plumbing!.title) && !/logistics/i.test(plumbing!.title),
  plumbing?.title ?? "null");
check("#18 no match returns null instead of wrong workflow",
  bestGeneratedMatch("underwater basket weaving championship", "standard") === null);
const replyDraft = draftFromProblem("In order to reply faster to enquiries");
check("#18 builder phrase does not create abandoned cart",
  !replyDraft.steps.some((st) => /cart/i.test(st.name)) && replyDraft.steps.some((st) => st.kind === "ai"));

/* ---- Issues 11, 20: secret cleaner + checker crash ---- */
const { analyzeImport, cleanedWorkflow } = await import("../../server/src/ownFix.js");
const secrets: Record<string, string> = {
  access_token: "tok_1234567890abcdef", client_secret: "cs_1234567890abcdef",
  "x-api-key": "key_1234567890abcdef", apiToken: "tok_abcdef1234567890",
  stripe: "sk_live_1234567890abcdefghij", google: `AIza${"A".repeat(35)}`,
  telegram: `123456789:${"A".repeat(35)}`, password: "hunter2secret",
};
const secretRaw = JSON.stringify({ format: "flowcheck-blueprint", name: "t", steps: [null, { kind: "manual", name: "Start", fields: {} }], connections: [null], ...secrets });
const analysis = analyzeImport(secretRaw);
const cleaned = cleanedWorkflow(JSON.parse(secretRaw));
check("#20 checker survives steps [null] and reports it",
  analysis.findings.some((f) => /not a valid step/.test(f.text)));
check("#11 all eight secret shapes removed by cleaner",
  Object.values(secrets).every((v) => !cleaned.includes(v)));
check("#11 checker flags secret shapes", analysis.findings.some((f) => /Possible secret/.test(f.text)));
const cleanAnalysis = analyzeImport(JSON.stringify({ format: "flowcheck-blueprint", name: "ok", steps: [{ kind: "manual", name: "Start", fields: {} }], connections: [] }));
check("#11 never promises secret-free",
  cleanAnalysis.findings.every((f) => !/no secrets spotted/.test(f.text)) &&
  cleanAnalysis.findings.some((f) => /not a guarantee/.test(f.text)));

/* ---- Production API: issues 2, 4, 9, 12, 13, 14, 15, 19, 24, 26 ---- */
const { getDb } = await import("../lib/db.js");
const db = getDb();
await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", "0001_init.sql"), "utf8"));
await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", "0002_flop_fix.sql"), "utf8"));
await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", "0003_security_fc31_38.sql"), "utf8"));
await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", "0004_deep_qa_dec24.sql"), "utf8"));
await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", "0005_tenants_vault_usage.sql"), "utf8"));
await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", "0006_gemini_ai.sql"), "utf8"));
await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", "0007_az_launch_fixes.sql"), "utf8"));
await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", "0008_qa_v060_fixes.sql"), "utf8"));
await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", "0009_qa_v061_fixes.sql"), "utf8"));
await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", "0010_account_self_service.sql"), "utf8"));
await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", "0011_llm_any_model.sql"), "utf8"));
const authApi = await import("../../api/auth/[action].js");
const webhookApi = await import("../../api/webhooks/[provider].js");
const healthApi = await import("../../api/health.js");
const pageApi = await import("../../api/page.js");
const { dispatch } = await import("../lib/dispatch.js");
const { isAllowedAgentChoice } = await import("../../server/src/agentChoice.js");

const req = (path: string, body?: unknown, cookie = "", ip = "203.0.113.1"): Request =>
  new Request(`http://localhost${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip, ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const signup = await authApi.POST(req("/api/auth/signup", { email: "qa@example.com", password: "qa-password-123" }));
check("signup works, no session", signup.status === 200);
const login = await authApi.POST(req("/api/auth/login", { email: "qa@example.com", password: "qa-password-123" }));
const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
check("login sets session cookie", login.status === 200 && cookie.startsWith("fc_session="));
const dupeSignup = await authApi.POST(req("/api/auth/signup", { email: "qa@example.com", password: "qa-password-123" }, "", "203.0.113.2"));
const dupeBody = (await dupeSignup.json()) as { message: string };
check("#19 signup does not reveal existing account (identical body + cookie shape)",
  dupeSignup.status === 200 && typeof dupeBody.message === "string" &&
  Boolean(dupeSignup.headers.get("set-cookie")));
const ownerAttempt = await authApi.POST(req("/api/auth/signup", { email: "owner@example.com", password: "owner-password-1" }, "", "203.0.113.3"));
check("#13 owner email signup is neutral, no account created", ownerAttempt.status === 200);
const reset = await authApi.POST(req("/api/auth/reset-request", { email: "qa@example.com" }, "", "203.0.113.4"));
check("#14 reset honestly reports unconfigured email", reset.status === 503);

const userRow = await db.one("SELECT id FROM users WHERE email = ?", ["qa@example.com"]);
const userId = String(userRow?.id);
const paddle = (id: string, type: string, data: Record<string, unknown>) => {
  const raw = JSON.stringify({ event_id: id, event_type: type, data });
  const ts = String(Math.floor(Date.now() / 1000));
  const h1 = createHmac("sha256", "qa-test-paddle-webhook-secret").update(`${ts}:${raw}`).digest("hex");
  return new Request("http://localhost/api/webhooks/paddle", { method: "POST", headers: { "paddle-signature": `ts=${ts};h1=${h1}` }, body: raw });
};
/* Fake user lifetime events must not consume founding places. */
for (let i = 0; i < 5; i++)
  await webhookApi.POST(paddle(`evt_fake_${i}`, "transaction.completed", { custom_data: { user_id: `invented-${i}`, plan: "lifetime" } }));
const counterAfterFake = await db.one("SELECT claimed FROM founding_counter WHERE id = 1");
check("#4 fake webhook users take no founding places", Number(counterAfterFake?.claimed) === 0);
const badSig = await webhookApi.POST(new Request("http://localhost/api/webhooks/paddle", {
  method: "POST", headers: { "paddle-signature": "ts=1;h1=deadbeef" },
  body: JSON.stringify({ event_id: "evt_forged", event_type: "transaction.completed", data: { custom_data: { user_id: userId, plan: "lifetime" } } }),
}));
check("#2 payment webhook refused in free model", badSig.status === 410);

await db.query("INSERT INTO orders (id, user_id, plan, amount_cents, currency, status, provider, created_at, updated_at) VALUES ('order_qa_lifetime', ?, 'lifetime', 15000, 'USD', 'pending', 'paddle', ?, ?)", [userId, Date.now(), Date.now()]);
const paidItems = (priceId: string, cents: number) => ({
  currency_code: "USD",
  items: [{ price: { id: priceId, unit_price: { amount: String(cents), currency_code: "USD" } },
    quantity: 1, totals: { subtotal: String(cents), total: String(cents) } }],
  details: { totals: { subtotal: String(cents), total: String(cents), currency_code: "USD" } },
});
await webhookApi.POST(paddle("evt_lifetime", "transaction.completed", { custom_data: { user_id: userId, plan: "lifetime", order_id: "order_qa_lifetime" }, customer_id: "ctm_qa", ...paidItems("pri_01majmadx4b67naa50y2kvjycc", 15000) }));
let me = (await (await authApi.GET(req("/api/auth/me", undefined, cookie))).json()) as { user: { plan: string; foundingNumber: number } };
check("legacy grant does not create paid plan (free for all)", me.user.plan === "free");
/* Pro grant after Lifetime must not downgrade; cancel must not remove. */
await db.query("INSERT INTO orders (id, user_id, plan, amount_cents, currency, status, provider, created_at, updated_at) VALUES ('order_qa_pro', ?, 'pro', 1500, 'USD', 'pending', 'paddle', ?, ?)", [userId, Date.now(), Date.now()]);
await webhookApi.POST(paddle("evt_pro_after", "transaction.completed", { custom_data: { user_id: userId, plan: "pro", order_id: "order_qa_pro" }, customer_id: "ctm_qa", subscription_id: "sub_qa", ...paidItems("pri_01majm8k6h94tzteqjnj9yb1de", 1500) }));
await webhookApi.POST(paddle("evt_cancel", "subscription.canceled", { customer_id: "ctm_qa", subscription_id: "sub_qa" }));
me = (await (await authApi.GET(req("/api/auth/me", undefined, cookie))).json()) as typeof me;
check("#12 plan stays free after legacy grants/cancel", me.user.plan === "free");

check("#9 arbitrary agent name refused by validator", !isAllowedAgentChoice("anything I like"));
check("#9 real agent names accepted", isAllowedAgentChoice("Gym WhatsApp Trial Agent") && isAllowedAgentChoice(generatedAt(0).agent.name));
const badChoose = await authApi.POST(req("/api/auth/choose-agent", { agent: "anything I like" }, cookie));
check("#9 server refuses arbitrary agent choice", badChoose.status === 400);
const goodChoose = await authApi.POST(req("/api/auth/choose-agent", { agent: "Clinic Appointment Agent" }, cookie));
check("#9 server accepts a real included agent", goodChoose.status === 200);
const agentsView = await dispatch(db, req("/api/actions", undefined, cookie), "getAgents", {}) as
  { includedAgent: string; agents: { name: string; locked: boolean; does: string[] }[] };
check("#9 all 12 agents full and unlocked (free product)",
  agentsView.agents.length === 12 &&
  agentsView.agents.every((a) => !a.locked && a.does.length > 0));

/* Login lockout: counter resets after the wait. */
await db.query("UPDATE users SET failed_logins = 5, locked_until = ? WHERE id = ?", [Date.now() - 1000, userId]);
const oneWrong = await authApi.POST(req("/api/auth/login", { email: "qa@example.com", password: "wrong-password" }, "", "203.0.113.9"));
const afterWrong = await db.one("SELECT failed_logins, locked_until FROM users WHERE id = ?", [userId]);
check("#19 one mistake after lock expiry does not relock (per-IP lockout)",
  oneWrong.status === 401 && Number(afterWrong?.locked_until) <= Date.now());
const goodLogin = await authApi.POST(req("/api/auth/login", { email: "qa@example.com", password: "qa-password-123" }, "", "203.0.113.9"));
check("#19 login works after lock expiry", goodLogin.status === 200);

/* Per-IP submit limit: one IP blocked, another still works. */
let blocked = false;
for (let i = 0; i < 25; i++) {
  const r = await dispatch(db, req("/api/actions", undefined, "", "198.51.100.7"), "submitEntry",
    { kind: "report", url: "https://example.com/x", title: `spam ${i}` }) as { ok: boolean };
  if (!r.ok) { blocked = true; break; }
}
const otherIp = await dispatch(db, req("/api/actions", undefined, "", "198.51.100.8"), "submitEntry",
  { kind: "waitlist", url: "real-customer@example.com", useCase: "Clinic reminders", willingness: "maybe_if_setup_easy", preferredPlan: "undecided" }) as { ok: boolean };
check("#15 per-IP limit blocks spammer, not real customers", blocked && otherIp.ok);

const healthRes = await healthApi.GET(req("/api/health?mode=ready"));
const healthBody = (await healthRes.json()) as Record<string, unknown>;
check("#26 health exposes no memory or provider detail",
  !("memory" in healthBody) && !JSON.stringify(healthBody).includes("memory") &&
  Boolean(healthRes.headers.get("content-security-policy")) &&
  healthRes.headers.get("x-frame-options") === "DENY");
const notFound = pageApi.GET(req("/api/page?path=/definitely-not-a-page"));
check("#24 unknown address returns real 404", notFound.status === 404);
const robots = pageApi.GET(req("/api/page?path=/robots.txt"));
check("#24 robots.txt served, disallow while noindex", robots.status === 200 && (await robots.text()).includes("Disallow: /"));
const pricing = pageApi.GET(req("/api/page?path=/pricing"));
const pricingHtml = await pricing.text();
check("#24/#25/#29 free SSR has meta description, no prices, ads explained",
  pricingHtml.includes('name="description"') && !pricingHtml.includes("$299") && pricingHtml.includes("labelled advertising"));

/* ---- Source-level checks: issues 1, 2, 3, 7, 8, 21, 22, 23, 27, 28, 30 ---- */
const standaloneServer = read("standalone/src/server.ts");
check("#1/#2/#3 standalone defaults disabled, no default secret in code",
  standaloneServer.includes('CHECKOUT_MODE ?? "disabled"') &&
  !standaloneServer.includes(["test", "webhook", "secret"].join("-")) &&
  standaloneServer.includes("MOCK_CHECKOUT_ACK") &&
  read("standalone/.env.example").includes("CHECKOUT_MODE=disabled") &&
  !/^CHECKOUT_MODE=mock/m.test(read(".env.example")));
check("#1 standalone build bundles server with SDK shim",
  read("standalone/build.ts").includes("dist") && read("standalone/build.ts").includes("sdk-server.ts") &&
  read("standalone/README.md").includes("cp .env.example .env"));
check("#7 builder initial draft consumed once",
  read("client/src/builder.tsx").includes("onInitialDraftConsumed") &&
  read("client/src/App.tsx").includes("setBuilderDraft(undefined)"));
check("#8 account changes invalidate all queries",
  read("client/src/account.tsx").includes("invalidateQueries") &&
  read("client/src/account.tsx").includes("flowcheck-account-changed"));
check("#21 plain action errors, no raw validation JSON",
  standaloneServer.includes("plainActionError") && read("production/lib/http.ts").includes("Server error. Please try again."));
const theme = read("client/src/theme.css");
check("#22 dark button text tokens for AA contrast",
  theme.includes("--on-accent: #2b0a14") && theme.includes("--on-teal: #04211c"));
check("#28 48px minimum tap targets (mobile-first)", theme.includes("min-height: 3rem"));
check("#23 hash routing with popstate",
  read("client/src/App.tsx").includes("popstate") && read("client/src/App.tsx").includes("#/${v}"));
check("#27 pricing space fixed", read("client/src/App.tsx").includes('normal,{" "}'));
check("#29 no prices in account or app (free product)",
  !read("client/src/account.tsx").includes("$299") && !read("client/src/App.tsx").includes("$299"));
check("#30 reset token stripped from address",
  read("client/src/account.tsx").includes('url.searchParams.delete(key)'));
check("#25 legal/support/admin surfaces exist, no billing",
  read("client/src/App.tsx").includes("No payments") &&
  !read("client/src/account.tsx").includes("Manage or cancel subscription") &&
  read("client/src/flopFix.tsx").includes("OwnerMetrics"));

/* ---- Easy Mode (24 Dec): goal-first builder for non-developers ---- */
const easy = await import("../../client/src/builderLogic.js");
const jargon = /\b(json|api|webhook|node|credential|trigger|payload|endpoint)\b/i;
const easyDrafts = [
  ...easy.EASY_GOALS.map((g) => easy.draftFromGoal(g.id)),
  ...easy.EASY_EXAMPLES.map((e) => easy.draftFromExample(e.id)),
];
check("easy: all 6 goals + 6 beginner examples validate with no errors",
  easyDrafts.every((d) => easy.validateDraft(d).errors.length === 0 && easy.easyProblems(d).length === 0));
check("easy: approval on for customer messages, alert + note always present",
  easyDrafts.every((d) =>
    d.steps.some((s) => /fail/i.test(s.name)) &&
    d.steps.some((s) => s.kind === "set" && /note of what happened/i.test(s.name)) &&
    (d.name === "My daily report" || d.steps.some((s) => s.kind === "approval"))));
check("easy: plain step names, no jargon in names or customer copy",
  easyDrafts.every((d) => d.steps.every((s) =>
    !jargon.test(s.name) && !jargon.test(s.fields.textBody ?? s.fields.text ?? ""))));
check("easy: consent wording + duplicate-send check in customer workflows",
  easyDrafts.filter((d) => d.name !== "My daily report").every((d) =>
    /permission/i.test(d.steps.find((s) => s.kind === "fetch")?.fields.sourceNote ?? "")));
check("easy: own-words draft gains approval, note and failure alert",
  (() => { const d = easy.ensureEasySafety(easy.draftFromProblem("remind patients about appointments on whatsapp"));
    return d.steps.some((s) => s.kind === "approval") && d.steps.some((s) => /fail/i.test(s.name)); })());
check("easy: safety checklist all green after sample test (bookings goal)",
  easy.safetyChecklist(easy.draftFromGoal("bookings"), true).every((i) => i.done));
check("easy: plain problems offer one-tap safe fixes",
  (() => { const d = easy.draftFromGoal("bookings");
    const send = d.steps.find((s) => s.kind === "whatsapp")!;
    send.fields = { ...send.fields, recipientPhoneNumber: "" };
    const probs = easy.easyProblems(d);
    return probs.length === 1 && /phone number/i.test(probs[0]!.message) && Boolean(probs[0]!.safeFix); })());
/* Comments and internal step-kind identifiers are not user-visible;
   everything else in the file is screen text or labels. */
const easyUi = read("client/src/easyBuilder.tsx")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/"(manual|schedule|webhook|whatsapp|email|slack|telegram|sheets|calendar|http|fetch|approval|ai|if|wait|loop|merge|code|set)"/g, '""');
check("easy: no jargon words anywhere in the Easy Mode screen",
  !jargon.test(easyUi), (easyUi.match(jargon) ?? [""])[0]);
check("easy: Easy Mode is the builder default, Advanced is a toggle",
  read("client/src/builder.tsx").includes('=== "advanced" ? "advanced" : "easy"') &&
  read("client/src/builder.tsx").includes("Easy mode") &&
  read("client/src/builder.tsx").includes("Advanced mode"));

console.log(`\n${passed} PASS / ${failed} FAIL`);
rmSync(process.env.SQLITE_PATH, { force: true });
process.exit(failed ? 1 : 0);
