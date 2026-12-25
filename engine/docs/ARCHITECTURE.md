# FlowCheck Engine Architecture

One engine, two ways to run it: locally in tests/sample runs, and as
the HTTP server in `src/engineServer.ts`. Both use the same `Runner`
class, the same store interface and the same mock connectors, and
local/server parity is covered by `tests/engine-bugs.ts`.

## Pieces

- **Runner** (`src/runner.ts`): executes a workflow step by step —
  condition, delay, loop, approval, AI, send, API, log, alert — with a
  queue, retry backoff (1s/2s/4s), pause/resume, a per-workflow spend
  cap, per-step history and plain errors with a suggested fix.
- **Store** (`EngineStore` interface): runs, send-outbox entries and
  registered workflows. `MemoryEngineStore` for browser/sample use;
  `FileEngineStore` (`src/engineStore.ts`) for the server: an
  append-only JSON-lines log (one fsynced line per write, flat cost
  as history grows) compacted periodically into an atomic snapshot
  (temp file + fsync + rename). A half-written (torn) final log line
  is truncated on startup before any new append; a corrupt complete
  line stops startup with a quarantined copy. Retention trims only
  the oldest completed runs and their outbox entries at compaction
  (default 10,000 runs / 30 days / 50,000 outbox entries,
  configurable); send/outbox records belonging to unfinished,
  failed, paused, waiting or unknown runs are never trimmed, even
  over the cap. A repeat delivery for a trimmed completed event
  is outside the idempotency window and is treated as new. The file
  store is single-process: one server per store file. Multi-replica
  needs a transactional database implementation of the same interface.
  Worker ticks, pause and resume work from in-memory live runs, not
  by scanning and cloning all history.
- **Server** (`src/engineServer.ts`): HTTP API (health live/ready,
  flow import, webhook trigger, run history, approve/reject/retry/
  reconcile, pause/resume) plus a one-second worker tick that
  processes the queue and due delays. Optional bearer token from
  `FC_ENGINE_TOKEN`. JSON bodies are size-limited.
- **Adapter/converter** (`src/engineAdapter.ts`): converts FlowCheck
  workflows to and from the engine flow shape losslessly, and calls
  the server. In engine mode the server store is the authority on
  idempotency; the adapter never pre-blocks a retry locally.

## Message rendering

Send steps render `{{field}}` placeholders from the event plus the
current loop item plus AI output aliases (`{{reply}}`, `{{draft}}`,
`{{category}}`, `{{ai.reply}}`). The rendered message is placed in the
connector payload **last**, so event fields — above all the customer's
own `message` — can never overwrite the quote or reply being sent.

Every message in a step is rendered and validated before any of them
sends. A missing/empty placeholder, an empty loop list, or a blank or
greeting-only message blocks the whole step with a plain error naming
what is missing. Nothing half-filled is ever sent.

Loop lists are processed whole, never truncated: the explicit limit
is 5,000 recipients for one send, and a longer list blocks before
anything sends with the full count still remaining. Send history and
alerts carry recipient counts (sent / already sent and skipped /
failed / remaining / total), so a partly sent batch can never read
as "done" with people silently skipped.

Workflow import (`validateWorkflow`) runs before registration,
enqueue and conversion in both directions: invalid trigger, empty
step, unknown step kind or connector, duplicate step ids and missing
required fields are rejected with plain errors. Only known fields
are kept, so stray or secret-shaped fields never travel onwards.
Run ids are random UUIDs (`run-<uuid>`); approve/reject/reconcile
resolve the stored run by workflow + event key, so a stale object
cannot act on a different customer's run after a restart.

## Idempotency state machine

Each event (workflow id + idempotency key) is in one state:

- `pending` — queued. A repeat delivery returns the existing run; it
  is not queued twice.
- `running` — executing.
- `failed` — a step failed after retries. Retry with the same key
  resumes at the failed step.
- `paused` — workflow paused. Resume + retry the same key; the event
  is not lost.
- `unsent` — blocked before sending, waiting for approval, or waiting
  for a delay due time. Retry/fix with the same key.
- `sent` — completed. A repeat delivery is recorded as a duplicate
  and skipped. This is the only state blocked as a duplicate;
  a person-rejected run can be retried and waits for approval again.
- `unknown` — a send outcome is unconfirmed. Nothing resends until a
  person reconciles it as sent or not sent.

## Send outbox and unknown outcomes

Before each connector call the runner writes an outbox intent:
stable key `workflow:event:step:recipient`, where the recipient part
is a recipient + subject identity: id/email/phone/name plus the
invoice/order/job/event number when present, hashed. The subject is
part of every identity, including a customerId, so the same
customer's second invoice is a new send and a retry of the same
invoice is skipped; the same recipient + same invoice listed twice
sends once. A name alone is never a unique identity: same-name rows
get distinct row identities at loop capture and each person
receives their message. Row identities are persisted with the run
and preserved across corrected lists, so adding an email/phone to
someone already sent by name skips them instead of resending.
Matching a corrected list uses unique or strictly-strongest facet
matches (id, email, phone, name+subject, subject, unique name); a
different subject never matches. When same-name matching is
ambiguous and someone may already have sent, the run stops as
`needs_confirmation` for a person to approve the proposed matching
or supply a clearer list with stable ids; nothing new sends
meanwhile. Provider, action, redacted rendered message and its
hash are stored; the connector receives the key as its idempotency
key. Legacy position-based and pre-subject identity keys are
adopted at most once on read, so an upgrade neither resends the
first invoice nor skips the second.

- Connector confirms: outbox `sent`; retries skip that recipient
  wherever they now sit in a corrected list.
- Connector explicitly refuses before sending
  (`ConnectorNotSentError`): outbox `failed`; automatic retry with
  backoff, then the run fails with recipient counts and can be
  retried with the same event key, including a corrected recipient
  list or corrected message for people not yet sent to. The
  corrected-list diff (added/removed/kept/changed) is audited in
  history; removed recipients who already sent cannot be unsent.
- Timeout, lost reply, any other unexpected connector error, or the
  engine restarting with an intent recorded: outbox and run become
  `unknown`. A timeout is never treated as "not sent", because the
  message may already be on its way. Reconcile as **sent** to
  continue without resending, or **not sent** to retry with the same
  connector key (a connector that honours keys suppresses the
  duplicate if it had in fact sent). Remaining recipients send only
  after reconcile.

There is no absolute no-duplicate guarantee for a real connector that
ignores idempotency keys; the guarantee here is no blind resend plus
duplicate suppression where the key is honoured.

Secrets are redacted before anything reaches logs, history, errors,
alerts or exports: Bearer/Basic headers, `token=` assignments, JSON
secret fields (`apiKey`, `api_key`, `client_secret`, `access_token`
and friends), URL query secrets, Google `ya29.` tokens, known key
prefixes, JWTs and bot tokens. History responses are deep-redacted;
the stored event keeps the real values only so a retry can run.

## Delays

A delay step persists a due time (`now + delayMs`) and returns the run
to the scheduler as `waiting_delay`. The worker tick queues runs whose
due time has arrived and whose workflow is not paused. A "Wait 1 day"
step therefore resumes 24 hours later, survives restarts, and never
blocks other runs. Tests inject a clock and advance it past the due
time; sample UI offers "simulate wait finished" instead of shortening
the delay.

## Restart recovery

On startup the runner reloads persisted runs: queued work is
re-queued, due delays wait for the worker tick, approval waits stay
waiting, a mid-flight run with an unconfirmed send intent becomes
`unknown` for reconcile, and a mid-flight run with no intent becomes
retryable `unsent`. The store log is repaired first: a half-written
final line (crash mid-append, before that write was acknowledged)
is truncated and fsynced before anything new is appended, so new
records never land on a broken line and the server restarts cleanly
twice and more; a complete final entry that lost only its newline
is kept and the newline restored. A corrupt complete line anywhere
else copies the log to a quarantine file and stops startup with a
plain error instead of starting empty and risking resends.

## Honest limits

- Mock connectors and mock AI only; no live account is connected and
  live mode is refused until real connectors are built and tested
  with the user's own credentials.
- One server process per store file (single-server file store
  limit); no multi-replica coordination, no separate database/queue
  service in this package.
- Docker image/compose stack defined but untested live: Docker was
  not available in the build environment, so the container has not
  been run. Test it before relying on it.
- Trigger delivery (cron, mailbox/sheet watching) is outside this
  package; events arrive via the webhook endpoint or `enqueue`.

## SaaS layer (v0.5.0)

The engine alone is not the product. The full FlowCheck SaaS wraps it:

- **Tenants/workspaces**: every customer record (flows, runs,
  credentials, orders) carries `tenant_id`. Membership roles are
  owner/admin/member/viewer, enforced on every workspace API call;
  cross-tenant ids answer 404. Engine customers authenticate with
  per-workspace API keys bound to a tenant and role; the operator
  token is never a customer key.
- **My Flows**: many flows per workspace with folders, tags, search,
  archive/restore, duplicate, import, enable/pause and per-flow
  test/history. Plan limits: Free 3 flows, Pro/Lifetime 25,
  Agency 100, enforced server-side from the workspace owner's plan.
- **Credential vault**: AES-256-GCM, key from `FC_ENCRYPTION_KEY`,
  ciphertext bound to tenant+provider, rotation via a previous key.
  Missing/weak keys fail startup for live credential handling.
- **Integrations**: real Gmail/Sheets/WhatsApp/Slack/Telegram/API
  connectors behind the runner contract (timeout = unknown,
  4xx = not sent). Mock is the default; no real account is connected
  or tested live yet.
- **Storage**: the file store here is single-process dev storage.
  The SaaS worker uses a transactional Postgres outbox with atomic
  tenant-scoped claims for multi-replica safety.
- **Billing**: Paddle products/prices wired, checkout hard-disabled
  until verification, domain approval, default payment link,
  webhook and API key are complete. Founding $150 cap (first 500)
  is enforced app-side, then the $299 price applies.
