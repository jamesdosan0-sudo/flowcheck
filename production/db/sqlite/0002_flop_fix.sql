-- Flop-fix: founding intent fields, metric events, saved workflows.
-- Apply after 0001_init.sql. SQLite/Turso dialect.
ALTER TABLE submissions ADD COLUMN use_case TEXT;
ALTER TABLE submissions ADD COLUMN industry TEXT;
ALTER TABLE submissions ADD COLUMN pain TEXT;
ALTER TABLE submissions ADD COLUMN willingness TEXT;
ALTER TABLE submissions ADD COLUMN preferred_plan TEXT;
ALTER TABLE submissions ADD COLUMN category TEXT;
CREATE TABLE IF NOT EXISTS metric_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  anon_id TEXT,
  props TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS metric_events_name_idx ON metric_events(name, created_at);
CREATE TABLE IF NOT EXISTS saved_workflows (
  id TEXT PRIMARY KEY,
  owner_key TEXT NOT NULL,
  workflow_ref TEXT NOT NULL,
  title TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS saved_workflows_owner_ref_idx ON saved_workflows(owner_key, workflow_ref);
