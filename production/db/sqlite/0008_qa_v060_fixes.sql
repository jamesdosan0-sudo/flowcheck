-- v0.6.0 deep QA fixes. Apply after 0007. sqlite dialect.
-- SQLite INTEGER is already 64-bit, so epoch-millisecond columns
-- need no type change here. This migration only adds the
-- payment-grant markers and the approval assignee so both
-- dialects carry the same schema. No semicolons in comments.

ALTER TABLE orders ADD COLUMN granted_at INTEGER;
ALTER TABLE orders ADD COLUMN founding_settled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE workflow_runs ADD COLUMN approval_assignee TEXT;
