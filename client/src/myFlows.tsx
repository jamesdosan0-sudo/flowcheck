import { useRef, useState } from "react";
import { downloadText } from "./clipboard";
import { exportWorkflowJson, sanitizeDraft, type BuilderDraft } from "./builderLogic";

/* My Flows without an account: saved workflows live in this browser
   (localStorage), with export/import so nothing is trapped on one
   device. No login, no subscription, nothing to unlock. The optional
   hosted account still exists in the production code for people who
   later want sync/running, but the public product never asks for it. */

export type LocalFlow = {
  id: string;
  title: string;
  definition: string; // blueprint JSON
  source: string;
  savedAt: string;
};

const KEY = "flowcheck-local-flows";
const MAX_FLOWS = 100;
const MAX_DEFINITION = 200_000;

export function loadLocalFlows(): LocalFlow[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((x) => {
      if (!x || typeof x !== "object") return [];
      const f = x as Partial<LocalFlow>;
      return typeof f.id === "string" && typeof f.title === "string" && typeof f.definition === "string"
        ? [{
            id: f.id.slice(0, 120), title: f.title.slice(0, 200),
            definition: f.definition.slice(0, MAX_DEFINITION),
            source: typeof f.source === "string" ? f.source.slice(0, 40) : "saved",
            savedAt: typeof f.savedAt === "string" ? f.savedAt : "",
          }]
        : [];
    }).slice(0, MAX_FLOWS);
  } catch { return []; }
}

function storeLocalFlows(flows: LocalFlow[]): boolean {
  try { localStorage.setItem(KEY, JSON.stringify(flows.slice(0, MAX_FLOWS))); return true; }
  catch { return false; }
}

export function saveLocalFlow(flow: Omit<LocalFlow, "savedAt">): { ok: boolean; message: string } {
  if (flow.definition.length > MAX_DEFINITION)
    return { ok: false, message: "That blueprint is too large to save in this browser. Download it instead to keep a copy." };
  const flows = loadLocalFlows().filter((f) => f.id !== flow.id);
  flows.unshift({ ...flow, savedAt: new Date().toISOString() });
  if (!storeLocalFlows(flows))
    return { ok: false, message: "This browser blocked saving (storage full or private mode). Download the blueprint instead to keep it." };
  window.dispatchEvent(new Event("flowcheck-local-flows-changed"));
  return { ok: true, message: "Saved to My Flows on this device. No account needed; export it any time to keep a copy." };
}

export function AddToMyFlowsButton({ title, definition, source, workflowRef, className }: {
  title: string;
  definition: string;
  source: "template" | "describe" | "import" | "blank";
  workflowRef: string;
  className?: string;
}) {
  const [note, setNote] = useState("");
  return (
    <>
      <button type="button"
        onClick={() => setNote(saveLocalFlow({ id: workflowRef, title, definition, source }).message)}
        aria-label={`Save ${title} to My Flows on this device`}
        className={className ?? "min-h-12 w-full rounded-xl border border-[var(--teal)] px-4 py-3 text-sm font-bold text-[var(--teal)]"}>
        Save to My Flows (free, no login)
      </button>
      {note && <p role="status" className="mt-2 w-full text-sm font-medium">{note}</p>}
    </>
  );
}

function draftOf(flow: LocalFlow): BuilderDraft | null {
  try { return sanitizeDraft(JSON.parse(flow.definition) as unknown); } catch { return null; }
}

export function LocalFlowsPage({ openDraft, goBuilder }: {
  openDraft: (d: BuilderDraft) => void;
  goBuilder: () => void;
}) {
  const [flows, setFlows] = useState<LocalFlow[]>(loadLocalFlows);
  const [note, setNote] = useState("");
  const [paste, setPaste] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = () => setFlows(loadLocalFlows());

  const importDefinition = (raw: string, fallbackTitle: string) => {
    if (raw.length > MAX_DEFINITION) { setNote("That file is too large to import here (over 200,000 characters)."); return; }
    let parsed: unknown;
    try { parsed = JSON.parse(raw) as unknown; } catch { setNote("That is not valid workflow JSON. Export a FlowCheck blueprint and import that file."); return; }
    /* Accept a single blueprint or an exported My Flows bundle. */
    const bundle = parsed as { flows?: unknown };
    if (bundle && Array.isArray(bundle.flows)) {
      let added = 0;
      for (const item of bundle.flows.slice(0, MAX_FLOWS)) {
        const f = item as Partial<LocalFlow>;
        if (typeof f.title === "string" && typeof f.definition === "string" && draftOf({ id: "x", title: f.title, definition: f.definition, source: "import", savedAt: "" })) {
          if (saveLocalFlow({ id: typeof f.id === "string" ? f.id : `import-${Date.now()}-${added}`, title: f.title, definition: f.definition, source: "import" }).ok) added += 1;
        }
      }
      refresh();
      setNote(added ? `Imported ${added} workflow${added === 1 ? "" : "s"} into My Flows on this device.` : "No valid workflows found in that bundle.");
      return;
    }
    const draft = sanitizeDraft(parsed);
    if (!draft) { setNote("That JSON is not a FlowCheck workflow blueprint (no valid steps found)."); return; }
    const title = draft.name?.trim() || fallbackTitle;
    const result = saveLocalFlow({
      id: `import-${Date.now()}`, title, source: "import",
      definition: exportWorkflowJson({ ...draft, name: title }),
    });
    refresh();
    setNote(result.ok ? `Imported “${title}” into My Flows on this device.` : result.message);
  };

  return (
    <section className="pb-16 pt-6 sm:pt-10">
      <h2 className="text-[28px] font-extrabold leading-tight tracking-tight sm:text-3xl">My Flows</h2>
      <p className="mt-2 max-w-3xl leading-relaxed text-[var(--dim)]">
        Your saved workflows, stored in this browser. No login and no account: save from the
        library or builder, open them here, and export a copy any time so nothing is trapped
        on one device. Clearing browser data removes them, so export anything important.
      </p>

      <div className="mt-6 flex flex-wrap gap-2.5">
        <button type="button" onClick={goBuilder}
          className="min-h-12 rounded-xl bg-[var(--teal)] px-5 py-3.5 font-semibold text-[var(--on-teal)]">
          Create a workflow free
        </button>
        <button type="button" disabled={!flows.length}
          onClick={() => downloadText("flowcheck-my-flows.json", JSON.stringify({ format: "flowcheck-my-flows", version: 1, flows }, null, 2))}
          className="min-h-12 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-3.5 font-semibold disabled:opacity-50">
          Export all My Flows
        </button>
        <button type="button" onClick={() => fileRef.current?.click()}
          className="min-h-12 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-3.5 font-semibold">
          Import workflow file
        </button>
        <input ref={fileRef} type="file" accept="application/json,.json" aria-label="Import workflow JSON file" className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            void file.text().then((text) => importDefinition(text, file.name.replace(/\.json$/i, "")))
              .catch(() => setNote("That file could not be read. Try again, or paste the JSON below."));
          }} />
      </div>

      <details className="mt-4 max-w-3xl">
        <summary className="flex min-h-12 cursor-pointer items-center font-semibold text-[var(--accent)]">Or paste workflow JSON</summary>
        <label className="mt-2 block text-sm font-bold">Workflow JSON
          <textarea aria-label="Paste workflow JSON to import" rows={5} value={paste} onChange={(e) => setPaste(e.target.value)}
            placeholder='{"format":"flowcheck-blueprint", …}'
            className="mt-1.5 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] p-3 font-mono text-xs outline-none" />
        </label>
        <button type="button" disabled={!paste.trim()}
          onClick={() => { importDefinition(paste, "Imported workflow"); setPaste(""); }}
          className="mt-3 min-h-12 rounded-xl bg-[var(--accent)] px-5 py-3.5 font-semibold text-[var(--on-accent)] disabled:opacity-50">
          Import pasted workflow
        </button>
      </details>

      {note && <p role="status" className="mt-4 rounded-2xl bg-[var(--surface2)] p-4 text-sm font-medium">{note}</p>}

      {flows.length === 0 ? (
        <div className="mt-8 rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-6">
          <p className="font-bold">Nothing saved yet.</p>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
            Browse the free library or create your own workflow, then tap “Save to My Flows”.
            It stays on this device; no account is created.
          </p>
        </div>
      ) : (
        <ul className="mt-8 grid gap-4 sm:grid-cols-2">
          {flows.map((flow) => {
            const draft = draftOf(flow);
            return (
              <li key={flow.id} className="flex min-w-0 flex-col rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
                <h3 className="text-lg font-extrabold leading-snug">{flow.title}</h3>
                <p className="mt-1 font-mono text-xs text-[var(--dim)]">
                  {draft ? `${draft.steps.length} steps · ` : ""}saved on this device
                  {flow.savedAt ? ` · ${new Date(flow.savedAt).toLocaleDateString()}` : ""}
                </p>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <button type="button" disabled={!draft}
                    onClick={() => draft && openDraft(structuredClone(draft))}
                    className="col-span-2 min-h-12 rounded-xl bg-[var(--teal)] px-4 py-3 text-sm font-semibold text-[var(--on-teal)] disabled:opacity-50">
                    Open in builder
                  </button>
                  <button type="button"
                    onClick={() => downloadText(`${flow.id.toLowerCase().replace(/[^a-z0-9-]+/g, "-")}.json`, flow.definition)}
                    className="min-h-12 rounded-xl border border-[var(--border)] px-3 py-3 text-sm font-semibold">
                    Download
                  </button>
                  <button type="button" aria-label={`Remove ${flow.title} from My Flows`}
                    onClick={() => {
                      const next = flows.filter((f) => f.id !== flow.id);
                      storeLocalFlows(next); setFlows(next);
                      setNote(`Removed “${flow.title}” from this device.`);
                    }}
                    className="min-h-12 rounded-xl border border-[var(--border)] px-3 py-3 text-sm font-semibold">
                    Remove
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
