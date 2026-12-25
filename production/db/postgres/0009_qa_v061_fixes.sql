-- v0.6.1 deep QA fixes. Apply after 0008. postgres dialect.
-- Separate subscription records so an upgrade never loses the old
-- subscription and a cancel or refund only touches the matching id.
-- A refund ledger so partial refunds sum per transaction and the
-- same adjustment is never counted twice. Workflow triggers so
-- schedule and webhook flows really fire. Provider ids on orders so
-- refunds without metadata can be looked up. Timestamps epoch ms.
-- No semicolons in comments.

BEGIN;
CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  tenant_id TEXT,
  provider TEXT NOT NULL,
  provider_customer_id TEXT,
  provider_subscription_id TEXT NOT NULL,
  plan TEXT NOT NULL,
  entitlement_plan TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  current_period_end BIGINT,
  cancel_at BIGINT,
  order_id TEXT,
  provider_transaction_id TEXT,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  UNIQUE (provider, provider_subscription_id)
);
CREATE INDEX IF NOT EXISTS subscriptions_user_idx ON subscriptions(user_id, status);
CREATE INDEX IF NOT EXISTS subscriptions_customer_idx ON subscriptions(provider, provider_customer_id);

CREATE TABLE IF NOT EXISTS refund_ledger (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  adjustment_id TEXT NOT NULL,
  user_id TEXT,
  order_id TEXT,
  provider_transaction_id TEXT,
  provider_subscription_id TEXT,
  amount_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  UNIQUE (provider, adjustment_id)
);
CREATE INDEX IF NOT EXISTS refund_ledger_txn_idx
  ON refund_ledger(provider, provider_transaction_id, status);

CREATE TABLE IF NOT EXISTS workflow_triggers (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  schedule_time TEXT,
  schedule_days TEXT,
  timezone TEXT,
  event_json TEXT,
  token_hash TEXT,
  secret_hash TEXT,
  next_run_at BIGINT,
  last_run_at BIGINT,
  created_by TEXT,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  UNIQUE (tenant_id, workflow_id, kind)
);
CREATE INDEX IF NOT EXISTS workflow_triggers_due_idx
  ON workflow_triggers(kind, enabled, next_run_at);
CREATE UNIQUE INDEX IF NOT EXISTS workflow_triggers_token_idx
  ON workflow_triggers(token_hash) WHERE token_hash IS NOT NULL;

ALTER TABLE orders ADD COLUMN IF NOT EXISTS provider_transaction_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS provider_customer_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS provider_subscription_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS provider_price_id TEXT;
CREATE INDEX IF NOT EXISTS orders_provider_txn_idx ON orders(provider, provider_transaction_id);

-- Backfill one subscription record per existing entitlement that
-- carries a provider subscription id, so old subscriptions stay
-- tracked and cancellable after an upgrade or account deletion.
INSERT INTO subscriptions
  (id, user_id, tenant_id, provider, provider_customer_id, provider_subscription_id,
   plan, entitlement_plan, status, current_period_end, cancel_at, created_at, updated_at)
SELECT 'sub_' || COALESCE(provider, 'unknown') || '_' || provider_subscription_id,
       user_id, tenant_id, COALESCE(provider, 'unknown'), provider_customer_id,
       provider_subscription_id, plan, plan, status, current_period_end, cancel_at,
       updated_at, updated_at
FROM entitlements
WHERE provider_subscription_id IS NOT NULL AND plan IN ('pro', 'agency')
ON CONFLICT (provider, provider_subscription_id) DO NOTHING;
COMMIT;
