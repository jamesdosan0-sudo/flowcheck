/* Engine bug regression tests (24 Dec 2026 review):
   wrong message sent, blank sends, lost work on retry, repeat sends
   after restart/lost reply, fake delays, and local/server parity.
   Mock connectors only; no real WhatsApp/Gmail account is touched.
   Run: bun production/tests/engine-bugs.ts */

import { appendFileSync, mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EngineAdapter, fromEngineFlow, toEngineFlow } from "../../server/src/engineAdapter.js";
import { FileEngineStore } from "../../server/src/engineStore.js";
import { createEngineServer, startEngineServerFromEnv } from "../../server/src/engineServer.js";
import {
  ConnectorNotSentError, ConnectorOutcomeUnknownError, MAX_LOOP_RECIPIENTS,
  Runner, RUNNER_TEMPLATES, assignRecipientKeys, classifyConnectorError,
  matchCorrectedRecipients, mockConnectors, recipientKeyOf,
  redactDeep, redactSecrets, runKeyOf, validateWorkflow,
  type Connector, type RunnerWorkflow,
} from "../../server/src/runner.js";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}
const clone = (w: RunnerWorkflow): RunnerWorkflow => structuredClone(w);
const template = (id: string) => RUNNER_TEMPLATES.find((t) => t.id === id)!;
const noSleep = async () => {};
const readFirst = (paths: string[]): string => {
  for (const path of paths) { try { return readFileSync(path, "utf8"); } catch { /* next */ } }
  throw new Error(`none of ${paths.join(", ")} readable`);
};
const root = join(import.meta.dir, "..", "..");

/* 1. Wrong message: every template sends its rendered quote/reply,
      never the customer's own message. Exact expected messages. */
const EXPECTED: Record<string, Record<string, string[]>> = {
  "lead-followup": { whatsapp: [
    "Hi Sam, thanks for your enquiry. We can help with a quote. Reply here and we will book you in.",
    "Hi Sam, still happy to help with a quote whenever you are ready."] },
  "support-reply": { gmail: [
    "Sorry for the trouble. A person will follow up today with a fix or a refund option."] },
  "invoice-reminder": {
    gmail: ["Hi Sam, invoice INV-1042 for $240 is due. Reply if you need the payment link again."],
    sheets: ["Reminder sent for INV-1042"] },
  "review-request": { whatsapp: [
    "Hi Sam, thanks for choosing us. A short review would mean a lot: example.com/review"] },
  "daily-report": {
    sheets: ["Yesterday: 37 orders, $1,240 revenue"],
    slack: ["Daily report: 37 orders, $1,240 revenue, 4 open tickets."] },
  "quote-approval": {
    gmail: ["Hi Sam, your quote for kitchen repair is $480. Reply to accept."],
    telegram: ["Quote sent to Sam for kitchen repair ($480)."] },
  "urgent-escalation": { slack: ["Urgent ticket: System down, urgent — please pick this up now."] },
  "overdue-loop": { gmail: [
    "Hi Sam, invoice INV-1 ($90) is overdue. Please pay or reply today.",
    "Hi Jo, invoice INV-2 ($130) is overdue. Please pay or reply today.",
    "Hi Ana, invoice INV-3 ($75) is overdue. Please pay or reply today."] },
  "lead-to-sheet": {
    sheets: ["Sam, sam@example.com, a demo"],
    slack: ["New lead: Sam needs a demo."] },
  "stock-alert": {
    api: ["Stock check for blue paint"],
    telegram: ["Low stock: blue paint has 3 left. Reorder soon."] },
};
for (const t of RUNNER_TEMPLATES) {
  const connectors = mockConnectors();
  let clock = 1_700_000_000_000;
  const runner = new Runner({ connectors, now: () => clock, sleep: noSleep });
  const workflow = clone(t.workflow);
  /* Poison the event with a customer message: it must never be sent. */
  const event = { ...structuredClone(t.sampleEvent), message: "CUSTOMER OWN WORDS - DO NOT SEND" };
  if (t.id === "support-reply" || t.id === "quote-approval" || t.id === "urgent-escalation")
    event.message = String(t.sampleEvent.message);
  let run = await runner.runNow(workflow, event, `exact-${t.id}`);
  for (let guard = 0; guard < 5 && (run.status === "waiting_approval" || run.status === "waiting_delay"); guard++) {
    if (run.status === "waiting_approval") run = await runner.approve(workflow, run);
    else { clock = (run.dueAt ?? clock) + 1000; await runner.processDueJobs(); }
  }
  const expected = EXPECTED[t.id] ?? {};
  const exact = Object.entries(expected).every(([provider, messages]) =>
    JSON.stringify(connectors[provider as keyof typeof connectors].calls.map((c) => c.message)) ===
    JSON.stringify(messages));
  const leaked = Object.values(connectors).some((c) =>
    c.calls.some((call) => call.message.includes("DO NOT SEND")));
  check(`template ${t.id} sends exact rendered message`, run.status === "done" && exact && !leaked,
    `status=${run.status} calls=${JSON.stringify(Object.values(connectors).flatMap((c) => c.calls.map((x) => x.message)))}`);
}

/* Loop item carrying its own message field cannot overwrite the send. */
{
  const connectors = mockConnectors();
  const runner = new Runner({ connectors, sleep: noSleep });
  const workflow = clone(template("overdue-loop").workflow);
  const run = await runner.runNow(workflow, { invoices: [
    { name: "Sam", invoice: "INV-1", amount: "$90", message: "CUSTOMER OWN WORDS" },
  ] }, "loop-poison-1");
  check("loop item message field does not overwrite rendered send",
    run.status === "done" &&
    connectors.gmail.calls[0]?.message === "Hi Sam, invoice INV-1 ($90) is overdue. Please pay or reply today.");
}

/* 2. Blank sends are blocked with a plain error, never "Hi ". */
async function expectBlocked(
  name: string, workflow: RunnerWorkflow, event: Record<string, unknown>, key: string,
): Promise<{ runner: Runner; connectors: ReturnType<typeof mockConnectors>; run: Awaited<ReturnType<Runner["runNow"]>> }> {
  const connectors = mockConnectors();
  const runner = new Runner({ connectors, sleep: noSleep });
  const run = await runner.runNow(workflow, event, key);
  const calls = Object.values(connectors).reduce((n, c) => n + c.calls.length, 0);
  check(name, run.status === "unsent" && run.state === "unsent" && calls === 0 &&
    run.steps.some((s) => s.status === "blocked" && Boolean(s.error && s.fix)),
    `status=${run.status} calls=${calls} steps=${JSON.stringify(run.steps)}`);
  return { runner, connectors, run };
}
await expectBlocked("empty loop list blocks send, no blank message",
  clone(template("overdue-loop").workflow), { invoices: [] }, "blank-loop");
{
  const workflow: RunnerWorkflow = {
    id: "loop-approval-blank", name: "Loop approval blank", trigger: "form",
    triggerNote: "test", spendCapCents: 100, paused: false,
    steps: [
      { id: "s1", name: "For each person", kind: "loop", itemsField: "people" },
      { id: "s2", name: "Owner approval", kind: "approval" },
      { id: "s3", name: "Send", kind: "send", connector: "whatsapp", action: "send", message: "Hi {{name}}" },
    ],
  };
  await expectBlocked("empty loop followed by approval blocks send, never Hi blank",
    workflow, { people: [] }, "blank-loop-approval");
  /* Non-empty loop + approval still sends per person after approval. */
  const connectors = mockConnectors();
  const runner = new Runner({ connectors, sleep: noSleep });
  const run = await runner.runNow(clone(workflow),
    { people: [{ name: "Sam" }, { name: "Jo" }] }, "loop-approval-ok");
  check("loop context survives approval wait", run.status === "waiting_approval" && connectors.whatsapp.calls.length === 0);
  await runner.approve(workflow, run);
  check("approved loop sends to each person with their name",
    run.status === "done" &&
    JSON.stringify(connectors.whatsapp.calls.map((c) => c.message)) === JSON.stringify(["Hi Sam", "Hi Jo"]));
}
{
  const { runner, connectors } = await expectBlocked("missing name blocks send with plain error",
    clone(template("lead-followup").workflow), { need: "a quote" }, "blank-name");
  const retried = await runner.runNow(clone(template("lead-followup").workflow),
    { name: "Sam", need: "a quote" }, "blank-name");
  check("unsent blocked event retries with same key once fixed",
    retried.status === "waiting_delay" && connectors.whatsapp.calls.length === 1 &&
    Boolean(connectors.whatsapp.calls[0]?.message.startsWith("Hi Sam,")));
}
await expectBlocked("greeting-only literal message blocks send",
  { id: "greeting", name: "Greeting", trigger: "form", triggerNote: "test", spendCapCents: 100, paused: false,
    steps: [{ id: "s1", name: "Send", kind: "send", connector: "whatsapp", action: "send", message: "Hi " }] },
  { name: "Sam" }, "blank-greeting");
await expectBlocked("missing AI reply blocks send instead of sending customer message",
  { id: "no-reply", name: "No reply", trigger: "email", triggerNote: "test", spendCapCents: 100, paused: false,
    steps: [{ id: "s1", name: "Send reply", kind: "send", connector: "gmail", action: "send", message: "{{reply}}" }] },
  { message: "CUSTOMER OWN WORDS" }, "blank-reply");

/* 3. Lost work: failed/paused/unsent retry with the same key and
      resume; already-sent steps are not resent. */
{
  let secondFails = true;
  const sentMessages: string[] = [];
  const flaky: Connector = {
    async execute(_action, payload) {
      const message = String(payload.message);
      if (message.includes("second") && secondFails)
        throw new ConnectorNotSentError("gmail refused the request (mock permanent failure, nothing sent)");
      sentMessages.push(message);
      return { detail: `sent ${message}` };
    },
  };
  const connectors = { ...mockConnectors(), gmail: flaky as never };
  const runner = new Runner({ connectors, sleep: noSleep });
  const workflow: RunnerWorkflow = {
    id: "two-sends", name: "Two sends", trigger: "form", triggerNote: "test",
    spendCapCents: 100, paused: false,
    steps: [
      { id: "s1", name: "First", kind: "send", connector: "gmail", action: "send", message: "first for {{name}}" },
      { id: "s2", name: "Second", kind: "send", connector: "gmail", action: "send", message: "second for {{name}}" },
    ],
  };
  const failedRun = await runner.runNow(clone(workflow), { name: "Sam" }, "lost-work-1");
  check("partial failure keeps first send, run failed", failedRun.status === "failed" &&
    JSON.stringify(sentMessages) === JSON.stringify(["first for Sam"]));
  secondFails = false;
  const retried = await runner.runNow(clone(workflow), { name: "Sam" }, "lost-work-1");
  check("failed event retries same key and resumes without resending first",
    retried.status === "done" &&
    JSON.stringify(sentMessages) === JSON.stringify(["first for Sam", "second for Sam"]),
    JSON.stringify(sentMessages));
  const duplicate = await runner.runNow(clone(workflow), { name: "Sam" }, "lost-work-1");
  check("only completed sent event is blocked as duplicate",
    duplicate.status === "duplicate" && sentMessages.length === 2);
}

/* Rejected work is not lost either: only completed sent blocks. */
{
  const connectors = mockConnectors();
  const runner = new Runner({ connectors, sleep: noSleep });
  const workflow = clone(template("quote-approval").workflow);
  const run = await runner.runNow(clone(workflow), { ...template("quote-approval").sampleEvent }, "rejected-1");
  runner.reject(workflow, run);
  check("rejected run sends nothing", run.status === "rejected" && connectors.gmail.calls.length === 0);
  const retried = await runner.runNow(clone(workflow), { ...template("quote-approval").sampleEvent }, "rejected-1");
  check("rejected event retries with same key and waits for approval again",
    retried.status === "waiting_approval" && connectors.gmail.calls.length === 0);
  await runner.approve(workflow, retried);
  check("approved retry sends the quote once",
    retried.status === "done" && connectors.gmail.calls.length === 1 &&
    connectors.gmail.calls[0]?.message === "Hi Sam, your quote for kitchen repair is $480. Reply to accept.");
}

/* 4. Repeat sends: restart recovery + lost reply reconcile. */
{
  const dir = mkdtempSync(join(tmpdir(), "flowcheck-engine-"));
  const storePath = join(dir, "store.json");
  const connectors = mockConnectors();
  const workflow = clone(template("lead-to-sheet").workflow);
  const first = new Runner({ connectors, store: new FileEngineStore(storePath), sleep: noSleep });
  first.enqueue(clone(workflow), { ...template("lead-to-sheet").sampleEvent }, "restart-1");
  /* Simulate restart before the queue ran. */
  const second = new Runner({ connectors, store: new FileEngineStore(storePath), sleep: noSleep });
  await second.processQueue();
  check("queued work survives restart and runs once",
    connectors.sheets.calls.length === 1 && connectors.slack.calls.length === 1);
  const third = new Runner({ connectors, store: new FileEngineStore(storePath), sleep: noSleep });
  const duplicate = await third.runNow(clone(workflow),
    { ...template("lead-to-sheet").sampleEvent }, "restart-1");
  check("completed event stays duplicate after restart, no resend",
    duplicate.status === "duplicate" && connectors.sheets.calls.length === 1);
}
{
  /* Lost reply: connector sent but the answer never arrived. */
  const connectors = mockConnectors({ whatsapp: { loseReplyTimes: 1 } });
  const runner = new Runner({ connectors, sleep: noSleep });
  const workflow = clone(template("review-request").workflow);
  const run = await runner.runNow(clone(workflow), { ...template("review-request").sampleEvent }, "lost-reply-1");
  check("lost reply becomes unknown, not failed-and-retried",
    run.status === "unknown" && run.state === "unknown" && connectors.whatsapp.calls.length === 1);
  const repeat = await runner.runNow(clone(workflow), { ...template("review-request").sampleEvent }, "lost-reply-1");
  check("unknown outcome is never blindly resent on retry",
    repeat.status === "unknown" && connectors.whatsapp.calls.length === 1);
  const reconciled = await runner.reconcile(workflow, run, "not_sent");
  check("reconcile not_sent retries with same key and connector suppresses duplicate",
    reconciled.status === "done" && connectors.whatsapp.calls.length === 1 &&
    runner.outbox().every((e) => e.status === "sent"));
}
{
  /* Crash after intent recorded, before outcome known. */
  const dir = mkdtempSync(join(tmpdir(), "flowcheck-engine-"));
  const storePath = join(dir, "store.json");
  const connectors = mockConnectors();
  const workflow = clone(template("review-request").workflow);
  const before = new Runner({ connectors, store: new FileEngineStore(storePath), sleep: noSleep });
  const queued = before.enqueue(clone(workflow), { ...template("review-request").sampleEvent }, "crash-1");
  const store = new FileEngineStore(storePath);
  const stored = store.getRun("review-request:crash-1")!;
  stored.run.state = "running";
  stored.run.status = "running";
  store.putRun(stored);
  store.putOutbox({
    key: "review-request:crash-1:s2:0", runKey: "review-request:crash-1",
    workflowId: "review-request", stepId: "s2", targetIndex: 0, provider: "whatsapp",
    action: "send", message: "Hi Sam, thanks for choosing us. A short review would mean a lot: example.com/review",
    messageHash: "deadbeef", status: "intent", attempts: 1,
    createdAt: Date.now(), updatedAt: Date.now(),
  });
  void queued;
  const after = new Runner({ connectors, store: new FileEngineStore(storePath), sleep: noSleep });
  const recovered = after.getRun("review-request", "crash-1");
  check("restart with unconfirmed send intent recovers as unknown",
    recovered?.status === "unknown" && connectors.whatsapp.calls.length === 0);
  const reconciled = await after.reconcile(workflow, recovered!, "sent");
  check("reconcile sent continues without sending again",
    reconciled.status === "done" && connectors.whatsapp.calls.length === 0);
}

/* 5. Real delays: persisted due time, pause/resume, restart. */
{
  const connectors = mockConnectors();
  const sleeps: number[] = [];
  let clock = 1_700_000_000_000;
  const runner = new Runner({ connectors, now: () => clock, sleep: async (ms) => { sleeps.push(ms); } });
  const workflow = clone(template("lead-followup").workflow);
  const run = await runner.runNow(clone(workflow), { ...template("lead-followup").sampleEvent }, "delay-1");
  check("wait 1 day schedules due time +24h, not 50ms",
    run.status === "waiting_delay" && run.dueAt === clock + 86_400_000 && sleeps.length === 0,
    `dueAt=${run.dueAt} sleeps=${JSON.stringify(sleeps)}`);
  await runner.processDueJobs();
  check("due job does not run early", connectors.whatsapp.calls.length === 1 && run.status === "waiting_delay");
  runner.pause(workflow);
  clock += 86_400_000 + 1000;
  await runner.processDueJobs();
  check("due job waits while workflow paused", connectors.whatsapp.calls.length === 1);
  runner.resume(workflow);
  await runner.processDueJobs();
  check("due job runs after resume", run.status === "done" && connectors.whatsapp.calls.length === 2);
  const flow = toEngineFlow(clone(template("lead-followup").workflow));
  check("converter keeps exact delay milliseconds", JSON.stringify(flow).includes("86400000"));
}
{
  const dir = mkdtempSync(join(tmpdir(), "flowcheck-engine-"));
  const storePath = join(dir, "store.json");
  const connectors = mockConnectors();
  let clock = 1_700_000_000_000;
  const workflow = clone(template("lead-followup").workflow);
  const before = new Runner({ connectors, store: new FileEngineStore(storePath), now: () => clock, sleep: noSleep });
  const run = await before.runNow(clone(workflow), { ...template("lead-followup").sampleEvent }, "delay-restart");
  check("delay waiting before restart", run.status === "waiting_delay" && connectors.whatsapp.calls.length === 1);
  clock += 86_400_000 + 1000;
  const after = new Runner({ connectors, store: new FileEngineStore(storePath), now: () => clock, sleep: noSleep });
  await after.processDueJobs();
  check("due delay recovers and completes after restart",
    after.getRun("lead-followup", "delay-restart")?.status === "done" &&
    connectors.whatsapp.calls.length === 2);
}

/* 6. Server version parity: same workflow, same messages, same
      idempotency and delay behaviour over HTTP. */
{
  const dir = mkdtempSync(join(tmpdir(), "flowcheck-engine-"));
  const connectors = mockConnectors();
  let clock = 1_700_000_000_000;
  const app = createEngineServer({
    storePath: join(dir, "store.json"), token: "test-token", connectors,
    now: () => clock, sleep: noSleep, workerIntervalMs: 60_000,
  });
  const port = await app.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${port}`;
  try {
    const live = await fetch(`${base}/health/live`).then((r) => r.json()) as Record<string, unknown>;
    const ready = await fetch(`${base}/health/ready`).then((r) => r.json()) as Record<string, unknown>;
    check("server health live and ready", live.ok === true && ready.ready === true && live.connectors === "mock");
    const unauth = await fetch(`${base}/api/v1/runs`);
    check("server requires engine token when set", unauth.status === 401);

    const adapter = new EngineAdapter({ mode: "engine", baseUrl: base, sessionToken: "test-token" });
    const health = await adapter.health();
    check("adapter health against real server entry", health.ok && health.mode === "engine");
    const workflow = clone(template("lead-to-sheet").workflow);
    await adapter.importFlow(clone(workflow));
    const first = await adapter.triggerWebhook(workflow.id,
      { ...template("lead-to-sheet").sampleEvent, message: "CUSTOMER OWN WORDS" }, "server-1");
    const duplicate = await adapter.triggerWebhook(workflow.id,
      { ...template("lead-to-sheet").sampleEvent }, "server-1");
    check("server sends rendered messages once, repeat is duplicate",
      first.status === "done" && duplicate.duplicate === true &&
      connectors.sheets.calls[0]?.message === "Sam, sam@example.com, a demo" &&
      connectors.slack.calls[0]?.message === "New lead: Sam needs a demo." &&
      connectors.sheets.calls.length === 1);

    /* Failed/unsent on the server can be retried with the same key. */
    const blank = await adapter.triggerWebhook(workflow.id, { name: "Sam" }, "server-blank");
    check("server blocks blank/missing message as unsent", blank.status === "unsent" && connectors.sheets.calls.length === 1);
    const retryRes = await fetch(`${base}/api/v1/runs/${workflow.id}/server-blank/retry`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer test-token" },
      body: JSON.stringify({ email: "sam@example.com", need: "a demo" }),
    }).then((r) => r.json()) as { run: { status: string } };
    check("server unsent event retries with same key once fixed",
      retryRes.run.status === "done" && connectors.sheets.calls.length === 2);

    /* Delay parity on the server with the test clock. */
    const delayWorkflow = clone(template("lead-followup").workflow);
    await adapter.importFlow(clone(delayWorkflow));
    const waiting = await adapter.triggerWebhook(delayWorkflow.id,
      { ...template("lead-followup").sampleEvent }, "server-delay");
    const waitingRun = app.runner.getRun(delayWorkflow.id, "server-delay");
    check("server wait 1 day is waiting_delay with +24h due time",
      waiting.status === "waiting_delay" && waitingRun?.dueAt === clock + 86_400_000 &&
      connectors.whatsapp.calls.length === 1);
    clock += 86_400_000 + 1000;
    await app.runner.processDueJobs();
    check("server due delay completes with the nudge message",
      app.runner.getRun(delayWorkflow.id, "server-delay")?.status === "done" &&
      connectors.whatsapp.calls[1]?.message === "Hi Sam, still happy to help with a quote whenever you are ready.");
  } finally {
    await app.close();
  }
}

/* Server fails closed: no token + non-loopback bind is refused. */
{
  const dir = mkdtempSync(join(tmpdir(), "flowcheck-engine-"));
  const app = createEngineServer({ storePath: join(dir, "store.json"), sleep: noSleep, workerIntervalMs: 60_000 });
  let refused = false;
  try { await app.listen(0, "0.0.0.0"); } catch { refused = true; }
  check("engine server refuses non-loopback bind without a token", refused);
  const port = await app.listen(0, "127.0.0.1");
  const live = await fetch(`http://127.0.0.1:${port}/health/live`).then((r) => r.json()) as Record<string, unknown>;
  check("loopback without token still serves health for local tests", live.ok === true);
  await app.close();
}

/* 7. Restart run-id bug: Alice waiting, restart, Bob added. Ids are
      UUIDs, never a reset counter, and approving Bob sends only to
      Bob while Alice keeps waiting. */
const approvalWorkflow: RunnerWorkflow = {
  id: "approval-send", name: "Approval send", trigger: "form", triggerNote: "test",
  spendCapCents: 100, paused: false,
  steps: [
    { id: "s1", name: "Owner approval", kind: "approval" },
    { id: "s2", name: "Send", kind: "send", connector: "whatsapp", action: "send", message: "Hi {{name}}, your update is ready." },
  ],
};
{
  const dir = mkdtempSync(join(tmpdir(), "flowcheck-engine-"));
  const storePath = join(dir, "store.json");
  const connectors = mockConnectors();
  const before = new Runner({ connectors, store: new FileEngineStore(storePath), sleep: noSleep });
  const alice = await before.runNow(clone(approvalWorkflow), { name: "Alice" }, "alice-1");
  check("Alice waits for approval before restart", alice.status === "waiting_approval");
  const after = new Runner({ connectors, store: new FileEngineStore(storePath), sleep: noSleep });
  const bob = await after.runNow(clone(approvalWorkflow), { name: "Bob" }, "bob-1");
  const uuid = /^run-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  check("run ids are UUIDs and unique across restart, no counter reuse",
    uuid.test(alice.id) && uuid.test(bob.id) && alice.id !== bob.id,
    `alice=${alice.id} bob=${bob.id}`);
  await after.approve(clone(approvalWorkflow), bob);
  const aliceAfter = after.getRun("approval-send", "alice-1");
  check("approving Bob sends only to Bob, Alice still waiting",
    bob.status === "done" && aliceAfter?.status === "waiting_approval" &&
    JSON.stringify(connectors.whatsapp.calls.map((c) => c.message)) ===
      JSON.stringify(["Hi Bob, your update is ready."]),
    JSON.stringify(connectors.whatsapp.calls.map((c) => c.message)));
  await after.approve(clone(approvalWorkflow), aliceAfter!);
  check("approving Alice afterwards sends only to Alice",
    aliceAfter?.status === "done" &&
    connectors.whatsapp.calls[1]?.message === "Hi Alice, your update is ready." &&
    connectors.whatsapp.calls.length === 2);
}

/* Server restart smoke: same isolation over HTTP, plus import
   validation and redacted history. */
{
  const dir = mkdtempSync(join(tmpdir(), "flowcheck-engine-"));
  const storePath = join(dir, "store.json");
  const connectors = mockConnectors();
  const headers = { "content-type": "application/json", authorization: "Bearer test-token" };
  const first = createEngineServer({ storePath, token: "test-token", connectors, sleep: noSleep, workerIntervalMs: 60_000 });
  const port1 = await first.listen(0, "127.0.0.1");
  const base1 = `http://127.0.0.1:${port1}`;
  const badImport = await fetch(`${base1}/api/v1/flows/import`, {
    method: "POST", headers,
    body: JSON.stringify({ id: "bad", name: "Bad", trigger: "carrier-pigeon", triggerNote: "x",
      spendCapCents: 100, paused: false, steps: [{}] }),
  });
  const badBody = await badImport.json() as { error: string; errors?: string[] };
  check("server rejects invalid trigger and empty step with plain errors",
    badImport.status === 400 && /not valid/.test(badBody.error) &&
    (badBody.errors?.length ?? 0) >= 2, JSON.stringify(badBody));
  await fetch(`${base1}/api/v1/flows/import`, {
    method: "POST", headers, body: JSON.stringify(approvalWorkflow),
  });
  const aliceRes = await fetch(`${base1}/api/v1/webhooks/approval-send`, {
    method: "POST", headers: { ...headers, "x-flowcheck-idempotency-key": "alice-http" },
    body: JSON.stringify({ name: "Alice", apiKey: "alice-secret-key-123456" }),
  }).then((r) => r.json()) as { runId: string; status: string };
  await first.close();
  const second = createEngineServer({ storePath, token: "test-token", connectors, sleep: noSleep, workerIntervalMs: 60_000 });
  const port2 = await second.listen(0, "127.0.0.1");
  const base2 = `http://127.0.0.1:${port2}`;
  try {
    const bobRes = await fetch(`${base2}/api/v1/webhooks/approval-send`, {
      method: "POST", headers: { ...headers, "x-flowcheck-idempotency-key": "bob-http" },
      body: JSON.stringify({ name: "Bob" }),
    }).then((r) => r.json()) as { runId: string; status: string };
    check("server run ids unique across restart",
      aliceRes.runId !== bobRes.runId && aliceRes.status === "waiting_approval" &&
      bobRes.status === "waiting_approval", `${aliceRes.runId} vs ${bobRes.runId}`);
    await fetch(`${base2}/api/v1/runs/approval-send/bob-http/approve`, { method: "POST", headers, body: "{}" });
    const aliceView = await fetch(`${base2}/api/v1/runs/approval-send/alice-http`, { headers })
      .then((r) => r.json()) as { run: { status: string } };
    check("server approving Bob leaves Alice waiting and sends only to Bob",
      aliceView.run.status === "waiting_approval" &&
      JSON.stringify(connectors.whatsapp.calls.map((c) => c.message)) ===
        JSON.stringify(["Hi Bob, your update is ready."]));
    const history = await fetch(`${base2}/api/v1/runs`, { headers }).then((r) => r.text());
    check("server history redacts secret fields",
      !history.includes("alice-secret-key-123456") && history.includes("[hidden]"));
  } finally {
    await second.close();
  }
}

/* 8. Long lists: all 80 recipients accounted for, never truncated
      at 50 with a silent done. Partial failure reports counts and
      alerts; a corrected list on retry is applied by identity. */
const loopWorkflow: RunnerWorkflow = {
  id: "loop-send", name: "Loop send", trigger: "row", triggerNote: "test",
  spendCapCents: 100_000, paused: false,
  steps: [
    { id: "s1", name: "For each person", kind: "loop", itemsField: "people" },
    { id: "s2", name: "Email each person", kind: "send", connector: "gmail", action: "send",
      message: "Hi {{name}}, invoice {{invoice}} for {{amount}} is due." },
  ],
};
const people = (n: number) => Array.from({ length: n }, (_, i) => ({
  name: `Person ${i + 1}`, email: `person${i + 1}@example.com`,
  invoice: `INV-${i + 1}`, amount: `$${i + 1}`,
}));
{
  const connectors = mockConnectors();
  const runner = new Runner({ connectors, sleep: noSleep });
  const run = await runner.runNow(clone(loopWorkflow), { people: people(80) }, "eighty-1");
  check("80 recipients all sent, counts account for everyone, no alert",
    run.status === "done" && connectors.gmail.calls.length === 80 &&
    run.recipientCounts?.total === 80 && run.recipientCounts?.sent === 80 &&
    run.recipientCounts?.remaining === 0 && !run.alert,
    `status=${run.status} calls=${connectors.gmail.calls.length} counts=${JSON.stringify(run.recipientCounts)}`);
}
{
  const sentMessages: string[] = [];
  const flaky: Connector = {
    async execute(_action, payload) {
      const message = String(payload.message);
      /* Person 51's original amount is refused every time; the
         corrected amount on retry is accepted. */
      if (message.includes("Person 51") && message.includes("$51 "))
        throw new ConnectorNotSentError("gmail refused the request (mock permanent failure, nothing sent)");
      sentMessages.push(message);
      return { detail: `sent ${message}` };
    },
  };
  const runner = new Runner({ connectors: { ...mockConnectors(), gmail: flaky as never }, sleep: noSleep });
  const run = await runner.runNow(clone(loopWorkflow), { people: people(80) }, "eighty-partial");
  check("partial loop failure is failed with counts and alert, not done",
    run.status === "failed" && sentMessages.length === 50 &&
    run.recipientCounts?.sent === 50 && run.recipientCounts?.failed === 1 &&
    run.recipientCounts?.remaining === 29 &&
    Boolean(run.alert?.includes("50 sent")) && Boolean(run.alert?.includes("29 remaining")),
    `status=${run.status} sent=${sentMessages.length} counts=${JSON.stringify(run.recipientCounts)} alert=${run.alert}`);
  /* Corrected list: Person 52 removed, Person 81 added, Person 51
     amount fixed, order reversed. Already sent are skipped by
     identity, new/corrected are sent, removed is never sent. */
  const corrected = people(80)
    .filter((p) => p.name !== "Person 52")
    .map((p) => p.name === "Person 51" ? { ...p, amount: "$999" } : p)
    .reverse();
  corrected.push({ name: "Person 81", email: "person81@example.com", invoice: "INV-81", amount: "$81" });
  const retried = await runner.runNow(clone(loopWorkflow), { people: corrected }, "eighty-partial");
  check("corrected list retry skips sent, sends new and corrected, skips removed",
    retried.status === "done" && sentMessages.length === 80 &&
    sentMessages.some((m) => m.includes("Person 51") && m.includes("$999")) &&
    sentMessages.some((m) => m.includes("Person 81")) &&
    !sentMessages.some((m) => m.includes("Person 52")) &&
    new Set(sentMessages).size === 80 &&
    retried.recipientCounts?.skippedAlreadySent === 50 &&
    retried.recipientCounts?.sent === 30 &&
    retried.recipientCounts?.remaining === 0,
    `status=${retried.status} sent=${sentMessages.length} counts=${JSON.stringify(retried.recipientCounts)}`);
  check("corrected list diff is audited in history",
    retried.steps.some((s) => s.name === "Corrected list" &&
      /1 added/.test(s.detail) && /1 removed/.test(s.detail) && /kept/.test(s.detail)),
    JSON.stringify(retried.steps.filter((s) => s.name === "Corrected list")));
}
{
  const connectors = mockConnectors();
  const runner = new Runner({ connectors, sleep: noSleep });
  const run = await runner.runNow(clone(loopWorkflow),
    { people: people(MAX_LOOP_RECIPIENTS + 1) }, "too-many");
  check("over-limit list blocks explicitly with counts, nothing sent or dropped",
    run.status === "unsent" && connectors.gmail.calls.length === 0 &&
    run.recipientCounts?.remaining === MAX_LOOP_RECIPIENTS + 1 &&
    Boolean(run.alert?.includes("explicit limit")),
    `status=${run.status} counts=${JSON.stringify(run.recipientCounts)}`);
}
{
  /* Corrected list while waiting for approval applies before approval. */
  const connectors = mockConnectors();
  const runner = new Runner({ connectors, sleep: noSleep });
  const workflow: RunnerWorkflow = {
    id: "loop-approval-corrected", name: "Loop approval corrected", trigger: "form",
    triggerNote: "test", spendCapCents: 1000, paused: false,
    steps: [
      { id: "s1", name: "For each person", kind: "loop", itemsField: "people" },
      { id: "s2", name: "Owner approval", kind: "approval" },
      { id: "s3", name: "Send", kind: "send", connector: "whatsapp", action: "send", message: "Hi {{name}}" },
    ],
  };
  const run = await runner.runNow(clone(workflow),
    { people: [{ name: "Sam" }, { name: "Jo" }] }, "corrected-waiting");
  runner.enqueue(clone(workflow),
    { people: [{ name: "Sam" }, { name: "Ana" }] }, "corrected-waiting");
  await runner.approve(clone(workflow), run);
  check("corrected list while waiting approval is what sends",
    run.status === "done" &&
    JSON.stringify(connectors.whatsapp.calls.map((c) => c.message)) ===
      JSON.stringify(["Hi Sam", "Hi Ana"]));
}

/* 9. Secret redaction shapes, history, errors and export. */
{
  const shapes: [string, string][] = [
    ["Authorization: Bearer abcDEF1234567890token", "abcDEF1234567890token"],
    ["token=supersecretvalue123", "supersecretvalue123"],
    ['{"apiKey": "json-secret-key-98765"}', "json-secret-key-98765"],
    ['{"api_key":"snake-secret-98765"}', "snake-secret-98765"],
    ['{"client_secret": "client-secret-98765"}', "client-secret-98765"],
    ['{"access_token": "access-secret-98765"}', "access-secret-98765"],
    ["https://example.com/cb?access_token=query-secret-98765&x=1", "query-secret-98765"],
    ["x-api-key: header-secret-98765", "header-secret-98765"],
    ["google ya29.AHES6ZRnFakeGoogleToken1234567890", "ya29.AHES6ZRnFakeGoogleToken1234567890"],
    ["key sk_live_1234567890abcdef", "1234567890abcdef"],
    ["jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signaturepart123", "eyJhbGciOiJIUzI1NiJ9"],
    ["password=hunter2secret", "hunter2secret"],
  ];
  for (const [input, secret] of shapes)
    check(`redaction hides ${input.slice(0, 32)}...`,
      !redactSecrets(input).includes(secret) && redactSecrets(input).includes("[hidden]"),
      redactSecrets(input));
  check("redaction leaves template placeholders alone",
    redactSecrets("Hi {{name}}, token={{token}}") === "Hi {{name}}, token={{token}}");
  const deep = redactDeep({ apiKey: "deep-secret-123", nested: [{ note: "Bearer deepbearer123456" }] });
  check("deep redaction hides secret fields and values",
    !JSON.stringify(deep).includes("deep-secret-123") &&
    !JSON.stringify(deep).includes("deepbearer123456"));
  const flow = toEngineFlow({
    ...clone(approvalWorkflow),
    steps: [{ id: "s1", name: "Send", kind: "send", connector: "api", action: "call",
      message: "Call with Bearer exportsecret123456 and apiKey=json-export-secret" }],
  });
  check("workflow export contains no secrets",
    !JSON.stringify(flow).includes("exportsecret123456") &&
    !JSON.stringify(flow).includes("json-export-secret"));
  const connectors = mockConnectors();
  const runner = new Runner({ connectors, sleep: noSleep });
  const run = await runner.runNow({
    id: "secret-log", name: "Secret log", trigger: "webhook", triggerNote: "test",
    spendCapCents: 100, paused: false,
    steps: [
      { id: "s1", name: "Log", kind: "log", message: "token=logsecret123456 ya29.FakeGoogleToken123456" },
      { id: "s2", name: "Send", kind: "send", connector: "api", action: "call",
        message: "Hi {{name}} Bearer sendsecret123456" },
    ],
  }, { name: "Sam", client_secret: "event-secret-123456" }, "secret-history");
  const history = JSON.stringify(redactDeep({ run, outbox: runner.outbox(), alerts: runner.alerts }));
  check("run history, outbox and alerts contain no secrets",
    run.status === "done" &&
    !history.includes("logsecret123456") && !history.includes("sendsecret123456") &&
    !history.includes("event-secret-123456") && !history.includes("ya29.FakeGoogleToken"));
}

/* 10. History performance and retention: append-only writes, flat
       cost at 1,500 runs, snapshot not rewritten per run, retention
       trims completed only. */
{
  const dir = mkdtempSync(join(tmpdir(), "flowcheck-engine-"));
  const storePath = join(dir, "store.json");
  const store = new FileEngineStore(storePath);
  const runner = new Runner({ store, sleep: noSleep });
  const workflow: RunnerWorkflow = {
    id: "bench-log", name: "Bench log", trigger: "webhook", triggerNote: "test",
    spendCapCents: 0, paused: false,
    steps: [{ id: "s1", name: "Log", kind: "log", message: "bench {{n}}" }],
  };
  const snapshotBefore = statSync(storePath).size;
  const started = performance.now();
  let firstBatchMs = 0;
  for (let batch = 0; batch < 3; batch++) {
    const batchStart = performance.now();
    for (let i = 0; i < 500; i++) {
      const n = batch * 500 + i;
      runner.enqueue(clone(workflow), { n }, `bench-${n}`);
      await runner.processQueue();
    }
    if (batch === 0) firstBatchMs = performance.now() - batchStart;
  }
  const totalMs = performance.now() - started;
  const stats = store.stats();
  console.log(`BENCH 1500 runs: total=${Math.round(totalMs)}ms first500=${Math.round(firstBatchMs)}ms ` +
    `appends=${stats.appends} compactions=${stats.compactions} snapshotWrites=${stats.snapshotWrites}`);
  check("1500 runs append incrementally, snapshot not rewritten per run",
    stats.runs === 1500 && stats.appends >= 6000 && stats.compactions === 0 &&
    stats.snapshotWrites <= 1 && statSync(storePath).size === snapshotBefore,
    JSON.stringify(stats));
  check("1500 runs complete in reasonable time (flat append cost)",
    totalMs < 30_000, `total=${Math.round(totalMs)}ms`);
  const replayed = new FileEngineStore(storePath);
  check("append log replays all 1500 runs after restart",
    replayed.stats().runs === 1500 && replayed.getRun("bench-log:bench-1499")?.run.status === "done");
  replayed.close();
  store.close();
}
{
  const dir = mkdtempSync(join(tmpdir(), "flowcheck-engine-"));
  const store = new FileEngineStore(join(dir, "store.json"),
    { maxRuns: 50, compactAfterLines: 100_000, retentionMs: 0 });
  const mkStored = (n: number, status: string, state: string) => ({
    key: `wf:evt-${n}`,
    workflow: clone(approvalWorkflow),
    run: {
      id: `run-retention-${n}`, workflowId: "wf", workflowName: "WF", trigger: "form" as const,
      idempotencyKey: `evt-${n}`, status: status as never, state: state as never,
      steps: [], spentCents: 0, createdAt: n, updatedAt: n, nextStepIndex: 0,
      dueAt: null, loopItems: null, loopStepId: null, event: {},
    },
    updatedAt: n,
  });
  for (let n = 0; n < 80; n++) store.putRun(mkStored(n, "done", "sent"));
  store.putRun(mkStored(1000, "unknown", "unknown"));
  store.putRun(mkStored(1001, "waiting_approval", "unsent"));
  store.compact();
  const kept = store.listRuns();
  check("retention trims oldest completed, never unknown or waiting",
    kept.length <= 50 && kept.some((r) => r.key === "wf:evt-1000") &&
    kept.some((r) => r.key === "wf:evt-1001") &&
    kept.some((r) => r.key === "wf:evt-79") && !kept.some((r) => r.key === "wf:evt-0"),
    `kept=${kept.length}`);
  store.close();
}

/* 11. Workflow import validation: invalid trigger, empty step,
       unknown step and missing fields rejected everywhere. */
{
  const base = clone(approvalWorkflow);
  const cases: [string, unknown, RegExp][] = [
    ["invalid trigger", { ...base, trigger: "pigeon" }, /Trigger .* not valid/],
    ["empty step", { ...base, steps: [{}] }, /Step 1/],
    ["unknown step kind", { ...base, steps: [{ id: "s1", name: "Mystery", kind: "teleport" }] }, /kind .* not valid/],
    ["missing send message", { ...base, steps: [{ id: "s1", name: "Send", kind: "send", connector: "gmail" }] }, /no message/],
    ["missing connector", { ...base, steps: [{ id: "s1", name: "Send", kind: "send", message: "Hi" }] }, /no connector/],
    ["unknown connector", { ...base, steps: [{ id: "s1", name: "Send", kind: "send", connector: "fax", message: "Hi" }] }, /connector .* not valid/],
    ["duplicate step ids", { ...base, steps: [
      { id: "s1", name: "One", kind: "log", message: "a" },
      { id: "s1", name: "Two", kind: "log", message: "b" }] }, /unique/],
    ["delay without length", { ...base, steps: [{ id: "s1", name: "Wait", kind: "delay" }] }, /wait step/],
    ["loop with empty field", { ...base, steps: [{ id: "s1", name: "Loop", kind: "loop", itemsField: "" }] }, /loop/],
    ["condition without field", { ...base, steps: [{ id: "s1", name: "Check", kind: "condition" }] }, /condition/],
    ["no steps", { ...base, steps: [] }, /no steps/],
    ["negative spend cap", { ...base, spendCapCents: -5 }, /Spend cap/],
  ];
  for (const [name, workflow, pattern] of cases) {
    const result = validateWorkflow(workflow);
    check(`validation rejects ${name} with plain error`,
      !result.ok && result.errors.some((e) => pattern.test(e)),
      JSON.stringify(result.errors));
  }
  check("validation accepts a good workflow", validateWorkflow(base).ok);
  let enqueueThrew = false;
  try {
    new Runner({ sleep: noSleep }).enqueue({ ...base, trigger: "pigeon" as never }, {}, "bad-1");
  } catch { enqueueThrew = true; }
  check("runner refuses to run an invalid workflow", enqueueThrew);
  let importThrew = false;
  try {
    await new EngineAdapter({ mode: "mock" }).importFlow({ ...base, steps: [{}] as never });
  } catch { importThrew = true; }
  check("adapter import rejects an empty step", importThrew);
  let flowThrew = false;
  try {
    fromEngineFlow({
      displayName: "Bad", trigger: { name: "trigger", displayName: "x", type: "PIECE_TRIGGER",
        settings: {}, nextAction: { name: "step_1", displayName: "Mystery", type: "PIECE", settings: {}, nextAction: null } },
      flowcheck: { id: "bad", trigger: "pigeon" as never, triggerNote: "x", spendCapCents: 100, paused: false },
    });
  } catch { flowThrew = true; }
  check("engine flow import rejects unknown step and invalid trigger", flowThrew);
}

/* 12. Connector timeout policy: timeout is unknown outcome, never a
       blind retry; only explicit not-sent retries. */
{
  check("error classification: not-sent retries, everything else unknown",
    classifyConnectorError(new ConnectorNotSentError("refused")) === "not_sent" &&
    classifyConnectorError(new ConnectorOutcomeUnknownError("timeout")) === "unknown" &&
    classifyConnectorError(new Error("socket hang up")) === "unknown");
  const connectors = mockConnectors({ whatsapp: { timeoutTimes: 1 } });
  const runner = new Runner({ connectors, sleep: noSleep });
  const workflow = clone(template("review-request").workflow);
  const run = await runner.runNow(clone(workflow), { ...template("review-request").sampleEvent }, "timeout-1");
  check("connector timeout becomes unknown, not failed-and-retried",
    run.status === "unknown" && run.state === "unknown" && connectors.whatsapp.calls.length === 1,
    `status=${run.status} calls=${connectors.whatsapp.calls.length}`);
  const repeat = await runner.runNow(clone(workflow), { ...template("review-request").sampleEvent }, "timeout-1");
  check("timeout outcome is never blindly resent",
    repeat.status === "unknown" && connectors.whatsapp.calls.length === 1);
  const reconciled = await runner.reconcile(workflow, run, "not_sent");
  check("reconcile after timeout retries with same key, duplicate suppressed",
    reconciled.status === "done" && connectors.whatsapp.calls.length === 1);
  const generic = new Runner({
    connectors: { ...mockConnectors(), gmail: {
      async execute() { throw new Error("socket hang up"); },
    } as never },
    sleep: noSleep,
  });
  const genericRun = await generic.runNow(clone(template("invoice-reminder").workflow),
    { ...template("invoice-reminder").sampleEvent }, "generic-error-1");
  check("unexpected connector error is unknown with one attempt, no blind retry",
    genericRun.status === "unknown" &&
    genericRun.steps.find((s) => s.status === "unknown")?.attempts === 1);
}

/* 13. Second-review bugs: recipient identity, torn log, retention.
      (a) Same customer, second invoice must send; same invoice
      retry must not duplicate. Identity is recipient + subject. */
{
  check("identity includes invoice/order/job number with customerId",
    recipientKeyOf({ customerId: "C1", invoice: "INV-1" }) !==
      recipientKeyOf({ customerId: "C1", invoice: "INV-2" }) &&
    recipientKeyOf({ customerId: "C1", invoice: "INV-1" }) ===
      recipientKeyOf({ customerId: "C1", invoice: "INV-1", amount: "$99" }) &&
    recipientKeyOf({ customerId: "C1", orderId: "O-1" }) !==
      recipientKeyOf({ customerId: "C1", orderId: "O-2" }) &&
    recipientKeyOf({ email: "a@example.com", jobNumber: "J-1" }) !==
      recipientKeyOf({ email: "a@example.com", jobNumber: "J-2" }));
  const connectors = mockConnectors();
  const runner = new Runner({ connectors, sleep: noSleep });
  const run = await runner.runNow(clone(loopWorkflow), { people: [
    { name: "Sam", customerId: "C1", invoice: "INV-1", amount: "$10" },
    { name: "Sam", customerId: "C1", invoice: "INV-2", amount: "$20" },
  ] }, "second-invoice");
  check("second invoice for same customerId sends, run done with counts",
    run.status === "done" && connectors.gmail.calls.length === 2 &&
    connectors.gmail.calls[0]?.message.includes("INV-1") === true &&
    connectors.gmail.calls[1]?.message.includes("INV-2") === true &&
    run.recipientCounts?.sent === 2 && run.recipientCounts?.remaining === 0,
    `status=${run.status} calls=${JSON.stringify(connectors.gmail.calls.map((c) => c.message))}`);
  const duplicate = await runner.runNow(clone(loopWorkflow), { people: [
    { name: "Sam", customerId: "C1", invoice: "INV-1", amount: "$10" },
    { name: "Sam", customerId: "C1", invoice: "INV-2", amount: "$20" },
  ] }, "second-invoice");
  check("completed second-invoice event retry is duplicate, no resend",
    duplicate.status === "duplicate" && connectors.gmail.calls.length === 2);
}
{
  /* Same invoice listed twice is one send; a failed second invoice
     retries without resending the first. */
  const sentMessages: string[] = [];
  let inv2Fails = true;
  const flaky: Connector = {
    async execute(_action, payload) {
      const message = String(payload.message);
      if (message.includes("INV-2") && inv2Fails)
        throw new ConnectorNotSentError("gmail refused the request (mock permanent failure, nothing sent)");
      sentMessages.push(message);
      return { detail: `sent ${message}` };
    },
  };
  const runner = new Runner({ connectors: { ...mockConnectors(), gmail: flaky as never }, sleep: noSleep });
  const peopleList = [
    { name: "Sam", customerId: "C1", invoice: "INV-1", amount: "$10" },
    { name: "Sam", customerId: "C1", invoice: "INV-2", amount: "$20" },
  ];
  const failedRun = await runner.runNow(clone(loopWorkflow), { people: peopleList }, "second-invoice-retry");
  check("first invoice sent, second invoice failed, counts honest",
    failedRun.status === "failed" && sentMessages.length === 1 &&
    failedRun.recipientCounts?.sent === 1 && failedRun.recipientCounts?.failed === 1);
  inv2Fails = false;
  const retried = await runner.runNow(clone(loopWorkflow), { people: peopleList }, "second-invoice-retry");
  check("same-invoice retry skips first, sends second once",
    retried.status === "done" && sentMessages.length === 2 &&
    sentMessages[1]?.includes("INV-2") === true &&
    retried.recipientCounts?.skippedAlreadySent === 1 &&
    retried.recipientCounts?.sent === 1,
    JSON.stringify(sentMessages));
  const dupRunner = new Runner({ connectors: mockConnectors(), sleep: noSleep });
  const dupConnectors = dupRunner as unknown as { connectors: ReturnType<typeof mockConnectors> };
  void dupConnectors;
  const dupRun = await dupRunner.runNow(clone(loopWorkflow), { people: [
    { name: "Sam", customerId: "C1", invoice: "INV-1", amount: "$10" },
    { name: "Sam", customerId: "C1", invoice: "INV-1", amount: "$10" },
  ] }, "same-invoice-twice");
  check("same recipient + same invoice listed twice sends once",
    dupRun.status === "done" && dupRun.recipientCounts?.sent === 1 &&
    dupRun.recipientCounts?.skippedAlreadySent === 1 &&
    dupRun.recipientCounts?.remaining === 0,
    JSON.stringify(dupRun.recipientCounts));
}

/* (b) Two people with the same name are two recipients. A name
      alone is never a unique identity. */
{
  const keys = assignRecipientKeys([{ name: "Ali" }, { name: "Ali" }]);
  check("same-name rows get distinct row identities",
    keys.length === 2 && keys[0] !== keys[1], JSON.stringify(keys));
  const connectors = mockConnectors();
  const runner = new Runner({ connectors, sleep: noSleep });
  const workflow: RunnerWorkflow = {
    id: "same-name", name: "Same name", trigger: "form", triggerNote: "test",
    spendCapCents: 1000, paused: false,
    steps: [
      { id: "s1", name: "For each person", kind: "loop", itemsField: "people" },
      { id: "s2", name: "Send", kind: "send", connector: "whatsapp", action: "send", message: "Hi {{name}}" },
    ],
  };
  const run = await runner.runNow(clone(workflow),
    { people: [{ name: "Ali" }, { name: "Ali" }] }, "two-ali");
  check("two Ali with name only both receive the message",
    run.status === "done" && connectors.whatsapp.calls.length === 2 &&
    run.recipientCounts?.sent === 2 && run.recipientCounts?.remaining === 0,
    `status=${run.status} calls=${connectors.whatsapp.calls.length}`);
}
{
  /* Partial same-name send: retrying the identical list sends only
     the Ali who did not receive it. */
  const sentMessages: string[] = [];
  let secondFails = true;
  const flaky: Connector = {
    async execute(_action, payload) {
      const message = String(payload.message);
      if (message.includes("$2") && secondFails)
        throw new ConnectorNotSentError("whatsapp refused the request (mock permanent failure, nothing sent)");
      sentMessages.push(message);
      return { detail: `sent ${message}` };
    },
  };
  const runner = new Runner({ connectors: { ...mockConnectors(), whatsapp: flaky as never }, sleep: noSleep });
  const workflow: RunnerWorkflow = {
    id: "same-name-amount", name: "Same name amount", trigger: "form", triggerNote: "test",
    spendCapCents: 1000, paused: false,
    steps: [
      { id: "s1", name: "For each person", kind: "loop", itemsField: "people" },
      { id: "s2", name: "Send", kind: "send", connector: "whatsapp", action: "send",
        message: "Hi {{name}}, you owe {{amount}}." },
    ],
  };
  const list = [{ name: "Ali", amount: "$1" }, { name: "Ali", amount: "$2" }];
  const failedRun = await runner.runNow(clone(workflow), { people: list }, "two-ali-partial");
  check("first Ali sent, second Ali failed",
    failedRun.status === "failed" && sentMessages.length === 1);
  secondFails = false;
  const retried = await runner.runNow(clone(workflow), { people: list }, "two-ali-partial");
  check("identical-list retry sends only the second Ali",
    retried.status === "done" && sentMessages.length === 2 &&
    sentMessages[1]?.includes("$2") === true,
    JSON.stringify(sentMessages));
}

/* (c) Corrected list adding email/phone preserves the original
      identity: A already sent by name is not sent again. Ambiguous
      same-name correction stops for human confirmation. */
{
  const sentTo: string[] = [];
  let bFails = true;
  const flaky: Connector = {
    async execute(_action, payload) {
      const name = String(payload.name);
      if (name === "B" && bFails)
        throw new ConnectorNotSentError("gmail refused the request (mock permanent failure, nothing sent)");
      sentTo.push(`${name}:${String(payload.email ?? "no-email")}`);
      return { detail: `sent to ${name}` };
    },
  };
  const runner = new Runner({ connectors: { ...mockConnectors(), gmail: flaky as never }, sleep: noSleep });
  const workflow: RunnerWorkflow = {
    id: "corrected-email", name: "Corrected email", trigger: "form", triggerNote: "test",
    spendCapCents: 1000, paused: false,
    steps: [
      { id: "s1", name: "For each person", kind: "loop", itemsField: "people" },
      { id: "s2", name: "Send", kind: "send", connector: "gmail", action: "send", message: "Hi {{name}}" },
    ],
  };
  const first = await runner.runNow(clone(workflow),
    { people: [{ name: "A" }, { name: "B" }] }, "adding-email");
  check("A sent by name, B failed before correction",
    first.status === "failed" && JSON.stringify(sentTo) === JSON.stringify(["A:no-email"]));
  bFails = false;
  const retried = await runner.runNow(clone(workflow), { people: [
    { name: "A", email: "a@example.com" },
    { name: "B", email: "b@example.com" },
  ] }, "adding-email");
  check("retry adding emails does not resend A, sends B once",
    retried.status === "done" &&
    JSON.stringify(sentTo) === JSON.stringify(["A:no-email", "B:b@example.com"]) &&
    retried.recipientCounts?.skippedAlreadySent === 1,
    JSON.stringify(sentTo));
  const match = matchCorrectedRecipients(
    [{ name: "A" }], ["name:original-a"],
    [{ name: "A", phone: "+10000000000" }], new Set([0]));
  check("adding a phone preserves the original recipient identity",
    match.keys[0] === "name:original-a" && match.ambiguous.length === 0);
}
{
  /* Ambiguous: one Ali sent, the other failed, correction adds an
     email to each Ali. Which email belongs to the sent Ali is
     unknowable, so nothing new sends until a person confirms. */
  const sentTo: string[] = [];
  let secondFails = true;
  const flaky: Connector = {
    async execute(_action, payload) {
      const message = String(payload.message);
      if (message.includes("$2") && secondFails)
        throw new ConnectorNotSentError("whatsapp refused the request (mock permanent failure, nothing sent)");
      sentTo.push(`${message} -> ${String(payload.email ?? "no-email")}`);
      return { detail: "sent" };
    },
  };
  const makeRunner = () =>
    new Runner({ connectors: { ...mockConnectors(), whatsapp: flaky as never }, sleep: noSleep });
  const workflow: RunnerWorkflow = {
    id: "ambiguous-ali", name: "Ambiguous Ali", trigger: "form", triggerNote: "test",
    spendCapCents: 1000, paused: false,
    steps: [
      { id: "s1", name: "For each person", kind: "loop", itemsField: "people" },
      { id: "s2", name: "Send", kind: "send", connector: "whatsapp", action: "send",
        message: "Hi {{name}}, you owe {{amount}}." },
    ],
  };
  const runner = makeRunner();
  await runner.runNow(clone(workflow),
    { people: [{ name: "Ali", amount: "$1" }, { name: "Ali", amount: "$2" }] }, "ambiguous-1");
  secondFails = false;
  const correctedList = [
    { name: "Ali", amount: "$1", email: "ali1@example.com" },
    { name: "Ali", amount: "$2", email: "ali2@example.com" },
  ];
  const waiting = await runner.runNow(clone(workflow), { people: correctedList }, "ambiguous-1");
  check("ambiguous same-name correction needs confirmation, sends nothing new",
    waiting.status === "needs_confirmation" && sentTo.length === 1 &&
    Boolean(waiting.needsConfirmation?.reason.includes("Ali")) &&
    Boolean(waiting.alert?.includes("needs confirmation")),
    `status=${waiting.status} sent=${JSON.stringify(sentTo)}`);
  const again = await runner.runNow(clone(workflow), { people: correctedList }, "ambiguous-1");
  check("repeating the ambiguous list still sends nothing",
    again.status === "needs_confirmation" && sentTo.length === 1);
  const confirmed = await runner.approve(clone(workflow), waiting);
  check("confirming the proposed matching sends only the unsent Ali",
    confirmed.status === "done" && sentTo.length === 2 &&
    sentTo[1]?.includes("$2") === true && sentTo[1]?.includes("ali2@example.com") === true,
    JSON.stringify(sentTo));
}
{
  /* A clearer list (stable emails kept, ids added) resolves the
     ambiguity without a confirmation click. */
  const sentTo: string[] = [];
  let secondFails = true;
  const flaky: Connector = {
    async execute(_action, payload) {
      const message = String(payload.message);
      if (message.includes("$2") && secondFails)
        throw new ConnectorNotSentError("whatsapp refused the request (mock permanent failure, nothing sent)");
      sentTo.push(message);
      return { detail: "sent" };
    },
  };
  const runner = new Runner({ connectors: { ...mockConnectors(), whatsapp: flaky as never }, sleep: noSleep });
  const workflow: RunnerWorkflow = {
    id: "ambiguous-clearer", name: "Ambiguous clearer", trigger: "form", triggerNote: "test",
    spendCapCents: 1000, paused: false,
    steps: [
      { id: "s1", name: "For each person", kind: "loop", itemsField: "people" },
      { id: "s2", name: "Send", kind: "send", connector: "whatsapp", action: "send",
        message: "Hi {{name}}, you owe {{amount}}." },
    ],
  };
  await runner.runNow(clone(workflow),
    { people: [{ name: "Ali", amount: "$1" }, { name: "Ali", amount: "$2" }] }, "ambiguous-2");
  secondFails = false;
  const waiting = await runner.runNow(clone(workflow), { people: [
    { name: "Ali", amount: "$1", email: "ali1@example.com" },
    { name: "Ali", amount: "$2", email: "ali2@example.com" },
  ] }, "ambiguous-2");
  check("ambiguous correction waits before clearer list",
    waiting.status === "needs_confirmation" && sentTo.length === 1);
  const resolved = await runner.runNow(clone(workflow), { people: [
    { name: "Ali", amount: "$1", email: "ali1@example.com", customerId: "ALI-1" },
    { name: "Ali", amount: "$2", email: "ali2@example.com", customerId: "ALI-2" },
  ] }, "ambiguous-2");
  check("clearer list resolves ambiguity and sends only the unsent Ali",
    resolved.status === "done" && sentTo.length === 2 &&
    sentTo[1]?.includes("$2") === true,
    `status=${resolved.status} sent=${JSON.stringify(sentTo)}`);
}

/* (d) Half-written log line: repaired before appending, server
      restarts twice, corrupt middle line stops with quarantine. */
{
  const dir = mkdtempSync(join(tmpdir(), "flowcheck-engine-"));
  const storePath = join(dir, "store.json");
  const first = new FileEngineStore(storePath);
  first.putWorkflow(clone(approvalWorkflow));
  first.close();
  appendFileSync(`${storePath}.log`, '{"type":"run","key":"torn","value":{"run":{"id":"half-writ');
  const second = new FileEngineStore(storePath);
  check("half-written final log line is truncated on startup",
    second.stats().tornLinesRepaired === 1 &&
    second.getWorkflow("approval-send") !== null &&
    !readFileSync(`${storePath}.log`, "utf8").includes("half-writ"));
  second.putWorkflow({ ...clone(approvalWorkflow), id: "after-repair", name: "After repair" });
  second.close();
  const third = new FileEngineStore(storePath);
  check("store restarts cleanly twice after torn-line repair, new records kept",
    third.getWorkflow("approval-send") !== null &&
    third.getWorkflow("after-repair") !== null &&
    third.stats().tornLinesRepaired === 0);
  third.close();
  /* Complete entry that lost only its newline is kept, not dropped. */
  appendFileSync(`${storePath}.log`,
    JSON.stringify({ type: "deleteRun", key: "never-existed" }));
  const fourth = new FileEngineStore(storePath);
  fourth.putWorkflow({ ...clone(approvalWorkflow), id: "after-newline", name: "After newline" });
  fourth.close();
  const fifth = new FileEngineStore(storePath);
  check("complete final entry without newline is kept and log stays valid",
    fifth.getWorkflow("after-newline") !== null);
  fifth.close();
}
{
  const dir = mkdtempSync(join(tmpdir(), "flowcheck-engine-"));
  const storePath = join(dir, "store.json");
  const connectors = mockConnectors();
  const headers = { "content-type": "application/json", authorization: "Bearer test-token" };
  const first = createEngineServer({ storePath, token: "test-token", connectors, sleep: noSleep, workerIntervalMs: 60_000 });
  const port1 = await first.listen(0, "127.0.0.1");
  await fetch(`http://127.0.0.1:${port1}/api/v1/flows/import`,
    { method: "POST", headers, body: JSON.stringify(approvalWorkflow) });
  await first.close();
  appendFileSync(`${storePath}.log`, '{"type":"outbox","key":"torn","value":{"sta');
  const second = createEngineServer({ storePath, token: "test-token", connectors, sleep: noSleep, workerIntervalMs: 60_000 });
  const port2 = await second.listen(0, "127.0.0.1");
  const triggered = await fetch(`http://127.0.0.1:${port2}/api/v1/webhooks/approval-send`, {
    method: "POST", headers: { ...headers, "x-flowcheck-idempotency-key": "after-torn" },
    body: JSON.stringify({ name: "Sam" }),
  }).then((r) => r.json()) as { status: string };
  await second.close();
  const third = createEngineServer({ storePath, token: "test-token", connectors, sleep: noSleep, workerIntervalMs: 60_000 });
  const port3 = await third.listen(0, "127.0.0.1");
  try {
    const health = await fetch(`http://127.0.0.1:${port3}/health/ready`)
      .then((r) => r.json()) as { ready: boolean };
    const runView = await fetch(`http://127.0.0.1:${port3}/api/v1/runs/approval-send/after-torn`, { headers })
      .then((r) => r.json()) as { run: { status: string } };
    check("server restarts twice after half-written log line, run kept",
      triggered.status === "waiting_approval" && health.ready === true &&
      runView.run.status === "waiting_approval",
      `triggered=${triggered.status} run=${runView.run.status}`);
  } finally {
    await third.close();
  }
}
{
  const dir = mkdtempSync(join(tmpdir(), "flowcheck-engine-"));
  const storePath = join(dir, "store.json");
  const store = new FileEngineStore(storePath);
  store.putWorkflow(clone(approvalWorkflow));
  store.close();
  appendFileSync(`${storePath}.log`, "this is not json\n");
  appendFileSync(`${storePath}.log`,
    `${JSON.stringify({ type: "deleteRun", key: "x" })}\n`);
  let error = "";
  try { new FileEngineStore(storePath); } catch (e) { error = e instanceof Error ? e.message : String(e); }
  check("corrupt middle log line stops startup with plain error and quarantine copy",
    /corrupt at line \d+/.test(error) && /quarantined/.test(error) &&
    readdirSync(dir).some((name) => name.includes(".corrupt-")),
    error);
}

/* (e) Retention never trims send records of unfinished runs, even
      with the outbox limit lowered to 20: retrying the old failed
      run must not message A twice. */
{
  const dir = mkdtempSync(join(tmpdir(), "flowcheck-engine-"));
  const storePath = join(dir, "store.json");
  const store = new FileEngineStore(storePath,
    { maxOutboxEntries: 20, maxRuns: 10_000, compactAfterLines: 100_000, retentionMs: 0 });
  const sentTo: string[] = [];
  let bFails = true;
  const flaky: Connector = {
    async execute(_action, payload) {
      const name = String(payload.name);
      if (name === "B" && bFails)
        throw new ConnectorNotSentError("gmail refused the request (mock permanent failure, nothing sent)");
      sentTo.push(name);
      return { detail: `sent to ${name}` };
    },
  };
  const runner = new Runner({
    connectors: { ...mockConnectors(), gmail: flaky as never }, store, sleep: noSleep,
  });
  const workflow: RunnerWorkflow = {
    id: "retention-loop", name: "Retention loop", trigger: "form", triggerNote: "test",
    spendCapCents: 100_000, paused: false,
    steps: [
      { id: "s1", name: "For each person", kind: "loop", itemsField: "people" },
      { id: "s2", name: "Send", kind: "send", connector: "gmail", action: "send", message: "Hi {{name}}" },
    ],
  };
  const old = await runner.runNow(clone(workflow),
    { people: [{ name: "A" }, { name: "B" }] }, "old-failed");
  check("old run: A sent, B failed before retention pressure",
    old.status === "failed" && JSON.stringify(sentTo) === JSON.stringify(["A"]));
  const single: RunnerWorkflow = {
    id: "retention-single", name: "Retention single", trigger: "form", triggerNote: "test",
    spendCapCents: 100_000, paused: false,
    steps: [{ id: "s1", name: "Send", kind: "send", connector: "gmail", action: "send", message: "Hi {{name}}" }],
  };
  for (let n = 0; n < 30; n++)
    await runner.runNow(clone(single), { name: `Done ${n}` }, `done-${n}`);
  store.compact();
  const stats = store.stats();
  check("retention at cap 20 trims completed send records, keeps unfinished run records",
    stats.outbox <= 20 &&
    store.listOutbox().some((e) => e.runKey === "retention-loop:old-failed" && e.status === "sent") &&
    store.getRun("retention-loop:old-failed")?.run.status === "failed",
    JSON.stringify(stats));
  bFails = false;
  const retried = await runner.runNow(clone(workflow),
    { people: [{ name: "A" }, { name: "B" }] }, "old-failed");
  check("retry after retention sends B once and never resends A",
    retried.status === "done" &&
    sentTo.filter((name) => name === "A").length === 1 &&
    sentTo.filter((name) => name === "B").length === 1,
    JSON.stringify(sentTo));
  store.close();
  const reopened = new FileEngineStore(storePath,
    { maxOutboxEntries: 20, retentionMs: 0 });
  check("retention-kept records survive restart",
    reopened.getRun("retention-loop:old-failed")?.run.status === "done");
  reopened.close();
}
{
  /* Age + cap trimming still removes completed history, and never
     failed/paused/unknown/waiting runs or their outbox entries. */
  const dir = mkdtempSync(join(tmpdir(), "flowcheck-engine-"));
  const store = new FileEngineStore(join(dir, "store.json"),
    { maxRuns: 20, maxOutboxEntries: 20, compactAfterLines: 100_000, retentionMs: 1000, now: () => 10_000_000 });
  const mkStored = (n: number, status: string, state: string) => ({
    key: `wf:evt-${n}`,
    workflow: clone(approvalWorkflow),
    run: {
      id: `run-retention2-${n}`, workflowId: "wf", workflowName: "WF", trigger: "form" as const,
      idempotencyKey: `evt-${n}`, status: status as never, state: state as never,
      steps: [], spentCents: 0, createdAt: n, updatedAt: n, nextStepIndex: 0,
      dueAt: null, loopItems: null, loopStepId: null, event: {},
    },
    updatedAt: n,
  });
  const mkOutbox = (n: number, status: string) => ({
    key: `wf:evt-${n}:s1:single`, runKey: `wf:evt-${n}`, workflowId: "wf",
    stepId: "s1", targetIndex: 0, recipientKey: "single",
    provider: "gmail" as const, action: "send", message: "Hi", messageHash: "h",
    status: status as never, attempts: 1, createdAt: n, updatedAt: n,
  });
  for (let n = 0; n < 40; n++) { store.putRun(mkStored(n, "done", "sent")); store.putOutbox(mkOutbox(n, "sent")); }
  const unfinished: [number, string, string][] = [
    [1000, "failed", "failed"], [1001, "paused", "paused"],
    [1002, "unknown", "unknown"], [1003, "waiting_approval", "unsent"],
    [1004, "needs_confirmation", "unsent"], [1005, "waiting_delay", "unsent"],
  ];
  for (const [n, status, state] of unfinished) {
    store.putRun(mkStored(n, status, state));
    store.putOutbox(mkOutbox(n, n === 1002 ? "unknown" : "sent"));
  }
  store.compact();
  const keptRuns = new Set(store.listRuns().map((r) => r.key));
  const keptOutbox = new Set(store.listOutbox().map((e) => e.runKey));
  check("retention trims completed only, keeps every unfinished run and send record",
    unfinished.every(([n]) => keptRuns.has(`wf:evt-${n}`) && keptOutbox.has(`wf:evt-${n}`)) &&
    keptRuns.size <= 20 + unfinished.length,
    `runs=${keptRuns.size} outbox=${keptOutbox.size}`);
  store.close();
}

/* 14. Regressions for persistent write safety and key ambiguity. */
{
  check("run keys preserve legacy format for safe components",
    runKeyOf("sales", "invoice-1") === "sales:invoice-1");
  let collisionRejected = false;
  try { runKeyOf("sales:a", "invoice-1"); } catch { collisionRejected = true; }
  check("run-key separator in workflow IDs is rejected", collisionRejected);
  let eventRejected = false;
  try { runKeyOf("sales", "a:invoice-1"); } catch { eventRejected = true; }
  check("run-key separator in idempotency keys is rejected", eventRejected);

  const dir = mkdtempSync(join(tmpdir(), "flowcheck-store-validation-"));
  let zeroThresholdRejected = false;
  try { new FileEngineStore(join(dir, "bad.json"), { compactAfterLines: 0 }); }
  catch { zeroThresholdRejected = true; }
  check("store rejects zero compaction threshold", zeroThresholdRejected);
  const closedStore = new FileEngineStore(join(dir, "closed.json"));
  closedStore.close();
  let closedWriteRejected = false;
  try { closedStore.putWorkflow(clone(approvalWorkflow)); } catch { closedWriteRejected = true; }
  check("closed store rejects writes", closedWriteRejected);

  /* A colon workflow id is rejected at import, not stored and then
     failed at webhook time. */
  const colonWorkflow = clone(approvalWorkflow);
  colonWorkflow.id = "bad:flow";
  const colonResult = validateWorkflow(colonWorkflow);
  check("workflow id with run-key separator is rejected at import",
    !colonResult.ok && colonResult.errors.some((e) => e.includes("must not contain ':'")));
}

/* 14b. Worker overlap, shutdown and env config regressions. */
{
  /* 20 concurrent due-job ticks on one due delay send exactly once,
     and work enqueued mid-tick is still drained by its caller. */
  const connectors = mockConnectors();
  let clock = Date.now();
  const runner = new Runner({ connectors, now: () => clock, sleep: noSleep });
  const delayWorkflow: RunnerWorkflow = {
    id: "delay-send", name: "Delay send", trigger: "webhook", triggerNote: "test",
    spendCapCents: 100, paused: false,
    steps: [
      { id: "s1", name: "Wait", kind: "delay", delayMs: 3600_000 },
      { id: "s2", name: "Send", kind: "send", connector: "whatsapp", action: "send", message: "Hi {{name}}, reminder." },
    ],
  };
  const waiting = await runner.runNow(clone(delayWorkflow), { name: "Alice", phone: "+1000" }, "delay-1");
  check("delay run waits for its due time", waiting.status === "waiting_delay");
  clock = (waiting.dueAt ?? clock) + 1000;
  await Promise.all(Array.from({ length: 20 }, () => runner.processDueJobs()));
  check("20 concurrent worker ticks send the due delay exactly once",
    connectors.whatsapp.calls.length === 1,
    `calls=${connectors.whatsapp.calls.length}`);

  /* Adapter mock idempotency uses the same separator rule, so two
     flow/key pairs can never alias in mock mode either. */
  const adapter = new EngineAdapter({ mode: "mock" });
  await adapter.importFlow(clone(approvalWorkflow));
  let adapterColonRejected = false;
  try { await adapter.triggerWebhook("approval-send", { name: "Alice" }, "a:b"); }
  catch { adapterColonRejected = true; }
  check("adapter mock rejects run-key separator in idempotency keys", adapterColonRejected);

  /* Server close is idempotent and closes the store: writes after
     shutdown fail plainly instead of hitting a stale descriptor. */
  const dir = mkdtempSync(join(tmpdir(), "flowcheck-server-close-"));
  const app = createEngineServer({ storePath: join(dir, "store.json"), sleep: noSleep, workerIntervalMs: 60_000 });
  await app.listen(0, "127.0.0.1");
  await app.close();
  await app.close();
  let writeAfterCloseRejected = false;
  try { app.runner.registerWorkflow(clone(approvalWorkflow)); }
  catch { writeAfterCloseRejected = true; }
  check("server close is idempotent and closes the store", writeAfterCloseRejected);

  /* A set-but-invalid engine limit is a plain config error, never a
     silent fall-back to defaults. */
  const savedMaxRuns = process.env.FC_ENGINE_MAX_RUNS;
  const savedHost = process.env.FC_ENGINE_HOST;
  process.env.FC_ENGINE_MAX_RUNS = "0";
  process.env.FC_ENGINE_HOST = "127.0.0.1";
  let envRejected = false;
  try { await startEngineServerFromEnv(); }
  catch (e) { envRejected = e instanceof Error && e.message.includes("FC_ENGINE_MAX_RUNS"); }
  finally {
    if (savedMaxRuns === undefined) delete process.env.FC_ENGINE_MAX_RUNS;
    else process.env.FC_ENGINE_MAX_RUNS = savedMaxRuns;
    if (savedHost === undefined) delete process.env.FC_ENGINE_HOST;
    else process.env.FC_ENGINE_HOST = savedHost;
  }
  check("invalid FC_ENGINE_MAX_RUNS is rejected, not silently defaulted", envRejected);
}

/* 15. Honest docs: limits stated, no absolute duplicate guarantee. */
{
  const pkg = join(import.meta.dir, "..");
  const readme = readFirst([join(root, "engine/README.md"), join(pkg, "README.md")]);
  const architecture = readFirst([join(root, "engine/docs/ARCHITECTURE.md"), join(pkg, "docs/ARCHITECTURE.md")]);
  const docs = `${readme}\n${architecture}`;
  check("docs state mock connectors and no live sending",
    /mock/i.test(docs) && /not.*live|no live/i.test(docs));
  check("docs state unknown outcome reconcile instead of absolute guarantee",
    /unknown/i.test(docs) && /reconcile/i.test(docs) && /no absolute/i.test(docs));
  check("docs state real delay due times and single-process store limit",
    /due time/i.test(docs) && /single-process|one server/i.test(docs));
  check("docs state UUID run ids, recipient counts and corrected lists",
    /UUID/i.test(docs) && /remaining/i.test(docs) && /corrected list/i.test(docs));
  check("docs state append log, retention and timeout-as-unknown policy",
    /append/i.test(docs) && /retention/i.test(docs) && /timeout is never/i.test(docs));
  check("docs state import validation and secret redaction shapes",
    /invalid trigger/i.test(docs) && /ya29/i.test(docs) && /Bearer/i.test(docs));
  check("docs state recipient+subject identity, second invoice and same-name handling",
    /second invoice/i.test(docs) && /same name/i.test(docs) &&
    /needs_confirmation|confirmation/i.test(docs));
  check("docs state torn log repair and retention never trimming unfinished records",
    /half-written|torn/i.test(docs) && /never trimmed/i.test(docs) &&
    /unfinished/i.test(docs));
  check("docs state Docker untested and single-server file store limit",
    /docker/i.test(docs) && /not.*(run|tested).*live|untested/i.test(docs) &&
    /single-process|one server/i.test(docs));
}

console.log(`\nEngine bug regressions: ${passed} PASS / ${failed} FAIL`);
if (failed) process.exit(1);
