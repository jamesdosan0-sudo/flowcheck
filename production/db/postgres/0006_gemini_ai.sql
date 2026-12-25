-- Both product + optional Gemini AI helper (v0.6.0). Apply after 0005.
-- Blueprint library and hosted engine already share one workspace
-- (0005). This adds per-workspace AI settings and usage metering.
-- The Gemini key itself is never stored here: a workspace BYOK key
-- lives encrypted in integration_credentials (provider 'gemini'),
-- and the platform key lives only in the server environment
-- (GEMINI_API_KEY). AI is opt-in per workspace, with a separate
-- free-tier privacy acknowledgement. Timestamps are epoch ms.

CREATE TABLE IF NOT EXISTS ai_settings (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0,
  free_tier_acknowledged INTEGER NOT NULL DEFAULT 0,
  redact_pii INTEGER NOT NULL DEFAULT 1,
  model TEXT NOT NULL DEFAULT 'gemini-flash-lite-latest',
  updated_at BIGINT NOT NULL
);

-- One row per AI assist call (Gemini, cached, or rules fallback).
-- Labels and token counts only: no prompt, no customer content, no key.
CREATE TABLE IF NOT EXISTS ai_usage (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  task TEXT NOT NULL,
  source TEXT NOT NULL,
  model TEXT,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  cached INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_usage_tenant_idx
  ON ai_usage(tenant_id, created_at);

-- Saved blueprint definitions, so a library workflow added to My
-- Flows carries its steps into the workspace for testing/running.
ALTER TABLE saved_workflows ADD COLUMN IF NOT EXISTS definition TEXT;
ALTER TABLE saved_workflows ADD COLUMN IF NOT EXISTS source TEXT;
