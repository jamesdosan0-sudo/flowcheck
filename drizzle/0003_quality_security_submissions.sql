ALTER TABLE workflows ADD COLUMN quality INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE workflows ADD COLUMN quality_json TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE workflows ADD COLUMN security TEXT NOT NULL DEFAULT 'caution';
--> statement-breakpoint
ALTER TABLE workflows ADD COLUMN security_json TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE workflows ADD COLUMN complexity TEXT NOT NULL DEFAULT 'medium';
--> statement-breakpoint
ALTER TABLE workflows ADD COLUMN trigger_type TEXT NOT NULL DEFAULT 'unknown';
--> statement-breakpoint
ALTER TABLE workflows ADD COLUMN setup_minutes INTEGER NOT NULL DEFAULT 30;
--> statement-breakpoint
CREATE TABLE submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT,
  note TEXT,
  workflow_id INTEGER,
  created_at INTEGER NOT NULL
);
