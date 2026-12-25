# Account self-service (v0.6.3, 24 December 2026)

Private preview / waitlist only. Checkout, indexing and live
connectors stay off; nothing here charges anyone or messages real
customers. Live email, a real payment provider journey, real
browsers/phones and real users remain external gates.

## What was missing

Account actions existed on the production API but the UI was a
thin "Security" block buried in the dashboard: one shared
current-password field reused for password/email/delete, no
profile, no new-password confirmation, sessions shown as bare ids
with only an expiry date, export with no explanation or re-auth,
delete with no consequences or retention statement, no billing
portal state when disabled, no support entry point, and the
standalone server did not implement most account actions at all.
Email change verified only the new inbox.

## What shipped

One mobile-first **Account settings** tab in the dashboard
(`client/src/accountSettings.tsx`), same actions on production
(`api/auth/[action].ts`) and standalone (`standalone/src/server.ts`):

- **Profile**: editable display name (migration 0010
  `users.display_name`), email with verified state/date, member
  since. `GET /api/auth/me` and `POST /api/auth/account` carry it.
- **Plan and billing**: plan/status, founding number, included
  agent, period end, scheduled cancellation, subscription records,
  orders. Customer portal links out when configured; otherwise a
  disabled button with the honest reason (checkout/portal not open
  in private preview, or portal link not configured).
- **Password**: current + new + repeat, show/hide, 10-128 chars,
  same-password refused. Success revokes every other session and
  all outstanding reset links; this device stays signed in.
- **Email**: verification resend (honest 503 while email sending
  is unconfigured). Change verifies **both** inboxes: password
  re-auth, approval link to the current address
  (`?changeEmailCurrent=`), confirmation link to the new address
  (`?changeEmail=`), one change id, 1-hour expiry, one-time,
  account-bound tokens (another account cannot burn the owner's
  link). The switch applies only after both links are used while
  signed in; pending state with per-side progress and cancel is
  shown in settings; other sessions revoke on switch; both
  addresses get a notice. A new request or cancel deletes the old
  pair so stale links can never apply.
- **Sessions**: device label from user agent, IP address
  (migration 0010 `sessions.ip_address`; the hashed IP stays for
  abuse checks), signed-in time, last-active time (throttled
  updates), expiry, this-device badge. Revoke one (including this
  device), sign out other devices, or sign out everywhere behind
  an inline confirm.
- **Export**: password re-auth, one JSON download
  (`flowcheck-export-YYYY-MM-DD.json`, format
  `flowcheck-account-export` v2): profile, plan, subscriptions,
  orders, workspaces, own workflows with definitions, saved flows,
  runs, triggers, credential metadata only, AI settings/usage,
  opt-outs, support tickets, milestones, sessions, audit events.
  Never password hashes, session tokens, credential ciphertext,
  API keys, webhook secrets, provider customer ids, or teammates'
  workflows. Exclusions are listed inside the file.
- **Support**: category + message from settings, stored as a
  support ticket tied to the account email, notified to
  `SUPPORT_EMAIL` when configured. While the mailbox is not live
  the UI says tickets are stored and answered before launch.
- **Delete account**: consequences and retention stated before
  the form, export-first prompt, current password, typed `DELETE`,
  understanding checkbox, then a final review step. Server:
  shared-workspace owner with members blocked; every renewing
  subscription canceled with the provider first (deletion blocked
  if unconfirmed, so billing never continues); credentials
  revoked (provider revoke attempted in live mode for
  Google/Slack, encrypted rows always deleted, including
  credentials added to shared workspaces); sessions/tokens
  revoked; personal and solo-owned workspaces, flows, runs,
  triggers, saved flows, support/waitlist rows, orders,
  entitlements and the user row deleted.
- **Retention, stated identically in UI, export and delete
  response**: security audit events (type/time, deleted account
  id, no email/content) and email opt-out records kept for fraud
  prevention and honouring opt-outs; the payment provider keeps
  its own invoices/tax records as required by law; backups purged
  within 30 days.

Migration `0010_account_self_service.sql` (sqlite + postgres)
adds `users.display_name` and `sessions.ip_address`; readiness
(`/api/health?mode=ready`) probes both columns. Code degrades
gracefully on a pre-0010 schema until it is applied.

## Tests

`production/tests/account-self-service.ts` (37 checks, in the
`bun run test` chain): migrations 0001-0011 (0011 any-LLM applied by the llm-any-model suite), private-preview
defaults, profile, sessions device/IP/time + revoke one/others,
password change revoking sessions/reset links, email verify,
both-inboxes change (half-change, one-time, wrong-account,
cancel), export re-auth + no secrets, support, billing summary,
delete gates (typed confirm, password, cancel-unconfirmed block,
shared-owner block) and full removal with retention, sign out
everywhere, client/standalone wiring. Local SQLite, dummy
secrets, fake email/payment fetch only.

Still external, not faked: live email delivery, Paddle
verification/domain/webhook/tax, real subscription cancel in a
provider account, OAuth revocation against live accounts, real
Postgres deploy, Firefox/Safari/Edge, real phones, real users.
