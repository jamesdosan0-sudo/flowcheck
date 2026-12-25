/* Staging readiness check (read-only). Reports what is configured by
   NAME and status only - never prints secret values. With STAGING_URL
   set it also probes the staging host: health, noindex header,
   robots disallow-all and empty sitemap while indexing is off.
   It changes nothing and proves nothing about live accounts; the
   human evidence checklist lives in docs/staging-runbook.md.
   Run: bun production/scripts/staging-check.ts
        STAGING_URL=https://staging.example.com bun production/scripts/staging-check.ts */

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..", "..");
let fail = 0;
const line = (ok: boolean, name: string, detail = ""): void => {
  console.log(`${ok ? "OK  " : "TODO"} ${name}${detail ? ` -- ${detail}` : ""}`);
  if (!ok) fail++;
};

/* Migrations: both dialects must carry 0001-0011 with no gaps, so a
   staging deploy can never silently stop at 0009. */
for (const dialect of ["postgres", "sqlite"]) {
  const dir = join(root, "production", "db", dialect);
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".sql")).sort() : [];
  const nums = files.map((f) => f.slice(0, 4));
  const expected = Array.from({ length: 11 }, (_, i) => String(i + 1).padStart(4, "0"));
  line(JSON.stringify(nums) === JSON.stringify(expected),
    `migrations ${dialect} 0001-0011 complete`, files.join(", ") || "none found");
}

/* Safe defaults: payments and indexing stay off in staging. */
const env = (n: string): string => (process.env[n] ?? "").trim();
line(env("PAYMENTS_ENABLED") !== "1" && env("PADDLE_CHECKOUT_READY") !== "1",
  "payments left off", "PAYMENTS_ENABLED and PADDLE_CHECKOUT_READY must stay 0 in staging");
line(env("SEO_INDEXING").toLowerCase() !== "on",
  "indexing off", "SEO_INDEXING must stay off until domain + coverage checks pass");
const batch = env("SEO_INDEX_BATCH") || "100";
line(["0", "100", "300"].includes(batch) || env("SEO_INDEX_GROWTH_ACK") === "coverage-checked",
  "index batch within first-release cap", `SEO_INDEX_BATCH=${batch} (above 300 needs SEO_INDEX_GROWTH_ACK=coverage-checked)`);

/* Presence only - values are never printed. */
for (const [name, why] of [
  ["DATABASE_PROVIDER", "set to neon or turso for staging"],
  ["SESSION_SECRET", "32+ random chars"],
  ["CRON_SECRET", "worker endpoint refuses calls without it"],
  ["FC_ENCRYPTION_KEY", "required before saving any connector credential"],
  ["EMAIL_PROVIDER", "resend/postmark/webhook for verify + reset mail"],
  ["EMAIL_FROM", "verified sender on the real domain"],
  ["SUPPORT_EMAIL", "real monitored mailbox; never invented"],
  ["GEMINI_API_KEY", "optional; only for the real-key AI test"],
] as const) {
  const set = env(name) !== "" && env(name) !== "none";
  line(set, `${name} configured`, set ? "present (value hidden)" : why);
}
if (env("SESSION_SECRET") && env("SESSION_SECRET").length < 32)
  line(false, "SESSION_SECRET length", "shorter than 32 chars");

const stagingUrl = env("STAGING_URL").replace(/\/$/, "");
if (!stagingUrl) {
  console.log("TODO STAGING_URL not set -- deploy staging, then re-run with STAGING_URL=https://<staging-host>");
  fail++;
} else {
  const probe = async (path: string): Promise<Response | null> => {
    try { return await fetch(`${stagingUrl}${path}`, { redirect: "manual" }); }
    catch { return null; }
  };
  const live = await probe("/health/live");
  line(live?.ok === true, "staging /health/live", live ? `HTTP ${live.status}` : "unreachable");
  const ready = await probe("/health/ready");
  line(ready?.ok === true, "staging /health/ready (DB migrated 0001-0011)",
    ready ? `HTTP ${ready.status}` : "unreachable");
  const home = await probe("/");
  const robotsHeader = home?.headers.get("x-robots-tag") ?? "";
  line(robotsHeader.includes("noindex"), "staging sends x-robots-tag noindex",
    robotsHeader || "header missing");
  const robots = await probe("/robots.txt");
  const robotsText = robots ? await robots.text() : "";
  line(/Disallow:\s*\//.test(robotsText), "staging robots.txt disallows all while indexing is off");
  const sitemap = await probe("/sitemap.xml");
  const sitemapText = sitemap ? await sitemap.text() : "";
  line(!sitemapText.includes("<loc>"), "staging sitemap empty while indexing is off");
}

console.log(fail === 0
  ? "STAGING CHECK PASS (configuration only; live-account evidence still comes from docs/staging-runbook.md)"
  : `STAGING CHECK: ${fail} item(s) still TODO - see docs/staging-runbook.md`);
process.exit(fail === 0 ? 0 : 1);
