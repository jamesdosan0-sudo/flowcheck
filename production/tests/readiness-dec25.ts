/* Readiness report 25 Dec 2026 regression suite.
   Verdict was: not ready to sell or launch; ready for private staging
   with checkout and indexing off. This suite locks in the fixes:
   Describe-to-Build trigger/recipient/message for the report examples
   (gym, dental, review, birthday, Slack order) in BOTH builders plus
   the AI semantic checker; generated-library quality over all 30,000
   (customer jobs send to the customer, no odd business/problem pairs,
   no team-alert-only customer jobs); public QA report removed; home
   technical paragraph shortened; support email configured-or-ticket
   fallback; checkout and indexing still off by default.
   Local only: dummy data, mock connectors, no live account touched.
   Run: bun production/tests/readiness-dec25.ts */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

delete process.env.PAYMENTS_ENABLED;
delete process.env.PADDLE_CHECKOUT_READY;
delete process.env.SEO_INDEXING;
delete process.env.SITE_URL;
delete process.env.SUPPORT_EMAIL;

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.log(`FAIL ${name}${detail ? ` -- ${detail}` : ""}`); }
}

const root = join(import.meta.dir, "..", "..");
const fc = await import("../../server/src/flowConvert.js");
const bl = await import("../../client/src/builderLogic.js");
const gen = await import("../../server/src/ownGenerated.js");
const gem = await import("../../server/src/gemini.js");
const prov = await import("../../server/src/llmProviders.js");
const pages = await import("../lib/pages.js");
const { config, checkoutConfigured } = await import("../lib/config.js");

type Step = { kind: string; name: string; fields: Record<string, string> };
type Draft = { name: string; steps: Step[] };
const sends = (d: Draft) => d.steps.filter((s) =>
  ["whatsapp", "email", "slack", "telegram"].includes(s.kind) && !/fail/i.test(s.name));
const customerSends = (d: Draft) => sends(d).filter((s) => s.kind === "whatsapp" || s.kind === "email");
const teamSends = (d: Draft) => sends(d).filter((s) => s.kind === "slack" || s.kind === "telegram");
const wording = (d: Draft) => sends(d).map((s) =>
  `${s.name} ${s.fields.subject ?? ""} ${s.fields.textBody ?? s.fields.text ?? ""}`).join(" ");
const builders: [string, (p: string, o?: object) => Draft][] = [
  ["server", (p, o) => fc.rulesDraftFromProblem(p, o) as Draft],
  ["client", (p, o) => bl.draftFromProblem(p, o) as Draft],
];

/* --- The five report examples, both builders --- */
const examples: {
  problem: string; trigger: string; recipient: "customer" | "team";
  channel: string; words: RegExp;
}[] = [
  { problem: "Remind gym trial members on WhatsApp the day before their visit",
    trigger: "schedule", recipient: "customer", channel: "whatsapp", words: /trial/i },
  { problem: "Send a WhatsApp reminder the day before a dental appointment",
    trigger: "schedule", recipient: "customer", channel: "whatsapp", words: /appointment/i },
  { problem: "Ask happy customers for a Google review by email",
    trigger: "schedule", recipient: "customer", channel: "email", words: /review/i },
  { problem: "Send birthday offers to salon clients on WhatsApp",
    trigger: "schedule", recipient: "customer", channel: "whatsapp", words: /birthday/i },
  { problem: "Alert my team on Slack when a new order arrives",
    trigger: "webhook", recipient: "team", channel: "slack", words: /order/i },
];
for (const ex of examples) {
  for (const [label, build] of builders) {
    const d = build(ex.problem);
    const tag = `${label}: ${ex.problem.slice(0, 42)}`;
    check(`${tag} trigger=${ex.trigger}`, d.steps[0]?.kind === ex.trigger,
      `got ${d.steps[0]?.kind}:${d.steps[0]?.name}`);
    check(`${tag} recipient=${ex.recipient} via ${ex.channel}`,
      ex.recipient === "team"
        ? teamSends(d).some((s) => s.kind === ex.channel) && customerSends(d).length === 0
        : customerSends(d).some((s) => s.kind === ex.channel),
      sends(d).map((s) => `${s.kind}:${s.name}`).join("|"));
    check(`${tag} message is about the job`, ex.words.test(wording(d)), wording(d).slice(0, 140));
    check(`${tag} no generic thanks reply`, !/thanks for getting in touch/i.test(wording(d)));
    check(`${tag} no unpaid-invoice check`,
      !d.steps.some((s) => s.fields.contains === "unpaid" || /still unpaid/i.test(s.name)));
    check(`${tag} no unasked 48h wait`, !d.steps.some((s) => s.kind === "wait"));
    check(`${tag} fetches records first`,
      d.steps.some((s) => s.kind === "fetch"));
  }
}

/* --- Variations: explicit channel/recipient always wins --- */
const variations: [string, (d: Draft) => boolean][] = [
  ["Remind gym trial members by email the day before their visit",
    (d) => customerSends(d).every((s) => s.kind === "email") && /trial/i.test(wording(d))],
  ["Ask happy customers for a Google review on WhatsApp",
    (d) => customerSends(d).every((s) => s.kind === "whatsapp") && /review/i.test(wording(d))],
  ["Send birthday offers to salon clients by email",
    (d) => customerSends(d).every((s) => s.kind === "email") && /birthday/i.test(wording(d))],
  ["Alert my team on Telegram when a new order arrives",
    (d) => teamSends(d).some((s) => s.kind === "telegram") && customerSends(d).length === 0],
  ["Alert my team on Slack and email the customer when a new order arrives",
    (d) => teamSends(d).some((s) => s.kind === "slack") &&
      customerSends(d).some((s) => s.kind === "email")],
  ["Every morning remind customers about unpaid invoices by email and follow up if no reply",
    (d) => d.steps[0]?.kind === "schedule" && /invoice/i.test(wording(d)) &&
      d.steps.some((s) => s.kind === "wait") &&
      d.steps.some((s) => s.fields.contains === "unpaid")],
  ["Follow up quotes we sent so jobs do not go quiet",
    (d) => /quote/i.test(wording(d)) && customerSends(d).length > 0],
  ["When a new lead arrives, reply on WhatsApp and follow up if they go quiet",
    (d) => d.steps[0]?.kind === "webhook" && /enquiry|message/i.test(wording(d)) &&
      d.steps.some((s) => s.kind === "wait")],
  ["Email customers who left an abandoned cart",
    (d) => d.steps[0]?.kind === "webhook" && /basket|checkout/i.test(wording(d))],
];
for (const [problem, ok] of variations)
  for (const [label, build] of builders)
    check(`${label} variation: ${problem.slice(0, 48)}`, ok(build(problem)),
      build(problem).steps.map((s) => `${s.kind}:${s.name}`).join("|"));

/* Describe form pickers must not override the typed request: default
   WhatsApp chip + "by email" in the text still sends email, and the
   Alert-my-team output never messages the customer. */
for (const [label, build] of builders) {
  const byEmail = build("Ask happy customers for a Google review by email",
    { apps: ["WhatsApp"], output: "Message the customer" });
  check(`${label}: typed channel beats app chip`,
    customerSends(byEmail).every((s) => s.kind === "email"));
  const teamOut = build("Alert my team on Slack when a new order arrives",
    { apps: ["WhatsApp"], output: "Alert my team" });
  check(`${label}: team output never messages customer`,
    customerSends(teamOut).length === 0 && teamSends(teamOut).length > 0);
}

/* --- AI/model drafts are checked semantically, not just structurally --- */
const wrongDraft = {
  name: "Birthday offers",
  steps: [
    { id: "s1", kind: "manual", name: "Start when I press a button", fields: {} },
    { id: "s2", kind: "if", name: "Only if still unpaid",
      fields: { conditionNote: "Only if unpaid", field: "status", contains: "unpaid" } },
    { id: "s3", kind: "whatsapp", name: "Send the message",
      fields: { recipientPhoneNumber: "{{customer_phone}}",
        textBody: "Hi {{customer_name}}, thanks for getting in touch." } },
  ],
};
const rightDraft = fc.rulesDraftFromProblem("Send birthday offers to salon clients on WhatsApp");
check("semantic checker rejects wrong trigger/recipient/message draft",
  fc.describeIntentIssues("Send birthday offers to salon clients on WhatsApp",
    wrongDraft as never).length >= 3);
check("semantic checker accepts the rules draft for every example",
  examples.every((ex) =>
    fc.describeIntentIssues(ex.problem, fc.rulesDraftFromProblem(ex.problem)).length === 0));
const gemWrong = gem.validateAiAnswer("build_flow", wrongDraft,
  { problem: "Send birthday offers to salon clients on WhatsApp" });
check("Gemini answer with wrong content is rejected for repair/fallback",
  "errors" in gemWrong && gemWrong.errors.length > 0);
const gemRight = gem.validateAiAnswer("build_flow",
  { name: rightDraft.name, steps: rightDraft.steps },
  { problem: "Send birthday offers to salon clients on WhatsApp" });
check("Gemini answer matching the request is accepted", "data" in gemRight);
check("paste-from-LLM checker rejects wrong content when job is known",
  !prov.validateLlmBlueprint(JSON.stringify(wrongDraft),
    "Send birthday offers to salon clients on WhatsApp").ok);
check("paste-from-LLM checker accepts matching content",
  prov.validateLlmBlueprint(JSON.stringify(rightDraft),
    "Send birthday offers to salon clients on WhatsApp").ok);

/* --- Generated library quality over the whole population --- */
let auditBad = 0;
let customerJobs = 0;
let customerJobsNoSend = 0;
let internalJobs = 0;
let internalJobsCustomerSend = 0;
const titles = new Set<string>();
const oddExamples: string[] = [];
for (let i = 0; i < 30000; i++) {
  const g = gen.generatedAt(i);
  titles.add(g.title);
  const issues = gen.auditGeneratedBlueprint(g);
  if (issues.length) {
    auditBad++;
    if (oddExamples.length < 3) oddExamples.push(`${g.title}: ${issues.join("; ")}`);
  }
  if (gen.isInternalProblem(g.problem)) {
    internalJobs++;
    if (g.draft.steps.some((s) => s.kind === "whatsapp" || s.kind === "email"))
      internalJobsCustomerSend++;
  } else {
    customerJobs++;
    if (!g.draft.steps.some((s) => s.kind === "whatsapp" || s.kind === "email"))
      customerJobsNoSend++;
  }
}
check("generated quality audit clean on all 30,000", auditBad === 0, oddExamples.join(" | "));
check("every customer job sends WhatsApp or email to the customer",
  customerJobs > 0 && customerJobsNoSend === 0,
  `customer=${customerJobs} noSend=${customerJobsNoSend}`);
check("internal jobs alert the team and never message the customer",
  internalJobs > 0 && internalJobsCustomerSend === 0,
  `internal=${internalJobs} customerSend=${internalJobsCustomerSend}`);
check("30,000 unique generated titles", titles.size === 30000, `unique=${titles.size}`);
check("no finance-team trial reminder or other named odd pair",
  gen.searchGenerated("finance trial", "", 1, 5).items
    .every((g) => !(g.business === "Finance team" && g.problem === "trial reminder")));
const salonTelegram = gen.searchGenerated("salon birthday telegram", "", 1, 5).items;
check("salon birthday via Telegram still messages the customer",
  salonTelegram.length > 0 && salonTelegram.every((g) =>
    g.draft.steps.some((s) => s.kind === "whatsapp" || s.kind === "email") &&
    /birthday/i.test(g.draft.steps.map((s) => s.fields.textBody ?? s.fields.text ?? "").join(" "))));
for (const ex of examples) {
  const match = gen.bestGeneratedMatch(ex.problem, "standard");
  check(`describe match recipient/channel: ${ex.problem.slice(0, 42)}`,
    Boolean(match) && (ex.recipient === "team"
      ? match!.draft.steps.some((s) => s.kind === "slack") &&
        !match!.draft.steps.some((s) => s.kind === "whatsapp" || s.kind === "email")
      : match!.draft.steps.some((s) => s.kind === ex.channel)),
    match?.title ?? "no match");
}

/* Flagship recommendation must match the typed job, not picker defaults:
   a Slack team alert must not recommend a customer WhatsApp template. */
for (const f of ["server/src/actions.ts", "production/lib/dispatch.ts"]) {
  const src = readFileSync(join(root, f), "utf8");
  check(`${f}: flagship match scores problem+industry only, min 3`,
    src.includes("bestScored(LIBRARY") && src.includes("`${args.problem} ${args.industry}`, 3)"));
}
check("created draft card does not borrow the premium match agent",
  !readFileSync(join(root, "client/src/App.tsx"), "utf8")
    .includes("Its own agent:</strong> {generated.agentName}"));

/* --- Public QA report removed, home paragraph shortened --- */
const appSource = readFileSync(join(root, "client", "src", "App.tsx"), "utf8");
check("no QA report in customer menu or routes",
  !/QaReport|QA report/.test(appSource));
check("QA report page files removed from the client",
  !existsSync(join(root, "client", "src", "qaReport.tsx")) &&
  !existsSync(join(root, "client", "src", "qaReportData.ts")));
const homePara = /<h1[^>]*>[\s\S]*?<\/h1>\s*<p className="mt-4[^>]*>([\s\S]*?)<\/p>/
  .exec(appSource)?.[1] ?? "";
check("home opening paragraph is short and non-technical",
  homePara.length > 0 && homePara.length < 420 &&
  !/schedule\/webhook|manual-run only|security scan and repair/.test(homePara),
  `len=${homePara.length}`);

/* --- Support email: configured shown, otherwise ticket fallback --- */
check("support fallback never says opens with checkout",
  !pages.legalPage("support").includes("opens with checkout") &&
  !pages.supportLine("").includes("opens with checkout"));
check("support fallback points at the ticket form and invents no address",
  /support ticket/i.test(pages.supportLine("")) &&
  !/@[a-z]+\.(com|io|app)/.test(pages.legalPage("support")));
check("configured support email is shown as a mailto",
  pages.supportLine("support@example.com")
    .includes('href="mailto:support@example.com"'));
check("client support copy has configured + ticket fallback",
  appSource.includes("supportEmail") && /send a support ticket in Help/.test(appSource));

/* --- Staging gates stay shut --- */
check("checkout still off by default", checkoutConfigured().ready === false);
check("indexing still off by default", config.indexing === false);
check("no support email invented by default", config.supportEmail === "");

console.log(`\nreadiness-dec25: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
