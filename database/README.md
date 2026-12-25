# Database

Own-only product: the workflow library (20,000 normal, 10,000 premium,
100 flagship, 30,100 own total), the 12 agents, builder and Fix Tools
are served from code, not from database rows.

Stored tables are only:
- `submissions`: founding waitlist and report entries.
- Standalone only: `users`, `sessions`, `reset_tokens`, `entitlements`,
  `orders`, `webhook_events` for accounts and test-mode checkout.

The former third-party catalog tables were dropped by migration
`drizzle/0007_drop_catalog_tables.sql`. There are no refresh or
audit jobs and no code path that can repopulate a third-party catalog.

Production persistence is external: Neon/Postgres primary or Turso/libSQL, migrations in `production/db/` (apply ALL ELEVEN, 0001-0011, in exact order — never stop at 0009), covering users, sessions, password reset tokens, entitlements with included-agent choice, founding counter, orders, webhook events/idempotency, submissions, rate limits, tenants/members/roles, tenant-scoped flows/runs/credentials, AI settings/usage (0006), durable dispatch jobs, audit events, account tokens, invites, suppressions, connector health, analytics milestones and the migration ledger (0007), Postgres BIGINT epoch-ms fix (0008), subscription records/refund ledger/workflow triggers (0009), account self-service display name + session IP (0010), and any-LLM API keys/provider settings/invocation log (0011). Local SQLite is local/test only and is refused on production deploys.
