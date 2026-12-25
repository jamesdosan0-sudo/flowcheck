# FlowCheck Deep QA Report — 24 December 2026 (second pass)

> Correction (25 Dec 2026): the verdict paragraph below calls FlowCheck "a blueprint and setup product: it does not run, send or host automations". That contradicted the README and the runner code shipped in the same package. **Current truth (25 Dec 2026, supersedes older wording below):** FlowCheck includes its own runner/engine code (queue, retries, approvals, spend caps, run history) and it is local/mock tested with pretend connections. Live running with real accounts is **not tested yet**: nothing sends for real until the owner connects real accounts in production, a sample test passes and a flow is switched on. Any older line below saying FlowCheck "does not run workflows" described the blueprint-only stage before the runner was built and must not be quoted as the current product state. Canonical statement: README.md, "Does FlowCheck run workflows?"

## Verdict

**Not ready for public launch or payments.** The product is stronger after
this pass and every automated suite passes, but live/sandbox payment,
real email/password recovery, Firefox/Safari/Edge/real phones, real
third-party workflow execution, domain/indexing and real-user testing
remain unverified. Noindex, checkout, domain and indexing stay held.
FlowCheck is a blueprint and setup product: it does not run, send or
host automations, and generated blueprints are structure-checked, not
hand-made and not runtime-tested.

## What was tested and counts

| Suite | Result |
| --- | --- |
| `production/tests/run.ts` | 74 PASS / 0 FAIL |
| `production/tests/qa-regression.ts` | 60 PASS / 0 FAIL |
| `production/tests/security-fc31-38.ts` | 46 PASS / 0 FAIL |
| `production/tests/deep-qa-dec24.ts` (new) | 44 PASS / 0 FAIL |
| `production/tests/quality-gate.ts` | PASS: 30,100 unique slugs/titles/metas/intros, 0 missing/dup/thin/broken-related/premium leaks; median words normal 522, premium 919, flagship 1,150 |
| TypeScript client + server | clean |
| Semantic sample | 25 normal + 25 premium deterministic stride, all 100 flagship structural checks, plus population-wide semantic assertions over all 30,000 generated blueprints |
| Fresh zip extraction | root production install/build and standalone install/build/start probed from the shipped zip (see packaging below) |
| Browser | Chromium desktop + 390px via artifact audit/probe only |

## Defects found and fixed in this pass

### Packaging / deployment (was launch-blocking)
- Fresh-zip production build failed: the shipped root manifest was the
  preview manifest with builder-machine `file:` dependencies and no
  `bun-plugin-tailwind`. The zip now ships
  `production/package.deploy.json` as root `package.json` (registry
  pinned), built by `scripts/package-zip.py`.
- Unversioned `/main.js` and `/main.css` were cached immutable for a
  year; now `max-age=0, must-revalidate`.
- Standalone static field limits aligned with production
  (useCase/pain/website).

### Generated workflow semantics (systematic, population-wide)
- 10,000 wait variants waited then logged with no follow-up despite
  "next-day follow-up" copy. They now send a real next-day follow-up
  (spreadsheet channel: next-day outcome review instead of a fake send).
- 2,400 manual-trigger customer-message blueprints had recipient
  placeholders but no recipient-fetch step. Fixed.
- 6,000 spreadsheet-channel blueprints logged twice. The sheet is now
  the single outcome log.
- "Only if needed" condition said "no reply yet" before the first
  message. Wording now checks not-already-handled / still needed /
  consent / opt-out.
- Premium approval paused every case while copy promised sensitive
  cases only. Premium now has a Sensitive case check: approval only on
  the sensitive path, rejected cases log, non-sensitive proceed.
- Premium agent draft was not the sent message. Channel steps now carry
  `messageSource`: send the agent/approved draft; fixed wording is
  fallback only.
- Titles rendered "Whatsapp"; now WhatsApp/Slack/Telegram.
- 18 flagship templates had only 2 steps and no outcome log; every
  flagship now ends with an outcome log, and manual customer-message
  flagships fetch recipients first.

### Search and Describe-to-Build relevance
- Library search was unranked index order ("dentist" first hit was a gym
  template). Search is now score-ranked; exact business/problem words
  beat synonym-only matches. Verified first hits: dentist → Dental
  Practice, plumbing quotes → Approval Chaser, clinic appointments →
  Clinic Appointment Confirmation, abandoned cart → Online Shop,
  invoices → Bookkeeping Firm.
- Describe: quote/estimate intent → approval chaser, appointment →
  confirmation, invoice/unpaid → invoice reminder; generic enquiries no
  longer match an arbitrary gym template; nonsense returns no match.

### Fix Tools / secret cleaner
- Missed shapes now removed: SendGrid, Shopify, npm, GitLab, Hugging
  Face, DigitalOcean-style tokens, credentials inside URLs,
  connection-string passwords, DSN/connection-string/database-url and
  auth/bearer/access-key fields.
- Private-key body embedded in a note survived; the full block is now
  removed.
- Adversarial input: 20,000-deep nesting produced ~1.2GB cleaned
  output. Depth/node/array/string caps now bound it (probe: ~3.9KB)
  with explicit truncation markers; findings capped at 100 + summary.

### Builder
- Branch routing misrouted condition→alert→send, log-before-condition
  (false path went backwards) and steps after a failure alert
  (unreachable). Inferred connections rewritten and regression-tested.
- Explicit template connections went stale after structural edits; they
  are now invalidated when the step sequence changes.
- No blueprint import UI existed. Advanced export panel now imports
  pasted JSON (2,000,000-char cap, plain errors, secret-shaped fields
  dropped, Undo restores the previous draft).
- Import/sanitize kept secret fields and malformed agent shapes that
  could crash rendering. Both are now dropped/repaired.
- Easy Mode "If no reply" nudge had no reply check; a condition step
  now gates it. Safety checklist counted approval after send as done;
  it is position-aware, and safe-default insertion adds approval before
  the first send.
- Validation accepted `Infinity` wait and `http://` URLs while copy
  demanded https. Both fixed, with caps on wait/loop sizes.
- Free Describe draft ignored industry/apps/output and could miss
  safety steps; invoice/quote intent now builds the right flow with
  approval, log and failure alert. Opening a template no longer
  destroys the autosaved draft without an Undo snapshot.

### Frontend honesty / UX
- Library defaulted free users to the locked Flagship tab; free now
  lands on Normal. "All (30,000)" relabelled "Generated (30,000)"
  because flagship is separate.
- Agency, annual billing, concierge and extra agents were presented as
  buyable; they are now labelled planned / not sold yet in app and SSR
  pricing. "Most popular" (no evidence) removed. Lifetime button shows
  $299 once founding places are gone; Pro→Lifetime upgrade warns to
  cancel the renewing Pro subscription to avoid double charging.
- "Quality Score" was an internal formula with a false bottom-decile
  claim; now "Internal structure score", described as an estimate.
- Demand-gap pack outlines were presented as unlockable with Pro; they
  are now labelled planned, not included, not counted in 30,100.
- Sample test marked steps passed without simulating anything and
  tracked activation on click; it is now a walk-through checklist and
  activation is tracked only on explicit user confirmation.
- Saved-workflow Remove only removed local rows (server rows
  reappeared); removal now hides server rows too, and "Continue setup"
  is honestly "Open builder" until saved drafts load into the builder.
- Owner CSV export was open to spreadsheet formula injection; cells
  starting `= + - @` tab/CR are now neutralised.
- Malformed localStorage activation/saved data is validated/coerced.

### Backend / security / payments (mock logic only; checkout still disabled)
- Founding numbers could repeat after a reservation release. Migration
  `0004_deep_qa_dec24.sql` adds monotonic `next_number` plus a unique
  waitlist-email index (dedupe existing rows before applying).
- Password-reset links used the request origin (host poisoning) and
  tokens were consumed non-atomically. Reset now requires canonical
  `SITE_URL`, links use only that origin, token claim is one atomic
  UPDATE, and reset use is rate-limited.
- Login leaked account existence by timing and raced the fail counter;
  unknown users now verify against a dummy hash and the counter/lock
  update is atomic. Signup race returns a neutral message, not 500.
  Email length capped at 254. Logout clear-cookie carries Secure.
- Reused pending checkout order could be failed (and its founding
  reservation released) by a failed re-start while the earlier checkout
  URL was still payable. It is no longer failed.
- Paddle transaction ID could be stored as a subscription ID. Fixed.
- Webhooks for unknown accounts/plans were marked processed, so a
  legitimate retry was ignored as duplicate. They are now unclaimed
  and answered 503 for provider retry.
- Search/Describe/Fix Tools had no dispatch rate limits; added
  per-connection limits. Founding stats silently truncated at 500
  rows; true totals are now queried and truncation is flagged. Saved
  workflows capped at 100 per user; report/request submissions
  validated.
- `/health/ready` could pass with the founding counter row missing and
  did not touch several tables; it now checks them.

### SEO
- Shell meta said `noindex, follow` while the header said
  `noindex, nofollow` with indexing held; now consistent, and
  out-of-batch pages under live indexing are `noindex, follow`.
- JSON-LD could break out of its script tag; `<` is escaped.
- Support email is validated before rendering as a mailto link.
- Pricing schema omitted the $299 lifetime offer; added.
- Sitemap "pages" listed `/login` while robots disallows it; removed.
- Privacy copy now covers saved workflows, metric events, IP
  rate-limit records, Fix Tools server processing and localStorage.

## Remaining severity register (not fixed; do not launch on these)

High
- Combinatorial generated blueprints can still be semantically weak for
  some business/problem/channel combinations. Structural validity is
  not usefulness; a human setup test with unfamiliar users is still
  required (FC-39).
- No account deletion/export/change-password/change-email/session
  management UI; privacy copy routes these to support, and the support
  mailbox is not live.
- Saved-workflow progress is not meaningfully updated and saved items
  do not load into the builder; server delete is hide-only.

Medium
- Easy wizard toggles/channel switch/approval-off can lose custom copy;
  typing edits have no undo snapshot.
- Agent choice can be switched unlimited times while extra agents are
  positioned as a paid add-on (not implemented).
- Modal/sheet focus trap absent; agent hash remains after Escape;
  unknown-route and getHome error states are weak; workflow-page links
  may not resolve inside the preview shell.
- Auth status falls back to "available" on DB failure; sessions have
  no cap/cleanup; no email verification.
- Expired founding order paid late: discount/number policy unresolved.
  Creem/Polar period-end on cancel, grant/revoke races and second
  paid-order interactions need sandbox proof.
- Standalone migration errors are swallowed statement-by-statement;
  action lookup can resolve prototype properties; DB SQL splitting and
  placeholder conversion are fragile for exotic SQL.
- CSP still allows `script-src 'unsafe-inline'` in production.
- SEO pages are heavily templated; unique metadata does not prove
  useful content. Premium teaser depth, ranked-pages cold performance,
  empty sitemap chunks, OG/Twitter/favicon and failure-mode coverage
  remain open. Start indexing at 300 pages only after domain approval
  and measure before expanding.
- Internal structure score remains an estimate; sample test remains a
  checklist, not an execution simulation; demand-gap pack is outlines.

Low
- Search prefix "app" returns 0 ("appoint" works). Gym trial no-show
  Describe may return trial reminder. Cost/outcome estimator inputs
  not fully clamped. Founding form has no explicit consent checkbox.

## BLOCKED — not tested, no fake pass

- Firefox, Safari, Edge and real phones: no such browser/device was
  available in this environment. Chromium desktop + 390px only.
- Live or sandbox payment provider journey (success/fail/refund/
  cancel with a real provider account).
- Real email sending, password recovery delivery and support mailbox.
- Real third-party workflow execution with customer accounts
  (WhatsApp/email/calendar/spreadsheet). Blueprints were checked
  structurally and semantically on paper only.
- Domain, hosting deployment, indexing and Search Console.
- Real-user testing (10 unfamiliar users) and manual semantic
  usefulness beyond the sampled/structural checks above.

## Launch gates, in order

1. Private deployment preview with real database; verify routes,
   headers, health and backups there.
2. Payment provider sandbox: success, failure, duplicate webhook,
   refund, cancel, lifetime, founding race, late-payment policy.
3. Email provider + support mailbox; test reset end to end.
4. Firefox/Safari/Edge + real Android/iPhone journeys.
5. 10 real users: describe, build, export, set up one workflow each
   without help; record where they get stuck.
6. Only then: domain, checkout on, indexing batch 300, measure, expand.
