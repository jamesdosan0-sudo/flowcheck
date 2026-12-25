/* Fix-all 25 Dec 2026 regression suite (readiness list items 1-5,
   15-17 safeguards). Locks in: honest home "runs" copy (live running
   untested), setup guides listing migrations 0001-0011, QA/README
   contradiction correction banners + canonical statement, owner name
   cleanup (Abdul Wali Qureshi, sole owner), thin-content indexing
   batch guard, quality gate failing on thin pages, and the staging
   runbook/script for external items 6-14 with payments left off.
   Local only: reads shipped files, spawns config imports with dummy
   env, touches no live account.
   Run: bun production/tests/fix-all-dec25.ts */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

let pass = 0;
let fail = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.log(`FAIL ${name}${detail ? ` -- ${detail}` : ""}`); }
}
const root = join(import.meta.dir, "..", "..");
const read = (rel: string): string => readFileSync(join(root, rel), "utf8");

/* --- 2. Home/product copy: no unqualified "runs" claim --- */
const app = read("client/src/App.tsx");
check("2 home headline does not claim it runs",
  !app.includes("builds it, tests it, runs it") &&
  app.includes("builds it and tests it with pretend connections"));
check("2 home subcopy says live running untested",
  /live running with real accounts is\s+not tested yet/i.test(app));
check("2 footer honest", app.includes("Live running with real accounts is not tested yet"));
const flop = read("client/src/flopFix.tsx");
check("2 does/does-not honest", flop.includes("Does not claim live running yet") &&
  !flop.includes("builds, tests and runs message workflows"));
const pages = read("production/lib/pages.ts");
check("2 SSR pages honest, no runner contradiction",
  pages.includes("live running with real accounts is not tested yet") &&
  !pages.includes("act as an automation runner or execution engine") &&
  !pages.includes("builds, tests and runs"));

/* --- 3. Setup guides list migrations to 0011 --- */
for (const rel of ["README.md", "production/README.md", "database/README.md", "docs/az-launch-status.md"]) {
  const s = read(rel);
  check(`3 ${rel} migrations to 0011`, s.includes("0011") && !/0001[–-]000[789]\b/.test(s.replace(/0011/g, "")) || s.includes("0001–0011") || s.includes("0001-0011"));
}
const prodReadme = read("production/README.md");
check("3 production runbook commands include 0010+0011 both dialects",
  prodReadme.includes("postgres/0010_account_self_service.sql") &&
  prodReadme.includes("postgres/0011_llm_any_model.sql") &&
  prodReadme.includes("sqlite/0010_account_self_service.sql") &&
  prodReadme.includes("sqlite/0011_llm_any_model.sql") &&
  prodReadme.includes("ALL ELEVEN"));
for (const dialect of ["postgres", "sqlite"]) {
  const files = readdirSync(join(root, "production", "db", dialect))
    .filter((f) => f.endsWith(".sql")).sort();
  check(`3 ${dialect} migration files 0001-0011 no gaps`,
    files.length === 11 && files[0]!.startsWith("0001") && files[10]!.startsWith("0011"));
}

/* --- 4. QA vs README contradiction resolved --- */
check("4 README canonical statement", read("README.md").includes("Does FlowCheck run workflows? (canonical statement"));
for (const rel of ["docs/deep-qa-dec24.md", "docs/qa-pass-fail-report-dec23.md"]) {
  check(`4 ${rel} correction banner`, read(rel).includes("Correction (25 Dec 2026)"));
}
check("4 flop-fix plan updated", read("docs/flop-fix-plan.md").includes("Live running untested (updated 25 Dec 2026"));

/* --- 5 + 17. Owner name cleanup and ownership --- */
const shippedTextDirs = ["client/src", "server/src", "production/lib", "production/tests",
  "production/scripts", "api", "docs", "database", "engine", "scripts", "standalone/src"];
const formerName = "Far" + "han";
let farhanHits = 0;
const scan = (dir: string): void => {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) { if (entry.name !== "public" && entry.name !== ".build-src") scan(rel); }
    else if (/\.(ts|tsx|md|sql|py|json|yml|yaml|mjs)$/.test(entry.name) &&
      entry.name !== "reference-engine-architecture-study.md" &&
      entry.name !== "fix-all-dec25.ts") {
      if (read(rel).includes(formerName)) farhanHits++;
    }
  }
};
for (const d of shippedTextDirs) scan(d);
for (const rel of ["README.md", "DATA-PLAN.md", "middleware.ts", "production/README.md", "standalone/README.md"])
  if (read(rel).includes(formerName)) farhanHits++;
check("5 no former name in shipped code comments/docs", farhanHits === 0, `${farhanHits} files`);
check("17 ownership doc sole owner", existsSync(join(root, "docs/OWNERSHIP.md")) &&
  read("docs/OWNERSHIP.md").includes("Abdul Wali Qureshi") &&
  read("docs/OWNERSHIP.md").includes("sole owner"));

/* --- 15/16. Thin-content indexing guard + quality gate --- */
const configRun = (extraEnv: Record<string, string>): { code: number; out: string } => {
  const env: Record<string, string> = { ...process.env } as Record<string, string>;
  delete env.SEO_INDEX_GROWTH_ACK;
  Object.assign(env, extraEnv);
  const proc = Bun.spawnSync(
    ["bun", "-e", "const { config } = await import('./production/lib/config.ts'); console.log('batch=' + config.indexBatch);"],
    { cwd: root, env });
  return { code: proc.exitCode, out: proc.stdout.toString() + proc.stderr.toString() };
};
const batch300 = configRun({ SEO_INDEX_BATCH: "300" });
check("16 batch 300 allowed (first release cap)", batch300.code === 0 && batch300.out.includes("batch=300"), batch300.out.slice(0, 200));
const batch1000 = configRun({ SEO_INDEX_BATCH: "1000" });
check("15/16 batch 1000 blocked without coverage ack",
  batch1000.code !== 0 && batch1000.out.includes("thin-content guard"), batch1000.out.slice(0, 200));
const batchAll = configRun({ SEO_INDEX_BATCH: "all" });
check("15/16 batch all blocked without coverage ack", batchAll.code !== 0);
const batchAck = configRun({ SEO_INDEX_BATCH: "1000", SEO_INDEX_GROWTH_ACK: "coverage-checked" });
check("16 batch 1000 allowed after coverage ack", batchAck.code === 0 && batchAck.out.includes("batch=1000"), batchAck.out.slice(0, 200));
check("15 quality gate fails on thin pages",
  read("production/tests/quality-gate.ts").includes("dupIntro + thin +"));
check("16 env example documents guard", read(".env.example").includes("SEO_INDEX_GROWTH_ACK"));

/* --- 6-14. Staging preparation, payments left off --- */
const runbook = read("docs/staging-runbook.md");
check("6-14 staging runbook covers every external item",
  ["Domain and hosting", "Email", "Connectors", "Gemini", "Production database",
   "Real phones and Safari", "Docker", "Real users", "Evidence checklist"]
    .every((h) => runbook.includes(h)));
check("7 payments left for now in runbook",
  runbook.includes("left for now") && runbook.includes("PAYMENTS_ENABLED=0"));
check("staging-check script exists and is read-only labelled",
  existsSync(join(root, "production/scripts/staging-check.ts")) &&
  read("production/scripts/staging-check.ts").includes("never prints secret values"));

console.log(`fix-all-dec25: ${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
