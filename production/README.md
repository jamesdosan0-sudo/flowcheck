# FlowCheck deployment runbook (Vercel-ready, noindex, payments held)

> **Monetization pivot (25 Dec 2026, owner decision):** FlowCheck is
> free for everyone, no login, no subscription, no checkout.
> Revenue is clearly labelled advertising (AdSense slots ready,
> placeholders until the owner connects a real domain and publisher/
> slot IDs; `/ads.txt` generated only from a real ID, 404 until then;
> ad cookies only after consent; no ads in the builder). Any older
> pricing/checkout/founding instructions below are superseded and
> legacy payment settings cannot re-enable checkout. Indexing stays
> off with the batch guard. Report: `docs/free-ads-dec25.md`.


Status: deployment-ready code. NOT deployed, NO domain connected or
verified (useflowcheck.com is the Paddle account name only), Paddle
live products/prices created but onboarding 0% with checkout
hard-disabled, NOINDEX everywhere. Abdul Wali Qureshi approves the later
integration + domain + indexing switch; until then checkout stays
disabled and search engines are told to stay away on every surface:
meta robots, X-Robots-Tag (middleware + API functions), robots.txt
disallow-all, empty sitemaps.

## What is where

- `vercel.json` build settings, routing/rewrites, security headers.
- `middleware.ts` returns Vercel `next({ headers })` (continuing response,
  never a terminal empty response) with X-Robots-Tag noindex unless the
  indexing switch is on, plus security headers. Matcher excludes only
  `api/` functions, which set their own headers.
- Rate-limit client IP (`production/lib/http.ts`): platform-set
  `x-vercel-forwarded-for`, then `x-real-ip`, then the last valid
  `x-forwarded-for` entry; the first client-supplied value is never
  trusted and malformed values share one "unknown" bucket.
- `api/` Vercel functions: `health`, `actions` (own library, agents,
  Describe-to-Build, Fix Tools, waitlist), `auth/[action]` (signup,
  login, logout, reset, change-password, revoke-sessions,
  choose-agent), `workspace/[action]` (My Flows dashboard, members
  and roles, encrypted integration credentials, billing),
  `checkout/start`, `webhooks/[provider]`, `page` (pricing, legal,
  hubs, workflow pages, robots.txt, segmented sitemaps).
- `production/lib/` config (strict env: invalid values fail startup),
  external DB abstraction, email abstraction, accounts/entitlements,
  tenants (workspace isolation, roles, usage limits), workspace API,
  transactional engine outbox, payment provider abstraction, pages/SEO.
- Tenant isolation: every customer row (flows, runs, credentials,
  orders, saved workflows) carries `tenant_id`; every workspace call
  resolves membership + role (owner/admin/member/viewer) and filters
  by tenant, so cross-tenant id tampering answers 404. Usage limits
  follow the workspace owner's plan: Free 3 flows, Pro/Lifetime 25,
  Agency 100 (runs/members/integrations capped too).
- Credentials are AES-256-GCM encrypted at rest
  (`server/src/vault.ts`, `FC_ENCRYPTION_KEY`, rotation via
  `FC_ENCRYPTION_KEY_PREVIOUS`). Without a valid key, saving a
  credential is refused; plaintext is never stored or returned.
  Connectors (`server/src/integrations.ts`) are mock by default;
  live Gmail/Sheets/Calendar/WhatsApp/Slack/Telegram/API implementations are
  fake-fetch tested only, no real account connected.
- `production/db/postgres/` Neon/Postgres migrations (primary) and
  `production/db/sqlite/` Turso/libSQL migrations (same files serve
  local SQLite in local/test mode only, never production). Apply ALL
  ELEVEN in exact order on a fresh database: `0001_init.sql`, then
  `0002_flop_fix.sql`, then `0003_security_fc31_38.sql`, then
  `0004_deep_qa_dec24.sql`, then `0005_tenants_vault_usage.sql`, then
  `0006_gemini_ai.sql`, then `0007_az_launch_fixes.sql`, then `0008_qa_v060_fixes.sql`, then `0009_qa_v061_fixes.sql`, then `0010_account_self_service.sql`, then `0011_llm_any_model.sql`
  (0008 widens 29 Postgres epoch-ms columns to BIGINT - without it
  paid webhooks, test runs and email verification fail - and adds
  orders.granted_at/founding_settled + run approval_assignee; 0009
  adds per-subscription records, the refund ledger, schedule/webhook
  workflow triggers and order provider ids; 0010 adds account
  self-service `users.display_name` + `sessions.ip_address`; 0011
  adds any-LLM `llm_api_keys`, `llm_provider_settings` and
  `llm_api_calls` — stopping at 0009 breaks account settings and
  LLM API keys, so never skip 0010/0011;
  tenants/members/roles, tenant-scoped flows/runs/credentials/
  billing, engine outbox, personal-workspace backfill, AI settings/
  usage, durable dispatch/audit/invites/suppressions/ledger).
  Running only
  0001 leaves the app broken
  (/health/ready returns 503 until every migration is applied).
- `production/build.mjs` bundles the client into `public/`
  (needs `bun-plugin-tailwind` and `@vercel/functions`, both declared
  in the root `package.json` from the npm registry).
- The browser POSTs to `/actions`; `vercel.json` rewrites `/actions`
  to `/api/actions` (library, search, agents, Fix Tools, saving).
- Relative imports in `api/`, `production/` and `server/src/` carry
  explicit `.js` extensions, so the functions load as plain Node ESM
  (`"type": "module"`) without a bundler.
- `bun run typecheck` covers `api/` + `production/` + `middleware.ts`
  (`production/tsconfig.json`), client + server against the typed SDK
  shims (`client/tsconfig.deploy.json`), and standalone. The real
  `@hatch/space-sdk` is builder-only and not published to npm; that is
  the one external limitation, and the shims in
  `standalone/src/shims/` are the typed stand-in used outside the
  builder. No builder-machine `file:` paths ship in the zip.
- `production/tests/` suites incl. `qa-v060-fixes.ts` (63 regression/
  concurrency checks for the v0.6.0 deep-QA fixes) and
  `qa-v061-fixes.ts` (71 checks for the v0.6.1 deep-QA fixes:
  payment price/product verification, refund summing, Polar
  Standard Webhooks, Creem payloads, separate subscriptions,
  real-run data, schedule/webhook triggers, calendar templates,
  signup enumeration, cron, search, 404, SEO batch).

Product is own-only: 20,000 normal, 10,000 premium, 100 flagship,
30,100 own workflows, 12 agents, Describe-to-Build, builder, My Flows
workspace dashboard (many flows per workspace, folders/tags/search,
archive/duplicate/import, per-flow test/history), Setup Assistant,
Fix Tools. Free / Pro $15/month or $120/year / Agency $49/month or
$390/year / Lifetime Founding $150 first 500 then $299.

## Deploy to Vercel (when Abdul Wali Qureshi says go; preview first)

1. Create the external database first (below) and run ALL ELEVEN migrations in exact order: 0001, 0002, 0003, 0004, 0005, 0006, 0007, 0008, 0009, 0010, 0011.
2. Import this repository/folder in Vercel. Root Directory: repository
   root. Framework preset: Other. `vercel.json` already sets
   install `bun install`, build `bun production/build.mjs`, output
   `public`. Do not override.
3. Set environment variables from `.env.example` (Production and
   Preview). Minimum for a working preview: `DATABASE_PROVIDER`,
   `DATABASE_URL` (or Turso pair), `SESSION_SECRET`. Leave
   `SEO_INDEXING=off`, `PAYMENTS_ENABLED=0`, `SITE_URL` empty.
4. Deploy preview. Verify `/health` (counts 30,100/12, indexing off,
   checkout disabled), `/pricing`, `/terms`, `/privacy`, `/refund`,
   `/acceptable-use`, `/support`, `/robots.txt` (Disallow: /),
   `/sitemap.xml` (empty), response header `x-robots-tag: noindex`.
5. Only after domain + payment approval: connect the domain, set
   `SITE_URL=https://<domain>`, then flip indexing (below).

## External database

Apply every migration in exact order on a fresh database (0001 alone
is not enough):

Neon (primary): create a Neon project, copy the pooled connection
string, then run all eleven, in exact order:

```sh
psql "$DATABASE_URL" -f production/db/postgres/0001_init.sql
psql "$DATABASE_URL" -f production/db/postgres/0002_flop_fix.sql
psql "$DATABASE_URL" -f production/db/postgres/0003_security_fc31_38.sql
psql "$DATABASE_URL" -f production/db/postgres/0004_deep_qa_dec24.sql
psql "$DATABASE_URL" -f production/db/postgres/0005_tenants_vault_usage.sql
psql "$DATABASE_URL" -f production/db/postgres/0006_gemini_ai.sql
psql "$DATABASE_URL" -f production/db/postgres/0007_az_launch_fixes.sql
psql "$DATABASE_URL" -f production/db/postgres/0008_qa_v060_fixes.sql
psql "$DATABASE_URL" -f production/db/postgres/0009_qa_v061_fixes.sql
psql "$DATABASE_URL" -f production/db/postgres/0010_account_self_service.sql
psql "$DATABASE_URL" -f production/db/postgres/0011_llm_any_model.sql
```

Set `DATABASE_PROVIDER=neon` and `DATABASE_URL` in Vercel. Functions
talk to Neon over HTTPS; no driver or pool to manage.

Turso (option): `turso db create flowcheck`, then all eleven, in exact order:

```sh
turso db shell flowcheck < production/db/sqlite/0001_init.sql
turso db shell flowcheck < production/db/sqlite/0002_flop_fix.sql
turso db shell flowcheck < production/db/sqlite/0003_security_fc31_38.sql
turso db shell flowcheck < production/db/sqlite/0004_deep_qa_dec24.sql
turso db shell flowcheck < production/db/sqlite/0005_tenants_vault_usage.sql
turso db shell flowcheck < production/db/sqlite/0006_gemini_ai.sql
turso db shell flowcheck < production/db/sqlite/0007_az_launch_fixes.sql
turso db shell flowcheck < production/db/sqlite/0008_qa_v060_fixes.sql
turso db shell flowcheck < production/db/sqlite/0009_qa_v061_fixes.sql
turso db shell flowcheck < production/db/sqlite/0010_account_self_service.sql
turso db shell flowcheck < production/db/sqlite/0011_llm_any_model.sql
```

Set `DATABASE_PROVIDER=turso`, `TURSO_DATABASE_URL`,
`TURSO_AUTH_TOKEN`. Turso pipeline errors (for example a missing
table before migrations) throw server-side and make /health/ready
return 503; they are never silently treated as empty results.

Tables: users, sessions, password_reset_tokens, entitlements (plan,
status, included-agent choice, founding number, provider ids, period
end), founding_counter, orders, webhook_events (idempotency),
submissions, rate_limits, tenants, tenant_members,
customer_workflows, workflow_runs, integration_credentials
(ciphertext only), engine_outbox, engine_runs. Local SQLite refuses
to serve accounts on a production deploy.

Backups: Neon point-in-time restore / branch before migrations, plus
scheduled `pg_dump "$DATABASE_URL" > flowcheck-$(date +%F).sql`;
Turso `turso db shell flowcheck ".dump" > backup.sql`. Restore by
replaying the dump into a fresh database and repointing the env vars.
Test restore on a dummy database before launch and monthly after.
Engine file store (single-process dev): `bun run backup` /
`bun run restore` in `engine/` with SHA-256 manifest verification.

## Email

Set `EMAIL_PROVIDER=resend|postmark|webhook`, `EMAIL_API_KEY`,
`EMAIL_FROM` (verified sender domain), `SUPPORT_EMAIL` (real monitored
mailbox; shown publicly only when set and valid, an invalid value fails
startup, and without it the site points at the support ticket form
instead of inventing an address or saying support opens with checkout).
Without a provider, reset email is honestly not sent and the failure is
logged server-side; users still get a generic anti-enumeration response.

## Payments (Paddle products created, checkout held)

Paddle is the chosen provider (Creem/Polar prepared backups behind
`production/lib/payments.ts`). The live Paddle account for
useflowcheck.com (seller 512969) has products/prices created and
wired as non-secret config defaults + `.env.example`: Pro
$15/month + $120/year, Lifetime Founding $150, Lifetime $299,
Agency $49/month + $390/year, plus the customer portal link.
Onboarding is 0%: verification, domain approval, default payment
link, webhook and tax are incomplete, so checkout is hard-disabled.
It opens only when ALL of these are true: `PAYMENTS_ENABLED=1`,
`PADDLE_CHECKOUT_READY=1` (operator assertion that verification +
domain + payment link + webhook are done), `PADDLE_API_KEY` and
`PADDLE_WEBHOOK_SECRET` present. The Lifetime Founding $150 cap is
enforced app-side at the first 500 paid places (atomic founding
counter + reservations); after that checkout uses the $299 price.

Webhook lifecycle handled: transaction completed (grant, incl.
annual/Agency), subscription created/activated/updated/resumed
(renewal), transaction payment failed + subscription past due
(access to period end), subscription canceled, refund. Signatures
verified, event ids idempotent, orders tenant-scoped.

Remaining before live checkout: finish Paddle verification/tax,
connect and approve the domain, set the default payment link,
create the webhook (`https://<domain>/api/webhooks/paddle`) and put
its secret + API key in env, then one real test payment and refund.

## All pages built, indexing in fast batches (later, on approval)

Every own workflow has a public page route now: 20,000 normal + 10,000
premium + 100 flagship = 30,100 server-rendered pages with unique
slug/title/meta/H1/intro, steps and field names, agent summary, setup
checklist, failure modes, FAQ, related workflows, hub links and builder/
pricing CTA. Premium/flagship pages are teasers only: no draft JSON, no
agent prompt, no download in page HTML. Main-content word targets,
validated by the quality gate: normal 450-650 (median 503), premium
700-1000 (median 864), flagship 1000-1400 (median 1082), industry hub
600-900, app-pair hub 700-1000, agent/Fix Tools 700-1200, blog/guide
1500+ when written.

Indexing releases in fast batches, deterministic order: flagship first,
then premium by completeness, then normal by completeness. Control:
`SEO_INDEXING=on` + `SITE_URL=https://<domain>` + `SEO_INDEX_BATCH`
one of 0, 100 (default once indexing is switched on), 300, 1000,
3000, 10000, all. Start with 100 to 300 pages only: the 30,000
generated workflows repeat limited business/problem combinations
(30 businesses x 20 fitting problems each), so indexing them all at once risks
Google treating them as scaled thin content. Grow the batch only
as pages earn impressions.
Only pages inside the current batch get index,follow, canonical and
sitemap entries (sitemap index + pages + template chunks of max 1000
URLs); pages outside stay noindex,follow but reachable, and hubs link
only to the current batch. Indexing itself stays OFF (noindex
everywhere) until Abdul Wali Qureshi approves domain + integration + indexing;
the batch default only takes effect after that switch.

Batch release steps after approval:
1. Set SITE_URL, SEO_INDEXING=on, SEO_INDEX_BATCH=100 (or 300), redeploy.
2. Submit only `sitemap.xml` in Search Console and Bing Webmaster.
3. Wait for coverage data. Expand to 1000 only if at least about 80%
   of the prior batch is indexed and impressions are healthy; repeat
   the same gate for 3000, 10000, then all. If indexed share or
   impressions drop, pause expansion and improve pages instead.
Nothing here claims Google has indexed anything.

## Local verification

- `bun production/tests/run.ts` dummy DB auth/entitlement/webhook/
  founding/noindex/SEO checks.
- `bun production/build.mjs` client bundle; shell is noindex by default.
- Standalone folder remains local/test mode with mock checkout and
  local SQLite; it is not the production path.

## Flop-fix additions

Apply `production/db/postgres/0002_flop_fix.sql` (or sqlite variant) after
0001: founding-intent fields, metric_events, saved_workflows. New actions:
foundingStats and metricsSummary (OWNER_EMAIL only), trackEvent,
saveWorkflow, listSaved; submitEntry accepts founding intent and support
tickets with honeypot and rate limits. New SSR pages /help, /status, /demo
(noindex by default like everything else). Email sequences in
`production/lib/emailSequences.ts` stay disabled until an email provider is
connected and EMAIL_SEQUENCES_ENABLED=1. Full plan, kill gates and canned
support answers: `docs/flop-fix-plan.md`.

## Security hardening FC-31..FC-38 (24 Dec deep QA)

Apply `production/db/postgres/0003_security_fc31_38.sql` (or sqlite
variant) after 0002. Before applying on an existing database, expire
duplicate pending orders per user+plan if the one-pending index fails.

- FC-31 request-size limits: every public JSON endpoint caps declared
  content-length AND the streamed body before parsing. Auth 16KB,
  checkout 4KB, actions 2.6MB (Fix Tools blueprint, itself capped at
  2,000,000 characters with a plain message), webhooks 1MB. Oversized
  is 413 with a plain sentence; malformed JSON is 400 plain.
- FC-32 atomic rate limiting: one conditional upsert increments and
  returns the count; concurrent requests cannot slip past together.
  Standalone/preview buckets check-and-increment synchronously.
- FC-33 password maximum 128 characters, rejected before hashing on
  signup/reset/owner creation. Login verification allows up to 512 so
  pre-cap accounts are not locked out, and refuses beyond that without
  hashing.
- FC-34 rate-limit retention: rows kept 24 hours past window start
  (windows are at most 1 hour). Opportunistic cleanup at most hourly
  inside rateLimit(); guaranteed sweep on a schedule (daily cron):
  `bun production/scripts/cleanup-rate-limits.ts`.
- FC-35 founding-price concurrency: checkout atomically reserves a
  founding place (paid + reserved never exceeds cap) before pricing,
  so exactly the first 500 buyers get $150 and the rest $299, even
  concurrently. Reservations hold 2 hours, release on checkout-start
  failure or expiry, and settle to paid only on the verified webhook.
  One pending order per account+plan.
- FC-36 legacy webhooks: a completed payment without an order id is
  rejected. `ALLOW_LEGACY_WEBHOOK_ORDERS=1` is a staging-only escape
  hatch and never applies on a production deploy or PADDLE_ENV=live.
- FC-37 webhook concurrency: event claim is one atomic insert on
  (provider, event_id) with processing/processed state (crashed claims
  reclaimable after 5 minutes, in-progress duplicates get 503 retry),
  and the order pending-to-paid transition is one atomic UPDATE, so
  duplicate deliveries grant exactly once.
- FC-38 health: `/health` and `/health/live` are liveness only
  (process responding). `/health/ready` checks database reachability,
  migrations (including FC-35/37 columns) and production session-secret
  safety, returning 503 when not ready. Neither leaks memory, secrets
  or connection details. Point traffic/readiness monitors at
  `/health/ready`, never at liveness.

Tests: `bun production/tests/security-fc31-38.ts` (46 checks: limits,
password cap, concurrent rate limit, retention, health DB-down,
concurrent duplicate webhooks, legacy policy, 10-buyer founding race
with 3 places left, import/export round-trip, malformed builder input,
search relevance sample). Checkout, domain and indexing remain held;
live/sandbox payment, email, cross-browser and manual semantic quality
remain untested.

## Deep QA 24 Dec 2026 (second pass)

Apply `production/db/postgres/0004_deep_qa_dec24.sql` (or sqlite variant)
after 0003. It adds monotonic founding numbers (`next_number`, so a
released reservation can never cause a reused founding number) and a
unique waitlist-email index. On an existing database, delete duplicate
waitlist rows per email (keep earliest) before applying.

Packaging: build the zip with `python3 scripts/package-zip.py <out.zip>`.
The zip root `package.json` is `production/package.deploy.json`
(registry-pinned, includes `bun-plugin-tailwind`); the preview root
manifest with builder-machine `file:` dependencies never ships.
Unversioned `/main.js` and `/main.css` are `max-age=0, must-revalidate`,
never immutable. Full report: `docs/deep-qa-dec24.md`. Regression suite:
`bun production/tests/deep-qa-dec24.ts`.


## Dispatch worker and schedule triggers on Vercel

Shipped `vercel.json` schedules Vercel Cron DAILY (`0 3 * * *`):
`GET /api/cron/worker`. Daily is Hobby-safe, so a Hobby deploy is
never blocked by cron limits. Each pass fires due schedule
triggers, executes due dispatch jobs (delayed runs, quiet-hours
approvals), expires stale founding reservations, reconciles
billing and enforces retention. Set `CRON_SECRET` (long random
value) in the Vercel project environment; Vercel sends it as
`Authorization: Bearer <secret>` and the endpoint refuses every
call without it (401), or with no secret configured (503).

Per-minute option (Pro): on Vercel Pro, change the `vercel.json`
cron schedule to `* * * * *` so schedule triggers and delayed runs
fire within a minute, and set `FC_CRON_MODE=pro` to record that
choice. Alternatively keep Hobby and point an external scheduler
at `/api/cron/worker` every minute with the same Bearer secret.
`FC_CRON_MODE` alone does not change Vercel's schedule; it records
operator intent for diagnostics. On daily-only hosting, schedule
triggers fire on the daily pass (missed occurrences fire once, no
catch-up storm) and the dashboard "Process next queued job" button
remains the manual fallback. A long-running worker
(`bun run worker`) is still available off Vercel.

Inbound webhook triggers: My Flows, Triggers, Create webhook gives
a one-time URL (`/hooks/<token>`) and secret. POST a JSON object
with header `x-flowcheck-secret: <secret>` and an
`Idempotency-Key` header; retries with the same key never run
twice. Tenant and flow resolve from the hashed token server-side.
