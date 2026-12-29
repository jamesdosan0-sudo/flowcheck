import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();
import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { copyText, downloadText } from "./clipboard";
import { SampleTest, track } from "./flopFix";
import { EasyBuilder } from "./easyBuilder";
import { CanvasEditor } from "./canvas";
import { AiPanel } from "./aiPanel";
import { api } from "./api";
import { FreeLlmCreatePanel, UseWithAnyLlmPanel, type LlmPackResult } from "./llmPanel";
import { AddToMyFlowsButton } from "./myFlows";
import {
  PALETTE, TEMPLATES, draftConnections, draftFromProblem, exportWorkflowJson, newStep, paletteByKind, sanitizeDraft, validateDraft,
  type BuilderDraft, type BuilderStep,
} from "./builderLogic";

/* Mobile-first builder: a vertical step list is the primary surface (no
   sideways canvas to pinch or drag on a phone). Steps are edited in a
   bottom sheet, new steps come from an add-step sheet, and a sticky
   thumb bar keeps Add step / Validate / Save / Download in reach.
   The draft autosaves to this browser on every change and resumes
   after a tab switch or reload. */

function useDraft(initial?: BuilderDraft) {
  const [draft, setDraft] = useState<BuilderDraft>(() => {
    if (initial) return structuredClone(initial);
    try {
      const raw = localStorage.getItem("flowcheck-builder-draft");
      if (raw) {
        const restored = sanitizeDraft(JSON.parse(raw) as unknown);
        if (restored) return restored;
      }
    } catch { /* start fresh */ }
    return structuredClone(TEMPLATES[0]!.draft);
  });
  const [savedAt, setSavedAt] = useState<string>("");
  const firstSave = useRef(true);
  useEffect(() => {
    try {
      localStorage.setItem("flowcheck-builder-draft", JSON.stringify(draft));
      if (!firstSave.current) {
        setSavedAt(new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
      }
      firstSave.current = false;
    } catch { /* full */ }
  }, [draft]);
  return [draft, setDraft, savedAt] as const;
}

const GROUPS = ["Start (trigger)", "Send a message", "Save or fetch data", "Think and decide"] as const;

/* Right mobile keyboard and autofill for each field. */
function fieldInputProps(key: string): {
  type: string; inputMode?: "tel" | "email" | "url" | "numeric" | "text";
  autoComplete?: string; autoCapitalize?: string; spellCheck?: boolean; enterKeyHint?: "next" | "done";
} {
  switch (key) {
    case "recipientPhoneNumber":
      return { type: "tel", inputMode: "tel", autoComplete: "tel", enterKeyHint: "next" };
    case "fromEmail":
    case "toEmail":
      return { type: "email", inputMode: "email", autoComplete: "email", autoCapitalize: "none", spellCheck: false, enterKeyHint: "next" };
    case "url":
      return { type: "url", inputMode: "url", autoComplete: "url", autoCapitalize: "none", spellCheck: false, enterKeyHint: "next" };
    case "amount":
    case "batchSize":
    case "chatId":
      return { type: "number", inputMode: "numeric", enterKeyHint: "next" };
    case "path":
    case "method":
    case "channelId":
      return { type: "text", autoCapitalize: "none", spellCheck: false, enterKeyHint: "next" };
    default:
      return { type: "text", enterKeyHint: "next" };
  }
}

/* Plain-English label for what a step's branches do, so condition,
   approval and failure paths are obvious without a diagram. */
function branchLabel(step: BuilderStep): string | null {
  switch (step.kind) {
    case "manual":
    case "schedule":
    case "webhook":
      return "▶ Starts the workflow";
    case "if":
      return "◆ Condition: yes continues to the next step, no skips the send and goes to the log";
    case "approval":
      return "✋ Human approval: approved continues, rejected skips the send and goes to the log";
    case "loop":
      return "↻ Repeats the steps after it for each batch, then comes back for the next batch";
    case "whatsapp":
    case "email":
    case "slack":
    case "telegram":
      return "✉ Sends a message. If sending fails, the failure alert runs (add a Slack, Telegram or email step named “alert if sending fails”)";
    case "ai":
      return "✦ AI writes or decides. Sensitive answers still need a human approval step after it";
    default:
      return null;
  }
}

export function WorkflowBuilder({ goFixTools, initialDraft, onInitialDraftConsumed }: { unlocked?: boolean; goFixTools: () => void; goPricing?: () => void; initialDraft?: BuilderDraft; onInitialDraftConsumed?: () => void }) {
  const [draft, setDraftRaw, savedAt] = useDraft(initialDraft);
  /* Structural edits (add/duplicate/delete/reorder/replace) invalidate
     explicit template connections; branch paths are then rebuilt from
     the current step order instead of pointing at stale steps. */
  const setDraft: Dispatch<SetStateAction<BuilderDraft>> = (next) => {
    setDraftRaw((prev) => {
      const value = typeof next === "function" ? (next as (d: BuilderDraft) => BuilderDraft)(prev) : next;
      const before = prev.steps.map((st) => st.id).join("|");
      const after = value.steps.map((st) => st.id).join("|");
      if (before === after) return value;
      // Canvas edits pass a fresh connections array: keep it, filtered
      // to surviving steps. List edits keep the old behaviour of
      // rebuilding branch paths from step order.
      if (value.connections && value.connections !== prev.connections) {
        const ids = new Set(value.steps.map((st) => st.id));
        return { ...value, connections: value.connections.filter((c) => ids.has(c.fromId) && ids.has(c.toId)) };
      }
      return value.connections ? { ...value, connections: undefined } : value;
    });
  };
  /* Clear the handed-in draft once loaded, so leaving and returning to
     the builder restores the user's saved edits instead of overwriting
     them with the original template. */
  useEffect(() => {
    if (initialDraft) {
      onInitialDraftConsumed?.();
      window.setTimeout(() => document.getElementById("builder-steps")?.scrollIntoView({ behavior: "smooth", block: "start" }), 120);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [problem, setProblem] = useState("");
  const [note, setNote] = useState("");
  const [toast, setToast] = useState("");
  const [showJson, setShowJson] = useState(false);
  const [exportedJson, setExportedJson] = useState("");
  const [history, setHistory] = useState<BuilderDraft[]>(() => {
    // Opening a template/Describe draft must not silently destroy the
    // autosaved draft: seed Undo with it.
    if (!initialDraft) return [];
    try {
      const raw = localStorage.getItem("flowcheck-builder-draft");
      const restored = raw ? sanitizeDraft(JSON.parse(raw) as unknown) : null;
      return restored && JSON.stringify(restored) !== JSON.stringify(initialDraft) ? [restored] : [];
    } catch { return []; }
  });
  const [importText, setImportText] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  /* Easy Mode is the default for non-developers; Advanced mode keeps
     every original control. The choice is remembered on this device. */
  const [mode, setMode] = useState<"easy" | "canvas" | "advanced">(() => {
    try { const m = localStorage.getItem("flowcheck-builder-mode"); return m === "advanced" || m === "canvas" ? m : "easy"; }
    catch { return "easy"; }
  });
  const switchMode = (m: "easy" | "canvas" | "advanced") => {
    setMode(m);
    try { localStorage.setItem("flowcheck-builder-mode", m); } catch { /* private mode */ }
    setToast(m === "easy" ? "Easy mode: answer simple questions, we build the steps." : m === "canvas" ? "Canvas mode: drag nodes, draw lines, Execute a pretend test run." : "Advanced mode: every step and setting, full control.");
  };
  const snapshot = () => setHistory((h) => [...h.slice(-29), structuredClone(draft)]);
  const undo = () => { const prev = history[history.length - 1]; if (!prev) return; setHistory((h) => h.slice(0, -1)); setDraft(prev); setEditingId(null); setToast("Undone. Your previous steps are back."); };
  const validation = useMemo(() => validateDraft(draft), [draft]);
  const json = useMemo(() => exportWorkflowJson(draft), [draft]);
  const importOk = draft.steps.length > 0 && validation.errors.length === 0;
  const editingIndex = draft.steps.findIndex((s) => s.id === editingId);
  const editingStep = editingIndex >= 0 ? draft.steps[editingIndex] : undefined;

  useEffect(() => {
    if (!editingId && !addOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setEditingId(null); setAddOpen(false); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editingId, addOpen]);

  const guide = [
    { label: "Name your workflow", done: Boolean(draft.name.trim()) },
    { label: "Choose how it starts (a trigger step first)", done: Boolean(draft.steps[0] && paletteByKind(draft.steps[0].kind).isTrigger) },
    { label: "Add what happens next, in order", done: draft.steps.length >= 2 },
    { label: "Fill in every field (no red errors below)", done: draft.steps.length > 0 && validation.errors.length === 0 },
    { label: "Check it: blueprint passes the checker", done: importOk && validation.errors.length === 0 },
    { label: "Copy or download the JSON, free", done: Boolean(exportedJson) && exportedJson === json },
    { label: "Connect accounts, test with dummy data, then activate", done: false },
  ];
  const nextGuide = guide.findIndex((g) => !g.done);

  const updateStep = (id: string, patch: Partial<BuilderStep>) =>
    setDraft((d) => ({ ...d, steps: d.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));
  const move = (index: number, dir: -1 | 1) =>
    setDraft((d) => {
      const steps = [...d.steps];
      const target = index + dir;
      if (target < 0 || target >= steps.length) return d;
      const [item] = steps.splice(index, 1);
      if (!item) return d;
      steps.splice(target, 0, item);
      return { ...d, steps };
    });
  const scrollToStep = (id: string) =>
    window.setTimeout(() => document.getElementById(`builder-step-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 60);
  const addStep = (kind: string) => {
    const step = newStep(kind);
    snapshot();
    setDraft((d) => ({ ...d, steps: [...d.steps, step] }));
    setAddOpen(false);
    setEditingId(step.id);
    setToast(`Step added: ${paletteByKind(kind).label}. Fill in its fields, then tap Done.`);
  };
  const duplicateStep = (index: number) => {
    const s = draft.steps[index];
    if (!s) return;
    snapshot();
    const copy = { ...structuredClone(s), id: `step-${Date.now()}-copy`, name: `${s.name} copy` };
    setDraft((d) => ({ ...d, steps: [...d.steps.slice(0, index + 1), copy, ...d.steps.slice(index + 1)] }));
    setEditingId(copy.id);
    setToast(`Step ${index + 1} duplicated. Edit the copy now.`);
  };
  const deleteStep = (index: number) => {
    const s = draft.steps[index];
    if (!s) return;
    snapshot();
    setDraft((d) => ({ ...d, steps: d.steps.filter((x) => x.id !== s.id) }));
    setEditingId(null);
    setToast(`Step ${index + 1} deleted. Undo brings it back.`);
  };

  function validateAndJump() {
    if (!validation.errors.length) {
      setToast("✓ Validate passed: every required field is filled in. Copy, share or download below.");
      document.getElementById("builder-export")?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    const first = validation.errors[0] ?? "";
    const match = first.match(/^Step (\d+)/);
    const step = match ? draft.steps[Number(match[1]) - 1] : undefined;
    setToast(`${validation.errors.length} thing${validation.errors.length === 1 ? "" : "s"} to fix. First: ${first}`);
    if (step) { setEditingId(step.id); scrollToStep(step.id); }
    else document.getElementById("builder-export")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function saveNow() {
    try {
      localStorage.setItem("flowcheck-builder-draft", JSON.stringify(draft));
      setToast("Saved on this device. Leave and come back any time; your draft resumes here.");
    } catch {
      setToast("This browser blocked saving. Download your workflow plan to keep it.");
    }
  }
  async function copyJson() {
    try {
      await copyText(json);
      setExportedJson(json); track("builder_exported", { view: "copy" });
      setNote("Copied, free. This is your workflow plan. Keep it with your setup notes and connect your accounts before turning it on.");
      setToast("Workflow plan copied.");
    } catch {
      setShowJson(true);
      setNote("Copying was blocked here. Use Download instead, or switch to Advanced mode to see the file contents.");
    }
  }
  function downloadJson() {
    downloadText(`${draft.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "my-workflow"}.json`, json);
    setExportedJson(json); track("builder_exported", { view: "download" });
    setNote("Downloaded, free. Test the run with sample data in Easy Mode; live sending needs your own accounts connected in production.");
    setToast("Workflow plan downloaded.");
  }
  function importJson() {
    if (importText.length > 2_000_000) { setNote("That blueprint is too large to import here (over 2,000,000 characters)."); return; }
    let parsed: unknown;
    try { parsed = JSON.parse(importText); } catch { setNote("That is not valid JSON. Copy the whole blueprint file, including the first { and last }."); return; }
    const restored = sanitizeDraft(parsed);
    if (!restored) { setNote("That file does not contain a usable FlowCheck blueprint with steps."); return; }
    snapshot();
    setDraft(restored);
    setImportText("");
    setNote(`Imported “${restored.name}” with ${restored.steps.length} steps. Secret-shaped fields were dropped. Check every field before setup; Undo brings back your previous draft.`);
    setToast("Blueprint imported. Check the steps below.");
  }
  async function shareJson() {
    const title = draft.name.trim() || "My workflow";
    if (typeof navigator !== "undefined" && "share" in navigator) {
      try {
        await navigator.share({ title: `FlowCheck workflow plan: ${title}`, text: json });
        setExportedJson(json); track("builder_exported", { view: "share" });
        setToast("Shared. Connect your accounts and test with sample data before turning it on.");
        return;
      } catch (e) {
        if (e instanceof Error && e.name === "AbortError") return;
      }
    }
    await copyJson();
  }

  const barButton = "flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-2 text-xs font-bold leading-tight";

  return (
    <section className={`${mode === "easy" ? "pb-28" : "pb-48"} pt-6 sm:pb-36 sm:pt-10`}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-3xl font-extrabold tracking-tight">Create your own workflow</h2>
        <span className="rounded-md bg-[var(--teal)] px-2 py-1 font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--on-teal)]">Free</span>
      </div>
      <p className="mt-3 max-w-2xl leading-relaxed text-[var(--dim)]">
        {mode === "canvas"
          ? "See your workflow as nodes and lines. Drag nodes, connect Yes and No branches, and Execute a pretend test run. Honest limit: test runs use sample data; sending for real needs your own accounts connected in setup."
          : mode === "easy"
          ? "Answer simple questions and we build the steps for you. No code and no technical words. Honest limit: this makes your plan; sending for real needs your own WhatsApp or email account connected in setup."
          : "Build it on your phone in plain English, one step at a time, and export your FlowCheck blueprint (JSON) free. Honest limit: this builder creates the blueprint and setup plan. Running it needs your app accounts (WhatsApp, email, sheets) connected during setup."}
      </p>
      <div className="mt-4 grid max-w-xl grid-cols-3 gap-1.5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1.5" role="group" aria-label="Builder mode">
        <button type="button" aria-pressed={mode === "easy"} onClick={() => switchMode("easy")}
          className={`min-h-12 rounded-xl px-3 py-2.5 font-bold ${mode === "easy" ? "bg-[var(--teal)] text-[var(--on-teal)]" : ""}`}>
          Easy mode<span className="block text-xs font-semibold opacity-80">Recommended, no code</span>
        </button>
        <button type="button" aria-pressed={mode === "canvas"} onClick={() => switchMode("canvas")}
          className={`min-h-12 rounded-xl px-3 py-2.5 font-bold ${mode === "canvas" ? "bg-[var(--teal)] text-[var(--on-teal)]" : ""}`}>
          Canvas<span className="block text-xs font-semibold opacity-80">Drag nodes, draw lines</span>
        </button>
        <button type="button" aria-pressed={mode === "advanced"} onClick={() => switchMode("advanced")}
          className={`min-h-12 rounded-xl px-3 py-2.5 font-bold ${mode === "advanced" ? "bg-[var(--text)] text-[var(--bg)]" : ""}`}>
          Advanced mode<span className="block text-xs font-semibold opacity-80">Full control, every setting</span>
        </button>
      </div>
      <AiPanel draft={draft} onApplyDraft={(d) => { snapshot(); setDraft(d); setToast("AI helper flow loaded. Check each step, then test it below."); }} />
      <div className="mt-4 max-w-3xl space-y-4">
        <FreeLlmCreatePanel onApplyDraft={(d) => { snapshot(); setDraft(d); setToast("Free LLM flow loaded. Check each step, then test it below."); }} />
        <UseWithAnyLlmPanel title={draft.name || "My workflow"}
          loadPack={async (provider, baseUrl, test) => await api.llmExport({
            source: "draft", definition: json, provider,
            baseUrl: baseUrl || undefined, test,
          }) as LlmPackResult} />
      </div>
      <div className="mt-4 max-w-xl">
        <AddToMyFlowsButton title={draft.name || "My workflow"} definition={json}
          source="import" workflowRef={`builder-${(draft.name || "my-workflow").toLowerCase().replace(/[^a-z0-9]+/g, "-")}`} />
        <p className="mt-1.5 text-sm text-[var(--dim)]">Save this flow to My Flows on this device, no account needed, and test it with pretend (mock) connections. Live running with real accounts is not tested yet.</p>
      </div>
      {mode === "canvas" ? (
        <CanvasEditor draft={draft} setDraft={setDraft} snapshot={snapshot} undo={undo}
          canUndo={history.length > 0} setToast={setToast} />
      ) : mode === "easy" ? (
        <EasyBuilder
          draft={draft} setDraft={setDraft} replaceDraft={(d) => setDraft(d)}
          snapshot={snapshot} undo={undo} canUndo={history.length > 0} savedAt={savedAt}
          setToast={setToast} download={downloadJson} copy={() => void copyJson()} share={() => void shareJson()}
          goFixTools={goFixTools} goAdvanced={() => switchMode("advanced")}
        />
      ) : (
      <>
      <p role="status" className="mt-2 text-sm font-medium text-[var(--dim)]">
        {savedAt ? `✓ Autosaved on this device at ${savedAt}. Reload or switch tabs and your draft is still here.` : "Your draft autosaves on this device as you type."}
      </p>

      {/* Start points first on mobile: describe, template, or blank. */}
      <h3 className="mt-7 font-extrabold">Start from a problem, a template, or blank</h3>
      <form
        className="mt-3 flex max-w-2xl flex-col gap-2 sm:flex-row"
        onSubmit={(e) => { e.preventDefault(); if (problem.trim()) { snapshot(); setDraft(draftFromProblem(problem)); setNote("Starter workflow created from your problem. Tap Edit on each step and fill the empty fields."); setToast("Starter workflow created. Edit each step below."); } else setNote("Describe your problem first, in plain words — for example: I run a gym and need WhatsApp trial reminders."); }}
      >
        <input aria-label="Describe your problem" value={problem} onChange={(e) => setProblem(e.target.value)} placeholder="I run a gym and need WhatsApp trial reminders" enterKeyHint="go" autoComplete="off" className="min-h-12 min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-3 outline-none" />
        <button type="submit" className="min-h-12 rounded-xl bg-[var(--accent)] px-5 py-3 font-semibold text-[var(--on-accent)]">Build starter</button>
      </form>
      <p className="mt-2 text-sm text-[var(--dim)]">Typing is hard on a phone? Tap the microphone on your keyboard and say the problem out loud.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {TEMPLATES.map((t) => (
          <button key={t.id} type="button" title={t.plain} onClick={() => { snapshot(); setDraft(structuredClone(t.draft)); setNote(`${t.label} loaded. ${t.plain}`); }} className="min-h-12 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-semibold">
            {t.label}
          </button>
        ))}
      </div>
      {note && <p role="status" className="mt-3 max-w-2xl text-sm font-medium">{note}</p>}

      <label className="mt-7 block max-w-xl text-sm font-bold">
        Workflow name
        <input aria-label="Workflow name" value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} placeholder="My workflow" enterKeyHint="done" className="mt-1.5 min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-3 text-base font-medium outline-none" />
      </label>

      {draft.agent && (
        <details className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 text-sm leading-relaxed">
          <summary className="flex min-h-12 cursor-pointer items-center font-extrabold">Included agent blueprint: {draft.agent.name}</summary>
          <p className="mt-1 text-[var(--dim)]">{draft.agent.role}. {draft.agent.goal}</p>
          <p className="mt-2"><strong>Prompt:</strong> {draft.agent.prompt}</p>
          <p className="mt-2"><strong>Tools:</strong> {draft.agent.tools.join(", ")}</p>
          <p className="mt-1"><strong>Memory:</strong> {draft.agent.memoryFields.join(", ")}</p>
          <div className="mt-2"><strong>Decision rules</strong>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-[var(--dim)]">{draft.agent.decisionRules.map((r) => <li key={r}>{r}</li>)}</ul></div>
          <div className="mt-2"><strong>Human approval</strong>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-[var(--dim)]">{draft.agent.approvalPoints.map((r) => <li key={r}>{r}</li>)}</ul></div>
          <div className="mt-2"><strong>Guardrails</strong>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-[var(--dim)]">{draft.agent.guardrails.map((r) => <li key={r}>{r}</li>)}</ul></div>
          <p className="mt-2"><strong>Escalation:</strong> {draft.agent.escalation}</p>
          <div className="mt-2"><strong>Demo conversation</strong>
            {draft.agent.demo.map((d, i) => <p key={i} className="mt-1 text-[var(--dim)]"><strong className="text-[var(--text)]">{d.from}:</strong> {d.text}</p>)}
          </div>
          <p className="mt-2 text-[var(--dim)]">This agent blueprint travels inside the downloaded JSON file.</p>
        </details>
      )}

      <div id="builder-steps" className="mt-7 flex scroll-mt-4 flex-wrap items-center gap-3">
        <h3 className="font-extrabold">Your workflow, top to bottom</h3>
        <button type="button" disabled={!history.length} onClick={undo} className="min-h-12 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-semibold disabled:opacity-40">Undo last change</button>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">Steps run in this order. Tap Edit on a step to change it; use ↑ and ↓ to reorder.</p>

      {draft.steps.length ? (
        <ol className="mt-4" aria-label={`Workflow steps: ${draft.steps.map((s) => s.name).join(", then ")}`}>
          {draft.steps.map((s, i) => {
            const item = paletteByKind(s.kind);
            const missing = item.fields.filter((f) => f.required && !(s.fields[f.key] ?? "").trim());
            const filled = item.fields.filter((f) => (s.fields[f.key] ?? "").trim());
            const branch = branchLabel(s);
            return (
              <li key={s.id}>
                {i > 0 && <p aria-hidden="true" className="py-1 text-center text-lg leading-none text-[var(--dim)]">↓</p>}
                <article id={`builder-step-${s.id}`} className="scroll-mt-24 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
                  <div className="flex items-start gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] font-mono text-sm font-bold text-[var(--on-accent)]">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <h4 className="break-words font-extrabold leading-snug">{s.name || item.label}</h4>
                      <p className="mt-0.5 text-sm text-[var(--dim)]"><strong className="text-[var(--text)]">{item.label}.</strong> {item.plain}</p>
                      {branch && <p className="mt-1.5 rounded-lg bg-[var(--surface2)] px-3 py-2 text-sm font-medium">{branch}</p>}
                      {item.needsAccount && <p className="mt-1.5 text-sm text-[var(--dim)]">Needs account connected during setup: {item.needsAccount}.</p>}
                      {filled.length > 0 && (
                        <ul className="mt-2 space-y-1 text-sm text-[var(--dim)]">
                          {filled.map((f) => (
                            <li key={f.key} className="break-words"><strong className="text-[var(--text)]">{f.label}:</strong> {(s.fields[f.key] ?? "").slice(0, 120)}</li>
                          ))}
                        </ul>
                      )}
                      <p className={`mt-2 text-sm font-bold ${missing.length ? "text-[var(--accent)]" : "text-[var(--teal)]"}`}>
                        {missing.length ? `✕ ${missing.length} field${missing.length === 1 ? "" : "s"} to fill: ${missing.map((f) => f.label).join(", ")}` : "✓ Ready"}
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 grid grid-cols-[1fr_auto_auto] gap-2">
                    <button type="button" aria-label={`Edit step ${i + 1}: ${s.name || item.label}`} onClick={() => setEditingId(s.id)}
                      className="min-h-12 rounded-xl bg-[var(--teal)] px-4 py-3 font-semibold text-[var(--on-teal)]">Edit step</button>
                    <button type="button" aria-label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => { snapshot(); move(i, -1); setToast(`Step ${i + 1} moved up.`); }}
                      className="min-h-12 min-w-12 rounded-xl border border-[var(--border)] px-3 text-lg font-bold disabled:opacity-40">↑</button>
                    <button type="button" aria-label={`Move step ${i + 1} down`} disabled={i === draft.steps.length - 1} onClick={() => { snapshot(); move(i, 1); setToast(`Step ${i + 1} moved down.`); }}
                      className="min-h-12 min-w-12 rounded-xl border border-[var(--border)] px-3 text-lg font-bold disabled:opacity-40">↓</button>
                  </div>
                </article>
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="mt-4 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-5">
          <p className="font-bold">No steps yet.</p>
          <p className="mt-1 text-sm text-[var(--dim)]">Add a Start step first (how the workflow begins), then add what happens next.</p>
          <button type="button" onClick={() => setAddOpen(true)} className="mt-3 min-h-12 w-full rounded-xl bg-[var(--teal)] px-5 py-3 font-semibold text-[var(--on-teal)] sm:w-auto">+ Add your first step</button>
        </div>
      )}

      {draftConnections(draft).some((c) => c.branch !== "main") && (
        <div className="mt-4 rounded-2xl bg-[var(--surface2)] p-4">
          <h4 className="font-extrabold">Branch paths in plain English</h4>
          <ul className="mt-2 space-y-1.5 text-sm text-[var(--dim)]">
            {draftConnections(draft).filter((c) => c.branch !== "main").map((c, i) => {
              const from = draft.steps.find((st) => st.id === c.fromId);
              const to = draft.steps.find((st) => st.id === c.toId);
              const word = c.branch === "true" ? "If yes" : c.branch === "false" ? "If no" : c.branch === "approved" ? "If approved" : c.branch === "rejected" ? "If rejected" : c.branch === "error" ? "Only if sending fails" : "Repeat for each batch";
              return <li key={i}><strong className="text-[var(--text)]">{word}:</strong> {from?.name} → {to?.name}</li>;
            })}
          </ul>
        </div>
      )}

      {/* Setup Assistant guide for creation, free for everyone,
          collapsed so it never pushes the steps off a phone screen.
          No ads inside the builder. */}
      {(
        <details className="mt-6 rounded-3xl border border-[var(--accent)] bg-[var(--surface)] p-5">
          <summary className="flex min-h-12 cursor-pointer items-center font-extrabold">
            Setup Assistant{nextGuide >= 0 ? `: next, ${guide[nextGuide]?.label}` : ": all building steps done"}
          </summary>
          <p className="mt-1 text-sm text-[var(--dim)]">A guided checklist in the product, not a live human or chat AI. It ticks itself off as you build.</p>
          <ol className="mt-3 space-y-2 text-sm">
            {guide.map((g, i) => (
              <li key={g.label} className="flex items-center gap-2.5">
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-bold ${g.done ? "bg-[var(--teal)] text-[var(--on-teal)]" : i === nextGuide ? "bg-[var(--accent)] text-[var(--on-accent)]" : "border border-[var(--border)] text-[var(--dim)]"}`}>{g.done ? "✓" : i + 1}</span>
                <span className={g.done ? "text-[var(--dim)] line-through" : i === nextGuide ? "font-bold" : ""}>{g.label}</span>
                {i === nextGuide && <span className="rounded-md bg-[var(--accent)] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--on-accent)]">Next</span>}
              </li>
            ))}
          </ol>
        </details>
      )}


      {/* Palette stays on the page too, for browsing on larger screens. */}
      <h3 id="builder-palette" className="mt-9 scroll-mt-24 font-extrabold">Add a step</h3>
      <p className="mt-1 text-sm text-[var(--dim)]">Plain English first. New steps go at the end; reorder with ↑ and ↓.</p>
      {GROUPS.map((group) => (
        <div key={group} className="mt-4">
          <h4 className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--dim)]">{group}</h4>
          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {PALETTE.filter((p) => p.group === group).map((p) => (
              <button key={p.kind} type="button" onClick={() => addStep(p.kind)} className="min-h-12 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-left">
                <span className="font-bold">+ {p.label}</span>
                <span className="mt-1 block text-sm leading-relaxed text-[var(--dim)]">{p.plain}</span>
              </button>
            ))}
          </div>
        </div>
      ))}

      {/* Validate + export */}
      <div id="builder-export" className="mt-10 scroll-mt-24 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h3 className="text-lg font-extrabold">Check it, then export free</h3>
        {validation.errors.length > 0 ? (
          <>
            <p className="mt-2 text-sm font-medium">Tap a problem to jump straight to that step:</p>
            <ul className="mt-2 space-y-2 text-sm">
              {validation.errors.map((e) => {
                const match = e.match(/^Step (\d+)/);
                const step = match ? draft.steps[Number(match[1]) - 1] : undefined;
                return (
                  <li key={e}>
                    <button type="button" onClick={() => { if (step) { setEditingId(step.id); scrollToStep(step.id); } }}
                      className="flex min-h-12 w-full items-center gap-2 rounded-xl border border-[var(--accent)] px-3.5 py-2.5 text-left font-medium">
                      <span className="font-bold text-[var(--accent)]">✕</span><span>{e}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <p className="mt-3 flex gap-2 text-sm font-medium"><span className="font-bold text-[var(--teal)]">✓</span>All required fields are filled in.</p>
        )}
        {importOk && (
          <p className="mt-2 flex gap-2 text-sm font-medium"><span className="font-bold text-[var(--teal)]">✓</span>Blueprint check: steps and fields look ready to export.</p>
        )}
        {validation.warnings.length > 0 && (
          <details className="mt-4">
            <summary className="flex min-h-12 cursor-pointer items-center font-bold">Before you activate it ({validation.warnings.length})</summary>
            <ul className="mt-1.5 space-y-1.5 text-sm text-[var(--dim)]">
              {validation.warnings.map((w) => <li key={w} className="flex gap-2"><span className="text-[var(--amber)]">!</span>{w}</li>)}
            </ul>
          </details>
        )}
        <div className="mt-5 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          <button type="button" disabled={!draft.steps.length} onClick={() => void copyJson()} className="min-h-12 rounded-xl bg-[var(--accent)] px-4 py-3 font-semibold text-[var(--on-accent)] disabled:opacity-50">Copy JSON — free</button>
          <button type="button" disabled={!draft.steps.length} onClick={downloadJson} className="min-h-12 rounded-xl border border-[var(--border)] px-4 py-3 font-semibold disabled:opacity-50">Download JSON — free</button>
          <button type="button" disabled={!draft.steps.length} onClick={() => void shareJson()} className="min-h-12 rounded-xl border border-[var(--border)] px-4 py-3 font-semibold disabled:opacity-50">Share blueprint</button>
          <button type="button" onClick={() => setShowJson((v) => !v)} aria-expanded={showJson} className="min-h-12 rounded-xl border border-[var(--border)] px-4 py-3 font-semibold">{showJson ? "Hide JSON" : "Show JSON"}</button>
        </div>
        <p className="mt-3 rounded-xl bg-[var(--surface2)] p-3.5 text-sm font-medium">Copying or downloading gives you the blueprint plan file. The Runner MVP tests and runs workflows locally with pretend (mock) connections; live sending needs your own accounts connected in production, a sample test, and you switching it on.</p>
        {validation.errors.length > 0 && <p className="mt-2 text-sm text-[var(--dim)]">You can export now, but fix the red errors first or setup will ask for the missing pieces.</p>}
        {note && <p role="status" className="mt-3 text-sm font-medium">{note}</p>}
        {showJson && <textarea {...FIELDS.llmExport.definition} readOnly aria-label="Your workflow JSON" value={json} rows={12} onFocus={(e) => e.target.select()} className="mt-3 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] p-3 font-mono text-sm" />}
        <ol className="mt-5 list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-[var(--dim)]">
          <li>Keep this blueprint with your business notes. It is your own workflow plan.</li>
          <li>Follow the Setup Assistant checklist step by step.</li>
          <li>Connect each account the steps ask for. Credentials and API keys never belong in this file.</li>
          <li>Run it once on test data, read every step's output, fix errors, then Activate.</li>
        </ol>
        <div className="mt-5 rounded-2xl bg-[var(--surface2)] p-4">
          <h4 className="font-extrabold">Import a blueprint you exported before</h4>
          <p className="mt-1 text-sm text-[var(--dim)]">Paste the JSON here. It stays in this browser; secret-shaped fields are dropped and malformed steps are skipped. Your current draft stays available through Undo.</p>
          <textarea aria-label="Paste blueprint JSON to import" value={importText} onChange={(e) => setImportText(e.target.value)} rows={5}
            placeholder='{"format":"flowcheck-blueprint", …}' className="mt-3 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 font-mono text-sm outline-none" />
          <button type="button" disabled={!importText.trim()} onClick={importJson}
            className="mt-3 min-h-12 w-full rounded-xl bg-[var(--teal)] px-4 py-3 font-semibold text-[var(--on-teal)] disabled:opacity-50 sm:w-auto">Import blueprint</button>
        </div>
        <SampleTest title={draft.name || "your workflow"} stepNames={draft.steps.map((s) => s.name)} />
        <p className="mt-3 text-sm text-[var(--dim)]">Stuck on an error? <button type="button" onClick={goFixTools} className="inline-flex min-h-12 items-center font-semibold text-[var(--accent)] underline">Open Fix Tools</button> and paste the exact error message.</p>
      </div>

      </>
      )}
      {/* Sticky thumb bar: the four builder actions, always in reach.
          Sits above the mobile bottom navigation. */}
      {toast && (
        <div role="status" className="fixed inset-x-3 bottom-safe-offset-40 z-40 mx-auto flex max-w-xl items-center gap-3 rounded-2xl bg-[var(--text)] px-4 py-3 text-sm font-semibold text-[var(--bg)] shadow-lg sm:bottom-safe-offset-24">
          <span className="min-w-0 flex-1">{toast}</span>
          <button type="button" aria-label="Dismiss message" onClick={() => setToast("")} className="min-h-12 min-w-12 shrink-0 rounded-xl px-3 font-bold">✕</button>
        </div>
      )}
      {mode === "advanced" && (
      <div className="fixed inset-x-3 bottom-safe-offset-20 z-40 mx-auto max-w-xl rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-2 shadow-lg sm:bottom-safe-offset-4" role="toolbar" aria-label="Builder actions">
        <div className="grid grid-cols-4 gap-1.5">
          <button type="button" onClick={() => setAddOpen(true)} className={`${barButton} bg-[var(--teal)] text-[var(--on-teal)]`}>
            <span aria-hidden="true" className="text-base leading-none">+</span>Add step
          </button>
          <button type="button" onClick={validateAndJump} className={`${barButton} border border-[var(--border)]`}>
            <span aria-hidden="true" className="text-base leading-none">{validation.errors.length ? "✕" : "✓"}</span>
            Validate{validation.errors.length ? ` (${validation.errors.length})` : ""}
          </button>
          <button type="button" onClick={saveNow} className={`${barButton} border border-[var(--border)]`}>
            <span aria-hidden="true" className="text-base leading-none">▣</span>Save
          </button>
          <button type="button" disabled={!draft.steps.length} onClick={downloadJson} className={`${barButton} bg-[var(--accent)] text-[var(--on-accent)] disabled:opacity-50`}>
            <span aria-hidden="true" className="text-base leading-none">↓</span>Download
          </button>
        </div>
      </div>

      )}
      {/* Add-step bottom sheet */}
      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/50 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label="Add a step" onClick={() => setAddOpen(false)}>
          <div className="sheet-up max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-5 pb-safe sm:mx-auto sm:max-w-2xl sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-xl font-extrabold">Add a step</h3>
                <p className="mt-1 text-sm text-[var(--dim)]">It goes at the end of your workflow. You can reorder it after.</p>
              </div>
              <button type="button" autoFocus aria-label="Close add step" onClick={() => setAddOpen(false)} className="min-h-12 shrink-0 rounded-xl border border-[var(--border)] px-4 py-2.5 font-semibold">Close</button>
            </div>
            {GROUPS.map((group) => (
              <div key={group} className="mt-5">
                <h4 className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--dim)]">{group}</h4>
                <div className="mt-2 grid gap-2">
                  {PALETTE.filter((p) => p.group === group).map((p) => (
                    <button key={p.kind} type="button" aria-label={`Add step: ${p.label}`} onClick={() => addStep(p.kind)}
                      className="min-h-12 rounded-2xl border border-[var(--border)] bg-[var(--surface2)] p-4 text-left">
                      <span className="font-bold">+ {p.label}</span>
                      <span className="mt-1 block text-sm leading-relaxed text-[var(--dim)]">{p.plain}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Edit-step bottom sheet */}
      {editingStep && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/50 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={`Edit step ${editingIndex + 1}`} onClick={() => setEditingId(null)}>
          <div className="sheet-up max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-5 pb-safe sm:mx-auto sm:max-w-2xl sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">Step {editingIndex + 1} of {draft.steps.length}</p>
                <h3 className="mt-1 break-words text-xl font-extrabold">{paletteByKind(editingStep.kind).label}</h3>
              </div>
              <button type="button" autoFocus onClick={() => { setEditingId(null); scrollToStep(editingStep.id); }}
                className="min-h-12 shrink-0 rounded-xl bg-[var(--teal)] px-5 py-2.5 font-semibold text-[var(--on-teal)]">Done</button>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{paletteByKind(editingStep.kind).plain}
              {paletteByKind(editingStep.kind).needsAccount ? <> Needs account connected during setup: {paletteByKind(editingStep.kind).needsAccount}.</> : null}
            </p>
            {branchLabel(editingStep) && <p className="mt-2 rounded-lg bg-[var(--surface2)] px-3 py-2 text-sm font-medium">{branchLabel(editingStep)}</p>}
            <label className="mt-4 block text-sm font-bold">
              Step name
              <input aria-label={`Step ${editingIndex + 1} name`} value={editingStep.name}
                onChange={(e) => updateStep(editingStep.id, { name: e.target.value })}
                enterKeyHint="next" className="mt-1.5 min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3.5 py-3 font-bold outline-none" />
            </label>
            {paletteByKind(editingStep.kind).fields.map((f) => (
              <label key={f.key} className="mt-4 block text-sm font-bold">
                {f.label}{f.required ? " *" : ""}
                {f.multiline ? (
                  <textarea aria-label={`Step ${editingIndex + 1}: ${f.label}`} value={editingStep.fields[f.key] ?? ""} placeholder={f.placeholder} rows={4}
                    onChange={(e) => updateStep(editingStep.id, { fields: { ...editingStep.fields, [f.key]: e.target.value } })}
                    className="mt-1.5 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3.5 py-3 font-normal outline-none" />
                ) : (
                  <input {...fieldInputProps(f.key)} aria-label={`Step ${editingIndex + 1}: ${f.label}`} value={editingStep.fields[f.key] ?? ""} placeholder={f.placeholder}
                    onChange={(e) => updateStep(editingStep.id, { fields: { ...editingStep.fields, [f.key]: e.target.value } })}
                    className="mt-1.5 min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3.5 py-3 font-normal outline-none" />
                )}
              </label>
            ))}
            {paletteByKind(editingStep.kind).note && <p className="mt-3 text-sm text-[var(--dim)]">{paletteByKind(editingStep.kind).note}</p>}
            <p role="status" className="mt-3 text-sm font-medium text-[var(--dim)]">Changes autosave on this device as you type.</p>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button type="button" aria-label="Move this step up" disabled={editingIndex === 0}
                onClick={() => { snapshot(); move(editingIndex, -1); }} className="min-h-12 rounded-xl border border-[var(--border)] px-4 py-3 font-semibold disabled:opacity-40">↑ Move up</button>
              <button type="button" aria-label="Move this step down" disabled={editingIndex === draft.steps.length - 1}
                onClick={() => { snapshot(); move(editingIndex, 1); }} className="min-h-12 rounded-xl border border-[var(--border)] px-4 py-3 font-semibold disabled:opacity-40">↓ Move down</button>
              <button type="button" aria-label="Duplicate this step" onClick={() => duplicateStep(editingIndex)}
                className="min-h-12 rounded-xl border border-[var(--border)] px-4 py-3 font-semibold">Duplicate step</button>
              <button type="button" aria-label="Delete this step" onClick={() => deleteStep(editingIndex)}
                className="min-h-12 rounded-xl border border-[var(--accent)] px-4 py-3 font-semibold text-[var(--accent)]">Delete step</button>
            </div>
            <button type="button" onClick={() => { setEditingId(null); scrollToStep(editingStep.id); }}
              className="mt-3 min-h-12 w-full rounded-xl bg-[var(--teal)] px-5 py-3 font-semibold text-[var(--on-teal)]">Done editing</button>
          </div>
        </div>
      )}
    </section>
  );
}
