CREATE INDEX IF NOT EXISTS idx_workflows_views ON workflows (views);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_workflows_created ON workflows (created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_workflows_quality ON workflows (quality);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_workflows_audit_tier ON workflows (audit_tier);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_workflows_audit_class ON workflows (audit_class);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_workflows_source ON workflows (source);
