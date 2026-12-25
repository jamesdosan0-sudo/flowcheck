/* Restore a standalone database backup made by scripts/backup.ts.
   Overnight QA 25 Dec: this was a bare file copy, so restoring a
   corrupt or wrong file silently bricked the database. Now the
   backup must be a real SQLite file, pass integrity_check and
   contain the FlowCheck tables; the current database is kept as
   <dest>.pre-restore so a bad restore can be undone. Stop the
   server before restoring.

   Usage: bun run scripts/restore.ts <backup.db> */
import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, readFileSync } from "node:fs";

const backup = process.argv[2];
const dest = process.env.DATABASE_PATH ?? new URL("../flowcheck.db", import.meta.url).pathname;
if (!backup || !existsSync(backup)) {
  console.error("usage: bun run scripts/restore.ts <backup.db>");
  process.exit(1);
}
const header = readFileSync(backup).subarray(0, 16).toString("utf8");
if (!header.startsWith("SQLite format 3")) {
  console.error(`${backup} is not a SQLite database file; refusing to restore.`);
  process.exit(1);
}
try {
  const db = new Database(backup, { readonly: true });
  const integrity = db.query("PRAGMA integrity_check").get() as { integrity_check?: string } | null;
  if (integrity?.integrity_check !== "ok") {
    console.error(`Backup failed its integrity check (${integrity?.integrity_check ?? "unknown"}); refusing to restore.`);
    process.exit(1);
  }
  const tables = new Set(
    (db.query("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[])
      .map((r) => r.name));
  db.close();
  for (const required of ["users", "sessions", "submissions"]) {
    if (!tables.has(required)) {
      console.error(`Backup is missing the ${required} table; it does not look like a FlowCheck database. Refusing to restore.`);
      process.exit(1);
    }
  }
} catch (e) {
  console.error(`Backup could not be opened as a database (${e instanceof Error ? e.message : "unknown error"}); refusing to restore.`);
  process.exit(1);
}
if (existsSync(dest)) copyFileSync(dest, `${dest}.pre-restore`);
copyFileSync(backup, dest);
console.log("restored", backup, "->", dest, "(restart the server; previous database kept at", `${dest}.pre-restore)`);
