// Build the standalone client AND a self-contained server bundle from the
// exact product source, swapping the Muse SDK for local shims.
// Run from standalone/: bun install && bun run build
// No top-level install is needed or wanted: the root package points at a
// builder-machine SDK file, so every dependency here is standalone's own.
import tailwind from "bun-plugin-tailwind";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const root = join(import.meta.dir, "..");
const standalone = import.meta.dir;
const shim = (name: string) => join(standalone, "src", "shims", name);

/* Client: copy source so the Muse macro import can be replaced with plain
   input attributes (macros only exist in the Muse bundler). The copy
   lives inside standalone/, so react/react-query resolve from
   standalone/node_modules. */
const buildSrc = join(standalone, ".build-src");
rmSync(buildSrc, { recursive: true, force: true });
cpSync(join(root, "client", "src"), buildSrc, { recursive: true });
/* Every client file, not a named few: aiPanel.tsx also uses the
   macro, and missing it broke the standalone build (MacroNotFound,
   v0.6.0 QA) and blanked the production builder. */
for (const file of readdirSync(buildSrc)) {
  if (!/\.(tsx?|jsx?)$/.test(file)) continue;
  const path = join(buildSrc, file);
  if (!readFileSync(path, "utf8").includes("actionFields")) continue;
  writeFileSync(path, readFileSync(path, "utf8")
    .replace(/import \{ actionFields \}.*\n/g, "")
    .replace("const FIELDS = actionFields<typeof Actions>();",
      'const FIELDS = { submitEntry: { url: { maxLength: 500 }, title: { maxLength: 200 }, note: { maxLength: 1000 }, useCase: { maxLength: 300 }, pain: { maxLength: 300 }, website: { maxLength: 200 } }, describeRecommend: { problem: { maxLength: 500, minLength: 8 } }, ownLibrary: { query: { maxLength: 120 } }, analyzeBlueprint: { raw: { maxLength: 2000000 } }, aiAssist: { problem: { maxLength: 2000 } }, llmCreatePrompt: { problem: { maxLength: 2000 } }, llmExport: { definition: { maxLength: 2000000 } }, llmValidate: { raw: { maxLength: 2000000 } } };'));
}
const clientResult = await Bun.build({
  entrypoints: [join(buildSrc, "main.tsx")],
  outdir: join(standalone, "public"),
  target: "browser",
  minify: true,
  plugins: [
    tailwind,
    {
      name: "sdk-shims",
      setup(build) {
        build.onResolve({ filter: /^@hatch\/space-sdk\/client$/ }, () => ({ path: shim("sdk-client.tsx") }));
        build.onResolve({ filter: /^@hatch\/space-sdk$/ }, () => ({ path: shim("sdk-server.ts") }));
        build.onResolve({ filter: /^@hatch\/space-sdk\/fields$/ }, () => ({ path: shim("sdk-fields.ts") }));
      },
    },
  ],
});
if (!clientResult.success) { for (const log of clientResult.logs) console.error(log); process.exit(1); }
await Bun.write(join(standalone, "public", "index.html"), `<!doctype html>
<html lang="en"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="color-scheme" content="light dark" />
<meta name="robots" content="noindex, nofollow" />
<title>FlowCheck: 30,100 own workflows, each with its own AI agent</title>
<meta name="description" content="Describe your problem and get a workflow plus its own agent blueprint. 20,000 normal, 10,000 premium, 100 flagship own workflows. Free to browse; Pro $15/month; Lifetime Founding $150, then $299." />
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%231a1a20'/%3E%3Cpath d='M18 34l10 10 18-22' stroke='%23d92d57' stroke-width='8' fill='none' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E" />
<link rel="stylesheet" href="/main.css" /></head>
<body><div data-generated-space-root=""></div>
<script type="module" src="/main.js"></script></body></html>`);

/* Server: bundle actions, library, pages and dependencies into one file.
   drizzle-orm and zod resolve from standalone/node_modules even though
   the source files live at the repo root; the SDK resolves to the shim. */
const resolveFromStandalone = (spec: string): string => Bun.resolveSync(spec, standalone);
const serverResult = await Bun.build({
  entrypoints: [join(standalone, "src", "server.ts")],
  outdir: join(standalone, "dist"),
  target: "bun",
  minify: false,
  plugins: [{
    name: "standalone-deps",
    setup(build) {
      build.onResolve({ filter: /^@hatch\/space-sdk(\/.*)?$/ }, () => ({ path: shim("sdk-server.ts") }));
      build.onResolve({ filter: /^drizzle-orm(\/.*)?$/ }, (args) => ({ path: resolveFromStandalone(args.path) }));
      build.onResolve({ filter: /^zod(\/.*)?$/ }, (args) => ({ path: resolveFromStandalone(args.path) }));
    },
  }],
});
if (!serverResult.success) { for (const log of serverResult.logs) console.error(log); process.exit(1); }

/* Migrations travel with the bundle so the built standalone folder runs
   without reaching back into the repo root at runtime. */
const migrationsOut = join(standalone, "dist", "migrations");
mkdirSync(migrationsOut, { recursive: true });
for (const file of ["0001_initial.sql", "0002_workflow_directory.sql", "0003_quality_security_submissions.sql",
  "0004_workflow_audit.sql", "0005_workflow_indexes.sql", "0006_remove_third_party_catalog.sql",
  "0007_drop_catalog_tables.sql", "0008_flop_fix_founding_events_saved.sql"]) {
  const src = join(root, "drizzle", file);
  if (existsSync(src)) cpSync(src, join(migrationsOut, file));
}
console.log("standalone built: client public/ + server dist/server.js + dist/migrations/");
