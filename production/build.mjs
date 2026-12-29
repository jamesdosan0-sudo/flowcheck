// Vercel build: bundle the exact FlowCheck client source into public/.
// Run by vercel.json buildCommand (bun production/build.mjs) and locally
// for verification. The app shell carries meta robots noindex unless the
// single indexing switch (SEO_INDEXING=on + SITE_URL) has been flipped.
import tailwind from "bun-plugin-tailwind";
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const shim = (name) => join(root, "standalone", "src", "shims", name);
const buildSrc = join(import.meta.dir, ".build-src");
rmSync(buildSrc, { recursive: true, force: true });
cpSync(join(root, "client", "src"), buildSrc, { recursive: true });
/* The preview-only actionFields macro does not exist outside the
   preview runtime (fresh-zip build proved it). Strip it from EVERY
   client file and substitute the same server limits as static props,
   so a clean Vercel install builds without the preview SDK. */
const STATIC_FIELDS = 'const FIELDS = { submitEntry: { url: { maxLength: 500 }, title: { maxLength: 200 }, note: { maxLength: 1000 }, useCase: { maxLength: 300 }, pain: { maxLength: 300 }, website: { maxLength: 200 } }, describeRecommend: { problem: { maxLength: 500, minLength: 8 } }, ownLibrary: { query: { maxLength: 120 } }, analyzeBlueprint: { raw: { maxLength: 2000000 } }, aiAssist: { problem: { maxLength: 2000 } }, llmCreatePrompt: { problem: { maxLength: 2000 } }, llmExport: { definition: { maxLength: 2000000 } }, llmValidate: { raw: { maxLength: 2000000 } } };';
for (const name of readdirSync(buildSrc)) {
  if (!/\.(tsx?|jsx?)$/.test(name)) continue;
  const file = join(buildSrc, name);
  const source = readFileSync(file, "utf8");
  if (!source.includes("actionFields")) continue;
  writeFileSync(file, source
    .replace(/import \{ actionFields \}.*\n/, "")
    .replace("const FIELDS = actionFields<typeof Actions>();", STATIC_FIELDS));
}

const outdir = join(root, "public");
rmSync(outdir, { recursive: true, force: true });
const result = await Bun.build({
  entrypoints: [join(buildSrc, "main.tsx")],
  outdir,
  target: "browser",
  minify: true,
  plugins: [
    tailwind,
    {
      name: "sdk-shims",
      setup(build) {
        build.onResolve({ filter: /^@hatch\/space-sdk\/client$/ }, () => ({ path: shim("sdk-client.tsx") }));
        build.onResolve({ filter: /^@hatch\/space-sdk$/ }, () => ({ path: shim("sdk-server.ts") }));
      },
    },
  ],
});
if (!result.success) { for (const log of result.logs) console.error(log); process.exit(1); }

const indexing = process.env.SEO_INDEXING === "on" && Boolean(process.env.SITE_URL);
const siteUrl = (process.env.SITE_URL ?? "").replace(/\/$/, "");
await Bun.write(join(outdir, "index.html"), `<!doctype html>
<html lang="en"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="color-scheme" content="light dark" />
<meta name="robots" content="${indexing ? "index, follow" : "noindex, nofollow"}" />
<title>FlowCheck: 30,100 own workflows, each with its own AI agent</title>
<meta name="description" content="Describe your problem and get a workflow blueprint plus its own agent blueprint and setup help. Runner MVP local/mock tested; live sending needs your own accounts connected in production. 20,000 normal, 10,000 premium, 100 flagship own workflows. Free to browse; Pro $15/month; Lifetime Founding $150." />
${indexing ? `<link rel="canonical" href="${siteUrl}/" />` : ""}
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%231a1a20'/%3E%3Cpath d='M18 34l10 10 18-22' stroke='%23d92d57' stroke-width='8' fill='none' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E" />
<link rel="stylesheet" href="/main.css" /></head>
<body><div data-generated-space-root=""></div>
<script type="module" src="/main.js"></script></body></html>`);
console.log("FlowCheck client built to public/:", result.outputs.map((o) => o.path.split("/").pop()).join(", "),
  "| indexing:", indexing ? "ON" : "OFF (noindex)");
