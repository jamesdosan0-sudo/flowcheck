/* Back up the engine file store (snapshot + append log) with a
   SHA-256 manifest, so a restore can verify integrity before it
   touches anything.

   Usage: bun scripts/backup.ts [storePath] [backupDir]
   Defaults: FC_ENGINE_STORE or ./data/engine-store.json, and
   ./backups/engine-<timestamp>/.

   Stop the engine first, or back up during a quiet moment: the
   snapshot and log must belong to the same moment. The SaaS
   database (Neon/Postgres) is backed up separately with
   point-in-time restore / pg_dump; see production/README.md. */

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

export function backupEngineStore(storePath: string, backupDir: string): { files: string[] } {
  const snapshot = storePath;
  const log = `${storePath}.log`;
  if (!existsSync(snapshot) && !existsSync(log))
    throw new Error(`No engine store found at ${storePath}. Nothing to back up.`);
  mkdirSync(backupDir, { recursive: true });
  const manifest: { createdAt: string; store: string; files: Record<string, string> } = {
    createdAt: new Date().toISOString(),
    store: basename(storePath),
    files: {},
  };
  const files: string[] = [];
  for (const src of [snapshot, log]) {
    if (!existsSync(src)) continue;
    const name = basename(src);
    const dest = join(backupDir, name);
    copyFileSync(src, dest);
    manifest.files[name] = createHash("sha256").update(readFileSync(dest)).digest("hex");
    files.push(name);
  }
  writeFileSync(join(backupDir, "manifest.json"), JSON.stringify(manifest, null, 2));
  return { files };
}

const isMain = typeof Bun !== "undefined"
  ? import.meta.main
  : Boolean(process.argv[1] && /backup\.(ts|js|mjs)$/.test(process.argv[1]));
if (isMain) {
  const storePath = process.argv[2] ?? process.env.FC_ENGINE_STORE ?? "./data/engine-store.json";
  const backupDir = process.argv[3] ??
    join("./backups", `engine-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  try {
    const { files } = backupEngineStore(storePath, backupDir);
    console.log(`Engine store backed up to ${backupDir} (${files.join(", ")} + manifest.json).`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
