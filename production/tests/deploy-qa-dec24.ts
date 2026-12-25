/* Deploy QA regression (24 Dec 2026): Vercel build deps, /actions
   rewrite, ESM .js imports, Turso pipeline errors, README migration
   order, null/prototype action names, payments typecheck coverage.
   Local/test only: dummy SQLite, simulated Turso payloads, no live
   Vercel/Neon/Turso/payment/email. Run: bun production/tests/deploy-qa-dec24.ts */

import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

process.env.DATABASE_PROVIDER = "sqlite-local";
process.env.SQLITE_PATH = join(import.meta.dir, "deploy-qa-test.db");
process.env.SESSION_SECRET = "deploy-qa-dummy-session-secret-0123456789";
delete process.env.SITE_URL;
delete process.env.PAYMENTS_ENABLED;
rmSync(process.env.SQLITE_PATH, { force: true });

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}
const root = join(import.meta.dir, "..", "..");

/* 1. Root deploy manifest declares registry deps, no builder paths. */
/* In the zip, the deploy manifest IS the root package.json. */
const manifestPath = existsSync(join(root, "production", "package.deploy.json"))
  ? join(root, "production", "package.deploy.json") : join(root, "package.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
  dependencies: Record<string, string>; devDependencies: Record<string, string>; scripts: Record<string, string>;
};
check("deploy manifest has bun-plugin-tailwind (registry)",
  /^\d+\.\d+\.\d+$/.test(manifest.devDependencies["bun-plugin-tailwind"] ?? ""));
check("deploy manifest has @vercel/functions (registry)",
  /^\d+\.\d+\.\d+$/.test(manifest.dependencies["@vercel/functions"] ?? ""));
check("deploy manifest has no file: builder paths",
  !JSON.stringify(manifest).includes("file:"));
check("typecheck script covers api/production + client/server + standalone",
  manifest.scripts.typecheck?.includes("production/tsconfig.json") === true &&
  manifest.scripts.typecheck?.includes("client/tsconfig.deploy.json") === true &&
  manifest.scripts.typecheck?.includes("standalone/tsconfig.json") === true);

/* 2. /actions rewrite exists (browser POSTs /actions, Vercel serves /api/actions). */
const vercel = JSON.parse(readFileSync(join(root, "vercel.json"), "utf8")) as {
  rewrites: { source: string; destination: string }[];
};
check("vercel.json rewrites /actions -> /api/actions",
  vercel.rewrites.some((r) => r.source === "/actions" && r.destination === "/api/actions"));

/* 3. Every relative import in api/, production/lib, server/src has .js. */
let extensionless: string[] = [];
for (const tree of ["api", "production/lib", "production/scripts", "server/src", "standalone/src"]) {
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== ".build-src") walk(path); continue; }
      if (!/\.tsx?$/.test(entry.name)) continue;
      const src = readFileSync(path, "utf8");
      for (const m of src.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)["'](\.{1,2}\/[^"']+)["']/g)) {
        if (!/\.(js|mjs|json|css)$/.test(m[1]!)) extensionless.push(`${path}: ${m[1]}`);
      }
    }
  };
  walk(join(root, tree));
}
check("all relative imports carry .js extension (plain Node ESM loads)",
  extensionless.length === 0, extensionless.slice(0, 5).join("; "));

/* 5. README lists migrations 0001+0002+0003(+0004) together, in order. */
const readme = readFileSync(join(root, "production", "README.md"), "utf8");
const pgOrder = ["0001_init.sql", "0002_flop_fix.sql", "0003_security_fc31_38.sql", "0004_deep_qa_dec24.sql", "0005_tenants_vault_usage.sql", "0006_gemini_ai.sql", "0007_az_launch_fixes.sql"]
  .map((f) => readme.indexOf(`psql "$DATABASE_URL" -f production/db/postgres/${f}`));
check("README postgres migrations together in exact order",
  pgOrder.every((i) => i >= 0) && pgOrder.every((v, i) => i === 0 || v > pgOrder[i - 1]!));
const liteOrder = ["0001_init.sql", "0002_flop_fix.sql", "0003_security_fc31_38.sql", "0004_deep_qa_dec24.sql", "0005_tenants_vault_usage.sql", "0006_gemini_ai.sql", "0007_az_launch_fixes.sql"]
  .map((f) => readme.indexOf(`turso db shell flowcheck < production/db/sqlite/${f}`));
check("README turso migrations together in exact order",
  liteOrder.every((i) => i >= 0) && liteOrder.every((v, i) => i === 0 || v > liteOrder[i - 1]!));

/* Runtime checks against the real handlers on a dummy DB. */
const { getDb, parseTursoPipeline } = await import("../lib/db.js");
const actionsApi = await import("../../api/actions.js");
const health = await import("../../api/health.js");
const db = getDb();
for (const f of ["0001_init.sql", "0002_flop_fix.sql", "0003_security_fc31_38.sql", "0004_deep_qa_dec24.sql", "0005_tenants_vault_usage.sql", "0006_gemini_ai.sql", "0007_az_launch_fixes.sql", "0008_qa_v060_fixes.sql", "0009_qa_v061_fixes.sql", "0010_account_self_service.sql", "0011_llm_any_model.sql"])
  await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", f), "utf8"));

/* 4. Turso pipeline errors throw; ok results parse; empty throws. */
let tursoThrew = false;
try {
  parseTursoPipeline({ results: [{ type: "error", error: { message: "no such table: founding_counter" } }] });
} catch (e) { tursoThrew = e instanceof Error && e.message.includes("no such table"); }
check("simulated Turso missing-table error throws (not empty result)", tursoThrew);
const tursoRows = parseTursoPipeline({
  results: [{ type: "ok", response: { result: { cols: [{ name: "n" }], rows: [[{ value: "7" }]] } } }],
});
check("Turso ok pipeline result parses rows", tursoRows[0]?.n === "7");
let emptyThrew = false;
try { parseTursoPipeline({ results: [] }); } catch { emptyThrew = true; }
check("Turso empty pipeline result throws", emptyThrew);

/* Health ready is 503 when the DB errors (missing table), 200 when ok. */
const brokenDb = {
  provider: "turso",
  query: async (): Promise<never> => { throw new Error("Database query failed: no such table: founding_counter"); },
  one: async (): Promise<never> => { throw new Error("Database query failed: no such table: founding_counter"); },
  exec: async (): Promise<void> => {},
};
const brokenReady = await health.readyResponse(brokenDb);
check("health/ready 503 on DB error (missing table)", brokenReady.status === 503);
const okReady = await health.readyResponse(db);
check("health/ready 200 on migrated dummy DB", okReady.status === 200, `status=${okReady.status}`);

/* 6. null/invalid/prototype action names: plain 400, no internal leak. */
const post = (raw: string): Promise<Response> =>
  actionsApi.POST(new Request("http://localhost/actions", {
    method: "POST", headers: { "content-type": "application/json" }, body: raw,
  }));
const leak = /undefined|not a function|TypeError|Cannot read|stack|\.ts:\d+/i;
for (const [name, raw] of [
  ["null body", "null"],
  ["array body", "[]"],
  ["string body", "\"getHome\""],
  ["number body", "42"],
  ["toString action", JSON.stringify({ action: "toString", args: {} })],
  ["constructor action", JSON.stringify({ action: "constructor", args: {} })],
  ["__proto__ action", JSON.stringify({ action: "__proto__", args: {} })],
  ["hasOwnProperty action", JSON.stringify({ action: "hasOwnProperty", args: {} })],
  ["unknown action", JSON.stringify({ action: "nope", args: {} })],
  ["missing action", JSON.stringify({ args: {} })],
  ["null args", JSON.stringify({ action: "getHome", args: null })],
  ["array args", JSON.stringify({ action: "getHome", args: [] })],
] as const) {
  const res = await post(raw);
  const text = await res.text();
  check(`/actions ${name} -> plain 400, no leak`,
    res.status === 400 && !leak.test(text), `status=${res.status} body=${text.slice(0, 120)}`);
}

/* 2b. Valid actions route through /api/actions handler (the rewrite target):
   library search, agents, Fix Tools lock, save (logged out) all answer. */
const call = async (action: string, args: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> => {
  const res = await post(JSON.stringify({ action, args }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
const home = await call("getHome", {});
check("getHome via actions handler", home.status === 200 && home.body.ownTotal === 30100);
const library = await call("ownLibrary", { tab: "standard", query: "invoice", industry: "", page: 1 });
check("library search via actions handler",
  library.status === 200 && Array.isArray(library.body.items) && (library.body.total as number) > 0);
const agents = await call("getAgents", {});
check("agents via actions handler", agents.status === 200 && (agents.body.agents as unknown[]).length === 12);
const fix = await call("analyzeBlueprint", { raw: "{}" });
check("Fix Tools free via actions handler", fix.status === 200 && fix.body.ok === true);
const save = await call("saveWorkflow", { workflowRef: "x", title: "X", progress: 0 });
check("saveWorkflow via actions handler (logged out, local save)",
  save.status === 200 && save.body.ok === true);

console.log(`\nDeploy QA: ${passed} PASS / ${failed} FAIL`);
if (failed) process.exit(1);
