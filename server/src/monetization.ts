/* FlowCheck monetization (25 Dec 2026 owner decision): the product is
   free for everyone, with no login and no subscription. Revenue comes
   from advertising (Google AdSense) once the owner connects a real
   publisher account on a real domain. Nothing here invents a publisher
   or slot id: until ADSENSE_PUBLISHER_ID and slot ids are configured in
   the environment, ad slots render as clearly labelled placeholders and
   no ad script or ad cookie loads. Checkout/subscriptions are disabled
   in this mode regardless of legacy payment environment variables. */

export type AdPlacement = "home" | "library" | "workflow" | "agents" | "help" | "blog";

export type AdsConfig = {
  mode: "ads";
  /* True only when ads are switched on AND a valid publisher id AND at
     least one valid slot id are configured. Placeholders show either
     way so layout never shifts when real ads arrive. */
  configured: boolean;
  enabled: boolean;
  publisherId: string; // "ca-pub-…" or "" when unconfigured
  slots: Record<AdPlacement, string>;
  requireConsent: boolean;
  invalidReason: string; // "" when every provided value is valid
};

const PLACEMENTS: AdPlacement[] = ["home", "library", "workflow", "agents", "help", "blog"];

const envOf = (env: Record<string, string | undefined>, name: string): string =>
  (env[name] ?? "").trim();

function flagValue(raw: string): boolean | null {
  const v = raw.toLowerCase();
  if (!v) return null;
  if (["1", "true", "yes", "on"].includes(v)) return true;
  if (["0", "false", "no", "off"].includes(v)) return false;
  return null;
}

/** Parse + validate ad configuration from an environment map. Pure and
 *  testable; invalid values are reported, never guessed or repaired. */
export function parseAdsConfig(env: Record<string, string | undefined>): AdsConfig {
  const problems: string[] = [];
  const mode = envOf(env, "MONETIZATION_MODE").toLowerCase();
  if (mode && mode !== "ads")
    problems.push(`MONETIZATION_MODE="${env.MONETIZATION_MODE}" is not supported. FlowCheck is free and ad-supported; use MONETIZATION_MODE=ads or leave it unset.`);

  const enabledRaw = envOf(env, "ADS_ENABLED");
  const enabledFlag = flagValue(enabledRaw);
  if (enabledRaw && enabledFlag === null)
    problems.push(`ADS_ENABLED="${enabledRaw}" is not valid. Use 1/true/yes/on or 0/false/no/off.`);
  const enabled = enabledFlag ?? true;

  const consentRaw = envOf(env, "ADS_REQUIRE_CONSENT");
  const consentFlag = flagValue(consentRaw);
  if (consentRaw && consentFlag === null)
    problems.push(`ADS_REQUIRE_CONSENT="${consentRaw}" is not valid. Use 1 or 0.`);
  const requireConsent = consentFlag ?? true;

  let publisherId = envOf(env, "ADSENSE_PUBLISHER_ID");
  if (publisherId) {
    /* Accept the two forms AdSense shows (ca-pub-… in ad code, pub-…
       in ads.txt) and normalise to ca-pub-… for the ad tag. Anything
       else is refused so a typo can never serve someone else's ads. */
    const m = /^(?:ca-)?pub-(\d{10,20})$/.exec(publisherId);
    if (!m) {
      problems.push(`ADSENSE_PUBLISHER_ID="${publisherId}" is not a valid AdSense publisher id (expected ca-pub- followed by digits). Refusing to guess it.`);
      publisherId = "";
    } else publisherId = `ca-pub-${m[1]}`;
  }

  const fallbackSlot = envOf(env, "ADSENSE_SLOT_DEFAULT");
  const slots = {} as Record<AdPlacement, string>;
  for (const placement of PLACEMENTS) {
    const name = `ADSENSE_SLOT_${placement.toUpperCase()}`;
    const raw = envOf(env, name) || fallbackSlot;
    if (raw && !/^\d{6,20}$/.test(raw)) {
      problems.push(`${name}="${raw}" is not a valid AdSense slot id (digits only).`);
      slots[placement] = "";
    } else slots[placement] = raw;
  }
  if (fallbackSlot && !/^\d{6,20}$/.test(fallbackSlot) && !problems.some((p) => p.includes("ADSENSE_SLOT_DEFAULT")))
    problems.push(`ADSENSE_SLOT_DEFAULT="${fallbackSlot}" is not a valid AdSense slot id (digits only).`);

  const anySlot = PLACEMENTS.some((p) => slots[p] !== "");
  return {
    mode: "ads",
    configured: enabled && publisherId !== "" && anySlot && problems.length === 0,
    enabled,
    publisherId,
    slots,
    requireConsent,
    invalidReason: problems.join(" "),
  };
}

/** Current process configuration. Safe in the preview worker too: a
 *  missing process/env simply means "not configured yet". */
export function adsConfig(): AdsConfig {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } })
    .process?.env ?? {};
  return parseAdsConfig(env);
}

/** ads.txt body for a configured publisher, or null when there is no
 *  real publisher id to declare. Never emits a placeholder/fake id:
 *  an ads.txt naming the wrong publisher would authorise someone
 *  else to sell this site's inventory. */
export function adsTxtBody(config: AdsConfig): string | null {
  if (!config.publisherId) return null;
  const pub = config.publisherId.replace(/^ca-/, "");
  return `google.com, ${pub}, DIRECT, f08c47fec0942fa0\n`;
}

/** Template shipped for the owner (docs + ads.txt.example). The
 *  publisher token is a clearly marked placeholder to replace with the
 *  real id from AdSense; it is never served as /ads.txt itself. */
export const ADS_TXT_TEMPLATE =
  "# Replace pub-0000000000000000 with your real AdSense publisher id,\n" +
  "# or set ADSENSE_PUBLISHER_ID in the environment and /ads.txt is\n" +
  "# generated for you. Never publish a placeholder or someone else's id.\n" +
  "google.com, pub-0000000000000000, DIRECT, f08c47fec0942fa0\n";

export const FREE_PRODUCT_COPY =
  "FlowCheck is free for everyone: no login, no subscription, no paywall. " +
  "All 30,100 workflows, all 12 AI agents, the builder, Fix Tools and LLM exports are free. " +
  "The site is supported by clearly labelled advertising.";
