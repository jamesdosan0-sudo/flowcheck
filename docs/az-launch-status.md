# FlowCheck v0.6.0 — Both + Gemini + A–Z launch-fix status

Date: 2026-12-24. Verdict: **code-complete for the code-fixable
A–Z items, NOT launch-ready.** Checkout and indexing stay off.
Nothing here is a live claim: no domain, payment, email, OAuth,
Gemini key, production database or public deployment was connected
or tested live in this build.

## Both, integrated

One account, one workspace, one My Flows: browse the own blueprint
library (20,000 normal + 10,000 premium generated + 100 flagship =
30,100, each with its own agent blueprint), Add to My Flows, then
the hosted engine tests/runs that same blueprint in that workspace
with approval gates, durable dispatch, run history and plan limits.
Generated workflows are structure-checked, not hand-made and not
runtime-tested with real accounts. Agent blueprints are setup
templates, not separately hosted running agents.

## Optional Gemini AI helper

Server-side only: `GEMINI_API_KEY` env or a workspace BYOK key in
the encrypted vault. Never a browser key, never in localStorage,
workflow definitions, logs, usage rows, API responses or zips.
Off by default; a workspace owner must opt in and accept the
free-tier privacy note (Google may use free-tier content to
improve its products and human reviewers may read it; do not send
sensitive customer information). Secrets are always redacted,
personal details redacted by default, credentials never sent.

Uses: plain words → structured flow JSON (schema-validated, one
repair retry), logic/condition/branch/loop suggestions, explain
flow, fix errors in plain English, classify/draft/reply (always
human approval before sending), setup questions. The deterministic
validator/safety rules are the source of truth: AI cannot propose
code or arbitrary API steps, cannot remove approval/log/failure
alert steps, and cannot bypass consent, opt-out, quiet hours,
tenant isolation or plan limits.

Controls: free Flash/Flash-Lite/Gemma models only
(`GEMINI_MODEL`, default `gemini-flash-lite-latest`), per-plan
quotas (Free 20/day, Pro/Lifetime 200/day, Agency 1,000/day),
per-tenant cache, timeout, HTTP 429/timeout/invalid-output fallback
to built-in rules, usage metering (labels/tokens only). Tests use
fake fetch only; no real key and no live Gemini call was tested.

## A–Z status table

Status key: **Done (code+tests)** = implemented and covered by the
suites below. **External blocker** = cannot be done or faked in
code; needs Abdul Wali Qureshi/provider action.

| # | Area | Status | Implementation | Evidence |
|---|---|---|---|---|
| A | Durable dispatch/outbox | Done (code+tests) | `dispatch_jobs` queue, lease claim (specific-job + global), heartbeat, stale-lease reclaim, bounded retries/backoff, dead-letter + alert, cancel, queued never reported success, `production/scripts/worker.ts` | az-launch A checks; engine outbox suites |
| B | Billing lifecycle | Done (code+tests); live provider external | Durable webhook states, idempotency, out-of-order guard, unknown account/plan/order retryable (never deleted/applied), renewal/past-due/cancel/refund/dispute, lifetime protection | saas-audit, az-launch B/W; checkout held |
| C | Account lifecycle | Done (code+tests); live email external | Solid Account settings UI (mobile): profile/display name, plan/billing + honest disabled portal, change password (revokes other sessions + reset tokens), change email verifying BOTH inboxes, email verify, sessions device/IP/time revoke one/others/all, password-reauth JSON export (no secrets), support ticket, delete (typed confirm, subscriptions canceled first, credentials/sessions revoked, retention stated), shared-owner delete blocked; production + standalone parity | account-self-service 37 checks; az-launch C; docs/account-self-service.md |
| D | Domain/DNS/TLS | External blocker | No domain connected; `SITE_URL` empty, noindex | — |
| E | Email delivery | Code done; live provider external | Provider layer + retry, suppression check, bounce/complaint webhook (`FC_EMAIL_WEBHOOK_SECRET`), honest not-configured states | az-launch email webhook; SPF/DKIM/DMARC/mailbox not set up |
| F | Canonical compiler | Done (code+tests) | `compileBlueprint` versioned (blueprint schema v2, engine protocol v1), deterministic graph, unsupported code/calendar/unknown steps fail plainly, newer schema refused | az-launch F |
| G | Gemini AI | Done (code+tests, fake fetch) | See above | gemini-ai 41 checks |
| H | Approvals/messaging safety | Done (code+tests) | Approval before customer send, reject/expire (72h) sends nothing, reassign approval, consent/opt-out/suppression blocks, quiet hours 21:00–08:00 queued, duplicate idempotency | az-launch H |
| I | Integrations/OAuth | Code done; live apps external | Mock default + labelled, live only with vault credential, Google refresh, Google/Slack revoke, connector health diagnostics | az-launch I; engine-saas fake-fetch |
| J | Queue/scheduling | Done (code+tests) | Durable queue, DST-safe daily/quiet-hours scheduling, restart via lease reclaim, backpressure | az-launch J |
| K | Credential vault | Done (code+tests) | AES-256-GCM, tenant/provider AAD, rotation with previous key, redaction, revoke attempt on delete, BYOK Gemini ciphertext only | engine-saas vault checks; az-launch K |
| L | Logs/audit/alerts | Done (code+tests) | Structured JSON logs with redaction, tenant audit events, alert webhook hook (`FC_ALERT_WEBHOOK_URL`) | az-launch L |
| M | Tenancy/invites/roles | Done (code+tests) | Owner/admin/member/viewer, invites (7-day, hashed, one-time, invited-email only), last-owner protection, cross-tenant 404 adversarial checks | saas-audit; az-launch M |
| N | SSRF/egress | Done (code+tests) | IPv4/IPv6 private/reserved/metadata blocked, alternate encodings, URL credentials/non-443/local hosts, DNS rebinding revalidation per redirect, key stripped on host change, response caps, optional allowlist | az-launch N |
| O | Staging/prod config | Code+docs done; environments external | Strict env validation, invalid kill-switch fails plainly, health live vs ready, rollback = redeploy previous build + forward-fix migrations (never edit applied migration) | az-launch O; production README |
| P | Plan limits/downgrade | Done (code+tests) | Workflows/runs/credentials/members/active schedules/concurrent runs/AI quotas/retention per plan; downgrade keeps data, pauses adding | az-launch P |
| Q | E2E/concurrency/crash/fuzz | Done (code+tests) | Malformed import fuzz, concurrent claim/webhook/token paths, crash = stale lease/webhook reclaim | az-launch Q/A; deep-qa |
| R | Backup/restore | Code+tests done; prod drill external | Engine store backup/restore with SHA-256 manifest, tamper refusal; SaaS DB via provider PITR/pg_dump. RPO: last backup/PITR point (target ≤24h until PITR verified). RTO: restore + redeploy (target ≤4h, unverified in production) | engine-saas backup checks |
| S | Security headers/CSRF/MFA | Done (code+tests) | CSRF Origin/Sec-Fetch-Site guard, body limits, rate limits, secret/banned-name scan (`scripts/scan-secrets.py`), owner TOTP MFA hook (`FC_ADMIN_MFA_SECRET`) | az-launch S; scan clean |
| T | Saved-flow lifecycle | Done (code+tests) | Reopen/export/import/duplicate/archive/restore/delete/pause/enable, definition stored with flow | saas-audit; az-launch T |
| U | Accessibility/mobile | Code done; real devices external | Easy Mode default, 48px targets, 16px form text, offline banner, aria labels/live status, bottom sheets; Automated browser QA journeys pass in Chromium/Firefox/WebKit/real Edge (desktop, 360/390/430, iPhone/Android profiles; console/overflow/tap targets checked); real Safari/phones untested | qa-regression; browser QA suite (test-only, not shipped) |
| V | Migrations/versioning | Done (code+tests) | Migrations 0001–0011 (Postgres + SQLite; 0008 BIGINT epoch-ms fix, 0009 subscriptions/refund/triggers, 0010 account self-service, 0011 any-LLM keys/settings/log), migration ledger with checksum guard, blueprint/engine/API version constants | az-launch V |
| W | Webhook integrity | Done (code+tests) | Raw-body signature, stale replay rejected, reconciliation report (`reconcileBilling`, worker hourly) | az-launch W |
| X | Analytics/support | Done (code+tests) | Server-confirmed milestones (unique per user), tenant support diagnostics (secret-free), audit view | az-launch X |
| Y | Load/backpressure/quotas | Code+tests done; load test external | Queue capacity + concurrent-run limits, indexes on claim/tenant/webhook paths, AI/run quotas | az-launch Y/J/P |
| Z | Kill switches/release | Done (code+tests) | `FC_KILL_CHECKOUT/CONNECTORS/DISPATCH/INDEXING/AI/SIGNUPS`, staged checklist below | az-launch Z |

## Test evidence (2026-12-24, local, dummy secrets, fake fetch)

- production run 74, qa-regression 60, security-fc31-38 46,
  deep-qa 44, deploy-qa 30, runner-mvp 48, engine-adapter 38,
  engine-bugs 152, quality-gate PASS, saas-audit 61,
  engine-saas 55, gemini-ai 41, az-launch 108.
  Total: 757 checks + quality gate, 0 failures.
- Typechecks: client, server, production, standalone.
- Secret/banned-name scan: clean.
- Docker image is defined and pinned (`oven/bun:1.3.10`) but was
  not run live.

## Packages

Fresh zips are built by `scripts/package-zip.py` (full product)
and `scripts/package-engine.py` (engine only), scanned for banned
names/credits, and fresh-extract verified (Gemini + A-Z suites and
secret scan pass from the extracted full product; Gemini + runner
suites pass from the extracted engine). Sizes/SHA-256 are reported
with the delivery message for the exact build, since embedding a
zip's own hash inside itself would change the hash.

## External blockers (exact)

1. Domain/DNS/TLS: not connected or verified.
2. Paddle: products/prices exist inside Paddle only; verification,
   tax/bank, domain approval, default payment link, webhook and
   API key incomplete. Checkout hard-disabled; no live/sandbox
   payment lifecycle tested with the real provider.
3. Email: no live provider/domain/SPF/DKIM/DMARC/support mailbox.
4. OAuth/integrations: no real provider apps or customer accounts
   (Gmail/Sheets/WhatsApp/Slack/Telegram/API) tested live.
5. Gemini: no real key, no live call tested.
6. Production DB/deploy/staging: not provisioned or tested.
7. Browsers/phones/users: automated Chromium/Firefox/WebKit/Edge
   journeys pass locally; real Safari, real iOS/Android
   phones, and real-user/prepayer acceptance untested.
8. Generated library usefulness is not human/user validated.

## Staged release checklist (when Abdul Wali Qureshi says go)

1. Staging deploy (noindex, checkout off): migrations 0001–0011 in exact order,
   health ready, worker running, kill switches tested.
2. Domain + TLS, `SITE_URL` set, still noindex.
3. Email provider + SPF/DKIM/DMARC + support mailbox; verify
   signup/verify/reset/invite mail end to end.
4. OAuth provider apps; connect one real account per connector;
   send one approved test message each.
5. Paddle verification/tax/bank/domain/payment link/webhook;
   sandbox then live payment lifecycle (buy, renew, fail, cancel,
   refund, dispute) before `PAYMENTS_ENABLED=1`.
6. Gemini server key (optional) with quota alerts; confirm
   free-tier privacy copy with the key type actually used.
7. Backup restore drill on staging; record measured RPO/RTO.
8. Real-device pass (iOS/Android, real Safari).
9. Indexing batch 0 → 100-300 only, after the above; batches above 300 additionally require SEO_INDEX_GROWTH_ACK=coverage-checked (thin-content guard) after Search Console coverage/impressions are checked.
10. Rollback: redeploy previous build; forward-fix migrations;
    kill switches pause checkout/connectors/dispatch/AI/signups
    independently.
