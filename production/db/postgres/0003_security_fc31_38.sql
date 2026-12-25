-- FC-31..FC-38 security hardening. Apply after 0002_flop_fix.sql.
-- Postgres dialect (Neon primary).

-- FC-35: founding places reserved by a pending checkout, counted
-- alongside paid places so concurrent checkouts cannot oversell $150.
ALTER TABLE founding_counter ADD COLUMN reserved INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN founding_number INTEGER;
ALTER TABLE orders ADD COLUMN reserved_until BIGINT;
CREATE UNIQUE INDEX IF NOT EXISTS orders_founding_idx
  ON orders(founding_number) WHERE founding_number IS NOT NULL AND status IN ('pending', 'paid');
-- One pending order per account+plan: one account cannot reserve many
-- founding places. Expire duplicate pending orders before applying if
-- this index creation fails on an existing database.
CREATE UNIQUE INDEX IF NOT EXISTS orders_one_pending_idx
  ON orders(user_id, plan) WHERE status = 'pending';

-- FC-37: webhook claim state. 'processing' claims left by a crashed
-- handler are reclaimable after 5 minutes. 'processed' is terminal.
ALTER TABLE webhook_events ADD COLUMN status TEXT NOT NULL DEFAULT 'processed';

-- FC-34: rate-limit retention cleanup scans by window start.
CREATE INDEX IF NOT EXISTS rate_limits_window_idx ON rate_limits(window_start);
