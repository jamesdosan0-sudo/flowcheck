-- Deep QA 24 Dec: monotonic founding numbers (a released reservation must
-- never cause a later buyer to reuse a number) and waitlist dedupe.
-- Before applying to an existing database, delete duplicate waitlist rows
-- per email (keep the earliest) or the unique index creation will fail.
ALTER TABLE founding_counter ADD COLUMN IF NOT EXISTS next_number INTEGER NOT NULL DEFAULT 1;
UPDATE founding_counter SET next_number = claimed + reserved + 1 WHERE id = 1;
CREATE UNIQUE INDEX IF NOT EXISTS submissions_waitlist_email_idx
  ON submissions(url) WHERE kind = 'waitlist';
