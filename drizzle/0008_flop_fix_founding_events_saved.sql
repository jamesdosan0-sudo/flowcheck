ALTER TABLE submissions ADD COLUMN use_case TEXT;
--> statement-breakpoint
ALTER TABLE submissions ADD COLUMN industry TEXT;
--> statement-breakpoint
ALTER TABLE submissions ADD COLUMN pain TEXT;
--> statement-breakpoint
ALTER TABLE submissions ADD COLUMN willingness TEXT;
--> statement-breakpoint
ALTER TABLE submissions ADD COLUMN preferred_plan TEXT;
--> statement-breakpoint
ALTER TABLE submissions ADD COLUMN category TEXT;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS metric_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  anon_id TEXT,
  props TEXT,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS metric_events_name_idx ON metric_events(name, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS saved_workflows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_key TEXT NOT NULL,
  workflow_ref TEXT NOT NULL,
  title TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS saved_workflows_owner_ref_idx ON saved_workflows(owner_key, workflow_ref);
