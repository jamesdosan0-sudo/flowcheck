import { Database } from "bun:sqlite";
const src = process.env.DATABASE_PATH ?? new URL("../flowcheck.db", import.meta.url).pathname;
const dest = process.argv[2] ?? `flowcheck-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.db`;
const db = new Database(src, { readonly: true });
db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
console.log("backup written:", dest);
