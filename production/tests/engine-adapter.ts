/* FlowCheck own engine adapter + converter tests. Docker is unavailable in
   this environment, so the engine side is the clearly labelled mock
   adapter; the proof workflow runs webhook -> mock Sheets row -> mock
   email against local mock HTTP endpoints (no real Google/email).
   Run: bun production/tests/engine-adapter.ts */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  EngineAdapter, FEATURES_NOT_BUILT,
  fromEngineFlow, toEngineFlow,
} from "../../server/src/engineAdapter.js";
import {
  ConnectorNotSentError, Runner, RUNNER_TEMPLATES, mockConnectors,
  type Connector, type RunnerWorkflow,
} from "../../server/src/runner.js";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}
const root = join(import.meta.dir, "..", "..");

/* Licence boundary + compose stack: CE only, no ee, no secrets. */
const readFirst = (paths: string[]): string => {
  for (const path of paths) { try { return readFileSync(path, "utf8"); } catch { /* try next */ } }
  throw new Error(`none of ${paths.join(", ")} readable`);
};
const pkg = join(import.meta.dir, "..");
const compose = readFirst([join(root, "engine/docker-compose.yml"), join(pkg, "docker-compose.yml")]);
const dockerfile = readFirst([join(root, "engine/Dockerfile"), join(pkg, "Dockerfile")]);
const envExample = readFirst([join(root, "engine/.env.example"), join(pkg, ".env.example")]);
const study = readFirst([join(root, "engine/docs/ARCHITECTURE.md"), join(pkg, "docs/ARCHITECTURE.md")]);
check("compose builds the engine server from its Dockerfile with a data volume",
  compose.includes("build:") && compose.includes("Dockerfile") &&
  compose.includes("engine-data:/data") && compose.includes("FC_ENGINE_STORE"));
check("dockerfile runs the real engine server entry with a healthcheck",
  dockerfile.includes("src/engineServer.ts") && dockerfile.includes("HEALTHCHECK") &&
  dockerfile.includes("/health/live"));
check("compose claims no unused database or queue services",
  !/postgres:|redis:/i.test(compose));
check("env example has no secret values and labels mock connectors",
  !/FC_ENGINE_TOKEN=\S+/.test(envExample) && envExample.includes("FC_CONNECTOR_MODE=mock"));
check("docs record own-engine boundary and honest limits",
  (study.includes("clean-room") && study.includes("enterprise")) ||
  (/unknown/i.test(study) && /reconcile/i.test(study)));
check("unbuilt features explicitly not sold", FEATURES_NOT_BUILT.includes("platform API keys"));
let foreignRefused = false;
try { new EngineAdapter({ mode: "engine", baseUrl: "http://localhost", edition: "foreign" }); }
catch { foreignRefused = true; }
check("adapter refuses non-own engine edition", foreignRefused);

/* Converter: all 10 templates + generic steps round-trip losslessly. */
for (const t of RUNNER_TEMPLATES) {
  const flow = toEngineFlow(structuredClone(t.workflow));
  const back = fromEngineFlow(structuredClone(flow));
  check(`converter round-trip ${t.id}`,
    JSON.stringify(back.steps) === JSON.stringify(t.workflow.steps) &&
    back.trigger === t.workflow.trigger && back.name === t.workflow.name);
  check(`converter ${t.id} has trigger piece + no secrets`,
    flow.trigger.type === "PIECE_TRIGGER" &&
    !/sk_live|api[_-]?key\s*[:=]\s*\S+|password/i.test(JSON.stringify(flow)));
}

/* Mock adapter: health, import, webhook trigger, duplicate guard. */
{
  const adapter = new EngineAdapter({ mode: "mock" });
  const health = await adapter.health();
  check("mock adapter health labelled mock own engine", health.ok && health.mode === "mock" && health.edition === "own");
  const t = RUNNER_TEMPLATES[8]!;
  const imported = await adapter.importFlow(structuredClone(t.workflow));
  const first = await adapter.triggerWebhook(imported.flowId, { name: "Sam" }, "evt-1");
  const pendingRepeat = await adapter.triggerWebhook(imported.flowId, { name: "Sam" }, "evt-1");
  check("mock webhook trigger queues once while pending",
    first.status === "queued" && pendingRepeat.duplicate === true && adapter.mockRunHistory().length === 1);
  adapter.markMockRunStatus(imported.flowId, "evt-1", "failed");
  const retry = await adapter.triggerWebhook(imported.flowId, { name: "Sam" }, "evt-1");
  check("failed mock event can be triggered again with same key", retry.status === "queued" && !retry.duplicate);
  adapter.markMockRunStatus(imported.flowId, "evt-1", "rejected");
  const rejectedRetry = await adapter.triggerWebhook(imported.flowId, { name: "Sam" }, "evt-1");
  check("rejected mock event can be triggered again with same key",
    rejectedRetry.status === "queued" && !rejectedRetry.duplicate);
  adapter.markMockRunStatus(imported.flowId, "evt-1", "sent");
  const dupe = await adapter.triggerWebhook(imported.flowId, { name: "Sam" }, "evt-1");
  check("completed mock event repeat is a duplicate", dupe.status === "duplicate" && dupe.duplicate);
}

/* Proof workflow: webhook -> add Sheets row -> send email, against
   local mock HTTP endpoints. Email fails once (retry), then succeeds.
   Payloads, run history and retry are proven; nothing real sends. */
{
  const received: { path: string; body: Record<string, unknown> }[] = [];
  let emailAttempts = 0;
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      received.push({ path, body });
      if (path === "/mock-email") {
        emailAttempts += 1;
        if (emailAttempts === 1) return new Response("temporary", { status: 500 });
      }
      return Response.json({ ok: true, mock: true });
    },
  });
  const base = `http://localhost:${server.port}`;
  const httpConnector = (path: string): Connector => ({
    async execute(_action, payload) {
      const res = await fetch(`${base}${path}`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ mock: true, ...payload }),
      });
      if (!res.ok) throw new ConnectorNotSentError(`mock endpoint refused the request before sending (${res.status}, nothing sent)`);
      return { detail: `Mock endpoint ${path} accepted: ${String(payload.message ?? "")}` };
    },
  });
  const connectors = mockConnectors();
  connectors.sheets = httpConnector("/mock-sheets-row") as never;
  connectors.gmail = httpConnector("/mock-email") as never;
  const workflow: RunnerWorkflow = {
    id: "proof-webhook-sheet-email",
    name: "Webhook to sheet to email (proof)",
    trigger: "webhook",
    triggerNote: "When the form webhook arrives",
    spendCapCents: 100,
    paused: false,
    steps: [
      { id: "row", name: "Add row to Google Sheets (mock)", kind: "send", connector: "sheets", action: "add-row", message: "{{name}}, {{email}}, {{need}}" },
      { id: "mail", name: "Send email (mock)", kind: "send", connector: "gmail", action: "send", message: "Hi {{name}}, we received your enquiry about {{need}}." },
    ],
  };
  /* Converter shape for the same proof flow. */
  const flow = toEngineFlow(structuredClone(workflow));
  check("proof flow converts to webhook trigger + sheets + gmail connectors",
    flow.trigger.settings.pieceName === "@flowcheck/piece-webhook" &&
    JSON.stringify(flow).includes("piece-google-sheets") &&
    JSON.stringify(flow).includes("piece-gmail"));

  const runner = new Runner({ connectors, sleep: async () => {} });
  const run = await runner.runNow(workflow,
    { name: "Sam", email: "sam@example.com", need: "a quote" }, "proof-evt-1");
  check("proof run done after email retry", run.status === "done" &&
    run.steps.find((s) => s.stepId === "mail")?.attempts === 2);
  const rowPayload = received.find((r) => r.path === "/mock-sheets-row");
  const emailPayload = received.filter((r) => r.path === "/mock-email").at(-1);
  check("mock Sheets row payload received", String(rowPayload?.body.message ?? "").includes("Sam, sam@example.com, a quote"));
  check("mock email payload is the rendered reply, not the customer message",
    emailPayload?.body.message === "Hi Sam, we received your enquiry about a quote." &&
    typeof emailPayload?.body.idempotencyKey === "string");
  check("run history per step with retry backoff",
    run.steps.length === 2 && JSON.stringify(run.steps[1]?.backoffMs) === "[1000]");

  /* Permanent error path: alert + plain fix, nothing claimed sent. */
  emailAttempts = 99;
  const failing = new Runner({ connectors: { ...connectors, gmail: {
    async execute() { throw new ConnectorNotSentError("gmail refused the request (mock permanent failure, nothing sent)"); },
  } as never } });
  const failedRun = await failing.runNow(structuredClone(workflow),
    { name: "Sam", email: "sam@example.com", need: "a quote" }, "proof-evt-2");
  check("proof failure gives plain error, fix and alert",
    failedRun.status === "failed" && failing.alerts.length === 1 &&
    Boolean(failedRun.steps.at(-1)?.fix));
  server.stop(true);
}

console.log(`\nFlowCheck engine adapter: ${passed} PASS / ${failed} FAIL`);
if (failed) process.exit(1);
