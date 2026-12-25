# FlowCheck free / ad-supported pivot — 25 Dec 2026

Owner decision (Abdul Wali Qureshi): no login, no subscription.
People come and make workflows for free; the website is monetized
with ads instead of paying subscribers. This report states what
changed in code, what is verified, and what still needs the owner.
Nothing was publicly deployed, no domain was bought or connected,
no AdSense account was created, and indexing was not changed.

## What changed (v0.8.0)

- **Everything free in full for anonymous visitors.** Server actions
  and production dispatch return complete payloads: 20,000 normal,
  10,000 premium and 100 flagship workflows with downloads and agent
  blueprints, all 12 AI agents, Describe-to-Build, Fix Tools, Setup
  Assistant and library LLM exports. No teasers, no locked branches.
- **Login/pricing UX removed.** Navigation shows Workflows, AI
  Agents, Create, Why free?, My Flows, Help. Legacy `#/login` and
  `#/dashboard` land on local My Flows; `#/pricing` and `/free` show
  the why-free page. The optional account code stays hidden for
  workspace sync/running features only and sells nothing.
- **Local My Flows.** Saves live in browser storage (max 100 flows),
  with per-flow download/remove, export-all and import (file or
  paste). Clearing browser data removes them; the UI says so.
- **Checkout permanently disabled.** `/api/checkout/start` and
  payment webhooks refuse with a plain free-product message (410).
  Legacy payment environment variables cannot re-enable checkout.
  Fair-use limits are identical for every legacy plan name and limit
  messages never say "upgrade". LLM API keys are free for the
  optional account, rate-limited per key.
- **Ad-ready, not falsely live.** Labelled ("Advertisement"),
  space-reserving, lazy-loaded slots on home, library, workflow,
  agents, help and blog/content pages, in both the React client and
  server-rendered pages. No ads in the builder canvas, none disguised
  as downloads or content. Until configured they are honest
  placeholders and no ad script or cookie loads.
- **Consent.** When real ads are configured, the AdSense script loads
  only after the visitor accepts ad cookies (banner in client and
  SSR pages, same storage key). Rejecting loads no ad script and
  restricts nothing. "Ad choices" resets the choice.
- **Configuration by environment only** (`.env.example`):
  `MONETIZATION_MODE=ads`, `ADS_ENABLED`, `ADS_REQUIRE_CONSENT`
  (default on), `ADSENSE_PUBLISHER_ID` (`ca-pub-…`/`pub-…`, invalid
  values fail startup, never guessed), `ADSENSE_SLOT_HOME/LIBRARY/
  WORKFLOW/AGENTS/HELP/BLOG/DEFAULT`. CSP allows AdSense script/
  frame/connect domains; unrelated protections unchanged.
- **ads.txt.** Generated at `/ads.txt` only from a real configured
  publisher ID (`google.com, pub-…, DIRECT, f08c47fec0942fa0`).
  Unconfigured returns 404 with an explanation. `ads.txt.example` is
  a clearly marked template; never publish a placeholder or another
  publisher's ID.
- **SEO guard unchanged.** Indexing off/noindex by default; batch
  default 100 once enabled; batches above 300 still require
  `SEO_INDEX_GROWTH_ACK=coverage-checked`. Login removed from
  first-30 routes and sitemaps.
- **Honesty kept.** Generated workflows are structure-checked, not
  runtime-tested; runner/connectors are local/mock tested; nothing
  sends for real until real accounts are connected, a sample test
  passes and a flow is switched on. No fake users, counters, support
  mailbox, publisher ID or ad revenue anywhere.

## Verified

- Typechecks pass: client, server, production, client-deploy,
  standalone.
- Full test chain passes (21 suites, 1,279 PASS lines plus quality
  gate PASS), including new `production/tests/free-ads-dec25.ts`
  (48 checks: anonymous full payloads, checkout refusal despite
  legacy payment env, ad config validation, ads.txt rules, labelled
  slots, no builder ads, indexing/batch guard).
- Production build and standalone build pass; secret/banned-name
  scan clean.
- Fresh full-product zip built with `scripts/package-zip.py`
  (path/size/SHA-256/file count reported with the delivery; a zip
  cannot contain its own final hash).

## Owner steps to turn real ads on (not done here)

1. Buy/connect the domain and deploy (owner approval required).
2. Apply for Google AdSense with the live domain; wait for approval.
3. Create ad units; copy the real publisher ID and slot IDs into the
   hosting environment variables listed above. Never use anyone
   else's ID.
4. Verify `/ads.txt` serves the generated line, accept consent on
   the live site, and confirm labelled ads render outside the
   builder. Review consent/CMP requirements for your visitor
   regions before enabling.
5. Only then consider indexing, starting with the 100-page batch and
   Search Console coverage checks before growing it.
6. Real-account connector testing (WhatsApp/Gmail/Sheets/Slack/
   Telegram/Calendar) remains separate staging work; live running
   is still untested.
