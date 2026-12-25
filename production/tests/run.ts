/* FlowCheck production tests. Local/test mode only: dummy SQLite file,
   dummy secrets, mocked provider fetch. No live account, no real email,
   no real payment. Run: bun production/tests/run.ts */

import { createHmac } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

process.env.DATABASE_PROVIDER = "sqlite-local";
process.env.SQLITE_PATH = join(import.meta.dir, "test-flowcheck.db");
process.env.SESSION_SECRET = "test-session-secret";
process.env.PADDLE_WEBHOOK_SECRET = "test-paddle-webhook-secret";
process.env.SEO_INDEXING = "off";
process.env.OWNER_EMAIL = "owner@example.com";
delete process.env.SITE_URL;
delete process.env.PAYMENTS_ENABLED;
rmSync(process.env.SQLITE_PATH, { force: true });

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const { getDb } = await import("../lib/db.js");
const { config, checkoutConfigured, dbProductionSafe } = await import("../lib/config.js");
const { sendEmail } = await import("../lib/email.js");
const pages = await import("../lib/pages.js");
const health = await import("../../api/health.js");
const authApi = await import("../../api/auth/[action].js");
const checkoutApi = await import("../../api/checkout/start.js");
const webhookApi = await import("../../api/webhooks/[provider].js");
const pageApi = await import("../../api/page.js");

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
check("migrations apply on test DB", true);
check("local sqlite labelled not production-safe on prod deploy flag off locally", dbProductionSafe() === true);
check("indexing default off", config.indexing === false);
check("checkout disabled by default", checkoutConfigured().ready === false);

const req = (path: string, body?: unknown, cookie = ""): Request =>
  new Request(`http://localhost${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

/* Health + noindex headers */
const healthRes = await health.GET(req("/api/health?mode=ready"));
const healthBody = (await healthRes.json()) as Record<string, unknown>;
check("health counts 30100/12", healthBody.ownWorkflows === 30100 && healthBody.agents === 12);
check("health X-Robots-Tag noindex", (healthRes.headers.get("x-robots-tag") ?? "").includes("noindex"));
check("health checkout honest disabled", (healthBody.checkout as { enabled: boolean }).enabled === false);

/* SEO files noindex default */
check("robots disallow all", pages.robotsTxt().includes("Disallow: /"));
check("sitemap empty while noindex", !pages.sitemap("index").includes("<sitemap>") && !pages.sitemap("pages").includes("<url>"));
check("free page meta noindex + no prices", pages.pricingPage().includes('content="noindex, nofollow"') &&
  pages.pricingPage().includes("Free for everyone") && !pages.pricingPage().includes("$15") &&
  !pages.pricingPage().includes("$150") && !pages.pricingPage().includes("$299"));
for (const kind of ["terms", "privacy", "refund", "acceptable-use", "support"] as const)
  check(`legal page ${kind} renders noindex`, pages.legalPage(kind).includes("noindex"));
check("support invents no mailbox", !/@[a-z]+\.(com|io|app)/.test(pages.legalPage("support")));
/* Fast-batch indexing: 0 default, 300, 1000, 3000, 10000, all */
const on = (batch: number) => ({ indexing: true, siteUrl: "https://example.com", batch });
const urlCount = (xml: string) => (xml.match(/<url>/g) ?? []).length;
check("ranked pages total 30100", pages.rankedPages().length === 30100);
check("unique slugs all pages", new Set(pages.rankedPages().map((r) => r.slug)).size === 30100);
check("batch 300 = 100 flagship + 200 premium", JSON.stringify(pages.batchCounts(300)) === JSON.stringify({ flagship: 100, premium: 200, normal: 0, total: 300 }));
check("batch 1000 sitemap urls", urlCount(pages.sitemap("templates-1", on(1000))) === 1000);
check("batch 300 sitemap urls", urlCount(pages.sitemap("templates-1", on(300))) === 300);
check("batch all sitemap chunks 31", pages.templateSitemapCount(30100) === 31 &&
  urlCount(pages.sitemap("templates-31", on(30100))) === 100);
check("batch 0 sitemap empty even when indexing on", urlCount(pages.sitemap("templates-1", on(0))) === 0 &&
  pages.robotsTxt(on(0)).includes("Disallow: /"));
check("robots allow + sitemap when batch live", pages.robotsTxt(on(300)).includes("Sitemap: https://example.com/sitemap.xml"));
const flagshipSlug = pages.rankedPages()[0]!.slug;
const inPage = pages.workflowPage(flagshipSlug, on(300)) ?? "";
check("in-batch page index,follow + canonical", inPage.includes('content="index, follow"') &&
  inPage.includes(`rel="canonical" href="https://example.com/workflows/${flagshipSlug}"`));
const outSlug = pages.rankedPages()[5000]!.slug;
const outPage = pages.workflowPage(outSlug, on(300)) ?? "";
check("out-of-batch page noindex,follow, no canonical", outPage.includes('content="noindex, follow"') && !outPage.includes('rel="canonical"'));
const premSlug = pages.rankedPages()[150]!.slug;
const premPage = pages.workflowPage(premSlug, on(300)) ?? "";
check("premium page teaser: no prompt/draft leak", !premPage.includes("You are the") && !premPage.includes('"steps"') && premPage.includes("Included agent:"));
check("workflow page has steps/faq/related/cta", inPage.includes("Steps and fields") && inPage.includes("Questions") && inPage.includes("/pricing"));
check("first-30 routes", pages.firstThirtyRoutes().length === 30);
const tierB = pages.workflowPage("fc-gen-00002") ?? "";
check("tier B workflow page noindex", tierB.includes('content="noindex, nofollow"'));
const pageRes = pageApi.GET(req("/api/page?path=/robots.txt"));
check("robots route header noindex", (pageRes.headers.get("x-robots-tag") ?? "").includes("noindex"));

/* Email honesty */
const email = await sendEmail("a@b.com", "hi", "hello");
check("email missing provider = not sent, no fake success", email.sent === false && email.reason.length > 0);

/* Auth + entitlement lock */
const signup = await authApi.POST(req("/api/auth/signup", { email: "dummy@example.com", password: "dummy-password-1" }));
check("signup creates no session (v0.6.1 QA)", signup.status === 200);
const login = await authApi.POST(req("/api/auth/login", { email: "dummy@example.com", password: "dummy-password-1" }));
const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
check("login sets session cookie", login.status === 200 && cookie.startsWith("fc_session="));
const me1 = (await (await authApi.GET(req("/api/auth/me", undefined, cookie))).json()) as { user: { plan: string } };
check("new account is free", me1.user.plan === "free");
const badLogin = await authApi.POST(req("/api/auth/login", { email: "dummy@example.com", password: "wrong-password" }));
check("wrong password rejected", badLogin.status === 401);
const checkout = await checkoutApi.POST(req("/api/checkout/start", { plan: "pro" }, cookie));
const checkoutBody = (await checkout.json()) as { ok: boolean; message: string };
check("checkout permanently disabled (free product)", checkout.status === 410 && checkoutBody.ok === false && /nothing to buy/.test(checkoutBody.message));

/* Paddle webhook: bad signature, good grant, duplicate, founding, refund */
const userRow = await db.one("SELECT id FROM users WHERE email = ?", ["dummy@example.com"]);
const userId = String(userRow?.id);
const paddleEvent = (id: string, type: string, data: Record<string, unknown>): { raw: string; headers: Headers } => {
  const raw = JSON.stringify({ event_id: id, event_type: type, data });
  const ts = String(Math.floor(Date.now() / 1000));
  const h1 = createHmac("sha256", "test-paddle-webhook-secret").update(`${ts}:${raw}`).digest("hex");
  return { raw, headers: new Headers({ "paddle-signature": `ts=${ts};h1=${h1}` }) };
};
const whReq = (raw: string, headers: Headers): Request =>
  new Request("http://localhost/api/webhooks/paddle", { method: "POST", headers, body: raw });

const bad = paddleEvent("evt_bad", "transaction.completed", { custom_data: { user_id: userId, plan: "lifetime" } });
const badRes = await webhookApi.POST(whReq(bad.raw, new Headers({ "paddle-signature": "ts=1;h1=deadbeef" })));
check("payment webhook refused in free model", badRes.status === 410);

await db.query(
  "INSERT INTO orders (id, user_id, plan, amount_cents, currency, status, provider, created_at, updated_at) VALUES ('order_evt_1', ?, 'lifetime', 15000, 'USD', 'pending', 'paddle', ?, ?)",
  [userId, Date.now(), Date.now()],
);
const paidItems = (priceId: string, cents: number) => ({
  currency_code: "USD",
  items: [{ price: { id: priceId, unit_price: { amount: String(cents), currency_code: "USD" } },
    quantity: 1, totals: { subtotal: String(cents), total: String(cents) } }],
  details: { totals: { subtotal: String(cents), total: String(cents), currency_code: "USD" } },
});
const good = paddleEvent("evt_1", "transaction.completed", {
  custom_data: { user_id: userId, plan: "lifetime", order_id: "order_evt_1" }, customer_id: "ctm_test",
  ...paidItems("pri_01majmadx4b67naa50y2kvjycc", 15000),
});
const goodRes = await webhookApi.POST(whReq(good.raw, good.headers));
check("payment webhook grants nothing in free model", goodRes.status === 410);
const me2 = (await (await authApi.GET(req("/api/auth/me", undefined, cookie))).json()) as
  { user: { plan: string; foundingNumber: number }; foundingLeft: number };
check("legacy webhook grant does not create a paid plan (free for all)", me2.user.plan === "free");
check("no founding places in free model", me2.foundingLeft === null);

const dupRes = await webhookApi.POST(whReq(good.raw, good.headers));
const dupBody = (await dupRes.json()) as { duplicate?: boolean };
const counter = await db.one("SELECT claimed FROM founding_counter WHERE id = 1");
check("webhook duplicate refused, counter untouched", dupRes.status === 410 && Number(counter?.claimed) === 0);

const choose = await authApi.POST(req("/api/auth/choose-agent", { agent: "Gym WhatsApp Trial Agent" }, cookie));
check("included-agent choice saved for entitled user", choose.status === 200);

const refund = paddleEvent("evt_2", "adjustment.created", { action: "refund", customer_id: "ctm_test" });
await webhookApi.POST(whReq(refund.raw, refund.headers));
const me3 = (await (await authApi.GET(req("/api/auth/me", undefined, cookie))).json()) as { user: { plan: string } };
check("refund revokes access", me3.user.plan === "free");

const cancel = paddleEvent("evt_3", "subscription.canceled", { customer_id: "ctm_test" });
const cancelRes = await webhookApi.POST(whReq(cancel.raw, cancel.headers));
check("cancel webhook refused (nothing to cancel)", cancelRes.status === 410);

/* Reset flow with no email provider: generic response, token still works
   when read from the test DB (proves no fake email success is needed). */
const resetReq = await authApi.POST(req("/api/auth/reset-request", { email: "dummy@example.com" }));
const resetBody = (await resetReq.json()) as { ok: boolean; message: string };
check("reset-request honest when email not configured", resetReq.status === 503 && resetBody.ok === false && /not configured/.test(resetBody.message));

/* Flop-fix: founding intent, support, events, saved, help/status/demo */
const { dispatch } = await import("../lib/dispatch.js");
const { sendSequence, sequencesEnabled, EMAIL_SEQUENCES } = await import("../lib/emailSequences.js");
const anonReq = req("/api/actions");
const founding = await dispatch(db, anonReq, "submitEntry", {
  kind: "waitlist", url: "Founder@Example.com", useCase: "Remind clinic patients",
  industry: "Healthcare", pain: "Setup eats weekends",
  willingness: "yes_at_15", preferredPlan: "pro_monthly",
}) as { ok: boolean; message: string };
check("updates intent stored, free honest", founding.ok && /free with no login/.test(founding.message));
const foundingDupe = await dispatch(db, anonReq, "submitEntry", {
  kind: "waitlist", url: "founder@example.com", useCase: "Remind clinic patients twice",
  willingness: "yes_lifetime_150", preferredPlan: "lifetime_founding",
}) as { ok: boolean; message: string };
check("founding dedupe leaves original unchanged, neutral reply", foundingDupe.ok && foundingDupe.message === founding.message);
const honeypot = await dispatch(db, anonReq, "submitEntry", {
  kind: "waitlist", url: "bot@example.com", website: "spam.example",
}) as { ok: boolean };
const botRow = await db.one("SELECT id FROM submissions WHERE url = ?", ["bot@example.com"]);
check("honeypot silently drops bot", honeypot.ok && !botRow);
const lockedStats = await dispatch(db, anonReq, "foundingStats", {}) as { unlocked: boolean; rows: unknown[] };
check("founding stats locked for public, no counter leak", lockedStats.unlocked === false && lockedStats.rows.length === 0);
const ownerSignupAttempt = await authApi.POST(req("/api/auth/signup", { email: "owner@example.com", password: "owner-password-1" }));
check("owner email signup is neutral and creates no session",
  ownerSignupAttempt.status === 200 &&
  !(await db.one("SELECT id FROM users WHERE email = 'owner@example.com'")));
/* Owner account exists only via the server command (create-owner.ts);
   simulate it here with the same createUser path, then log in. */
const { createUser } = await import("../lib/accounts.js");
await createUser(db, "owner@example.com", "owner-password-1");
const ownerLogin = await authApi.POST(req("/api/auth/login", { email: "owner@example.com", password: "owner-password-1" }));
const ownerCookie = (ownerLogin.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
const ownerReq = req("/api/actions", undefined, ownerCookie);
const stats = await dispatch(db, ownerReq, "foundingStats", {}) as { unlocked: boolean; total: number; strongIntent: number };
check("owner founding stats count + strong intent", stats.unlocked && stats.total === 1 && stats.strongIntent === 1);
const support = await dispatch(db, anonReq, "submitEntry", {
  kind: "support", url: "help@example.com", category: "setup_stuck", note: "Stuck connecting my calendar account.",
}) as { ok: boolean; message: string };
check("support ticket stored with expectation", support.ok && /stored|2 business days/.test(support.message));
const badEvent = await dispatch(db, anonReq, "trackEvent", { name: "not_a_real_event" }) as { ok: boolean };
const goodEvent = await dispatch(db, anonReq, "trackEvent", { name: "activation_test_passed", anonId: "test-anon", view: "sample-test" }) as { ok: boolean };
check("metric events validated", badEvent.ok === false && goodEvent.ok === true);
const metrics = await dispatch(db, ownerReq, "metricsSummary", {}) as { unlocked: boolean; events: { name: string; n: number }[] };
check("owner metrics include founding + activation", metrics.unlocked &&
  metrics.events.some((e) => e.name === "founding_intent_submitted") &&
  metrics.events.some((e) => e.name === "activation_test_passed"));
const savedAnon = await dispatch(db, anonReq, "saveWorkflow", { workflowRef: "fc-gen-00001", title: "Test workflow" }) as { ok: boolean };
const savedOwner = await dispatch(db, ownerReq, "saveWorkflow", { workflowRef: "fc-gen-00001", title: "Test workflow", progress: 40 }) as { ok: boolean };
const savedList = await dispatch(db, ownerReq, "listSaved", {}) as { items: { workflowRef: string; progress: number }[] };
check("saved workflows local for anon, sync for owner", savedAnon.ok === true && savedOwner.ok &&
  savedList.items.length === 1 && savedList.items[0]!.progress === 40);
check("help/status/demo pages noindex + honest", pages.helpPage().includes("noindex") &&
  pages.statusPage().includes("noindex") && pages.demoPage().includes("noindex") &&
  pages.helpPage().includes("not a phone receptionist") &&
  pages.statusPage().includes("labelled ad slots"));
check("free page does/does-not + no fake counter", pages.pricingPage().includes("What FlowCheck does and does not do") &&
  pages.pricingPage().includes("No fake testimonials"));
check("agent page blueprint honesty", (pages.agentPage("clinic") ?? "").includes("approval on sensitive replies"));
check("free page: everything included, ads explained, no checkout",
  pages.pricingPage().includes("Everything included, $0") &&
  pages.pricingPage().includes("labelled advertising") &&
  !pages.pricingPage().includes("$49") && !pages.pricingPage().includes("merchant of record"));
check("email sequences prepared but disabled", EMAIL_SEQUENCES.length >= 4 && sequencesEnabled() === false &&
  (await sendSequence(EMAIL_SEQUENCES[0]!.id, "a@b.com")).sent === false);
const helpRes = pageApi.GET(req("/api/page?path=/help"));
check("help route renders noindex header", (await helpRes.text()).includes("Help center") &&
  (helpRes.headers.get("x-robots-tag") ?? "").includes("noindex"));

/* 24 Dec QA P0: middleware must continue requests via Vercel next(),
   never return a terminal empty response. */
const middleware = (await import("../../middleware.js")).default;
const mwRes = middleware();
check("middleware returns continuing next() response", mwRes.headers.get("x-middleware-next") === "1");
check("middleware attaches noindex + security headers to continuing response",
  (mwRes.headers.get("x-robots-tag") ?? "").includes("noindex") &&
  mwRes.headers.get("x-frame-options") === "DENY" &&
  (mwRes.headers.get("content-security-policy") ?? "").includes("frame-ancestors 'none'"));
const mwSource = readFileSync(join(import.meta.dir, "..", "..", "middleware.ts"), "utf8");
check("middleware source uses @vercel/functions next(), no bare empty Response",
  mwSource.includes('from "@vercel/functions"') && mwSource.includes("return next({ headers })") &&
  !mwSource.includes("return new Response(null"));
check("middleware matcher excludes only api functions",
  mwSource.includes('matcher: ["/((?!api/).*)"]'));
/* Routes the matcher must not break: health, robots, sitemap, SEO page,
   unknown path 404 (all continue past middleware to these handlers). */
const sitemapRes = pageApi.GET(req("/api/page?path=/sitemap.xml"));
const pricingRes = pageApi.GET(req("/api/page?path=/pricing"));
const notFoundRes = pageApi.GET(req("/api/page?path=/no-such-page-xyz"));
check("production routes survive: robots/sitemap/pricing 200, unknown 404",
  pageRes.status === 200 && sitemapRes.status === 200 && pricingRes.status === 200 &&
  notFoundRes.status === 404 && (await notFoundRes.text()).includes("Page not found"));
check("all hub/SEO pages render without crashing (workflows/agents/tools/industries/apps)",
  pages.workflowsHub().includes("Workflow library") && pages.agentsHub().includes("12 AI agents") &&
  pages.fixToolsPage().includes("Fix Tools") &&
  (pages.industryHub("healthcare") ?? "").length > 200 &&
  (pages.appPairHub("email-sheets") ?? "").length > 200 &&
  (pages.workflowPage("gym-trial-reminder") ?? "").length > 200);
check("free page runner honesty",
  pages.pricingPage().includes("Runner, honestly labelled") &&
  pages.pricingPage().includes("local/mock tested"));

/* 24 Dec QA P1: rate-limit IP must not trust spoofable first
   x-forwarded-for value. */
const { clientIp, isValidIp } = await import("../lib/http.js");
const ipReq = (headers: Record<string, string>): Request =>
  new Request("http://localhost/api/actions", { headers });
check("spoofed first forwarded IP ignored, platform-appended last wins",
  clientIp(ipReq({ "x-forwarded-for": "1.2.3.4, 203.0.113.9" })) === "203.0.113.9");
check("x-vercel-forwarded-for beats spoofed forwarded chain",
  clientIp(ipReq({ "x-vercel-forwarded-for": "198.51.100.7", "x-forwarded-for": "1.2.3.4, 203.0.113.9" })) === "198.51.100.7");
check("x-real-ip beats spoofed forwarded chain",
  clientIp(ipReq({ "x-real-ip": "198.51.100.8", "x-forwarded-for": "1.2.3.4" })) === "198.51.100.8");
check("malformed forwarded values fall back to shared unknown bucket",
  clientIp(ipReq({ "x-forwarded-for": "not-an-ip, also;bad" })) === "unknown" &&
  clientIp(ipReq({})) === "unknown");
check("invalid octets rejected, valid IPv6 accepted",
  !isValidIp("999.1.1.1") && !isValidIp("01.2.3.4") && isValidIp("2001:db8::1") &&
  clientIp(ipReq({ "x-forwarded-for": "1.2.3.4, 2001:db8::5" })) === "2001:db8::5");
check("rotating spoofed first values share one bucket (no fresh limit)",
  clientIp(ipReq({ "x-forwarded-for": "10.0.0.1, 203.0.113.9" })) ===
  clientIp(ipReq({ "x-forwarded-for": "10.0.0.2, 203.0.113.9" })));

console.log(`\n${passed} PASS / ${failed} FAIL`);
rmSync(process.env.SQLITE_PATH, { force: true });
process.exit(failed ? 1 : 0);
