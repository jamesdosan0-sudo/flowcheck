# FlowCheck staging runbook (items 6-14: external, cannot be faked)

> **Monetization pivot (25 Dec 2026, owner decision):** FlowCheck is
> free for everyone, no login, no subscription, no checkout.
> Revenue is clearly labelled advertising (AdSense slots ready,
> placeholders until the owner connects a real domain and publisher/
> slot IDs; `/ads.txt` generated only from a real ID, 404 until then;
> ad cookies only after consent; no ads in the builder). Any older
> pricing/checkout/founding instructions below are superseded and
> legacy payment settings cannot re-enable checkout. Indexing stays
> off with the batch guard. Report: `docs/free-ads-dec25.md`.


Status today: **no domain, no live hosting, no live database, no email
provider, no real connector account, no real Gemini key, no real-phone
or Safari test, Docker not run, no real users.** This runbook prepares
each step so the owner (Abdul Wali Qureshi) can execute it with real
accounts. Nothing here claims any step is done. Payments are
deliberately left for later by owner decision: keep
`PAYMENTS_ENABLED=0` and `PADDLE_CHECKOUT_READY=0` throughout staging.

Rules for every step: staging first, checkout off, indexing off
(`SEO_INDEXING=off`), record evidence (date, URL, screenshot/log line,
pass/fail) in a copy of the checklist at the end, and never paste
passwords, API keys or tokens into chat, docs or the repo.

Helper script (read-only, prints names/status only, never secret
values):

```sh
bun production/scripts/staging-check.ts
STAGING_URL=https://<staging-host> bun production/scripts/staging-check.ts
```

## 6. Domain and hosting

1. Buy/connect the domain in the owner's registrar account (owner
   action; the code cannot buy it). Point DNS at the host.
2. Deploy this package to a **staging** project first (Vercel steps in
   `production/README.md`): root directory = package root, framework
   Other, build `bun production/build.mjs`, output `public`.
3. Set env from `.env.example`: `SEO_INDEXING=off`,
   `PAYMENTS_ENABLED=0`, `SITE_URL` empty until the domain serves
   HTTPS, `SESSION_SECRET` 32+ random chars, `CRON_SECRET` set.
4. Pass evidence: staging URL loads over HTTPS; `/health/live` OK;
   `/health/ready` OK only after the database (step 11) is migrated;
   response header `x-robots-tag: noindex`; `/robots.txt` disallows
   all; `/sitemap.xml` empty.

## 7. Payments — left for now (owner decision)

Do not enable checkout in staging. Keep both payment switches at 0.
When the owner later approves: finish provider verification/tax,
domain approval, default payment link and webhook, then test buy,
renew, failed payment, cancel, refund and dispute in sandbox before
any live charge. Until then founding intent is stored, never a sale.

## 8. Email (verification and password reset)

1. Create the provider account (Resend/Postmark/webhook) and a real
   monitored support mailbox.
2. Add SPF, DKIM and DMARC DNS records for the sending domain; wait
   for provider verification.
3. Set `EMAIL_PROVIDER`, `EMAIL_API_KEY`, `EMAIL_FROM`,
   `SUPPORT_EMAIL` in staging env only.
4. Test with the owner's own inboxes: signup verification, password
   reset, email change (both inboxes), invite. Record delivery time
   and spam-folder result for each.
5. Pass evidence: all four messages arrive, links work once and
   expire, and the support address shown on the site is the real
   mailbox.

## 9. Connectors (Gmail, Sheets, Calendar, WhatsApp, Slack, Telegram)

One real account at a time, owner's test accounts first, never a
customer's:

1. Set a valid `FC_ENCRYPTION_KEY` (32-byte base64/hex per
   `server/src/vault.ts`) before saving any credential; keep
   `FC_CONNECTOR_MODE=mock` until the first test is ready.
2. Connect one account, run the sample-data test, approve, then send
   exactly one test message to the owner's own address/number/channel.
3. Check: correct recipient, correct wording, outcome log entry,
   duplicate retry does not double-send, expired/revoked credential
   fails plainly and alerts.
4. Repeat per connector. WhatsApp additionally needs an approved
   template outside the 24-hour window and a dedicated business
   number.
5. Pass evidence per connector: date, account label (not the secret),
   message received screenshot, run-history entry.

## 10. Gemini AI with a real key

1. Create the key in the owner's Google account; note whether it is
   free tier or paid (the privacy copy shown to users must match).
2. Set `GEMINI_API_KEY` in staging env (server-side only; never in
   the browser or a workflow file).
3. Run Describe-to-Build and the AI helper tasks with the owner's
   test wording; confirm opt-in and free-tier acknowledgement gates,
   quota behaviour, and rules fallback when the key is removed.
4. Pass evidence: one real AI-built draft checked step by step, one
   forced-failure fallback, usage counts recorded.

## 11. Production database

1. Create Neon/Postgres (primary) or Turso (option) in the owner's
   account.
2. Apply **all eleven** migrations in exact order, 0001 to 0011
   (commands in `production/README.md`). Never stop at 0009: 0010 is
   account self-service, 0011 is any-LLM keys/settings/log.
3. Set `DATABASE_PROVIDER` + connection env in staging; confirm
   `/health/ready` returns OK (it probes migrated columns).
4. Backup/restore drill on staging: take a backup, restore into a
   scratch database, point a throwaway deploy at it, record measured
   restore time. Only then trust backups.
5. Pass evidence: migration list applied with timestamps, health
   ready, restore drill result.

## 12. Real phones and Safari

Test on at least one real iPhone (Safari) and one real Android phone
(Chrome), staging URL, checkout/indexing still off:

- Home, Describe-to-Build, Easy and Advanced builder one-handed,
  library search, pricing, login, My Flows, account settings.
- No horizontal scroll, tap targets reachable, bottom nav clear of
  the phone's own bars, forms do not zoom-jump, offline banner works
  in airplane mode, draft survives reload.
- Record device model, OS, browser version, date, and every defect.

## 13. Docker

On a machine with Docker (owner or staging server):

```sh
cd engine
cp .env.example .env   # set FC_ENGINE_TOKEN to a long random value
docker compose up -d --build
curl -fsS http://127.0.0.1:8080/health/live
docker compose logs --tail=50
docker compose down
```

Pass evidence: image builds from the pinned base, health OK, one
mock-connector test run completes, restart keeps state. Live mode
stays refused until connectors are proven in step 9.

## 14. Real users

1. Invite 3-5 real small-business users to staging (or a private
   preview) with checkout off. Give each one real job to automate.
2. Watch (with permission) where they hesitate: describe wording,
   builder steps, sample test, approval.
3. Record: task, completed or stuck where, time taken, exact words
   they used, would they pay $15/month or $150 lifetime, why/why not.
4. Fix the top blockers, retest with the same users. No testimonial
   is quoted without the user's written permission, and founding
   intent is never reported as revenue.

## Indexing (after 6, 11, 12, 14 pass)

Start at `SEO_INDEX_BATCH=100` (flagship only) or 300 maximum. Check
Search Console coverage and impressions; grow only when roughly 80%
of the batch is indexed and impressions are healthy. Batches above
300 refuse to start unless `SEO_INDEX_GROWTH_ACK=coverage-checked`
is set after that check (thin-content guard in code).

## Evidence checklist (copy per staging run)

| # | Item | Date | Evidence (URL/screenshot/log) | Pass/Fail |
|---|------|------|-------------------------------|-----------|
| 6 | Domain + staging hosting, noindex verified | | | |
| 7 | Payments left off (both switches 0) | | | |
| 8 | Email: verify/reset/change/invite delivered | | | |
| 9 | Connectors: one real test send each | | | |
| 10 | Gemini real key + fallback | | | |
| 11 | DB migrations 0001-0011 + restore drill | | | |
| 12 | Real iPhone Safari + Android Chrome | | | |
| 13 | Docker build + health + mock run | | | |
| 14 | 3-5 real users, tasks recorded | | | |
