# FlowCheck Engine — Fix and QA Report (v0.6.0)

## v0.6.0 Both + Gemini + A-Z launch fixes (2026-12-24)

Canonical blueprint compiler, optional server-side Gemini helper
(fake-fetch tested, rules fallback), durable dispatch queue with
leases/DLQ/worker, SSRF/DNS-rebinding defence, connector health/
refresh/revoke, kill switches. Full A-Z table:
../docs/az-launch-status.md. Tests: 757 checks + quality gate,
0 failures. Docker defined/pinned, not run live. No live Gemini,
payment, email or OAuth claim.

## v0.5.0 SaaS audit fixes

An external audit of the engine-only zip correctly found it was an
engine, not a complete SaaS: no tenant isolation, no payments, mock
integrations, no customer app, no credential encryption, silent env
fallbacks, version drift, no rate limiting, single-process storage,
one shared bearer token, no backup procedure and a floating Docker
base image. The full product already had accounts, Paddle
checkout/webhooks and a Neon/Turso layer; v0.5.0 fixes the remaining
gaps in both packages:

- Tenant/workspace isolation with owner/admin/member/viewer roles in
  the SaaS layer and per-workspace engine API keys here; cross-tenant
  id tampering answers 404 (tested both layers).
- AES-256-GCM credential vault with rotation; missing/weak
  `FC_ENCRYPTION_KEY` fails startup for live credential handling.
- Real Gmail/Sheets/WhatsApp/Slack/Telegram/API connectors
  (fake-fetch tested, mock default, no real account connected).
- Per-client and per-tenant engine rate limits (429).
- Strict env parsing everywhere: invalid values fail startup.
- Version synced at 0.5.0 (package, compose image, ENGINE_VERSION);
  Docker base pinned to oven/bun:1.3.10.
- Backup/restore scripts with SHA-256 manifest verification.
- Transactional Postgres engine outbox in the full product; this
  package's file store stays labelled single-process dev storage.
- Paddle live product/price IDs wired in the full product with
  checkout hard-disabled until verification, domain approval,
  default payment link, webhook and API key are complete.

Tests: engine-saas suite added (tenant keys/roles, rate limit,
vault, integrations, strict env, backup/restore). Docker still not
run live (no Docker in the build environment); no real integration
account or live payment has been tested.

## v0.4.1 (previous)

This package merges the verified fixes from an externally reviewed
engine zip into the v0.4.0 engine, plus the extra fixes listed at the
end. Every merged change was diff-reviewed line by line, then tested
in this package layout before release.

## Merged fixes

1. **Persistent append ordering:** the file store writes and fsyncs a
   complete log record before applying it to in-memory state. Failed
   writes attempt to truncate the log back to its original byte
   length. If rollback fails, the store becomes read-only until
   restart/recovery.
2. **Compaction failure handling:** compaction errors mark the store
   unhealthy so later writes cannot proceed against a potentially
   stale/closed log descriptor.
3. **Run-key ambiguity:** the historical `workflowId:idempotencyKey`
   format is preserved for on-disk compatibility, while `:` is
   rejected in either component. This prevents ambiguous pairs
   without silently invalidating existing stored keys.
4. **Worker overlap:** concurrent due-job ticks are coalesced so queue
   execution never overlaps.
5. **Graceful shutdown:** server shutdown stops the timer, waits for
   HTTP requests and any active worker tick, then closes the store
   descriptor.
6. **Configuration validation:** store limits and compaction threshold
   reject invalid/zero values; retention days still permits `0` to
   disable age-based trimming.
7. **HTTP error handling:** malformed percent-encoded route
   parameters return HTTP 400 rather than 500.
8. **Regression tests:** key separator rejection, invalid compaction
   threshold, and writes after store closure.
9. **Identifier documentation:** the `:` restriction and the reason
   for it are documented in the README.
10. **Plain constructor fields** instead of TypeScript parameter
    properties, so the sources also load under Node.js type
    stripping.

## Extra fixes added during the merge

11. **Colon workflow IDs rejected at import** with a plain error,
    instead of importing successfully and failing at webhook time.
12. **Adapter mock idempotency** uses the same run-key rule, so two
    flow/key pairs cannot alias in mock mode either.
13. **Mid-tick enqueue draining:** a webhook or `runNow` that enqueues
    work while a worker tick is running waits for that tick and then
    ticks again, so its work is not left queued until the next
    worker interval.
14. **Signal shutdown:** SIGTERM/SIGINT (Docker stop, Ctrl-C) run the
    graceful close and exit 0; a second signal forces exit. Idle
    keep-alive sockets cannot hang shutdown.
15. **Env limits fail plainly:** a set-but-invalid
    `FC_ENGINE_MAX_RUNS`, `FC_ENGINE_MAX_OUTBOX`,
    `FC_ENGINE_RETENTION_DAYS` or `FC_ENGINE_COMPACT_AFTER_LINES`
    stops startup with a named error instead of silently using
    defaults.
16. **More regression tests:** colon-ID import rejection, 20
    concurrent worker ticks sending a due delay exactly once,
    adapter separator rejection, idempotent server close closing
    the store, and invalid env limit rejection.

## Tests executed

- `bun tests/runner-mvp.ts` — 48 PASS / 0 FAIL
- `bun tests/engine-adapter.ts` — 38 PASS / 0 FAIL
- `bun tests/engine-bugs.ts` — 152 PASS / 0 FAIL
- `tsc --noEmit` typecheck — clean
- Live server smoke with restart: health 200, workflow import,
  webhook send done, malformed percent-encoded path 400, colon
  idempotency key 400, colon workflow ID import 400, and after a
  server restart the same event is a duplicate and is not resent.
- Fresh zip extraction: tests and typecheck rerun from the extracted
  package.

## Tests not executed

- Docker build/runtime was not tested (no Docker in the build
  environment); the Dockerfile/compose stack is defined, not run
  live.
- No real external connectors or customer accounts were used;
  connectors remain mock-only and live mode is refused.

## Remaining operational notes

- This engine remains single-process when using the file store. Do
  not run multiple server processes against the same store file.
- Workflow IDs and idempotency keys must not contain `:`.
- When real connectors are added, a connector timeout must be
  recorded as outcome unknown and reconciled by a person before any
  resend; that policy is already enforced for the mock connectors.
