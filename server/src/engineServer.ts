/* FlowCheck engine server: the same Runner that runs locally in
   tests, served over HTTP with a persistent file store and a worker
   tick that processes the queue and due delays.

   Tenant isolation: customers never share one bearer token. Each
   workspace gets its own API key (FC_ENGINE_API_KEYS) bound to a
   tenant id and a role (owner/admin/member/viewer). Workflows, runs
   and outbox entries are namespaced by tenant inside the store, so
   tenant A asking for tenant B's flow/run id gets 404, and listing
   history only ever returns the caller's tenant. FC_ENGINE_TOKEN is
   the operator/service key only (full access, default tenant); it
   must never be given to a customer. With no keys at all the API is
   loopback-only local dev, labelled as such.

   Rate limits: per client IP and per tenant, fixed window, 429 with
   Retry-After. Health liveness is exempt.

   Honest limits: connectors are the labelled mocks by default. Live
   connectors (integrations.ts) run in the SaaS layer where each
   tenant's credential is decrypted from the vault per call; this
   single-process engine refuses FC_CONNECTOR_MODE=live rather than
   holding every tenant's credentials in one process. The file
   store is single-process dev storage: one server per store file.
   Multi-replica SaaS uses the transactional Postgres outbox
   (production/lib/engineDbStore.ts). */

import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { ENGINE_VERSION, fromEngineFlow, type EngineFlow } from "./engineAdapter.js";
import { FileEngineStore, type FileEngineStoreOptions } from "./engineStore.js";
import {
  Runner, mockConnectors, redactDeep, redactSecrets, validateWorkflow,
  type Connector, type ConnectorKind, type RunnerWorkflow, runKeyOf,
} from "./runner.js";
import { assertVaultReady, vaultKeysFromEnv } from "./vault.js";

export type EngineRole = "owner" | "admin" | "member" | "viewer";
export type EngineApiKey = { key: string; tenantId: string; role: EngineRole };

export type EngineServerOptions = {
  storePath?: string;
  /** Operator/service token (default tenant, owner role). Never a customer key. */
  token?: string;
  /** Per-tenant customer API keys with roles. */
  apiKeys?: EngineApiKey[];
  connectors?: Record<ConnectorKind, Connector>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  workerIntervalMs?: number;
  storeOptions?: FileEngineStoreOptions;
  maxHistoryRuns?: number;
  /** Requests per minute per client IP / per tenant. */
  rateLimitPerClientPerMinute?: number;
  rateLimitPerTenantPerMinute?: number;
};

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const DEFAULT_TENANT = "default";

type Caller = { tenantId: string; role: EngineRole; service: boolean };

/* Tenant namespacing inside the shared store: the default/service
   tenant keeps plain ids (local dev + operator), every customer
   tenant's workflow ids are stored as fc1.<tenant>.<flow> with both
   parts base64url-encoded, so no tenant can forge another's prefix
   by choosing a clever flow id. */
const enc = (v: string): string => Buffer.from(v, "utf8").toString("base64url");
const dec = (v: string): string => Buffer.from(v, "base64url").toString("utf8");
export function tenantWorkflowId(tenantId: string, flowId: string): string {
  return tenantId === DEFAULT_TENANT ? flowId : `fc1.${enc(tenantId)}.${enc(flowId)}`;
}
export function parseTenantWorkflowId(storedId: string): { tenantId: string; flowId: string } {
  const match = /^fc1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(storedId);
  if (!match) return { tenantId: DEFAULT_TENANT, flowId: storedId };
  return { tenantId: dec(match[1]!), flowId: dec(match[2]!) };
}

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text), ...headers });
  res.end(text);
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buf.length;
    if (size > MAX_BODY_BYTES) throw new Error("Request body is too large.");
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error("Request body must be a JSON object.");
  return parsed as Record<string, unknown>;
}

const hashKey = (key: string): Buffer => createHash("sha256").update(key).digest();
function keyMatches(candidate: string, expected: string): boolean {
  return timingSafeEqual(hashKey(candidate), hashKey(expected));
}

export function createEngineServer(opts: EngineServerOptions = {}): {
  server: Server;
  runner: Runner;
  listen: (port: number, host: string) => Promise<number>;
  close: () => Promise<void>;
} {
  const store = new FileEngineStore(opts.storePath ?? "./data/engine-store.json", opts.storeOptions);
  const runner = new Runner({
    store,
    connectors: opts.connectors ?? mockConnectors(),
    now: opts.now,
    sleep: opts.sleep,
    maxHistoryRuns: opts.maxHistoryRuns,
  });
  const serviceToken = opts.token ?? "";
  const apiKeys = opts.apiKeys ?? [];
  for (const entry of apiKeys) {
    if (!entry.key || entry.key.length < 16)
      throw new Error("Engine API keys must be at least 16 characters. Generate one with: openssl rand -hex 32");
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(entry.tenantId) || entry.tenantId === DEFAULT_TENANT)
      throw new Error(`Engine API key tenantId "${entry.tenantId}" is not valid. Use the workspace id, never "default".`);
    if (!["owner", "admin", "member", "viewer"].includes(entry.role))
      throw new Error(`Engine API key role "${entry.role}" is not valid. Use owner, admin, member or viewer.`);
  }
  const hasAuth = Boolean(serviceToken) || apiKeys.length > 0;

  /* Rate limiting: fixed one-minute windows per client and per
     tenant. Buckets are pruned so memory stays bounded. */
  const perClient = opts.rateLimitPerClientPerMinute ?? 600;
  const perTenant = opts.rateLimitPerTenantPerMinute ?? 600;
  const buckets = new Map<string, { start: number; count: number }>();
  const nowMs = opts.now ?? (() => Date.now());
  function rateLimited(key: string, max: number): boolean {
    const t = nowMs();
    if (buckets.size > 10_000)
      for (const [k, b] of buckets) if (b.start + 60_000 <= t) buckets.delete(k);
    const bucket = buckets.get(key);
    if (!bucket || bucket.start + 60_000 <= t) { buckets.set(key, { start: t, count: 1 }); return false; }
    bucket.count += 1;
    return bucket.count > max;
  }

  function callerOf(req: IncomingMessage): Caller | null {
    const header = req.headers.authorization ?? "";
    const presented = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!hasAuth) return { tenantId: DEFAULT_TENANT, role: "owner", service: true }; // loopback dev only; listen() enforces
    if (!presented) return null;
    if (serviceToken && keyMatches(presented, serviceToken))
      return { tenantId: DEFAULT_TENANT, role: "owner", service: true };
    for (const entry of apiKeys)
      if (keyMatches(presented, entry.key))
        return { tenantId: entry.tenantId, role: entry.role, service: false };
    return null;
  }

  const canWrite = (caller: Caller): boolean => caller.role !== "viewer";
  const canApprove = (caller: Caller): boolean => caller.role === "owner" || caller.role === "admin";

  /* Map a stored workflow/run back to the caller's plain ids. */
  const plainWorkflow = (w: RunnerWorkflow): RunnerWorkflow => ({
    ...w, id: parseTenantWorkflowId(w.id).flowId,
  });
  const runView = (caller: Caller, workflowId: string, idempotencyKey: string) => {
    const storedId = tenantWorkflowId(caller.tenantId, workflowId);
    const run = runner.getRun(storedId, idempotencyKey);
    if (!run) return null;
    return redactDeep({
      run: { ...run, workflowId },
      outbox: runner.outbox()
        .filter((e) => e.runKey === runKeyOf(storedId, idempotencyKey))
        .map((e) => ({ ...e, workflowId, runKey: runKeyOf(workflowId, idempotencyKey) })),
    });
  };

  const server = createServer((req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? "/", "http://localhost");
        const path = url.pathname;
        const method = req.method ?? "GET";
        const clientIp = req.socket.remoteAddress ?? "unknown";

        if (path === "/health/live" || path === "/api/v1/health") {
          if (method !== "GET") return sendJson(res, 405, { error: "Method not allowed." });
          return sendJson(res, 200, {
            ok: true, mode: "mock", edition: "own", version: ENGINE_VERSION,
            connectors: "mock", store: "file-single-process",
            tenantIsolation: true, rateLimiting: true,
          });
        }
        if (path === "/health/ready") {
          if (method !== "GET") return sendJson(res, 405, { error: "Method not allowed." });
          try {
            runner.listWorkflows();
            runner.outbox();
          } catch {
            return sendJson(res, 503, { ok: false, error: "Engine store is not readable." });
          }
          return sendJson(res, 200, { ok: true, ready: true, version: ENGINE_VERSION, store: store.stats() });
        }

        if (rateLimited(`client:${clientIp}`, perClient))
          return sendJson(res, 429, { error: "Too many requests from this client. Wait a minute and try again." },
            { "retry-after": "60" });

        const caller = callerOf(req);
        if (!caller)
          return sendJson(res, 401, { error: "Missing or wrong engine API key." });
        if (rateLimited(`tenant:${caller.tenantId}`, perTenant))
          return sendJson(res, 429, { error: "Too many requests for this workspace. Wait a minute and try again." },
            { "retry-after": "60" });

        if (path === "/api/v1/flows/import") {
          if (method !== "POST") return sendJson(res, 405, { error: "Method not allowed." });
          if (!canWrite(caller))
            return sendJson(res, 403, { error: "Your viewer role cannot import workflows." });
          const body = await readJson(req);
          const direct = validateWorkflow(body);
          if (direct.ok) {
            const stored = { ...direct.workflow, id: tenantWorkflowId(caller.tenantId, direct.workflow.id) };
            runner.registerWorkflow(stored);
            return sendJson(res, 200, { id: direct.workflow.id, mode: "mock", tenantId: caller.tenantId });
          }
          if (body.flowcheck && body.trigger) {
            try {
              const workflow = fromEngineFlow(body as unknown as EngineFlow);
              runner.registerWorkflow({ ...workflow, id: tenantWorkflowId(caller.tenantId, workflow.id) });
              return sendJson(res, 200, { id: workflow.id, mode: "mock", tenantId: caller.tenantId });
            } catch (e) {
              return sendJson(res, 400, {
                error: redactSecrets(e instanceof Error ? e.message : String(e)),
              });
            }
          }
          return sendJson(res, 400, {
            error: `This workflow cannot be imported: ${direct.errors.join(" ")}`,
            errors: direct.errors,
          });
        }

        if (path === "/api/v1/flows") {
          if (method !== "GET") return sendJson(res, 405, { error: "Method not allowed." });
          const flows = runner.listWorkflows()
            .filter((w) => caller.service || parseTenantWorkflowId(w.id).tenantId === caller.tenantId)
            .map((w) => ({ ...plainWorkflow(w), tenantId: parseTenantWorkflowId(w.id).tenantId }));
          return sendJson(res, 200, redactDeep({ flows }));
        }

        const webhook = path.match(/^\/api\/v1\/webhooks\/(.+)$/);
        if (webhook) {
          if (method !== "POST") return sendJson(res, 405, { error: "Method not allowed." });
          if (!canWrite(caller))
            return sendJson(res, 403, { error: "Your viewer role cannot trigger workflows." });
          const flowId = decodeURIComponent(webhook[1]!);
          const workflow = runner.getWorkflow(tenantWorkflowId(caller.tenantId, flowId));
          if (!workflow)
            return sendJson(res, 404, { error: "Flow not imported yet. Import it before triggering." });
          const payload = await readJson(req);
          const headerKey = req.headers["x-flowcheck-idempotency-key"];
          const idempotencyKey = (typeof headerKey === "string" && headerKey) ||
            (typeof payload.idempotencyKey === "string" && payload.idempotencyKey) || "";
          if (!idempotencyKey)
            return sendJson(res, 400, { error: "Send an idempotency key header so a repeated delivery cannot send twice and a failed delivery can be retried safely." });
          const event = { ...payload };
          delete event.idempotencyKey;
          const run = runner.enqueue(workflow, event, idempotencyKey);
          if (run.status !== "duplicate" && run.state !== "unknown" &&
              run.status !== "waiting_approval" && run.status !== "waiting_delay" &&
              run.status !== "needs_confirmation")
            await runner.processDueJobs();
          return sendJson(res, 200, {
            status: run.status, state: run.state, duplicate: run.status === "duplicate",
            runId: run.id, dueAt: run.dueAt,
            ...(run.recipientCounts ? { recipientCounts: run.recipientCounts } : {}),
            ...(run.needsConfirmation ? { needsConfirmation: redactDeep(run.needsConfirmation) } : {}),
            ...(run.alert ? { alert: redactSecrets(run.alert) } : {}),
          });
        }

        if (path === "/api/v1/runs") {
          if (method !== "GET") return sendJson(res, 405, { error: "Method not allowed." });
          const mine = (storedWorkflowId: string): boolean =>
            caller.service || parseTenantWorkflowId(storedWorkflowId).tenantId === caller.tenantId;
          const runs = runner.runs.filter((r) => mine(r.workflowId))
            .map((r) => ({ ...r, workflowId: parseTenantWorkflowId(r.workflowId).flowId }));
          const runIds = new Set(runs.map((r) => r.id));
          return sendJson(res, 200, redactDeep({
            runs,
            outbox: runner.outbox().filter((e) => mine(e.workflowId))
              .map((e) => ({ ...e, workflowId: parseTenantWorkflowId(e.workflowId).flowId })),
            alerts: runner.alerts.filter((a) => caller.service || runIds.has(a.runId)),
          }));
        }

        const runAction = path.match(/^\/api\/v1\/runs\/([^/]+)\/([^/]+)(?:\/(approve|reject|reconcile|retry))?$/);
        if (runAction) {
          const workflowId = decodeURIComponent(runAction[1]!);
          const idempotencyKey = decodeURIComponent(runAction[2]!);
          const action = runAction[3];
          const storedId = tenantWorkflowId(caller.tenantId, workflowId);
          const run = runner.getRun(storedId, idempotencyKey);
          if (!run) return sendJson(res, 404, { error: "Run not found." });
          if (!action) {
            if (method !== "GET") return sendJson(res, 405, { error: "Method not allowed." });
            return sendJson(res, 200, runView(caller, workflowId, idempotencyKey));
          }
          if (method !== "POST") return sendJson(res, 405, { error: "Method not allowed." });
          if ((action === "approve" || action === "reject" || action === "reconcile") && !canApprove(caller))
            return sendJson(res, 403, { error: `Your ${caller.role} role cannot ${action} runs. An owner or admin must do that.` });
          if (action === "retry" && !canWrite(caller))
            return sendJson(res, 403, { error: "Your viewer role cannot retry runs." });
          const storedWorkflow = runner.getWorkflow(storedId) ??
            runner.store.getRun(runKeyOf(storedId, idempotencyKey))?.workflow ?? null;
          if (!storedWorkflow) return sendJson(res, 404, { error: "Workflow for this run not found." });
          if (action === "approve") await runner.approve(storedWorkflow, run);
          else if (action === "reject") runner.reject(storedWorkflow, run);
          else if (action === "retry") {
            const body = await readJson(req);
            const retried = runner.enqueue(storedWorkflow, body, idempotencyKey);
            if (retried.status !== "duplicate" && retried.state !== "unknown" &&
                retried.status !== "needs_confirmation" &&
                retried.status !== "waiting_approval" && retried.status !== "waiting_delay")
              await runner.processDueJobs();
          } else {
            const body = await readJson(req);
            if (body.decision !== "sent" && body.decision !== "not_sent")
              return sendJson(res, 400, { error: "Reconcile decision must be sent or not_sent." });
            await runner.reconcile(storedWorkflow, run, body.decision);
          }
          return sendJson(res, 200, runView(caller, workflowId, idempotencyKey));
        }

        const flowAction = path.match(/^\/api\/v1\/flows\/([^/]+)\/(pause|resume)$/);
        if (flowAction) {
          if (method !== "POST") return sendJson(res, 405, { error: "Method not allowed." });
          if (!canWrite(caller))
            return sendJson(res, 403, { error: "Your viewer role cannot pause or resume workflows." });
          const flowId = decodeURIComponent(flowAction[1]!);
          const workflow = runner.getWorkflow(tenantWorkflowId(caller.tenantId, flowId));
          if (!workflow) return sendJson(res, 404, { error: "Flow not found." });
          if (flowAction[2] === "pause") runner.pause(workflow);
          else {
            runner.resume(workflow);
            await runner.processDueJobs();
          }
          return sendJson(res, 200, { id: flowId, paused: workflow.paused });
        }

        return sendJson(res, 404, { error: "Not found." });
      } catch (e) {
        const raw = e instanceof Error ? e.message : String(e);
        const status = /too large/.test(raw) ? 413 :
          e instanceof URIError || /JSON|Unexpected|must be a JSON object|must not contain ':'/.test(raw) ? 400 : 500;
        return sendJson(res, status, { error: redactSecrets(raw) });
      }
    })();
  });

  let workerInFlight: Promise<unknown> | null = null;
  const timer = setInterval(() => {
    if (workerInFlight) return;
    const work = runner.processDueJobs();
    workerInFlight = work;
    void work.catch(() => undefined).finally(() => {
      if (workerInFlight === work) workerInFlight = null;
    });
  }, opts.workerIntervalMs ?? 1000);
  timer.unref?.();

  return {
    server,
    runner,
    listen: (port, host) => new Promise((resolve, reject) => {
      const loopback = host === "127.0.0.1" || host === "::1" || host === "localhost";
      if (!hasAuth && !loopback) {
        reject(new Error(
          "Refusing to bind a non-loopback interface without FC_ENGINE_TOKEN or FC_ENGINE_API_KEYS. Set a long random token first."));
        return;
      }
      server.listen(port, host, () => {
        const address = server.address();
        resolve(typeof address === "object" && address ? address.port : port);
      });
    }),
    close: async () => {
      clearInterval(timer);
      if (server.listening) {
        await new Promise<void>((resolve, reject) => {
          server.close((error) => error ? reject(error) : resolve());
          server.closeIdleConnections?.();
        });
      }
      if (workerInFlight) await workerInFlight.catch(() => undefined);
      store.close();
    },
  };
}

/** Parse FC_ENGINE_API_KEYS: a JSON array of
 *  {"key":"...","tenantId":"ten_...","role":"owner|admin|member|viewer"}.
 *  Invalid JSON, weak keys or unknown roles fail startup. */
export function parseEngineApiKeys(raw: string | undefined): EngineApiKey[] {
  if (!raw?.trim()) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch {
    throw new Error("FC_ENGINE_API_KEYS must be a JSON array of {key, tenantId, role}. Refusing to start.");
  }
  if (!Array.isArray(parsed))
    throw new Error("FC_ENGINE_API_KEYS must be a JSON array of {key, tenantId, role}. Refusing to start.");
  return parsed.map((entry, i) => {
    const e = entry as Record<string, unknown>;
    if (typeof e.key !== "string" || typeof e.tenantId !== "string" || typeof e.role !== "string")
      throw new Error(`FC_ENGINE_API_KEYS[${i}] must have string key, tenantId and role. Refusing to start.`);
    return { key: e.key, tenantId: e.tenantId, role: e.role as EngineRole };
  });
}

export async function startEngineServerFromEnv(): Promise<void> {
  /* Strict env: every set-but-invalid value fails startup with a
     plain message. Nothing silently falls back to a default the
     operator did not choose. */
  const mode = (process.env.FC_CONNECTOR_MODE ?? "mock").trim().toLowerCase();
  if (mode !== "mock" && mode !== "live")
    throw new Error(`FC_CONNECTOR_MODE="${process.env.FC_CONNECTOR_MODE}" is not valid. Use mock or live. Refusing to start.`);
  if (mode === "live") {
    /* Live credentials require the vault key first... */
    assertVaultReady(vaultKeysFromEnv());
    /* ...and then per-tenant credential resolution, which lives in
       the SaaS layer. This single-process engine will not hold
       every tenant's secrets, so it refuses rather than pretend. */
    throw new Error(
      "FC_CONNECTOR_MODE=live is refused in the engine-only package: live connectors run in the FlowCheck SaaS layer, " +
      "where each workspace's credential is decrypted from the vault per call. Use mock here for sample tests.");
  }
  const envInt = (name: string, min: number, max = Number.MAX_SAFE_INTEGER): number | undefined => {
    const value = process.env[name];
    if (value === undefined || value.trim() === "") return undefined;
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n < min || n > max)
      throw new Error(`${name} must be a whole number between ${min} and ${max}; got "${value}". Fix it or unset it to use the default.`);
    return n;
  };
  const port = envInt("FC_ENGINE_PORT", 1, 65535) ?? envInt("PORT", 1, 65535) ?? 8080;
  const host = (process.env.FC_ENGINE_HOST ?? "127.0.0.1").trim();
  if (!host) throw new Error("FC_ENGINE_HOST is empty. Set it to 127.0.0.1 or 0.0.0.0, or unset it.");
  const token = process.env.FC_ENGINE_TOKEN ?? "";
  const apiKeys = parseEngineApiKeys(process.env.FC_ENGINE_API_KEYS);
  const loopback = host === "127.0.0.1" || host === "::1" || host === "localhost";
  if (!loopback && !token && !apiKeys.length)
    throw new Error(
      "FC_ENGINE_TOKEN or FC_ENGINE_API_KEYS is required when FC_ENGINE_HOST is not loopback. Generate one with: openssl rand -hex 32");
  if (token && token.length < 32 && !loopback)
    throw new Error("FC_ENGINE_TOKEN is too short for a non-loopback bind (32+ characters). Generate one with: openssl rand -hex 32");
  const retentionDays = envInt("FC_ENGINE_RETENTION_DAYS", 0);
  const app = createEngineServer({
    storePath: process.env.FC_ENGINE_STORE ?? "./data/engine-store.json",
    storeOptions: {
      maxRuns: envInt("FC_ENGINE_MAX_RUNS", 1),
      maxOutboxEntries: envInt("FC_ENGINE_MAX_OUTBOX", 1),
      retentionMs: retentionDays === undefined ? undefined : retentionDays * 24 * 3600_000,
      compactAfterLines: envInt("FC_ENGINE_COMPACT_AFTER_LINES", 1),
    },
    token,
    apiKeys,
    rateLimitPerClientPerMinute: envInt("FC_ENGINE_RATE_LIMIT_CLIENT_PER_MINUTE", 1),
    rateLimitPerTenantPerMinute: envInt("FC_ENGINE_RATE_LIMIT_TENANT_PER_MINUTE", 1),
  });
  const actual = await app.listen(port, host);
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) process.exit(1);
    shuttingDown = true;
    console.log(`FlowCheck engine server received ${signal}; shutting down gracefully.`);
    app.close()
      .then(() => process.exit(0))
      .catch((e) => {
        console.error(e instanceof Error ? e.message : String(e));
        process.exit(1);
      });
  };
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
  console.log(`FlowCheck engine server (mock connectors) listening on http://${host}:${actual}`);
  console.log("Health: /health/live  Ready: /health/ready  Import: POST /api/v1/flows/import  Webhook: POST /api/v1/webhooks/<flowId>");
}

const isMain = typeof Bun !== "undefined"
  ? import.meta.main
  : Boolean(process.argv[1] && /engineServer\.(ts|js|mjs)$/.test(process.argv[1]));
if (isMain) {
  startEngineServerFromEnv().catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  });
}
