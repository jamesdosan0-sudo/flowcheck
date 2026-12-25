# FlowCheck v0.6.1 deep-QA fixes (shipped as v0.6.2)

Verdict carried forward: **do not launch, do not turn checkout on.**
This pass fixes the code findings only. Checkout and indexing stay
off; external blockers are unchanged and listed at the end.

## Fixed

1. **Payment verification.** Paddle `transaction.completed` must
   carry the order's price id, subtotal total and currency before
   anything is marked paid; Creem/Polar must carry the plan's
   product id, amount and currency. Buyer-controlled
   custom_data/metadata alone grants nothing; a mismatch leaves the
   order pending for the genuine payment and alerts support.
2. **Refunds.** Paddle `adjustment.updated` approved refunds are
   handled; a refund ledger sums approved refunds per transaction
   (pending/rejected change nothing, redelivery counts once,
   partials keep access, full sum revokes the matching
   subscription only). Creem/Polar refunds use the same ledger and
   look the order up by transaction/subscription when metadata is
   absent.
3. **Polar Standard Webhooks.** `webhook-id.timestamp.body`,
   `v1,<base64>` HMAC, both `whsec_` key formats (base64-decoded
   and legacy UTF-8), 5-minute timestamp tolerance, `webhook-id`
   header as the dedupe event id.
4. **Creem docs payloads.** Nested customer/subscription/product/
   order ids and period end are saved; `subscription.paid` renews;
   cancel keeps access until the paid period end.
5. **Separate subscriptions.** Migration 0009 adds a record per
   provider subscription. Cancel/refund/past-due act only on the
   matching id; an old Pro cancelled after upgrading to Agency or
   Lifetime no longer touches the new plan, and account deletion
   cancels every renewing subscription (blocking deletion if any
   cancellation cannot be confirmed).
6. **Real-run data.** Run now opens a form for the fields the flow
   needs (derived from its placeholders) plus CSV upload/paste with
   validation and preview. The server refuses a real run with
   missing fields before approval, naming them. Approval still
   gates every customer send.
7. **Triggers.** Schedule triggers (time, days, timezone, static
   data) fire from the cron worker with atomic claiming;
   inbound webhook triggers (`/hooks/<token>`, one-time secret
   stored hashed, Idempotency-Key required, tenant resolved
   server-side) start runs through the same approval/limit path.
   Flows without a saved trigger are labelled manual-run only.
8. **Calendar flagship templates.** Calendar steps compile to a
   calendar connector (mock in sample tests; Google Calendar
   events API when connected live, refusing plainly when not).
   All 100 flagship templates compile for My Flows.
9. **Sample data.** `SAMPLE_EVENT` includes time, date,
   appointment/due fields, service, location, business, order and
   link fields, so sample tests never block on `{{time}}`.
10. **Signup enumeration.** Signup creates no session for new,
    existing or reserved emails (identical body and dummy cookie);
    the emailed verification link works signed out, then the user
    logs in. `/api/auth/me` reveals nothing.
11. **Cron.** Shipped `vercel.json` cron is daily (Hobby-safe).
    Per-minute needs Vercel Pro (`* * * * *`) or an external
    scheduler calling `/api/cron/worker` with `CRON_SECRET`;
    `FC_CRON_MODE=pro` records that choice (see production README).
12. **Small items.** Library search for "app" returns
    appointment/approval/WhatsApp results; unknown addresses get a
    custom 404 with navigation (catch-all rewrite); SEO batch
    default is 100 once indexing is switched on, with scaled
    thin-content warning copy; `ENGINE_VERSION`, package and
    compose versions synced at 0.6.2 and the full test chain runs
    end to end including `qa-v061-fixes.ts` last.

## Evidence

`production/tests/qa-v061-fixes.ts`: 71 checks, written failing
first, dummy secrets and fake fetch only. Full chain, typecheck,
production build, standalone build and fresh-zip smoke results are
recorded in the delivery report for this build.

## External blockers (unchanged)

Domain/DNS/TLS; Paddle verification, tax, bank, domain approval,
default payment link, webhook and API key; live email provider;
OAuth apps and real Gmail/Sheets/Calendar/WhatsApp/Slack/Telegram
accounts; real Gemini key; production database and deploy; Docker
live run; Firefox/Safari/Edge, real phones and real users; real
payment, email and messaging tests. Nothing here was tested
against a real provider account.
