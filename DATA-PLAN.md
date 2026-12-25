# Data Plan

## Own-only product (2026-12-23, Abdul Wali Qureshi decision)
- FlowCheck lists only its own workflows: 20,000 normal generated, 10,000 premium generated, 100 flagship hand-designed templates, 30,100 own total. Every own workflow includes its own agent blueprint: unique name, role, goal, prompt, tools, memory fields, decision rules, human approval points, guardrails, escalation, setup steps and demo conversation. Agent blueprints are templates, not separately hosted running agents. Generated means structure checked, not hand-made and not runtime tested.
- The former third-party catalog was removed entirely on 2026-12-23: catalog UI, search, detail, download and related flows, all credit lines, source counts and audit classes are gone; the catalog tables were dropped by migration (0007), the refresh/audit actions were deleted, and the scheduled refresh/audit jobs were removed, so the catalog cannot repopulate. No third-party workflow, credit line or platform name appears in the UI, payloads, copied/downloaded files, filenames or docs.
- Describe-to-Build recommends from own workflows only (flagship, premium, normal, agent) and creates a customized builder draft. Nothing is claimed to run inside FlowCheck.
- Approved $15 split: Free browses and searches the 20,000 normal workflows with limited use (cards, agent summary, search, free builder draft, error decoder). Pro $15/month unlocks all 10,000 premium workflows, 100 flagship templates, full normal workflow downloads, 1 AI agent, Setup Assistant and Fix Tools. Lifetime $150 is the same Pro access forever. Extra agents, done-for-you setup and managed running are paid add-ons. Premium/flagship/agent/Fix Tools payloads are server-side; free viewers receive teasers only.
- Stored data is only founding waitlist / report submissions. The own library, 12 agents, builder and Fix Tools are served from code.

## Standalone package
- Bun + SQLite server reusing exact client/server source, accounts, entitlements, test-mode mock checkout with signed webhook, health counts, backup/restore and load test scripts. No catalog refresh or audit jobs exist.
- Live payment provider, domain, hosting and email provider are still required for public sale. Firefox, Safari and Edge remain untested; only Chromium was tested.

## Smoothness sweep (2026-12-23 evening)
- All 30,100 own workflows validated automatically (30,000 generated +
  100 flagship + 12 agents): unique IDs/titles/agent names, complete
  agent blueprints, builder validation and export checker clean.
- Describe-to-Build matching rewritten as weighted word scoring over all
  30,000 blueprints; library search sped up and debounced with retained
  results; flagship and starter drafts carry contact placeholders so
  they open in the builder without red errors.
- First-time free journey verified in the preview; entitled journey
  verified only in the standalone test-mode server with mock checkout
  and a dummy account. Live checkout, Firefox/Safari/Edge and runtime
  testing with real user accounts remain open limits.

## Deployment-ready, noindex, payments held (2026-12-23 evening)
- Abdul Wali Qureshi expanded scope: full product deployment-ready, noindex everywhere by default, Paddle integration and domain held until he says so.
- Vercel structure: vercel.json routing/build/security headers, middleware X-Robots-Tag noindex, api functions (health, actions, auth, checkout, webhooks, SSR pricing/legal/hub/workflow pages, robots, segmented sitemaps), production/build.mjs client bundle with meta robots noindex shell.
- Single indexing switch: SEO_INDEXING=on plus SITE_URL. Default off: meta noindex, X-Robots-Tag noindex, robots disallow-all, sitemaps empty, preview and production-before-domain alike. Tier A launch ceiling 100 flagship + 200 gated premium = 300; Tier B noindex in-library; first-30 routes defined.
- External DB abstraction: Neon/Postgres primary and Turso/libSQL option over HTTPS, migrations for users, sessions, reset tokens, entitlements, founding counter, orders, webhook idempotency, submissions, rate limits. Local SQLite local/test only, refused in production.
- Email abstraction (Resend/Postmark/webhook) with honest not-sent result when unconfigured. Legal/trust pages: Terms, Privacy, Refund, Acceptable Use, Support, pricing with lifetime scope and cancel/renewal wording; support mailbox only from SUPPORT_EMAIL, never invented.
- Payment layer prepared, not connected: Paddle sandbox-first abstraction, Creem/Polar backups, checkout disabled while PAYMENTS_ENABLED is not 1 or keys missing, webhook signature verification, grant/revoke, refund/cancel, founding counter from completed-payment webhooks only, customer portal config.
- Tests: production/tests/run.ts 34 PASS / 0 FAIL on dummy local DB; production client build passes with noindex shell. No deploy, domain, payment account or spend happened.

## All pages, fast batches (2026-12-23 night)
- All 30,100 workflow page routes built server-rendered with unique slug/title/meta/intro, steps/fields, agent summary, checklist, failure modes, FAQ, related, hub links, CTA; premium/flagship teaser only.
- SEO_INDEX_BATCH stages 0/300/1000/3000/10000/all, deterministic flagship>premium>normal ranking, segmented sitemaps max 1000 URLs, hubs link current batch only, default batch 0 noindex everywhere.
- Word targets validated in quality gate: normal 450-650 median 503, premium 700-1000 median 864, flagship 1000-1400 median 1082, industry hub 671-853, app-pair 702-823, agent 701-768, Fix Tools 709. Gate PASS, tests 45 PASS. Expand only at about 80% indexed gate; no indexing claimed.

## Flop-fix plan and fixes (2026-12-23 night)
- Validation: founding-intent form (use case, industry, pain, willingness, preferred plan), honeypot + rate limits + dedupe, owner-only count/breakdown/CSV, no public counter, checkout-not-live copy. Support tickets with categories.
- Activation: first-success checklist with progress, sample-data test mode on flagship cards and builder, first-test confirmation, stuck help to Fix Tools/error decoder/help center.
- Honest promise: does/does-not-do on home/pricing/agents/SSR pages; agent and outcome pages say setup blueprint, not hosted running service or hosted AI receptionist; user connects channels/numbers/accounts.
- Trust/retention/support: demo journey, transparent lifetime/refund/cancel/security, own-original, 2-business-day support expectation, monthly flagship drop structure, day 2/7/30 success checks, saved workflows, extra-agent upsell structure without live checkout, email sequences prepared and disabled until provider + EMAIL_SEQUENCES_ENABLED=1, help center, status/known-limits.
- Analytics/kill gates: metric event schema + owner metrics panel; plan in docs/flop-fix-plan.md (5 prepayers/14 days, first 300 batch 80% indexed, free-to-paid 1% by month 6, activation 25%, refund 10% / churn 8% thresholds, pivot actions).
- Storage: drizzle 0008 (preview/standalone), production/db 0002 flop-fix (Postgres + SQLite/Turso). New SSR pages /help /status /demo noindex by default; batch indexing and word targets unchanged; premium payloads stay server-side.

## Best-product research (2026-12-23)
- Report: ~/workspace/research_notes/flowcheck-best-product-10-on-10-20261223-1838/report.md (provisional 5.2/10 today, about 8.9 after must-haves, true 10/10 only after real proof).
- Competitor source URLs live only in the research report folder, never in product, website or zip.

## QA report fixes (2026-12-23 night, all 30 issues)
- Standalone self-contained: bundled server with SDK shim and own
  dependencies, `.env.example` in `standalone/`, checkout and webhook
  disabled by default, mock only on explicit private staging with a
  long random secret, owner account by server command only.
- Premium blueprints carry real branch connections (true/false,
  approved/rejected, error-only failure alert), a real human approval
  step, recipient fetch after schedules, condition before send, and
  real customer message copy for all 20 problems. Flagship and
  generated downloads include the agent blueprint.
- Included agent: user chooses 1 of 12 (or a workflow agent, exact
  name validated server-side); the other 11 stay locked teasers.
- Lifetime cannot be downgraded or cancelled away; webhook grants need
  a real user and matching order; founding places cannot be taken by
  fake events. Per-connection rate limits replace shared buckets.
- Regression evidence: production/tests/qa-regression.ts 51 PASS,
  production/tests/run.ts 61 PASS, quality gate PASS (medians
  515/905/1,084). Noindex, checkout, domain and indexing still held.

## Mobile-first build experience (2026-12-24)
- Phone-first UI at 360/390/430px: bottom navigation (Home, Workflows,
  Create, Agents, More sheet), compact header, full-width primary actions,
  48px minimum tap targets, 16px form text (no iOS focus zoom), reduced
  motion respected, pinch zoom allowed, no horizontal overflow.
- Builder: vertical step list is primary (no sideways canvas); edit,
  duplicate, delete and reorder in a bottom sheet; add-step sheet grouped
  in plain English; sticky thumb bar Add step / Validate / Save /
  Download above the bottom nav; condition, approval, loop and
  failure-alert branches labelled in plain English; validation errors
  jump to the step; draft autosaves and resumes after reload; copy,
  share and download with a clean filename; correct mobile keyboards
  (tel/email/url/numeric) and autofill on fields.
- Describe-to-Build: numbered stacked questions, big textarea with
  voice-input hint, app and outcome chips, industry picker, results
  scroll into view with one-tap Use this workflow.
- Library: 2x2 tier tabs with short labels, sticky search/filter with
  clear button, stacked cards with full-width actions, big pagination.
  Agents open as a full-screen sheet on phones. Pricing, help, login
  and Fix Tools stack with full-width actions; long intros collapse so
  plans and search stay reachable. SSR pages get 48px nav links, dark
  mode and reduced-motion CSS.
- Verified in the mobile probe (390px): describe clinic, use workflow,
  add condition step, validate-error jump and fix, duplicate, delete,
  reorder, save, reload-resume, copy, download, sample-data test,
  library invoice search, free lock path, agent sheet, More sheet,
  pricing, help, login, Fix Tools error decoder. Overflow 0, no console
  errors from the app itself (preview-only account check and font
  lockdown aside). 360/430px and real-device Safari/Firefox remain
  untested. Noindex, checkout, domain and indexing still held; premium
  payloads stay server-side teasers for free viewers.

## Easy Mode builder (2026-12-24)
- Easy Mode is the default builder; Advanced mode (the previous builder,
  unchanged) is an optional toggle, remembered on the device.
- Goal-first first screen, no technical words: get more bookings, follow
  up leads, remind about payment, reply faster, collect reviews, daily
  report, plus 6 beginner examples (gym, clinic, invoice, plumbing,
  ecommerce, real estate) and own-words building with safety steps added.
- Guided wizard, one question per screen: goal, when it starts, who gets
  the message, message wording with customer preview, no-reply nudge,
  approval, sample-customer test, done. Progress bar, Back/Skip/Next at the end of each question,
  per-question help.
- Safe defaults on: approval before customer messages, failure alert,
  permission wording on the customer list, duplicate-send check,
  prefilled message copy and timing, sample test before download.
- Plain step names (When this happens, Get customer list, Check before
  sending, Ask my approval, Send WhatsApp/email, Wait, If no reply,
  Alert me if it fails), branch chips Yes/No/Approved/Rejected/Failed,
  tap-to-change bottom sheet with friendly labels and quick-choice chips,
  plain problems with one-tap safe fixes, safety checklist with Fix it.
- Preview as the customer (sample customer Sam) plus timeline for
  no-reply and failure paths; setup next steps explained simply.
- Jargon audit: Easy Mode screen scanned in qa-regression for technical
  terms (none user-visible); technical steps open in Advanced mode.
  Tests: qa-regression 60 PASS, production 61 PASS, quality gate PASS.
  Noindex, checkout, domain and indexing still held; premium payloads
  stay server-side teasers for free viewers.

## QA fixes 24 Dec 2026 (middleware, IP, honesty)
- middleware.ts returns Vercel next({headers}) continuing response (@vercel/functions 2.2.13), matcher excludes only api/; routes/assets/health/robots/sitemap/SEO/404 regression-tested + fresh production probe PASS. /workflows hub crash found by probe and fixed.
- clientIp spoof-resistant: x-vercel-forwarded-for > x-real-ip > last valid x-forwarded-for, strict IP validation, shared unknown bucket; dispatch + standalone aligned; spoof tests in production/tests/run.ts (74 PASS), qa-regression 60 PASS, quality gate PASS.
- Blueprint-not-runner honesty strengthened on homepage, pricing (app+SSR), does/does-not, Easy done screen, builder export/download, production meta.
- Held/untested unchanged: live/sandbox payment, email/password-recovery sending, Firefox/Safari/Edge/real phones, runtime with real accounts, domain/hosting/indexing. Not ready for public launch/payments.

## Security hardening FC-31..FC-38 (2026-12-24)
- FC-31 per-endpoint JSON body limits (declared + streamed): auth 16KB,
  checkout 4KB, actions 2.6MB, webhook 1MB; 413/400 plain errors; Fix
  Tools blueprint cap 2,000,000 chars plain message. Production,
  standalone and preview aligned.
- FC-32 atomic DB rate limiting (conditional upsert returning count);
  FC-34 24h retention with opportunistic + scheduled cleanup.
- FC-33 password max 128 before hashing; verify bounded 512 for legacy.
- FC-35 atomic founding reservation at checkout (paid+reserved <= cap,
  2h hold, release/settle), one pending order per account+plan;
  migration production/db/{postgres,sqlite}/0003_security_fc31_38.sql.
- FC-36 missing-order webhooks rejected; staging-only legacy flag,
  never production/live. FC-37 atomic webhook claim + atomic order
  transition. FC-38 /health/live vs /health/ready (503 DB down).
- Tests: production/tests/security-fc31-38.ts 46 PASS incl. concurrency
  (rate limit, duplicate webhooks, founding race), round-trip
  import/export, malformed builder input, search relevance. Production
  74 PASS, QA regression 60 PASS, quality gate PASS. Manual semantic,
  browser, payment and email testing remain open; noindex, checkout
  and domain held.

## Deep QA second pass (2026-12-24)
- Report: `docs/deep-qa-dec24.md`; regression suite
  `production/tests/deep-qa-dec24.ts` (44 checks).
- Fixed: portable deployment packaging (zip root manifest is
  `production/package.deploy.json`, no builder-machine `file:` deps),
  unversioned asset cache, generated wait follow-up/manual recipient
  fetch/spreadsheet duplicate log/only-if wording/WhatsApp title,
  premium sensitive-case approval gate + agent-output send step,
  ranked library search and Describe quote/generic relevance, secret
  cleaner provider/URL/connection-string shapes + depth/node caps,
  builder branch routing/stale connections/import UI/sanitize,
  Easy reply-check nudge and position-aware safety checklist,
  founding-number monotonicity (migration 0004), reset-link canonical
  origin + atomic token claim, login timing/atomic fail counter,
  webhook unknown-account retry, reused-order checkout failure,
  health readiness tables, pricing/planned-plan honesty, sample-test
  honesty, CSV formula guard, SEO robots/JSON-LD/sitemap fixes.
- Still BLOCKED/not verified: Firefox/Safari/Edge/real phones,
  live/sandbox payment, real email/password recovery, real
  third-party workflow execution, domain/indexing, real-user testing.
  Noindex, checkout, domain and indexing remain held.

## Deploy QA fixes (2026-12-24)
- Report: `docs/deploy-qa-dec24.md`; regression suite `production/tests/deploy-qa-dec24.ts` (30 checks).
- Root/deploy manifest declares registry `bun-plugin-tailwind` + `@vercel/functions`, no builder `file:` paths in zip; vercel.json rewrites `/actions` -> `/api/actions`; relative imports in api/production/server/standalone carry `.js` extensions (plain Node ESM load verified); Turso pipeline errors throw (`parseTursoPipeline`), health/ready 503 on missing table; README migrations 0001+0002+0003+0004 together in order; null/array/string bodies and prototype action names plain 400 in production + standalone; payments `orderId: string` type fix; `bun run typecheck` covers api+production+middleware, client+server via typed SDK shims (`client/tsconfig.deploy.json`, real `@hatch/space-sdk` builder-only/not on npm), and standalone.
- Still BLOCKED/not verified: real Vercel deploy, live Neon/Turso, sandbox/live payment, email recovery, Firefox/Safari/Edge/real phones, real workflow execution, domain/indexing. Noindex/checkout held.

## Runner MVP phase 1 (2026-12-24)
- For any business: describe job in plain words, build, test sample, run, plain failure alert. Engine `server/src/runner.ts`: schedule/webhook/form/email/row triggers (simulated/local), queue, retries+backoff, idempotency, pause/resume, per-step history, plain error+fix, failure alerts; condition/delay/loop/approval/AI/send/API/log/alert steps.
- Connections Gmail/Sheets/WhatsApp/Slack/Telegram + generic API, honest not_connected/mock status, vault abstraction (secretRef only, KMS envelope design, MockVault discards secrets, redaction). AI classify/draft/reply deterministic mock, sensitive approval, per-workflow spend cap. 10 templates sales/support/invoicing/marketing/operations with sample data; `production/tests/runner-mvp.ts` 45 checks. Easy builder RunnerPanel mobile integration. Docs `docs/runner-mvp.md`.
- Honesty copy updated: Runner MVP local/mock tested; live connectors require production credentials/domain/email/payment held. No competitor name on site. Team invites beyond owner/member not built/sold.

## Clean-room own runner (2026-12-24)
- Abdul Wali Qureshi correction: no third-party credits/branding in product, docs, zip, filenames or downloads. Architecture concepts studied only; original FlowCheck runner code/names/data model (`server/src/runner.ts`, `server/src/engineAdapter.ts`, `runner/flowcheck-runner/` compose app+worker+Postgres+Redis, own image definition not published/live). No source/UI/docs/connector/enterprise code copied; no third-party code reused, so no licence notice is owed; if reuse ever happens, stop and report the notice requirement.
- Study: `docs/reference-engine-architecture-study.md` (diagram, data model, lifecycle, connector interface, security, scaling, reuse-vs-rebuild, gaps, plan). Proof webhook -> mock Sheets row -> mock email local endpoints in `production/tests/engine-adapter.ts`. Docker unavailable: live runner BLOCKED not claimed. Zip scanned clean for reference-engine and competitor names.

## Engine-only package (2026-12-24)
- Abdul Wali Qureshi asked for the engine file only. Standalone zip at `~/workspace/flowcheck-engine-only.zip` (24,263 bytes, SHA-256 `216684ea5005f231d8dff880b902d5109841eff2f7b520f8c268c46d68889335`, 11 files): `src/runner.ts` (queue/retry/duplicate/pause/approval/spend/history/plain errors, mock connectors, 10 templates), `src/engineAdapter.ts` (adapter/converter), `src/index.ts`, `tests/` (runner 45 PASS, adapter 34 PASS from fresh extraction), `runner/` compose stack + env example, README run instructions, `docs/ARCHITECTURE.md`. Website/UI/library/SEO/pricing/legal excluded; no third-party names/credits/code (scan clean). Artifact itself unchanged.

## Engine bug fixes + engine-only zip v0.2.0 (2026-12-24)
- Reviewer failure cases fixed in `server/src/runner.ts`: rendered quote/reply can no longer be overwritten by the customer's own `message` field (payload message set last; AI output aliases `{{reply}}`/`{{draft}}`; exact-message regression for all 10 templates). Blank/half-filled messages and empty loop lists block before sending with a plain error; loop context persists across approval.
- Idempotency state machine pending/running/failed/paused/unsent/sent/unknown: only completed sent is duplicate-blocked; failed/paused/unsent retry with the same key and resume where they stopped without resending confirmed sends. Persistent outbox (`server/src/engineStore.ts` atomic file store, single-process) records send intent + connector idempotency key before the call; crash/lost-reply outcome becomes unknown and requires reconcile, never blind resend. No absolute no-duplicate guarantee claimed for connectors ignoring keys.
- Delays are persisted due times: Wait 1 day schedules +24h (test clock), pause/resume and restart recovery tested; sample UI simulates wait finishing instead of shortening. Engine server entry `server/src/engineServer.ts` (health live/ready, import, webhook, runs, approve/reject/retry/reconcile, pause/resume, worker tick) with `engine/Dockerfile` + `engine/docker-compose.yml` (one service, data volume, no unused DB/queue claims); local/server parity tested. Docker unavailable in build environment: container defined, not run live. Mock connectors only; live mode refused; no real WhatsApp/Gmail connected.
- Tests: runner-mvp 48 PASS, engine-adapter 38 PASS, new engine-bugs 52 PASS (repo + fresh zip extraction install/typecheck/test). Engine-only zip `~/workspace/flowcheck-engine-only.zip` 45,923 bytes, SHA-256 `f4967c3f44c45d2f680146081202cfabf9bfae9846a31ea8819520079c926f37`, 15 files, scanned clean for third-party names/credits. Packaging: `scripts/package-engine.py`; superseded `runner/flowcheck-runner/` compose stack removed.

## Engine identity/log/retention fixes + engine-only zip v0.4.0 (2026-12-24)
- Second-review bugs fixed: (1) send identity is workflow+event+step+recipient+subject (invoice/order/job/event number included with customerId/email/phone/name), so same customer's second invoice sends, same-invoice retry skips, same recipient+same invoice twice sends once; legacy pre-subject outbox keys adopted at most once by message hash. (2) Name alone is not unique: same-name loop rows get distinct persisted row identities (`loopRecipientKeys`) and each receives theirs. (3) Corrected lists match by unique/strictly-strongest facets and preserve original identity when email/phone/id added (A sent by name not resent); ambiguous same-name match with send risk stops as `needs_confirmation` (approve confirms proposed matching, clearer list with stable ids resolves, UI panel + server status/alert surface it). (4) Append log crash recovery: half-written final line truncated by byte offset + fsync before any new append, complete entry missing newline kept, corrupt complete/middle line quarantines a copy and stops startup plainly; full-line write loop, snapshot/dir fsync. Server restart-twice tested. (5) Retention trims only completed runs and their outbox entries; unfinished/failed/paused/waiting/unknown/needs_confirmation records never trimmed even over cap (low-limit 20 test: old failed run retry sends B once, never resends A).
- Docs state single-server file store limit, mock connectors/no live accounts, Docker defined but untested live (Docker unavailable in build environment).
- Tests: runner-mvp 48 PASS, engine-adapter 38 PASS, engine-bugs 141 PASS (repo + fresh zip extraction tests + typecheck; client/server tsc clean). Engine-only zip `~/workspace/flowcheck-engine-only.zip` 77,569 bytes, SHA-256 `509fa3bdb7e24b63942680b6dc45d6175955225479583d2028adab7f7a432ef3`, 15 files, name-clean scan in `scripts/package-engine.py`. No live connectors/domain/payment/indexing changed.

## Engine v0.4.1 merge + full product package (2026-12-24)
- Externally reviewed engine zip verified (232 tests PASS, typecheck clean, restart duplicate blocked) and merged: persistent append ordering with rollback/read-only on failure, compaction failure marks store unhealthy, run-key `:` separator rejection (colon workflow IDs rejected at import, adapter mock key aliasing fixed), worker tick coalescing + mid-tick enqueue draining, graceful SIGTERM/SIGINT shutdown exit 0, invalid env limits rejected plainly, malformed percent-encoded route 400. Report: `engine/QA_REPORT.md`.
- Engine tests: runner-mvp 48 PASS, engine-adapter 38 PASS, engine-bugs 152 PASS (238 total). Mock connectors only, live mode refused, single-process file store, Docker defined but untested live, workflow IDs/idempotency keys cannot contain `:`.
- Full product zip (`scripts/package-zip.py`, deterministic, name/credit scan refuses banned names; internal reference-architecture study excluded): website/UI Easy+Advanced mobile builder, Describe-to-Build, 30,100 own library/SEO pages noindex batches, 12 agents, Setup Assistant, Fix Tools, login/pricing/legal/help, production Vercel/API/DB/email/payment prepared disabled, standalone server, engine v0.4.1 with server/store/Dockerfile/tests/QA report. Root manifest is `production/package.deploy.json` (registry deps, test script includes engine-bugs).
- Held limits unchanged: no domain/deploy/indexing, payments and email prepared disabled, live connectors not connected, Docker untested live, Firefox/Safari/Edge/real phones untested.

## SaaS audit fix v0.5.0 (2026-12-24)

External audit of the engine-only zip (not the full product) found:
engine not complete SaaS, tenant isolation missing, payment
subscriptions, real integrations, customer app, credential
encryption, env fallback, docker version drift, rate limiting,
single-process storage, shared bearer, backup, docker pin. Verified
against the full product first: accounts, Paddle checkout/webhooks
and Neon/Turso already existed; the rest was built.

- Tenants/workspaces + owner/admin/member/viewer roles, tenant-scoped
  workflows/runs/credentials/billing/saved rows (migration 0005,
  personal-workspace backfill), cross-tenant tamper tests.
- My Flows dashboard: many flows per workspace, search/folder/tag
  filters, create blank/describe/template/import/duplicate,
  rename/archive/restore/delete, enable/pause, per-flow test/history,
  plan limits Free 3 / Pro 25 / Lifetime 25 / Agency 100.
- Auth: registration/login/reset already existed; added
  change-password and revoke-all-sessions. Dashboard/billing/
  integration settings UI wired to /api/workspace/*.
- Paddle live IDs wired as non-secret defaults (seller 512969,
  useflowcheck.com account name, onboarding 0%): Pro monthly/annual,
  Lifetime Founding (first-500 app-side cap), Lifetime, Agency
  monthly/annual, customer portal. Checkout hard-disabled until
  verification + domain + default payment link + webhook + API key
  (PAYMENTS_ENABLED + PADDLE_CHECKOUT_READY gates). Subscription
  lifecycle webhooks: completed/renewed/past-due/failed/cancel/refund.
- Credential vault AES-256-GCM (FC_ENCRYPTION_KEY, rotation, fail
  startup on missing/weak for live), encrypted at rest, redaction.
- Real integration connectors Gmail/Sheets/WhatsApp/Slack/Telegram/
  generic API (fake-fetch tested, timeout=unknown), mock default,
  no real credentials, no fake live claims.
- Engine per-tenant API keys + roles replace shared customer bearer,
  per-client/per-tenant rate limits, strict env fail-startup,
  version synced 0.5.0, Docker base pinned oven/bun:1.3.10,
  backup/restore scripts with SHA-256 manifest, transactional
  Postgres outbox abstraction; file store labelled single-process dev.
- Public SaaS direction; domain not verified/connected; Paddle chosen.
- Honest blockers remain: domain/verification/tax/payment link/
  webhook, real OAuth/integration accounts, Docker live run,
  live payment test, real-user proof.

## Both + Gemini + A-Z launch fixes v0.6.0 (2026-12-24)

Abdul Wali Qureshi chose Both (blueprint library + hosted engine, one
account/workspace/My Flows), asked for free Gemini API integration
for easier logic, then uploaded FlowCheck_A_to_Z_Launch_Fix_Plan.pdf
and said fix those bugs. Implemented code-fixable A-Z P0/P1 items;
full status table in docs/az-launch-status.md.

- Both: library/builder/template/describe/import blueprints store a
  validated definition in My Flows and execute on the hosted engine
  in the same workspace (approval, durable dispatch, history, plan
  limits). Canonical versioned compiler (blueprint schema v2,
  engine protocol v1); unsupported steps fail plainly.
- Gemini: optional, server-side only (GEMINI_API_KEY env or tenant
  BYOK in encrypted vault), opt-in + free-tier acknowledgement,
  redaction, free Flash/Flash-Lite/Gemma only, quotas/cache/timeout/
  429 rules fallback, usage metering. Fake-fetch tests only; no
  real key, no live claim. Research 2026-12-24: structured output
  via responseMimeType/responseSchema, key in x-goog-api-key header,
  free-tier content may improve Google products / be human-reviewed.
  Sources: https://discuss.ai.google.dev/t/are-the-prompts-i-submit-to-google-ai-studio-reviewed-by-a-human/47379
  and https://biegao.ai/en/gemini-api-free-tier-data-use-vs-paid-tier/
- A-Z: durable dispatch leases/heartbeat/stale recovery/DLQ/cancel,
  billing webhook states/out-of-order/unknown-retryable/reconcile,
  account change email/verify/sessions/export/delete, approvals/
  consent/opt-out/quiet hours, OAuth refresh/revoke/health, DST
  scheduling/backpressure, vault AAD/rotation, structured logs/
  audit/alerts, invites/last-owner, SSRF IPv4/IPv6/DNS rebinding,
  plan limits/downgrade/retention, migration ledger, CSRF/owner
  MFA hook, milestones/diagnostics, kill switches, worker script,
  secret scan. Migrations 0006 (AI) + 0007 (A-Z).
- Tests 2026-12-24: 757 checks + quality gate, 0 failures
  (incl. gemini-ai 41 fake-fetch, az-launch 108). Typechecks clean.
- External blockers unchanged: domain/DNS/TLS, Paddle verification/
  tax/bank/domain/payment link/webhook, live email SPF/DKIM,
  OAuth provider apps/live accounts, real Gemini key, production
  DB/deploy, Docker live run, real browsers/phones/users.
  Checkout and indexing remain off.

## v0.6.1 deep-QA fixes (v0.6.2, 2026-12-24)

- Provider docs checked 2026-12-24 and used verbatim for payload
  shapes: Polar webhook delivery
  https://polar.sh/docs/integrate/webhooks/delivery.md
  (Standard Webhooks id.timestamp.body, v1 base64, both whsec_ key
  formats, webhook-id dedupe); Creem webhooks
  https://docs.creem.io/code/webhooks.md (nested customer/
  subscription/product/order, subscription.paid renewal,
  refund.created lookup, cancel grace); Paddle adjustment.updated
  https://developer.paddle.com/webhooks/adjustments/adjustment-updated
  (pending_approval then approved).
- Design: migration 0009 (subscriptions, refund_ledger,
  workflow_triggers, order provider ids); payment price/product/
  amount/currency verified against the order before marking paid;
  refund ledger sums approved refunds per transaction; real-run
  data form + CSV preview with server missing-field refusal;
  schedule triggers claimed atomically by cron (daily Hobby-safe
  shipped config, Pro per-minute documented, FC_CRON_MODE records
  intent); webhook triggers hashed token/secret + idempotency;
  calendar connector (mock default, Google Calendar live code,
  fake-fetch only); signup creates no session, verify link works
  signed out; search "app"; custom 404; SEO batch default 100 with
  scaled thin-content warning. Checkout/indexing remain off.
  Detail: docs/qa-v061-fixes.md.

## Account self-service (v0.6.3, 2026-12-24)

- No new external source. Design from the v0.6.2 launch verdict
  gap (account self-service missing solid delete/export/change
  password/email/session UI) plus the follow-up spec: profile,
  both-inbox email verification, session device/IP/time, JSON
  export download, typed-confirm delete with subscription cancel
  and credential/session revocation, honest disabled billing
  portal, support, desktop/360 tests, fresh zip. Private preview
  / waitlist copy honest; checkout, indexing and live connectors
  remain off. Migration 0010 adds users.display_name and
  sessions.ip_address. Detail: docs/account-self-service.md.

## Browser QA + quiet-hours concurrency fix (v0.6.4, 2026-12-24)

- No new external source or product dependency. Abdul Wali Qureshi chose a
  free local browser QA testing tool only: no
  external repo/code added to the product, no test-tool code or
  credit in the shipped zip (e2e/ + config excluded by
  package-zip include lists), checkout/indexing stay off.
- Matrix: Chromium/Firefox/WebKit desktop, Edge project, 360/390/
  430 widths, iPhone (WebKit) + Android (Chromium) profiles;
  journeys home/describe, builder Easy/Advanced, library search
  "app", pricing/legal, Fix Tools, login/My Flows/account
  settings, signup; console/page errors, overflow, tap targets,
  screenshots/traces on failure.
- Bug found by rerunning the full chain at night PKT: a run queued
  for quiet hours counted as concurrent and refused webhook runs
  until morning on the free plan. Fix in production/lib/tenants.ts:
  only due queued + claimed/running count; waiting/future-queued
  parked jobs do not block. qa-v061 back to 71/71.
- Real Edge channel run caught /favicon.ico 404 (shells had no
  icon link); inline SVG icon added to all shells plus standalone
  favicon route. Edge journeys then pass.

## Full QA report page + PDF/Markdown (2026-12-24)

- No new external source. Abdul Wali Qureshi asked for the full QA report:
  verdict (not launch-ready, no false ready claim), scope, the
  932-check chain by suite (all 15 suites re-run 24 Dec 2026,
  0 failures, quality gate PASS separately), browser QA
  55 passed / 8 skipped / 0 failed with project matrix and
  journeys, bugs found and fixed, security/payments/engine/
  accounts/AI test detail, tested zip size + SHA-256, honest
  untested list (real Safari, real phones, live payment/email/
  integrations, real users) and launch gates.
- One data source (`client/src/qaReportData.ts`) drives the QA
  page (`#/qa`), the downloadable PDF (small built-in PDF writer,
  no new package) and the downloadable Markdown;
  `docs/full-qa-report-dec24.md` is the same Markdown shipped in
  the product zip. Fresh zip size/SHA-256 reported with delivery,
  since a zip cannot contain its own hash.

## Overnight exhaustive QA (v0.6.5, 2026-12-25)
- No new external source. Abdul Wali Qureshi: QA as much as possible overnight with
  Playwright only outside the product, fix every bug, launch-ready
  except payment integration, whole report. Baseline 932/932 re-run,
  then adversarial unit probes, black-box HTTP (standalone auth,
  tenant isolation/IDOR, CSRF, routes, concurrency), population
  validation of all 30,100 (unique ids/titles/agents, validate +
  compile clean), migration parity Postgres/SQLite + fresh apply,
  fresh-zip extract install/build/typecheck, browser matrix.
- Bugs found and fixed (regression suite
  production/tests/qa-overnight-dec25.ts, 74 checks; total 1,006):
  standalone CSRF guard missing (cross-origin logout/workspace
  mutation), standalone media 404 + no gzip/cache, trailing-slash
  404, page POST/DELETE silent 200, fc-gen-00000 crash 500 +
  phantom pages beyond 30,100, search punctuation-returns-all +
  paging clamps + CPU 65ms to 12-23ms with cache, cold hub 1.8s to
  0.26s via generatedRankMeta, secret cleaner/AI redaction card/
  IBAN/SSN/password-is, blueprint ghost/self/bad-branch/cycle
  connections silently dropped, email header injection + bad
  address/phone/HTTP method, builder unknown kind + duplicate ids,
  signup decoy cookie clobbering real session, standalone restore
  bare-copy bricking DB, IPv4-mapped IPv6 rate-limit bucket.
- Browser: 43 passed, 6 skipped, 0 product failures; WebKit could
  not launch in this environment (missing libgstreamer), 24 Dec run
  passed WebKit. Docker unavailable in environment: image defined/
  pinned, not run live. Checkout/indexing/live connectors remain
  off; no live payment/email/integration/real-device/user tested.
  No zero-bug guarantee claimed.

## Use with any LLM + Free LLM create (2026-12-25, Abdul Wali Qureshi)
- Every workflow/My Flow exports MCP config/tools, OpenAI tool JSON, Anthropic tool JSON, Gemini function declarations, REST/OpenAPI and a prompt pack; provider picker ChatGPT/Claude/Gemini/local/custom, setup steps, mock test. Exports contain no secrets (redacted, placeholder key only). Library packs Pro-locked server-side; own draft/My Flow export free of that lock.
- Live LLM API: per-tenant hashed keys (Pro/Lifetime/Agency), scopes workflows:read/run + runs:read by default, approvals:decide explicit opt-in only, workflow allowlist, per-key rate limit, expiry/revoke, audit, idempotency, human approval gate unchanged. Endpoints /api/llm/invoke|tools|run-status|approve and /api/mcp.
- Provider matrix: OpenAI, Anthropic, Gemini, xAI, Meta Llama, Mistral, DeepSeek, Qwen, Cohere, OpenRouter, Ollama, LM Studio, custom OpenAI-compatible. Connect/test/create/use each, BYOK encrypted in vault (llm:<id>, Gemini reuses gemini key, no integration slot), free/free-tier/BYOK labels, editable model picker, fallback order, Auto chain with repair round then rules, daily hosted quotas Free 20/Pro 200/Lifetime 200/Agency 1000.
- Free LLM create: Gemini free/BYOK, local Ollama/LM Studio browser-direct, custom endpoint browser-direct (key memory-only), paste-from-any-LLM import, creation prompt pack, validator/repair loop, privacy warning + acknowledgement for hosted, no paid key required.
- Storage: migration 0011 llm_api_keys/llm_provider_settings/llm_api_calls (SQLite+Postgres, standalone inline). No live provider account/key tested; fake-fetch adapters only. Domain/deploy/payments still held.

## Readiness report fixes (2026-12-25)
- Verdict kept honest: not ready to sell or launch; ready for private
  staging with checkout and indexing off (both defaults verified off).
- Describe-to-Build intent engine in server rules builder and client
  draft builder (mirrored): gym trial, dental appointment, review,
  birthday and Slack order examples now get the right trigger,
  recipient, channel, condition and message; explicit typed channel /
  recipient beats app/output pickers; no generic thanks reply, no
  unpaid check outside invoices, no unasked 48h wait. Created draft is
  built from the typed request, never a substituted library blueprint.
  AI/model drafts (Gemini, connected providers, paste import with the
  job known) pass a semantic checker or go to repair/rules fallback.
- Generated library: 24-problem pool, each business paired only with
  its 20 fitting problems (no finance-team trial reminder); delivery
  plans always send customer jobs to the customer by WhatsApp/email
  (team copy optional), internal jobs (weekly digest, escalation, new
  order) alert the team and never message the customer. Still exactly
  30,000 unique titles, 10,000 premium / 20,000 standard.
  auditGeneratedBlueprint checks title/recipient/channel/wording/fit.
- Public QA report removed from menu, routes and client files; home
  opening technical paragraph shortened; support email shown only when
  SUPPORT_EMAIL is configured and valid (invalid fails startup),
  otherwise the support ticket form is the fallback everywhere.
- Regression suite production/tests/readiness-dec25.ts (122 checks,
  added to the deploy test chain): all report examples in both
  builders, variations, AI semantic rejection, generated quality audit
  over all 30,000, QA/home/support checks, checkout/indexing off.

## Fix-all 1-17 safeguards (2026-12-25, Abdul Wali Qureshi)

- Owner directed fixing every code/docs item possible from the 25 Dec
  readiness list (1-5, 15-17) and preparing staging runbook/checklists/
  scripts for external items 6-14; payments left for now by owner
  decision. No new external source or product dependency.
- Home/product copy: live running stated as untested everywhere the
  "runs" claim appeared. Setup guides: migrations 0001-0011 in README,
  production runbook, database README and launch docs. QA/README
  contradiction: correction banners on dated reports plus canonical
  statement in README. Name cleanup: shipped code comments/docs now
  name Abdul Wali Qureshi / owner only. Ownership: docs/OWNERSHIP.md
  (sole owner). Thin-content guard: index batch above 300 refuses to
  start without SEO_INDEX_GROWTH_ACK=coverage-checked; quality gate
  now fails on thin pages. Staging: docs/staging-runbook.md plus
  read-only production/scripts/staging-check.ts. Report:
  docs/fix-all-dec25.md.

## Free / ad-supported pivot (2026-12-25, owner-directed)

- Owner directed: no login, no subscription; people make workflows
  free; monetize with ads instead of paying subscribers.
- Implemented: full payloads for anonymous visitors everywhere
  (library tiers, flagship, agents, Fix Tools, LLM exports), login/
  pricing UX removed (legacy routes land on local My Flows / why-free
  page), local browser My Flows with export/import, fair-use rate
  limits, labelled lazy AdSense slots (home/library/workflow/agents/
  help/blog) with consent gate, ads.txt generated only from a real
  configured publisher ID (404 otherwise, template in
  ads.txt.example), checkout/webhook endpoints refuse permanently.
- No external ad source or account was connected in this edit: no
  domain, no AdSense account, no publisher/slot ID, no indexing
  change, no public deploy. Those remain owner steps.
- SEO index-batch guard unchanged (default 100, >300 needs
  SEO_INDEX_GROWTH_ACK=coverage-checked).
