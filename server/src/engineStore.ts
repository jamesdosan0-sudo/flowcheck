/* Persistent file store for the FlowCheck engine server.
   Runs, send-outbox intents, due delays and registered workflows
   survive a restart, so queued work, waiting delays and unconfirmed
   sends are recovered instead of lost or blindly resent.

   Storage shape: an append-only JSON-lines log next to a snapshot
   file. Every put appends one line (and fsyncs it) instead of
   rewriting the whole history, so write cost stays flat as history
   grows: run 1,500 costs the same as run 1. Periodically the log is
   compacted into the snapshot (temp file + fsync + rename) and
   truncated. A half-written final log line (crash mid-append) is
   detected and truncated away before anything new is appended, so
   new records never land on a broken line and the next restart
   starts cleanly; a corrupt complete line anywhere else stops
   startup with a plain error and a quarantined copy. Retention
   trims only the oldest completed runs and their outbox entries
   during compaction; send/outbox records belonging to unfinished,
   failed, paused, waiting or unknown runs are never trimmed, even
   when that means staying over the size cap, because dropping them
   could lose work or resend a message on retry. Trimmed completed events are
   outside the idempotency window: a repeat delivery after retention
   is treated as a new event, which is why the default window is
   generous (10,000 runs / 30 days) and configurable.

   Honest limit: this is a single-process store. One engine server
   process may use a store file at a time. Multi-replica deployment
   needs a transactional database implementation of EngineStore
   (for example Postgres with row locks); do not point two servers at
   the same file. */

import {
  closeSync, copyFileSync, existsSync, fstatSync, fsyncSync, mkdirSync, openSync,
  readFileSync, renameSync, truncateSync, writeFileSync, writeSync,
} from "node:fs";
import { dirname } from "node:path";
import type { EngineStore, OutboxEntry, RunnerWorkflow, StoredRun } from "./runner.js";

type StoreData = {
  version: 1;
  runs: Record<string, StoredRun>;
  outbox: Record<string, OutboxEntry>;
  workflows: Record<string, RunnerWorkflow>;
};

type LogEntry =
  | { type: "run"; key: string; value: StoredRun }
  | { type: "outbox"; key: string; value: OutboxEntry }
  | { type: "workflow"; key: string; value: RunnerWorkflow }
  | { type: "deleteRun"; key: string }
  | { type: "deleteOutbox"; key: string };

export type FileEngineStoreOptions = {
  /** Completed runs kept. Older completed runs are trimmed at
      compaction. Default 10,000. */
  maxRuns?: number;
  /** Outbox entries kept. Only entries belonging to completed runs
      are ever trimmed; entries for unfinished/failed/paused/
      waiting/unknown runs (and intent/unknown entries) are kept
      even over this cap, so a retry can never resend someone whose
      send record was trimmed. Default 50,000. */
  maxOutboxEntries?: number;
  /** Completed runs older than this are trimmed at compaction.
      Default 30 days; 0 disables age trimming. */
  retentionMs?: number;
  /** Log lines between snapshot compactions. Default 10,000. */
  compactAfterLines?: number;
  /** Fsync every appended line (default true). Turning it off trades
      power-loss durability for speed; process restarts still recover. */
  fsync?: boolean;
  now?: () => number;
};

export type FileEngineStoreStats = {
  appends: number;
  compactions: number;
  snapshotWrites: number;
  logLines: number;
  runs: number;
  outbox: number;
  workflows: number;
  maxRuns: number;
  maxOutboxEntries: number;
  retentionMs: number;
  /** Half-written final log lines truncated away on startup. */
  tornLinesRepaired: number;
};

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const empty = (): StoreData => ({ version: 1, runs: {}, outbox: {}, workflows: {} });

export class FileEngineStore implements EngineStore {
  private data: StoreData;
  private readonly path: string;
  private readonly logPath: string;
  private logFd: number;
  private appends = 0;
  private compactions = 0;
  private snapshotWrites = 0;
  private logLines = 0;
  private tornLinesRepaired = 0;
  private readonly maxRuns: number;
  private readonly maxOutboxEntries: number;
  private readonly retentionMs: number;
  private readonly compactAfterLines: number;
  private readonly fsync: boolean;
  private readonly now: () => number;
  private closed = false;
  private writeFailed = false;

  constructor(path: string, opts: FileEngineStoreOptions = {}) {
    this.path = path;
    this.logPath = `${path}.log`;
    this.maxRuns = opts.maxRuns ?? 10_000;
    this.maxOutboxEntries = opts.maxOutboxEntries ?? 50_000;
    this.retentionMs = opts.retentionMs ?? 30 * 24 * 3600_000;
    this.compactAfterLines = opts.compactAfterLines ?? 10_000;
    if (!Number.isSafeInteger(this.maxRuns) || this.maxRuns < 1)
      throw new Error("maxRuns must be a positive safe integer.");
    if (!Number.isSafeInteger(this.maxOutboxEntries) || this.maxOutboxEntries < 1)
      throw new Error("maxOutboxEntries must be a positive safe integer.");
    if (!Number.isSafeInteger(this.compactAfterLines) || this.compactAfterLines < 1)
      throw new Error("compactAfterLines must be a positive safe integer.");
    if (!Number.isFinite(this.retentionMs) || this.retentionMs < 0)
      throw new Error("retentionMs must be a non-negative finite number.");
    this.fsync = opts.fsync ?? true;
    this.now = opts.now ?? (() => Date.now());
    mkdirSync(dirname(this.path), { recursive: true });

    if (!existsSync(path) && !existsSync(this.logPath)) {
      this.data = empty();
      this.writeSnapshot();
      writeFileSync(this.logPath, "");
      this.logFd = openSync(this.logPath, "a");
      if (this.fsync) fsyncSync(this.logFd);
      this.fsyncDir();
      return;
    }
    this.data = existsSync(path) ? this.readSnapshot() : empty();
    this.replayLog();
    if (!existsSync(this.logPath)) writeFileSync(this.logPath, "");
    this.logFd = openSync(this.logPath, "a");
  }

  /** Best-effort directory fsync so a rename/creation itself
      survives power loss where the platform supports it. */
  private fsyncDir(): void {
    if (!this.fsync) return;
    try {
      const fd = openSync(dirname(this.path), "r");
      try { fsyncSync(fd); } finally { closeSync(fd); }
    } catch { /* some platforms cannot fsync a directory */ }
  }

  private readSnapshot(): StoreData {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(this.path, "utf8"));
    } catch {
      throw new Error(
        `Engine store file ${this.path} is unreadable or corrupt. Restore it from backup; refusing to start with an empty store because that could resend messages.`);
    }
    const candidate = parsed as Partial<StoreData>;
    if (candidate.version !== 1 || !candidate.runs || !candidate.outbox || !candidate.workflows)
      throw new Error(
        `Engine store file ${this.path} has an unknown format. Restore it from backup; refusing to start with an empty store because that could resend messages.`);
    return candidate as StoreData;
  }

  private static isLogEntry(value: unknown): value is LogEntry {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const entry = value as Record<string, unknown>;
    if (typeof entry.key !== "string" || !entry.key) return false;
    if (entry.type === "deleteRun" || entry.type === "deleteOutbox") return true;
    if (entry.type !== "run" && entry.type !== "outbox" && entry.type !== "workflow")
      return false;
    return Boolean(entry.value) && typeof entry.value === "object" &&
      !Array.isArray(entry.value);
  }

  /** Replay the append log, repairing a crash-torn tail.
      Every append writes one JSON line ending in "\n" and fsyncs
      before it is acknowledged, so:
      - A final segment with no trailing newline that does not parse
        is a half-written line from a crash mid-append, before that
        put was acknowledged (and before any connector call that
        depended on it). It is truncated off the file here, before
        anything new is appended, so new records never land on the
        broken line and poison the next restart.
      - A final segment that parses as a complete entry but lost
        its newline is kept (applying a recorded intent/sent record
        is the safe direction) and the newline is restored.
      - A corrupt complete line anywhere else is real corruption:
        the log is copied to a quarantine file and startup stops
        with a plain error, because guessing could resend. */
  private replayLog(): void {
    if (!existsSync(this.logPath)) return;
    const raw = readFileSync(this.logPath);
    if (!raw.length) return;
    const text = raw.toString("utf8");
    const endsWithNewline = text.endsWith("\n");
    const lines = text.split("\n");
    const completeLines = endsWithNewline ? lines.length - 1 : lines.length - 1;
    for (let index = 0; index < completeLines; index++) {
      const line = lines[index]!;
      if (!line.trim()) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        throw this.corruptLogError(index + 1);
      }
      if (!FileEngineStore.isLogEntry(parsed)) throw this.corruptLogError(index + 1);
      this.apply(parsed);
      this.logLines += 1;
    }
    if (endsWithNewline) return;
    const tail = lines[lines.length - 1] ?? "";
    if (!tail.trim()) {
      this.truncateLog(raw.lastIndexOf(0x0a) + 1);
      return;
    }
    let parsed: unknown = null;
    try { parsed = JSON.parse(tail); } catch { parsed = null; }
    if (FileEngineStore.isLogEntry(parsed)) {
      this.apply(parsed);
      this.logLines += 1;
      /* Restore the missing newline so the next append starts on a
         fresh line instead of extending this record. */
      const fd = openSync(this.logPath, "a");
      try {
        writeSync(fd, "\n");
        if (this.fsync) fsyncSync(fd);
      } finally { closeSync(fd); }
      this.tornLinesRepaired += 1;
      return;
    }
    /* Half-written final line: remove exactly the bytes after the
       last newline byte (byte offset, so multi-byte text and even a
       torn multi-byte character are safe) and fsync the truncation
       before any new append. */
    this.truncateLog(raw.lastIndexOf(0x0a) + 1);
    this.tornLinesRepaired += 1;
  }

  private truncateLog(keepBytes: number): void {
    truncateSync(this.logPath, keepBytes);
    if (this.fsync) {
      const fd = openSync(this.logPath, "r+");
      try { fsyncSync(fd); } finally { closeSync(fd); }
    }
    this.fsyncDir();
  }

  private corruptLogError(lineNumber: number): Error {
    let quarantine = "";
    try {
      quarantine = `${this.logPath}.corrupt-${new Date(this.now()).toISOString().replace(/[:.]/g, "-")}`;
      copyFileSync(this.logPath, quarantine);
    } catch { quarantine = ""; }
    return new Error(
      `Engine store log ${this.logPath} is corrupt at line ${lineNumber}. ` +
      (quarantine ? `A copy was quarantined at ${quarantine} for inspection. ` : "") +
      "Restore the store from backup; refusing to start because guessing could resend messages.");
  }

  private apply(entry: LogEntry): void {
    if (entry.type === "run") this.data.runs[entry.key] = entry.value;
    else if (entry.type === "outbox") this.data.outbox[entry.key] = entry.value;
    else if (entry.type === "workflow") this.data.workflows[entry.key] = entry.value;
    else if (entry.type === "deleteRun") delete this.data.runs[entry.key];
    else if (entry.type === "deleteOutbox") delete this.data.outbox[entry.key];
  }

  /** Append one entry. This is the only per-write disk operation:
      cost does not grow with history size. The whole line is
      written (looping over partial writes) and fsynced before the
      put is acknowledged; a crash mid-write leaves at most a torn
      final line, which replay truncates (see replayLog). */
  private append(entry: LogEntry): void {
    if (this.closed) throw new Error("Engine store is closed.");
    if (this.writeFailed) throw new Error("Engine store is unhealthy after a failed write; restart and recover it before writing again.");
    const bytes = Buffer.from(`${JSON.stringify(entry)}\n`, "utf8");
    const originalSize = fstatSync(this.logFd).size;
    try {
      let written = 0;
      while (written < bytes.length) {
        const count = writeSync(this.logFd, bytes, written, bytes.length - written);
        if (count <= 0) throw new Error("Engine store write made no progress.");
        written += count;
      }
      if (this.fsync) fsyncSync(this.logFd);
    } catch (error) {
      /* A failed append must not leave a partial tail that a later
         append could extend. Roll back to the exact pre-write offset. */
      try {
        truncateSync(this.logPath, originalSize);
        if (this.fsync) fsyncSync(this.logFd);
      } catch {
        this.writeFailed = true;
      }
      throw new Error(`Engine store append failed${this.writeFailed ? " and rollback failed; store is now read-only" : "; append was rolled back"}: ${error instanceof Error ? error.message : String(error)}`);
    }
    /* Publish to memory only after the complete record is durable. */
    this.apply(clone(entry));
    this.appends += 1;
    this.logLines += 1;
    /* Size-triggered compaction is throttled: when only unfinished
       records exceed a cap, retention rightly trims nothing, and
       rewriting the snapshot on every append would make writes
       grow with history again. */
    const sizeCheckEvery = Math.max(1, Math.min(this.compactAfterLines, 100));
    if (this.logLines >= this.compactAfterLines ||
        (this.logLines >= sizeCheckEvery &&
          (Object.keys(this.data.runs).length > this.maxRuns * 1.2 ||
           Object.keys(this.data.outbox).length > this.maxOutboxEntries * 1.2)))
      this.compact();
  }

  private writeSnapshot(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp-${process.pid}`;
    const bytes = Buffer.from(JSON.stringify(this.data), "utf8");
    const fd = openSync(tmp, "w");
    try {
      let written = 0;
      while (written < bytes.length)
        written += writeSync(fd, bytes, written, bytes.length - written);
      if (this.fsync) fsyncSync(fd);
    } finally { closeSync(fd); }
    renameSync(tmp, this.path);
    this.fsyncDir();
    this.snapshotWrites += 1;
  }

  /** Trim retention, snapshot the current state, truncate the log.
      Runs rarely (every compactAfterLines appends), never per run. */
  compact(): void {
    if (this.closed) throw new Error("Engine store is closed.");
    if (this.writeFailed) throw new Error("Engine store is unhealthy after a failed write; restart and recover it before writing again.");
    try {
      this.trimRetention();
      this.writeSnapshot();
      closeSync(this.logFd);
      writeFileSync(this.logPath, "");
      this.logFd = openSync(this.logPath, "a");
      if (this.fsync) fsyncSync(this.logFd);
      this.fsyncDir();
      this.logLines = 0;
      this.compactions += 1;
    } catch (error) {
      /* Snapshot/log rotation is a transaction boundary too. Do not
         accept more writes if the active log descriptor may be stale. */
      this.writeFailed = true;
      throw new Error(`Engine store compaction failed; store is now read-only until restart and recovery: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private trimRetention(): void {
    /* Only a completed event may ever be trimmed. Anything else —
       pending, running, waiting, failed, paused, unsent, rejected,
       needs_confirmation, unknown — keeps its run record AND its
       send/outbox records, however old and however far over the
       size caps, because those records are what stop a retry from
       resending someone. Safety wins over the cap. */
    const isCompleted = (stored: StoredRun) => stored.run.state === "sent";
    const cutoff = this.retentionMs > 0 ? this.now() - this.retentionMs : null;
    const runEntries = Object.entries(this.data.runs)
      .sort((a, b) => a[1].run.createdAt - b[1].run.createdAt);
    const droppedRuns = new Set<string>();
    for (const [key, stored] of runEntries)
      if (cutoff !== null && isCompleted(stored) && stored.updatedAt < cutoff)
        droppedRuns.add(key);
    /* Trim to 90% of the cap so compaction is amortised, not per run. */
    const target = Math.max(0, Math.floor(this.maxRuns * 0.9));
    let remaining = runEntries.length - droppedRuns.size;
    for (const [key, stored] of runEntries) {
      if (remaining <= target) break;
      if (droppedRuns.has(key) || !isCompleted(stored)) continue;
      droppedRuns.add(key);
      remaining -= 1;
    }
    for (const key of droppedRuns) delete this.data.runs[key];
    if (droppedRuns.size)
      for (const [key, entry] of Object.entries(this.data.outbox))
        if (droppedRuns.has(entry.runKey)) delete this.data.outbox[key];

    /* Outbox cap: trim oldest first, but ONLY entries belonging to
       a completed run that is still recorded (its completed run
       record alone blocks a duplicate delivery, so the send record
       is no longer load-bearing). Entries for unfinished, failed,
       paused, waiting or unknown runs, intent/unknown entries, and
       orphans whose run is not recorded are never trimmed: they
       are the proof that someone already sent, and dropping one
       would let a retry message that person again. If that keeps
       the store over the cap, it stays over the cap. */
    const outboxEntries = Object.entries(this.data.outbox)
      .sort((a, b) => a[1].createdAt - b[1].createdAt);
    const outboxTarget = Math.max(0, Math.floor(this.maxOutboxEntries * 0.9));
    let outboxRemaining = outboxEntries.length;
    for (const [key, entry] of outboxEntries) {
      if (outboxRemaining <= outboxTarget) break;
      if (entry.status === "intent" || entry.status === "unknown") continue;
      const owner = this.data.runs[entry.runKey];
      if (!owner || !isCompleted(owner)) continue;
      delete this.data.outbox[key];
      outboxRemaining -= 1;
    }
  }

  stats(): FileEngineStoreStats {
    return {
      appends: this.appends, compactions: this.compactions,
      snapshotWrites: this.snapshotWrites, logLines: this.logLines,
      runs: Object.keys(this.data.runs).length,
      outbox: Object.keys(this.data.outbox).length,
      workflows: Object.keys(this.data.workflows).length,
      maxRuns: this.maxRuns, maxOutboxEntries: this.maxOutboxEntries,
      retentionMs: this.retentionMs,
      tornLinesRepaired: this.tornLinesRepaired,
    };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try { closeSync(this.logFd); } catch { /* already closed */ }
  }

  getRun(key: string): StoredRun | null {
    const found = this.data.runs[key];
    return found ? clone(found) : null;
  }
  putRun(stored: StoredRun): void {
    this.append({ type: "run", key: stored.key, value: clone(stored) });
  }
  listRuns(): StoredRun[] {
    return Object.values(this.data.runs).map((r) => clone(r));
  }
  getOutbox(key: string): OutboxEntry | null {
    const found = this.data.outbox[key];
    return found ? clone(found) : null;
  }
  putOutbox(entry: OutboxEntry): void {
    this.append({ type: "outbox", key: entry.key, value: clone(entry) });
  }
  listOutbox(): OutboxEntry[] {
    return Object.values(this.data.outbox).map((e) => clone(e));
  }
  getWorkflow(id: string): RunnerWorkflow | null {
    const found = this.data.workflows[id];
    return found ? clone(found) : null;
  }
  putWorkflow(workflow: RunnerWorkflow): void {
    this.append({ type: "workflow", key: workflow.id, value: clone(workflow) });
  }
  listWorkflows(): RunnerWorkflow[] {
    return Object.values(this.data.workflows).map((w) => clone(w));
  }
}
