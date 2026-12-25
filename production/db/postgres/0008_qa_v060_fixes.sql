-- v0.6.0 deep QA fixes. Apply after 0007. postgres dialect.
-- 0007 stored epoch-millisecond times in 32-bit INTEGER columns.
-- Current epoch-ms values overflow int4, which broke paid webhooks,
-- email verification, audit, sessions and milestones on Postgres.
-- Every timestamp column below becomes BIGINT. Also adds the
-- payment-grant markers and the approval assignee used by the
-- atomic-claim and retry-grant fixes. No semicolons in comments.

BEGIN;
ALTER TABLE account_tokens ALTER COLUMN created_at TYPE BIGINT;
ALTER TABLE account_tokens ALTER COLUMN expires_at TYPE BIGINT;
ALTER TABLE analytics_milestones ALTER COLUMN created_at TYPE BIGINT;
ALTER TABLE audit_events ALTER COLUMN created_at TYPE BIGINT;
ALTER TABLE connector_health ALTER COLUMN checked_at TYPE BIGINT;
ALTER TABLE connector_health ALTER COLUMN expires_at TYPE BIGINT;
ALTER TABLE dispatch_jobs ALTER COLUMN available_at TYPE BIGINT;
ALTER TABLE dispatch_jobs ALTER COLUMN created_at TYPE BIGINT;
ALTER TABLE dispatch_jobs ALTER COLUMN heartbeat_at TYPE BIGINT;
ALTER TABLE dispatch_jobs ALTER COLUMN lease_expires_at TYPE BIGINT;
ALTER TABLE dispatch_jobs ALTER COLUMN updated_at TYPE BIGINT;
ALTER TABLE email_suppressions ALTER COLUMN created_at TYPE BIGINT;
ALTER TABLE entitlements ALTER COLUMN provider_event_at TYPE BIGINT;
ALTER TABLE message_suppressions ALTER COLUMN created_at TYPE BIGINT;
ALTER TABLE migration_ledger ALTER COLUMN applied_at TYPE BIGINT;
ALTER TABLE sessions ALTER COLUMN last_seen_at TYPE BIGINT;
ALTER TABLE users ALTER COLUMN deleted_at TYPE BIGINT;
ALTER TABLE users ALTER COLUMN email_verified_at TYPE BIGINT;
ALTER TABLE webhook_events ALTER COLUMN applied_at TYPE BIGINT;
ALTER TABLE webhook_events ALTER COLUMN next_retry_at TYPE BIGINT;
ALTER TABLE webhook_events ALTER COLUMN occurred_at TYPE BIGINT;
ALTER TABLE webhook_events ALTER COLUMN received_at TYPE BIGINT;
ALTER TABLE webhook_events ALTER COLUMN verified_at TYPE BIGINT;
ALTER TABLE workflow_runs ALTER COLUMN finished_at TYPE BIGINT;
ALTER TABLE workflow_runs ALTER COLUMN queued_at TYPE BIGINT;
ALTER TABLE workflow_runs ALTER COLUMN started_at TYPE BIGINT;
ALTER TABLE workspace_invites ALTER COLUMN accepted_at TYPE BIGINT;
ALTER TABLE workspace_invites ALTER COLUMN created_at TYPE BIGINT;
ALTER TABLE workspace_invites ALTER COLUMN expires_at TYPE BIGINT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS granted_at BIGINT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS founding_settled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE workflow_runs ADD COLUMN IF NOT EXISTS approval_assignee TEXT;
COMMIT;
