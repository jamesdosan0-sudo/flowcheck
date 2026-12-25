/* Deep QA 24 Dec regression suite. Dummy data only; no live payment,
   email, domain or third-party execution. Run:
   bun production/tests/deep-qa-dec24.ts */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

process.env.DATABASE_PROVIDER = "sqlite-local";
process.env.SQLITE_PATH = join(import.meta.dir, "deep-qa-test.db");
process.env.SESSION_SECRET = "deep-qa-dummy-session-secret-0123456789";
process.env.SEO_INDEXING = "off";
delete process.env.SITE_URL;
delete process.env.PAYMENTS_ENABLED;
rmSync(process.env.SQLITE_PATH, { force: true });

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const { generatedAt, validateGenerated, searchGenerated, bestGeneratedMatch } =
  await import("../../server/src/ownGenerated.js");
const { LIBRARY } = await import("../../server/src/ownLibrary.js");
const { analyzeImport, cleanedWorkflow } = await import("../../server/src/ownFix.js");
const builder = await import("../../client/src/builderLogic.js");
const pages = await import("../lib/pages.js");
const { getDb } = await import("../lib/db.js");
const accounts = await import("../lib/accounts.js");
const health = await import("../../api/health.js");

/* --- Semantic sample: 25 normal + 25 premium (deterministic stride),
       all 100 flagship structural checks. --- */
function semanticIssues(g: ReturnType<typeof generatedAt>): string[] {
  const issues: string[] = [];
  const steps = g.draft.steps;
  const conns = g.draft.connections ?? [];
  const byId = new Map(steps.map((s) => [s.id, s]));
  if (!validateGenerated(g.draft)) issues.push("validateGenerated");
  if (/Whatsapp/.test(g.title)) issues.push("Whatsapp capitalization");
  const sendIdx = steps.findIndex((s) => s.kind === "whatsapp" || s.kind === "email");
  if (["manual", "schedule"].includes(steps[0]!.kind) && sendIdx > 0 &&
      !steps.slice(0, sendIdx).some((s) => s.kind === "fetch")) issues.push("no recipient fetch");
  for (const st of steps.filter((s) => s.kind === "wait")) {
    const outs = conns.filter((c) => c.fromId === st.id).map((c) => byId.get(c.toId));
    if (!outs.length || outs.some((x) => !x || /log outcome/i.test(x.name))) issues.push("wait without follow-up");
  }
  if (steps.some((s) => s.name === "Log to spreadsheet") &&
      steps.some((s) => /^log outcome/i.test(s.name))) issues.push("duplicate spreadsheet log");
  const onlyIf = steps.find((s) => /only continue if still needed/i.test(s.name));
  if (onlyIf && /no reply yet/i.test(onlyIf.fields.conditionNote ?? "")) issues.push("only-if wording");
  if (g.tier === "premium") {
    const approval = steps.find((s) => s.kind === "approval");
    const sensitive = steps.find((s) => s.name === "Sensitive case check");
    if (!approval || !sensitive) issues.push("approval not gated");
    else if (!conns.some((c) => c.fromId === sensitive.id && c.toId === approval.id && c.branch === "true") ||
             !conns.some((c) => c.fromId === sensitive.id && c.branch === "false")) issues.push("approval gate branches");
    const channel = steps.find((s) => ["whatsapp", "email", "slack", "telegram", "sheets"].includes(s.kind) &&
      !/alert team if|alert team:|log outcome/i.test(s.name));
    if (!channel?.fields.messageSource) issues.push("agent output not used");
  }
  return issues;
}
const normalSample = Array.from({ length: 25 }, (_, i) => generatedAt(1 + i * 1200)).filter((g) => g.tier === "standard");
const premiumSample = Array.from({ length: 25 }, (_, i) => generatedAt(i * 1200)).filter((g) => g.tier === "premium");
check("semantic sample sizes 25 normal + 25 premium", normalSample.length === 25 && premiumSample.length === 25,
  `${normalSample.length}/${premiumSample.length}`);
check("semantic sample normal clean", normalSample.every((g) => semanticIssues(g).length === 0),
  normalSample.flatMap((g) => semanticIssues(g).map((x) => `${g.id}:${x}`)).join(","));
check("semantic sample premium clean", premiumSample.every((g) => semanticIssues(g).length === 0),
  premiumSample.flatMap((g) => semanticIssues(g).map((x) => `${g.id}:${x}`)).join(","));
let populationBad = 0;
for (let i = 0; i < 30000; i++) if (semanticIssues(generatedAt(i)).length) populationBad++;
check("population semantic checks clean (30,000)", populationBad === 0, `bad=${populationBad}`);
check("all 100 flagship drafts present with steps and agents",
  LIBRARY.length === 100 && LIBRARY.every((t) => t.draft.steps.length >= 3 && t.agent.name && t.agent.prompt.length > 40));

/* --- Search / Describe relevance --- */
check("search dentist ranks dental first", /Dental Practice/.test(searchGenerated("dentist", "", 1, 3).items[0]?.title ?? ""));
check("search plumbing quotes ranks quote follow-up first", /Quote Follow-Up/.test(searchGenerated("plumbing quotes", "", 1, 3).items[0]?.title ?? ""));
check("search clinic appointments ranks confirmation first", /Clinic Appointment Confirmation/.test(searchGenerated("clinic appointments", "", 1, 3).items[0]?.title ?? ""));
check("search abandoned cart ranks online shop first", /Online Shop Win-Back/.test(searchGenerated("abandoned cart", "", 1, 3).items[0]?.title ?? ""));
check("search invoices ranks bookkeeping first", /Bookkeeping Firm Invoice/.test(searchGenerated("invoices", "", 1, 3).items[0]?.title ?? ""));
check("describe plumbing quotes -> quote follow-up", /Quote Follow-Up/.test(bestGeneratedMatch("Plumbing company follow up quotes we sent so jobs do not go quiet", "standard")?.title ?? ""));
check("describe generic enquiries -> generic operator", /^(Agency|Support Team|Consultancy) /.test(bestGeneratedMatch("We get enquiries and reply too slowly", "standard")?.title ?? ""));
check("describe dental appointments -> confirmation", /Appointment Confirmation/.test(bestGeneratedMatch("Dental clinic appointment reminders on WhatsApp", "standard")?.title ?? ""));
check("describe nonsense -> no match", bestGeneratedMatch("quantum banana spaceship", "standard") === null);

/* --- Fix Tools secrets + adversarial caps --- */
const secrets = [
  "SG." + "a".repeat(22) + "." + "b".repeat(43),
  "shpat_" + "a".repeat(32),
  "npm_" + "a".repeat(36),
  "postgres://admin:SuperSecretPass123@db.example.com/app",
  "https://user:SuperSecretPass123@example.com/x",
  "Server=db;User Id=sa;Password=SuperSecretPass123;",
  "AIza" + "a".repeat(35),
  "123456789:" + "a".repeat(35),
];
const wf = { format: "flowcheck-blueprint", name: "t", steps: [{ kind: "manual", name: "Start",
  fields: { note: secrets.join(" "), apiKey: "sk_live_" + "a".repeat(24), auth: "Bearer " + "a".repeat(30) } }], connections: [] };
const cleaned = cleanedWorkflow(wf);
check("secret cleaner removes provider/URL/connection-string secrets",
  secrets.every((x) => !cleaned.includes(x)) && !cleaned.includes("SuperSecretPass123"));
check("secret findings reported", analyzeImport(JSON.stringify(wf)).findings.some((f) => /secret|credentials|password/i.test(f.text)));
let deep: Record<string, unknown> = {}; let cur = deep;
for (let i = 0; i < 20000; i++) { cur.next = {}; cur = cur.next as Record<string, unknown>; }
check("deep nesting cleaned copy capped", cleanedWorkflow(deep).length < 20000);
const pk = cleanedWorkflow({ note: "-----BEGIN PRIVATE KEY-----\n" + "A".repeat(500) + "\n-----END PRIVATE KEY----- after" });
check("private key body removed from note", !pk.includes("A".repeat(100)));

/* --- Builder logic --- */
const st = (id: string, kind: string, name: string) => ({ id, kind, name, fields: {} });
const condAlert = { name: "x", steps: [st("1", "manual", "Start"), st("2", "if", "Check"), st("3", "slack", "Alert if sending fails"), st("4", "whatsapp", "Send"), st("5", "sheets", "Log")] };
const ca = builder.draftConnections(condAlert);
check("builder condition true skips alert, false skips send",
  ca.some((c) => c.fromId === "2" && c.toId === "4" && c.branch === "true") &&
  ca.some((c) => c.fromId === "2" && c.toId === "5" && c.branch === "false"));
const logBefore = { name: "x", steps: [st("1", "manual", "Start"), st("2", "sheets", "Log"), st("3", "if", "Check"), st("4", "whatsapp", "Send"), st("5", "set", "After")] };
check("builder condition false never goes backwards",
  builder.draftConnections(logBefore).some((c) => c.fromId === "3" && c.toId === "5" && c.branch === "false"));
const afterAlert = { name: "x", steps: [st("1", "manual", "Start"), st("2", "whatsapp", "Send"), st("3", "slack", "Alert if sending fails"), st("4", "sheets", "Log")] };
check("builder send success continues past alert to log",
  builder.draftConnections(afterAlert).some((c) => c.fromId === "2" && c.toId === "4" && c.branch === "main"));
check("draftFromProblem clinic invoice -> invoice flow",
  builder.draftFromProblem("Dental clinic invoice reminders").steps.some((s) => /unpaid invoices/i.test(s.name)));
check("draftFromProblem gym invoice -> invoice flow",
  builder.draftFromProblem("Gym invoice payment chasing").steps.some((s) => /unpaid invoices/i.test(s.name)));
const easy = builder.draftFromGoal("leads");
check("easy nudge has reply-check condition",
  easy.steps.some((s) => s.kind === "if" && /no reply/i.test(s.name)) &&
  builder.draftConnections(easy).some((c) => c.branch === "false"));
const approvalAfter = { name: "x", steps: [st("1", "manual", "Start"), st("2", "whatsapp", "Send"), st("3", "approval", "Ask my approval")] };
check("safety checklist approval after send is not done",
  builder.safetyChecklist(approvalAfter, false).find((i) => i.id === "approval")?.done === false);
check("ensureEasySafety adds approval before send",
  builder.ensureEasySafety(approvalAfter).steps.findIndex((s) => s.kind === "approval") <
  builder.ensureEasySafety(approvalAfter).steps.findIndex((s) => s.kind === "whatsapp"));
const sanitized = builder.sanitizeDraft({ name: "x",
  steps: [{ kind: "manual", name: "Start", fields: { apiKey: "sk_live_" + "a".repeat(24), note: "ok" } }],
  agent: { name: "A", prompt: "p", tools: "not-array", demo: "bad" } });
check("sanitize drops secret field and repairs agent shape",
  Boolean(sanitized) && !JSON.stringify(sanitized).includes("sk_live_") &&
  Array.isArray(sanitized!.agent!.tools) && Array.isArray(sanitized!.agent!.demo));
check("validate rejects Infinity wait and http URL",
  builder.validateDraft({ name: "x", steps: [
    { id: "1", kind: "wait", name: "Wait", fields: { amount: "Infinity" } },
    { id: "2", kind: "http", name: "Call", fields: { method: "GET", url: "http://example.com" } },
  ] }).errors.length === 2);
const roundTrip = builder.sanitizeDraft(JSON.parse(builder.exportWorkflowJson(easy)));
check("export/import round-trip keeps steps", roundTrip?.steps.length === easy.steps.length);

/* --- Packaging / cache / copy honesty (source-level) --- */
const root = join(import.meta.dir, "..", "..");
/* In the zip, the deploy manifest IS the root package.json. */
const deployPkgPath = existsSync(join(root, "production/package.deploy.json"))
  ? join(root, "production/package.deploy.json") : join(root, "package.json");
const deployPkg = readFileSync(deployPkgPath, "utf8");
check("deployment manifest has no builder-machine file deps", !deployPkg.includes("file:") && deployPkg.includes("bun-plugin-tailwind"));
const vercel = readFileSync(join(root, "vercel.json"), "utf8");
check("unversioned assets are not immutable-cached", !vercel.includes("immutable"));
const appSrc = readFileSync(join(root, "client/src/App.tsx"), "utf8");
check("no Most popular fake proof", !appSrc.includes("Most popular"));
check("no agency/annual pricing in app (free product)", !appSrc.includes("$390 per year") && !appSrc.includes("Setup concierge (planned)"));
const qualitySrc = readFileSync(join(root, "client/src/quality.tsx"), "utf8");
check("demand-gap pack not sold as included", qualitySrc.includes("not included yet") && !qualitySrc.includes("Unlock with Pro, $15/month</button>"));

/* --- SEO --- */
check("pricing SSR noindex,nofollow while held", pages.pricingPage().includes('content="noindex, nofollow"'));
check("free schema price 0 only", pages.pricingPage().includes('"price":"0"') && !pages.pricingPage().includes('"price":"299"'));
check("sitemap pages excludes login", !pages.sitemap("pages", { indexing: true, siteUrl: "https://example.com", batch: 300 }).includes("/login</loc>"));
check("robots disallow-all while held", pages.robotsTxt().includes("Disallow: /"));

/* --- Backend: migrations, founding monotonic, health ready --- */
const db = getDb();
for (const f of ["0001_init.sql", "0002_flop_fix.sql", "0003_security_fc31_38.sql", "0004_deep_qa_dec24.sql", "0005_tenants_vault_usage.sql", "0006_gemini_ai.sql", "0007_az_launch_fixes.sql", "0008_qa_v060_fixes.sql", "0009_qa_v061_fixes.sql", "0010_account_self_service.sql", "0011_llm_any_model.sql"])
  await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", f), "utf8"));
check("migrations 0001-0004 apply", true);
const n1 = await accounts.reserveFounding(db);
const n2 = await accounts.reserveFounding(db);
await accounts.releaseFoundingReservation(db);
const n3 = await accounts.reserveFounding(db);
check("founding numbers never reused after release",
  n1 !== null && n2 !== null && n3 !== null && new Set([n1, n2, n3]).size === 3, `${n1},${n2},${n3}`);
const ready = await health.readyResponse(db);
check("health ready with migrated DB", ready.status === 200);
const authSrc = readFileSync(join(root, "api/auth/[action].ts"), "utf8");
check("reset link requires canonical SITE_URL", authSrc.includes("!config.siteUrl") && !authSrc.includes("new URL(req.url).origin"));
check("reset token claimed atomically", authSrc.includes("used = 0 RETURNING user_id"));
const actionsSrc = readFileSync(join(root, "server/src/actions.ts"), "utf8");
const dispatchSrc = readFileSync(join(root, "production/lib/dispatch.ts"), "utf8");
check("founding record insert-only, never overwritten unauthenticated",
  actionsSrc.includes("insert-only") && !/\.update\(schema\.submissions\)/.test(actionsSrc) &&
  !/UPDATE submissions/i.test(dispatchSrc));

console.log(`\n${passed} PASS / ${failed} FAIL`);
if (failed) process.exit(1);
