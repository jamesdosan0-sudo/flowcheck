/* Create the owner account from the server command line. The owner email
   cannot sign up through the public form, so a stranger cannot take it.
   Usage: OWNER_EMAIL=you@example.com OWNER_PASSWORD='long password' bun run scripts/create-owner.ts
   Run from standalone/. Refuses if the account already exists. */
import { Database } from "bun:sqlite";
import { randomBytes, scryptSync } from "node:crypto";
import { isAbsolute, join } from "node:path";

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
const dbPath = process.env.DATABASE_PATH
  ? (isAbsolute(process.env.DATABASE_PATH) ? process.env.DATABASE_PATH : join(import.meta.dir, "..", process.env.DATABASE_PATH))
  : join(import.meta.dir, "..", "flowcheck.db");
const db = new Database(dbPath, { create: true });
db.exec(`CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, failed_logins INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS entitlements (user_id INTEGER PRIMARY KEY, plan TEXT NOT NULL DEFAULT 'free', included_agent TEXT, founding_number INTEGER, status TEXT NOT NULL DEFAULT 'active', updated_at INTEGER NOT NULL);`);
const existing = db.query("SELECT id FROM users WHERE email=?").get(email);
if (existing) {
  console.error("Owner account already exists. Nothing changed. Use password reset if you are locked out.");
  process.exit(1);
}
const salt = randomBytes(16).toString("hex");
const hash = `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
const info = db.query("INSERT INTO users (email, password_hash, created_at) VALUES (?,?,?)")
  .run(email, hash, Date.now());
db.query("INSERT INTO entitlements (user_id, plan, status, updated_at) VALUES (?,'lifetime','active',?)")
  .run(Number(info.lastInsertRowid), Date.now());
console.log(`Owner account created for ${email}. Log in through the normal login page.`);
