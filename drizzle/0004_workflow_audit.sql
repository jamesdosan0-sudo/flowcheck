ALTER TABLE workflows ADD COLUMN audit_tier TEXT NOT NULL DEFAULT 'pending';
--> statement-breakpoint
ALTER TABLE workflows ADD COLUMN audit_class TEXT NOT NULL DEFAULT 'cannot-verify';
--> statement-breakpoint
ALTER TABLE workflows ADD COLUMN audit_json TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE workflows ADD COLUMN audit_checked_at INTEGER;
--> statement-breakpoint
CREATE TABLE audit_cache (
  key TEXT PRIMARY KEY,
  tier TEXT NOT NULL,
  class TEXT NOT NULL,
  reasons_json TEXT NOT NULL DEFAULT '[]',
  checked_at INTEGER NOT NULL
);
