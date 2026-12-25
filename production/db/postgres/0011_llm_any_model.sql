-- v0.7.0 Use with any LLM: per-tenant API keys (hashed, scoped,
-- rate-limited, workflow-allowlisted), LLM provider settings
-- (model/base URL/fallback order, the BYOK key itself lives
-- encrypted in integration_credentials as provider 'llm:<id>'),
-- and an invocation log for audit + quotas. No secret is stored
-- in any of these tables: key_hash is SHA-256 of the full key,
-- which is shown to the owner exactly once at creation.
CREATE TABLE IF NOT EXISTS llm_api_keys (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  created_by TEXT NOT NULL,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL,
  workflow_ids TEXT,
  rate_limit_per_hour INTEGER NOT NULL DEFAULT 60,
  approval_required INTEGER NOT NULL DEFAULT 1,
  expires_at INTEGER,
  last_used_at INTEGER,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS llm_api_keys_tenant_idx
  ON llm_api_keys(tenant_id, created_at);
CREATE TABLE IF NOT EXISTS llm_provider_settings (
  tenant_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  base_url TEXT NOT NULL DEFAULT '',
  fallback_order INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, provider)
);
CREATE TABLE IF NOT EXISTS llm_api_calls (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  key_id TEXT,
  workflow_id TEXT,
  action TEXT NOT NULL,
  status TEXT NOT NULL,
  detail TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS llm_api_calls_tenant_idx
  ON llm_api_calls(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS llm_api_calls_key_idx
  ON llm_api_calls(key_id, created_at);
