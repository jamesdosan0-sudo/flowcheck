# FlowCheck flop-fix plan

> **Monetization pivot (25 Dec 2026, owner decision):** FlowCheck is
> free for everyone, no login, no subscription, no checkout.
> Revenue is clearly labelled advertising (AdSense slots ready,
> placeholders until the owner connects a real domain and publisher/
> slot IDs; `/ads.txt` generated only from a real ID, 404 until then;
> ad cookies only after consent; no ads in the builder). Any older
> pricing/checkout/founding instructions below are superseded and
> legacy payment settings cannot re-enable checkout. Indexing stays
> off with the batch guard. Report: `docs/free-ads-dec25.md`.


Status: built into product, standalone and Vercel package. Deployment-ready,
noindex everywhere, no deploy, no domain, no payment, no indexing and no
spend until Abdul Wali Qureshi says so. Own-only: no third-party platform name, no
creator credit, no fake users, reviews, results, sales or counters.

## Why it could flop, and the built fix

1. **No proven buyer.** Founding-intent form now captures email, use case,
   industry, current tool pain, willingness to pay and preferred plan.
   Stored in the database with honeypot, per-email and global rate limits,
   dedupe-by-email updates, owner-only count/breakdown/CSV export. No
   public counter. Honest copy: checkout is not live, intent is not a sale.
2. **Live running untested (updated 25 Dec 2026; originally "does not run workflows" before the runner existed).** The own runner/engine code is built and local/mock tested; live running with real accounts is not tested yet. Honest-promise copy on home, pricing, agents and server-rendered pages says exactly that: builds and mock-tests today, live sending only after real accounts are connected, a sample test passes and the owner switches a flow on. Not a hosted AI receptionist. What FlowCheck does /
   does not do section. First-success checklist, sample-data test mode on
   flagship cards and in the builder, setup progress, first-test
   confirmation, stuck help to Fix Tools, error decoder and help center.
3. **Generated library may feel low value.** Demo journey with no staged
   customers, flagship depth, quality gate and word targets kept, monthly
   flagship drop structure, saved workflows with progress.
4. **SEO may not index.** All 30,100 pages kept, fast batches
   0/300/1,000/3,000/10,000/all kept, new help/status/demo pages noindex by
   default, premium payloads stay server-side teasers.
5. **Keyword mismatch.** Outcome and agent pages say setup blueprint and
   what the user must connect (channels, numbers, calendar, facts sheet).
6. **Payment approval risk.** Provider order unchanged (Paddle, Creem,
   Polar), own-software positioning, legal/pricing/refund/cancel pages,
   checkout disabled until approved. Extra-agent and done-for-you upsell
   structure present with no live checkout and no invented add-on price.
7. **Free alternatives.** Included agent, Fix Tools, Setup Assistant,
   sample-data test, success checks and monthly drops are the paid wedge.
8. **Churn.** Monthly flagship drops (lead follow-up, no-show, money chase,
   then demand-gap packs from founding use cases), day 2/7/30 agent success
   checks, saved workflows, prepared email sequences disabled until an
   email provider is connected and EMAIL_SEQUENCES_ENABLED=1.
9. **Support burden.** Help center for top errors, support ticket form with
   categories, status/known-limits page, canned answers below.
10. **Trust.** Transparent pricing, lifetime scope, refund/cancel, security
    and privacy, own-original statement, support response expectation
    (2 business days once the mailbox is live), no fake testimonials.

## Analytics and kill gates

Event schema (`server/src/flopFix.ts`): visitor_view, describe_submitted,
library_search, workflow_saved, builder_exported, activation_checklist_step,
activation_test_passed, activation_confirmed, founding_intent_submitted,
paid_intent_strong, pricing_view, support_ticket_submitted, help_view,
checkout_started, paid_converted, refund_requested, churn_cancelled.
Props are short labels only; never message content, emails or credentials.

Definitions: visitor = unique anonymous ids with visitor_view; free user =
searched, described or exported; activation = activation_confirmed after a
passed sample test; paid intent = founding intent, strong = yes at $15 or
$150; free-to-paid = paid_converted / free users; refund rate and churn
from payment webhooks over the paid base.

| Gate | Measure | Pivot if missed |
|---|---|---|
| 5 prepayers in 14 days | Strong founding intent plus outreach replies agreeing to pay at launch (labelled intent, not sales) | Fix offer/wedge: narrower vertical, done-for-you setup, easier first workflow, before domain/payment spend |
| First 300 batch at least 80% indexed | Search Console indexed/submitted with impressions after a fair crawl window | Stop scaling batches; fix quality, internal links, hub depth; do not open 1,000 |
| Free-to-paid at least 1% by month 6 | paid_converted / free users | Under 1% and under 250 paid: pivot pricing/wedge, test annual and bundles |
| Activation at least 25% to passed test | activation_test_passed / saved or exported within 7 days | Simplify first workflow, more sample data, stuck prompts, done-for-you option |
| Refunds at most 10%, churn at most 8%/month | Refund/cancel webhooks over paid base | Pause promotion, interview refunders, fix setup failures first |

Owner reads gates from the owner-only founding/metrics panel on Pricing
(preview owner, or OWNER_EMAIL in standalone/Vercel) plus Search Console
and payment webhooks after launch.

## Canned support answers (runbook)

- **Setup stuck:** "Pick one workflow for one job. Approve facts and
  wording, run the sample-data test, connect accounts, confirm consent and
  templates, activate small. Tell me the exact step and error and I will
  point at the field."
- **Error message:** "Paste the exact error into the free decoder in Fix
  Tools. 401 reconnect, 403 permissions, 404 wrong ID, 429 slow down,
  5xx retry later. Never send passwords or API keys."
- **WhatsApp template:** "Outside the 24-hour window only approved
  templates may start a chat. Dedicated business number, international
  format, test on your own number first."
- **Billing/refund:** "Pro renews monthly until cancelled, access to the
  end of the paid month. Full refund within 14 days of a charge. Checkout
  is not live yet, so nothing has been charged."
- **Hosted receptionist?** "No. FlowCheck is the setup blueprint and agent
  template; you connect your channels and numbers. We do not host calls,
  chats or workflows."
- **Agent said something wrong:** "It only quotes your facts sheet. Add
  the missing answer there and keep sensitive cases with a human."

## Remaining manual validation (Abdul Wali Qureshi / launch)

1. Real outreach for the 5-prepayer / 14-day gate; record replies honestly.
2. Domain, payment provider approval, support mailbox, email provider.
3. Apply ALL ELEVEN production migrations 0001-0011 in exact order on the external database (never stop at 0009; 0010 = account self-service, 0011 = any-LLM keys/settings/log).
4. Index batch 100-300 only after domain + indexing approval; check the 80% coverage gate in Search Console, then set SEO_INDEX_GROWTH_ACK=coverage-checked before any batch above 300 (enforced in code).
5. Runtime-test flagship workflows with real accounts; verify Firefox,
   Safari and Edge; collect first real testimonials only from real users.

## 10/10 must-haves built (research 2026-12-23)

Positioning: safest/fastest way to get a checked automation/agent blueprint
running in your own account, setup, test data, cost estimate, security scan
and repair included. Not a 30,100-templates headline.

Built: truth layer above the fold; visible Quality Score per workflow with
breakdown (structure, error handling, guardrails, docs, test pack);
Setup Assistant go-live gate and sample test packs; compatibility/cost
estimator with assumptions; free in-browser secret scanner (nothing stored);
12-agent eval/guardrail packs (normal/edge/hostile, never-do, approval
gates, caps); outcome calculator with user inputs; 11 demand-gap flagships
in research order (vendor bank-change, accounts payable, mortgage doc
chase, real-estate contract-to-close, tax organizer, COI triage, accounting
PBC, construction change order, fleet DQ, DSAR, immigration RFE) each with
own agent blueprint summary, test pack and regulated disclaimers, joining
library counts/index batches only after quality-gate merge; repair
playbooks; trust/SLA/refund pages; analytics with activation =
activation_test_passed within 7 days; merchant-of-record checkout prepared
and disabled, webhook idempotency tested.

Packaging prepared, checkout disabled: Pro $15/month or $120/year, extra
agent +$7/month, Agency $49/month or $390/year (5 seats, 12 agents, client
licence: deploy for clients, never resell), setup concierge $149/$299/$499,
Lifetime Founding $150 first 500 then $299 with exclusions (Agency seats,
setup, AI/runner costs) and fair-use caps.

Honest score: research provisional today 5.2/10; after these must-haves
about 8.9/10 as a pre-launch product. True 10/10 only after real proof:
prepayers, runtime-tested flagships, indexed batch, measured activation,
real testimonials and a moat (benchmarks, import helper, implementers).
10/10 is not claimed as achieved.

Performance/accessibility budgets: LCP at most 2.5s, INP at most 200ms,
CLS at most 0.1 at p75 on the deployed site; WCAG 2.2 AA basics in product
(focus visible, labelled controls, tap targets, contrast tokens, keyboard
paths). Verify on the real domain with real devices before claiming either.

## Beat-the-incumbent roadmap (internal strategy only)

Goal: beat the incumbent automation platform for beginner business owners
and agencies. No competitor name appears on the website, in the product or
in the zip, ever. Do not try to out-engine the incumbent first: no runner,
no integration-count race, no template-count headline.

Win on: outcome positioning, checked quality (visible Quality Score),
setup success (go-live gate, sample test packs), agent guardrails and eval
packs, cost and security transparency (estimator, secret scanner), repair
playbooks, demand-gap flagships, SEO library flywheel in quality batches,
YouTube demos per flagship (problem, sample test, setup, failure fix, cost
math), and affiliates after activation works (commission after the refund
window, self-referral blocked).

- **Phase 1, blueprint plus setup success (now):** truth layer, quality
  score, test packs, cost/security transparency, demand-gap flagships,
  founding validation, batch indexing, demo videos, affiliate structure
  prepared but launched only after activation is measured.
- **Phase 2, import and proof:** one-click import helper using only the
  user's own credentials entered by the user and never stored; opt-in
  anonymized benchmark data (setup time, test pass rate, failure modes);
  certified implementer directory; agency handover packs; version-update
  diffs for blueprints in use.
- **Phase 3, hosted only if earned:** hosted runner or hosted agent only
  with legal and license review, real demand proof, unit economics that
  survive support and abuse costs, and Abdul Wali Qureshi approval. Until then the
  honest promise stays: runs in your own account.

Acceptance metrics, in order: time to first successful test, activation
rate (test passed within 7 days), refund rate, churn, paid conversion.
Template count is not an acceptance metric.
