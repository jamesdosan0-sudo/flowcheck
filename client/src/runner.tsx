import { useMemo, useRef, useState } from "react";
import {
  CONNECTIONS, Runner, RUNNER_TEMPLATES,
  type ConnectorKind, type RunRecord, type RunnerWorkflow,
} from "../../server/src/runner";
import type { BuilderDraft } from "./builderLogic";
import { compileBlueprint, definitionToDraft, SAMPLE_EVENT as SHARED_SAMPLE_EVENT } from "../../server/src/flowConvert";

/* Runner MVP panel (phase 1): test with sample data, run, pause,
   approve, and read plain history/fixes on a phone. Local/mock tested:
   connections below are pretend until you connect your own accounts in
   production. Nothing real sends from this screen. */

function draftToWorkflow(draft: BuilderDraft, spendCapCents: number, paused: boolean): { workflow: RunnerWorkflow; error: string } {
  try {
    const blueprint = definitionToDraft(JSON.stringify(draft), draft.name || "My workflow");
    if (!blueprint) throw new Error("This draft is not a valid blueprint yet. Add a start step and check each step's fields.");
    const compiled = compileBlueprint(blueprint, {
      id: `draft-${draft.name || "workflow"}`, spendCapCents, paused,
    });
    return { workflow: compiled.workflow, error: "" };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "This draft cannot run on the hosted engine yet.",
      workflow: {
        id: "draft-blocked", name: draft.name || "My workflow", trigger: "schedule",
        triggerNote: "Fix the blocked step first",
        steps: [{ id: "blocked", name: "Blocked step", kind: "log", message: "Nothing ran." }],
        spendCapCents, paused: true,
      },
    };
  }
}

const SAMPLE_EVENT = SHARED_SAMPLE_EVENT;

export function RunnerPanel({ draft }: { draft: BuilderDraft }) {
  const runnerRef = useRef<Runner | null>(null);
  /* Sample clock: real waits are scheduled by due time (a 1 day wait
     really waits a day in production). In this sample screen you can
     simulate the wait finishing instead of shortening the delay. */
  const clockOffsetRef = useRef(0);
  if (!runnerRef.current)
    runnerRef.current = new Runner({ now: () => Date.now() + clockOffsetRef.current });
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [paused, setPaused] = useState(false);
  const [spendCap, setSpendCap] = useState(100);
  const [mockOn, setMockOn] = useState<Partial<Record<ConnectorKind, boolean>>>({});
  const [busy, setBusy] = useState(false);
  const [templateId, setTemplateId] = useState("");
  const compiled = useMemo(() => draftToWorkflow(draft, spendCap, paused), [draft, spendCap, paused]);
  const workflow = compiled.workflow;
  const waiting = runs.find((r) => r.status === "waiting_approval");
  const needsConfirmation = runs.find((r) => r.status === "needs_confirmation");
  const waitingDelay = runs.find((r) => r.status === "waiting_delay");
  const waitingWorkflow = useRef<RunnerWorkflow | null>(null);

  const refresh = () => setRuns([...runnerRef.current!.runs].reverse());
  const runSample = async (wf: RunnerWorkflow, event: Record<string, unknown>, key: string) => {
    setBusy(true);
    try {
      const run = await runnerRef.current!.runNow(structuredClone(wf), structuredClone(event), key);
      if (run.status === "waiting_approval" || run.status === "needs_confirmation")
        waitingWorkflow.current = structuredClone(wf);
      refresh();
    } finally { setBusy(false); }
  };

  return (
    <section aria-label="Run and test" className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <h4 className="text-lg font-extrabold">Test it, run it, see if it breaks</h4>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        Hosted-engine compiler: sample runs work here with pretend (mock) connections, clearly labelled.
        Live running with real accounts is not tested yet. In production the FlowCheck runner
        service is designed to run your workflows underneath these screens once your own Gmail,
        Sheets, WhatsApp, Slack, Telegram and API accounts are connected there and a sample test
        passes. Nothing real sends from this screen, and no password or key is ever asked for here.
      </p>

      <div className="mt-4 grid gap-2">
        {compiled.error && <p role="alert" className="rounded-xl border border-[var(--accent)] p-3 text-sm font-semibold">{compiled.error} Nothing will run until this is fixed.</p>}
        <button type="button" disabled={busy || Boolean(compiled.error)}
          onClick={() => void runSample(workflow, SAMPLE_EVENT, `sample-${Date.now()}`)}
          className="min-h-14 w-full rounded-xl bg-[var(--teal)] px-5 py-3 font-bold text-[var(--on-teal)] disabled:opacity-50">
          ▶ Test my workflow with sample data
        </button>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" aria-pressed={paused}
            onClick={async () => { setPaused(!paused); if (!paused) runnerRef.current!.pause(workflow); else { runnerRef.current!.resume(workflow); await runnerRef.current!.processDueJobs(); refresh(); } }}
            className="min-h-12 rounded-xl border border-[var(--border)] px-4 py-3 font-semibold">
            {paused ? "Resume" : "Pause"}
          </button>
          <label className="flex min-h-12 items-center gap-2 rounded-xl border border-[var(--border)] px-3 py-2 text-sm font-semibold">
            Spend cap (cents)
            <input aria-label="Spend cap in cents" type="number" inputMode="numeric" min={0} max={100000}
              value={spendCap} onChange={(e) => setSpendCap(Math.max(0, Number(e.target.value) || 0))}
              className="min-h-12 w-20 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-2 text-base" />
          </label>
        </div>
        {waiting && (
          <div className="rounded-xl bg-[var(--surface2)] p-3.5">
            <p className="text-sm font-bold">Waiting for your approval — nothing has sent.</p>
            <p className="mt-1 text-sm text-[var(--dim)]">
              {waiting.steps.find((s) => s.status === "waiting_approval")?.detail}
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" disabled={busy}
                onClick={async () => { setBusy(true); try { await runnerRef.current!.approve(waitingWorkflow.current ?? workflow, waiting); refresh(); } finally { setBusy(false); } }}
                className="min-h-12 rounded-xl bg-[var(--teal)] px-4 py-3 font-bold text-[var(--on-teal)]">Approve</button>
              <button type="button" disabled={busy}
                onClick={() => { runnerRef.current!.reject(waitingWorkflow.current ?? workflow, waiting); refresh(); }}
                className="min-h-12 rounded-xl border border-[var(--accent)] px-4 py-3 font-bold text-[var(--accent)]">Reject</button>
            </div>
          </div>
        )}
        {needsConfirmation && (
          <div className="rounded-xl bg-[var(--surface2)] p-3.5">
            <p className="text-sm font-bold">Recipient matching needs your confirmation — nothing new has sent.</p>
            <p className="mt-1 text-sm text-[var(--dim)]">
              {needsConfirmation.needsConfirmation?.reason}
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" disabled={busy}
                onClick={async () => { setBusy(true); try { await runnerRef.current!.approve(waitingWorkflow.current ?? workflow, needsConfirmation); refresh(); } finally { setBusy(false); } }}
                className="min-h-12 rounded-xl bg-[var(--teal)] px-4 py-3 font-bold text-[var(--on-teal)]">Confirm matching</button>
              <button type="button" disabled={busy}
                onClick={() => { runnerRef.current!.reject(waitingWorkflow.current ?? workflow, needsConfirmation); refresh(); }}
                className="min-h-12 rounded-xl border border-[var(--accent)] px-4 py-3 font-bold text-[var(--accent)]">Reject</button>
            </div>
          </div>
        )}
      </div>

      {waitingDelay && (
        <div className="mt-3 rounded-xl bg-[var(--surface2)] p-3.5">
          <p className="text-sm font-bold">Waiting as scheduled — the next step runs at {waitingDelay.dueAt ? new Date(waitingDelay.dueAt).toLocaleString() : "its due time"}.</p>
          <p className="mt-1 text-sm text-[var(--dim)]">In production the run is saved and continues then, even after a restart. Here you can simulate the wait finishing.</p>
          <button type="button" disabled={busy}
            onClick={async () => { setBusy(true); try { if (waitingDelay.dueAt) clockOffsetRef.current += Math.max(0, waitingDelay.dueAt - (Date.now() + clockOffsetRef.current)) + 1000; await runnerRef.current!.processDueJobs(); refresh(); } finally { setBusy(false); } }}
            className="mt-3 min-h-12 w-full rounded-xl bg-[var(--teal)] px-4 py-3 font-bold text-[var(--on-teal)] disabled:opacity-50">
            Simulate wait finished (sample only)
          </button>
        </div>
      )}

      <h5 className="mt-6 font-extrabold">Or run a tested starter template</h5>
      <p className="text-sm text-[var(--dim)]">Sales, support, invoicing, marketing and operations — each with sample data.</p>
      <div className="mt-2 grid gap-2">
        {RUNNER_TEMPLATES.map((t) => (
          <button key={t.id} type="button" disabled={busy} aria-pressed={templateId === t.id}
            onClick={() => { setTemplateId(t.id); void runSample({ ...structuredClone(t.workflow), spendCapCents: spendCap, paused }, t.sampleEvent, `${t.sampleKey}-${Date.now()}`); }}
            className="min-h-12 rounded-xl border border-[var(--border)] px-4 py-3 text-left font-semibold">
            {t.label} <span className="block text-sm font-normal text-[var(--dim)]">{t.area} · starts: {t.workflow.triggerNote}. {t.plain}</span>
          </button>
        ))}
      </div>

      <h5 className="mt-6 font-extrabold">Connections</h5>
      <ul className="mt-2 grid gap-2">
        {CONNECTIONS.map((c) => (
          <li key={c.provider} className="flex items-center justify-between gap-3 rounded-xl bg-[var(--surface2)] px-3.5 py-3">
            <span className="text-sm"><strong>{c.label}</strong>
              <span className="block text-[var(--dim)]">{mockOn[c.provider] ? "Mock on for sample runs (pretend)" : "Not connected"} · {c.note}</span>
            </span>
            <button type="button" aria-pressed={Boolean(mockOn[c.provider])}
              aria-label={`Use mock ${c.label} for sample runs`}
              onClick={() => setMockOn((m) => ({ ...m, [c.provider]: !m[c.provider] }))}
              className="min-h-12 shrink-0 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold">
              {mockOn[c.provider] ? "Mock on" : "Use mock"}
            </button>
          </li>
        ))}
      </ul>

      <h5 className="mt-6 font-extrabold">Run history</h5>
      {runs.length === 0 ? (
        <p className="mt-1 text-sm text-[var(--dim)]">No runs yet. Test with sample data and every step will show here, including what broke and how to fix it.</p>
      ) : (
        <ol className="mt-2 grid gap-3">
          {runs.map((run) => (
            <li key={run.id} className="rounded-xl border border-[var(--border)] p-3.5">
              <p className="font-bold">{run.workflowName} — {run.status.replace(/_/g, " ")}
                <span className="block text-sm font-normal text-[var(--dim)]">
                  Started by: {run.trigger} · spent {run.spentCents}c · {new Date(run.createdAt).toLocaleTimeString()}
                </span>
              </p>
              {run.alert && <p className="mt-2 rounded-lg bg-[var(--surface2)] p-2.5 text-sm font-semibold">⚠ {run.alert}</p>}
              <ol className="mt-2 grid gap-1.5 text-sm leading-relaxed">
                {run.steps.map((s, i) => (
                  <li key={`${s.stepId}-${i}`}>
                    <strong>{s.status === "done" ? "✓" : s.status === "failed" || s.status === "blocked" ? "✕" : s.status === "waiting_approval" ? "✋" : s.status === "waiting_delay" ? "⏳" : s.status === "unknown" ? "?" : "–"} {s.name}</strong>
                    {s.attempts > 1 ? ` (tried ${s.attempts} times)` : ""}: {s.detail}
                    {s.error && <span className="block font-semibold">{s.error}</span>}
                    {s.fix && <span className="block text-[var(--dim)]">Fix: {s.fix}</span>}
                  </li>
                ))}
              </ol>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
