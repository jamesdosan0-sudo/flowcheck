/* FlowCheck production configuration. Every switch is an environment
   variable; nothing secret or launch-specific is hard-coded.
   Monetization (25 Dec 2026 owner decision): FREE for everyone, no
   login, no subscription. Revenue is advertising (AdSense) once the
   owner configures a real publisher/slot on a real domain. Checkout is
   disabled in this mode regardless of legacy payment variables.
   Defaults stay safe: indexing OFF (noindex everywhere), no email
   provider, no database, ads unconfigured (labelled placeholders). */

export type DbProvider = "neon" | "turso" | "sqlite-local" | "none";
export type PaymentProvider = "paddle" | "creem" | "polar" | "none";
export type EmailProvider = "resend" | "postmark" | "webhook" | "none";

const env = (name: string, fallback = ""): string => (process.env[name] ?? fallback).trim();
import { parseAdsConfig, type AdsConfig } from "../../server/src/monetization.js";
const flag = (name: string): boolean => ["1", "true", "yes", "on"].includes(env(name).toLowerCase());

/* Invalid environment values fail startup, never silently fall back
   to a default the operator did not choose (audit P1). A typo like
   DATABASE_PROVIDER=neonn or PAYMENTS_ENABLED=ture must stop the
   deploy with a plain message, not run with payments/database in an
   unexpected state. Unset/empty still means the safe default. */
function enumEnv<T extends string>(name: string, allowed: readonly T[], fallback: T): T {
  const value = env(name).toLowerCase();
  if (!value) return fallback;
  if ((allowed as readonly string[]).includes(value)) return value as T;
  throw new Error(
    `${name}="${process.env[name]}" is not valid. Use one of: ${allowed.join(", ")} (or leave it unset for "${fallback}"). Refusing to start with a guessed configuration.`);
}
function flagEnv(name: string): boolean {
  const value = env(name).toLowerCase();
  if (!value) return false;
  if (["1", "true", "yes", "on"].includes(value)) return true;
  if (["0", "false", "no", "off"].includes(value)) return false;
  throw new Error(
    `${name}="${process.env[name]}" is not valid. Use 1/true/yes/on or 0/false/no/off (or leave it unset). Refusing to start with a guessed configuration.`);
}
function siteUrlEnv(): string {
  const value = env("SITE_URL").replace(/\/$/, "");
  if (!value) return "";
  let url: URL;
  try { url = new URL(value); } catch {
    throw new Error(`SITE_URL="${value}" is not a valid URL. Refusing to start.`);
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !local)
    throw new Error(`SITE_URL must start with https:// (got "${value}"). Refusing to start.`);
  return value;
}

function supportEmailEnv(): string {
  const value = env("SUPPORT_EMAIL");
  if (!value) return "";
  if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(value))
    throw new Error(`SUPPORT_EMAIL="${value}" is not a valid email address. Set a real monitored mailbox or leave it unset; refusing to start with a guessed support address.`);
  return value;
}

export const config = {
  /* Canonical production origin, e.g. https://useflowcheck.com once the
     domain is bought and connected. Empty until then; canonical tags and
     sitemap URLs are only emitted when indexing is switched on. */
  siteUrl: siteUrlEnv(),
  /* THE indexing switch. Default off: meta robots noindex, X-Robots-Tag
     noindex, robots.txt disallow-all, sitemaps empty. Set SEO_INDEXING=on
     (with SITE_URL set) only after domain + integration approval. */
  indexing: ((): boolean => {
    const v = env("SEO_INDEXING").toLowerCase();
    if (v && !["on", "off"].includes(v))
      throw new Error(`SEO_INDEXING="${process.env.SEO_INDEXING}" is not valid. Use on or off. Refusing to start.`);
    return v === "on" && env("SITE_URL") !== "" && !["1","true","yes","on"].includes(env("FC_KILL_INDEXING").toLowerCase());
  })(),
  /* Fast-batch release: 100 (default when indexing is switched on:
     the flagship set only) | 300 | 1000 | 3000 | 10000 | all, or 0
     for nothing indexable. Indexing stays OFF until SEO_INDEXING=on
     with SITE_URL set, so the default batch changes nothing today.
     Start small on purpose: the 30,000 generated workflows come from
     a limited set of business/problem combinations repeated across
     options, so indexing them all at once risks search engines
     treating them as scaled thin content. Grow the batch only as
     the earlier pages earn impressions. Only workflow pages inside
     the current batch are indexable; the rest stay noindex,follow. */
  indexBatch: ((): number => {
    const v = env("SEO_INDEX_BATCH", "100").toLowerCase();
    const n = v === "all" ? 30100 : Number(v);
    if (![0, 100, 300, 1000, 3000, 10000, 30100].includes(n))
      throw new Error(
        `SEO_INDEX_BATCH="${process.env.SEO_INDEX_BATCH}" is not valid. Use 0, 100, 300, 1000, 3000, 10000 or all. Refusing to start.`);
    /* Thin-content guard (25 Dec fix-all): the first release is capped
       at 300 pages (100 flagship + 200 premium). Growing past 300
       requires the operator to state, in env, that the earlier batch
       was actually checked in Search Console coverage/impressions.
       Without that acknowledgement startup refuses, so a copied env
       file can never silently index all 30,100 generated pages. */
    if (n > 300 && env("SEO_INDEX_GROWTH_ACK").toLowerCase() !== "coverage-checked")
      throw new Error(
        `SEO_INDEX_BATCH=${v} is blocked by the thin-content guard. Start at 100-300 pages, check Search Console coverage and impressions, then set SEO_INDEX_GROWTH_ACK=coverage-checked to grow the batch. Refusing to start.`);
    return n;
  })(),
  vercelEnv: env("VERCEL_ENV", "local"), // production | preview | development | local
  isProductionDeploy: env("VERCEL_ENV") === "production",

  dbProvider: enumEnv("DATABASE_PROVIDER", ["neon", "turso", "sqlite-local", "none"] as const, "none"),
  databaseUrl: env("DATABASE_URL"), // Neon/Postgres connection string
  tursoUrl: env("TURSO_DATABASE_URL"),
  tursoToken: env("TURSO_AUTH_TOKEN"),
  sqlitePath: env("SQLITE_PATH", "./flowcheck-local.db"), // local/test ONLY, never production

  emailProvider: enumEnv("EMAIL_PROVIDER", ["resend", "postmark", "webhook", "none"] as const, "none"),
  emailApiKey: env("EMAIL_API_KEY"),
  emailFrom: env("EMAIL_FROM"), // e.g. FlowCheck <hello@your-domain>
  emailWebhookUrl: env("EMAIL_WEBHOOK_URL"),
  supportEmail: supportEmailEnv(), // shown publicly only when set and valid; never invented

  /* Advertising (the only monetization). Invalid publisher/slot values
     fail startup plainly; unset means labelled placeholders, no ad
     script and no ad cookies. See server/src/monetization.ts. */
  ads: ((): AdsConfig => {
    const parsed = parseAdsConfig(process.env);
    if (parsed.invalidReason) throw new Error(`${parsed.invalidReason} Refusing to start with guessed ad configuration.`);
    return parsed;
  })(),
  monetization: "free-ad-supported" as const,

  /* Payments stay disabled until every launch gate is complete.
     Paddle live account for useflowcheck.com (seller 512969) has
     products/prices created, but onboarding is 0%: verification,
     domain approval, default payment link, webhook and tax are
     incomplete, so checkout MUST stay disabled. The product/price
     IDs below are not secrets; they are defaults so the wiring is
     ready, overridable by env. Checkout additionally requires
     PAYMENTS_ENABLED=1, PADDLE_CHECKOUT_READY=1 (set only after
     verification + domain + payment link + webhook are done), a
     Paddle API key and a webhook secret in env. */
  paymentsEnabled: flagEnv("PAYMENTS_ENABLED"),
  paddleCheckoutReady: flagEnv("PADDLE_CHECKOUT_READY"),
  paymentProvider: enumEnv("PAYMENT_PROVIDER", ["paddle", "creem", "polar", "none"] as const, "none"),
  paddleEnv: enumEnv("PADDLE_ENV", ["sandbox", "live"] as const, "sandbox"),
  paddleSellerId: env("PADDLE_SELLER_ID", "512969"),
  paddleApiKey: env("PADDLE_API_KEY"),
  paddleWebhookSecret: env("PADDLE_WEBHOOK_SECRET"),
  paddleProductPro: env("PADDLE_PRODUCT_PRO", "pro_01majm822z1fhvdfwtjz4a8zy6"),
  paddlePricePro: env("PADDLE_PRICE_PRO", "pri_01majm8k6h94tzteqjnj9yb1de"), // $15/month
  paddlePriceProAnnual: env("PADDLE_PRICE_PRO_ANNUAL", "pri_01majm8yxs2n3g1baxx2th2rw1"), // $120/year
  paddleProductLifetimeFounding: env("PADDLE_PRODUCT_LIFETIME_FOUNDING", "pro_01majm9tqvf8nze98m83vn86jx"),
  paddlePriceLifetimeFounding: env("PADDLE_PRICE_LIFETIME_FOUNDING", "pri_01majmadx4b67naa50y2kvjycc"), // $150, first 500 (cap enforced app-side)
  paddleProductLifetime: env("PADDLE_PRODUCT_LIFETIME", "pro_01majmb4j72gzyevmmktpg71p9"),
  paddlePriceLifetime: env("PADDLE_PRICE_LIFETIME", "pri_01majmbk8dkjd6gbc7jnzgabf8"), // $299 after founding cap
  paddleProductAgency: env("PADDLE_PRODUCT_AGENCY", "pro_01majmc8a61pqcg8dpkbtep9vg"),
  paddlePriceAgency: env("PADDLE_PRICE_AGENCY", "pri_01majmcpa9kdetx34c93ybyjzr"), // $49/month
  paddlePriceAgencyAnnual: env("PADDLE_PRICE_AGENCY_ANNUAL", "pri_01majmd4szg3cad5e7krfpsraq"), // $390/year
  paddlePortalUrl: env("PADDLE_CUSTOMER_PORTAL_URL",
    "https://customer-portal.paddle.com/cpl_01kd2m2fxz0k2d4n7j1k9c8v6b"),
  creemApiKey: env("CREEM_API_KEY"),
  creemWebhookSecret: env("CREEM_WEBHOOK_SECRET"),
  /* Every plan maps to its own product (v0.6.0 QA: Agency and
     annual plans charged the Pro monthly product). Checkout for
     these providers stays disabled until every mapping is set. */
  creemProductPro: env("CREEM_PRODUCT_PRO"),
  creemProductProAnnual: env("CREEM_PRODUCT_PRO_ANNUAL"),
  creemProductAgency: env("CREEM_PRODUCT_AGENCY"),
  creemProductAgencyAnnual: env("CREEM_PRODUCT_AGENCY_ANNUAL"),
  creemProductLifetime: env("CREEM_PRODUCT_LIFETIME"),
  creemProductLifetimeFounding: env("CREEM_PRODUCT_LIFETIME_FOUNDING"),
  polarAccessToken: env("POLAR_ACCESS_TOKEN"),
  polarWebhookSecret: env("POLAR_WEBHOOK_SECRET"),
  polarProductPro: env("POLAR_PRODUCT_PRO"),
  polarProductProAnnual: env("POLAR_PRODUCT_PRO_ANNUAL"),
  polarProductAgency: env("POLAR_PRODUCT_AGENCY"),
  polarProductAgencyAnnual: env("POLAR_PRODUCT_AGENCY_ANNUAL"),
  polarProductLifetime: env("POLAR_PRODUCT_LIFETIME"),
  polarProductLifetimeFounding: env("POLAR_PRODUCT_LIFETIME_FOUNDING"),
  /* Vercel Cron sends Authorization: Bearer <CRON_SECRET>. The
     worker endpoint refuses every call while this is unset. */
  cronSecret: env("CRON_SECRET"),
  /* Cron cadence the operator has arranged. vercel.json ships a
     daily schedule so the deploy works on Vercel Hobby (which only
     allows daily cron jobs). FC_CRON_MODE=pro records that the
     operator moved to a per-minute schedule (Vercel Pro cron or an
     external scheduler calling /api/cron/worker with CRON_SECRET);
     it never changes the schedule by itself. */
  cronMode: enumEnv("FC_CRON_MODE", ["hobby", "pro"] as const, "hobby"),

  ownerEmail: env("OWNER_EMAIL").toLowerCase(),
  sessionSecret: env("SESSION_SECRET"),
  foundingCap: 500,
  prices: {
    proMonthly: 15, proAnnual: 120,
    lifetimeFounding: 150, lifetimeAfterFounding: 299,
    agencyMonthly: 49, agencyAnnual: 390,
  },

  /* Credential vault + connector mode. Mock is the default; live
     requires FC_CONNECTOR_MODE=live AND a valid FC_ENCRYPTION_KEY
     (validated in server/src/vault.ts) AND the tenant's own stored
     credential. No real account is connected in this build. */
  connectorMode: enumEnv("FC_CONNECTOR_MODE", ["mock", "live"] as const, "mock"),

  /* Optional Gemini AI helper (free tier, server-side only). The key
     never reaches the browser; a workspace may instead bring its own
     key, encrypted in the vault. AI stays off per workspace until
     the owner opts in and acknowledges the free-tier privacy terms.
     Model validation (free Flash/Flash-Lite/Gemma only) lives in
     server/src/gemini.ts. */
  geminiApiKey: env("GEMINI_API_KEY"),
  geminiModel: env("GEMINI_MODEL", "gemini-flash-lite-latest"),
  encryptionKey: env("FC_ENCRYPTION_KEY"),
  encryptionKeyId: env("FC_ENCRYPTION_KEY_ID", "k1"),
  encryptionKeyPrevious: env("FC_ENCRYPTION_KEY_PREVIOUS"),
  encryptionKeyPreviousId: env("FC_ENCRYPTION_KEY_PREVIOUS_ID", "k0"),
};

export function dbConfigured(): boolean {
  if (config.dbProvider === "neon") return config.databaseUrl !== "";
  if (config.dbProvider === "turso") return config.tursoUrl !== "" && config.tursoToken !== "";
  if (config.dbProvider === "sqlite-local") return !config.isProductionDeploy;
  return false;
}

/** Production safety gate: local SQLite or a missing database must never
 *  silently serve accounts/entitlements on a production deploy. */
export function dbProductionSafe(): boolean {
  if (!config.isProductionDeploy) return dbConfigured();
  return (config.dbProvider === "neon" && config.databaseUrl !== "") ||
    (config.dbProvider === "turso" && config.tursoUrl !== "" && config.tursoToken !== "");
}

export function emailConfigured(): boolean {
  if (config.emailProvider === "resend" || config.emailProvider === "postmark")
    return config.emailApiKey !== "" && config.emailFrom !== "";
  if (config.emailProvider === "webhook") return config.emailWebhookUrl !== "";
  return false;
}

export function checkoutConfigured(): { ready: boolean; reason: string } {
  /* Free, ad-supported product: there is no checkout, subscription or
     paywall to enable. Legacy payment env vars are ignored on purpose
     so a copied old .env can never resurrect charging. */
  return { ready: false, reason: "FlowCheck is free for everyone, supported by advertising. There is no checkout or subscription, and no payment was taken." };
}

/** FC-36: a completed-payment webhook without an order id is rejected.
 *  The only exception is an explicit staging flag, and even then never
 *  on a production deploy and never with a live Paddle environment.
 *  Read dynamically so the policy is exactly what the environment says
 *  at request time. Default: strict. */
export function legacyWebhookOrdersAllowed(): boolean {
  if (!flag("ALLOW_LEGACY_WEBHOOK_ORDERS")) return false;
  if (env("VERCEL_ENV") === "production") return false;
  if (env("PADDLE_ENV", "sandbox") === "live") return false;
  return true;
}

/** Production must never run accounts on a missing or short session secret. */
export function sessionSecretSafe(): boolean {
  if (!config.isProductionDeploy) return true;
  return config.sessionSecret.length >= 32;
}

/* A-Z kill switches and launch guards. Read dynamically so an
   operator can stop a subsystem by changing env and restarting or
   redeploying, without a code change. Checkout/indexing also keep
   their existing hard gates above. */
export type KillSwitch = "checkout" | "connectors" | "dispatch" | "indexing" | "ai" | "signups";
export function killSwitchOn(name: KillSwitch): boolean {
  const key = `FC_KILL_${name.toUpperCase()}`;
  const value = env(key).toLowerCase();
  if (!value) return false;
  if (["1", "true", "yes", "on"].includes(value)) return true;
  if (["0", "false", "no", "off"].includes(value)) return false;
  throw new Error(`${key}="${process.env[key]}" is not valid. Use 1 or 0. Refusing to guess a kill switch.`);
}
export function killSwitches(): Record<KillSwitch, boolean> {
  return {
    checkout: killSwitchOn("checkout"), connectors: killSwitchOn("connectors"),
    dispatch: killSwitchOn("dispatch"), indexing: killSwitchOn("indexing"),
    ai: killSwitchOn("ai"), signups: killSwitchOn("signups"),
  };
}
export const alertWebhookUrl = (): string => env("FC_ALERT_WEBHOOK_URL");
export const adminMfaSecret = (): string => env("FC_ADMIN_MFA_SECRET");
export const egressAllowlist = (): string[] =>
  env("FC_EGRESS_ALLOWLIST").split(",").map((v) => v.trim().toLowerCase()).filter(Boolean);
export function positiveIntEnv(name: string, fallback: number, max: number): number {
  const raw = env(name);
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1 || n > max)
    throw new Error(`${name}="${raw}" is not valid. Use a whole number from 1 to ${max}. Refusing to start.`);
  return n;
}
