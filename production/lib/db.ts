/* External database abstraction for Vercel. Production persistence is
   Neon/Postgres (primary) or Turso/libSQL (option), both over HTTPS so
   serverless functions need no native driver and no connection pool.
   Local SQLite exists for local/test mode only and is refused on a
   production deploy (see config.dbProductionSafe). One SQL dialect is
   written with ? placeholders and epoch-ms BIGINT timestamps so the same
   queries run on all three. */

import { config, dbProductionSafe } from "./config.js";

export type Row = Record<string, unknown>;
export type Db = {
  provider: string;
  query(sql: string, params?: unknown[]): Promise<Row[]>;
  one(sql: string, params?: unknown[]): Promise<Row | null>;
  exec(sql: string): Promise<void>;
};

function toPostgres(sql: string): string {
  let n = 0;
  return sql.replace(/\?/g, () => `$${++n}`);
}

async function neonQuery(sql: string, params: unknown[]): Promise<Row[]> {
  const url = new URL(config.databaseUrl);
  const res = await fetch(`https://${url.host}/sql`, {
    method: "POST",
    headers: { "content-type": "application/json", "Neon-Connection-String": config.databaseUrl },
    body: JSON.stringify({ query: toPostgres(sql), params }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Database query failed (${res.status}).`);
  const data = (await res.json()) as { rows?: Row[] };
  return data.rows ?? [];
}

function tursoArg(v: unknown): { type: string; value?: string } {
  if (v === null || v === undefined) return { type: "null" };
  if (typeof v === "number") return Number.isInteger(v) ? { type: "integer", value: String(v) } : { type: "float", value: String(v) };
  return { type: "text", value: String(v) };
}

async function tursoQuery(sql: string, params: unknown[]): Promise<Row[]> {
  const base = config.tursoUrl.replace(/^libsql:\/\//, "https://").replace(/\/$/, "");
  const res = await fetch(`${base}/v2/pipeline`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${config.tursoToken}` },
    body: JSON.stringify({
      requests: [
        { type: "execute", stmt: { sql, args: params.map(tursoArg) } },
        { type: "close" },
      ],
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Database query failed (${res.status}).`);
  return parseTursoPipeline(await res.json());
}

/* Turso pipeline errors arrive inside a 200 response as
   results[0].type === "error" (e.g. a missing table before migrations).
   They must throw, never read as an empty result: a silently ignored
   write could lose payment/entitlement records, and /health/ready
   would report ok on an unmigrated database (24 Dec deploy QA).
   Exported for the simulated-error regression test. */
export function parseTursoPipeline(data: unknown): Row[] {
  const results = (data as {
    results?: {
      type?: string;
      error?: { message?: string };
      response?: { result?: { cols: { name: string }[]; rows: { value: unknown }[][] } };
    }[];
  } | null)?.results;
  const first = results?.[0];
  if (!first) throw new Error("Database query failed (empty pipeline result).");
  if (first.type === "error")
    throw new Error(`Database query failed: ${first.error?.message ?? "unknown Turso error"}`);
  const result = first.response?.result;
  if (!result) throw new Error("Database query failed (missing pipeline result).");
  return result.rows.map((cells) => {
    const row: Row = {};
    result.cols.forEach((col, i) => { row[col.name] = cells[i]?.value ?? null; });
    return row;
  });
}

/* Local/test only. Dynamic import keeps bun:sqlite out of the Vercel
   Node bundle path; production deploys never select this provider. */
let sqliteDb: { query: (s: string) => { all: (...p: unknown[]) => Row[] }; exec: (s: string) => void } | null = null;
async function sqliteQuery(sql: string, params: unknown[]): Promise<Row[]> {
  if (!sqliteDb) {
    const spec = "bun:sqlite";
    const mod = (await import(/* @vite-ignore */ spec)) as {
      Database: new (path: string, opts: { create: boolean }) => NonNullable<typeof sqliteDb>;
    };
    sqliteDb = new mod.Database(config.sqlitePath, { create: true });
    sqliteDb.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");
  }
  return sqliteDb.query(sql).all(...params);
}

export function getDb(): Db {
  const provider = config.dbProvider;
  const run = async (sql: string, params: unknown[] = []): Promise<Row[]> => {
    if (!dbProductionSafe())
      throw new Error("Database is not configured for this deployment. Accounts are unavailable right now.");
    if (provider === "neon") return neonQuery(sql, params);
    if (provider === "turso") return tursoQuery(sql, params);
    if (provider === "sqlite-local") return sqliteQuery(sql, params);
    throw new Error("Database is not configured for this deployment. Accounts are unavailable right now.");
  };
  return {
    provider,
    query: run,
    async one(sql, params = []) { return (await run(sql, params))[0] ?? null; },
    async exec(sql) {
      for (const stmt of sql.split(";").map((s) => s.trim()).filter(Boolean)) await run(stmt);
    },
  };
}

export const nowMs = (): number => Date.now();
export const num = (v: unknown): number => (typeof v === "number" ? v : Number(v ?? 0));
export const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
