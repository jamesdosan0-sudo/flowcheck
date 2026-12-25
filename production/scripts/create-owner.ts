/* Create the owner account in the production database from the command
   line. The owner email cannot sign up through the public form.
   Usage (with production env vars set):
     OWNER_EMAIL=you@example.com OWNER_PASSWORD='long password' bun production/scripts/create-owner.ts
   Refuses if the account already exists. */
import { createUser } from "../lib/accounts.js";
import { getDb, nowMs } from "../lib/db.js";

const email = (process.env.OWNER_EMAIL ?? "").trim().toLowerCase();
const password = process.env.OWNER_PASSWORD ?? "";
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error("Set OWNER_EMAIL to the owner email address.");
  process.exit(1);
}
if (password.length < 12 || password.length > 128) {
  console.error("Set OWNER_PASSWORD to a password of 12 to 128 characters.");
  process.exit(1);
}
const db = getDb();
const existing = await db.one("SELECT id FROM users WHERE email = ?", [email]);
if (existing) {
  console.error("Owner account already exists. Nothing changed.");
  process.exit(1);
}
const user = await createUser(db, email, password);
await db.query(
  "UPDATE entitlements SET plan = 'lifetime', status = 'active', updated_at = ? WHERE user_id = ?",
  [nowMs(), user.id],
);
console.log(`Owner account created for ${email}. Log in through the normal login page.`);
