-- A to Z launch fixes. Apply after 0006. postgres dialect.
-- Durable dispatch jobs, audit, account tokens, invites, suppressions,
-- migration ledger, milestones and connector health. No semicolons in comments.

CREATE TABLE IF NOT EXISTS dispatch_jobs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workflow_id TEXT,
  run_id TEXT,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  available_at INTEGER NOT NULL,
  lease_owner TEXT,
  lease_expires_at INTEGER,
  heartbeat_at INTEGER,
  last_error TEXT,
  idempotency_key TEXT NOT NULL,
  correlation_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS dispatch_jobs_claim_idx ON dispatch_jobs(status, available_at, lease_expires_at);
CREATE INDEX IF NOT EXISTS dispatch_jobs_tenant_idx ON dispatch_jobs(tenant_id, created_at);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT,
  user_id TEXT,
  event TEXT NOT NULL,
  resource TEXT,
  detail TEXT,
  correlation_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_events_tenant_idx ON audit_events(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS audit_events_correlation_idx ON audit_events(correlation_id);

CREATE TABLE IF NOT EXISTS account_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  purpose TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  payload TEXT,
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS account_tokens_user_idx ON account_tokens(user_id, purpose, expires_at);

CREATE TABLE IF NOT EXISTS email_suppressions (
  email TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS workspace_invites (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending',
  expires_at INTEGER NOT NULL,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  accepted_at INTEGER
);
CREATE INDEX IF NOT EXISTS workspace_invites_tenant_idx ON workspace_invites(tenant_id, status, expires_at);

CREATE TABLE IF NOT EXISTS migration_ledger (
  version TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  checksum TEXT,
  applied_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS analytics_milestones (
  id TEXT PRIMARY KEY,
  tenant_id TEXT,
  user_id TEXT,
  milestone TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, milestone)
);
CREATE INDEX IF NOT EXISTS analytics_milestones_idx ON analytics_milestones(milestone, created_at);

CREATE TABLE IF NOT EXISTS connector_health (
  tenant_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  status TEXT NOT NULL,
  detail TEXT,
  checked_at INTEGER NOT NULL,
  expires_at INTEGER,
  PRIMARY KEY (tenant_id, provider)
);

CREATE TABLE IF NOT EXISTS message_suppressions (
  tenant_id TEXT NOT NULL,
  recipient TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'any',
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, recipient, channel)
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at INTEGER;
ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at INTEGER;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS user_agent TEXT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS ip_hash TEXT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_seen_at INTEGER;
ALTER TABLE webhook_events ADD COLUMN IF NOT EXISTS state TEXT;
ALTER TABLE webhook_events ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE webhook_events ADD COLUMN IF NOT EXISTS last_error TEXT;
ALTER TABLE webhook_events ADD COLUMN IF NOT EXISTS occurred_at INTEGER;
ALTER TABLE webhook_events ADD COLUMN IF NOT EXISTS next_retry_at INTEGER;
ALTER TABLE webhook_events ADD COLUMN IF NOT EXISTS received_at INTEGER;
ALTER TABLE webhook_events ADD COLUMN IF NOT EXISTS verified_at INTEGER;
ALTER TABLE webhook_events ADD COLUMN IF NOT EXISTS applied_at INTEGER;
ALTER TABLE entitlements ADD COLUMN IF NOT EXISTS provider_event_at INTEGER;
ALTER TABLE customer_workflows ADD COLUMN IF NOT EXISTS definition_version INTEGER NOT NULL DEFAULT 2;
ALTER TABLE workflow_runs ADD COLUMN IF NOT EXISTS queued_at INTEGER;
ALTER TABLE workflow_runs ADD COLUMN IF NOT EXISTS started_at INTEGER;
ALTER TABLE workflow_runs ADD COLUMN IF NOT EXISTS finished_at INTEGER;
CREATE INDEX IF NOT EXISTS webhook_events_state_idx ON webhook_events(state, next_retry_at);
CREATE INDEX IF NOT EXISTS workflow_runs_status_idx ON workflow_runs(tenant_id, status, created_at);
