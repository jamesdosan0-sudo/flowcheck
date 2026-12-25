# FlowCheck v0.6.1 - v0.6.0 deep-QA fix status (24 December 2026)

Verdict addressed in code; still do not deploy. Checkout and indexing
stay OFF. Every item below has regression tests in
`production/tests/qa-v060-fixes.ts` (63 checks) unless noted.

## Critical
1. Postgres INTEGER timestamps: migration 0008 (Postgres + SQLite)
   widens the exact 29 QA columns to BIGINT and adds
   orders.granted_at, orders.founding_settled and
   workflow_runs.approval_assignee. Fresh install and upgrade paths
   tested; /health/ready now probes every epoch-ms column, checks
   Postgres column types via information_schema, and writes a real
   epoch-ms audit row, so a broken schema reports 503, not ready.
2. Builder blank screen: STATIC_FIELDS in production and standalone
   builds now includes aiAssist problem maxLength 2000; standalone
   strips the fields macro from every client file.
3. Paid buyer grant: grantPaidOrder is idempotent with an atomic
   founding-settlement claim on the order; a paid-but-ungranted
   order is granted again on provider retry (503 asks for retry),
   never answered duplicate. Failure-injection tested.
4. Duplicate approval sends: approve/reject/resume claim the run
   with one conditional UPDATE before executing. 5 simultaneous
   approvals = 1 send, 4 plain 409s. Tested with live-mode fake fetch.

## High
5. Send-time recheck: opt-out, pause, archive, kill switches and
   quiet hours are rechecked at approval and in the dispatch
   worker; quiet hours reschedule to the end of the window.
6. Phone recipients compare digits only (+92... = 92... = 0092...).
7. member-add never changes an existing member or owner (409);
   last owner cannot be demoted or removed, enforced in SQL too.
8. Emailed ?verify=, ?changeEmail= and ?invite= links are read,
   stripped from the address bar, and applied after login; invite
   tokens can also be pasted in Account and in the dashboard.
9. Vercel Cron: vercel.json schedules GET /api/cron/worker every
   minute; CRON_SECRET Bearer required. Per-minute cron needs a
   Vercel plan that allows it (documented); manual button remains.
10. The automatic log step writes to FlowCheck run history, not
    Google Sheets. Legacy log-only Sheets steps compile to an
    optional skipped log with a clear note; a Sheets step with a
    real spreadsheet stays a connector send. Integration limits
    are enforced atomically when saving credentials.
11. customer_phone / customer_email (and common aliases) resolve
    as the recipient in the runner and connectors.
12. Account deletion cancels the provider subscription first
    (Paddle/Creem/Polar) or blocks with a plain message; the
    account is never deleted while billing could continue.
13. Pending and partial refunds do not revoke access; full
    approved refunds do. A refunded/disputed account cannot be
    restored by subscription.updated - only a new completed
    payment grants again.
14. Standalone build fixed (see 2); builds and serves locally.

## Medium
15. Plan limits are atomic in SQL (flows, runs/month, integrations,
    members): 20 simultaneous creates on free = exactly 3 flows.
16. Login lockout is per IP + account; the correct password from
    another IP is never locked out by an attacker.
17. Signup is neutral: new, existing and owner-reserved emails get
    the identical response body and session-cookie shape; the
    existing-account cookie is random and authenticates nobody.
18. Password reset/change revokes every other reset token.
19. Creem/Polar map every plan (Pro, Pro annual, Agency, Agency
    annual, Lifetime, Lifetime Founding) to its own product env;
    checkout stays disabled until all mappings exist.
20. Dashboard and pricing agree: Agency and annual billing are
    sold through the same checkout; setup concierge and extra
    agents remain planned.

## Low
- Pricing checkout copy follows the real checkout gate.
- Reassign approval is real: only the assignee (or owner/admin)
  can approve a reassigned run.
- scan-secrets ignores install caches (.bun-cache etc).

## Verified here
820 checks across all suites (63 new), typecheck (client, server,
production), production build, standalone build + local serve
(/, /builder, /health/ready), scan-secrets clean.

## Still not tested (external blockers, unchanged)
Real Postgres 16/Neon/Turso deploy, real Vercel deploy and cron
plan, real Paddle/Creem/Polar payment, real email, WhatsApp,
Gmail, Sheets or Gemini accounts, Docker live, Firefox/Safari/
Edge, real phones, real users. Domain/DNS, Paddle verification/
tax/bank/domain approval/payment link/webhook remain incomplete.
Checkout and indexing remain off; do not deploy yet.
