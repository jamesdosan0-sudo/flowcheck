# FlowCheck Runner MVP (phase 1, 24 Dec 2026)

For any business: describe the job in plain words, FlowCheck builds it,
tests it with sample data, runs it, and tells you plainly if it breaks.

## What is built

- **Engine** (`server/src/runner.ts`, pure TypeScript, no secrets):
  triggers schedule / webhook / form / new email / new sheet row
  (simulated locally with sample events where live credentials are
  absent), a job queue, retries with 1s/2s/4s backoff, pause/resume,
  per-step run history, plain errors with a suggested fix, and a
  failure-alert record for the owner.
- **Delivery safety** (engine bug fixes, 24 Dec 2026): rendered
  quote/reply text can never be overwritten by the customer's own
  message field; blank/half-filled messages and empty loop lists are
  blocked before sending with a plain error. Each event has an
  idempotency state (pending/running/failed/paused/unsent/sent/
  unknown): only a completed sent event is blocked as a duplicate,
  failed/paused/unsent events retry with the same key and resume
  where they stopped. Send intents are written to a persistent outbox
  (`server/src/engineStore.ts`, atomic file store) with a connector
  idempotency key before the connector call; an unconfirmed outcome
  (crash/lost reply) becomes unknown and must be reconciled, never
  blindly resent. No absolute no-duplicate guarantee is claimed for a
  real connector that ignores idempotency keys.
- **Steps**: condition, delay (persisted due time; Wait 1 day resumes
  24 hours later, including after restart, never a shortened sleep),
  loop (capped at 50 items, context carried across approval), human
  approval, AI classify/draft/reply, send, generic API step, log, alert.
- **Engine server** (`server/src/engineServer.ts` + `engine/`
  Dockerfile/compose): the same Runner over HTTP with the file store
  and a worker tick for queue/due delays; local/server parity tested.
  Single-process store; mock connectors only, live mode refused.
- **Connections framework**: Gmail, Google Sheets, WhatsApp, Slack,
  Telegram, plus a generic API step. Status is honest:
  `not_connected` until the user connects their own OAuth/token in
  production; `mock` for clearly labelled sample/test connectors.
- **Credential vault abstraction**: connections hold only a
  `secretRef`. Production design: envelope encryption with a
  KMS-managed key, ciphertext at rest, plaintext only in memory for
  the outbound call, never shown in UI, logs, workflows or the zip.
  The MVP `MockVault` stores references only and discards secrets.
  Log/UI text passes through `redactSecrets`.
- **AI agent step**: classify / draft / reply with deterministic mock
  AI in local/test mode (labelled, no live model claimed), human
  approval required for sensitive drafts before anything sends, and a
  per-workflow spend cap (cents) that stops the run before overspending.
- **10 tested templates** with sample data and exact expected
  messages, end to end in `production/tests/runner-mvp.ts`,
  `production/tests/engine-adapter.ts` and the bug-regression suite
  `production/tests/engine-bugs.ts`: sales lead follow-up,
  support drafted reply, invoice reminder, review request, daily
  Slack report, quote approval, urgent escalation, overdue-invoice
  loop, lead-to-sheet, low-stock API alert.
- **Easy builder integration** (`client/src/runner.tsx`): on the done
  screen — test my workflow with sample data, run a starter template,
  pause/resume, spend cap, approve/reject, connections with mock
  toggles, and mobile run history with plain fixes.

## Accounts, roles, billing (existing)

Owner/admin (founding list, metrics, support), entitled Pro/Lifetime
member (premium, flagship, 1 included agent, Fix Tools), and free
viewer (normal-workflow teasers, builder, sample runs) already exist
server-side; checkout stays disabled until payment approval. Team
invites/roles beyond owner/member are not built yet and are not sold.

## Activity logs and backups

Runner activity (queued, duplicate skipped, paused/resumed, approval,
done/failed with spend) is recorded per run in run history; product
metric events and support/founding submissions are stored server-side
as before. Database backup/restore follows `production/README.md`
(Neon point-in-time restore/branch, Turso dump; standalone backup and
restore scripts). Test restore on a dummy database before launch.

## Honest limits

- Runner MVP is local/mock tested. Live connectors require production
  credentials (user OAuth/token), domain, email provider and payment
  setup — all still held. No live sending, live AI, or real customer
  data has been tested.
- Schedule/email/row trigger delivery (cron, mailbox/sheet watching)
  is not built; events arrive via the engine server webhook endpoint
  or enqueue. The engine server itself is local/mock tested; Docker
  was unavailable in the build environment, so the container stack is
  defined and parity-tested at the process level, not claimed run.
- Firefox, Safari, Edge and real phones remain untested.
- Noindex everywhere and checkout disabled, exactly as before.
