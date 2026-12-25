/* Restore an engine store backup made by scripts/backup.ts.
   Verifies every file against the SHA-256 manifest first; a
   mismatch refuses the restore. Refuses to overwrite an existing
   store unless --force is given. Stop the engine before restoring.

   Usage: bun scripts/restore.ts <backupDir> [storePath] [--force] */

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export function restoreEngineStore(backupDir: string, storePath: string, force = false): { files: string[] } {
  const manifestPath = join(backupDir, "manifest.json");
  if (!existsSync(manifestPath))
    throw new Error(`No manifest.json in ${backupDir}. This does not look like an engine backup; refusing to restore.`);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    store?: string; files?: Record<string, string>;
  };
  const entries = Object.entries(manifest.files ?? {});
  if (!entries.length) throw new Error("Backup manifest lists no files; refusing to restore.");
  for (const [name, expected] of entries) {
    const file = join(backupDir, name);
    if (!existsSync(file)) throw new Error(`Backup file ${name} is missing; refusing to restore.`);
    const actual = createHash("sha256").update(readFileSync(file)).digest("hex");
    if (actual !== expected)
      throw new Error(`Backup file ${name} does not match its SHA-256 manifest entry. It is damaged or was changed; refusing to restore.`);
  }
  if (!force && (existsSync(storePath) || existsSync(`${storePath}.log`)))
    throw new Error(
      `An engine store already exists at ${storePath}. Stop the engine, back it up, then re-run with --force to replace it.`);
  mkdirSync(dirname(storePath), { recursive: true });
  const files: string[] = [];
  for (const [name] of entries) {
    const dest = name.endsWith(".log") ? `${storePath}.log` : storePath;
    copyFileSync(join(backupDir, name), dest);
    files.push(name);
  }
  return { files };
}

const isMain = typeof Bun !== "undefined"
  ? import.meta.main
  : Boolean(process.argv[1] && /restore\.(ts|js|mjs)$/.test(process.argv[1]));
if (isMain) {
  const args = process.argv.slice(2).filter((a) => a !== "--force");
  const force = process.argv.includes("--force");
  const backupDir = args[0];
  const storePath = args[1] ?? process.env.FC_ENGINE_STORE ?? "./data/engine-store.json";
  if (!backupDir) {
    console.error("usage: bun scripts/restore.ts <backupDir> [storePath] [--force]");
    process.exit(1);
  }
  try {
    const { files } = restoreEngineStore(backupDir, storePath, force);
    console.log(`Engine store restored from ${backupDir} to ${storePath} (${files.join(", ")}). Start the engine to verify /health/ready.`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
