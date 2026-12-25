# FlowCheck Engine (v0.7.0)

The workflow engine behind FlowCheck: describe a job in plain words,
build it, test it with sample data, run it, and get told plainly if it
breaks. This package is the engine only — no website, library, SEO,
pricing or legal pages.

## What is inside

- `src/runner.ts` — queue, condition/delay/loop/approval/AI/send/API/
  log/alert steps, retries with backoff, pause/resume, per-step run
  history, plain errors with a suggested fix, spend cap, 10 starter
  templates, labelled mock connectors and mock AI.
- `src/engineStore.ts` — persistent file store for runs, the send
  outbox, due delays and registered workflows. Writes append one
  line to a log file (fsynced) instead of rewriting all history, so
  write cost stays flat as history grows; the log is compacted into
  a snapshot periodically and old completed runs are trimmed by
  retention (default: keep 10,000 completed runs / 30 days and
  50,000 outbox entries; `FC_ENGINE_MAX_RUNS`, `FC_ENGINE_MAX_OUTBOX`,
  `FC_ENGINE_RETENTION_DAYS` and `FC_ENGINE_COMPACT_AFTER_LINES`
  configure it). Only completed runs and their send records are
  ever trimmed: records belonging to unfinished, failed, paused,
  waiting or unknown runs are never trimmed, even over the cap,
  because they are what stops a retry resending someone. A
  half-written (torn) final log line from a crash is truncated
  away on startup before anything new is appended.
- `src/engineServer.ts` — HTTP server + worker tick running the same
  `Runner` as local tests: health, flow import/list, webhook
  trigger, run history, approve/reject/retry/reconcile, pause/resume.
  Customers authenticate with per-workspace API keys
  (`FC_ENGINE_API_KEYS`, tenant + owner/admin/member/viewer role);
  workflows/runs/outbox are tenant-namespaced, so another
  workspace's ids answer 404. `FC_ENGINE_TOKEN` is the operator
  service key only, never a customer key. Per-client and per-tenant
  rate limits return 429. Invalid environment values fail startup
  with a plain message, never a silent default.
- `src/engineAdapter.ts` — converter between FlowCheck workflows and
  the engine flow shape, plus a client adapter for the server.
- `src/vault.ts` — AES-256-GCM credential vault (`FC_ENCRYPTION_KEY`,
  tenant+provider-bound ciphertext, key rotation). Missing or weak
  keys fail startup wherever live credentials are handled; there is
  no plaintext fallback.
- `src/integrations.ts` — real Gmail, Google Sheets, WhatsApp,
  Slack, Telegram and generic API connectors (documented provider
  HTTP APIs, timeout = outcome unknown, 4xx = not sent). Mock is the
  default; live requires the SaaS layer to resolve each workspace's
  vault credential per call, so this package refuses
  `FC_CONNECTOR_MODE=live` rather than holding every tenant's
  secrets in one process. No real account has been connected or
  tested live.
- `scripts/backup.ts` / `scripts/restore.ts` — store backup with a
  SHA-256 manifest and verified restore (refuses overwrite without
  `--force`, refuses tampered backups).
- `tests/` — runner, adapter, bug-regression and SaaS audit suites
  (tenant keys/roles, rate limits, vault, integrations, backup).
- `Dockerfile` / `docker-compose.yml` — run the engine server in a
  container with its store on a data volume.

## Run the tests

```sh
bun install
bun run typecheck
bun test:all        # or: bun tests/runner-mvp.ts, etc.
```

## Run the server locally

```sh
FC_ENGINE_TOKEN=choose-a-long-random-token bun run start
curl -fsS http://127.0.0.1:8080/health/live
curl -fsS http://127.0.0.1:8080/health/ready
```

Import a workflow, then trigger it with an idempotency key:

```sh
curl -X POST http://127.0.0.1:8080/api/v1/flows/import \
  -H "authorization: Bearer $FC_ENGINE_TOKEN" -H "content-type: application/json" \
  -d '{"id":"lead","name":"Lead follow-up","trigger":"form","triggerNote":"Form submitted","spendCapCents":100,"paused":false,"steps":[{"id":"s1","name":"Reply","kind":"send","connector":"whatsapp","action":"send","message":"Hi {{name}}, thanks for your enquiry about {{need}}."}]}'

curl -X POST http://127.0.0.1:8080/api/v1/webhooks/lead \
  -H "authorization: Bearer $FC_ENGINE_TOKEN" -H "content-type: application/json" \
  -H "x-flowcheck-idempotency-key: form-123" \
  -d '{"name":"Sam","need":"a quote"}'
```

## Run with Docker

```sh
cp .env.example .env   # set FC_ENGINE_TOKEN in .env
docker compose up -d --build
curl -fsS http://127.0.0.1:8080/health/live
```

The compose stack is one engine service (API + worker in one process,
image `flowcheck/engine:0.7.0`, base image pinned to `oven/bun:1.3.10`)
with the store file on the `engine-data` volume. There is no separate
database or queue service in this package, and none is claimed: the
file store is single-process dev storage. The SaaS product uses a
transactional Postgres outbox for multi-replica workers.
Docker was not available in the build environment, so the container
image is defined but untested live; test it before relying on it.

## Delivery safety — what is and is not promised

- Run ids are random UUIDs, never a counter, so a restart cannot
  reissue an id and approving one customer's run can never act on
  another customer's run. Approve/reject/reconcile also resolve the
  stored run by workflow + event key before acting.
- Recipient lists are never silently truncated. A loop send
  processes the whole list (explicit limit 5,000 recipients for one
  send; a longer list blocks before anything sends, with counts).
  Every recipient is accounted for in history and alerts as sent,
  already sent and skipped, failed or remaining — a partly sent
  batch is reported as failed/unknown with counts, never "done".
- Send identity is workflow + event + step + recipient + subject:
  the invoice/order/job/event number is part of every identity,
  including a customerId, so the same customer's second invoice
  sends while a retry of the same invoice is skipped. The same
  recipient + same invoice listed twice sends once.
- A name alone is never a unique identity. Two people with the same
  name in one list are distinct rows and each receives their
  message; give each person a stable id, email, phone or invoice
  number where you can, so corrections can be matched safely.
- Retrying with a corrected list applies the correction and
  preserves each recipient's original identity: someone already
  sent by name who gains an email or phone address in the
  correction is skipped, not sent again to the new detail. New
  recipients are sent, removed recipients are not sent, and the
  added/removed/kept diff is audited in run history. When matching
  is ambiguous (for example two people with the same name, one
  already sent, and emails added) and guessing could repeat a send,
  the run stops as `needs_confirmation`: nothing new sends until a
  person approves the proposed matching or retries with a clearer
  list carrying stable ids. A corrected message for someone who had
  not been sent to yet is accepted; what already sent cannot be
  unsent.
- Crash recovery of the store log: a half-written final line is
  detected and truncated before any new append, so the server
  restarts cleanly again and again; a complete entry that lost only
  its newline is kept. A corrupt complete line anywhere else stops
  startup with a plain error and a quarantined copy of the log,
  rather than guessing and risking a resend.
- Retention never trims send/outbox records belonging to
  unfinished, failed, paused, waiting or unknown runs. Only
  completed runs and their records age out; if unfinished records
  alone exceed the cap, the store stays over the cap on purpose.
- Workflow import is validated before anything is registered: an
  invalid trigger, an empty step, an unknown step kind/connector or
  a missing required field is rejected with plain errors naming each
  problem.
- Secrets are redacted from logs, run history, errors, alerts and
  exports, including Bearer/Basic headers, `token=` assignments,
  JSON fields such as `apiKey`/`api_key`/`client_secret`/
  `access_token`, URL query secrets, Google `ya29.` tokens, known
  key prefixes and JWTs. Template placeholders such as `{{token}}`
  are left alone.
- A connector timeout is an unknown outcome, never "not sent": the
  message may already be on its way, so the run stops for reconcile
  and is never blindly retried. Only an explicit not-sent refusal
  from the connector is retried automatically; any other connector
  error is also treated as unknown.

- Every event has an idempotency state: pending, running, failed,
  paused, unsent, sent or unknown. Only a completed **sent** event is
  blocked as a duplicate. Failed, paused, unsent and rejected events can be
  retried with the same key and resume where they stopped; work
  already sent is not resent.
- Before any connector call, a send intent is written to a persistent
  outbox with a stable connector idempotency key. If the outcome is
  unconfirmed (crash or lost reply), the run stops as **unknown** and
  a person must reconcile it as sent or not sent. It is never blindly
  resent.
- There is **no absolute no-duplicate guarantee**: if a real connector
  ignores idempotency keys and a send's outcome is lost, only checking
  that app's sent history (reconcile) can tell what happened. The
  engine promises no blind resend, and duplicate suppression where the
  connector honours the key.
- Blank or half-filled messages are blocked before sending with a
  plain error naming the missing field. An empty loop list blocks the
  send. A customer never receives "Hi " or their own message back
  instead of the quote/reply.
- Delays are real: a "Wait 1 day" step persists a due time 24 hours
  ahead and the worker resumes the run then, including after a
  restart. Delay steps never sleep in the worker.
- The file store is **single-process**: run one server per store
  file. Multi-replica deployment needs a transactional database
  implementation of the store interface.

## Honest limits

- Connectors run **mock** (pretend) by default and the AI step is a
  deterministic local stand-in. Real connector implementations ship
  in `src/integrations.ts` and are unit-tested against a fake fetch,
  but no live WhatsApp, Gmail, Sheets, Slack or Telegram account is
  connected or has been tested live, and `FC_CONNECTOR_MODE=live`
  is refused in this package: live sending runs in the FlowCheck
  SaaS layer with per-workspace vault credentials. Do not connect
  real customer accounts to this build yet.
- Schedule/email/row triggers are delivered as events to the webhook
  endpoint or `enqueue`; mailbox/sheet watching and cron delivery are
  not in this package.
- Back up the store with `bun run backup` (snapshot plus `.log`,
  SHA-256 manifest) and restore with `bun run restore -- <backupDir>`
  after stopping the engine. If the store files are lost,
  the engine cannot know what already sent; it refuses to start on a
  corrupt store rather than risk resending.
- The file store supports **one server process** per store file
  (single-server limit). Do not point two servers at the same file;
  multi-replica deployment needs a transactional database store.
- Docker is untested in the build environment (no Docker available
  there); the Dockerfile/compose stack is defined, not run live.
### Identifier constraint

Workflow IDs and webhook idempotency keys must not contain `:`. The file store uses the historical `workflowId:idempotencyKey` run-key format; rejecting the separator in either component preserves on-disk compatibility while preventing ambiguous key collisions.
