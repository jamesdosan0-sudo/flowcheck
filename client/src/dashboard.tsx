import { useCallback, useEffect, useState } from "react";
import { missingRunData, parseRunCsv, type CsvResult } from "./runData";
import { AccountSettings } from "./accountSettings";
import { LlmKeysPanel, ProviderMatrixPanel, UseWithAnyLlmPanel, type LlmPackResult } from "./llmPanel";

/* Customer dashboard: My Flows (many flows per workspace), members
   and roles, integration settings (encrypted credentials, never
   shown back), and account settings (profile,
   billing, password, email, sessions, export, support, delete). Talks to
   /api/workspace/* on the production/standalone server; in the
   preview those endpoints do not exist and the login page says so
   before this component ever renders. */

type Flow = {
  id: string; name: string; folder: string; tags: string[]; source: string;
  archived: boolean; paused: boolean; createdAt: number; updatedAt: number;
};
type Member = { userId: string; email: string; role: string };
type Provider = {
  provider: string; label: string; authKind: string; requiredFields: string[];
  optionalFields: string[]; setupNote: string; connected: boolean;
};
type Run = { id: string; workflowId: string; status: string; detail?: string | null; createdAt: number };
type AiState = {
  settings: { enabled: boolean; freeTierAcknowledged: boolean; redactPii: boolean; model: string };
  byokConnected: boolean; serverKeyConfigured: boolean;
  modelOptions: { id: string; label: string }[]; privacyWarning: string;
  limits: { daily: number; monthly: number }; usage: { today: number; thisMonth: number };
  quotaProblem: string | null;
};
const runSummary = (run: Run): Record<string, unknown> | null => {
  try { return run.detail ? JSON.parse(run.detail) as Record<string, unknown> : null; } catch { return null; }
};

async function ws(action: string, body: Record<string, unknown> = {}): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  try {
    const res = await fetch(`/api/workspace/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok && data.ok !== false, data };
  } catch {
    return { ok: false, data: { message: "That didn't go through. Try again in a moment." } };
  }
}

const inputCls = "mt-1.5 min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3.5 py-3 text-base font-normal outline-none";
const primaryCls = "min-h-14 w-full rounded-xl bg-[var(--teal)] px-4 py-3.5 font-semibold text-[var(--on-teal)] disabled:opacity-50";
const ghostCls = "min-h-12 rounded-xl border border-[var(--border)] px-3.5 py-2.5 text-sm font-semibold disabled:opacity-50";
const chipCls = "rounded-full bg-[var(--surface2)] px-2.5 py-1 text-xs font-semibold";

const TEMPLATES: { name: string; description: string; definition: Record<string, unknown> }[] = [
  {
    name: "New lead follow-up",
    description: "When a lead arrives, save it and send a friendly first reply.",
    definition: { kind: "template", template: "lead-follow-up", steps: ["save lead", "send reply", "alert owner"] },
  },
  {
    name: "Invoice reminder",
    description: "Remind customers politely before and after an invoice is due.",
    definition: { kind: "template", template: "invoice-reminder", steps: ["check due invoices", "send reminder", "log result"] },
  },
  {
    name: "Appointment reminder",
    description: "Remind booked customers the day before their appointment.",
    definition: { kind: "template", template: "appointment-reminder", steps: ["find tomorrow's bookings", "send reminder"] },
  },
  {
    name: "Review request",
    description: "Ask happy customers for a review after the job is done.",
    definition: { kind: "template", template: "review-request", steps: ["job done", "wait 1 day", "ask for review"] },
  },
];


export function WorkspaceDashboard({ plan: _plan }: { plan: string }) {
  const [section, setSection] = useState<"flows" | "ai" | "llm" | "members" | "integrations" | "account">("flows");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [workspace, setWorkspace] = useState<{ name: string; role: string } | null>(null);
  const [usage, setUsage] = useState<Record<string, number> | null>(null);
  const [limits, setLimits] = useState<Record<string, number> | null>(null);

  const [flows, setFlows] = useState<Flow[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [folderFilter, setFolderFilter] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [addSource, setAddSource] = useState<"blank" | "describe" | "template" | "import">("describe");
  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newFolder, setNewFolder] = useState("");
  const [newTags, setNewTags] = useState("");
  const [newImport, setNewImport] = useState("");
  const [templateIndex, setTemplateIndex] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editFolder, setEditFolder] = useState("");
  const [editTags, setEditTags] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [runPanelId, setRunPanelId] = useState<string | null>(null);
  const [requiredFields, setRequiredFields] = useState<string[]>([]);
  const [runForm, setRunForm] = useState<Record<string, string>>({});
  const [csvText, setCsvText] = useState("");
  const [csv, setCsv] = useState<CsvResult | null>(null);
  const [consent, setConsent] = useState(false);
  const [triggerPanelId, setTriggerPanelId] = useState<string | null>(null);
  const [triggerState, setTriggerState] = useState<Record<string, unknown>[]>([]);
  const [schedTime, setSchedTime] = useState("09:00");
  const [schedDays, setSchedDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [schedZone, setSchedZone] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const [webhookOnce, setWebhookOnce] = useState<{ url: string; secret: string } | null>(null);
  const [history, setHistory] = useState<Run[]>([]);

  const [members, setMembers] = useState<Member[]>([]);
  const [memberEmail, setMemberEmail] = useState("");
  const [memberRole, setMemberRole] = useState("member");

  const [providers, setProviders] = useState<Provider[]>([]);
  const [connectorMode, setConnectorMode] = useState("mock");
  const [vaultReady, setVaultReady] = useState<boolean | null>(null);
  const [connectProvider, setConnectProvider] = useState<string | null>(null);
  const [credentialFields, setCredentialFields] = useState<Record<string, string>>({});

  const [ai, setAi] = useState<AiState | null>(null);
  const [aiKey, setAiKey] = useState("");
  const [lastRun, setLastRun] = useState<Record<string, unknown> | null>(null);
  const [invites, setInvites] = useState<Record<string, unknown>[]>([]);
  const [health, setHealth] = useState<Record<string, unknown>[]>([]);
  const [jobs, setJobs] = useState<Record<string, unknown>[]>([]);
  const [audit, setAudit] = useState<Record<string, unknown>[]>([]);
  const [suppressions, setSuppressions] = useState<Record<string, unknown>[]>([]);
  const [optOutRecipient, setOptOutRecipient] = useState("");
  const [reassignEmail, setReassignEmail] = useState("");
  const [inviteToken, setInviteToken] = useState("");

  const loadFlows = useCallback(async () => {
    const r = await ws("workflows", {
      query, folder: folderFilter, tag: tagFilter, archived: showArchived ? undefined : false,
    });
    if (r.ok) {
      setFlows((r.data.workflows as Flow[]) ?? []);
      setFolders((r.data.folders as string[]) ?? []);
      setTags((r.data.tags as string[]) ?? []);
    }
  }, [query, folderFilter, tagFilter, showArchived]);

  const loadMe = useCallback(async () => {
    const r = await ws("me");
    if (r.ok) {
      setWorkspace(r.data.workspace as { name: string; role: string });
      setUsage(r.data.usage as Record<string, number>);
      setLimits(r.data.limits as Record<string, number>);
      setConnectorMode(String(r.data.connectorMode ?? "mock"));
      setVaultReady(r.data.vaultConfigured === true);
      if (r.data.ai) setAi(r.data.ai as AiState);
    }
  }, []);

  useEffect(() => { void loadMe(); }, [loadMe]);
  useEffect(() => { void loadFlows(); }, [loadFlows]);
  useEffect(() => {
    if (section === "members") {
      void ws("members").then((r) => { if (r.ok) setMembers((r.data.members as Member[]) ?? []); });
      void ws("invites").then((r) => { if (r.ok) setInvites((r.data.invites as Record<string, unknown>[]) ?? []); });
    }
    if (section === "flows") void ws("jobs").then((r) => { if (r.ok) setJobs((r.data.jobs as Record<string, unknown>[]) ?? []); });
    if (section === "account") {
      void ws("audit").then((r) => { if (r.ok) setAudit((r.data.audit as Record<string, unknown>[]) ?? []); });
    }
    if (section === "integrations") void ws("integrations").then((r) => {
      if (r.ok) {
        setProviders((r.data.providers as Provider[]) ?? []);
        void ws("connector-health").then((h) => { if (h.ok) setHealth((h.data.health as Record<string, unknown>[]) ?? []); });
        void ws("suppressions").then((h) => { if (h.ok) setSuppressions((h.data.suppressions as Record<string, unknown>[]) ?? []); });
        setConnectorMode(String(r.data.connectorMode ?? "mock"));
        setVaultReady(r.data.vaultConfigured === true);
      }
    });
    if (section === "ai") void ws("ai-settings").then((r) => { if (r.ok && r.data.ai) setAi(r.data.ai as AiState); });
  }, [section]);

  async function act(action: string, body: Record<string, unknown>, done: string): Promise<boolean> {
    setBusy(true); setError(""); setNote("");
    const r = await ws(action, body);
    setBusy(false);
    if (!r.ok) { setError(String(r.data.message ?? "That didn't go through. Try again.")); return false; }
    setNote(typeof r.data.message === "string" ? r.data.message : done);
    await Promise.all([loadFlows(), loadMe()]);
    return true;
  }

  async function addFlow() {
    let definition: Record<string, unknown> = { kind: "blank", steps: [] };
    let name = newName.trim();
    if (addSource === "describe") {
      if (!newDescription.trim()) { setError("Describe the job in a sentence or two."); return; }
      definition = { kind: "describe", description: newDescription.trim() };
      if (!name) name = newDescription.trim().slice(0, 60);
    } else if (addSource === "template") {
      const t = TEMPLATES[templateIndex]!;
      definition = t.definition;
      if (!name) name = t.name;
    } else if (addSource === "import") {
      try { definition = JSON.parse(newImport) as Record<string, unknown>; }
      catch { setError("That import is not valid JSON. Paste a FlowCheck flow export and try again."); return; }
      if (!name) name = "Imported flow";
    }
    if (!name) { setError("Give the flow a name."); return; }
    const ok = await act("workflow-create", {
      name, definition: JSON.stringify(definition), source: addSource,
      folder: newFolder.trim(),
      tags: newTags.split(",").map((t) => t.trim()).filter(Boolean),
    }, `Flow "${name}" added.`);
    if (ok) { setAddOpen(false); setNewName(""); setNewDescription(""); setNewImport(""); setNewFolder(""); setNewTags(""); }
  }

  async function showHistory(flowId: string) {
    if (historyId === flowId) { setHistoryId(null); return; }
    const r = await ws("runs", { workflowId: flowId });
    setHistory(r.ok ? ((r.data.runs as Run[]) ?? []) : []);
    setHistoryId(flowId);
  }

  async function runFlow(flow: Flow, test: boolean) {
    setBusy(true); setError(""); setNote("");
    const r = await ws("run-record", {
      workflowId: flow.id, test,
      idempotencyKey: `${test ? "test" : "run"}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    });
    setBusy(false);
    if (!r.ok) { setError(String(r.data.message ?? "That run didn't go through.")); return; }
    setLastRun(r.data);
    setNote(String(r.data.message ?? "Run finished. Check History for step results."));
    await Promise.all([loadFlows(), loadMe()]);
    if (historyId === flow.id) {
      const h = await ws("runs", { workflowId: flow.id });
      if (h.ok) setHistory((h.data.runs as Run[]) ?? []);
    }
  }
  async function openRunPanel(flow: Flow) {
    if (runPanelId === flow.id) { setRunPanelId(null); return; }
    setError(""); setCsv(null); setCsvText(""); setRunForm({}); setConsent(false);
    const r = await ws("run-preview", { workflowId: flow.id });
    if (!r.ok) { setError(String(r.data.message ?? "Could not load the run form.")); return; }
    setRequiredFields((r.data.requiredFields as string[]) ?? []);
    setRunPanelId(flow.id);
  }
  async function submitRealRun(flow: Flow) {
    const rows = csv?.ok ? csv.rows : [];
    const missing = missingRunData(requiredFields, runForm, rows);
    if (missing.length) {
      setError(`Still needed before this can run: ${missing.join(", ")}. Fill the form or upload a list with those columns.`);
      return;
    }
    if (csv && !csv.ok) { setError(csv.errors.join(" ")); return; }
    setBusy(true); setError(""); setNote("");
    const event: Record<string, unknown> = { ...runForm, consentConfirmed: consent };
    if (rows.length) { event.items = rows; Object.assign(event, rows[0]); }
    const r = await ws("run-record", {
      workflowId: flow.id, test: false, event,
      idempotencyKey: `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    });
    setBusy(false);
    if (!r.ok) { setError(String(r.data.message ?? "That run didn't go through.")); return; }
    setLastRun(r.data); setRunPanelId(null);
    setNote(String(r.data.message ?? "Run started. A person approves before anything sends."));
    await Promise.all([loadFlows(), loadMe()]);
  }
  async function openTriggers(flow: Flow) {
    if (triggerPanelId === flow.id) { setTriggerPanelId(null); return; }
    setWebhookOnce(null);
    const r = await ws("triggers", { workflowId: flow.id });
    setTriggerState(r.ok ? ((r.data.triggers as Record<string, unknown>[]) ?? []) : []);
    const sched = ((r.data.triggers as Record<string, unknown>[] | undefined) ?? [])
      .find((tr) => tr.kind === "schedule");
    if (sched) {
      setSchedTime(String(sched.time ?? "09:00"));
      setSchedDays((sched.days as number[]) ?? [1, 2, 3, 4, 5]);
      setSchedZone(String(sched.timeZone ?? schedZone));
    }
    setTriggerPanelId(flow.id);
  }
  async function triggerAct(flow: Flow, action: string, body: Record<string, unknown>) {
    setBusy(true); setError(""); setNote("");
    const r = await ws(action, { workflowId: flow.id, ...body });
    setBusy(false);
    if (!r.ok) { setError(String(r.data.message ?? "That didn't go through.")); return; }
    setNote(String(r.data.message ?? "Trigger updated."));
    if (typeof r.data.webhookUrl === "string" && typeof r.data.webhookSecret === "string")
      setWebhookOnce({ url: r.data.webhookUrl, secret: r.data.webhookSecret });
    const list = await ws("triggers", { workflowId: flow.id });
    if (list.ok) setTriggerState((list.data.triggers as Record<string, unknown>[]) ?? []);
  }
  async function runAction(action: string, runId: string, flowId: string) {
    setBusy(true); setError(""); setNote("");
    const r = await ws(action, { runId });
    setBusy(false);
    if (!r.ok) { setError(String(r.data.message ?? "That didn't go through.")); return; }
    setLastRun(r.data);
    setNote(String(r.data.message ?? "Updated."));
    const h = await ws("runs", { workflowId: flowId });
    if (h.ok) setHistory((h.data.runs as Run[]) ?? []);
    await loadMe();
  }
  async function openInBuilder(flow: Flow) {
    const r = await ws("workflow-get", { workflowId: flow.id });
    const definition = r.ok ? (r.data.workflow as Record<string, unknown> | undefined)?.definition : null;
    if (typeof definition !== "string") { setError("That flow could not be opened. Try again."); return; }
    try {
      const parsed = JSON.parse(definition) as Record<string, unknown>;
      localStorage.setItem("flowcheck-builder-draft", JSON.stringify({
        name: flow.name, steps: parsed.steps ?? [], connections: parsed.connections, agent: parsed.agent,
      }));
      window.location.hash = "#/builder";
      window.location.reload();
    } catch { setError("That flow definition could not be read."); }
  }
  async function exportFlow(flow: Flow) {
    const r = await ws("workflow-get", { workflowId: flow.id });
    const definition = r.ok ? (r.data.workflow as Record<string, unknown> | undefined)?.definition : null;
    if (typeof definition !== "string") { setError("That flow could not be exported."); return; }
    const blob = new Blob([definition], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `${flow.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.json`; a.click();
    URL.revokeObjectURL(url);
    setNote("Blueprint exported. It contains no credentials.");
  }

  const flowCount = usage?.workflows ?? flows.length;
  const flowLimit = limits?.workflows;

  return (
    <div className="mt-6 space-y-4 text-left">
      <div className="rounded-2xl bg-[var(--surface2)] p-4 text-sm">
        <p className="font-bold">Workspace{workspace ? `: ${workspace.name}` : ""}{workspace ? ` · your role: ${workspace.role}` : ""}</p>
        <p className="mt-1 text-[var(--dim)]">
          Free plan (no subscription)
          {flowLimit !== undefined ? ` · ${flowCount} of ${flowLimit} flows` : ""}
          {limits ? ` · ${usage?.runsThisMonth ?? 0} of ${limits.runsPerMonth} runs this month · ${usage?.members ?? 1} of ${limits.members} members · ${usage?.credentials ?? 0} of ${limits.credentials} integrations` : ""}
        </p>
        <p className="mt-1 text-[var(--dim)]">
          Fair-use limit: 100 flows for everyone, free. Archived flows still count until deleted.
        </p>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Dashboard sections">
        {([
          ["flows", "My Flows"], ["ai", "AI helper"], ["llm", "Use with any LLM"], ["members", "Members"], ["integrations", "Integrations"],
          ["account", "Account settings"],
        ] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={section === id}
            onClick={() => { setSection(id); setError(""); }}
            className={`min-h-12 rounded-full px-4 py-2.5 text-sm font-semibold ${section === id ? "bg-[var(--text)] text-[var(--bg)]" : "border border-[var(--border)]"}`}>
            {label}
          </button>
        ))}
      </div>

      {error && <p role="alert" className="rounded-xl border border-[var(--accent)] p-3 text-sm font-medium">{error}</p>}
      {note && <p role="status" className="rounded-xl bg-[var(--surface2)] p-3 text-sm font-medium">{note}</p>}

      {section === "flows" && (
        <div className="space-y-3">
          <button type="button" onClick={() => setAddOpen((v) => !v)} className={primaryCls} aria-expanded={addOpen}>
            + Add flow
          </button>
          {addOpen && (
            <div className="space-y-3 rounded-2xl border border-[var(--border)] p-4">
              <div className="grid grid-cols-4 gap-2" role="tablist" aria-label="How to create the flow">
                {(["describe", "blank", "template", "import"] as const).map((source) => (
                  <button key={source} type="button" role="tab" aria-selected={addSource === source}
                    onClick={() => setAddSource(source)}
                    className={`min-h-12 rounded-xl px-2 py-2.5 text-sm font-semibold capitalize ${addSource === source ? "bg-[var(--text)] text-[var(--bg)]" : "border border-[var(--border)]"}`}>
                    {source}
                  </button>
                ))}
              </div>
              {addSource === "describe" && (
                <label className="block text-sm font-semibold">Describe the job
                  <textarea aria-label="Describe the job" rows={3} value={newDescription}
                    onChange={(e) => setNewDescription(e.target.value)}
                    placeholder="When a new lead arrives, save it and send a friendly reply…"
                    className={inputCls} />
                  <span className="mt-1 block text-sm font-normal text-[var(--dim)]">Built with Gemini if this workspace opted in (AI helper tab), otherwise FlowCheck rules. Either way the checker adds approval, log and failure-alert steps before it can run.</span>
                </label>
              )}
              {addSource === "template" && (
                <div className="space-y-2">
                  {TEMPLATES.map((t, i) => (
                    <button key={t.name} type="button" aria-pressed={templateIndex === i}
                      onClick={() => setTemplateIndex(i)}
                      className={`block min-h-12 w-full rounded-xl border p-3 text-left ${templateIndex === i ? "border-[var(--teal)]" : "border-[var(--border)]"}`}>
                      <span className="block font-bold">{t.name}</span>
                      <span className="block text-sm text-[var(--dim)]">{t.description}</span>
                    </button>
                  ))}
                </div>
              )}
              {addSource === "import" && (
                <label className="block text-sm font-semibold">Paste flow JSON
                  <textarea aria-label="Paste flow JSON" rows={5} value={newImport}
                    onChange={(e) => setNewImport(e.target.value)}
                    placeholder='{"name":"My flow","steps":[]}' className={`${inputCls} font-mono text-sm`} />
                </label>
              )}
              <label className="block text-sm font-semibold">Flow name
                <input aria-label="Flow name" value={newName} onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Lead follow-up" className={inputCls} />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-sm font-semibold">Folder (optional)
                  <input aria-label="Folder" value={newFolder} onChange={(e) => setNewFolder(e.target.value)}
                    placeholder="Sales" className={inputCls} />
                </label>
                <label className="block text-sm font-semibold">Tags (comma separated)
                  <input aria-label="Tags" value={newTags} onChange={(e) => setNewTags(e.target.value)}
                    placeholder="leads, urgent" className={inputCls} />
                </label>
              </div>
              <button type="button" disabled={busy} onClick={() => void addFlow()} className={primaryCls}>
                {busy ? "Working…" : "Add this flow"}
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label className="col-span-2 block text-sm font-semibold">Search flows
              <input aria-label="Search flows" value={query} onChange={(e) => setQuery(e.target.value)}
                placeholder="Name, folder or tag" className={inputCls} />
            </label>
            <label className="block text-sm font-semibold">Folder
              <select aria-label="Filter by folder" value={folderFilter} onChange={(e) => setFolderFilter(e.target.value)} className={inputCls}>
                <option value="">All folders</option>
                {folders.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
            </label>
            <label className="block text-sm font-semibold">Tag
              <select aria-label="Filter by tag" value={tagFilter} onChange={(e) => setTagFilter(e.target.value)} className={inputCls}>
                <option value="">All tags</option>
                {tags.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
          </div>
          <label className="flex min-h-12 items-center gap-3 text-sm font-semibold">
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
            Show archived flows
          </label>

          {lastRun && (
            <div className="rounded-2xl border border-[var(--border)] p-4 text-sm" role="status">
              <p className="font-bold">Latest run: {String(lastRun.status ?? "")}</p>
              {Array.isArray((lastRun.run as Record<string, unknown> | undefined)?.steps) && (
                <ol className="mt-2 space-y-1">
                  {(((lastRun.run as Record<string, unknown>).steps) as Record<string, unknown>[]).map((step, i) => (
                    <li key={i}>{i + 1}. {String(step.name ?? step.kind ?? "Step")} · {String(step.status ?? "")}
                      {step.detail ? <span className="text-[var(--dim)]"> — {String(step.detail).slice(0, 160)}</span> : null}</li>
                  ))}
                </ol>
              )}
              {typeof lastRun.runId === "string" && String(lastRun.status).includes("approval") && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" disabled={busy} className={ghostCls}
                    onClick={() => void runAction("run-approve", String(lastRun.runId), String((lastRun.run as Record<string, unknown> | undefined)?.workflowId ?? ""))}>Approve and continue</button>
                  <button type="button" disabled={busy} className={ghostCls}
                    onClick={() => void runAction("run-reject", String(lastRun.runId), String((lastRun.run as Record<string, unknown> | undefined)?.workflowId ?? ""))}>Reject (send nothing)</button>
                </div>
              )}
            </div>
          )}
          {jobs.length > 0 && (
            <div className="rounded-2xl border border-[var(--border)] p-4 text-sm">
              <p className="font-bold">Dispatch queue</p>
              <p className="mt-1 text-[var(--dim)]">Queued is not success. Jobs are claimed with a lease, retried with backoff, and dead-lettered for review.</p>
              <ul className="mt-2 space-y-1">
                {jobs.slice(0, 8).map((job) => (
                  <li key={String(job.id)}>{String(job.kind)} · {String(job.status)} · attempts {String(job.attempts)}/{String(job.maxAttempts)}
                    {job.lastError ? <span className="text-[var(--dim)]"> — {String(job.lastError).slice(0, 120)}</span> : null}</li>
                ))}
              </ul>
              <button type="button" disabled={busy} className={`${ghostCls} mt-3`}
                onClick={() => void act("process-next-job", {}, "Next queued job processed.")
                  .then(() => ws("jobs").then((r) => { if (r.ok) setJobs((r.data.jobs as Record<string, unknown>[]) ?? []); }))}>
                Process next queued job
              </button>
            </div>
          )}
          {flows.length === 0 ? (
            <p className="rounded-2xl bg-[var(--surface2)] p-4 text-sm text-[var(--dim)]">
              No flows here yet. Tap <strong>Add flow</strong> to create your first one from a description, a template, a blank start or an import.
            </p>
          ) : flows.map((flow) => (
            <article key={flow.id} className="rounded-2xl border border-[var(--border)] p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h4 className="font-extrabold">{flow.name}</h4>
                <span className={chipCls}>{flow.archived ? "Archived" : flow.paused ? "Paused" : "Enabled"}</span>
              </div>
              <p className="mt-1.5 flex flex-wrap gap-1.5 text-xs text-[var(--dim)]">
                {flow.folder && <span className={chipCls}>Folder: {flow.folder}</span>}
                {flow.tags.map((t) => <span key={t} className={chipCls}>#{t}</span>)}
                <span className={chipCls}>From: {flow.source}</span>
                <span className={chipCls}>Updated {new Date(flow.updatedAt).toLocaleDateString()}</span>
              </p>

              {editingId === flow.id ? (
                <div className="mt-3 space-y-3">
                  <label className="block text-sm font-semibold">Name
                    <input aria-label="Edit flow name" value={editName} onChange={(e) => setEditName(e.target.value)} className={inputCls} />
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block text-sm font-semibold">Folder
                      <input aria-label="Edit folder" value={editFolder} onChange={(e) => setEditFolder(e.target.value)} className={inputCls} />
                    </label>
                    <label className="block text-sm font-semibold">Tags
                      <input aria-label="Edit tags" value={editTags} onChange={(e) => setEditTags(e.target.value)} className={inputCls} />
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={busy} className={ghostCls}
                      onClick={() => void act("workflow-update", {
                        workflowId: flow.id, name: editName, folder: editFolder,
                        tags: editTags.split(",").map((t) => t.trim()).filter(Boolean),
                      }, "Flow updated.").then((ok) => { if (ok) setEditingId(null); })}>
                      Save changes
                    </button>
                    <button type="button" className={ghostCls} onClick={() => setEditingId(null)}>Cancel</button>
                  </div>
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2">
                  {!flow.archived && (
                    <>
                      <button type="button" disabled={busy} className={ghostCls}
                        onClick={() => void runFlow(flow, true)}>
                        Test run (sample)
                      </button>
                      <button type="button" disabled={busy || flow.paused} className={ghostCls}
                        aria-expanded={runPanelId === flow.id}
                        onClick={() => void openRunPanel(flow)}>
                        Run now
                      </button>
                      <button type="button" disabled={busy} className={ghostCls}
                        aria-expanded={triggerPanelId === flow.id}
                        onClick={() => void openTriggers(flow)}>
                        Triggers
                      </button>
                      <button type="button" disabled={busy} className={ghostCls}
                        onClick={() => void openInBuilder(flow)}>
                        Open in builder
                      </button>
                      <button type="button" disabled={busy} className={ghostCls}
                        onClick={() => void exportFlow(flow)}>
                        Export
                      </button>
                    </>
                  )}
                  <button type="button" className={ghostCls} aria-expanded={historyId === flow.id}
                    onClick={() => void showHistory(flow.id)}>
                    History
                  </button>
                  {!flow.archived && (
                    <button type="button" disabled={busy} className={ghostCls}
                      onClick={() => void act("workflow-update", { workflowId: flow.id, paused: !flow.paused },
                        flow.paused ? "Flow enabled." : "Flow paused.")}>
                      {flow.paused ? "Enable" : "Pause"}
                    </button>
                  )}
                  <button type="button" className={ghostCls}
                    onClick={() => { setEditingId(flow.id); setEditName(flow.name); setEditFolder(flow.folder); setEditTags(flow.tags.join(", ")); }}>
                    Rename / folder / tags
                  </button>
                  <button type="button" disabled={busy} className={ghostCls}
                    onClick={() => void act("workflow-duplicate", { workflowId: flow.id }, "Flow duplicated.")}>
                    Duplicate
                  </button>
                  <button type="button" disabled={busy} className={ghostCls}
                    onClick={() => void act("workflow-update", { workflowId: flow.id, archived: !flow.archived },
                      flow.archived ? "Flow restored." : "Flow archived.")}>
                    {flow.archived ? "Restore" : "Archive"}
                  </button>
                  {confirmDeleteId === flow.id ? (
                    <>
                      <button type="button" disabled={busy} className={`${ghostCls} border-[var(--accent)] font-bold`}
                        onClick={() => void act("workflow-delete", { workflowId: flow.id }, "Flow deleted.")
                          .then(() => setConfirmDeleteId(null))}>
                        Confirm delete
                      </button>
                      <button type="button" className={ghostCls} onClick={() => setConfirmDeleteId(null)}>Keep flow</button>
                    </>
                  ) : (
                    <button type="button" className={ghostCls} onClick={() => setConfirmDeleteId(flow.id)}>Delete</button>
                  )}
                </div>
              )}


              {!flow.archived && (
                <div className="mt-3">
                  <UseWithAnyLlmPanel title={flow.name}
                    loadPack={async (provider, baseUrl, test) => {
                      const r = await ws("llm-export", { workflowId: flow.id, provider, baseUrl, test });
                      return {
                        ok: r.ok, locked: false,
                        message: String(r.data.message ?? ""),
                        pack: (r.data.pack as LlmPackResult["pack"]) ?? null,
                        mock: (r.data.mock as LlmPackResult["mock"]) ?? null,
                      };
                    }} />
                </div>
              )}

              {runPanelId === flow.id && (
                <div className="mt-3 rounded-xl bg-[var(--surface2)] p-3 text-sm">
                  <p className="font-bold">Run with real customer data</p>
                  <p className="mt-1 text-[var(--dim)]">
                    Fill one person below, or upload/paste a CSV list. Nothing sends until a person approves.
                    {connectorMode !== "live" ? " Connections are in pretend (mock) mode on this server, so no real message leaves FlowCheck." : ""}
                  </p>
                  {requiredFields.length === 0
                    ? <p className="mt-2">This flow needs no customer fields.</p>
                    : <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        {requiredFields.map((field) => (
                          <label key={field} className="block font-semibold">{field}
                            <input aria-label={`Run data ${field}`} value={runForm[field] ?? ""}
                              onChange={(e) => setRunForm({ ...runForm, [field]: e.target.value })}
                              className={inputCls} />
                          </label>
                        ))}
                      </div>}
                  <label className="mt-3 block font-semibold">Or upload a CSV list
                    <input aria-label="Upload CSV list" type="file" accept=".csv,text/csv,text/plain"
                      className="mt-1.5 block min-h-12 w-full text-sm"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        void file.text().then((text) => { setCsvText(text); setCsv(parseRunCsv(text)); });
                      }} />
                  </label>
                  <label className="mt-2 block font-semibold">Or paste CSV rows
                    <textarea aria-label="Paste CSV rows" value={csvText} rows={4}
                      placeholder={"name,customer_phone,time\nSam,+15550000000,10:30 AM"}
                      onChange={(e) => { setCsvText(e.target.value); setCsv(e.target.value.trim() ? parseRunCsv(e.target.value) : null); }}
                      className={inputCls} />
                  </label>
                  {csv && (csv.ok
                    ? <div className="mt-2 rounded-xl bg-[var(--surface)] p-3">
                        <p><strong>{csv.rows.length}</strong> {csv.rows.length === 1 ? "person" : "people"} ready · columns: {csv.headers.join(", ")}</p>
                        <ul className="mt-1 text-[var(--dim)]">
                          {csv.rows.slice(0, 5).map((row, i) => (
                            <li key={i}>{csv.headers.map((h) => row[h]).filter(Boolean).join(" · ")}</li>
                          ))}
                        </ul>
                        {csv.rows.length > 5 && <p className="text-[var(--dim)]">…and {csv.rows.length - 5} more.</p>}
                      </div>
                    : <p role="alert" className="mt-2 font-semibold text-[var(--accent)]">{csv.errors.join(" ")}</p>)}
                  <label className="mt-3 flex items-start gap-2 font-semibold">
                    <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                    <span>These customers agreed to be contacted about this.</span>
                  </label>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" disabled={busy} className={ghostCls}
                      onClick={() => void submitRealRun(flow)}>
                      Start run (approval still required)
                    </button>
                    <button type="button" className={ghostCls} onClick={() => setRunPanelId(null)}>Cancel</button>
                  </div>
                </div>
              )}

              {triggerPanelId === flow.id && (
                <div className="mt-3 rounded-xl bg-[var(--surface2)] p-3 text-sm">
                  <p className="font-bold">Triggers</p>
                  <p className="mt-1 text-[var(--dim)]">
                    {triggerState.length === 0
                      ? "No trigger saved yet, so this flow is manual-run only until you save a schedule or webhook below."
                      : triggerState.map((tr) => tr.kind === "schedule"
                          ? `Schedule ${tr.enabled ? "on" : "paused"}: ${String(tr.time)} ${String(tr.timeZone)}${tr.nextRunAt ? `, next ${new Date(Number(tr.nextRunAt)).toLocaleString()}` : ""}.`
                          : `Webhook ${tr.enabled ? "on" : "paused"}.`).join(" ")}
                  </p>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <label className="block font-semibold">Schedule time (24-hour)
                      <input aria-label="Schedule time" type="time" value={schedTime}
                        onChange={(e) => setSchedTime(e.target.value)} className={inputCls} />
                    </label>
                    <label className="block font-semibold">Timezone
                      <input aria-label="Schedule timezone" value={schedZone}
                        onChange={(e) => setSchedZone(e.target.value)} className={inputCls} />
                    </label>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Schedule days">
                    {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label, day) => (
                      <button key={label} type="button" aria-pressed={schedDays.includes(day)}
                        className={`${ghostCls} ${schedDays.includes(day) ? "border-[var(--teal)] font-bold" : ""}`}
                        onClick={() => setSchedDays(schedDays.includes(day)
                          ? schedDays.filter((d) => d !== day) : [...schedDays, day].sort())}>
                        {label}
                      </button>
                    ))}
                  </div>
                  <p className="mt-2 text-[var(--dim)]">
                    Scheduled runs use the data saved with the trigger and still wait for approval before customer sends.
                    On daily-cron hosting they fire on the daily pass; per-minute needs the cron setup in the docs.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" disabled={busy} className={ghostCls}
                      onClick={() => void triggerAct(flow, "trigger-save", {
                        kind: "schedule", enabled: true, time: schedTime, days: schedDays,
                        timezone: schedZone, event: { ...runForm, consentConfirmed: consent },
                      })}>
                      Save schedule
                    </button>
                    <button type="button" disabled={busy} className={ghostCls}
                      onClick={() => void triggerAct(flow, "trigger-save", { kind: "webhook", enabled: true })}>
                      Create / enable webhook
                    </button>
                    <button type="button" disabled={busy} className={ghostCls}
                      onClick={() => void triggerAct(flow, "trigger-rotate-secret", {})}>
                      Rotate webhook secret
                    </button>
                    <button type="button" disabled={busy} className={ghostCls}
                      onClick={() => void triggerAct(flow, "trigger-delete", { kind: "schedule" })}>
                      Remove schedule
                    </button>
                    <button type="button" disabled={busy} className={ghostCls}
                      onClick={() => void triggerAct(flow, "trigger-delete", { kind: "webhook" })}>
                      Remove webhook
                    </button>
                  </div>
                  {webhookOnce && (
                    <div className="mt-3 rounded-xl bg-[var(--surface)] p-3">
                      <p className="font-bold">Copy these now. The secret is shown once.</p>
                      <p className="mt-1 break-all">URL: <code>{webhookOnce.url}</code></p>
                      <p className="mt-1 break-all">Secret header <code>x-flowcheck-secret</code>: <code>{webhookOnce.secret}</code></p>
                      <p className="mt-1 text-[var(--dim)]">POST a JSON object with the customer fields, plus an <code>Idempotency-Key</code> header so retries cannot run twice.</p>
                    </div>
                  )}
                </div>
              )}

              {historyId === flow.id && (
                <div className="mt-3 rounded-xl bg-[var(--surface2)] p-3 text-sm">
                  <p className="font-bold">Run history</p>
                  {history.length === 0
                    ? <p className="mt-1 text-[var(--dim)]">No runs yet. Use Test run to record a sample run.</p>
                    : <ul className="mt-1 space-y-1">
                        {history.map((run) => {
                          const summary = runSummary(run);
                          return (
                            <li key={run.id} className="rounded-xl bg-[var(--surface)] p-3">
                              <p>{new Date(run.createdAt).toLocaleString()} · <strong>{run.status}</strong>
                                {summary?.test === true ? " · sample test" : ""}</p>
                              {Array.isArray(summary?.steps) && (
                                <ol className="mt-1 space-y-0.5 text-[var(--dim)]">
                                  {(summary.steps as Record<string, unknown>[]).map((step, i) => (
                                    <li key={i}>{i + 1}. {String(step.name ?? "Step")} · {String(step.status ?? "")}</li>
                                  ))}
                                </ol>
                              )}
                              <span className="mt-2 flex flex-wrap gap-2">
                                {run.status === "waiting_approval" && <>
                                  <button type="button" disabled={busy} className={ghostCls} onClick={() => void runAction("run-approve", run.id, flow.id)}>Approve</button>
                                  <button type="button" disabled={busy} className={ghostCls} onClick={() => void runAction("run-reject", run.id, flow.id)}>Reject</button>
                                  <label className="flex flex-wrap items-center gap-2">
                                    <span className="font-semibold">Reassign approval to</span>
                                    <input aria-label="Reassign approval to member email" type="email" value={reassignEmail}
                                      onChange={(e) => setReassignEmail(e.target.value)} placeholder="teammate@business.com"
                                      className="min-h-12 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2" />
                                  </label>
                                  <button type="button" disabled={busy || !reassignEmail.trim()} className={ghostCls}
                                    onClick={() => void act("run-reassign", { runId: run.id, assigneeEmail: reassignEmail.trim() },
                                      `Approval reassigned to ${reassignEmail.trim()}.`)}>
                                    Reassign
                                  </button>
                                </>}
                                {(run.status.includes("waiting") || run.status.includes("delay")) && (
                                  <button type="button" disabled={busy} className={ghostCls} onClick={() => void runAction("run-resume", run.id, flow.id)}>Resume</button>
                                )}
                                {!["succeeded", "completed", "failed", "canceled", "cancelled", "rejected"].includes(run.status) && (
                                  <button type="button" disabled={busy} className={ghostCls} onClick={() => void runAction("run-cancel", run.id, flow.id)}>Cancel run</button>
                                )}
                              </span>
                            </li>
                          );
                        })}
                      </ul>}
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      {section === "llm" && (
        <div className="space-y-4">
          <ProviderMatrixPanel />
          <LlmKeysPanel flows={flows.filter((f) => !f.archived).map((f) => ({ id: f.id, name: f.name }))} />
        </div>
      )}

      {section === "ai" && (
        <div className="space-y-3 rounded-2xl border border-[var(--border)] p-4 text-sm leading-relaxed">
          <p className="text-base font-extrabold">AI helper (optional Gemini)</p>
          <p className="text-[var(--dim)]">Gemini makes logic easier: build from plain words, suggest conditions/branches/loops,
            explain flows, fix errors and draft replies. It runs server-side only; no key enters your browser.
            FlowCheck's checker, approval gates and fair-use limits always win, and built-in rules take over when Gemini is off, busy or out of quota.</p>
          {!ai ? <p className="text-[var(--dim)]">Loading AI settings…</p> : <>
            <p><strong>Status:</strong> {ai.settings.enabled ? "Gemini on for this workspace" : "Gemini off — built-in rules only"}
              {" · "}{ai.byokConnected ? "your own Gemini key is saved (encrypted)" : ai.serverKeyConfigured ? "server Gemini key configured" : "no Gemini key configured yet"}
              {" · "}Used {ai.usage.today} of {ai.limits.daily} today, {ai.usage.thisMonth} of {ai.limits.monthly} this month.</p>
            {ai.quotaProblem && <p role="status" className="rounded-xl bg-[var(--surface2)] p-3 font-medium">{ai.quotaProblem}</p>}
            <div className="rounded-xl bg-[var(--surface2)] p-3">
              <p className="font-bold">Free-tier privacy warning</p>
              <p className="mt-1 text-[var(--dim)]">{ai.privacyWarning}</p>
            </div>
            <label className="flex min-h-12 items-start gap-3 font-semibold">
              <input type="checkbox" className="mt-1" checked={ai.settings.enabled}
                onChange={(e) => setAi({ ...ai, settings: { ...ai.settings, enabled: e.target.checked } })} />
              <span>Turn Gemini on for this workspace</span>
            </label>
            <label className="flex min-h-12 items-start gap-3 font-semibold">
              <input type="checkbox" className="mt-1" checked={ai.settings.freeTierAcknowledged}
                onChange={(e) => setAi({ ...ai, settings: { ...ai.settings, freeTierAcknowledged: e.target.checked } })} />
              <span>I understand free-tier content may be used to improve Google products and may be human-reviewed, and I will not send sensitive customer information.</span>
            </label>
            <label className="flex min-h-12 items-start gap-3 font-semibold">
              <input type="checkbox" className="mt-1" checked={ai.settings.redactPii}
                onChange={(e) => setAi({ ...ai, settings: { ...ai.settings, redactPii: e.target.checked } })} />
              <span>Remove personal details before sending (secrets are always removed; credentials are never sent)</span>
            </label>
            <label className="block font-semibold">Model (free options only)
              <select aria-label="Gemini model" value={ai.settings.model} className={inputCls}
                onChange={(e) => setAi({ ...ai, settings: { ...ai.settings, model: e.target.value } })}>
                {ai.modelOptions.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </label>
            <button type="button" disabled={busy} className={primaryCls}
              onClick={() => void act("ai-settings-save", { ...ai.settings }, "AI settings saved.")
                .then(() => ws("ai-settings").then((r) => { if (r.ok && r.data.ai) setAi(r.data.ai as AiState); }))}>
              Save AI settings
            </button>
            <div className="border-t border-[var(--border)] pt-3">
              <p className="font-bold">Your own free Gemini key (optional)</p>
              <p className="mt-1 text-[var(--dim)]">Bring your own key from Google AI Studio. It is encrypted in the vault,
                never shown again, and only decrypted on the server for your workspace's AI calls.</p>
              <label className="mt-2 block font-semibold">Gemini API key
                <input aria-label="Gemini API key" type="password" autoComplete="off" value={aiKey}
                  onChange={(e) => setAiKey(e.target.value)} placeholder="Paste key — saved encrypted, never shown again" className={inputCls} />
              </label>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" disabled={busy || !aiKey.trim()} className={ghostCls}
                  onClick={() => void act("credential-save", { provider: "gemini", fields: { apiKey: aiKey.trim() } }, "Gemini key saved encrypted.")
                    .then((ok) => { if (ok) { setAiKey(""); void ws("ai-settings").then((r) => { if (r.ok && r.data.ai) setAi(r.data.ai as AiState); }); } })}>
                  Save key encrypted
                </button>
                {ai.byokConnected && (
                  <button type="button" disabled={busy} className={ghostCls}
                    onClick={() => void act("credential-delete", { provider: "gemini" }, "Gemini key removed.")
                      .then(() => ws("ai-settings").then((r) => { if (r.ok && r.data.ai) setAi(r.data.ai as AiState); }))}>
                    Remove my key
                  </button>
                )}
              </div>
            </div>
          </>}
        </div>
      )}

      {section === "members" && (
        <div className="space-y-3">
          <ul className="space-y-2">
            {members.map((m) => (
              <li key={m.userId} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--border)] p-3.5 text-sm">
                <span><strong>{m.email}</strong> · {m.role}</span>
                {m.role !== "owner" && (
                  <span className="flex gap-2">
                    <select aria-label={`Role for ${m.email}`} value={m.role} className="min-h-12 rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3 py-2"
                      onChange={(e) => void act("member-role", { userId: m.userId, role: e.target.value }, "Role updated.")
                        .then(() => ws("members").then((r) => { if (r.ok) setMembers((r.data.members as Member[]) ?? []); }))}>
                      <option value="admin">admin</option>
                      <option value="member">member</option>
                      <option value="viewer">viewer</option>
                    </select>
                    <button type="button" disabled={busy} className={ghostCls}
                      onClick={() => void act("member-remove", { userId: m.userId }, "Member removed.")
                        .then(() => ws("members").then((r) => { if (r.ok) setMembers((r.data.members as Member[]) ?? []); }))}>
                      Remove
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
          <div className="space-y-3 rounded-2xl border border-[var(--border)] p-4">
            <p className="font-bold">Add a member</p>
            <p className="text-sm text-[var(--dim)]">Existing accounts are added immediately; new people get a 7-day invite token (emailed when email is configured). Roles: admin manages members and integrations, member creates and runs flows, viewer is read-only.</p>
            <label className="block text-sm font-semibold">Email
              <input aria-label="Member email" type="email" value={memberEmail}
                onChange={(e) => setMemberEmail(e.target.value)} placeholder="teammate@business.com" className={inputCls} />
            </label>
            <label className="block text-sm font-semibold">Role
              <select aria-label="Member role" value={memberRole} onChange={(e) => setMemberRole(e.target.value)} className={inputCls}>
                <option value="admin">Admin</option>
                <option value="member">Member</option>
                <option value="viewer">Viewer (read-only)</option>
              </select>
            </label>
            <button type="button" disabled={busy} className={primaryCls}
              onClick={() => void act("member-add", { email: memberEmail, role: memberRole }, "Member added.")
                .then((ok) => { if (ok) { setMemberEmail(""); void ws("members").then((r) => { if (r.ok) setMembers((r.data.members as Member[]) ?? []); }); } })}>
              Add member / invite
            </button>
          </div>
          {invites.length > 0 && (
            <div className="rounded-2xl border border-[var(--border)] p-4 text-sm">
              <p className="font-bold">Pending invites</p>
              <ul className="mt-2 space-y-2">
                {invites.map((invite) => (
                  <li key={String(invite.id)} className="flex flex-wrap items-center justify-between gap-2">
                    <span>{String(invite.email)} · {String(invite.role)} · {String(invite.status)} · expires {new Date(Number(invite.expiresAt)).toLocaleDateString()}</span>
                    {invite.status === "pending" && (
                      <button type="button" disabled={busy} className={ghostCls}
                        onClick={() => void act("invite-revoke", { inviteId: invite.id }, "Invite revoked.")
                          .then(() => ws("invites").then((r) => { if (r.ok) setInvites((r.data.invites as Record<string, unknown>[]) ?? []); }))}>
                        Revoke
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {section === "members" && (
        <div className="space-y-3 rounded-2xl border border-[var(--border)] p-4 text-sm">
          <p className="font-bold">Have a workspace invite token?</p>
          <p className="text-[var(--dim)]">Paste the one-time invite token from your email or the person who invited you. It works once, for your email only, within 7 days.</p>
          <label className="block font-semibold">Invite token
            <input aria-label="Workspace invite token" value={inviteToken} onChange={(e) => setInviteToken(e.target.value)} className={inputCls} autoComplete="off" />
          </label>
          <button type="button" disabled={busy || !inviteToken.trim()} className={primaryCls}
            onClick={() => void act("invite-accept", { token: inviteToken.trim() }, "Workspace invite accepted. Reload to switch workspaces.")
              .then((ok) => { if (ok) setInviteToken(""); })}>
            Accept invite
          </button>
        </div>
      )}

      {section === "integrations" && (
        <div className="space-y-3">
          <p className="rounded-2xl bg-[var(--surface2)] p-4 text-sm">
            Connector mode: <strong>{connectorMode}</strong>.
            {connectorMode === "mock"
              ? " Sample tests pretend to send; nothing reaches a real account until live mode and your own connection are set up."
              : " Live sending uses your connected account below."}
            {vaultReady === false && " Credential storage is not configured on this server yet, so secrets cannot be saved here yet."}
          </p>
          {providers.map((p) => (
            <article key={p.provider} className="rounded-2xl border border-[var(--border)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-extrabold">{p.label}</h4>
                <span className={chipCls}>{p.connected ? "Connected (encrypted)" : "Not connected"}</span>
              </div>
              <p className="mt-1 text-sm text-[var(--dim)]">{p.setupNote}</p>
              {connectProvider === p.provider ? (
                <div className="mt-3 space-y-3">
                  {[...p.requiredFields, ...p.optionalFields].map((field) => (
                    <label key={field} className="block text-sm font-semibold">
                      {field}{p.requiredFields.includes(field) ? "" : " (optional)"}
                      <input aria-label={`${p.label} ${field}`}
                        type={/token|key|secret/i.test(field) ? "password" : "text"}
                        autoComplete="off" value={credentialFields[field] ?? ""}
                        onChange={(e) => setCredentialFields((prev) => ({ ...prev, [field]: e.target.value }))}
                        className={inputCls} />
                    </label>
                  ))}
                  <p className="text-sm text-[var(--dim)]">Saved encrypted in the vault and never shown again. Do not paste credentials into a workflow.</p>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={busy} className={ghostCls}
                      onClick={() => void act("credential-save", { provider: p.provider, fields: credentialFields }, "")
                        .then((ok) => {
                          setCredentialFields({});
                          if (ok) {
                            setConnectProvider(null);
                            void ws("integrations").then((r) => { if (r.ok) setProviders((r.data.providers as Provider[]) ?? []); });
                          }
                        })}>
                      Save encrypted
                    </button>
                    <button type="button" className={ghostCls} onClick={() => { setConnectProvider(null); setCredentialFields({}); }}>Cancel</button>
                  </div>
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className={ghostCls} onClick={() => setConnectProvider(p.provider)}>
                    {p.connected ? "Replace connection" : `Connect ${p.label}`}
                  </button>
                  {p.connected && (
                    <button type="button" disabled={busy} className={ghostCls}
                      onClick={() => void act("credential-delete", { provider: p.provider }, `${p.label} disconnected.`)
                        .then(() => ws("integrations").then((r) => { if (r.ok) setProviders((r.data.providers as Provider[]) ?? []); }))}>
                      Disconnect
                    </button>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      {section === "integrations" && (
        <div className="space-y-3">
          <div className="rounded-2xl border border-[var(--border)] p-4 text-sm">
            <p className="font-bold">Connector health</p>
            {health.length === 0 ? <p className="mt-1 text-[var(--dim)]">Checking… Mock mode is labelled pretend and no real account is checked.</p> : (
              <ul className="mt-2 space-y-1.5">
                {health.map((h) => <li key={String(h.provider)}><strong>{String(h.provider)}:</strong> {String(h.status)} — {String(h.detail)}</li>)}
              </ul>
            )}
          </div>
          <div className="space-y-3 rounded-2xl border border-[var(--border)] p-4 text-sm">
            <p className="font-bold">Opt-outs (never message these people)</p>
            <label className="block font-semibold">Email or phone that opted out
              <input aria-label="Opt-out recipient" value={optOutRecipient} onChange={(e) => setOptOutRecipient(e.target.value)} className={inputCls} />
            </label>
            <button type="button" disabled={busy || !optOutRecipient.trim()} className={primaryCls}
              onClick={() => void act("suppression-add", { recipient: optOutRecipient, channel: "any", reason: "opted out" }, "Opt-out saved.")
                .then((ok) => { if (ok) { setOptOutRecipient(""); void ws("suppressions").then((r) => { if (r.ok) setSuppressions((r.data.suppressions as Record<string, unknown>[]) ?? []); }); } })}>
              Save opt-out
            </button>
            {suppressions.length > 0 && <ul className="space-y-1">{suppressions.map((item, i) => <li key={i}>{String(item.recipient)} · {String(item.channel)} · {String(item.reason)}</li>)}</ul>}
          </div>
        </div>
      )}

      {section === "account" && (
        <div className="space-y-4">
          <AccountSettings onAccountChanged={() => {
            window.dispatchEvent(new Event("flowcheck-account-changed"));
          }} />
          {audit.length > 0 && (
            <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 text-sm sm:p-6">
              <h3 className="text-lg font-extrabold tracking-tight">Recent workspace audit</h3>
              <ul className="mt-3 space-y-1.5 text-[var(--dim)]">
                {audit.slice(0, 12).map((item) => (
                  <li key={String(item.id)} className="break-words">
                    {new Date(Number(item.createdAt)).toLocaleString()} · {String(item.event)}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
