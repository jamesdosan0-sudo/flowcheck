/* Overnight QA 25 Dec 2026 regression suite: every bug found by the
   exhaustive A-Z sweep (adversarial unit probes, black-box HTTP
   against standalone, tenant isolation, population validation,
   browser matrix) gets a failing-first check here. Local only:
   dummy secrets, temp databases, mock connectors, checkout off. */

import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.log(`FAIL ${name}${detail ? ` -- ${detail}` : ""}`); }
}

const gen = await import("../../server/src/ownGenerated.js");
const lib = await import("../../server/src/ownLibrary.js");
const fc = await import("../../server/src/flowConvert.js");
const fix = await import("../../server/src/ownFix.js");
const gem = await import("../../server/src/gemini.js");
const pages = await import("../lib/pages.js");
const http = await import("../lib/http.js");
const bl = await import("../../client/src/builderLogic.js");

/* 1. Catalog bounds: no crash, no phantom pages. */
for (const bad of [-1, 30000, 99999, 1.5, Number.NaN]) {
  let threw = false;
  try { gen.generatedAt(bad); } catch { threw = true; }
  check(`generatedAt(${bad}) refuses out-of-range index`, threw);
}
check("page fc-gen-00000 is 404, not a crash", pages.pageRecord("fc-gen-00000") === null);
check("page fc-prem-00000 is 404, not a crash", pages.pageRecord("fc-prem-00000") === null);
check("page fc-gen-99999 phantom page gone", pages.pageRecord("fc-gen-99999") === null);
check("page fc-gen-30001 phantom page gone", pages.pageRecord("fc-gen-30001") === null);
check("page fc-prem-00001 still works", pages.pageRecord("fc-prem-00001") !== null);
check("batchCounts(-1) clamps to zero", pages.batchCounts(-1).total === 0);
check("batchCounts(NaN) clamps to zero", pages.batchCounts(Number.NaN).total === 0);
check("templateSitemapCount stays finite",
  Number.isFinite(pages.templateSitemapCount(30100)) && pages.templateSitemapCount(30100) === 31);

/* 2. Search: punctuation matches nothing, paging clamps, ranking kept. */
check("emoji search matches nothing", gen.searchGenerated("💥💥", "", 1).total === 0);
check("punctuation search matches nothing", gen.searchGenerated(".*", "", 1).total === 0);
check("flagship emoji search matches nothing", lib.searchLibrary("💥", "").length === 0);
check("empty search still browses all", gen.searchGenerated("", "", 1, 24, "standard").total === 20000);
check("page 0 clamps to page 1", gen.searchGenerated("invoice", "", 0).items.length === 24);
check("page -5 clamps to page 1", gen.searchGenerated("invoice", "", -5).items.length === 24);
check("perPage -1 clamps, no 29,999-item dump", gen.searchGenerated("", "", 1, -1).items.length === 1);
check("perPage 0 keeps pages finite", Number.isFinite(gen.searchGenerated("", "", 1, 0).pages));
check("perPage huge clamps to 100", gen.searchGenerated("", "", 1, 100000).items.length === 100);
check("search dentist still ranks dental first",
  /Dental Practice/.test(gen.searchGenerated("dentist", "", 1, 3).items[0]?.title ?? ""));
{
  const t0 = Date.now();
  gen.searchGenerated("invoice payments overdue customers", "", 1, 24, "standard");
  const first = Date.now() - t0;
  const t1 = Date.now();
  gen.searchGenerated("invoice payments overdue customers", "", 2, 24, "standard");
  const cached = Date.now() - t1;
  check(`search fast + cached (first ${first}ms, repeat ${cached}ms)`, first < 250 && cached < 50);
}

/* 3. Rank metadata matches full blueprints across a population sample,
      and rankedPages cold build is no longer ~2s. */
{
  let bad = 0;
  for (let i = 0; i < 30000; i += 37) {
    const m = gen.generatedRankMeta(i);
    const f = gen.generatedAt(i);
    const score = f.draft.steps.length * 10 + f.checklist.length * 2 +
      f.agent.tools.length + f.agent.guardrails.length +
      Math.min(20, Math.floor(f.plain.length / 40));
    if (m.id !== f.id || m.title !== f.title || m.industry !== f.industry ||
        m.tier !== f.tier || m.score !== score) bad++;
  }
  check("generatedRankMeta matches generatedAt (sampled population)", bad === 0, `${bad} mismatches`);
  const t0 = Date.now();
  const ranked = pages.rankedPages();
  check(`rankedPages 30,100 entries (${Date.now() - t0}ms)`, ranked.length === 30100);
}

/* 4. Secret cleaner + AI redaction: card / IBAN / SSN / password-is. */
for (const [name, raw, leak] of [
  ["card", JSON.stringify({ card: "4111 1111 1111 1111" }), "4111"],
  ["iban", JSON.stringify({ iban: "DE89370400440532013000" }), "DE893704"],
  ["ssn", JSON.stringify({ ssn: "123-45-6789" }), "123-45-6789"],
  ["password-is", JSON.stringify({ note: "the password is hunter2secret" }), "hunter2secret"],
] as const) {
  const a = fix.analyzeImport(raw);
  const cleaned = a.workflow != null ? fix.cleanedWorkflow(a.workflow) : "";
  check(`secret cleaner removes ${name}`, !cleaned.includes(leak), cleaned.slice(0, 120));
  check(`secret cleaner warns about ${name}`,
    a.findings.some((f) => /card|IBAN|national ID|password/i.test(f.text)));
}
check("AI redaction removes SSN", !gem.redactForAi("my ssn is 123-45-6789").includes("123-45-6789"));
check("AI redaction removes IBAN", !gem.redactForAi("iban DE89370400440532013000").includes("DE893704"));
check("AI redaction removes password-is", !gem.redactForAi("password is hunter2secret").includes("hunter2secret"));
check("AI redaction keeps normal text", gem.redactForAi("remind invoice INV-1042 tomorrow").includes("INV-1042"));

/* 5. Blueprint validation: connections, header injection, methods. */
const mk = (steps: unknown[], connections?: unknown) => ({ name: "T", steps, connections });
const start = { id: "s1", kind: "manual", name: "Start", fields: {} };
const email = (fields: Record<string, string>) => ({ id: "s2", kind: "email", name: "Send", fields });
check("ghost connection is an error, not silently dropped",
  !fc.validateBlueprintDraft(mk([start], [{ fromId: "s1", toId: "ghost", branch: "main" }])).ok);
check("bad branch is an error",
  !fc.validateBlueprintDraft(mk([start, email({ subject: "s", text: "hi" })],
    [{ fromId: "s1", toId: "s2", branch: "evil" }])).ok);
check("self connection is an error",
  !fc.validateBlueprintDraft(mk([start], [{ fromId: "s1", toId: "s1", branch: "main" }])).ok);
check("main-path cycle is an error",
  !fc.validateBlueprintDraft(mk(
    [start, { id: "s2", kind: "set", name: "A", fields: {} }, { id: "s3", kind: "set", name: "B", fields: {} }],
    [{ fromId: "s1", toId: "s2", branch: "main" }, { fromId: "s2", toId: "s3", branch: "main" },
     { fromId: "s3", toId: "s2", branch: "main" }])).ok);
check("email header injection refused",
  !fc.validateBlueprintDraft(mk([start, email({
    fromEmail: "a@b.c", toEmail: "a@b.c\nBcc: victim@x.y", subject: "hi\r\nBcc: v@x.y", text: "hi",
  })])).ok);
check("bad email address refused",
  !fc.validateBlueprintDraft(mk([start, email({
    fromEmail: "not-an-email", toEmail: "also bad", subject: "s", text: "hi",
  })])).ok);
check("template email fields still allowed",
  fc.validateBlueprintDraft(mk([start, email({
    fromEmail: "{{business_email}}", toEmail: "{{customer_email}}", subject: "Hi", text: "Hello {{name}}",
  })])).ok);
check("bad WhatsApp number refused",
  !fc.validateBlueprintDraft(mk([start,
    { id: "s2", kind: "whatsapp", name: "W", fields: { recipientPhoneNumber: "abc", textBody: "hi" } }])).ok);
check("invented HTTP method refused",
  !fc.validateBlueprintDraft(mk([start,
    { id: "s2", kind: "http", name: "H", fields: { url: "https://api.example.com/x", method: "DELETE; DROP" } }])).ok);
check("population still validates after stricter rules", (() => {
  for (let i = 0; i < 30000; i += 101) if (!fc.validateBlueprintDraft(gen.generatedAt(i).draft).ok) return false;
  return lib.LIBRARY.every((t) => fc.validateBlueprintDraft(t.draft).ok);
})());

/* 6. Builder validation: unknown kind + duplicate ids. */
check("builder unknown kind is an error",
  bl.validateDraft({ name: "x", steps: [{ id: "s1", kind: "wat", name: "t", fields: {} }] }).errors.length > 0);
check("builder duplicate step ids are an error",
  bl.validateDraft({ name: "x", steps: [
    { id: "s1", kind: "manual", name: "a", fields: {} },
    { id: "s1", kind: "manual", name: "b", fields: {} },
  ] }).errors.some((e) => /reuses the same step id/.test(e)));

/* 7. IP validation: IPv4-mapped IPv6 is a real client. */
check("isValidIp accepts ::ffff:1.2.3.4", http.isValidIp("::ffff:1.2.3.4"));
check("isValidIp rejects ::ffff:999.1.1.1", !http.isValidIp("::ffff:999.1.1.1"));

/* 8. Standalone black-box: CSRF, media, gzip/cache, trailing slash,
      method guard, signup cookie, tenant isolation. */
const root = join(import.meta.dir, "..", "..");
/* Fresh-extract safety: the shipped zip has no built standalone
   bundle, so build it here if missing (buyer running bun test). */
{
  const { existsSync } = await import("node:fs");
  if (!existsSync(join(root, "standalone", "dist", "server.js")) ||
      !existsSync(join(root, "standalone", "public", "main.js"))) {
    const build = spawn("bun", ["run", "build"], { cwd: join(root, "standalone"), stdio: "ignore" });
    await new Promise((resolve) => build.on("exit", resolve));
  }
}
const tmp = mkdtempSync(join(tmpdir(), "fc-overnight-"));
const port = 4417;
const env = {
  ...process.env, PORT: String(port), DATABASE_PATH: join(tmp, "qa.db"),
  PUBLIC_URL: `http://127.0.0.1:${port}`, COOKIE_SECURE: "0",
  CHECKOUT_MODE: "disabled", OWNER_EMAIL: "owner@qa.test",
  SESSION_SECRET: "qa-secret-" + "x".repeat(40),
};
const srv: ChildProcess = spawn("bun", ["run", "dist/server.js"],
  { cwd: join(root, "standalone"), env, stdio: "ignore" });
const B = `http://127.0.0.1:${port}`;
async function req(path: string, opts: RequestInit = {}) {
  const r = await fetch(B + path, { redirect: "manual", ...opts });
  const text = await r.text();
  let json: Record<string, unknown> | null = null;
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* html */ }
  return { status: r.status, headers: r.headers, text, json };
}
const post = (path: string, body: unknown, cookie = "", extra: Record<string, string> = {}) =>
  req(path, { method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...extra }, body: JSON.stringify(body) });
const cookieOf = (r: { headers: Headers }) => (r.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
try {
  let up = false;
  for (let i = 0; i < 60 && !up; i++) {
    try { up = (await fetch(B + "/health")).ok; } catch { /* retry */ }
    if (!up) await new Promise((r) => setTimeout(r, 500));
  }
  check("standalone server starts", up);

  check("phantom workflow page 404s over HTTP", (await req("/workflows/fc-gen-99999")).status === 404);
  check("fc-gen-00000 404s over HTTP, no 500", (await req("/workflows/fc-gen-00000")).status === 404);
  const slash = await req("/pricing/");
  check("trailing slash redirects to canonical", slash.status === 308 && slash.headers.get("location") === "/pricing");
  check("POST to a page is 405", (await req("/pricing", { method: "POST" })).status === 405);
  check("DELETE / is 405", (await req("/", { method: "DELETE" })).status === 405);

  const { readdirSync } = await import("node:fs");
  const publicFiles = readdirSync(join(root, "standalone", "public"));
  const jpg = publicFiles.find((f) => f.endsWith(".jpg"));
  const mp4 = publicFiles.find((f) => f.endsWith(".mp4"));
  const media = jpg ? await req("/" + jpg) : { status: 0, text: "" };
  check("media gallery image serves in standalone", media.status === 200 && media.text.length > 10000);
  const video = mp4 ? await req("/" + mp4, { method: "HEAD" }) : { status: 0 };
  check("walkthrough video serves in standalone", video.status === 200);
  check("path traversal still 404s", (await req("/..%2f..%2fpackage.json")).status === 404);
  const js = await req("/main.js", { headers: { "accept-encoding": "gzip" } });
  check("main.js gzips with cache headers",
    js.headers.get("content-encoding") === "gzip" && (js.headers.get("cache-control") ?? "").includes("max-age"));

  await post("/api/auth/signup", { email: "a@qa.test", password: "LongEnough123!" });
  const loginA = await post("/api/auth/login", { email: "a@qa.test", password: "LongEnough123!" });
  const cA = cookieOf(loginA);
  check("login works", loginA.status === 200 && cA.includes("fc_session="));

  const csrfLogout = await post("/api/auth/logout", {}, cA, { origin: "https://evil.com" });
  check("cross-origin logout refused (CSRF)", csrfLogout.status === 403);
  const meAfter = await req("/api/auth/me", { headers: { cookie: cA } });
  check("session survives CSRF attempt",
    (meAfter.json?.user as { email?: string } | null)?.email === "a@qa.test");
  const csrfCreate = await post("/api/workspace/workflow-create",
    { name: "CSRF", definition: "{}", source: "blank" }, cA, { origin: "https://evil.com" });
  check("cross-origin workspace mutation refused (CSRF)", csrfCreate.status === 403);
  const sameOrigin = await post("/api/workspace/workflows", {}, cA, { origin: B });
  check("same-origin workspace call still works", sameOrigin.status === 200);

  const signupWhileLoggedIn = await post("/api/auth/signup",
    { email: "new@qa.test", password: "LongEnough123!" }, cA);
  check("signup while logged in does not clobber session cookie",
    !(signupWhileLoggedIn.headers.get("set-cookie") ?? "").includes("fc_session="));
  const meStill = await req("/api/auth/me", { headers: { cookie: cA } });
  check("still logged in after signup call",
    (meStill.json?.user as { email?: string } | null)?.email === "a@qa.test");

  const draft = { name: "A flow", steps: [
    { id: "s1", kind: "manual", name: "Start", fields: {} },
    { id: "s2", kind: "email", name: "Send", fields: {
      fromEmail: "a@b.c", toEmail: "{{customer_email}}", subject: "Hi", text: "Hello {{name}}" } },
  ] };
  const created = await post("/api/workspace/workflow-create",
    { name: "A flow", definition: JSON.stringify({ format: "flowcheck-blueprint", version: 2, ...draft }), source: "blank" }, cA);
  check("workflow create works", created.status === 200);
  await post("/api/auth/signup", { email: "b@qa.test", password: "LongEnough123!" });
  const cB = cookieOf(await post("/api/auth/login", { email: "b@qa.test", password: "LongEnough123!" }));
  const listB = await post("/api/workspace/workflows", {}, cB);
  check("tenant B sees none of tenant A's flows",
    Array.isArray(listB.json?.workflows) && (listB.json.workflows as unknown[]).length === 0);
  const wid = String(created.json?.workflowId ?? "");
  const crossDelete = await post("/api/workspace/workflow-delete", { id: wid }, cB);
  check("cross-tenant delete refused", crossDelete.status === 404);
} finally {
  srv.kill("SIGTERM");
}

/* 9. Standalone restore refuses corrupt/wrong files, keeps previous. */
{
  const dest = join(tmp, "restore-dest.db");
  writeFileSync(dest, "previous-database");
  const junk = join(tmp, "junk.db");
  writeFileSync(junk, "not a database at all");
  const run = (args: string[]) => new Promise<{ code: number | null; out: string }>((resolve) => {
    const p = spawn("bun", args, { cwd: root, env: { ...process.env, DATABASE_PATH: dest } });
    let out = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { out += d; });
    p.on("exit", (code) => resolve({ code, out }));
  });
  const bad = await run(["standalone/scripts/restore.ts", junk]);
  check("restore refuses non-SQLite file", bad.code !== 0 && /refusing/i.test(bad.out));
  check("database untouched after refused restore", readFileSync(dest, "utf8") === "previous-database");
}

console.log(`\nqa-overnight-dec25: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
