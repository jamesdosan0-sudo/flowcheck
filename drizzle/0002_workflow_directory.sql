DROP TABLE IF EXISTS entry_details;
--> statement-breakpoint
DROP TABLE IF EXISTS entries;
--> statement-breakpoint
CREATE TABLE workflows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  author TEXT,
  views INTEGER,
  price REAL,
  purchase_url TEXT,
  source_url TEXT NOT NULL,
  download_url TEXT,
  nodes_json TEXT NOT NULL DEFAULT '[]',
  nodes_text TEXT NOT NULL DEFAULT '',
  node_count INTEGER,
  industries TEXT NOT NULL DEFAULT '',
  source_category TEXT,
  created_at INTEGER,
  search_text TEXT NOT NULL DEFAULT '',
  also_in_json TEXT NOT NULL DEFAULT '[]'
);
--> statement-breakpoint
CREATE UNIQUE INDEX workflows_source_id ON workflows (source, source_id);
--> statement-breakpoint
CREATE INDEX workflows_views ON workflows (views);
--> statement-breakpoint
CREATE INDEX workflows_created ON workflows (created_at);
--> statement-breakpoint
CREATE TABLE source_status (
  source TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  repo_url TEXT NOT NULL,
  license TEXT,
  indexed_count INTEGER NOT NULL DEFAULT 0,
  fetched_count INTEGER NOT NULL DEFAULT 0,
  reported_count INTEGER,
  duplicates_skipped INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  last_success_at INTEGER,
  last_attempt_at INTEGER,
  error TEXT
);
--> statement-breakpoint
CREATE TABLE kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
