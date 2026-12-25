/* Free / ad-supported pivot suite (25 Dec 2026 owner decision).
   Locks in: no login, no subscription, no paywall anywhere; full
   payloads for anonymous visitors; checkout permanently disabled even
   with legacy payment env; AdSense config validation; ads.txt only
   from a real publisher id; labelled ad slots; no ads in builder;
   SEO indexing off + batch guard unchanged.
   Local only: dummy SQLite, dummy env, no live account, no real ads.
   Run: bun production/tests/free-ads-dec25.ts */

import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

process.env.DATABASE_PROVIDER = "sqlite-local";
process.env.SQLITE_PATH = join(import.meta.dir, "free-ads-test.db");
process.env.SESSION_SECRET = "free-ads-test-secret-0123456789abcdef";
process.env.SEO_INDEXING = "off";
process.env.OWNER_EMAIL = "owner@example.com";
/* Legacy payment env must NOT re-enable checkout. */
process.env.PAYMENTS_ENABLED = "1";
process.env.PADDLE_CHECKOUT_READY = "1";
delete process.env.SITE_URL;
delete process.env.ADSENSE_PUBLISHER_ID;
rmSync(process.env.SQLITE_PATH, { force: true });

let pass = 0, fail = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.log(`FAIL ${name}${detail ? ` -- ${detail}` : ""}`); }
}
const root = join(import.meta.dir, "..", "..");
const read = (rel: string): string => readFileSync(join(root, rel), "utf8");

const { parseAdsConfig, adsTxtBody, ADS_TXT_TEMPLATE } = await import("../../server/src/monetization.js");

/* --- Ad config parsing --- */
const empty = parseAdsConfig({});
check("ads unconfigured by default", empty.configured === false && empty.publisherId === "" && empty.requireConsent === true);
check("ads.txt null unconfigured", adsTxtBody(empty) === null);
const badPub = parseAdsConfig({ ADSENSE_PUBLISHER_ID: "ca-pub-XXXX", ADSENSE_SLOT_HOME: "1234567890" });
check("invalid publisher rejected, never guessed", badPub.configured === false && badPub.publisherId === "" && badPub.invalidReason.includes("not a valid"));
const badSlot = parseAdsConfig({ ADSENSE_PUBLISHER_ID: "ca-pub-1234567890123456", ADSENSE_SLOT_HOME: "abc" });
check("invalid slot rejected", badSlot.configured === false && badSlot.invalidReason.includes("slot"));
const good = parseAdsConfig({ ADSENSE_PUBLISHER_ID: "pub-1234567890123456", ADSENSE_SLOT_HOME: "1234567890" });
check("valid test config parses + normalises", good.configured === true && good.publisherId === "ca-pub-1234567890123456");
check("ads.txt generated from real id only",
  adsTxtBody(good) === "google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0\n");
check("template clearly marked placeholder", ADS_TXT_TEMPLATE.includes("Never publish a placeholder"));
const noConsent = parseAdsConfig({ ADS_REQUIRE_CONSENT: "0" });
check("consent gate configurable, default on", noConsent.requireConsent === false && empty.requireConsent === true);

/* --- Checkout permanently disabled --- */
const { config, checkoutConfigured } = await import("../lib/config.js");
check("checkout disabled despite legacy payment env",
  checkoutConfigured().ready === false && /free/i.test(checkoutConfigured().reason));
check("monetization mode free-ad-supported", config.monetization === "free-ad-supported");
check("indexing off by default", config.indexing === false);
const checkoutApi = await import("../../api/checkout/start.js");
const checkoutRes = await checkoutApi.POST(new Request("http://localhost/api/checkout/start", {
  method: "POST", headers: { "content-type": "application/json", origin: "http://localhost" }, body: "{}",
}));
const checkoutBody = await checkoutRes.json() as { ok: boolean; message: string };
check("checkout endpoint refuses, nothing to buy",
  checkoutRes.status === 410 && checkoutBody.ok === false && /nothing to buy/i.test(checkoutBody.message));

/* --- Anonymous full payloads via dispatch --- */
const { getDb } = await import("../lib/db.js");
const db = getDb();
for (const f of ["0001_init.sql", "0002_flop_fix.sql", "0003_security_fc31_38.sql", "0004_deep_qa_dec24.sql", "0005_tenants_vault_usage.sql"])
  await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", f), "utf8"));
const { dispatch } = await import("../lib/dispatch.js");
const anon = new Request("http://localhost/api/actions", { headers: { "x-forwarded-for": "203.0.113.9" } });

const home = await dispatch(db, anon, "getHome", {}) as {
  monetization: string; ads: { configured: boolean; publisherId: string };
};
check("getHome free-ad-supported, ads unconfigured, no publisher leaked",
  home.monetization === "free-ad-supported" && home.ads.configured === false && home.ads.publisherId === "");

const flagship = await dispatch(db, anon, "flagshipTeasers", {}) as {
  unlocked: boolean; templates: { draft?: { steps?: unknown[] }; agent?: { checklist?: unknown[]; guardrails?: unknown[] } }[];
};
check("flagship full for anonymous (draft + checklist)",
  flagship.unlocked && flagship.templates.length > 0 &&
  (flagship.templates[0]!.draft?.steps?.length ?? 0) > 0 &&
  ((flagship.templates[0]!.agent?.checklist?.length ?? flagship.templates[0]!.agent?.guardrails?.length ?? 0) > 0));

const premium = await dispatch(db, anon, "ownLibrary", { tab: "premium", query: "", industry: "", page: 1 }) as {
  locked: boolean; items: { draft?: { steps?: unknown[] }; agent?: unknown }[]; total: number;
};
check("premium library full for anonymous",
  premium.locked === false && premium.total === 10000 &&
  (premium.items[0]!.draft?.steps?.length ?? 0) > 0 && Boolean(premium.items[0]!.agent));

const agents = await dispatch(db, anon, "getAgents", {}) as {
  agents: { locked: boolean; guardrail?: string; setup?: string; does?: unknown[] }[];
};
check("all 12 agents full + unlocked for anonymous",
  agents.agents.length === 12 && agents.agents.every((a) => a.locked === false && Boolean(a.guardrail) && Boolean(a.setup) && (a.does?.length ?? 0) > 0));

const fix = await dispatch(db, anon, "analyzeBlueprint", {
  raw: JSON.stringify({ name: "t", steps: [{ kind: "trigger", name: "Start" }] }),
}) as { ok: boolean };
check("Fix Tools free for anonymous", fix.ok === true);

const llm = await dispatch(db, anon, "llmExport", { source: "library", workflowRef: "FC-PREM-00001" }) as {
  ok: boolean; locked: boolean; pack: unknown;
};
check("library LLM export free for anonymous", llm.ok === true && llm.locked === false && Boolean(llm.pack));

const saved = await dispatch(db, anon, "saveWorkflow", { workflowRef: "fc-gen-00001", title: "Test" }) as { ok: boolean; message: string };
check("anonymous save = local device, no login prompt", saved.ok && /this device/i.test(saved.message));

const describe = await dispatch(db, anon, "describeRecommend", {
  problem: "Remind dental patients about appointments on WhatsApp",
}) as { unlocked: boolean };
check("describe-to-build unlocked for anonymous", describe.unlocked === true);

/* --- Access + fair-use limits --- */
const { hasAccess } = await import("../lib/accounts.js");
check("hasAccess true for anonymous", hasAccess(null, null) === true);
const { PLAN_LIMITS } = await import("../lib/tenants.js");
const limitSets = Object.values(PLAN_LIMITS).map((l) => JSON.stringify(l));
check("fair-use limits equal across legacy plans", new Set(limitSets).size === 1);
const tenantsSrc = read("production/lib/tenants.ts");
check("limit messages never say upgrade", !/upgrade your|please upgrade|upgrade to (pro|a paid)/i.test(tenantsSrc));

/* --- SSR pages: free copy, labelled ads, no pricing/login --- */
const pages = await import("../lib/pages.js");
const free = pages.pricingPage();
check("free page: no plans/prices, explains ads",
  /Free for everyone/.test(free) && !/\$15|\$150|\$299/.test(free) && free.includes("Advertisement"));
check("free page schema price 0 only", free.includes('"price":"0"') && !free.includes('"price":"15"'));
for (const [name, html] of [
  ["workflows hub", pages.workflowsHub()],
  ["agents hub", pages.agentsHub()],
  ["help", pages.helpPage()],
  ["status", pages.statusPage()],
  ["demo", pages.demoPage()],
  ["fix tools", pages.fixToolsPage()],
  ["terms", pages.legalPage("terms")],
  ["privacy", pages.legalPage("privacy")],
  ["no payments", pages.legalPage("refund")],
] as [string, string][]) {
  check(`SSR ${name}: no Pro/Lifetime pricing`, !/Pro \$15|Lifetime Founding \$150|limited use/.test(html));
}
check("SSR pages carry labelled ad slots",
  pages.workflowsHub().includes('aria-label="Advertisement"') &&
  pages.agentsHub().includes('aria-label="Advertisement"') &&
  pages.helpPage().includes('aria-label="Advertisement"'));
check("privacy discloses ad consent", /only after you accept/i.test(pages.legalPage("privacy")));
check("acceptable use bans invalid ad clicks", /invalid ad clicks/i.test(pages.legalPage("acceptable-use")));
const first30 = pages.firstThirtyRoutes();
check("first-30 routes: no login", !first30.includes("/login"));
check("robots noindex by default", /Disallow: \//.test(pages.robotsTxt()));

/* --- ads.txt route --- */
const pageApi = await import("../../api/page.js");
const adsTxtRes = pageApi.GET(new Request("http://localhost/api/page?path=/ads.txt"));
check("ads.txt 404 unconfigured, no fake id",
  adsTxtRes.status === 404 && !(await adsTxtRes.text()).includes("pub-"));
const freeRes = pageApi.GET(new Request("http://localhost/api/page?path=/free"));
check("/free serves free page", freeRes.status === 200 && (await freeRes.text()).includes("Free for everyone"));

/* --- Client source: no paywall UX, no builder ads --- */
const app = read("client/src/App.tsx");
check("client nav: Why free, no Pricing/Log in buttons",
  app.includes("Why free?") && !/>Pricing</.test(app) && !/>Log in</.test(app));
check("client has labelled ad slots", app.includes("AdSlot"));
const builder = read("client/src/builder.tsx") + read("client/src/easyBuilder.tsx");
check("no ads in builder", !builder.includes("AdSlot"));
const myFlows = read("client/src/myFlows.tsx");
check("local My Flows export/import present",
  myFlows.includes("flowcheck-local-flows") && /export/i.test(myFlows) && /import/i.test(myFlows));
const ads = read("client/src/ads.tsx");
check("ad slot labelled + consent gated",
  ads.includes("Advertisement") && ads.includes("flowcheck-ad-consent"));
const envExample = read(".env.example");
check("env example documents ads, blank publisher",
  envExample.includes("ADSENSE_PUBLISHER_ID=\n") && envExample.includes("MONETIZATION_MODE=ads") &&
  !envExample.includes("PADDLE_API_KEY"));
check("ads.txt.example is template only", read("ads.txt.example").includes("do not publish"));

console.log(`\nfree-ads-dec25: ${pass} pass / ${fail} fail`);
if (fail > 0) process.exit(1);
