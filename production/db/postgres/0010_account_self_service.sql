-- v0.6.3 account self-service: editable display name and the
-- session IP shown back to the account owner in Account settings
-- (device / IP / signed-in / last-active session list). The hashed
-- IP (ip_hash, 0007) stays for abuse checks. ip_address is the
-- owner's own sign-in address, deleted with the session/account.
ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name TEXT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS ip_address TEXT;
CREATE INDEX IF NOT EXISTS account_tokens_change_idx
  ON account_tokens(user_id, purpose, used, expires_at);
