/* Server-rendered trust, free-product, hub and workflow pages plus SEO files.
   Monetization: free for everyone, no login, no subscription; revenue
   is clearly labelled advertising (AdSense once configured).
   Every own workflow has a public page route: 20,000 normal + 10,000
   premium + 100 flagship = 30,100 pages, generated from workflow data.
   NOINDEX IS THE DEFAULT: while SEO_INDEXING is not "on" (with SITE_URL
   set), every page carries meta robots noindex, robots.txt disallows
   everything, and sitemaps are empty. Indexing releases in fast batches
   (SEO_INDEX_BATCH: 100 default once indexing is on, then 300, 1000,
   3000, 10000, all; start at 100-300 pages, because the 30,000
   generated workflows repeat limited business/problem combinations
   and indexing them all at once risks scaled thin content): flagship
   first, then premium by quality, then normal by quality. Only pages
   inside the current batch are indexable; the rest stay noindex,follow
   but reachable. Standard workflow pages are free in full; premium pages are locked teasers; the builder and
   library serve the complete blueprint and agent with no login. */

import { generatedAt, generatedRankMeta, type GeneratedBlueprint } from "../../server/src/ownGenerated.js";
import { AGENTS, INDUSTRIES, LIBRARY } from "../../server/src/ownLibrary.js";
import { config } from "./config.js";
import type { AdPlacement } from "../../server/src/monetization.js";

export type SeoOpts = { indexing: boolean; siteUrl: string; batch: number };
export const seoOpts = (): SeoOpts => ({ indexing: config.indexing, siteUrl: config.siteUrl, batch: config.indexBatch });
const live = (o: SeoOpts): boolean => o.indexing && o.siteUrl !== "" && o.batch > 0;

export const esc = (v: string): string =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const slugify = (v: string): string => v.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const flagshipPath = (id: string): string => `/workflows/${id}`;
export const generatedPath = (g: GeneratedBlueprint): string => `/workflows/${g.id.toLowerCase()}`;
export const TOTAL_PAGES = 30100;
/* Free-product copy: there is no checkout, plan or price anywhere.
 *  Ads are the only monetization, configured by environment. */
export const freeCopy = (): string =>
  "20,000 standard workflows are free with no login. Premium is $20 for 10,000 premium workflows, 100 flagship templates and 12 agents; payment method coming shortly. The free site is supported by clearly labelled advertising.";
/* Backwards-compatible aliases for older imports/tests. */
export const checkoutCopy = freeCopy;
export const checkoutJoinCopy = (): string =>
  "Everything is free with no login. See <a href=\"/pricing\">why FlowCheck is free</a>.";

/** Clearly labelled ad slot for server-rendered pages. Reserves space,
 *  never disguised as content or a download. Real AdSense fills it only
 *  when a publisher/slot are configured AND the visitor accepted ad
 *  cookies (see the consent script in the shell); until then it is an
 *  honest placeholder and no ad script loads. */
export function adSlotHtml(placement: AdPlacement): string {
  const ads = config.ads;
  if (!ads.enabled) return "";
  const slot = ads.slots[placement];
  const live = ads.configured && slot !== "";
  const inner = live
    ? `<ins class="adsbygoogle" style="display:block" data-ad-client="${esc(ads.publisherId)}" data-ad-slot="${esc(slot)}" data-ad-format="auto" data-full-width-responsive="true"></ins>`
    : `<p style="margin:0">Ad space</p>`;
  return `<aside aria-label="Advertisement" class="adslot"><p class="adlabel">Advertisement</p><div class="adbox">${inner}</div></aside>`;
}

/** Consent gate for SSR pages: banner + lazy AdSense load only after
 *  acceptance. Emitted only when real ads are configured. */
function adConsentScript(): string {
  const ads = config.ads;
  if (!ads.configured || !ads.enabled) return "";
  const publisher = JSON.stringify(ads.publisherId);
  const requireConsent = ads.requireConsent ? "true" : "false";
  return `<script>(function(){var KEY="flowcheck-ad-consent";function consent(){try{return localStorage.getItem(KEY)}catch(e){return null}}function loadAds(){if(window.__fcAdsLoaded)return;window.__fcAdsLoaded=1;var sc=document.createElement("script");sc.async=true;sc.crossOrigin="anonymous";sc.src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client="+encodeURIComponent(${publisher});sc.onload=function(){document.querySelectorAll("ins.adsbygoogle").forEach(function(){try{(window.adsbygoogle=window.adsbygoogle||[]).push({})}catch(e){}})};document.head.appendChild(sc)}function banner(){if(document.getElementById("fc-consent"))return;var d=document.createElement("div");d.id="fc-consent";d.setAttribute("role","dialog");d.setAttribute("aria-label","Ad cookie choice");d.style.cssText="position:fixed;left:0;right:0;bottom:0;z-index:50;background:#fff;color:#1a1a20;border-top:1px solid #ddd9d2;padding:16px;font-family:system-ui,sans-serif";d.innerHTML='<p style="margin:0 0 6px;font-weight:800">Ads keep FlowCheck free</p><p style="margin:0 0 10px;font-size:14px">FlowCheck has no login and no subscription. If you accept, Google AdSense may set cookies to show and measure ads. If you reject, no ad script loads and everything stays free either way. <a href="/privacy">Privacy policy</a></p><button id="fc-accept" style="min-height:48px;padding:10px 20px;margin-right:8px;font-weight:700">Accept ad cookies</button><button id="fc-reject" style="min-height:48px;padding:10px 20px;font-weight:700">Reject</button>';document.body.appendChild(d);document.getElementById("fc-accept").onclick=function(){try{localStorage.setItem(KEY,"accepted")}catch(e){}d.remove();loadAds()};document.getElementById("fc-reject").onclick=function(){try{localStorage.setItem(KEY,"rejected")}catch(e){}d.remove()}}window.__fcAdChoices=function(){try{localStorage.removeItem(KEY)}catch(e){}banner()};if(!${requireConsent}||consent()==="accepted"){loadAds()}else if(consent()===null){banner()}})();</script>`;
}


/* Deterministic batch ranking, built once per process: flagship in
   library order, then premium, then normal, each by completeness score
   (steps, checklist, agent fields, plain length), ties by index. */
type Ranked = { slug: string; tier: "flagship" | "premium" | "normal"; title: string; industry: string };
let rankedCache: Ranked[] | null = null;
let rankBySlug: Map<string, number> | null = null;
export function rankedPages(): Ranked[] {
  if (rankedCache) return rankedCache;
  /* Lightweight metadata only (overnight QA 25 Dec): building all
     30,000 full blueprints made the first hub/sitemap request ~2s. */
  const premium: { meta: ReturnType<typeof generatedRankMeta>; index: number }[] = [];
  const normal: { meta: ReturnType<typeof generatedRankMeta>; index: number }[] = [];
  for (let i = 0; i < 30000; i++) {
    const meta = generatedRankMeta(i);
    (meta.tier === "premium" ? premium : normal).push({ meta, index: i });
  }
  const byScore = (a: typeof premium[number], b: typeof premium[number]): number =>
    b.meta.score - a.meta.score || a.index - b.index;
  premium.sort(byScore); normal.sort(byScore);
  rankedCache = [
    ...LIBRARY.map((t) => ({ slug: t.id, tier: "flagship" as const, title: t.label, industry: t.industry })),
    ...premium.map(({ meta }) => ({ slug: meta.id.toLowerCase(), tier: "premium" as const, title: meta.title, industry: meta.industry })),
    ...normal.map(({ meta }) => ({ slug: meta.id.toLowerCase(), tier: "normal" as const, title: meta.title, industry: meta.industry })),
  ];
  rankBySlug = new Map(rankedCache.map((r, i) => [r.slug, i]));
  return rankedCache;
}
export function pageRank(slug: string): number {
  rankedPages();
  return rankBySlug?.get(slug) ?? -1;
}
export function inBatch(slug: string, batch: number): boolean {
  const rank = pageRank(slug);
  return rank >= 0 && rank < batch;
}
export function batchCounts(batch: number): { flagship: number; premium: number; normal: number; total: number } {
  /* Negative/NaN batch sliced from the end (overnight QA 25 Dec). */
  const safeBatch = Number.isFinite(batch) ? Math.min(TOTAL_PAGES, Math.max(0, Math.floor(batch))) : 0;
  const slice = rankedPages().slice(0, safeBatch);
  return {
    flagship: slice.filter((r) => r.tier === "flagship").length,
    premium: slice.filter((r) => r.tier === "premium").length,
    normal: slice.filter((r) => r.tier === "normal").length,
    total: slice.length,
  };
}

/** First-30 launch routes: core pages, industry hubs with real flagship
 *  content, and agent pages. Workflow batch pages join via sitemaps. */
export function firstThirtyRoutes(): string[] {
  const core = ["/", "/pricing", "/workflows", "/agents", "/builder", "/tools", "/help",
    "/terms", "/privacy", "/refund", "/acceptable-use", "/support"];
  const hubs = INDUSTRIES.slice(0, 12).map((i) => `/industries/${slugify(i)}`);
  const agents = AGENTS.slice(0, 6).map((a) => `/agents/${a.id}`);
  return [...core, ...hubs, ...agents].slice(0, 30);
}

function shell(title: string, description: string, path: string, body: string, indexable: boolean, schema?: unknown, opts: SeoOpts = seoOpts()): string {
  const index = live(opts) && indexable;
  const canonical = index ? `<link rel="canonical" href="${opts.siteUrl}${path}" />` : "";
  const robots = index ? "index, follow" : live(opts) ? "noindex, follow" : "noindex, nofollow";
  const ld = schema ? `<script type="application/ld+json">${JSON.stringify(schema).replace(/</g, "\\u003c")}</script>` : "";
  const support = config.supportEmail
    ? `<a href="mailto:${esc(config.supportEmail)}">${esc(config.supportEmail)}</a>`
    : `no support mailbox is configured yet; <a href="/help">send a support ticket</a> and it will be stored and answered before launch`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="robots" content="${robots}" />
<title>${esc(title)} · FlowCheck</title>
<meta name="description" content="${esc(description)}" />
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%231a1a20'/%3E%3Cpath d='M18 34l10 10 18-22' stroke='%23d92d57' stroke-width='8' fill='none' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E" />
${canonical}${ld}
<style>body{font-family:system-ui,sans-serif;margin:0;background:#f4f3f1;color:#1a1a20;line-height:1.6;overflow-x:clip;overflow-wrap:break-word;-webkit-text-size-adjust:100%}
main{max-width:760px;margin:0 auto;padding:24px 16px 64px}h1{line-height:1.15;font-size:32px}a{color:#c2244e}
nav,footer{max-width:760px;margin:0 auto;padding:8px 16px;font-size:15px}
nav{display:flex;flex-wrap:wrap;gap:4px}nav a,footer a{display:inline-flex;align-items:center;min-height:48px;padding:0 10px;font-weight:600}
.card{background:#fff;border:1px solid #ddd9d2;border-radius:14px;padding:20px;margin:16px 0}.adslot{border:1px dashed #ddd9d2;border-radius:14px;padding:12px 16px;margin:28px 0;text-align:center;background:#f8f7f5}.adlabel{font-size:10px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#62606b;margin:0}.adbox{min-height:96px;display:flex;align-items:center;justify-content:center;color:#62606b;font-size:14px}
.price{font-size:28px;font-weight:800}li{margin:6px 0}img{max-width:100%}table{display:block;overflow-x:auto}
@media (prefers-color-scheme:dark){body{background:#131318;color:#e8e6e3}.card{background:#1c1c22;border-color:#2e2e37}a{color:#f06a8c}.adslot{background:#23232b;border-color:#2e2e37}}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}</style></head>
<body><nav><a href="/">FlowCheck</a><a href="/workflows">Workflows</a><a href="/agents">AI Agents</a><a href="/builder">Create free</a><a href="/pricing">Why free?</a><a href="/help">Help</a></nav>
<main>${body}</main>
<footer><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/refund">No payments</a><a href="/acceptable-use">Acceptable use</a><a href="/support">Support</a>
<p>FlowCheck own workflows: 20,000 normal, 10,000 premium, 100 flagship, 30,100 in total, each with its own agent blueprint. Free for everyone, no login, supported by labelled advertising. Copyright © 2026 Abdul Wali Qureshi. All rights reserved. FlowCheck software is available for sale / commercial license; contact owner Abdul Wali Qureshi through <a href="/support">Support</a>. Support: ${support}.</p></footer>${adConsentScript()}
</body></html>`;
}

export const supportLine = (email: string = config.supportEmail): string => email
  ? `Email <a href="mailto:${esc(email)}">${esc(email)}</a> and we reply within 2 business days. You can also send a <a href="/help">support ticket</a>.`
  : "No support mailbox is configured yet, so no address is invented here. Send a <a href=\"/help\">support ticket</a> instead: tickets are stored until a mailbox is connected.";

export function pricingPage(opts: SeoOpts = seoOpts()): string {
  /* The old /pricing address now explains the free, ad-supported
     model. There are no plans, prices or checkout to show. */
  const schema = {
    "@context": "https://schema.org", "@type": "SoftwareApplication", name: "FlowCheck",
    applicationCategory: "BusinessApplication",
    offers: [{ "@type": "Offer", name: "Free", price: "0", priceCurrency: "USD" }],
  };
  return shell("Why FlowCheck is free", "FlowCheck is free for everyone: no login, no subscription. All 30,100 workflows, 12 AI agents, builder, Fix Tools and LLM exports, supported by labelled advertising.", "/pricing", `
<h1>20,000 workflows free. Premium $20 coming shortly.</h1><div class="card"><strong>FlowCheck software is available for sale / commercial license.</strong> Contact owner Abdul Wali Qureshi through <a href="/support">Support</a>. The hosted website remains free to use for your own workflows; sale or commercial licensing is for the software itself and requires a paid written agreement.</div>
<p>FlowCheck used to be planned as a paid product. That plan is gone. People can come, make workflows for free, download them and use every agent and tool without creating an account. The website is monetized with clearly labelled advertising instead of subscriptions.</p>
<p>Every workflow is a FlowCheck original: 20,000 normal, 10,000 premium and 100 flagship hand-designed templates, each with its own agent blueprint, plus 12 AI agents, Fix Tools and the Setup Assistant. 20,000 standard workflows are free; premium, flagship and agents are $20 Premium, payment method coming shortly.</p>
<div class="card"><h2>Everything included, $0</h2><ul>
<li>All 30,100 workflows with full downloads and agent blueprints</li>
<li>All 12 AI agents with guardrails, demos and Setup Assistant</li>
<li>Easy and Advanced builder, drafts saved in your browser</li>
<li>Fix Tools: checker, secret cleaner, silent-failure check, error decoder</li>
<li>Use with any LLM: MCP, OpenAI, Anthropic, Gemini, REST/OpenAPI, prompt pack</li>
<li>My Flows on this device with export and import</li></ul>
<p><a href="/builder">Create your workflow free</a> · <a href="/workflows">Browse the library</a> · <a href="/agents">See the 12 agents</a></p></div>
${adSlotHtml("blog")}
<h2>How the ads work, honestly</h2>
<p><strong>Labelled:</strong> every ad slot says "Advertisement". Nothing paid is disguised as a workflow, download or recommendation. <strong>Consent first:</strong> when real ads are connected, Google AdSense cookies load only after you accept; rejecting keeps everything free and loads no ad script. <strong>Not in the builder:</strong> no ads on the builder canvas, in downloads, or between you and a button you meant to tap. <strong>Fair use:</strong> rate limits protect the free service from abuse; they are not a paywall and there is nothing to upgrade to.</p>
<p><strong>Runner, honestly labelled:</strong> the Runner (queue, retries, duplicate protection, pause, approval, spend cap, run history) is local/mock tested with sample data; live running with real accounts is not tested yet. Nothing sends for real until you connect your own Gmail, Sheets, WhatsApp, Slack, Telegram or API accounts, pass a sample test and switch a flow on. Message or AI usage from accounts you connect is billed by those providers; FlowCheck itself is $0.</p>
<h2>What FlowCheck does and does not do</h2>
<p><strong>Does:</strong> original workflow and agent blueprints, step-by-step Setup Assistant, sample-data test mode, Fix Tools, monthly flagship drops and day 2 / day 7 / day 30 success checks.</p>
<p><strong>Does not:</strong> claim live running yet (mock tested; live sending with real accounts is untested), act as a phone service, invent your prices or availability, or promise revenue, ratings or results. No fake testimonials, users or counters.</p>
<p>See the <a href="/help">help center</a>, <a href="/status">status and known limits</a>, <a href="/privacy">privacy policy</a> and <a href="/terms">terms</a>.</p>`, true, schema, opts);
}

export function legalPage(kind: "terms" | "privacy" | "refund" | "acceptable-use" | "support", opts: SeoOpts = seoOpts()): string {
  const pages: Record<string, { title: string; body: string }> = {
    terms: { title: "Terms of service", body: `
<h1>Terms of service</h1><p>FlowCheck is free for everyone, with no login and no subscription. It provides original workflow blueprints, agent blueprints, a builder, Fix Tools and a step-by-step Setup Assistant. The Runner is local/mock tested and live running with real accounts is not tested yet; live runs require your own app accounts connected, sample-data testing, then activation by you. You are responsible for messages your connected accounts send.</p>
<h2>Pricing</h2><p>20,000 standard workflows are free with downloads, Fix Tools, the Setup Assistant and LLM exports for free workflows. Premium is $20 and will unlock 10,000 premium workflows, 100 flagship templates and all 12 agents when the payment method is added shortly; no checkout is available yet. The free site is supported by clearly labelled advertising. Fair-use rate limits protect the service from abuse. Saved workflows live in your browser unless you export them; clearing browser data removes them. Message or AI usage from accounts you connect is billed by those providers.</p>
<h2>Ownership and paid license</h2><p>FlowCheck code, content, design, workflow library and brand belong to Abdul Wali Qureshi. All rights reserved. Using this free hosted website lets you make and use your own workflows; it does not give you ownership of FlowCheck. Any company, industry, commercial, hosting, redistribution, resale or white-label use of the FlowCheck software requires a paid written license from Abdul Wali Qureshi first.</p>
<h2>Your responsibilities</h2><p>Keep credentials and API keys out of blueprint files. Get consent before messaging customers and follow the <a href="/acceptable-use">acceptable use policy</a> and the rules of every app you connect. Review agent wording and facts before anything sends.</p>
<h2>Availability and liability</h2><p>The service is provided as-is, free of charge. To the extent the law allows, liability is limited accordingly. Export your workflows regularly so you always hold your own copies.</p>
<p>Questions: ${supportLine()}</p>` },
    privacy: { title: "Privacy policy", body: `
<h1>Privacy policy</h1><p>No account is needed to use FlowCheck. Builder drafts, saved workflows, checklist state and your ad-consent choice are stored in your browser on your device. If you send a support ticket or join the optional updates list, we store the email and message you sent. Privacy-light usage counts use a random anonymous browser id and short labels only, never message content or credentials. IP-based rate-limit records are kept for abuse prevention.</p>
<h2>Advertising and cookies</h2><p>When real ads are connected, Google AdSense may set cookies to show and measure ads, but only after you accept in the consent banner. If you reject, no ad script loads and everything stays free. Ads are always labelled "Advertisement" and never appear inside the builder. We do not sell personal data. You can change your ad choice any time from the consent banner controls in the app footer ("Ad choices").</p>
<h2>What we do not do</h2><p>Blueprints you check with Fix Tools are sent to the server only to return findings and are not stored as account content; the secret scanner runs in your browser. Workflow blueprints contain placeholders, never your credentials; do not paste secrets into them.</p>
<h2>Optional AI helper</h2><p>The Gemini AI helper is off by default and server-side only. If you opt in, redacted text may be sent to Google's free-tier Gemini API, which may use free-tier content to improve its products and may be human-reviewed. Secrets are always removed and personal details removed by default.</p>
<h2>Your rights</h2><p>Your local data is yours: export or delete saved workflows in My Flows, and clear browser storage to remove drafts and consent choices. For support tickets or updates-list rows, ask us: ${supportLine()}</p>` },
    refund: { title: "No payments", body: `
<h1>No payments</h1><p>Premium is $20, but the payment method will be added shortly. No checkout is available yet, no card details are taken, and no payment can be made today, so there is nothing to refund or cancel yet. ${supportLine()}</p>
<p>The site is supported by clearly labelled advertising. The only costs you may ever see are from providers you connect yourself, such as WhatsApp, email or your own LLM API key, billed by them directly.</p>
<p>If any page ever asks you to pay for FlowCheck access, it is not us. Tell us through support so we can warn others.</p>` },
    "acceptable-use": { title: "Acceptable use", body: `
<h1>Acceptable use policy</h1><p>Use FlowCheck blueprints only for lawful business automation with consent. You must not:</p>
<ul><li>Send spam, unsolicited bulk messages, or messages to people who opted out</li>
<li>Impersonate another business or person, or send deceptive content</li>
<li>Put passwords, card numbers or API keys into blueprint files or agent prompts</li>
<li>Scrape the library in bulk, hammer the free service, or republish the library as your own product</li>
<li>Use agent blueprints to give medical, legal or financial advice without a qualified human</li>
<li>Break the terms of any app or messaging platform you connect</li>
<li>Click ads on this site to "support" it: invalid ad clicks break advertiser rules and can get the site banned from advertising</li></ul>
<p>Report misuse: ${supportLine()}</p>` },
    support: { title: "Support", body: `
<h1>Support</h1><p>${supportLine()}</p>
<p>FlowCheck is free with no login, so support never needs your password, card or account details. Setup help is built in and free: every workflow carries its own agent blueprint and checklist, plus the step-by-step Setup Assistant and Fix Tools. Never send passwords, card numbers or API keys to support.</p>` },
  };
  const p = pages[kind]!;
  return shell(p.title, `FlowCheck ${p.title.toLowerCase()}.`, `/${kind}`, p.body, true, undefined, opts);
}

/* Hubs link only to the current indexable batch for SEO crawl; the
   in-app library still searches all 30,100 workflows. */
function batchLinks(opts: SeoOpts, industry?: string, limit = 100): string {
  const slice = rankedPages().slice(0, live(opts) ? opts.batch : 0)
    .filter((r) => !industry || r.industry === industry).slice(0, limit);
  if (!slice.length)
    return `<p>Browse and search all 30,100 workflows inside <a href="/">FlowCheck</a>. Public workflow pages open for indexing in batches after launch.</p>`;
  return `<ul>${slice.map((r) => `<li><a href="/workflows/${r.slug}">${esc(r.title)}</a> · ${esc(r.industry)} · ${r.tier}</li>`).join("")}</ul>`;
}

export function workflowsHub(opts: SeoOpts = seoOpts()): string {
  const hubs = INDUSTRIES.map((i) => `<li><a href="/industries/${slugify(i)}">${esc(i)} workflows</a></li>`).join("");
  return shell("Workflow library", "30,100 FlowCheck own workflows: 20,000 normal, 10,000 premium, 100 flagship, each with its own agent blueprint.", "/workflows", `
<h1>Workflow library</h1>
<p>30,100 FlowCheck own workflows: 20,000 standard free in full with no login, plus 10,000 premium and 100 flagship templates locked in Premium for $20. Payment method coming shortly; no checkout yet.</p>${adSlotHtml("library")}
<h2>Industries</h2><ul>${hubs}</ul>
<h2>Variations worth trying</h2>
<p>Once the basic workflow runs cleanly for a week, variations earn their keep. Add a condition step so only high-value or urgent cases alert the team immediately while routine ones batch into a daily summary. Add a wait step with a stop condition so follow-ups only reach people who have not replied. Mirror the outcome into a second log for reporting, or route angry and refund-related replies to a named team member instead of the agent. Change one thing at a time and read the outcome log after each change; if replies or completions drop, revert that single change rather than rebuilding the flow. Premium blueprints already include the data check, agent decision, human approval and failure alert steps these variations build on.</p>
<h2>Measuring results</h2>
<p>Judge each workflow on outcomes: replies, bookings, payments or tickets resolved, plus minutes saved against the manual version. Estimated setup and time-saved figures are estimates only, depend on volume and follow-through, and no result is promised. If the first step fires but the second rarely completes, the field mapping between them is usually wrong; if both complete but customers do not reply, shorten the message and check the send time before adding more follow-ups.</p>
<p>Start with one workflow, prove it for two weeks against its outcome log, then add the next job. The workflow pages list steps, fields, agent summaries, failure modes and setup checklists, and the in-app library searches all 30,100 own workflows by problem, industry and channel. Keep consent, template approval and opt-out handling current for every customer channel, because a technically perfect flow still fails if customers never agreed to hear from you. Review the pair monthly against the outcome log, retire steps nobody reads, and keep one named owner responsible for approving wording, checking failures and deciding when the workflow earns wider use.</p>
<h2>Workflow pages</h2>${batchLinks(opts)}`, true, undefined, opts);
}

export function industryHub(slug: string, opts: SeoOpts = seoOpts()): string | null {
  const industry = INDUSTRIES.find((i) => slugify(i) === slug);
  if (!industry) return null;
  const flagships = LIBRARY.filter((t) => t.industry === industry);
  const agent = AGENTS.find((a) => a.industry === industry);
  const jobs = flagships.map((t) => `<li><strong>${esc(t.label)}.</strong> ${esc(t.plain)} About ${t.minutes} minutes to set up, with ${esc(t.agent.name)} handling replies inside guardrails you approve.</li>`).join("");
  return shell(`${industry} workflows`, `FlowCheck own workflows for ${industry}, each with its own agent blueprint.`, `/industries/${slug}`, `
<h1>${esc(industry)} workflows</h1>
<p>FlowCheck own workflows for ${esc(industry)}: flagship hand-designed templates, premium blueprints with data checks, agent decision steps, human approval and failure alerts, and normal blueprints. Standard tier is free in full; premium and flagship are $20 Premium, payment method coming shortly. Every workflow includes its own agent blueprint with a prompt summary, tools, memory fields, decision rules, approval points, guardrails, escalation path and setup checklist, so a ${esc(industry.toLowerCase())} team can connect its own accounts, test with dummy data and activate without building logic from scratch.</p>
<h2>Flagship jobs for ${esc(industry)}</h2><ul>${jobs}</ul>
<h2>How to pick your first workflow</h2>
<p>Start with the job your team repeats most often and dreads most: the reminder, the chase, the confirmation or the follow-up that slips when the day gets busy. One workflow, one business problem, one measurable outcome beats automating everything at once. Check the trigger first: if the job starts from a booking, a form, a payment or a schedule, the blueprint already names that trigger and the fields it needs. Then check the channel your customers actually answer on, because a perfect message on the wrong channel still gets ignored. Finally read the failure modes on the workflow page and test them before activation: missing data, opt-out, a simulated send failure and a customer who replies angry. The Setup Assistant turns each template into a guided checklist, and Pro includes it with every unlock.</p>
${agent ? `<h2>Agent for ${esc(industry)}</h2><p><a href="/agents/${agent.id}">${esc(agent.name)}</a>: ${esc(agent.problem)} It ${agent.does.map((d) => esc(d.toLowerCase())).join("; ")}. Channels: ${esc(agent.channels)}. Setup: ${esc(agent.setup.toLowerCase())}. Guardrail: ${esc(agent.guardrail)} Pro and Lifetime include one agent of your choice, so this agent can be your included agent while the workflow agents inside each blueprint stay part of their templates.</p>` : ""}
${adSlotHtml("blog")}<h2>Free for ${esc(industry)} teams</h2>
<p>20,000 standard workflows are free with full downloads, plus the builder, Fix Tools and Setup Assistant, with no login. Premium is $20 for 10,000 premium workflows, 100 flagship templates and all 12 agents; payment method coming shortly. The free site is supported by clearly labelled advertising; see <a href="/pricing">pricing</a>.</p>
<h2>Common ${esc(industry)} problems in the library</h2>
<p>${rankedPages().filter((r) => r.industry === industry).slice(0, 6).map((r) => esc(r.title)).join("; ")}. Each of these has its own page with steps, fields, agent summary, setup checklist, failure modes and questions, and each stays reachable inside FlowCheck even before its indexing batch opens. Search the in-app library by problem, channel or business type to find the closest match, then open it in the builder and shape the wording to your team before connecting real accounts.</p>
<h2>Questions from ${esc(industry)} teams</h2>
<p><strong>Do these workflows run inside FlowCheck?</strong><br />No. FlowCheck provides blueprints and agent setup templates; you connect your own app accounts, test with dummy data and activate. Credentials and API keys stay in your accounts and never belong in a blueprint file.</p>
<p><strong>What should we automate first?</strong><br />The repeated job with a clear trigger and a measurable outcome: replies, bookings, payments chased or no-shows avoided. Prove one workflow for two weeks, read its outcome log, then add the next. Estimated setup times are estimates only and no result is promised.</p>
<h2>Workflow pages</h2>${batchLinks(opts, industry)}`, true, undefined, opts);
}

export function agentsHub(opts: SeoOpts = seoOpts()): string {
  const items = AGENTS.map((a) => `<li><a href="/agents/${a.id}">${esc(a.name)}</a> · ${esc(a.industry)} · ${esc(a.problem)}</li>`).join("");
  return shell("AI agents", "12 original FlowCheck AI agents, Premium $20, payment method coming shortly.", "/agents", `
<h1>12 AI agents, Premium $20</h1><p>All 12 agents are locked in Premium for $20. Payment method coming shortly; no checkout is available yet. The Setup Assistant remains free. Agent blueprints are setup templates for your own accounts, not hosted running agents.</p>${adSlotHtml("agents")}<ul>${items}</ul>`, true, undefined, opts);
}

export function agentPage(id: string, opts: SeoOpts = seoOpts()): string | null {
  const a = AGENTS.find((x) => x.id === id);
  if (!a) return null;
  const flagships = LIBRARY.filter((t) => t.industry === a.industry);
  return shell(a.name, a.problem, `/agents/${id}`, `
<h1>${esc(a.name)}</h1><p>${esc(a.problem)}</p>
<h2>What it does</h2><ul>${a.does.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>
<p>Channels: ${esc(a.channels)}. Setup: ${esc(a.setup)}. Guardrail: ${esc(a.guardrail)}</p>
<h2>How setup works</h2>
<p>The ${esc(a.name)} is an agent blueprint, a setup template you connect to your own accounts, not a separately hosted running agent. Setup starts with your facts sheet: prices, hours, policies and the exact wording you approve, because the agent only quotes what you gave it and never invents availability, prices or outcomes. Next you connect the channels above, fill the fields each step asks for, and set the human approval points for sensitive, refund or complaint replies. Then test with dummy data: a normal enquiry, a question the facts sheet cannot answer, an angry customer and a simulated send failure. Read every reply before activation, launch to a small group first, and review escalations daily during the first week.</p>
<h2>Guardrails and escalation</h2>
<p>${esc(a.guardrail)} Decision rules keep it narrow: start only on the workflow trigger, stop if the job is already handled or the customer opted out, and ask one short question when information is missing instead of guessing. Memory fields track the customer name, contact detail, last message time, outcome and do-not-contact flag so nobody is messaged twice. When the agent is unsure twice, or the case is sensitive, it hands over to a named team member with the conversation summary attached. Credentials and API keys stay in your connected accounts and never belong in a blueprint file.</p>
<h2>Workflows that pair with this agent</h2>
<ul>${flagships.map((t) => `<li><strong>${esc(t.label)}.</strong> ${esc(t.plain)}</li>`).join("")}</ul>
<p>Every workflow in the library also carries its own agent blueprint. This agent is different: it is one of the 12 original FlowCheck agents, and all 12 are locked in Premium for $20; payment method coming shortly. The Setup Assistant remains free.</p>
<h2>A day with this agent</h2>
<p>Morning starts with the outcome log: what arrived overnight, what the agent answered from approved facts, and what it escalated because the facts sheet had no safe answer. Your team works the escalations first, since those are the customers already waiting on a human. During the day the agent keeps first replies fast and consistent while staff handle judgement calls, refunds and anything sensitive. In the evening, check replies received, jobs completed and escalations raised against the week before activation. If the same unanswered question keeps escalating, add the answer to the facts sheet; that single habit improves the agent more than any prompt tweak. If replies feel robotic, shorten the approved wording before touching decision rules, and keep the guardrail exactly as strict as it started.</p>
<h2>Questions</h2>
<p><strong>Does FlowCheck host this agent?</strong><br />The agent step runs in the Runner with approval on sensitive replies. Live channels need your own accounts connected in production, and message or AI usage fees from your providers may apply.</p>
<p><strong>Can I use more than one agent?</strong><br />All 12 agents are part of Premium for $20. Payment method coming shortly; no checkout is available yet.</p>
<p>Pair this agent with one flagship workflow first, prove it for two weeks, then widen. The related workflow pages above show steps, fields, failure modes and setup checklists for each job, and the in-app library searches all 30,100 own workflows by problem, industry and channel. Keep the facts sheet current as prices, hours and policies change, because the agent answers only from what you approved there.</p>
<p><strong>Honest label:</strong> this is an agent setup blueprint, not a hosted running agent and not a hosted AI receptionist or phone service. You connect your own channels, numbers, calendar and facts sheet; sensitive cases go to a human.</p>
<p>Free in full, like every FlowCheck agent. <a href="/pricing">Pricing: free standard, Premium $20</a></p>
<p>Start with one agent and one repeated job, approve its facts and wording, test with dummy data, and read the outcome log daily during the first week before widening it to every customer.</p>${adSlotHtml("agents")}`, true, undefined, opts);
}

/* One record per workflow page, whitelisted fields only. This is what
   the quality gate validates for all 30,100 pages; premium/flagship
   records never carry draft JSON, field values or the agent prompt. */
export type PageRecord = {
  slug: string; tier: "flagship" | "premium" | "normal"; title: string; meta: string;
  industry: string; intro: string; steps: { name: string; kind: string; fields: string[] }[];
  agentName: string; agentRole: string; agentGoal: string; setupMinutes: number;
  checklistSummary: string[]; failureModes: string[]; faq: { q: string; a: string }[];
  related: string[]; agentTools: string[]; decisionRules: string[]; approvalPoints: string[];
  guardrails: string[]; memoryFields: string[]; security: string; costNote: string;
};

const FAILURE_BY_KIND: Record<string, string> = {
  webhook: "Trigger payload missing a required field: check the incoming data before the send step runs.",
  schedule: "Run missed or doubled: log every run so a retry never sends twice.",
  whatsapp: "Message not delivered or no consent: confirm opt-in and template approval first.",
  email: "Email bounced or landed in spam: verify sender domain and the recipient address.",
  sheets: "Log row written twice: check the outcome log before retrying.",
  calendar: "Double booking: re-check availability immediately before confirming.",
  slack: "Alert channel wrong or muted: test the failure alert with dummy data.",
  telegram: "Bot not in the group or chat id wrong: send a test alert first.",
  wait: "Follow-up sent after the customer already replied: add a stop condition.",
  if: "Condition matched the wrong cases: test missing-data and opt-out paths.",
  ai: "Agent unsure or facts missing: route to a human instead of guessing.",
  set: "Context field empty: stop and ask for the missing detail.",
};

function relatedSlugs(slug: string, industry: string): string[] {
  const ranked = rankedPages();
  const same = ranked.filter((r) => r.industry === industry && r.slug !== slug);
  const picks: string[] = [];
  const start = Math.max(0, pageRank(slug)) % Math.max(1, same.length);
  for (let i = 0; picks.length < 4 && i < same.length; i++) {
    const r = same[(start + i * 7) % same.length]!;
    if (!picks.includes(r.slug)) picks.push(r.slug);
  }
  return picks;
}

export function pageRecord(slug: string): PageRecord | null {
  const flagship = LIBRARY.find((t) => t.id === slug);
  if (flagship) {
    return {
      slug, tier: "flagship", title: flagship.label,
      meta: `${flagship.plain} Flagship FlowCheck template with its own agent blueprint, about ${flagship.minutes} minutes to set up.`,
      industry: flagship.industry,
      intro: `${flagship.plain} This flagship template is hand-designed for ${flagship.industry} teams and ships with its own agent blueprint, ${flagship.agent.name}, so replies stay consistent and sensitive cases reach a human. Setup takes about ${flagship.minutes} minutes: connect your own accounts, approve the wording and facts, test with dummy data, then activate and monitor the first week.`,
      steps: flagship.draft.steps.map((st) => ({ name: st.name, kind: st.kind, fields: Object.keys(st.fields) })),
      agentName: flagship.agent.name, agentRole: flagship.agent.role, agentGoal: flagship.agent.goal,
      setupMinutes: flagship.minutes,
      checklistSummary: flagship.agent.setupSteps,
      failureModes: [...new Set(flagship.draft.steps.map((st) => FAILURE_BY_KIND[st.kind] ?? "Step failed silently: add an outcome log and a failure alert."))],
      faq: [
        { q: `How long does ${flagship.label.toLowerCase()} take to set up?`, a: `About ${flagship.minutes} minutes with the Setup Assistant checklist, mostly connecting accounts and approving wording.` },
        { q: "Does FlowCheck run this workflow for me?", a: "No. FlowCheck gives you the blueprint and agent setup; you connect your own app accounts and activate it. Credentials never belong in a blueprint file." },
        { q: "Is this template free?", a: "20,000 standard workflows are free with no login. This premium/flagship content and all 12 agents are locked in Premium for $20; payment method coming shortly, no checkout yet." },
      ],
      related: relatedSlugs(slug, flagship.industry),
      agentTools: flagship.agent.tools, decisionRules: flagship.agent.decisionRules,
      approvalPoints: flagship.agent.approvalPoints, guardrails: flagship.agent.guardrails,
      memoryFields: flagship.agent.memoryFields,
      security: "Consent check, human approval for sensitive cases, opt-out respected, no secrets in file.",
      costNote: "Uses your own app accounts; message and AI usage fees may apply. No credit trap: you see the accounts and costs.",
    };
  }
  const m = /^fc-(prem|gen)-(\d{5})$/.exec(slug);
  if (!m) return null;
  /* Overnight QA 25 Dec: fc-gen-00000 crashed (500) and
     fc-gen-99999 served a phantom page beyond the 30,100 catalog. */
  const num = Number(m[2]);
  if (num < 1 || num > 30000) return null;
  const g = generatedAt(num - 1);
  if (g.id.toLowerCase() !== slug) return null;
  const tier = g.tier === "premium" ? "premium" : "normal";
  return {
    slug, tier, title: g.title,
    meta: `${g.title}. ${tier === "premium" ? "Premium" : "Normal"} FlowCheck blueprint for a ${g.business.toLowerCase()} with its own agent, about ${g.setupMinutes} minutes to set up.`,
    industry: g.industry,
    intro: `${g.plain} Built for a ${g.business.toLowerCase()} in ${g.industry} dealing with ${g.problem}: ${g.draft.steps.length} steps and its own agent, ${g.agent.name}. Generated, structure checked, not runtime tested: connect your accounts, approve wording, test with dummy data, then activate.`,
    steps: g.draft.steps.map((st) => ({ name: st.name, kind: st.kind, fields: Object.keys(st.fields) })),
    agentName: g.agent.name, agentRole: g.agent.role, agentGoal: g.agent.goal,
    setupMinutes: g.setupMinutes,
    checklistSummary: g.checklist.map((c) => c.split(".")[0] + "."),
    failureModes: [...new Set(g.draft.steps.map((st) => FAILURE_BY_KIND[st.kind] ?? "Step failed silently: add an outcome log and a failure alert."))],
    faq: [
      { q: `Who is this ${g.business.toLowerCase()} workflow for?`, a: `A ${g.business.toLowerCase()} where ${g.problem} keeps slipping. It starts automatically, sends through your own accounts, and logs the outcome.` },
      { q: "Is this blueprint runtime tested?", a: "It is generated and structure checked, not runtime tested with real accounts. Test with dummy data and read every output before activating." },
      { q: "Is this workflow free?", a: "Standard workflows are free in full with no login. Premium workflows are $20; payment method coming shortly." },
    ],
    related: relatedSlugs(slug, g.industry),
    agentTools: g.agent.tools, decisionRules: g.agent.decisionRules,
    approvalPoints: g.agent.approvalPoints, guardrails: g.agent.guardrails,
    memoryFields: g.agent.memoryFields, security: g.security, costNote: g.costNote,
  };
}

export function workflowPage(slug: string, opts: SeoOpts = seoOpts()): string | null {
  const r = pageRecord(slug);
  if (!r) return null;
  const indexable = inBatch(slug, opts.batch);
  const related = r.related
    .filter((s) => !live(opts) || inBatch(s, opts.batch))
    .map((s) => {
      const rec = rankedPages()[pageRank(s)];
      return `<li><a href="/workflows/${s}">${esc(rec?.title ?? s)}</a></li>`;
    }).join("");
  const schema = {
    "@context": "https://schema.org", "@type": "SoftwareApplication", name: r.title,
    applicationCategory: "BusinessApplication", description: r.meta,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  };
  return shell(r.title, r.meta, `/workflows/${slug}`, `
<h1>${esc(r.title)}</h1>
<p>${esc(r.intro)}</p>
<p><a href="/industries/${slugify(r.industry)}">${esc(r.industry)} workflows</a> · ${r.tier} ${r.tier === "flagship" ? "hand-designed template" : "generated blueprint, structure checked, not runtime tested"} · about ${r.setupMinutes} minutes to set up</p>
<h2>Steps and fields</h2>
<ol>${r.steps.map((st) => `<li><strong>${esc(st.name)}</strong> (${esc(st.kind)})${st.fields.length ? ` · fields: ${st.fields.map(esc).join(", ")}` : ""}</li>`).join("")}</ol>
<h2>Included agent: ${esc(r.agentName)}</h2>
<p>${esc(r.agentRole)}. Goal: ${esc(r.agentGoal)}</p>
<h2>Setup checklist</h2>
<ul>${r.checklistSummary.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>
<h2>Failure modes to test</h2>
<ul>${r.failureModes.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>
${r.tier !== "normal" ? `<h2>How the agent decides</h2>
<p>${esc(r.agentName)} works from your facts only: prices, hours and policies you approve. Decision rules: ${r.decisionRules.map(esc).join(" ")} Human approval points: ${r.approvalPoints.map(esc).join(" ")} Guardrails: ${r.guardrails.map(esc).join(" ")} It remembers ${r.memoryFields.map(esc).join(", ").toLowerCase()} so follow-ups stay in context and nobody gets messaged twice. Tools it uses: ${r.agentTools.map(esc).join(", ")}.</p>
<h2>Inputs, outputs and costs</h2>
<p>Inputs come from the trigger step and the fields listed above; outputs are the customer message, the outcome log row and any team alert. Security: ${esc(r.security)} ${esc(r.costNote)} Estimated setup time is about ${r.setupMinutes} minutes (estimate, varies by accounts and approvals); most of it is connecting accounts and approving wording, not building logic.</p>` : `<h2>Inputs and outputs</h2>
<p>Inputs come from the trigger step and the fields listed above; outputs are the customer message and the outcome log row. ${esc(r.costNote)} Test with dummy data first, read every output, and check the log before activating for real customers. If a field is missing, the workflow should stop and ask rather than send a half-finished message.</p>`}
${r.tier === "flagship" ? `<h2>How it runs day to day</h2>
${r.steps.map((st, i) => `<p>Step ${i + 1}, ${esc(st.name.toLowerCase())}: this ${esc(st.kind)} step ${st.fields.length ? `uses the ${st.fields.map(esc).join(", ")} field${st.fields.length > 1 ? "s" : ""} you fill in during setup` : "needs no fields from you"} and hands its result to the next step. Test it on its own with dummy data first, read the output, then connect it to the full flow so a failure is easy to trace to one step.</p>`).join("")}
<h2>Who this is for, and who should skip it</h2>
<p>This flagship template fits ${esc(r.industry)} teams who repeat this job every week and want the same approved wording every time, with a human approving sensitive cases. Skip it if the job is rare, if every case needs a bespoke reply, or if you cannot get customer consent for the channel it uses. In those cases start from the free builder and shape a smaller draft first, then come back when the pattern is proven. Variations worth trying after the first week: change the send time, shorten the message, add a second follow-up only for non-responders, and route angry or refund-related replies straight to a named team member instead of the agent.</p>
<h2>Setup walkthrough</h2>
<p>Start in the Setup Assistant, which turns this template into a guided checklist. First approve the facts the agent may quote: prices, hours, policies and the exact message wording, because the agent must never invent availability or outcomes. Next connect each account the steps ask for and fill the fields listed above with your real details, keeping passwords and API keys in the connected accounts themselves, never inside the blueprint file. Then run the happy path with dummy data, a missing-data case, an opt-out case and a simulated send failure, reading every output before anything reaches a real customer. Activate for a small group first, review escalations daily during the first week, and only widen it once replies read like your team wrote them.</p>
<h2>Measuring whether it works</h2>
<p>Judge this template on outcomes, not sends: replies received, jobs completed, no-shows or late payments avoided, and minutes your team no longer spends on the manual version. The outcome log each run writes is the source of truth, so check it weekly against the week before activation. If replies drop, shorten the message before adding more follow-ups. If escalations spike, the facts sheet is probably missing an answer customers keep asking for; add it there rather than loosening the guardrails. Estimated time saved is an estimate only and depends on your volume; FlowCheck does not promise results, ratings or revenue from any template.</p>` : ""}
<h2>Questions</h2>
${r.faq.map((f) => `<p><strong>${esc(f.q)}</strong><br />${esc(f.a)}</p>`).join("")}
${related ? `<h2>Related workflows</h2><ul>${related}</ul>` : ""}
<p>Standard workflows are free in full; premium workflows are locked teasers until the $20 payment method is added shortly: open it in the <a href="/builder">builder</a>, download the blueprint from the <a href="/workflows">library</a>, or save it to My Flows on your device. No login, no subscription. <a href="/pricing">Pricing: free standard, Premium $20</a></p>${adSlotHtml("workflow")}`, indexable, schema, opts);
}

export function helpPage(opts: SeoOpts = seoOpts()): string {
  return shell("Help center", "FlowCheck help center: setup errors, WhatsApp templates, token expiry, free access, ads and support tickets.", "/help", `
<h1>Help center</h1>
<p>Top setup errors in plain English. Tickets sent through the app are stored; replies wait until a support mailbox is connected. Never send passwords, card numbers or API keys. ${supportLine()}</p>
<h2>Setup stuck: where do I start?</h2><p>One workflow, one repeated job. Approve facts and wording, run the sample-data test and read every output, connect your own accounts, confirm customer consent and message template approval, activate for a small group, then run the day 7 success check against the manual week.</p>
<h2>WhatsApp template not approved or 24-hour window</h2><p>Outside the 24-hour reply window only approved template messages may start a chat. Use a dedicated business number, full international format with country code, and test on your own number before any customer sees it. Keep a human handoff for complaints and refunds.</p>
<h2>401, 403, 404, 429 and server errors</h2><p>401: the other app rejected your login or key; reconnect and check expiry. 403: logged in but not allowed; check role and scopes. 404: the address or record does not exist; check IDs. 429: speed or quota limit; add a wait step and batch. 500 and 502/503: the other app is down; retry with backoff and check its status before changing your workflow. The free error decoder in <a href="/tools">Fix Tools</a> explains the exact message you paste.</p>
<h2>Token or login expired quietly</h2><p>Reconnect before expiry, not after a failed run, and send yourself a weekly test message so a dead connection is noticed by you first.</p>
<h2>Agent answered something wrong</h2><p>It only quotes your facts sheet. Add the missing answer there, shorten the approved wording, keep guardrails strict, and route refunds, complaints and sensitive cases to a named human.</p>
<h2>Free, no account, ads and consent</h2><p>FlowCheck is free for everyone with no login and no subscription, so there is nothing to buy, refund or cancel. The site is supported by clearly labelled advertising. When real ads are connected, AdSense cookies load only after you accept; rejecting keeps everything free. No ads appear inside the builder.</p>
<h2>Is this a hosted AI receptionist?</h2><p>No, this is not a phone receptionist. FlowCheck builds message workflows and tests them with pretend (mock) connections; live running with real accounts is not tested yet. You connect your channels and numbers in production and switch a flow on only after a sample test. It never promises revenue or results.</p>
${adSlotHtml("help")}<p>Still stuck? Open the app help center to send a support ticket by category: setup stuck, error message, free access or ads, workflow request.</p>`, true, undefined, opts);
}

export function statusPage(opts: SeoOpts = seoOpts()): string {
  return shell("Status and known limits", "FlowCheck status and known limits: free and ad-supported, noindex by default, generated blueprints structure checked not runtime tested.", "/status", `
<h1>Status and known limits</h1>
<ul>
<li>Free for everyone, no login, no subscription. Deployment-ready and noindex by default on every surface. No public domain or indexing until the owner switches them on.</li>
<li>Ads: labelled ad slots are ready but show placeholders until the owner connects a real domain and AdSense publisher/slot IDs. No fake publisher ID is ever used, and ad cookies load only after consent.</li>
<li>Generated blueprints are structure checked, not runtime tested with real accounts. Always run the sample-data test first.</li>
<li>Runner MVP is local/mock tested with sample data; live running with real accounts is not tested yet, and live connectors and live AI require your own production credentials plus a passed sample test before anything sends. Agent steps need human approval on sensitive replies. Message and AI usage fees from your providers may apply.</li>
<li>Email sequences are prepared and disabled until an email provider is connected.</li>
<li>Support: built-in help and Fix Tools are free; ticket replies wait until a support mailbox is connected.</li>
<li>Firefox, Safari and Edge are not yet verified; Chromium is the tested browser.</li>
</ul>
${adSlotHtml("help")}<p>See the <a href="/help">help center</a> and <a href="/pricing">why FlowCheck is free</a>.</p>`, true, undefined, opts);
}

export function demoPage(opts: SeoOpts = seoOpts()): string {
  return shell("Demo journey", "FlowCheck demo journey: describe a problem, open the draft, test with sample data, connect accounts, success checks.", "/demo", `
<h1>Demo journey: problem to first successful test</h1>
<p>The real product path, with no staged customers and no invented results. FlowCheck builds the workflow and tests it with pretend (mock) connections; live running with real accounts is not tested yet, and nothing sends for real until you connect your own accounts in production, pass a sample test and switch it on.</p>
<ol>
<li><strong>Describe the problem</strong> in plain English. Free matching shows flagship, premium and normal options from the 30,100 own workflows.</li>
<li><strong>Open the draft:</strong> steps, fields and its own agent blueprint, ready to edit into your team's wording.</li>
<li><strong>Test with sample data</strong> and read every output before any real customer sees anything. Confirm the first successful test.</li>
<li><strong>Connect and activate:</strong> your own accounts, consent and template approval, small group first, outcome log on.</li>
<li><strong>Success checks:</strong> day 2 did it fire, day 7 replies versus the manual week, day 30 minutes saved and the next workflow. Monthly flagship drops keep the library growing.</li>
</ol>
${adSlotHtml("blog")}<p>Start free in the builder on the <a href="/">home page</a>. No login, no subscription: <a href="/pricing">why FlowCheck is free</a>.</p>`, true, undefined, opts);
}

export function robotsTxt(opts: SeoOpts = seoOpts()): string {
  if (!live(opts)) return "User-agent: *\nDisallow: /\n";
  return `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /login\n\nSitemap: ${opts.siteUrl}/sitemap.xml\n`;
}

const urlset = (paths: string[], opts: SeoOpts): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map((p) => `<url><loc>${opts.siteUrl}${p}</loc></url>`).join("")}</urlset>\n`;

export const SITEMAP_CHUNK = 1000;
export function templateSitemapCount(batch: number): number {
  return Math.ceil(Math.min(batch, TOTAL_PAGES) / SITEMAP_CHUNK);
}

/* Segmented sitemaps: index + core pages + template batch chunks of at
   most 1000 URLs, only indexable batch URLs, empty while noindex. */
export function sitemap(kind: string, opts: SeoOpts = seoOpts()): string {
  if (!live(opts)) return urlset([], opts);
  if (kind === "index") {
    const parts = ["sitemap-pages.xml",
      ...Array.from({ length: templateSitemapCount(opts.batch) }, (_, i) => `sitemap-templates-${i + 1}.xml`)];
    return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${parts.map((p) => `<sitemap><loc>${opts.siteUrl}/${p}</loc></sitemap>`).join("")}</sitemapindex>\n`;
  }
  if (kind === "pages") return urlset(firstThirtyRoutes().filter((r) => r !== "/login"), opts);
  const m = /^templates-(\d+)$/.exec(kind);
  if (m) {
    const n = Number(m[1]);
    const slice = rankedPages().slice((n - 1) * SITEMAP_CHUNK, Math.min(n * SITEMAP_CHUNK, opts.batch));
    return urlset(slice.map((r) => `/workflows/${r.slug}`), opts);
  }
  return urlset([], opts);
}

/* App-pair hubs: channel combinations that really occur in own workflow
   steps. Content is generated from the pair and example workflows. */
export const APP_PAIRS: { slug: string; a: string; b: string; label: string }[] = [
  { slug: "whatsapp-email", a: "whatsapp", b: "email", label: "WhatsApp + Email" },
  { slug: "webhook-whatsapp", a: "webhook", b: "whatsapp", label: "Webhook + WhatsApp" },
  { slug: "schedule-whatsapp", a: "schedule", b: "whatsapp", label: "Schedule + WhatsApp" },
  { slug: "email-sheets", a: "email", b: "sheets", label: "Email + Spreadsheet log" },
  { slug: "webhook-sheets", a: "webhook", b: "sheets", label: "Webhook + Spreadsheet log" },
  { slug: "calendar-whatsapp", a: "calendar", b: "whatsapp", label: "Calendar + WhatsApp" },
  { slug: "whatsapp-sheets", a: "whatsapp", b: "sheets", label: "WhatsApp + Spreadsheet log" },
  { slug: "email-slack", a: "email", b: "slack", label: "Email + Team chat alerts" },
];

export function appPairHub(slug: string, opts: SeoOpts = seoOpts()): string | null {
  const pair = APP_PAIRS.find((p) => p.slug === slug);
  if (!pair) return null;
  const examples = LIBRARY.filter((t) => {
    const kinds = t.draft.steps.map((st) => st.kind);
    return kinds.includes(pair.a) && kinds.includes(pair.b);
  }).slice(0, 8);
  const exampleList = examples.length
    ? `<ul>${examples.map((t) => `<li><strong>${esc(t.label)}</strong> (${esc(t.industry)}). ${esc(t.plain)}</li>`).join("")}</ul>`
    : `<p>Browse the <a href="/workflows">workflow library</a> for current ${esc(pair.label)} blueprints.</p>`;
  return shell(`${pair.label} workflows`, `FlowCheck own workflows combining ${pair.label}, each with its own agent blueprint.`, `/apps/${slug}`, `
<h1>${esc(pair.label)} workflows</h1>
<p>FlowCheck own workflows that combine ${esc(pair.label)}: one side starts or carries the customer conversation, the other side records, confirms or alerts your team. Every blueprint includes its own agent with decision rules, human approval points, guardrails and an outcome log, so the pair works as one job instead of two disconnected automations. Standard tier is free; premium is $20, payment method coming shortly.</p>
<h2>Example workflows</h2>${exampleList}
<h2>How the pair works</h2>
<p>The trigger step decides when the job starts: a booking, a form, a payment, a schedule or a customer message. The ${esc(pair.a)} step handles its part with fields you fill in during setup, then the ${esc(pair.b)} step records or delivers the result so nothing depends on memory. Between them, premium blueprints add a data check, an agent decision step and human approval for sensitive cases, plus a failure alert so a silent error never looks like success. Test the pair end to end with dummy data: happy path, missing field, opt-out, duplicate trigger and a simulated send failure. Read the outcome log after each test; it is the source of truth for what actually happened.</p>
<h2>Setup checklist</h2>
<ul><li>Approve facts and wording before connecting accounts</li><li>Connect both accounts and fill every field the steps name</li><li>Confirm consent and template approval for customer messages</li><li>Test missing data, opt-out and send failure paths</li><li>Activate for a small group, review escalations daily for a week</li></ul>
<h2>Failure modes</h2>
<p>${esc(FAILURE_BY_KIND[pair.a] ?? "First step failed silently: add an outcome log and a failure alert.")} ${esc(FAILURE_BY_KIND[pair.b] ?? "Second step failed silently: check the outcome log before retrying.")} Retries must check the log first so a customer never receives the same message twice, and credentials stay in your connected accounts, never inside a blueprint file.</p>
<h2>Questions</h2>
<p><strong>Do I need both accounts?</strong><br />Yes, live runs connect to your own app accounts in production; sample runs use clearly labelled mock connections. Message and AI usage fees from your providers may apply, and you see those accounts and costs directly.</p>
<p><strong>Are these free?</strong><br />20,000 standard workflows are free with no login. Premium and flagship templates and all 12 agents are $20 Premium; payment method coming shortly.</p>${adSlotHtml("blog")}
<h2>Variations worth trying</h2>
<p>Once the basic workflow runs cleanly for a week, variations earn their keep. Add a condition step so only high-value or urgent cases alert the team immediately while routine ones batch into a daily summary. Add a wait step with a stop condition so follow-ups only reach people who have not replied. Mirror the outcome into a second log for reporting, or route angry and refund-related replies to a named team member instead of the agent. Change one thing at a time and read the outcome log after each change; if replies or completions drop, revert that single change rather than rebuilding the flow. Premium blueprints already include the data check, agent decision, human approval and failure alert steps these variations build on.</p>
<h2>Measuring results</h2>
<p>Judge each workflow on outcomes: replies, bookings, payments or tickets resolved, plus minutes saved against the manual version. Estimated setup and time-saved figures are estimates only, depend on volume and follow-through, and no result is promised. If the first step fires but the second rarely completes, the field mapping between them is usually wrong; if both complete but customers do not reply, shorten the message and check the send time before adding more follow-ups.</p>
<p>Start with one workflow, prove it for two weeks against its outcome log, then add the next job. The workflow pages list steps, fields, agent summaries, failure modes and setup checklists, and the in-app library searches all 30,100 own workflows by problem, industry and channel. Keep consent, template approval and opt-out handling current for every customer channel, because a technically perfect flow still fails if customers never agreed to hear from you. Review the pair monthly against the outcome log, retire steps nobody reads, and keep one named owner responsible for approving wording, checking failures and deciding when the workflow earns wider use.</p>
<h2>Workflow pages</h2>${batchLinks(opts)}`, true, undefined, opts);
}

export function fixToolsPage(opts: SeoOpts = seoOpts()): string {
  return shell("Fix Tools", "FlowCheck Fix Tools: blueprint checker, secret cleaner, silent-failure check and plain-English error decoder.", "/tools", `
<h1>Fix Tools</h1>
<p>Fix Tools check a workflow blueprint before it ever touches a real customer. All of them are free with no login: the blueprint checker, secret cleaner, silent-failure check and error decoder, alongside the full library, all 12 agents and the Setup Assistant.</p>${adSlotHtml("help")}
<h2>Blueprint checker</h2>
<p>Paste or import a blueprint and the checker reads its structure: steps, connections, fields and logic branches. It flags missing required fields, steps that nothing connects to, conditions that can never match, loops without an exit, and send steps with no recipient. Findings come back in plain English with the step named, so you fix the exact field instead of hunting through JSON. Run it after every edit in the builder and again before activation; a blueprint that passes the checker can still fail on real data, which is why dummy-data testing stays part of the setup checklist.</p>
<h2>Secret cleaner</h2>
<p>Credentials and API keys never belong in a blueprint file, yet they slip in during copy and paste. The secret cleaner scans for API-key shaped values, bearer tokens, JWTs, private key blocks, password values and secrets hiding in web addresses, then returns a cleaned copy with those values scrubbed. Share the cleaned file with your team or support; keep the original secrets in the connected accounts where they belong. If a real secret was ever shared in a file, rotate it in the provider account as well, because cleaning a copy does not unshare the original.</p>
<h2>Silent-failure check</h2>
<p>The worst automation failure is the quiet one: the message never sent, the log never written, nobody alerted. The silent-failure check looks for send steps with no failure path, retries that could double-send, missing outcome logs and approval steps nobody owns. Premium FlowCheck blueprints already carry a failure alert step; this check proves your edited version still does. Pair it with a simulated send failure during testing and confirm the alert reaches a named team member, not a muted channel.</p>
<h2>Error decoder</h2>
<ul>
<li><strong>401 Unauthorized:</strong> the connected account token is missing, expired or revoked. Reconnect the account and test again.</li>
<li><strong>403 Forbidden:</strong> the account lacks permission for that action, or the plan does not include it. Check scopes and plan limits.</li>
<li><strong>404 Not found:</strong> the record, sheet, calendar or chat id does not exist. Re-pick it in setup instead of typing ids by hand.</li>
<li><strong>429 Too many requests:</strong> rate limit hit. Slow the trigger, batch sends and respect provider quotas.</li>
<li><strong>500 / 502 / 503:</strong> provider-side failure. Retry once after a pause, check the outcome log first so nothing sends twice.</li>
<li><strong>Timeout:</strong> the other system answered too slowly. Split heavy steps and log partial progress.</li>
</ul>
<h2>How to use Fix Tools in your setup routine</h2>
<p>Make the checks a habit at three moments. First, when you import or paste a blueprint from anywhere, run the checker and secret cleaner before connecting a single account, because structure errors and leaked secrets are cheapest to fix before credentials exist. Second, after editing in the builder, run the checker again and read every finding against the step it names; warnings about unconnected steps and unreachable conditions usually mean a branch your customers will never see. Third, before activation, run the silent-failure check and then prove it with dummy data: break a field on purpose, watch the failure alert arrive, and confirm the outcome log shows the failure instead of hiding it. Teams that keep this routine ship fewer broken automations and debug the rest in minutes, because the log, the alert and the finding all point at the same step.</p>
<h2>Questions</h2>
<p><strong>Does Fix Tools store my blueprint?</strong><br />Blueprints you check are processed to return findings and are not stored as account content. Still, run the secret cleaner before sharing any file, and rotate any real secret that was ever shared.</p>
<p><strong>What does Fix Tools cost?</strong><br />Nothing. Every Fix Tool, workflow, agent and download is free; the site is supported by clearly labelled advertising.</p>
<p>Start free with the <a href="/builder">builder</a> and Fix Tools. ${freeCopy()}</p>
<p>A good routine: check the blueprint, clean it, run the silent-failure check, then test with dummy data and read every output before connecting real accounts. Repeat the same four steps after any edit, however small, because one renamed field can quietly break a reminder, a follow-up or an outcome log that nobody notices until a customer complains.</p>`, true, undefined, opts);
}

/** Custom 404 with the normal shell and navigation (v0.6.1 QA:
    unknown addresses had no custom page). Always noindex. */
export function notFoundPage(): string {
  return shell("Page not found", "That FlowCheck page does not exist.", "/404", `
    <h1>Page not found</h1>
    <p>That address does not match any FlowCheck page. It may have moved, or the link may have a typo.</p>
    <p><a href="/">Back to FlowCheck home</a> ·
       <a href="/workflows">Browse workflows</a> ·
       <a href="/builder">Create free</a> ·
       <a href="/pricing">Why free?</a> ·
       <a href="/help">Help</a></p>`, false);
}
