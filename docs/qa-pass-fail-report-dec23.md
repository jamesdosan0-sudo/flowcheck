# FlowCheck QA pass and fail report, 23 Dec 2026 (own-only update)

> Correction (25 Dec 2026): this dated report predates the runner. Lines below such as "It is not a workflow runner or host" and "FlowCheck does not run workflows" were true of the 23 Dec blueprint-only scope and are superseded. **Current truth (25 Dec 2026, supersedes older wording below):** FlowCheck includes its own runner/engine code (queue, retries, approvals, spend caps, run history) and it is local/mock tested with pretend connections. Live running with real accounts is **not tested yet**: nothing sends for real until the owner connects real accounts in production, a sample test passes and a flow is switched on. Any older line below saying FlowCheck "does not run workflows" described the blueprint-only stage before the runner was built and must not be quoted as the current product state. Canonical statement: README.md, "Does FlowCheck run workflows?"

Scope: FlowCheck is Describe-to-Build, own generated and flagship
blueprints with agent blueprints, free builder, Fix Tools, Setup
Assistant, login and test-mode checkout. On 23 Dec 2026 the third-party
catalog was removed entirely by owner decision: no third-party workflow,
credit line or platform name remains in UI, payloads, files, filenames
or docs, and no refresh/audit job or action exists that could bring it
back. It is not a workflow runner or host. Runner-only boxes are N/A.
Nothing below claims a browser, payment or runtime test that did not
happen.

## Exact counts, kept separate
- Normal generated workflows: 20,000
- Premium generated workflows: 10,000
- Own generated total: 30,000
- Flagship hand-designed templates: 100 additional
- Own workflows in total: 30,100
- AI agents: 12, plus one agent blueprint inside every own workflow
- Third-party workflows: 0. Catalog tables dropped by migration,
  refresh/audit actions deleted, scheduled jobs removed.

## Validation evidence
- Generated: 30,000 unique IDs, 30,000 unique titles, 30,000 unique
  agent names, missing agent fields 0, structural invalid 0.
- Premium steps: 9 with data check, agent decision, human approval and
  failure alert. Standard steps: 4.
- Flagship: 100 templates, 100 unique agent names, export checker
  errors 0.
- Own search verified after removal: standard "gym whatsapp" returns
  own teasers with agent names; premium tab locked for free viewers;
  Describe-to-Build returns flagship, premium, normal and agent
  recommendations from own workflows only, payloads withheld from free
  viewers.
- Pricing split verified: Free browse/search 20,000 normal limited use;
  Pro $15/month unlocks 10,000 premium, 100 flagship, full normal
  downloads, 1 agent, Setup Assistant, Fix Tools; Lifetime $150 same
  forever.
- Standalone smoke (earlier run): client built; health reported
  flagship 100, premium 10,000, standard 20,000, generated 30,000,
  own 30,100, agents 12; dummy signup and account state passed.
- Audit capture: 0 console errors, 0 mobile overflow at 390px.

## QA boxes
- [x] Step 1 staging copy, dummy data, backup script: PASS
- [x] Step 2 signup, login, logout, reset, wrong-password lock, isolation: PASS (standalone)
- [x] Step 3 builder add, connect, move, delete, undo, duplicate, save, export, checker import: PASS
- [ ] Step 4 manual run, webhook execution, schedule running: N/A, FlowCheck does not run workflows
- [x] Step 5 palette valid, empty and wrong input; IF, loop, merge, code: PASS
- [ ] Step 5 credential add, expire, remove in a runner: N/A
- [x] Step 6 error decoder 401, 403, 404, 429, 500, 502/503, timeout: PASS
- [ ] Step 6 run history and retry without double send: N/A runner-only; premium blueprints include retry-once and failure alert rules
- [ ] Step 7 restart during a run, active workflows resume: N/A runner-only
- [x] Step 7 database backup and restore on dummy database: PASS
- [x] Step 8 secret scrubbing, ID tampering, Pro payload locks server-side: PASS
- [ ] Step 8 code-node sandbox and internal-network checks in a runner: N/A
- [x] Step 9 load 10, 100, 500 concurrent on staging: PASS (earlier run, 0 failures)
- [x] Step 10 Chromium desktop and phone screen: PASS
- [ ] Step 10 Firefox: FAIL, untested
- [ ] Step 10 Safari: FAIL, untested
- [ ] Step 10 Edge: FAIL, untested
- [ ] Step 11 launch check: FAIL until live payment provider, domain,
  hosting, email provider and real-device browser tests are done

## Totals
23 PASS / 4 FAIL / 9 N/A across the original 36-box plan.
Applicable pass rate 85 percent. Remaining FAILs are Firefox, Safari,
Edge and launch readiness. No open critical or high code bug found in
tested scope.

## Bug table
| ID | Where | Steps | Expected | Actual | Severity | Retest |
|---|---|---|---|---|---|---|
| FC-2 | Own counts | Read homepage and library | Counts reconcile | 100 flagship looked inside 30,000 | Medium | Fixed: 30,000 generated plus 100 additional flagship equals 30,100 own |
| FC-3 | Flagship agents | Open flagship cards | Every own workflow shows agent | Agent not shown | Medium | Fixed: 100 unique flagship agent blueprints shown |
| FC-5 | Browsers | Firefox, Safari, Edge | Tested | Not tested | Medium | FAIL, real-device test still needed |
| FC-6 | Third-party catalog | Owner review 23 Dec | Own workflows only, no credit lines | Catalog carried credit lines | High | Fixed: catalog, actions, jobs and tables removed; own-only verified |

## Smoothness sweep, 23 Dec 2026 (evening)
Automated validation of all 30,100 own workflows plus first-time user
journeys. Blueprints are structural and setup tested only, not runtime
tested with real user credentials or apps.

### Exact tested counts
- Generated tested: 30,000 of 30,000 (20,000 normal, 10,000 premium).
  Unique IDs 30,000, unique titles 30,000, unique agent names 30,000.
  Missing title, problem, industry, business, step, checklist or agent
  fields: 0. Agent name, role, goal, prompt, tools, memory, decision
  rules, approval points, guardrails, escalation, setup steps and demo
  present on all 30,000. Premium steps 9, standard steps 4, duplicate
  step IDs 0, empty fields 0, builder validation errors 0, export
  checker errors 0, warnings 0. Sweep time about 2.4 seconds.
- Flagship tested: 100 of 100. Unique IDs, labels and agent names 100
  each. Export checker errors 0. Builder validation errors 0 after fix
  (was 94 of 100 before).
- AI agents tested: 12 of 12, all fields present.
- Search totals: normal 20,000 (834 pages), premium 10,000 (417 pages),
  all generated 30,000, industry totals sum to 30,000, nonsense query 0,
  last pages correct (8 and 16 items).

### Defects found and fixed
1. Describe-to-Build premium and normal recommendations fell back to a
   gym workflow for clinic, shop, invoice and restaurant problems.
   Fixed with weighted word matching over all 30,000 blueprints.
   Retest: clinic, shop cart, invoice, restaurant, salon and estate
   problems now recommend the right industry and problem.
2. 94 of 100 flagship templates opened in the builder with red fill-in
   errors. Fixed with the same contact placeholders generated
   blueprints use. Retest: 0 of 100.
3. Builder starter drafts showed the same red errors. Fixed the same way.
4. Exporting a wait or loop step with a non-number wrote null into the
   JSON. Fixed: the typed value stays visible as text.
5. Library search ran on every keystroke (22 to 40 ms server time each)
   and results flashed blank between pages. Fixed: faster search
   (about 4 to 8 ms), 250 ms typing pause, previous results stay on
   screen, First and Last page buttons, loading and error states with
   retry on library, Describe-to-Build, agents and flagship cards.
6. Free users landing on the flagship or premium tab hit a lock with no
   path to the free library. Fixed: one button to the 20,000 normal
   workflows. The AI Agents industry filter no longer appears on
   generated tabs where it always returned nothing.
7. Agent detail dialog could not be closed with Escape or backdrop tap.
   Fixed. Fix Tools checker failures now show an error message.

### Timings (local, after fixes)
- Search queries: about 4 to 8 ms server time (was 22 to 40 ms).
- Describe-to-Build: about 8 to 45 ms end to end.
- Library page, flagship list, agents, Fix Tools: 0 to 11 ms.
- Audit capture: 0 console errors, 0 mobile overflow at 390 px.

### User journeys tested
- First-time free user in the preview (phone width): homepage offer,
  Describe-to-Build clinic example, created draft in builder, duplicate
  and undo, JSON export, flagship lock, browse 20,000 normal free,
  search gym whatsapp (266 results), Last page (12 of 12), agents and
  detail dialog, Fix Tools lock plus free error decoder (429 decoded),
  pricing $15 and $150, login page honest not-connected state. PASS,
  0 console errors.
- Entitled user in the standalone test-mode server only (mock checkout,
  dummy account, no real payment): signup, free locks verified, mock
  Pro checkout, premium search with full 9-step draft, agent and
  checklist, 100 flagship templates, normal last page with full draft,
  12 agents with guardrails, included agent choice saved, Fix Tools
  valid, broken and empty inputs, Describe-to-Build shop example,
  health counts 100, 10,000, 20,000, 30,100, 12. PASS.
  The public preview was not given fake entitlement; it stays
  free-locked exactly as a real free user sees it.

### Remaining limits
- Firefox, Safari and Edge still untested: FAIL, unchanged.
- Live checkout, domain, hosting and email still not connected: launch
  check FAIL, unchanged.
- No workflow was run against real WhatsApp, email, sheet or calendar
  accounts. Setup Assistant is a guided checklist, not a runner.

## Deployment-ready update, 23 Dec 2026 (evening, noindex, payments held)

Abdul Wali Qureshi expanded scope: full product deployment-ready, noindex everywhere
by default, Paddle integration and domain held until he says so. No
deploy, domain purchase/connect, payment account, sandbox connection or
spend happened.

### Built
- Vercel structure: vercel.json (build, routing/rewrites, security
  headers), middleware X-Robots-Tag noindex, api functions for health,
  actions, auth, checkout, webhooks and server-rendered pricing, legal,
  hub and workflow pages plus robots.txt and segmented sitemaps.
- Noindex default on every surface: meta robots noindex in the app shell
  and server pages, X-Robots-Tag on middleware and API responses,
  robots.txt Disallow: /, sitemaps empty. Single switch later:
  SEO_INDEXING=on with SITE_URL set to the canonical domain. Tier A
  launch ceiling 100 flagship + 200 gated premium = 300 pages; Tier B
  noindex in-library; first-30 routes defined; canonical and schema
  emitted only when indexing is on.
- External database abstraction: Neon/Postgres primary, Turso/libSQL
  option, both over HTTPS; migrations for users, sessions, password
  reset tokens, entitlements with included-agent choice, founding
  counter, orders, webhook events/idempotency, submissions, rate
  limits. Local SQLite is local/test only and refused on production.
- Email abstraction (Resend/Postmark/webhook); missing provider returns
  an honest not-sent result, never fake success.
- Legal/trust: Terms, Privacy, Refund, Acceptable Use, Support and
  pricing (Free, Pro $15/month, Lifetime Founding $150 first 500 then
  $299, lifetime scope, cancel/renewal). Support mailbox only from
  SUPPORT_EMAIL config; none invented.
- Payment layer prepared, not connected: Paddle sandbox-first, Creem
  and Polar backups, checkout disabled while PAYMENTS_ENABLED is not 1
  or keys/price ids missing, webhook signature verification,
  grant/revoke, refund/cancel/past-due handling, founding counter from
  completed-payment webhooks only, customer portal configuration.
- Own-only product unchanged: 20,000 normal, 10,000 premium, 100
  flagship, 30,100 own, 12 agents, Describe-to-Build, builder, Setup
  Assistant, Fix Tools, $15/$150 split, no creator credit, no community.

### Verified
- production/tests/run.ts: 34 PASS / 0 FAIL on a dummy local database:
  migrations, health counts and noindex header, robots/sitemap/pricing/
  legal noindex, Tier A ceiling, first-30 routes, Tier B noindex, email
  honesty, signup/free plan, wrong password, checkout disabled 503,
  webhook bad signature 401, completed-payment grant with founding #1,
  counter 499 left, duplicate webhook idempotent, included-agent choice,
  refund revoke, cancel acknowledged, generic reset response.
- Production client build (bun production/build.mjs) passes; app shell
  meta robots noindex, nofollow.
- Typecheck of api functions and middleware passes.

### Remaining manual steps (Abdul Wali Qureshi approval each)
1. Buy and connect domain. 2. Create external database and run
migration. 3. Create email provider and support mailbox. 4. Apply to
Paddle and get approved. 5. Sandbox integration test. 6. Live keys.
7. Live test payment and refund. 8. Flip SEO_INDEXING=on with SITE_URL
and submit sitemap. Firefox/Safari/Edge real-device tests still open.

## All pages, fast-batch indexing update, 23 Dec 2026 (night)

Abdul Wali Qureshi chose: build all pages, index in fast batches. Noindex default
and payment/domain hold unchanged; nothing deployed or indexed.

- All 30,100 own workflows have server-rendered page routes (20,000
  normal, 10,000 premium, 100 flagship): unique slug/title/meta/H1/
  intro, steps and field names, agent summary, setup checklist, failure
  modes, FAQ, related workflows, hub links, builder/pricing CTA.
  Premium/flagship teaser only, no draft/prompt/download leak.
- Batch control SEO_INDEX_BATCH: 0 default, 300, 1000, 3000, 10000, all.
  Deterministic ranking flagship, then premium, then normal by
  completeness. Batch counts: 300 = 100 flagship + 200 premium;
  1000 = 100 + 900 premium; 3000 = 100 + 2900; 10000 = 100 + 9900;
  all = 30,100. Out-of-batch pages noindex,follow, still reachable.
- Segmented sitemaps: index + pages + template chunks max 1000 URLs,
  indexable batch only; empty and robots disallow-all while off.
  Hubs link only to current batch; in-app library searches all.
- Word targets (main content, competitor-informed, no filler): normal
  450-650 median 503 range 464-529; premium 700-1000 median 864 range
  828-900; flagship 1000-1400 median 1082 range 1001-1174; industry
  hub 600-900 range 671-853; app-pair hub 700-1000 range 702-823;
  agent page 700-1200 range 701-768; Fix Tools 709. Blog/guide 1500+.
- Quality gate over all 30,100 records: unique slugs/titles/metas/
  intros 30,100 each; missing 0, duplicates 0, thin 0, broken related
  0, premium leaks 0. QUALITY GATE PASS. Production tests 45 PASS.
- Release gate: expand batch only if prior batch about 80% indexed
  with healthy impressions in Search Console. No indexing claimed.

## QA report fixes, 23 Dec 2026 (night): all 30 issues

Abdul Wali Qureshi pasted an independent QA report (6 critical, 12 high, 8 medium,
4 low) and ordered every issue fixed in order: startup, webhook and
checkout, premium logic and message text, lost edits and account access,
then the rest. Each issue was verified against the current build first;
several medium items (SSR pages, robots/sitemap/404, legal pages,
waitlist admin, security headers in production) were already partly
fixed by the deployment-ready build and were completed and retested.
The earlier line in this file saying no open critical or high bug was
found is superseded by this section and must not be used as launch
approval. Noindex, checkout, domain and indexing stay held; no
competitor name, creator credit or fake proof anywhere.

### Per-issue status and proof

Critical:
1. Standalone fresh copy: FIXED. Standalone is self-contained (own
   dependencies, SDK shim, bundled `dist/server.js`, migrations copied
   to `dist/migrations/`), `.env.example` lives in `standalone/`, README
   says never install at repo root. Proof: fresh zip extraction,
   `cp .env.example .env`, `bun install`, `bun run build`, `bun start`,
   health counts correct (clean-copy test below).
2. Webhook default secret: FIXED. No default secret in code or env
   examples; webhook returns 503 while checkout is disabled; mock mode
   refuses to start without a 32+ character random secret; production
   verifies the real provider signature and checkout requires a webhook
   secret. Proof: forged signature 401 in regression tests; clean-copy
   forged webhook refused.
3. Mock checkout default: FIXED. Default is disabled everywhere; mock
   needs `CHECKOUT_MODE=mock` plus `MOCK_CHECKOUT_ACK=private-staging`
   plus a strong secret, private staging only.
4. Fake founding places: FIXED. Grants require a real user and a real
   matching order (production creates a pending order before redirect;
   standalone mock order must match user and plan), idempotent by event
   id. Proof: fake-user lifetime events leave the counter at 0.
5. Premium branches: FIXED. All 10,000 premium blueprints carry explicit
   connections: data-check true/false, real human approval step with
   approved/rejected paths, send error branch to the failure alert
   (alert runs only on error), skip-to-log paths. Builder palette gained
   Human approval and Get the records steps; export writes branch
   labels; checker flags a failure alert wired on the main path.
   Proof: 30,000-blueprint scan, 0 invalid, 0 alerts on main path.
6. Internal labels in customer messages: FIXED. Real message copy
   written for all 20 problems (WhatsApp and email subject/body).
   Proof: scan of all 30,000 blueprints, 0 label leaks.

High:
7. Builder edits lost: FIXED. Handed-in draft is consumed once on load;
   returning to the builder restores saved edits from local storage.
8. Access status stale: FIXED. Login, signup, logout, checkout and
   agent choice invalidate all product queries and broadcast an account
   change event; locks refresh without reload.
9. Included agent choice: FIXED. Choose button on the agents page and
   detail dialog; server validates against the 12 agents, flagship
   agents and exact generated workflow agent names (arbitrary text
   refused); chosen agent unlocks in full, other 11 stay locked
   teasers as +$7/month extras. Owner admin sees all 12 for support.
10. Flagship agent reachable: FIXED. Agent blueprint shown on the card,
    in the builder, and inside the downloaded JSON for flagship and
    generated workflows. Free teasers still leak nothing.
11. Secret cleaner: FIXED. Covers access_token, refresh_token,
    client_secret, x-api-key, apiToken, Stripe sk_live_/sk_test_,
    Google AIza, Telegram bot tokens, JWT, bearer, private keys and
    secret-named fields; wording never promises secret-free.
    Proof: eight-secret test, all removed.
12. Lifetime downgrade: FIXED. Pro checkout blocked for Lifetime,
    Pro grant after Lifetime ignored, subscription cancel/past-due
    never removes Lifetime, unrelated subscription refund ignored.
13. Owner email takeover: FIXED. Owner email cannot sign up publicly
    (standalone and production); owner account is created only by
    `standalone/scripts/create-owner.ts` or
    `production/scripts/create-owner.ts`. If an owner account somehow
    already exists from before this fix, verify it manually before
    launch; none exists in any live database today.
14. Password reset honesty: FIXED. Without an email provider the reset
    endpoint returns 503 saying reset email is not configured; the UI
    shows the server message. Email setup remains a launch requirement.
15. Spam/bots: FIXED. Per-connection rate limits on signup, login,
    reset, checkout, submissions and metric events (no shared global
    bucket), honeypot on signup and founding forms. A CAPTCHA provider
    can be added at launch if abuse appears; none is connected today.
16. Condition after send: FIXED. Only-if-needed condition sits before
    the send in all blueprints, false path skips to the log.
    Proof: scan count 0 bad.
17. Scheduled recipient fetch: FIXED. Get-the-records step after every
    schedule that messages customers, generated and flagship.
    Proof: scan count 0 bad.
18. Search/matching: FIXED. Plurals and synonyms (invoices, dentist,
    plumbing, quotes), whole-word matching, no-match instead of a wrong
    recommendation, builder phrase "in order to reply faster to
    enquiries" creates a reply draft, not abandoned cart.
    Proof: regression examples pass.

Medium:
19. Login lockout/enumeration: FIXED. Counter resets after the wait,
    per-connection login limit, neutral signup and login messages.
20. Checker crash on steps [null]: FIXED. Invalid steps are skipped
    and reported; connections and fields are null-safe.
21. Raw validation JSON: FIXED. Plain-sentence errors from standalone
    actions and production API failure handler.
22. Dark-mode contrast: FIXED. Dark text on teal (9.1:1) and pink
    (4.97:1) buttons; light mode 5.24:1 and 4.71:1. All pass WCAG AA.
23. Page addresses: FIXED. Every view has a hash address (#/library,
    #/agents/clinic, ...) with Back support and bookmarking; workflow
    cards link to /workflows/<id> pages; clean paths map on load.
24. SEO basics: FIXED and verified. Meta description on app shell and
    SSR pages, server-rendered pricing/legal/hub/workflow pages,
    robots.txt and segmented sitemaps, real 404 for unknown addresses
    in production and standalone. Still noindex everywhere by default.
25. Selling pages: VERIFIED/FIXED. Privacy, terms, refund, acceptable
    use, support form and page, cancel via customer portal or support
    wording, owner waitlist admin with counts, breakdowns and rows.
    Support mailbox still opens only when real (none invented).
26. Security headers/health: FIXED. CSP, frame denial, nosniff,
    referrer and permissions policies in standalone, production API,
    middleware and vercel.json; health no longer exposes memory or
    provider detail.

Low:
27. Pricing missing space: FIXED ("20,000 normal, 10,000 premium").
28. Tap targets: FIXED. 44px minimum height for buttons, selects and
    inputs in the base theme.
29. Price rise shown: FIXED. $299 after the first 500 appears on
    pricing, lifetime card, account and SSR pricing page.
30. Reset token in address: FIXED. Token is stripped from the URL on
    load; reload never replays it.

### Retest evidence
- production/tests/qa-regression.ts: 51 PASS / 0 FAIL (30,000-blueprint
  branch/message/fetch/condition scan, secret cleaner, search examples,
  fake webhook founding, lifetime downgrade/cancel, agent choice and
  locking, owner signup block, reset honesty, lockout reset, per-IP
  limits, health/headers/404/robots, source checks).
- production/tests/run.ts: 61 PASS / 0 FAIL.
- Quality gate over 30,100 pages: PASS. Word medians after branch/fetch
  steps: normal 515, premium 905, flagship 1,084; unique
  slugs/titles/metas/intros 30,100; premium leaks 0.
- Clean-copy standalone test from a fresh zip extraction: see the
  delivery report for the exact commands and results. Checkout
  disabled by default, forged webhook refused, mock staging flow with
  a strong secret grants only through a real order.
- Name-clean scan over the zip contents: no competitor name, no
  creator credit, no published default secret.

### Still untested / launch blockers (honest)
Firefox, Safari, Edge and real phones untested. Real payment provider,
real email sending, domain, hosting and indexing still held until
Abdul Wali Qureshi approves each. No workflow has been run against real customer
accounts; blueprints are structure and setup tested, not runtime
tested. Launch verdict remains: not ready to sell until domain,
payment approval, email provider, support mailbox and browser tests
are done, in that order.

## QA report fixes, 24 Dec 2026 (middleware, IP spoofing, blueprint honesty)

Abdul Wali Qureshi pasted an independent 24 Dec QA review (verdict: not ready for
public launch). Fixed in code and retested the same day:

- P0 middleware: FIXED. `middleware.ts` returned a terminal empty
  `Response`, which would have blanked every matched production route.
  It now returns Vercel's `next({ headers })` continuing response from
  `@vercel/functions` (x-middleware-next: 1) with noindex (default) and
  security headers attached. Matcher still excludes only `api/`
  functions, which set their own headers; pages, static assets,
  /health, robots.txt, sitemaps, SEO rewrites and unknown-path 404 all
  continue to their real handlers. Regression tests assert the
  continuing response, headers, matcher and route survival; a fresh
  production probe (middleware + rewrites + built public/ assets)
  returned 200 for /, main.js, main.css, pricing, health, robots,
  sitemap, terms, help, status, demo, workflows, agents, tools, login,
  builder, library and 404 for an unknown path. The probe also caught
  and fixed a crash in the /workflows hub page (stray template
  variable); hub rendering is now regression-tested.
- P1 rate-limit IP spoofing: FIXED. `clientIp` no longer trusts the
  first (client-supplied) `x-forwarded-for` value. Order: platform-set
  `x-vercel-forwarded-for`, then `x-real-ip`, then the LAST valid
  forwarded entry (appended by the nearest trusted proxy), with strict
  IPv4/IPv6 validation and one shared "unknown" bucket for malformed
  values, so rotating spoofed values cannot mint fresh rate-limit
  buckets. Production dispatch now uses the same helper; standalone
  behind TRUST_PROXY takes the last valid entry, otherwise the socket
  address. Spoof tests cover forged first values, platform headers
  winning, malformed fallback, invalid octets and IPv6.
- Blueprint-not-runner honesty: STRENGTHENED. Homepage hero, pricing
  (app and server-rendered), does/does-not section, Easy Mode done
  screen, builder export/download area and download confirmation, and
  the production meta description now state plainly that FlowCheck is
  a blueprint and setup product, not an automation runner or execution
  engine, and runs/sends nothing for the customer; a blueprint runs
  only in the customer's own accounts after they connect, test and
  switch it on.

Still held / untested (unchanged, launch blockers in order): live or
sandbox payment journey with a real provider account (success, failure,
duplicate webhook, refund, cancel, lifetime, concurrent founding) is
NOT tested and checkout stays disabled; email provider and password
recovery sending are NOT connected (reset honestly returns 503 while
unconfigured); Firefox, Safari, Edge and real phones are NOT tested
(Chromium only); no workflow has run against real customer accounts;
domain, hosting deploy and indexing remain held until Abdul Wali Qureshi approves
each. Verdict stays: not ready for public launch or payments until
those are done. Noindex everywhere, premium payloads server-side,
Easy/mobile builder unchanged.

## Deep QA FC-31..FC-38 fixes, 24 Dec 2026 (security first)

| ID | Issue | Status |
|---|---|---|
| FC-31 | No JSON request-size limit | FIXED: per-endpoint declared + streamed byte caps (auth 16KB, checkout 4KB, actions 2.6MB, webhook 1MB), 413 plain error, malformed 400 plain, Fix Tools/import oversized plain message. Production + standalone + preview aligned. |
| FC-32 | Non-atomic rate limiting | FIXED: single conditional upsert returning count (Postgres + SQLite/libSQL); standalone/preview synchronous check-and-increment. Test: 50 concurrent, limit 10, exactly 10 pass. |
| FC-33 | Password maximum length missing | FIXED: 128 cap rejected before hashing (signup/reset/owner/client); login verify bounded at 512 so pre-cap accounts are not locked out. |
| FC-34 | Rate-limit record retention | FIXED: 24h retention, opportunistic hourly cleanup, scheduled sweep script, window_start index, retention docs. |
| FC-35 | Founding-price concurrency | FIXED: atomic founding reservation at checkout (paid+reserved <= cap), 2h hold, release on failure/expiry, settle on verified webhook, one pending order per account+plan. Test: 10 concurrent buyers, 3 places left, exactly 3 at $150 / 7 at $299, cap never oversold. Checkout still disabled live. |
| FC-36 | Legacy webhook order bypass | FIXED: missing order id rejected; explicit staging flag only, never production deploy or live Paddle. Tests cover default/staging/production. |
| FC-37 | Webhook concurrency | FIXED: atomic event claim (processing/processed, 5-minute reclaim, 503 in-progress) + atomic order pending-to-paid. Test: 20 concurrent duplicate deliveries, one grant, one founding increment. |
| FC-38 | Health readiness ambiguity | FIXED: /health + /health/live liveness only; /health/ready checks DB, migrations, session-secret safety, 503 when down, no memory/secret leak. DB-down tested. |
| FC-39 | Workflow semantic quality | OPEN: manual testing still required (25 normal + 25 premium + 100 flagship by an unfamiliar user). Structural/round-trip/search tests added, not a substitute. |
| FC-40 | Cross-browser compatibility | OPEN: Firefox/Safari/Edge/real phones untested. |
| FC-41 | SEO content usefulness | OPEN: human review + start 100-300 pages after domain approval. Noindex held. |
| FC-42 | Actual payment journey | OPEN: sandbox/live provider testing still required. Checkout held disabled. |

Also added: import/export round-trip field-preservation tests (flagship,
premium, easy goal, numeric wait/loop fields; connections and agent
preserved, exported from/to connection shape now imports correctly),
builder malformed-input hardening (null/unknown steps, duplicate ids,
oversized fields, bad connections), search relevance sample.
Suites: security FC-31-38 46 PASS, production 74 PASS, QA regression
60 PASS, quality gate PASS (30,100). Noindex/checkout/domain held.
