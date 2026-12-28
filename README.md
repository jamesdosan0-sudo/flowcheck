# FlowCheck — full product (v0.8.0)

> **For sale / commercial license:** FlowCheck software is available for sale / commercial license. Contact owner Abdul Wali Qureshi through the Support page. 20,000 workflows are free to use for your own workflows and Premium is $20 (payment method coming shortly); sale or commercial licensing is for the software itself and requires a paid written agreement.

FlowCheck own product only, **Both integrated**: the blueprint library
and the hosted automation engine share one account, workspace and
My Flows. 30,100 original workflows, each with its own AI agent
blueprint, plus 12 original AI agents, a plain-English builder
(Easy Mode by default, Advanced mode optional, mobile-first),
Describe-to-Build, a visual canvas editor (drag nodes, draw lines,
Yes/No condition branches, pan and zoom, Execute a pretend test run,
phone list fallback, save to My Flows), Fix Tools, a step-by-step
Setup Assistant, and the
FlowCheck hosted engine (durable dispatch queue, approvals, persistent
outbox, real due delays) with mock connectors by default. The optional
Gemini AI helper (server-side only, opt-in, free-tier privacy warning,
built-in rules fallback) makes logic easier; see
`docs/az-launch-status.md` for the full A-Z status table, test
evidence and exact external blockers. Nothing here is copied from
anyone else and no third-party workflow is listed or credited.

## Does FlowCheck run workflows? (canonical statement, 25 Dec 2026)

Yes, with an honest limit. FlowCheck includes its own runner/engine
code (durable queue, retries, duplicate protection, approvals, spend
caps, run history, schedule/webhook triggers) and that code is
local/mock tested with pretend connections and sample data. **Live
running with real accounts is not tested yet**: no real WhatsApp,
Gmail, Sheets, Calendar, Slack or Telegram account has been connected,
and nothing sends for real until the owner connects real accounts in
production, a sample test passes and a flow is switched on. Older QA
reports in `docs/` that say FlowCheck "does not run workflows"
describe the earlier blueprint-only stage and carry a correction
banner; this section is the current truth. Owner: Abdul Wali Qureshi,
sole owner (see `docs/OWNERSHIP.md`). Staging steps for everything
that needs real accounts: `docs/staging-runbook.md`.

![FlowCheck canvas editor: form submission, sheet check, Yes/No condition branches, Execute test run](docs/screenshots/canvas-editor.png)

## Exact counts
- Normal generated workflows: 20,000
- Premium generated workflows: 10,000 (deeper logic, data checks, agent
  decision step, human approval, failure alert)
- Flagship hand-designed templates: 100 additional
- Own workflows in total: 30,100, each with its own agent blueprint
- AI agents: 12, plus one agent blueprint inside every own workflow
- SEO pages: all 30,100 workflow routes built server-rendered, released
  for indexing only in batches (0/100/300/1000/3000/10000/all);
  indexing off and noindex everywhere today; when switched on the
  default batch is 100 (start 100-300: the generated workflows repeat
  limited business/problem combinations, so indexing all 30,000 at
  once risks scaled thin content)

Generated means built by our generation system and structure checked, not
hand-made and not runtime tested. Agent blueprints are setup templates,
not separately hosted running agents. Credentials and API keys never
belong in a blueprint file.

## Pricing: 20,000 free, Premium $20 (25 Dec 2026)

20,000 standard workflows are free in full for anonymous visitors with no login, plus the Easy/Advanced builder, Fix Tools, Setup Assistant and LLM exports for free workflows. Premium is $20 and will unlock 10,000 premium workflows, 100 flagship templates and all 12 AI agents. Payment method coming shortly; no checkout is available yet and premium payloads are locked server-side. Saved flows live in the visitor's browser (My Flows) with
export/import; an optional account remains hidden for workspace sync
and running features only.

Revenue is Premium ($20, payment method coming shortly) plus advertising on the free tier. Clearly labelled ad slots (home, library,
workflow, agents, help, blog/content) are built in and lazy-loaded;
they show honest placeholders until the owner connects a real domain
and an approved AdSense account, then set `ADSENSE_PUBLISHER_ID` and
slot IDs in the environment (see `.env.example`). `/ads.txt` is
generated only from a real configured publisher ID and returns 404
until then; no placeholder or third-party publisher ID is ever used
(see `ads.txt.example`). Ad cookies load only after visitor consent
(rejecting cookies does not block the free tier), and there are no ads inside the
builder canvas or disguised as downloads. Fair-use rate limits
protect the free service from abuse; they are not a paywall.

No domain is connected, indexing is off (noindex everywhere), no
AdSense account is connected yet, and no live email account is wired.
No checkout is available yet; premium payloads stay locked until payment is added. Full pivot report: `docs/free-ads-dec25.md`.

## What is inside
- `client/src` mobile-first product UI: bottom navigation, home
  Describe-to-Build, workflows library, agents, why-free page, help
  center, local My Flows (browser save/export/import), labelled ad
  slots with consent, and a hidden optional account/dashboard (My Flows: many flows per workspace
  with search/folders/tags, create from blank/describe/template/
  import/duplicate, rename/archive/restore/delete, enable/pause,
  per-flow test run, real run with customer data form or CSV list
  upload with preview, schedule/webhook triggers, history, fair-use limits; members and roles;
  integration settings; Account settings: profile, free-plan summary, password, both-inbox email change, sessions with device/IP/time, JSON data export, support, delete account with retention stated). Easy
  Mode guided builder + Advanced vertical step builder with bottom
  sheets and a sticky action bar; runner sample panel
  (`runner.tsx`, pretend/mock connections clearly labelled);
  `flopFix.tsx` updates list, activation checklist, sample-data test,
  saved workflows.
- `server/src/actions.ts` own library search, recommendations, agents,
  Fix Tools, updates list; free payloads are full for
  anonymous visitors and Premium payloads stay locked until payment is added, rate-limited against abuse only.
- `server/src/ownGenerated.ts` 30,000 generated blueprints with agents.
- `server/src/ownLibrary.ts` 100 flagship templates and 12 agents.
- Engine (v0.8.0): `server/src/runner.ts` (queue/steps/retry/approval/
  spend/history/plain errors, 10 templates, mock connectors by
  default), `server/src/engineStore.ts` (persistent append-log store,
  outbox, due delays, retention; single-process dev storage),
  `server/src/engineServer.ts` (HTTP server + worker, per-workspace
  API keys with roles, per-client/per-tenant rate limits, strict
  env), `server/src/engineAdapter.ts` (converter + client adapter),
  `server/src/vault.ts` (AES-256-GCM credential vault with rotation),
  `server/src/integrations.ts` (real Gmail/Sheets/Calendar/WhatsApp/Slack/
  Telegram/API connectors, fake-fetch tested, mock default).
  Package files in `engine/` (README, QA report, architecture,
  Dockerfile pinned to oven/bun:1.3.10, docker-compose, backup/
  restore scripts). See `engine/README.md` for delivery safety
  promises and honest limits.
- `api/` + `production/` Vercel functions, tenant/workspace isolation
  with owner/admin/member/viewer roles and usage limits, external DB
  (Neon/Postgres primary, Turso option) with transactional engine
  outbox, email abstraction, legal/free/SEO
  pages, migrations (apply ALL ELEVEN, 0001–0011, in exact order; 0008 fixes Postgres epoch-ms columns to BIGINT, 0009 adds subscription records, refund ledger and workflow triggers, 0010 adds account self-service display name + session IP, 0011 adds any-LLM API keys, provider settings and invocation log — skipping 0010/0011 breaks account settings and LLM keys), tests and deployment
  runbook (`production/README.md`). Premium checkout not live yet ($20, payment method coming shortly, no fake checkout); ads.txt
  generated from configured publisher ID only.
- `standalone/` Bun + SQLite server (local/test only, not production;
  20,000 free workflows, Premium $20 with payment method coming shortly and no checkout yet, labelled ad slots). See
  `standalone/README.md`.
- `docs/` QA reports, flop-fix plan, runner notes, `OWNERSHIP.md`
  (Abdul Wali Qureshi, sole owner), `staging-runbook.md` (external
  steps 6-14 with evidence checklist), `fix-all-dec25.md` (item-by-item
  status for the 25 Dec readiness list).
- `scripts/package-zip.py` rebuilds this full-product zip name-clean;
  `scripts/package-engine.py` builds the engine-only zip.

## Run and verify (fresh copy)
```sh
bun install
bun run typecheck   # production + client (typed shims) + standalone
bun run test        # all suites incl. engine-bugs and quality gate
bun run build       # production client bundle into public/ (noindex shell)
```

Engine server (mock connectors only; live mode is refused):
```sh
FC_ENGINE_TOKEN=choose-a-long-random-token bun run start:engine
curl -fsS http://127.0.0.1:8080/health/live
```
Or with Docker: `cd engine && cp .env.example .env` (set the token),
then `docker compose up -d --build`. Docker was not available in the
build environment, so the image is defined but untested live.

Standalone server: see `standalone/README.md` (build, create owner,
start). Production deploy: see `production/README.md` — preview first,
noindex held and ads unconfigured until the owner connects a
real domain and AdSense account.

## Honest held limits
- No domain, hosting deploy, indexing, AdSense account or real email
  sending is connected. Ad slots are placeholders until the owner
  sets a real publisher/slot; Premium is $20 with payment method
  coming shortly and no checkout is available yet.
- Connectors run mock (pretend) by default. Real connector code
  ships and is unit-tested against a fake fetch, but no real
  WhatsApp, Gmail, Sheets, Calendar, Slack or Telegram account is connected
  or tested live; do not connect real customer accounts yet. The
  engine file store is single-process dev storage (one server per
  store file); the SaaS worker uses the transactional Postgres
  outbox. Workflow IDs and idempotency keys must not contain `:`.
- Docker image/compose defined, not run live (no Docker in the build
  environment).
- Browser coverage: automated browser QA journeys (home/describe,
  builder Easy/Advanced, library search, free/legal, Fix Tools,
  account login, My Flows, account settings; console errors,
  overflow and tap targets checked) pass locally in Chromium,
  Firefox, WebKit and real Edge at desktop, 360/390/430px widths
  and iPhone/Android device profiles. The QA suite is test-only
  tooling and is not included in this product package. Real
  Safari and real phones remain untested.
- Generated workflows are structure-checked, not runtime tested with
  real accounts.


## License and ownership

Copyright © 2026 Abdul Wali Qureshi. All rights reserved. FlowCheck is proprietary software. Website visitors may use the free tier of the hosted service to make and use their own workflows, but that does not transfer ownership of FlowCheck code, content, design, library or brand. Any company, industry, commercial, hosting, redistribution, resale or white-label use requires a paid written license from Abdul Wali Qureshi first. See `LICENSE` and the general template at `docs/COMMERCIAL-LICENSE-TEMPLATE.md` (template only, not legal advice and not a license by itself). Third-party components remain under their own licenses; see `THIRD_PARTY_NOTICES`.


If FlowCheck helps you, please star this repository on GitHub. ⭐
