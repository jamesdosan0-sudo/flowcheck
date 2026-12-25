import { useState } from "react";
import { api } from "./api";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();
import { sanitizeDraft, type BuilderDraft } from "./builderLogic";

/* Optional Gemini logic helper. The key is never in the browser:
   production calls the workspace API (server env key or the
   workspace's encrypted BYOK key, opt-in + quota enforced there);
   the preview calls the server action, which uses built-in rules
   unless a server key is configured and the user opted in here.
   Every AI flow proposal is validated server-side and still needs
   human approval before anything sends. */

type AiTask = "build_flow" | "suggest_logic" | "explain_flow" | "fix_error"
  | "classify" | "draft" | "reply" | "setup_questions";

const TASKS: { id: AiTask; label: string; hint: string; needsInput: boolean }[] = [
  { id: "build_flow", label: "Build flow from plain words", hint: "Describe the job; get checked steps with condition, approval, log and failure alert.", needsInput: true },
  { id: "suggest_logic", label: "Suggest logic", hint: "Conditions, branches, loops, waits and failure handling for this flow.", needsInput: false },
  { id: "explain_flow", label: "Explain this flow", hint: "Plain-English walkthrough of the current steps.", needsInput: false },
  { id: "setup_questions", label: "Setup questions", hint: "What to decide before this flow goes live.", needsInput: false },
  { id: "fix_error", label: "Fix an error", hint: "Paste an error; get the plain meaning and safest fix.", needsInput: true },
  { id: "classify", label: "Classify a message", hint: "Sales, billing, complaint, urgent or general.", needsInput: true },
  { id: "draft", label: "Draft a message", hint: "Draft wording a person approves before sending.", needsInput: true },
  { id: "reply", label: "Draft a reply", hint: "Reply draft a person approves before sending.", needsInput: true },
];

type AiResponse = {
  ok: boolean; source: string; model: string | null; cached: boolean;
  message: string; data: Record<string, unknown> | null;
};

const inputCls = "mt-1.5 min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3.5 py-3 text-base outline-none";

export function AiPanel({ draft, onApplyDraft }: {
  draft?: BuilderDraft;
  onApplyDraft?: (draft: BuilderDraft) => void;
}) {
  const [task, setTask] = useState<AiTask>("build_flow");
  const [input, setInput] = useState("");
  const [optIn, setOptIn] = useState(false);
  const [redactPii, setRedactPii] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<AiResponse | null>(null);
  const taskMeta = TASKS.find((t) => t.id === task)!;

  async function run() {
    if (taskMeta.needsInput && !input.trim()) {
      setError(task === "build_flow"
        ? "Describe the job first, in plain words. Example: Every morning remind unpaid invoice customers by email."
        : "Paste the message or error first.");
      return;
    }
    setBusy(true); setError(""); setResult(null);
    const payload = {
      task,
      problem: task === "build_flow" ? input.trim() : undefined,
      message: ["classify", "draft", "reply"].includes(task) ? input.trim() : undefined,
      error: task === "fix_error" ? input.trim() : undefined,
      draft: draft ? { name: draft.name, steps: draft.steps, connections: draft.connections } : undefined,
    };
    try {
      /* Production workspace first: opt-in, quota, BYOK and metering
         are enforced there. Turning Gemini on from here saves the
         workspace setting when the role allows it. */
      let workspace: AiResponse | null = null;
      try {
        if (optIn) {
          await fetch("/api/workspace/ai-settings-save", {
            method: "POST", headers: { "content-type": "application/json" },
            credentials: "same-origin",
            body: JSON.stringify({ enabled: true, freeTierAcknowledged: true, redactPii }),
          }).catch(() => undefined);
        }
        const res = await fetch("/api/workspace/ai-assist", {
          method: "POST", headers: { "content-type": "application/json" },
          credentials: "same-origin", body: JSON.stringify(payload),
        });
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (res.ok && data.ok !== false) workspace = data as unknown as AiResponse;
        else if (res.status !== 401 && res.status !== 404 && typeof data.message === "string")
          workspace = { ok: false, source: "rules", model: null, cached: false, message: data.message, data: null };
      } catch { /* preview: no workspace API */ }
      if (workspace) { setResult(workspace); return; }
      const actionResult = await api.aiAssist({
        ...payload, apps: [], optIn, freeTierAcknowledged: optIn, redactPii,
      });
      setResult(actionResult as AiResponse);
    } catch {
      setError("That didn't go through. The built-in builder and rules still work; try again in a moment.");
    } finally { setBusy(false); }
  }

  const data = result?.data ?? null;
  const resultDraft = data?.draft ? sanitizeDraft(data.draft) : null;
  const list = (key: string): string[] =>
    Array.isArray(data?.[key]) ? (data[key] as unknown[]).filter((x): x is string => typeof x === "string") : [];

  return (
    <section aria-label="AI logic helper" className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-extrabold">AI logic helper</h3>
        <span className="rounded-md bg-[var(--surface2)] px-2 py-1 font-mono text-[11px] font-bold uppercase tracking-wider">
          Optional · Gemini free tier
        </span>
      </div>
      <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
        Make logic easier: build from plain words, suggest conditions/branches/loops, explain a flow,
        fix errors, or draft replies. Gemini runs <strong className="text-[var(--text)]">on the server only</strong> —
        no key ever enters your browser. FlowCheck's own checker and safety steps (approval before sending,
        log, failure alert) always have the final say, and built-in rules take over if Gemini is off or busy.
      </p>
      <label className="mt-4 block text-sm font-semibold">What should the helper do?
        <select aria-label="AI helper task" value={task} onChange={(e) => setTask(e.target.value as AiTask)} className={inputCls}>
          {TASKS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
      </label>
      <p className="mt-1 text-sm text-[var(--dim)]">{taskMeta.hint}</p>
      {taskMeta.needsInput && (
        <label className="mt-3 block text-sm font-semibold">
          {task === "build_flow" ? "Describe the job in plain words" : task === "fix_error" ? "Paste the error" : "Paste the message"}
          <textarea {...FIELDS.aiAssist.problem} aria-label="AI helper input" rows={3} value={input} onChange={(e) => setInput(e.target.value)}
            placeholder={task === "build_flow"
              ? "Every morning, remind customers with unpaid invoices by email, and follow up once if no reply"
              : "Paste here…"}
            className={inputCls} />
        </label>
      )}
      <div className="mt-4 space-y-2 rounded-2xl bg-[var(--surface2)] p-4 text-sm leading-relaxed">
        <label className="flex min-h-12 items-start gap-3 font-semibold">
          <input type="checkbox" checked={optIn} onChange={(e) => setOptIn(e.target.checked)} className="mt-1" />
          <span>Use Gemini (free tier). I understand Google may use free-tier content to improve its
            products and human reviewers may read it, so I will not send sensitive customer information.</span>
        </label>
        <label className="flex min-h-12 items-start gap-3 font-semibold">
          <input type="checkbox" checked={redactPii} onChange={(e) => setRedactPii(e.target.checked)} className="mt-1" />
          <span>Remove personal details (emails, phone numbers) before sending. Secrets are always removed, and credentials are never sent.</span>
        </label>
        <p className="text-[var(--dim)]">
          Leave Gemini off and the same helper answers with FlowCheck's built-in rules — nothing leaves FlowCheck.
          Workspace owners can add their own free Gemini key and pick the model in My Flows → AI helper.
        </p>
      </div>
      {error && <p role="alert" className="mt-3 rounded-xl border border-[var(--accent)] p-3 text-sm font-medium">{error}</p>}
      <button type="button" disabled={busy} onClick={() => void run()}
        className="mt-4 min-h-14 w-full rounded-xl bg-[var(--teal)] px-5 py-3.5 font-bold text-[var(--on-teal)] disabled:opacity-50">
        {busy ? "Working…" : optIn ? "Ask Gemini (checked by FlowCheck)" : "Use built-in rules"}
      </button>
      {result && (
        <div className="mt-4 rounded-2xl border border-[var(--border)] p-4" role="status">
          <p className="flex flex-wrap items-center gap-2 text-sm font-bold">
            <span className="rounded-md bg-[var(--surface2)] px-2 py-1 font-mono text-[11px] uppercase tracking-wider">
              {result.source === "gemini" ? `Gemini${result.model ? ` · ${result.model}` : ""}` : "Built-in rules"}
              {result.cached ? " · cached" : ""}
            </span>
          </p>
          <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{result.message}</p>
          {resultDraft && (
            <div className="mt-3">
              <p className="font-extrabold">{resultDraft.name}</p>
              <ol className="mt-2 space-y-1.5 text-sm">
                {resultDraft.steps.map((step, i) => (
                  <li key={step.id}><strong>{i + 1}. {step.name}</strong>
                    <span className="text-[var(--dim)]"> · {step.kind}</span></li>
                ))}
              </ol>
              {list("logicNotes").length > 0 && (
                <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-[var(--dim)]">
                  {list("logicNotes").map((n) => <li key={n}>{n}</li>)}
                </ul>
              )}
              {list("setupQuestions").length > 0 && (
                <>
                  <p className="mt-3 font-bold">Before it goes live</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-[var(--dim)]">
                    {list("setupQuestions").map((q) => <li key={q}>{q}</li>)}
                  </ul>
                </>
              )}
              {onApplyDraft && (
                <button type="button" onClick={() => onApplyDraft(structuredClone(resultDraft))}
                  className="mt-4 min-h-12 w-full rounded-xl bg-[var(--teal)] px-5 py-3 font-bold text-[var(--on-teal)]">
                  Use this flow in the builder
                </button>
              )}
            </div>
          )}
          {["suggestions", "questions"].map((key) => list(key).length > 0 && (
            <ul key={key} className="mt-3 list-disc space-y-1.5 pl-5 text-sm leading-relaxed">
              {list(key).map((item) => <li key={item}>{item}</li>)}
            </ul>
          ))}
          {typeof data?.explanation === "string" && (
            <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed">{data.explanation}</p>
          )}
          {typeof data?.fix === "string" && (
            <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed">{data.fix}</p>
          )}
          {typeof data?.category === "string" && (
            <p className="mt-3 text-sm">Category: <strong>{data.category}</strong>. A person still approves any reply.</p>
          )}
          {typeof data?.text === "string" && (
            <div className="mt-3 rounded-xl bg-[var(--surface2)] p-3.5 text-sm leading-relaxed">
              <p className="whitespace-pre-wrap">{data.text}</p>
              <p className="mt-2 font-semibold">Draft only — a person must approve it before anything sends.</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
