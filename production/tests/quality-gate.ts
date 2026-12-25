/* Quality gate for all 30,100 workflow page records. Validates unique
   slug/title/meta, missing fields, duplicate intro hash, thin content,
   broken related links and premium/flagship payload leak (record fields
   are whitelisted; rendered HTML is leak-checked on every premium and
   flagship page). Reports counts by tier and batch. This proves page
   readiness only; it does not claim Google indexed anything.
   Run: bun production/tests/quality-gate.ts */

import { createHash } from "node:crypto";
import { APP_PAIRS, agentPage, appPairHub, batchCounts, fixToolsPage, industryHub, pageRank, pageRecord, rankedPages, slugify, workflowPage } from "../lib/pages.js";
import { AGENTS, INDUSTRIES } from "../../server/src/ownLibrary.js";

const ranked = rankedPages();
const slugs = new Set<string>(), titles = new Set<string>(), metas = new Set<string>(), intros = new Set<string>();
let missing = 0, dupTitle = 0, dupMeta = 0, dupIntro = 0, thin = 0, brokenRelated = 0, leaks = 0;
const byTier = { flagship: 0, premium: 0, normal: 0 };
const wordCounts: Record<string, number[]> = { flagship: [], premium: [], normal: [] };
const TARGETS: Record<string, [number, number]> = { normal: [450, 650], premium: [700, 1000], flagship: [1000, 1400] };
const t0 = Date.now();

for (const r of ranked) {
  byTier[r.tier]++;
  if (slugs.has(r.slug)) missing++;
  slugs.add(r.slug);
  const rec = pageRecord(r.slug);
  if (!rec || !rec.title || !rec.meta || !rec.intro || !rec.steps.length || !rec.agentName ||
      !rec.checklistSummary.length || !rec.failureModes.length || rec.faq.length < 3) { missing++; continue; }
  if (titles.has(rec.title)) dupTitle++; titles.add(rec.title);
  if (metas.has(rec.meta)) dupMeta++; metas.add(rec.meta);
  const introHash = createHash("sha256").update(rec.intro).digest("hex");
  if (intros.has(introHash)) dupIntro++; intros.add(introHash);
  const words = `${rec.intro} ${rec.steps.map((s) => s.name).join(" ")} ${rec.faq.map((f) => f.q + f.a).join(" ")}`.split(/\s+/).length;
  if (words < 120) thin++;
  for (const rel of rec.related) if (pageRank(rel) < 0) brokenRelated++;
  const html = workflowPage(r.slug, { indexing: false, siteUrl: "", batch: 0 }) ?? "";
  const main = /<main>([\s\S]*?)<\/main>/.exec(html)?.[1] ?? "";
  wordCounts[r.tier].push(main.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length);
  if (r.tier !== "normal" &&
      (html.includes("You are the") || html.includes('"steps"') || html.includes("recipientPhoneNumber\":")))
    leaks++;
}

console.log(`pages=${ranked.length} flagship=${byTier.flagship} premium=${byTier.premium} normal=${byTier.normal}`);
for (const batch of [0, 300, 1000, 3000, 10000, 30100])
  console.log(`batch ${batch === 30100 ? "all" : batch}:`, JSON.stringify(batchCounts(batch)));
console.log(`unique slugs=${slugs.size} titles=${titles.size} metas=${metas.size} intros=${intros.size}`);
console.log(`missing=${missing} dupTitle=${dupTitle} dupMeta=${dupMeta} dupIntro=${dupIntro} thin=${thin} brokenRelated=${brokenRelated} premiumLeaks=${leaks}`);
console.log(`gate time ${((Date.now() - t0) / 1000).toFixed(1)}s`);
let wordFail = 0;
for (const tier of ["normal", "premium", "flagship"] as const) {
  const arr = [...wordCounts[tier]!].sort((a, b) => a - b);
  const median = arr[Math.floor(arr.length / 2)] ?? 0;
  const [lo, hi] = TARGETS[tier]!;
  const out = arr.filter((w) => w < lo || w > hi).length;
  wordFail += out;
  console.log(`words ${tier}: median=${median} range=${arr[0]}-${arr[arr.length - 1]} target=${lo}-${hi} outOfTarget=${out}`);
}
const mainWords = (h: string | null): number =>
  ((/<main>([\s\S]*?)<\/main>/.exec(h ?? "")?.[1] ?? "").replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length);
const hubWords = INDUSTRIES.map((i) => mainWords(industryHub(slugify(i), { indexing: false, siteUrl: "", batch: 0 })));
const pairWords = APP_PAIRS.map((p) => mainWords(appPairHub(p.slug, { indexing: false, siteUrl: "", batch: 0 })));
const agentWords = AGENTS.map((a) => mainWords(agentPage(a.id, { indexing: false, siteUrl: "", batch: 0 })));
const toolsWords = mainWords(fixToolsPage({ indexing: false, siteUrl: "", batch: 0 }));
console.log(`words industryHub: range=${Math.min(...hubWords)}-${Math.max(...hubWords)} target=600-900`);
console.log(`words appPairHub: range=${Math.min(...pairWords)}-${Math.max(...pairWords)} target=700-1000`);
console.log(`words agentPage: range=${Math.min(...agentWords)}-${Math.max(...agentWords)} target=700-1200`);
console.log(`words fixToolsPage: ${toolsWords} target=700-1200`);
wordFail += hubWords.filter((w) => w < 600 || w > 900).length;
wordFail += pairWords.filter((w) => w < 700 || w > 1000).length;
wordFail += agentWords.filter((w) => w < 700 || w > 1200).length;
if (toolsWords < 700 || toolsWords > 1200) wordFail++;
const fail = missing + dupTitle + dupMeta + dupIntro + thin + brokenRelated + leaks + wordFail;
console.log(fail === 0 ? "QUALITY GATE PASS" : "QUALITY GATE FAIL");
process.exit(fail ? 1 : 0);
