-- FlowCheck production schema (Neon/Postgres primary).
-- Run once against the external database before first deploy:
--   psql "$DATABASE_URL" -f production/db/postgres/0001_init.sql
-- Timestamps are epoch milliseconds (BIGINT) on every table so the same
-- application queries run unchanged on Postgres and libSQL/SQLite.
-- The workflow library itself is served from code, never from rows.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until BIGINT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);

-- One entitlement row per account. plan: free | pro | lifetime.
-- status: active | canceled | refunded | past_due.
-- included_agent is the account's single included-agent choice.
CREATE TABLE IF NOT EXISTS entitlements (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  plan TEXT NOT NULL DEFAULT 'free',
  status TEXT NOT NULL DEFAULT 'active',
  included_agent TEXT,
  founding_number INTEGER,
  provider TEXT,
  provider_customer_id TEXT,
  provider_subscription_id TEXT,
  current_period_end BIGINT,
  cancel_at BIGINT,
  updated_at BIGINT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS entitlements_founding_idx
  ON entitlements(founding_number) WHERE founding_number IS NOT NULL;

-- Founding counter: incremented ONLY by a verified completed-payment
-- webhook, atomically, so the first-500 cap can never oversell.
CREATE TABLE IF NOT EXISTS founding_counter (
  id INTEGER PRIMARY KEY,
  claimed INTEGER NOT NULL DEFAULT 0,
  cap INTEGER NOT NULL DEFAULT 500
);
INSERT INTO founding_counter (id, claimed, cap) VALUES (1, 0, 500)
  ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL DEFAULT 'pending',
  provider TEXT NOT NULL,
  provider_checkout_id TEXT,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_user_idx ON orders(user_id);

-- Webhook idempotency: (provider, event_id) is processed at most once.
CREATE TABLE IF NOT EXISTS webhook_events (
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL,
  type TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  processed_at BIGINT NOT NULL,
  PRIMARY KEY (provider, event_id)
);

CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT,
  note TEXT,
  workflow_id INTEGER,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS submissions_kind_idx ON submissions(kind, created_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  window_start BIGINT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0
);
