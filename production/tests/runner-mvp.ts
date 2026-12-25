/* Runner MVP phase 1 tests: queue, retries/backoff, duplicate
   protection, pause/resume, approval, spend cap, plain errors,
   mock connectors, vault/redaction, and all 10 templates end to end
   with sample data. Local/mock only; no live credentials, no live AI.
   Run: bun production/tests/runner-mvp.ts */

import {
  CONNECTIONS, MockVault, Runner, RUNNER_TEMPLATES, mockAi, mockConnectors,
  redactSecrets, type RunnerWorkflow,
} from "../../server/src/runner.js";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}
const clone = (w: RunnerWorkflow): RunnerWorkflow => structuredClone(w);

/* All 10 templates run end to end on sample data (approval ones pause
   first, then complete after a person approves). */
check("10 runner templates across 5 areas",
  RUNNER_TEMPLATES.length === 10 &&
  new Set(RUNNER_TEMPLATES.map((t) => t.area)).size === 5);
for (const t of RUNNER_TEMPLATES) {
  let clock = 1_700_000_000_000;
  const runner = new Runner({ now: () => clock, sleep: async () => {} });
  const workflow = clone(t.workflow);
  let run = await runner.runNow(workflow, structuredClone(t.sampleEvent), t.sampleKey);
  for (let guard = 0; guard < 5 && (run.status === "waiting_approval" || run.status === "waiting_delay"); guard++) {
    if (run.status === "waiting_approval") run = await runner.approve(workflow, run);
    else { clock = (run.dueAt ?? clock) + 1000; await runner.processDueJobs(); }
  }
  check(`template ${t.id} sample run done`, run.status === "done",
    `status=${run.status} steps=${JSON.stringify(run.steps.map((s) => [s.name, s.status]))}`);
  check(`template ${t.id} history per step`, run.steps.length >= workflow.steps.length - 1);
}

/* Queue + idempotency state machine: a pending repeat is not queued
   twice, a completed repeat is a duplicate, and the 1 day delay is a
   persisted due time (test clock), not a shortened sleep. */
{
  const connectors = mockConnectors();
  let clock = 1_700_000_000_000;
  const runner = new Runner({ connectors, now: () => clock, sleep: async () => {} });
  const t = RUNNER_TEMPLATES[0]!;
  const workflow = clone(t.workflow);
  const first = runner.enqueue(workflow, { ...t.sampleEvent }, "same-key");
  const pendingRepeat = runner.enqueue(workflow, { ...t.sampleEvent }, "same-key");
  check("pending repeat returns existing run, not queued twice", pendingRepeat.id === first.id);
  await runner.processQueue();
  check("run waits for its 1 day delay instead of finishing", first.status === "waiting_delay" &&
    first.dueAt === clock + 24 * 3600_000, `status=${first.status} dueAt=${first.dueAt}`);
  check("only the first message sent before the delay", connectors.whatsapp.calls.length === 1);
  clock += 24 * 3600_000 + 1000;
  await runner.processDueJobs();
  check("queued run completes after due time", first.status === "done");
  const dupe = runner.enqueue(workflow, { ...t.sampleEvent }, "same-key");
  check("completed event repeat recorded as duplicate", dupe.status === "duplicate");
  await runner.processQueue();
  check("duplicate did not send again", connectors.whatsapp.calls.length === 2,
    `calls=${connectors.whatsapp.calls.length}`);
}

/* Retries with backoff, then success. */
{
  const connectors = mockConnectors({ whatsapp: { failTimes: 2 } });
  const sleeps: number[] = [];
  const runner = new Runner({ connectors, sleep: async (ms) => { sleeps.push(ms); } });
  const t = RUNNER_TEMPLATES[3]!;
  const run = await runner.runNow(clone(t.workflow), { ...t.sampleEvent }, "retry-1");
  const send = run.steps.find((s) => s.name.includes("review"));
  check("temporary failures retry and succeed", run.status === "done" && send?.attempts === 3);
  check("backoff recorded 1s then 2s", JSON.stringify(send?.backoffMs) === "[1000,2000]",
    JSON.stringify(send?.backoffMs));
}

/* Permanent failure: plain error, suggested fix, failure alert record. */
{
  const connectors = mockConnectors({ gmail: { alwaysFail: true } });
  const runner = new Runner({ connectors });
  const t = RUNNER_TEMPLATES[2]!;
  const run = await runner.runNow(clone(t.workflow), { ...t.sampleEvent }, "fail-1");
  const failedStep = run.steps.find((s) => s.status === "failed");
  check("permanent failure stops run", run.status === "failed");
  check("plain error + suggested fix", Boolean(failedStep?.error && failedStep?.fix) &&
    !/mock|stack|undefined/i.test(failedStep?.error ?? ""));
  check("failure alert recorded for owner", runner.alerts.length === 1 && Boolean(run.alert));
}

/* Pause/resume. */
{
  const runner = new Runner();
  const t = RUNNER_TEMPLATES[8]!;
  const workflow = clone(t.workflow);
  runner.pause(workflow);
  const pausedRun = await runner.runNow(workflow, { ...t.sampleEvent }, "pause-1");
  check("paused workflow does not run", pausedRun.status === "paused");
  runner.resume(workflow);
  const resumedRun = await runner.runNow(workflow, { ...t.sampleEvent }, "pause-1");
  check("paused event retries with same key after resume, not lost", resumedRun.status === "done");
}

/* Approval: reject sends nothing; approve continues. */
{
  const connectors = mockConnectors();
  const runner = new Runner({ connectors });
  const t = RUNNER_TEMPLATES[5]!;
  const workflow = clone(t.workflow);
  const run = await runner.runNow(workflow, { ...t.sampleEvent }, "approve-1");
  check("approval step waits for a person", run.status === "waiting_approval");
  check("nothing sent before approval", connectors.gmail.calls.length === 0);
  runner.reject(workflow, run);
  check("rejected run sends nothing", run.status === "rejected" && connectors.gmail.calls.length === 0);
  const run2 = await runner.runNow(workflow, { ...t.sampleEvent }, "approve-2");
  await runner.approve(workflow, run2);
  check("approved run completes and sends", run2.status === "done" && connectors.gmail.calls.length === 1);
}

/* Spend cap stops before overspending (AI + sends). */
{
  const runner = new Runner();
  const t = RUNNER_TEMPLATES[1]!;
  const workflow = clone(t.workflow);
  workflow.spendCapCents = 3; // classify 2c, sensitive reply 2c would exceed
  const run = await runner.runNow(workflow, { ...t.sampleEvent }, "spend-1");
  check("spend cap stops the run", run.status === "failed" &&
    run.steps.some((s) => s.error?.includes("spend limit")));
  check("spend never exceeds cap", run.spentCents <= workflow.spendCapCents);
}

/* Condition false skips safely; loop sends per item. */
{
  const runner = new Runner();
  const t = RUNNER_TEMPLATES[2]!;
  const run = await runner.runNow(clone(t.workflow),
    { name: "Sam", invoice: "INV-9", amount: "$10", status: "paid" }, "cond-1");
  check("condition false skips rest safely", run.status === "done" &&
    run.steps.some((s) => s.status === "skipped"));
  const connectors = mockConnectors();
  const runner2 = new Runner({ connectors });
  const loop = RUNNER_TEMPLATES[7]!;
  const loopRun = await runner2.runNow(clone(loop.workflow), structuredClone(loop.sampleEvent), "loop-1");
  check("loop sends once per item", loopRun.status === "done" && connectors.gmail.calls.length === 3);
}

/* Mock AI deterministic + labelled; connections honest; vault/redaction. */
check("mock AI classify deterministic", mockAi("classify", "I want a refund, it is broken") === "complaint");
check("mock AI draft is customer-ready and does not echo the customer",
  !mockAi("draft", "Kitchen repair quote please").includes("Kitchen repair") &&
  !mockAi("reply", "This arrived broken").includes("arrived broken"));
check("connections start not_connected, no secrets held",
  CONNECTIONS.length === 6 && CONNECTIONS.every((c) => c.status === "not_connected" && c.secretRef === null));
{
  const vault = new MockVault();
  const ref = await vault.put("gmail", "super-secret-token-value");
  check("vault stores reference only, never the secret",
    !ref.includes("super-secret") && vault.status("gmail") === "mock");
  check("redaction hides secret shapes",
    !redactSecrets("key sk_live_1234567890abcdef and api_key=abc123").includes("1234567890"));
}

/* Triggers covered: schedule, webhook, form, email, new row. */
check("all five trigger kinds present in templates",
  ["schedule", "webhook", "form", "email", "row"].every((k) =>
    RUNNER_TEMPLATES.some((t) => t.workflow.trigger === k)));

console.log(`\nRunner MVP: ${passed} PASS / ${failed} FAIL`);
if (failed) process.exit(1);
