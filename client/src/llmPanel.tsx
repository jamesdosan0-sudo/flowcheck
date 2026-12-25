import { useCallback, useEffect, useState } from "react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api } from "./api";

const FIELDS = actionFields<typeof Actions>();
import { copyText, downloadText } from "./clipboard";
import { sanitizeDraft, type BuilderDraft } from "./builderLogic";

/* Use with any LLM + Free LLM create + provider matrix + API keys.
   Exports and validation are server-side (entitlement locks and the
   checker live there). Local models are called from this browser
   directly, because FlowCheck's server cannot and must not dial a
   user's localhost. BYOK keys go to the workspace vault encrypted;
   a custom-endpoint key typed here stays in memory only. */

export type LlmPack = {
  toolName: string; workflowName: string; provider: string; baseUrl: string;
  scopes: string[]; requiredFields: { name: string; description: string; required: boolean }[];
  setupSteps: string[]; warnings: string[];
  formats: { mcp: string; openai: string; anthropic: string; gemini: string; rest: string; promptPack: string };
};
export type LlmPackResult = {
  ok: boolean; locked?: boolean; message: string;
  pack: LlmPack | null;
  mock: { ok: boolean; status: string; message: string; steps: { name: string; status: string; detail: string }[] } | null;
};

const PROVIDERS = [
  { id: "chatgpt", label: "ChatGPT" },
  { id: "claude", label: "Claude" },
  { id: "gemini", label: "Gemini (free)" },
  { id: "local", label: "Local (free)" },
  { id: "custom", label: "Any other LLM" },
] as const;
type ProviderId = typeof PROVIDERS[number]["id"];

const FORMATS = [
  { id: "mcp", label: "MCP config + tools", file: "mcp.json" },
  { id: "openai", label: "OpenAI tool JSON", file: "openai-tools.json" },
  { id: "anthropic", label: "Anthropic tool JSON", file: "anthropic-tools.json" },
  { id: "gemini", label: "Gemini declaration", file: "gemini-tools.json" },
  { id: "rest", label: "REST / OpenAPI", file: "rest-openapi.json" },
  { id: "promptPack", label: "Prompt pack", file: "prompt-pack.md" },
] as const;
type FormatId = typeof FORMATS[number]["id"];

const inputCls = "mt-1.5 min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3.5 py-3 text-base outline-none";
const primaryCls = "min-h-12 w-full rounded-xl bg-[var(--teal)] px-4 py-3 font-bold text-[var(--on-teal)] disabled:opacity-50";
const ghostCls = "min-h-12 rounded-xl border border-[var(--border)] px-3.5 py-2.5 text-sm font-semibold disabled:opacity-50";
const chip = (active: boolean) =>
  `min-h-12 rounded-full px-3.5 py-2.5 text-sm font-semibold ${active ? "bg-[var(--text)] text-[var(--bg)]" : "border border-[var(--border)] bg-[var(--surface)]"}`;

async function ws(action: string, body: Record<string, unknown> = {}): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  try {
    const res = await fetch(`/api/workspace/${action}`, {
      method: "POST", headers: { "content-type": "application/json" },
      credentials: "same-origin", body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok && data.ok !== false, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { message: "That didn't go through. Try again in a moment." } };
  }
}

export function UseWithAnyLlmPanel({ title, loadPack }: {
  title: string;
  loadPack: (provider: ProviderId, baseUrl: string, test: boolean) => Promise<LlmPackResult>;
}) {
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState<ProviderId>("chatgpt");
  const [format, setFormat] = useState<FormatId>("mcp");
  const [baseUrl, setBaseUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<LlmPackResult | null>(null);
  const [note, setNote] = useState("");

  async function load(test: boolean, nextProvider = provider) {
    setBusy(true); setNote("");
    try {
      const r = await loadPack(nextProvider, baseUrl.trim(), test);
      setResult(r);
      if (!r.ok) setNote(r.message);
    } catch {
      setNote("The export did not load. Check your connection and try again.");
    } finally { setBusy(false); }
  }

  if (!open)
    return (
      <button type="button" aria-expanded={false} onClick={() => setOpen(true)}
        aria-label={`Use ${title} with any LLM`}
        className="min-h-12 w-full rounded-xl border border-[var(--accent)] px-4 py-3 text-sm font-bold text-[var(--accent)]">
        Use with any LLM (free) — ChatGPT, Claude, Gemini, local, custom
      </button>
    );

  const pack = result?.pack ?? null;
  const formatText = pack ? pack.formats[format] : "";
  const fileBase = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "workflow";
  return (
    <section aria-label={`Use ${title} with any LLM`} className="w-full rounded-2xl border border-[var(--accent)] bg-[var(--surface)] p-4 text-left">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h4 className="font-extrabold">Use with any LLM</h4>
        <button type="button" className={ghostCls} onClick={() => setOpen(false)}>Close</button>
      </div>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        Add this workflow to ChatGPT, Claude, Gemini, a free local model, or any other LLM as a tool.
        MCP, OpenAI, Anthropic and Gemini formats, REST/OpenAPI, and a prompt pack for plain chats.
        The export contains <strong className="text-[var(--text)]">no API key and no credentials</strong>;
        customer sends still wait for your approval in FlowCheck.
      </p>
      <>
          <p className="mt-3 text-sm font-bold">Which LLM?</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="LLM provider">
            {PROVIDERS.map((p) => (
              <button key={p.id} type="button" aria-pressed={provider === p.id}
                onClick={() => { setProvider(p.id); if (pack) void load(false, p.id); }}
                className={chip(provider === p.id)}>{p.label}</button>
            ))}
          </div>
          <label className="mt-3 block text-sm font-semibold">Your FlowCheck address (optional)
            <input aria-label="Your FlowCheck address" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://your-flowcheck-domain or http://localhost:3000" inputMode="url" autoCapitalize="none" spellCheck={false}
              className={inputCls} />
            <span className="mt-1 block text-sm font-normal text-[var(--dim)]">Leave blank to keep the placeholder and replace it during setup.</span>
          </label>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" disabled={busy} onClick={() => void load(false)} className={primaryCls}>
              {busy ? "Working…" : pack ? "Refresh export" : "Get export"}
            </button>
            <button type="button" disabled={busy} onClick={() => void load(true)} className={ghostCls}>
              Run mock test
            </button>
          </div>
          {note && <p role="status" className="mt-3 text-sm font-medium">{note}</p>}
          {result?.mock && (
            <div className="mt-3 rounded-xl bg-[var(--surface2)] p-3.5 text-sm" role="status">
              <p className="font-bold">Mock test: {result.mock.status.replace(/_/g, " ")}</p>
              <p className="mt-1 leading-relaxed text-[var(--dim)]">{result.mock.message}</p>
              <ol className="mt-2 space-y-1">
                {result.mock.steps.map((step, i) => (
                  <li key={i}>{i + 1}. {step.name} · {step.status}
                    <span className="text-[var(--dim)]"> — {step.detail}</span></li>
                ))}
              </ol>
            </div>
          )}
          {pack && (
            <>
              <p className="mt-3 text-sm"><strong>Tool name:</strong> <code>{pack.toolName}</code>
                {" · "}<strong>Scopes:</strong> {pack.scopes.join(", ")}</p>
              <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-[var(--dim)]">
                {pack.setupSteps.map((step) => <li key={step}>{step}</li>)}
              </ol>
              {pack.warnings.map((w) => (
                <p key={w} className="mt-2 rounded-lg bg-[var(--surface2)] px-3 py-2 text-sm font-medium">{w}</p>
              ))}
              <div className="mt-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Export format">
                {FORMATS.map((f) => (
                  <button key={f.id} type="button" role="tab" aria-selected={format === f.id}
                    onClick={() => setFormat(f.id)} className={chip(format === f.id)}>{f.label}</button>
                ))}
              </div>
              <pre aria-label={`${FORMATS.find((f) => f.id === format)?.label} for ${title}`}
                className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-[var(--surface2)] p-3.5 font-mono text-xs leading-relaxed">
                {formatText}
              </pre>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button type="button" className={ghostCls}
                  onClick={() => void copyText(formatText)
                    .then(() => setNote("Copied. Paste it into your LLM's connector/tool settings; add your FlowCheck key only in its secret settings."))
                    .catch(() => setNote("Copy was blocked here. Use Download instead."))}>
                  Copy {FORMATS.find((f) => f.id === format)?.label}
                </button>
                <button type="button" className={ghostCls}
                  onClick={() => {
                    const f = FORMATS.find((x) => x.id === format)!;
                    downloadText(`${fileBase}-${f.file}`, formatText,
                      f.id === "promptPack" ? "text/markdown" : "application/json");
                    setNote("Downloaded. It contains no API key.");
                  }}>
                  Download
                </button>
              </div>
            </>
          )}
      </>
    </section>
  );
}

/* --- Free LLM create: local browser model, paste import, prompt pack --- */

async function localChat(baseUrl: string, model: string, apiKey: string, prompt: string): Promise<string> {
  const base = baseUrl.trim().replace(/\/+$/, "");
  let res: Response;
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(apiKey.trim() ? { authorization: `Bearer ${apiKey.trim()}` } : {}),
      },
      body: JSON.stringify({
        model: model.trim(),
        messages: [
          { role: "system", content: "You build FlowCheck workflow blueprints. Reply with JSON only." },
          { role: "user", content: prompt },
        ],
        temperature: 0.2, max_tokens: 4096,
      }),
    });
  } catch {
    throw new Error(
      "Your browser could not reach that model. Check it is running, then allow this site: Ollama needs OLLAMA_ORIGINS set to this origin (or * for local testing) and a restart; LM Studio needs CORS enabled in its server settings. A custom HTTPS endpoint must allow browser calls (CORS) too.");
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok)
    throw new Error(`The model endpoint refused the call (${res.status}). Check the model name is loaded and the address ends with /v1.`);
  const choices = Array.isArray(data.choices) ? data.choices : [];
  const first = (choices[0] ?? {}) as { message?: { content?: unknown } };
  const text = typeof first.message?.content === "string" ? first.message.content : "";
  if (!text.trim()) throw new Error("The model replied with no text. Try a stronger instruction model.");
  return text;
}

export function FreeLlmCreatePanel({ onApplyDraft }: {
  onApplyDraft?: (draft: BuilderDraft) => void;
}) {
  const [tab, setTab] = useState<"local" | "paste" | "prompt">("local");
  const [problem, setProblem] = useState("");
  const [endpoint, setEndpoint] = useState("http://localhost:11434/v1");
  const [model, setModel] = useState("llama3.1");
  const [apiKey, setApiKey] = useState("");
  const [paste, setPaste] = useState("");
  const [promptPack, setPromptPack] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [repair, setRepair] = useState("");
  const [draft, setDraft] = useState<BuilderDraft | null>(null);

  async function validateRaw(raw: string): Promise<{ ok: boolean; repairPrompt: string | null }> {
    const checked = await api.llmValidate({ raw, problem: problem.trim() });
    if (checked.ok && checked.draft) {
      const clean = sanitizeDraft(checked.draft);
      setDraft(clean);
      setRepair("");
      setNote(checked.message);
      return { ok: true, repairPrompt: null };
    }
    setDraft(null);
    setRepair(checked.repairPrompt ?? "");
    setError(checked.message);
    return { ok: false, repairPrompt: checked.repairPrompt };
  }

  async function createLocal() {
    if (problem.trim().length < 8) {
      setError("Describe the job first, in plain words. Example: Every morning remind unpaid invoice customers by email.");
      return;
    }
    setBusy(true); setError(""); setNote(""); setDraft(null);
    try {
      const { promptPack: pack } = await api.llmCreatePrompt({ problem: problem.trim() });
      let prompt = pack;
      for (let round = 0; round < 3; round++) {
        setNote(round === 0
          ? "Asking your model… (it runs on your machine; nothing goes to FlowCheck's server)"
          : `Checker asked for fixes; repair round ${round} of 2…`);
        const reply = await localChat(endpoint, model, apiKey, prompt);
        const checked = await validateRaw(reply);
        if (checked.ok) return;
        if (!checked.repairPrompt) return;
        prompt = checked.repairPrompt;
      }
      setError("The model still could not produce a checked flow after 2 repair rounds. Try a stronger model, the prompt pack in a bigger chat model, or built-in rules. Nothing was saved.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't go through. Built-in rules still work.");
    } finally { setBusy(false); }
  }

  async function testLocal() {
    setBusy(true); setError(""); setNote("");
    try {
      const reply = await localChat(endpoint, model, apiKey, "Reply with exactly: OK");
      setNote(`Model answered: ${reply.slice(0, 80)}. It can create workflows for free from this browser.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The model did not answer.");
    } finally { setBusy(false); }
  }

  async function makePromptPack() {
    setBusy(true); setError("");
    try {
      const { promptPack: pack } = await api.llmCreatePrompt({ problem: problem.trim() });
      setPromptPack(pack);
      setNote("Prompt pack ready. Paste it into any LLM, free or paid, then paste its JSON reply into the Paste tab.");
    } catch {
      setError("The prompt pack did not load. Try again in a moment.");
    } finally { setBusy(false); }
  }

  return (
    <section aria-label="Free LLM create" className="rounded-3xl border border-[var(--teal)] bg-[var(--surface)] p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-extrabold">Free LLM create</h3>
        <span className="rounded-md bg-[var(--teal)] px-2 py-1 font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--on-teal)]">
          No paid key required
        </span>
      </div>
      <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
        Even free models can create workflows: Gemini free/BYOK in the AI helper above, a local
        Ollama/LM Studio model from this browser, any custom OpenAI-compatible endpoint, or paste
        the answer from any chat LLM. FlowCheck's checker validates and repairs every draft and
        keeps approval, log and failure-alert steps. <strong className="text-[var(--text)]">Privacy:</strong> a
        local model never leaves your machine; a hosted/free-tier model receives only your job
        description (never passwords or real customer data).
      </p>
      <div className="mt-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Free creation path">
        {([
          ["local", "Local / custom model"], ["paste", "Paste from any LLM"], ["prompt", "Prompt pack"],
        ] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id}
            onClick={() => setTab(id)} className={chip(tab === id)}>{label}</button>
        ))}
      </div>
      <label className="mt-3 block text-sm font-semibold">Describe the job in plain words
        <textarea {...FIELDS.llmCreatePrompt.problem} aria-label="Describe the job for free LLM creation" rows={3} value={problem}
          onChange={(e) => setProblem(e.target.value)}
          placeholder="Every morning, remind customers with unpaid invoices by email, and follow up once if no reply"
          className={inputCls} />
      </label>
      {tab === "local" && (
        <div className="mt-2 space-y-3">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Local model presets">
            <button type="button" className={chip(endpoint.includes("11434"))}
              onClick={() => { setEndpoint("http://localhost:11434/v1"); setModel("llama3.1"); }}>Ollama</button>
            <button type="button" className={chip(endpoint.includes("1234"))}
              onClick={() => { setEndpoint("http://localhost:1234/v1"); setModel("local-model"); }}>LM Studio</button>
            <button type="button" className={chip(!endpoint.includes("localhost"))}
              onClick={() => setEndpoint("https://")}>Custom endpoint</button>
          </div>
          <label className="block text-sm font-semibold">Model endpoint (OpenAI-compatible, ends /v1)
            <input aria-label="Model endpoint" value={endpoint} onChange={(e) => setEndpoint(e.target.value)}
              inputMode="url" autoCapitalize="none" spellCheck={false} className={inputCls} />
          </label>
          <label className="block text-sm font-semibold">Model name
            <input aria-label="Local model name" value={model} onChange={(e) => setModel(e.target.value)}
              autoCapitalize="none" spellCheck={false} className={inputCls} />
          </label>
          <label className="block text-sm font-semibold">Endpoint key (only if your endpoint needs one)
            <input aria-label="Custom endpoint key" type="password" value={apiKey}
              onChange={(e) => setApiKey(e.target.value)} autoComplete="off" className={inputCls} />
            <span className="mt-1 block text-sm font-normal text-[var(--dim)]">
              Kept in this page's memory only, sent only to that endpoint from your browser, never to FlowCheck.
            </span>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={busy} onClick={() => void testLocal()} className={ghostCls}>
              Test model
            </button>
            <button type="button" disabled={busy} onClick={() => void createLocal()} className={primaryCls}>
              {busy ? "Working…" : "Create workflow free"}
            </button>
          </div>
        </div>
      )}
      {tab === "paste" && (
        <div className="mt-2 space-y-3">
          <label className="block text-sm font-semibold">Paste the LLM's reply (JSON, code fence, or prose around it)
            <textarea {...FIELDS.llmValidate.raw} aria-label="Paste LLM reply" rows={6} value={paste}
              onChange={(e) => setPaste(e.target.value)}
              placeholder='{"format":"flowcheck-blueprint","version":2,"name":"…","steps":[…]}'
              className={`${inputCls} font-mono text-sm`} />
          </label>
          <button type="button" disabled={busy || !paste.trim()}
            onClick={() => { setBusy(true); setError(""); void validateRaw(paste).finally(() => setBusy(false)); }}
            className={primaryCls}>
            Check and repair import
          </button>
          {repair && (
            <div className="rounded-xl bg-[var(--surface2)] p-3.5 text-sm">
              <p className="font-bold">Repair prompt for the same LLM</p>
              <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-xs">{repair}</pre>
              <button type="button" className={`${ghostCls} mt-2`}
                onClick={() => void copyText(repair).then(() => setNote("Repair prompt copied. Paste it back to the LLM, then paste its new reply here."))}>
                Copy repair prompt
              </button>
            </div>
          )}
        </div>
      )}
      {tab === "prompt" && (
        <div className="mt-2 space-y-3">
          <button type="button" disabled={busy} onClick={() => void makePromptPack()} className={primaryCls}>
            Make prompt pack for any LLM
          </button>
          {promptPack && (
            <>
              <pre aria-label="Creation prompt pack"
                className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-[var(--surface2)] p-3.5 font-mono text-xs leading-relaxed">
                {promptPack}
              </pre>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className={ghostCls}
                  onClick={() => void copyText(promptPack).then(() => setNote("Prompt pack copied. Paste it into any LLM, then bring its JSON reply to the Paste tab."))}>
                  Copy prompt pack
                </button>
                <button type="button" className={ghostCls}
                  onClick={() => downloadText("flowcheck-create-prompt-pack.md", promptPack, "text/markdown")}>
                  Download
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {error && <p role="alert" className="mt-3 rounded-xl border border-[var(--accent)] p-3 text-sm font-medium">{error}</p>}
      {note && <p role="status" className="mt-3 rounded-xl bg-[var(--surface2)] p-3 text-sm font-medium">{note}</p>}
      {draft && (
        <div className="mt-3 rounded-2xl border border-[var(--border)] p-4">
          <p className="font-extrabold">{draft.name}</p>
          <ol className="mt-2 space-y-1.5 text-sm">
            {draft.steps.map((step, i) => (
              <li key={step.id}><strong>{i + 1}. {step.name}</strong>
                <span className="text-[var(--dim)]"> · {step.kind}</span></li>
            ))}
          </ol>
          {onApplyDraft && (
            <button type="button" onClick={() => onApplyDraft(structuredClone(draft))}
              className="mt-4 min-h-12 w-full rounded-xl bg-[var(--teal)] px-5 py-3 font-bold text-[var(--on-teal)]">
              Use this flow in the builder
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/* --- Provider matrix: connect / test / create / fallback --- */

type ProviderRow = {
  id: string; label: string; kind: string; baseUrl: string; cost: string;
  costNote: string; models: string[]; defaultModel: string; keyHint: string;
  browserDirect: boolean; supportsTools: string;
  connected?: boolean; model?: string; fallbackOrder?: number;
};

export function ProviderMatrixPanel({ onApplyDraft }: {
  onApplyDraft?: (draft: BuilderDraft) => void;
}) {
  const [providers, setProviders] = useState<ProviderRow[]>([]);
  const [workspace, setWorkspace] = useState<boolean | null>(null);
  const [selected, setSelected] = useState("gemini");
  const [model, setModel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [fallbackOrder, setFallbackOrder] = useState(0);
  const [problem, setProblem] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<BuilderDraft | null>(null);
  const [attempts, setAttempts] = useState<{ provider: string; ok: boolean; message: string }[]>([]);

  const load = useCallback(async () => {
    const r = await ws("llm-providers");
    if (r.ok && Array.isArray(r.data.providers)) {
      setWorkspace(true);
      setProviders(r.data.providers as ProviderRow[]);
      return;
    }
    setWorkspace(false);
    try {
      const catalog = await api.llmProviders({});
      setProviders(catalog.providers as ProviderRow[]);
    } catch { /* matrix still explains itself below */ }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const spec = providers.find((p) => p.id === selected);
  useEffect(() => {
    if (!spec) return;
    setModel(spec.model || spec.defaultModel);
    setBaseUrl(spec.baseUrl);
    setFallbackOrder(spec.fallbackOrder ?? 0);
    setApiKey("");
  }, [selected, providers.length]); // eslint-disable-line react-hooks/exhaustive-deps

  async function act(action: string, body: Record<string, unknown>, done?: (data: Record<string, unknown>) => void) {
    setBusy(true); setError(""); setNote("");
    const r = await ws(action, body);
    setBusy(false);
    if (!r.ok) { setError(String(r.data.message ?? "That didn't go through.")); return false; }
    if (typeof r.data.message === "string") setNote(r.data.message);
    done?.(r.data);
    return true;
  }

  async function create(providerId: string) {
    if (problem.trim().length < 8) {
      setError("Describe the job first, in plain words.");
      return;
    }
    setDraft(null); setAttempts([]);
    const ok = await act("llm-create", {
      provider: providerId, problem: problem.trim(), model,
      acknowledged, redactPii: true,
    }, (data) => {
      const clean = data.draft ? sanitizeDraft(data.draft) : null;
      setDraft(clean);
      setAttempts(Array.isArray(data.attempts)
        ? data.attempts as { provider: string; ok: boolean; message: string }[] : []);
    });
    if (!ok && workspace === false)
      setError("Connect a provider in My Flows on the live site to create server-side, or use Free LLM create (local model, paste, prompt pack) right here. Built-in rules in the builder are always free.");
  }

  const costBadge = (cost: string) =>
    cost === "free" ? "Free" : cost === "free-tier" ? "Free tier / BYOK" : "BYOK paid";

  return (
    <section aria-label="LLM provider matrix" className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <h3 className="text-lg font-extrabold">Connect each LLM model</h3>
      <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
        OpenAI, Anthropic, Gemini, xAI, Meta Llama, Mistral, DeepSeek, Qwen, Cohere, OpenRouter,
        Ollama, LM Studio and any custom OpenAI-compatible endpoint. Connect with your own key
        (BYOK, encrypted in the vault, never shown again), test it, create workflows with it, and
        let your workflows be used as tools by it. Fallback order decides Auto creation; built-in
        rules are always the final free fallback.
        {workspace === false && " You are in the preview: connect keys in My Flows on the live site; local, paste and prompt-pack creation work here now."}
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {providers.map((p) => (
          <button key={p.id} type="button" aria-pressed={selected === p.id}
            onClick={() => setSelected(p.id)}
            className={`min-h-12 rounded-2xl border p-3 text-left ${selected === p.id ? "border-[var(--teal)]" : "border-[var(--border)]"}`}>
            <span className="flex flex-wrap items-center gap-2">
              <strong className="text-sm">{p.label}</strong>
              <span className="rounded-md bg-[var(--surface2)] px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider">
                {costBadge(p.cost)}
              </span>
              {p.connected && <span className="text-xs font-bold text-[var(--teal)]">✓ Connected</span>}
            </span>
            <span className="mt-1 block text-xs leading-relaxed text-[var(--dim)]">{p.costNote}</span>
            <span className="mt-1 block text-xs text-[var(--dim)]">{p.supportsTools}</span>
          </button>
        ))}
      </div>
      {spec && (
        <div className="mt-4 space-y-3 rounded-2xl bg-[var(--surface2)] p-4">
          <p className="font-extrabold">{spec.label} <span className="text-sm font-semibold text-[var(--dim)]">· {costBadge(spec.cost)}</span></p>
          <label className="block text-sm font-semibold">Model
            <input aria-label={`${spec.label} model`} value={model} onChange={(e) => setModel(e.target.value)}
              list={`models-${spec.id}`} autoCapitalize="none" spellCheck={false} className={inputCls} />
            <datalist id={`models-${spec.id}`}>
              {spec.models.map((m) => <option key={m} value={m} />)}
            </datalist>
            <span className="mt-1 block text-sm font-normal text-[var(--dim)]">
              Suggestions only; type any model your key can use. The test call proves it answers.
            </span>
          </label>
          <label className="block text-sm font-semibold">API base URL
            <input aria-label={`${spec.label} API base URL`} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)}
              inputMode="url" autoCapitalize="none" spellCheck={false} className={inputCls} />
          </label>
          {!spec.browserDirect && (
            <label className="block text-sm font-semibold">
              {spec.connected ? "Replace API key (leave blank to keep the saved key)" : "Your API key (BYOK)"}
              <input aria-label={`${spec.label} API key`} type="password" value={apiKey}
                onChange={(e) => setApiKey(e.target.value)} autoComplete="off" className={inputCls} />
              <span className="mt-1 block text-sm font-normal text-[var(--dim)]">{spec.keyHint}</span>
            </label>
          )}
          <label className="block text-sm font-semibold">Fallback order (lower runs first in Auto)
            <input aria-label="Fallback order" type="number" min={0} max={99} value={fallbackOrder}
              onChange={(e) => setFallbackOrder(Number(e.target.value) || 0)} className={inputCls} />
          </label>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <button type="button" disabled={busy || workspace === false} className={primaryCls}
              onClick={() => void act("llm-provider-save",
                { provider: spec.id, model, baseUrl, apiKey, fallbackOrder },
                () => { setApiKey(""); void load(); })}>
              {spec.connected ? "Save" : "Connect"}
            </button>
            <button type="button" disabled={busy} className={ghostCls}
              onClick={() => {
                if (spec.browserDirect) {
                  setBusy(true); setError(""); setNote("");
                  void localChat(baseUrl, model, "", "Reply with exactly: OK")
                    .then((reply) => setNote(`${spec.label} answered from your machine: ${reply.slice(0, 80)}`))
                    .catch((e: unknown) => setError(e instanceof Error ? e.message : "The local model did not answer."))
                    .finally(() => setBusy(false));
                  return;
                }
                void act("llm-provider-test", { provider: spec.id, model, baseUrl, apiKey });
              }}>
              Test
            </button>
            <button type="button" disabled={busy || workspace === false} className={ghostCls}
              onClick={() => void act("llm-provider-delete", { provider: spec.id }, () => void load())}>
              Disconnect
            </button>
            <button type="button" disabled={busy} className={ghostCls}
              onClick={() => void create(spec.id)}>
              Create with this model
            </button>
          </div>
          <label className="block text-sm font-semibold">Describe the job to create
            <textarea aria-label="Describe the job for provider creation" rows={3} value={problem}
              onChange={(e) => setProblem(e.target.value)}
              placeholder="When a new lead arrives, save it, draft a reply, ask my approval, then send on WhatsApp"
              className={inputCls} />
          </label>
          <label className="flex min-h-12 items-start gap-3 text-sm font-semibold">
            <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} className="mt-1" />
            <span>I understand my description goes to the chosen hosted provider, secrets and personal
              details are removed first, and free tiers may use content to improve the provider's
              products. I will not send sensitive customer data.</span>
          </label>
          <button type="button" disabled={busy} className={primaryCls} onClick={() => void create("auto")}>
            Create with Auto fallback (connected models in order, then free rules)
          </button>
          {attempts.length > 0 && (
            <ul className="space-y-1 text-sm" aria-label="Creation attempts">
              {attempts.map((a, i) => (
                <li key={i}>{a.ok ? "✓" : "✕"} <strong>{a.provider}</strong>
                  <span className="text-[var(--dim)]"> — {a.message}</span></li>
              ))}
            </ul>
          )}
          {draft && (
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <p className="font-extrabold">{draft.name}</p>
              <ol className="mt-2 space-y-1.5 text-sm">
                {draft.steps.map((step, i) => (
                  <li key={step.id}><strong>{i + 1}. {step.name}</strong>
                    <span className="text-[var(--dim)]"> · {step.kind}</span></li>
                ))}
              </ol>
              {onApplyDraft && (
                <button type="button" onClick={() => onApplyDraft(structuredClone(draft))}
                  className="mt-4 min-h-12 w-full rounded-xl bg-[var(--teal)] px-5 py-3 font-bold text-[var(--on-teal)]">
                  Use this flow in the builder
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {error && <p role="alert" className="mt-3 rounded-xl border border-[var(--accent)] p-3 text-sm font-medium">{error}</p>}
      {note && <p role="status" className="mt-3 rounded-xl bg-[var(--surface2)] p-3 text-sm font-medium">{note}</p>}
    </section>
  );
}

/* --- FlowCheck API keys for LLMs (dashboard) --- */

type KeyRow = {
  id: string; name: string; keyPrefix: string; scopes: string[];
  workflowIds: string[] | null; rateLimitPerHour: number;
  approvalRequired: boolean; expiresAt: number | null;
  lastUsedAt: number | null; revoked: boolean; createdAt: number;
};

export function LlmKeysPanel({ flows }: { flows: { id: string; name: string }[] }) {
  const [keys, setKeys] = useState<KeyRow[]>([]);
  const [calls, setCalls] = useState<Record<string, unknown>[]>([]);
  const [name, setName] = useState("My LLM key");
  const [scopes, setScopes] = useState<string[]>(["workflows:read", "workflows:run", "runs:read"]);
  const [workflowIds, setWorkflowIds] = useState<string[]>([]);
  const [rate, setRate] = useState(60);
  const [expires, setExpires] = useState("");
  const [freshKey, setFreshKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [k, a] = await Promise.all([ws("llm-keys"), ws("llm-audit")]);
    if (k.ok && Array.isArray(k.data.keys)) setKeys(k.data.keys as KeyRow[]);
    else if (typeof k.data.message === "string") setError(k.data.message);
    if (a.ok && Array.isArray(a.data.calls)) setCalls(a.data.calls as Record<string, unknown>[]);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function create() {
    setBusy(true); setError(""); setNote(""); setFreshKey("");
    const r = await ws("llm-key-create", {
      name, scopes, workflowIds: workflowIds.length ? workflowIds : null,
      rateLimitPerHour: rate, approvalRequired: true,
      expiresInDays: expires ? Number(expires) : null,
    });
    setBusy(false);
    if (!r.ok) { setError(String(r.data.message ?? "The key was not created.")); return; }
    setFreshKey(String(r.data.key ?? ""));
    setNote(String(r.data.message ?? "Key created."));
    await load();
  }

  const toggle = (list: string[], value: string, set: (v: string[]) => void) =>
    set(list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);

  return (
    <section aria-label="FlowCheck API keys for LLMs" className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <h3 className="text-lg font-extrabold">API keys for LLMs</h3>
      <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
        One key per LLM app, scoped to this workspace, free with the optional account. The key is shown once
        and stored hashed; revoke it any time. Default scopes let a model list, run and check
        workflows — <strong className="text-[var(--text)]">approving sends stays human</strong> unless you
        explicitly grant approvals:decide. MCP endpoint: <code>/api/mcp</code> · REST: <code>/api/llm/invoke</code>.
      </p>
      <div className="mt-3 space-y-3">
        <label className="block text-sm font-semibold">Key name
          <input aria-label="API key name" value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
        </label>
        <fieldset>
          <legend className="text-sm font-semibold">Scopes</legend>
          <div className="mt-1.5 space-y-1.5">
            {([
              ["workflows:read", "List workflows and tool definitions"],
              ["workflows:run", "Run workflows (approval still gates customer sends)"],
              ["runs:read", "Check run status"],
              ["approvals:decide", "Approve/reject runs — only if you fully trust this model; it could approve its own sends"],
            ] as const).map(([scope, hint]) => (
              <label key={scope} className="flex min-h-12 items-start gap-3 text-sm font-semibold">
                <input type="checkbox" checked={scopes.includes(scope)}
                  onChange={() => toggle(scopes, scope, setScopes)} className="mt-1" />
                <span><code>{scope}</code><span className="block font-normal text-[var(--dim)]">{hint}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        {flows.length > 0 && (
          <fieldset>
            <legend className="text-sm font-semibold">Only these workflows (none ticked = all in this workspace)</legend>
            <div className="mt-1.5 space-y-1.5">
              {flows.map((flow) => (
                <label key={flow.id} className="flex min-h-12 items-center gap-3 text-sm font-semibold">
                  <input type="checkbox" checked={workflowIds.includes(flow.id)}
                    onChange={() => toggle(workflowIds, flow.id, setWorkflowIds)} />
                  <span>{flow.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm font-semibold">Rate limit (calls/hour)
            <input aria-label="Rate limit per hour" type="number" min={1} max={10000} value={rate}
              onChange={(e) => setRate(Number(e.target.value) || 60)} className={inputCls} />
          </label>
          <label className="block text-sm font-semibold">Expires in days (blank = never)
            <input aria-label="Expires in days" type="number" min={1} max={365} value={expires}
              onChange={(e) => setExpires(e.target.value)} className={inputCls} />
          </label>
        </div>
        <button type="button" disabled={busy} onClick={() => void create()} className={primaryCls}>
          {busy ? "Working…" : "Create API key"}
        </button>
        {freshKey && (
          <div className="rounded-xl border border-[var(--teal)] p-3.5 text-sm" role="status">
            <p className="font-bold">Copy this key now — it is shown once.</p>
            <code className="mt-2 block break-all rounded-lg bg-[var(--surface2)] p-3 font-mono text-xs">{freshKey}</code>
            <button type="button" className={`${ghostCls} mt-2`}
              onClick={() => void copyText(freshKey).then(() => setNote("Key copied. Put it only in your LLM app's secret/connector settings."))}>
              Copy key
            </button>
          </div>
        )}
        {error && <p role="alert" className="rounded-xl border border-[var(--accent)] p-3 text-sm font-medium">{error}</p>}
        {note && <p role="status" className="rounded-xl bg-[var(--surface2)] p-3 text-sm font-medium">{note}</p>}
        {keys.length > 0 && (
          <ul className="space-y-2" aria-label="Your LLM API keys">
            {keys.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--border)] p-3.5 text-sm">
                <span>
                  <strong>{k.name}</strong> <code className="text-xs">{k.keyPrefix}</code>
                  <span className="block text-[var(--dim)]">
                    {k.scopes.join(", ")} · {k.rateLimitPerHour}/hour
                    {k.workflowIds ? ` · ${k.workflowIds.length} workflow(s)` : " · all workflows"}
                    {k.expiresAt ? ` · expires ${new Date(k.expiresAt).toLocaleDateString()}` : ""}
                    {k.lastUsedAt ? ` · last used ${new Date(k.lastUsedAt).toLocaleString()}` : " · never used"}
                    {k.revoked ? " · revoked" : ""}
                  </span>
                </span>
                {!k.revoked && (
                  <button type="button" disabled={busy} className={ghostCls}
                    aria-label={`Revoke key ${k.name}`}
                    onClick={() => {
                      setBusy(true);
                      void ws("llm-key-revoke", { keyId: k.id }).then(async (r) => {
                        setBusy(false);
                        if (r.ok) { setNote(String(r.data.message ?? "Key revoked.")); await load(); }
                        else setError(String(r.data.message ?? "Revoke failed."));
                      });
                    }}>
                    Revoke
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {calls.length > 0 && (
          <div>
            <p className="font-bold">Recent LLM calls (audit)</p>
            <ul className="mt-2 space-y-1 text-sm text-[var(--dim)]">
              {calls.slice(0, 12).map((c) => (
                <li key={String(c.id)}>
                  {new Date(Number(c.createdAt)).toLocaleString()} · {String(c.action)} · {String(c.status)}
                  {c.workflowId ? ` · workflow ${String(c.workflowId)}` : ""}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
