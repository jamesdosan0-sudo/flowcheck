-- SaaS audit fix: tenant/workspace isolation, roles, encrypted
-- credential vault rows, tenant-scoped workflows/runs/billing and a
-- transactional engine outbox. Apply after 0004. Postgres (Neon).
-- Every customer-owned row carries tenant_id and every application
-- query filters by it after a membership check, so one workspace can
-- never read or act on another workspace's rows by guessing an id.
-- Timestamps are epoch milliseconds (BIGINT), as before.

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  personal INTEGER NOT NULL DEFAULT 1,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS tenants_owner_idx ON tenants(owner_user_id);

-- role: owner | admin | member | viewer (enforced in application code
-- on every workspace API call, the database stores the grant).
CREATE TABLE IF NOT EXISTS tenant_members (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  created_at BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, user_id)
);
CREATE INDEX IF NOT EXISTS tenant_members_user_idx ON tenant_members(user_id);

CREATE TABLE IF NOT EXISTS customer_workflows (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_by TEXT NOT NULL,
  name TEXT NOT NULL,
  definition TEXT NOT NULL,
  folder TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'blank',
  archived INTEGER NOT NULL DEFAULT 0,
  paused INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS customer_workflows_tenant_idx
  ON customer_workflows(tenant_id, updated_at);

CREATE TABLE IF NOT EXISTS workflow_runs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  workflow_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  detail TEXT,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  UNIQUE (tenant_id, workflow_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS workflow_runs_tenant_idx
  ON workflow_runs(tenant_id, created_at);

-- Encrypted integration credentials. ciphertext is AES-256-GCM
-- (server/src/vault.ts) bound to tenant+provider, plaintext secrets
-- are never stored. One row per provider per workspace.
CREATE TABLE IF NOT EXISTS integration_credentials (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  label TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  key_id TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, provider)
);

-- Transactional engine outbox for the SaaS worker (multi-replica
-- safe claim via ON CONFLICT / conditional UPDATE). The engine-only
-- package's file store remains single-process dev storage.
CREATE TABLE IF NOT EXISTS engine_outbox (
  tenant_id TEXT NOT NULL,
  outbox_key TEXT NOT NULL,
  run_key TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'intent',
  payload TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, outbox_key)
);
CREATE INDEX IF NOT EXISTS engine_outbox_tenant_idx
  ON engine_outbox(tenant_id, status, created_at);

CREATE TABLE IF NOT EXISTS engine_runs (
  tenant_id TEXT NOT NULL,
  run_key TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  payload TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, run_key)
);

-- Billing and saved rows become tenant-scoped too.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tenant_id TEXT;
ALTER TABLE entitlements ADD COLUMN IF NOT EXISTS tenant_id TEXT;
ALTER TABLE saved_workflows ADD COLUMN IF NOT EXISTS tenant_id TEXT;
CREATE INDEX IF NOT EXISTS orders_tenant_idx ON orders(tenant_id);

-- Backfill: every existing user gets a personal workspace
-- (deterministic id ten_<user id>, same rule as application code)
-- and becomes its owner. Existing orders/saved rows join it.
INSERT INTO tenants (id, name, owner_user_id, personal, created_at)
  SELECT 'ten_' || id, email, id, 1, created_at FROM users
  ON CONFLICT (id) DO NOTHING;
INSERT INTO tenant_members (tenant_id, user_id, email, role, created_at)
  SELECT 'ten_' || id, id, email, 'owner', created_at FROM users
  ON CONFLICT (tenant_id, user_id) DO NOTHING;
UPDATE orders SET tenant_id = 'ten_' || user_id WHERE tenant_id IS NULL;
UPDATE entitlements SET tenant_id = 'ten_' || user_id WHERE tenant_id IS NULL;
UPDATE saved_workflows SET tenant_id = 'ten_' || REPLACE(owner_key, 'user:', '')
  WHERE tenant_id IS NULL AND owner_key LIKE 'user:%';
