# FlowCheck full QA report

FlowCheck v0.6.5 (pre-revenue, checkout and indexing off). Report date: 25 December 2026 (overnight sweep).

## Verdict

Overnight exhaustive QA (25 Dec 2026): every bug found was fixed and regression-tested. 1,006 automated checks pass with 0 failures and the quality gate passes. No known code bugs remain, but that is not a guarantee of zero bugs: no live payment (excluded by request), live email, live integration, real Safari, real phone or real user has been tested, and those external gates still decide launch.

- **1,006** automated checks pass, 0 fail (16 suites, re-run 25 Dec 2026)
- **43 / 6 / 0** browser journeys passed / skipped / failed (WebKit blocked by missing system library in this environment)
- **PASS** quality gate: 30,100 pages, 0 premium leaks
- **0** live payments, live emails or live integrations tested

## Scope and method

- Product: 30,100 own workflows (20,000 normal generated, 10,000 premium generated, 100 flagship hand-designed), each with its own AI agent blueprint, plus 12 original AI agents, Easy/Advanced mobile builder, Describe-to-Build, Fix Tools, Setup Assistant, My Flows workspace, hosted engine with mock connectors by default, accounts, billing code with checkout hard-disabled, and server-rendered SEO pages held at noindex.
- Method: local test mode only. Dummy SQLite databases, dummy secrets, fake fetch for every provider call, mock connectors, checkout disabled, indexing off. No live account, no real email and no real payment was touched by any suite.
- Generated workflows are structure-checked by the quality gate and semantic assertions; they are not hand-made and not runtime-tested against real customer accounts. Agent blueprints are setup templates, not separately hosted running agents.
- Browser QA ran against a local standalone server with a fresh throwaway database, seeded accounts, mock connectors and checkout disabled.

## Automated check chain: 1006 checks, 0 failures

Every suite below was re-run on 25 Dec 2026 against dummy databases, dummy secrets and fake fetch. All passed.

| Suite | Checks | What it covers |
| --- | ---: | --- |
| `production/tests/run.ts` | 75 | Health, noindex, SEO batches, legal/pricing pages, auth, checkout-disabled honesty, payment webhook grant/refund, founding intent, support, metrics, middleware, rate-limit IP handling |
| `production/tests/qa-regression.ts` | 61 | Library search ranking, Describe-to-Build relevance, builder modes, honesty copy, mobile layout rules |
| `production/tests/security-fc31-38.ts` | 47 | Security findings FC-31 to FC-38: body limits, password caps, reservation races, health split, tenant isolation guards |
| `production/tests/deep-qa-dec24.ts` | 44 | Deep QA regressions: generated-workflow semantics, secret cleaner shapes, builder routing, import safety, founding record insert-only |
| `production/tests/deploy-qa-dec24.ts` | 30 | Deploy packaging: actions routing, ESM imports, database error surfacing, null/prototype action names, save-workflow handler |
| `production/tests/runner-mvp.ts` | 48 | Runner MVP: queue, steps, retry, approval, spend limits, history, plain errors, trigger kinds |
| `production/tests/engine-adapter.ts` | 38 | Blueprint-to-engine conversion and client adapter, proof failure plain error, fix and alert |
| `production/tests/engine-bugs.ts` | 152 | Engine bug regressions: dispatch, approvals, quiet hours, idempotency, outbox, delays, retention, honest limits in docs |
| `production/tests/saas-audit.ts` | 61 | SaaS audit: tenancy, roles, plan limits, saved-flow lifecycle, invalid config fails startup |
| `production/tests/engine-saas.ts` | 55 | Engine SaaS layer: credential vault, connector fake-fetch behaviour, backup/restore with tamper refusal |
| `production/tests/gemini-ai.ts` | 41 | Optional AI helper with fake fetch only: schema validation, redaction, quotas, fallback to built-in rules |
| `production/tests/az-launch.ts` | 108 | A-Z launch fixes: durable dispatch, billing lifecycle, approvals safety, SSRF guards, kill switches, webhook integrity |
| `production/tests/qa-v060-fixes.ts` | 64 | v0.6.0 deep-QA fixes: Postgres BIGINT timestamps, idempotent paid grants, duplicate-approval race, atomic plan limits |
| `production/tests/qa-v061-fixes.ts` | 71 | v0.6.1 deep-QA fixes: payment verification, refund ledger, separate subscriptions, triggers, signup enumeration |
| `production/tests/account-self-service.ts` | 37 | Account settings: profile, password/email change, sessions, JSON export, delete with subscription cancel, standalone parity |
| `production/tests/qa-overnight-dec25.ts` | 74 | Overnight sweep regressions: catalog bounds/phantom pages, search clamping and speed, secret cleaner card/IBAN/SSN, connection and header-injection validation, standalone CSRF/media/gzip/trailing-slash/405, tenant isolation, restore refusal |
| **Total** | **1006** | **0 failures** |

Quality gate: production/tests/quality-gate.ts: PASS. All 30,100 workflow pages have unique slugs, titles, meta descriptions and intros; 0 missing, 0 duplicates, 0 thin pages, 0 broken related links, 0 premium payload leaks in free teasers. Median length about 522 words (normal), 919 words (premium), 1,150 words (flagship).

## Browser QA: 43 passed, 6 skipped, 0 product failures (WebKit environment-blocked)

Overnight rerun 25 Dec 2026: 43 passed, 6 skipped, 0 product failures. The 14 WebKit journeys could not launch in this environment (missing libgstreamer system library), which is an environment limit, not a product failure; the 24 Dec run passed WebKit 55 / 8 skipped / 0 failed overall. The skips are one journey by design: signup UI runs only on chromium-desktop because signup is rate-limited per connection; the other projects use seeded accounts. Every journey also asserts no console errors, no page errors, no failed requests, no horizontal overflow, and visible tap targets at least 40px tall (product target 48px). Screenshots and traces are kept on failure; none were needed in this run. The browser test tooling is QA-only and is not included in the shipped product zip.

| Project | Engine | Viewport | Result |
| --- | --- | --- | --- |
| chromium-desktop | Chromium | 1280 x 800 | 7 passed |
| firefox-desktop | Firefox | 1280 x 800 | 6 passed, 1 skipped |
| webkit-desktop | WebKit (open-source engine, not Safari) | 1280 x 800 | blocked: browser cannot launch in this environment (missing libgstreamer), 24 Dec run passed |
| edge-desktop | Microsoft Edge (real Edge channel) | 1280 x 800 | 6 passed, 1 skipped |
| chromium-360 | Chromium, Android profile | 360 x 800 | 6 passed, 1 skipped |
| chromium-390 | Chromium, Android profile | 390 x 844 | 6 passed, 1 skipped |
| chromium-430 | Chromium, Android profile | 430 x 932 | 6 passed, 1 skipped |
| iphone-webkit | WebKit, iPhone 14 profile (emulated) | iPhone 14 | blocked: browser cannot launch in this environment (missing libgstreamer), 24 Dec run passed |
| android-chromium | Chromium, Pixel 7 profile (emulated) | Pixel 7 | 6 passed, 1 skipped |

### Journeys (each runs in every project unless noted)

- Home and Describe-to-Build draft: describe a gym reminder problem in plain words, get a workflow, open it as a builder draft in Easy mode.
- Builder Easy and Advanced modes: Easy is the default, Advanced toggle works, Add-step sheet opens and closes.
- Library search: searching "app" returns workflow cards (appointment, approval, WhatsApp), clear search works, no endless loader.
- Pricing honesty and legal pages: pricing says checkout is not connected yet and shows $15/month; Terms, Privacy, Refund, Acceptable use and Support all open.
- Fix Tools error decoder: a pasted 429 error returns a plain-English fix.
- Account login, My Flows add flow, account settings: seeded account logs in, adds a named flow, account settings opens.
- Signup UI neutral message (chromium-desktop only): new signup gets the neutral "if that email is new" message, revealing nothing about existing accounts.

## Bugs found and fixed

### Overnight exhaustive QA (25 Dec 2026)

- Standalone server had no CSRF/origin guard: a cross-site POST carrying the session cookie could log a user out or mutate their workspace. Same guard as production now applies (signature webhooks exempt); cross-origin logout and workspace create return 403, same-origin still works.
- Standalone never served media files: gallery images and the walkthrough video 404ed. Built public assets now serve with gzip for text, immutable cache for hashed media, and path traversal still 404s. Trailing-slash page URLs redirect to canonical instead of 404; POST/DELETE to a page is 405, not a silent 200.
- Catalog bounds: /workflows/fc-gen-00000 crashed with a 500 and /workflows/fc-gen-99999 served a phantom workflow beyond the 30,100 catalog. Out-of-range indexes now refuse and both URLs 404.
- Search: punctuation/emoji-only queries returned the whole catalog; page 0 returned nothing, page -5 returned page 1, perPage -1 dumped 29,999 items and perPage 0 made pages Infinity. All clamp or match nothing honestly. Search CPU cut from about 65ms to 12-23ms per query with precomputed token sets plus a bounded result cache (50 parallel searches: 3.1s before).
- Cold workflows hub took about 1.8s building all 30,000 blueprints for ranking; lightweight rank metadata (verified against full blueprints across a population sample) cuts it to about 0.26s.
- Secret cleaner and AI redaction missed payment card numbers, IBANs, national ID numbers and password written in words (password is ...). All are now removed and warned about; normal invoice text is untouched.
- Blueprint validation silently dropped invalid connections, so a branched import could deploy as a straight line and send on rejected/error paths. Ghost, self, bad-branch and main-path cycle connections are now plain errors. Email header injection (CRLF plus Bcc), bad email addresses, non-numeric WhatsApp numbers and invented HTTP methods are refused; template placeholders still work.
- Builder validation masked unknown step kinds behind a palette fallback and allowed duplicate step ids; both are now errors.
- Signup decoy cookie clobbered a real logged-in session; it is only set for logged-out callers now, keeping enumeration protection.
- Standalone restore was a bare file copy: restoring a corrupt or wrong file silently bricked the database. It now verifies SQLite header, integrity and FlowCheck tables, refuses bad files and keeps the previous database as .pre-restore.
- IPv4-mapped IPv6 client addresses (::ffff:1.2.3.4) fell into the shared unknown rate-limit bucket; they are recognised as real clients now.

### Latest browser QA round (24 Dec 2026)

- Quiet-hours queued runs blocked webhook runs: a run parked until morning counted as concurrent and refused new webhook runs on the free plan. Fixed so only due queued plus claimed/running jobs count; waiting parked jobs no longer block.
- Missing favicon 404, caught by the real Edge run: shells had no icon link. Inline SVG icon added to all shells plus a standalone favicon route; Edge journeys then pass.

### Payments and billing (v0.6.1 deep QA)

- Payment verification: a completed-payment webhook must carry the order price id, subtotal and currency before anything is marked paid. Buyer-controlled metadata alone grants nothing; mismatches leave the order pending and alert support.
- Refund ledger: approved refunds are summed per transaction; pending or rejected refunds change nothing, redelivery counts once, partial refunds keep access, full refunds revoke only the matching subscription.
- Separate subscription records: cancelling an old Pro plan after upgrading to Agency or Lifetime no longer touches the new plan; account deletion cancels every renewing subscription or blocks.
- Duplicate approval sends: approve, reject and resume claim the run with one conditional update before executing. Five simultaneous approvals produce one send and four plain 409 responses.
- Paid-but-ungranted orders: grant is idempotent with an atomic founding-settlement claim; provider retries re-grant instead of being answered as duplicates. Failure-injection tested.

### Security and accounts

- Signup enumeration: new, existing and reserved emails get the identical response and no session; the verification link works signed out.
- Login lockout is per IP plus account, so an attacker cannot lock the real owner out from another connection. Rate-limit IP handling ignores spoofable forwarded-for values.
- Middleware continues requests with noindex and security headers instead of returning a terminal empty response.
- Secret cleaner missed shapes (several provider token formats, credentials inside URLs, connection-string passwords, embedded private-key blocks) are now removed; adversarial deeply-nested input is capped instead of producing gigabytes of output.
- Member-add can never change an existing member or owner; the last owner cannot be demoted or removed, enforced in SQL too.
- SSRF guards block private, reserved and metadata addresses, alternate encodings, URL credentials and DNS rebinding on redirects.

### Engine, triggers and real-run data

- Schedule triggers fire from the cron worker with atomic claiming; inbound webhook triggers use a one-time hashed secret, require an idempotency key and resolve the tenant server-side.
- Real runs ask for the customer data first (form derived from the flow fields, or CSV upload/paste with validation and preview); the server refuses a real run with missing fields before approval, naming them.
- Send-time recheck: opt-out, pause, archive, kill switches and quiet hours are rechecked at approval and in the dispatch worker.
- Calendar flagship templates compile to a calendar connector; all 100 flagship templates compile for My Flows. Sample data covers time, date, appointment, service, location, business, order and link fields.

### Library, builder and honesty copy (deep QA)

- Generated-workflow semantics fixed population-wide: 10,000 wait variants now send a real next-day follow-up, 2,400 manual-trigger blueprints fetch recipients first, 6,000 spreadsheet blueprints no longer log twice, premium approval only pauses sensitive cases, and the agent draft is the message actually sent.
- Library search was unranked ("dentist" first hit was a gym template); search is now score-ranked and Describe-to-Build matches intent or honestly returns no match.
- Builder branch routing, stale template connections, missing blueprint import UI, secret fields surviving import, and validation accepting infinite waits or non-https URLs were all fixed and regression-tested.
- Honesty copy: planned features labelled planned, internal structure score no longer dressed up as a quality score, no fake counters or testimonials, pricing follows the real checkout gate.

### Packaging and deployment

- Fresh-zip production build failed because the shipped manifest pointed at builder-machine files; the zip now ships a clean registry-pinned manifest and is scanned for banned names and machine paths before packaging.
- Postgres timestamp columns widened to BIGINT (migration 0008) with a health check that probes every epoch-ms column, so a broken schema reports not-ready instead of silently failing later.
- Actions routing, ESM import extensions, database error surfacing (failed writes are never silent), and null/prototype action names returning plain 400s.

## Security, payments, engine, accounts and AI tests

### Security

- 47 FC-31 to FC-38 checks plus adversarial checks inside the A-Z (108), SaaS audit (61) and deep QA (44) suites: tenant isolation with cross-tenant 404s, role enforcement, CSRF origin guard, body limits, rate limits, secret redaction in logs and exports, credential vault encryption with rotation, kill switches for checkout, connectors, dispatch, indexing, AI and signups.
- Secret and banned-name scan of the shipped files: clean. No credentials, API keys or provider secrets are in the product zip; tests use dummy secrets only.

### Payments (code tested, live provider not tested)

- Webhook signature verification, stale replay rejection, duplicate idempotency, out-of-order guard, unknown account/plan/order stays retryable, renewal, past-due, cancel, refund and dispute paths, lifetime protection, founding counter moves only via a verified webhook.
- Checkout is hard-disabled and says so honestly (503 with a plain message) until provider verification, domain approval, payment link, webhook and tax setup are complete. No live or sandbox payment has been taken.

### Engine and integrations (mock by default)

- 152 engine bug regressions, 48 runner checks, 38 adapter checks and 55 engine-SaaS checks: durable dispatch queue with leases and heartbeat, stale-lease reclaim, bounded retries with backoff, dead-letter plus alert, approval gates before customer sends, consent and opt-out blocks, quiet hours, duplicate idempotency, persistent outbox, backup/restore with hash manifest and tamper refusal.
- Real connector code ships for Gmail, Sheets, Calendar, WhatsApp, Slack, Telegram and generic API, tested against a fake fetch only. Mock (pretend) connectors are the default and are labelled as such; live mode is refused without vault credentials. No real provider account is connected.

### Accounts

- 37 account self-service checks plus auth checks in the production suite: signup neutrality, login, wrong-password rejection, password change revoking other sessions and reset tokens, email change verifying both inboxes, session list with device/IP/time and revoke, password-reauth JSON export with no secrets, typed-confirm delete that cancels subscriptions first, shared-owner delete blocked.
- Password reset with no email provider configured returns an honest not-configured response instead of faking success.

### AI helper (optional, fake fetch only)

- 41 checks: server-side only, opt-in, free-tier privacy warning, secrets always redacted, schema-validated output with one repair retry, per-plan quotas, timeout and rate-limit fallback to the deterministic built-in rules. AI cannot propose code steps or remove approval, log or failure-alert steps. No real AI key or live call was tested.

## Product zip and hash

- Tested zip: `flowcheck-full-product.zip`, rebuilt after the overnight sweep (see delivery note), built 25 Dec 2026, after the overnight QA sweep and a fresh-extract install/build/test.
- SHA-256: `reported with the delivery message (a zip cannot contain its own hash)`
- The shipped zip is rebuilt after this report is finalised, so its size and SHA-256 are reported with the delivery message instead: embedding a zip's own hash inside itself would change the hash. The packaging script scans every shipped file for banned third-party names, credits and builder-machine paths, and refuses to package if any are found. Browser QA tooling, test results and this report's test databases are not in the product zip.

## Not tested (honest list)

- Real Safari on a real iPhone or Mac. WebKit here is the open-source engine build and the iPhone profile is emulated; neither is Safari.
- Real phones (iOS and Android hardware), real mobile networks, and real-user or prepayer acceptance. Nobody outside the build process has used this with real customers.
- Live payments: no sandbox or live checkout, renewal, failed payment, refund or dispute has run against the real payment provider. Provider verification, tax, bank, domain approval, default payment link and webhook setup are incomplete, so checkout stays disabled.
- Live email: no provider, domain authentication (SPF/DKIM/DMARC) or support mailbox is wired; signup, verification, reset and invite mail have not been delivered end to end.
- Live integrations: no real WhatsApp, Gmail, Google Sheets, Calendar, Slack or Telegram account is connected or tested. Connector code is fake-fetch tested with mock connectors as the default.
- Live AI helper: no real key, no live model call, no quota or billing behaviour observed.
- Production deployment: no domain, DNS, TLS, staging or production hosting, production database, cron plan or backup-restore drill on real infrastructure. The Docker image is defined and pinned but was not run live.
- Generated library usefulness: 30,000 generated blueprints are structure-checked, not validated by humans or customers for business usefulness.
- Load and scale: queue capacity, concurrent-run limits and indexes are code-tested; no production load test has run.

## Launch gates (all must pass before launch claims)

1. Staging deploy with noindex and checkout off: run migrations in order, health ready, worker running, kill switches tested.
2. Connect domain and TLS, set the site URL, keep noindex.
3. Wire the email provider with SPF, DKIM, DMARC and a support mailbox; verify signup, verification, reset and invite mail end to end.
4. Create provider apps for each integration; connect one real account per connector and send one approved test message each.
5. Complete payment provider verification, tax, bank, domain approval, payment link and webhook; run the full sandbox then live payment lifecycle (buy, renew, fail, cancel, refund, dispute) before enabling checkout.
6. Add the optional AI server key with quota alerts, and confirm the privacy copy matches the key type actually used.
7. Run a backup-restore drill on staging and record measured recovery point and recovery time.
8. Real-device pass: iOS and Android hardware, real Safari, real Edge on Windows.
9. Only then release indexing in a small batch (100 to 300 pages first), watching for thin-content signals before widening.
10. Keep rollback ready: redeploy the previous build, forward-fix migrations only, and use kill switches to pause checkout, connectors, dispatch, AI or signups independently.

## Reproduce

- bun production/tests/run.ts  (and each suite file listed in the table above)
- bun production/tests/quality-gate.ts
- Browser QA: install the free local browsers once, then run the e2e suite; it starts a local standalone server with a fresh throwaway database, mock connectors and checkout disabled. See e2e/README.md in the source (test-only, not shipped in the product zip).
- Rebuild the product zip with scripts/package-zip.py; it prints the byte size, SHA-256 and file count, and refuses to package banned names or machine paths.

Checkout, indexing and live connectors stay off until the launch gates above are done and explicitly approved.
