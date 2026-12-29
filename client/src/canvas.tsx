import { useEffect, useMemo, useRef, useState, type Dispatch, type PointerEvent as ReactPointerEvent, type SetStateAction } from "react";
import {
  PALETTE, draftConnections, exportWorkflowJson, newStep, paletteByKind,
  type Branch, type BuilderDraft,
} from "./builderLogic";
import { NODE_H, NODE_W, branchWord, connectNodes, disconnectNodes, nodePositions, portsFor, runMock, type MockRun } from "./canvasLogic";
import { saveLocalFlow } from "./myFlows";

/* Visual canvas editor, original FlowCheck design. Drag nodes,
   tap a port then a node to draw a line (Yes/No ports on condition
   nodes), pan by dragging empty space, zoom with buttons or wheel.
   Execute is a mock walk with pretend data; nothing sends.
   On small phones a list fallback edits the same connections with
   plain selects, so the flow is never trapped behind pinching. */

type PendingLine = { fromId: string; branch: Branch };

export function CanvasEditor({ draft, setDraft, snapshot, undo, canUndo, setToast }: {
  draft: BuilderDraft;
  setDraft: Dispatch<SetStateAction<BuilderDraft>>;
  snapshot: () => void;
  undo: () => void;
  canUndo: boolean;
  setToast: (t: string) => void;
}) {
  const [view, setView] = useState<"canvas" | "list">(() =>
    typeof window !== "undefined" && window.innerWidth < 640 ? "list" : "canvas");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingLine | null>(null);
  const [addKind, setAddKind] = useState("email");
  const [conditionAnswer, setConditionAnswer] = useState(true);
  const [run, setRun] = useState<MockRun | null>(null);
  const [runIndex, setRunIndex] = useState(-1);
  const dragRef = useRef<{ mode: "node" | "pan"; id?: string; startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);
  const positions = useMemo(() => nodePositions(draft), [draft]);
  const connections = useMemo(() => draftConnections(draft), [draft]);
  const selected = draft.steps.find((s) => s.id === selectedId);
  const runIds = run && runIndex >= 0 ? new Set(run.steps.slice(0, runIndex + 1).map((s) => s.stepId)) : new Set<string>();
  const activeId = run && runIndex >= 0 ? run.steps[runIndex]?.stepId : undefined;

  useEffect(() => {
    if (!run || runIndex < 0 || runIndex >= run.steps.length) return;
    const t = window.setTimeout(() => setRunIndex((i) => i + 1), 650);
    return () => window.clearTimeout(t);
  }, [run, runIndex]);

  const applyConnections = (conns: typeof connections) =>
    setDraft((d) => ({ ...d, connections: conns }));

  const addNode = () => {
    const step = newStep(addKind);
    snapshot();
    const maxX = Math.max(32, ...Object.values(positions).map((p) => p.x));
    setDraft((d) => ({
      ...d,
      steps: [...d.steps, step],
      connections,
      layout: { ...positions, [step.id]: { x: maxX + NODE_W + 72, y: 32 } },
    }));
    setSelectedId(step.id);
    setToast(`Node added: ${paletteByKind(addKind).label}. Tap its port, or tap another node's port then this node, to connect it.`);
  };

  const deleteNode = (id: string) => {
    snapshot();
    setDraft((d) => {
      const layout = { ...positions };
      delete layout[id];
      return {
        ...d,
        steps: d.steps.filter((s) => s.id !== id),
        connections: connections.filter((c) => c.fromId !== id && c.toId !== id),
        layout,
      };
    });
    setSelectedId(null);
    setPending(null);
    setToast("Node deleted. Undo brings it back.");
  };

  const tapNode = (id: string) => {
    if (pending && pending.fromId !== id) {
      snapshot();
      applyConnections(connectNodes(connections, pending.fromId, id, pending.branch));
      const from = draft.steps.find((s) => s.id === pending.fromId);
      const to = draft.steps.find((s) => s.id === id);
      setToast(`Connected ${from?.name ?? "node"} ${branchWord(pending.branch) ? `(${branchWord(pending.branch)}) ` : ""}to ${to?.name ?? "node"}.`);
      setPending(null);
      setSelectedId(id);
      return;
    }
    setSelectedId(id);
  };

  const onNodePointerDown = (e: ReactPointerEvent, id: string) => {
    e.stopPropagation();
    const pos = positions[id] ?? { x: 32, y: 32 };
    dragRef.current = { mode: "node", id, startX: e.clientX, startY: e.clientY, origX: pos.x, origY: pos.y, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onBackgroundPointerDown = (e: ReactPointerEvent) => {
    dragRef.current = { mode: "pan", startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
    if (!drag.moved) return;
    if (drag.mode === "pan") setPan({ x: drag.origX + dx, y: drag.origY + dy });
    else if (drag.id) {
      const id = drag.id;
      setDraft((d) => ({
        ...d,
        layout: { ...nodePositions(d), [id]: { x: Math.round(drag.origX + dx / zoom), y: Math.round(drag.origY + dy / zoom) } },
      }));
    }
  };
  const onPointerUp = () => { dragRef.current = null; };

  const execute = () => {
    const result = runMock(draft, conditionAnswer);
    setRun(result);
    setRunIndex(result.steps.length ? 0 : -1);
    setToast("Test run started with pretend data. Nothing is sent.");
  };

  const save = () => {
    const title = draft.name.trim() || "My workflow";
    const result = saveLocalFlow({
      id: `builder-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      title, source: "blank", definition: exportWorkflowJson(draft),
    });
    setToast(result.message);
  };

  const fitView = () => { setZoom(1); setPan({ x: 0, y: 0 }); };

  return (
    <div className="mt-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-extrabold">Canvas editor</h3>
        <span className="rounded-md bg-[var(--teal)] px-2 py-1 font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--on-teal)]">Free</span>
        <div className="ml-auto grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1" role="group" aria-label="Canvas or list view">
          <button type="button" aria-pressed={view === "canvas"} onClick={() => setView("canvas")}
            className={`min-h-12 rounded-lg px-4 py-2 text-sm font-bold ${view === "canvas" ? "bg-[var(--teal)] text-[var(--on-teal)]" : ""}`}>Canvas</button>
          <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}
            className={`min-h-12 rounded-lg px-4 py-2 text-sm font-bold ${view === "list" ? "bg-[var(--teal)] text-[var(--on-teal)]" : ""}`}>List (phone)</button>
        </div>
      </div>
      <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">
        Drag nodes to arrange them. Tap a round port on a node, then tap the node it should
        go to. Condition nodes have Yes and No ports. Drag empty space to pan. Execute is a
        pretend test run: sample data only, nothing sends and no account is touched.
      </p>

      <div className="mt-4 flex flex-wrap items-end gap-2">
        <label className="text-sm font-bold">Add node
          <select aria-label="Node type to add" value={addKind} onChange={(e) => setAddKind(e.target.value)}
            className="mt-1 block min-h-12 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 font-semibold">
            {PALETTE.map((p) => <option key={p.kind} value={p.kind}>{p.label}</option>)}
          </select>
        </label>
        <button type="button" onClick={addNode} className="min-h-12 rounded-xl bg-[var(--teal)] px-5 py-3 font-semibold text-[var(--on-teal)]">+ Add node</button>
        <button type="button" disabled={!selected} onClick={() => selected && deleteNode(selected.id)}
          className="min-h-12 rounded-xl border border-[var(--accent)] px-4 py-3 font-semibold text-[var(--accent)] disabled:opacity-40">Delete node</button>
        <button type="button" disabled={!canUndo} onClick={undo}
          className="min-h-12 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 font-semibold disabled:opacity-40">Undo</button>
        <label className="flex min-h-12 items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold">
          <input type="checkbox" checked={conditionAnswer} onChange={(e) => setConditionAnswer(e.target.checked)} />
          Condition answer: {conditionAnswer ? "Yes" : "No"}
        </label>
        <button type="button" disabled={!draft.steps.length} onClick={execute}
          className="min-h-12 rounded-xl bg-[var(--accent)] px-6 py-3 font-bold text-[var(--on-accent)] disabled:opacity-50">▶ Execute test run</button>
        <button type="button" onClick={save}
          className="min-h-12 rounded-xl border border-[var(--teal)] px-4 py-3 font-semibold text-[var(--teal)]">Save to My Flows</button>
      </div>
      {pending && (
        <p role="status" className="mt-3 rounded-xl bg-[var(--surface2)] p-3.5 text-sm font-bold">
          Drawing a {branchWord(pending.branch) || "next"} line from “{draft.steps.find((s) => s.id === pending.fromId)?.name}”.
          Tap the node it should go to, or tap the port again to cancel.
        </p>
      )}

      {view === "canvas" ? (
        <div className="relative mt-4 overflow-hidden rounded-3xl border border-[var(--border)]">
          <div className="absolute right-3 top-3 z-20 flex gap-1.5">
            <button type="button" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.4, +(z - 0.15).toFixed(2)))}
              className="min-h-12 min-w-12 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-lg font-bold">−</button>
            <button type="button" aria-label="Reset zoom and pan" onClick={fitView}
              className="min-h-12 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-sm font-bold">{Math.round(zoom * 100)}%</button>
            <button type="button" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(1.8, +(z + 0.15).toFixed(2)))}
              className="min-h-12 min-w-12 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-lg font-bold">+</button>
          </div>
          <div
            role="application" aria-label="Workflow canvas. Drag nodes to arrange, tap a port then a node to connect."
            className="canvas-dots relative h-[540px] touch-none select-none overflow-hidden"
            onPointerDown={onBackgroundPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
            onWheel={(e) => setZoom((z) => Math.max(0.4, Math.min(1.8, +(z - Math.sign(e.deltaY) * 0.08).toFixed(2))))}
            onClick={() => { setSelectedId(null); setPending(null); }}
          >
            <div className="absolute left-0 top-0" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: "0 0" }}>
              <svg className="pointer-events-none absolute left-0 top-0" width="6000" height="3000" style={{ maxWidth: "none" }} aria-hidden="true">
                {connections.map((c) => {
                  const a = positions[c.fromId];
                  const b = positions[c.toId];
                  if (!a || !b) return null;
                  const ports = portsFor(draft.steps.find((s) => s.id === c.fromId)?.kind ?? "");
                  const portIndex = Math.max(0, ports.findIndex((p) => p.branch === c.branch));
                  const x1 = a.x + NODE_W;
                  const y1 = a.y + (ports.length > 1 ? 30 + portIndex * 32 : NODE_H / 2);
                  const x2 = b.x;
                  const y2 = b.y + NODE_H / 2;
                  const mid = Math.max(36, Math.abs(x2 - x1) / 2);
                  const lit = runIds.has(c.fromId) && runIds.has(c.toId);
                  return (
                    <g key={`${c.fromId}-${c.toId}-${c.branch}`}>
                      <path d={`M ${x1} ${y1} C ${x1 + mid} ${y1}, ${x2 - mid} ${y2}, ${x2} ${y2}`}
                        fill="none" strokeWidth={lit ? 4 : 2.5}
                        stroke={c.branch === "false" || c.branch === "rejected" || c.branch === "error" ? "var(--accent)" : "var(--teal)"}
                        strokeDasharray={c.branch === "error" ? "6 5" : undefined} />
                      {branchWord(c.branch) && (
                        <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 6} textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--text)">
                          {branchWord(c.branch)}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
              {draft.steps.map((s) => {
                const pos = positions[s.id] ?? { x: 32, y: 32 };
                const item = paletteByKind(s.kind);
                const ports = portsFor(s.kind);
                const isActive = activeId === s.id;
                const wasRun = runIds.has(s.id);
                return (
                  <div key={s.id}
                    role="button" tabIndex={0} aria-label={`Node: ${s.name || item.label}. ${item.label}`}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tapNode(s.id); } }}
                    onPointerDown={(e) => onNodePointerDown(e, s.id)}
                    onPointerMove={onPointerMove} onPointerUp={onPointerUp}
                    onClick={(e) => { e.stopPropagation(); if (!dragRef.current?.moved) tapNode(s.id); }}
                    className={`absolute cursor-grab rounded-2xl border-2 bg-[var(--surface)] p-3 shadow-sm active:cursor-grabbing ${
                      isActive ? "border-[var(--accent)]" : selectedId === s.id ? "border-[var(--teal)]" : "border-[var(--border)]"}`}
                    style={{ left: pos.x, top: pos.y, width: NODE_W, height: NODE_H }}>
                    <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--dim)]">
                      {item.isTrigger ? "Start" : s.kind === "if" ? "Condition" : item.group}
                      {wasRun ? " · ✓ ran" : ""}
                    </p>
                    <p className="clamp-2 mt-1 text-sm font-extrabold leading-snug">{s.name || item.label}</p>
                    <p className="clamp-2 mt-0.5 text-xs leading-snug text-[var(--dim)]">{item.label}</p>
                    {ports.map((port, i) => (
                      <button key={port.branch} type="button"
                        aria-label={`Connect ${branchWord(port.branch) || "next"} from ${s.name || item.label}`}
                        title={ports.length > 1 ? `${port.label} port: tap, then tap target node` : "Tap, then tap target node"}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          setPending((p) => p && p.fromId === s.id && p.branch === port.branch ? null : { fromId: s.id, branch: port.branch });
                          setSelectedId(s.id);
                        }}
                        className={`absolute flex min-h-0 items-center justify-center rounded-full border-2 text-[10px] font-bold ${
                          pending?.fromId === s.id && pending.branch === port.branch
                            ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]"
                            : "border-[var(--teal)] bg-[var(--surface)] text-[var(--teal)]"}`}
                        style={{
                          right: -14, width: 28, height: 28,
                          top: ports.length > 1 ? 16 + i * 32 : NODE_H / 2 - 14,
                        }}>
                        {ports.length > 1 ? port.label.slice(0, 1) : "›"}
                      </button>
                    ))}
                  </div>
                );
              })}
              {draft.steps.length === 0 && (
                <p className="absolute left-6 top-6 max-w-xs rounded-2xl bg-[var(--surface)] p-4 text-sm font-semibold">
                  No nodes yet. Pick a node type above and tap Add node.
                </p>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="text-sm font-bold">Phone list view: same workflow, no dragging needed.</p>
          <ol className="mt-3 space-y-3">
            {draft.steps.map((s) => (
              <li key={s.id} className="rounded-2xl bg-[var(--surface2)] p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-extrabold leading-snug">{s.name || paletteByKind(s.kind).label}</p>
                    <p className="text-sm text-[var(--dim)]">{paletteByKind(s.kind).label}{runIds.has(s.id) ? " · ✓ ran in test" : ""}</p>
                  </div>
                  <button type="button" aria-label={`Delete node ${s.name}`} onClick={() => deleteNode(s.id)}
                    className="min-h-12 shrink-0 rounded-xl border border-[var(--accent)] px-3 py-2 text-sm font-semibold text-[var(--accent)]">Delete</button>
                </div>
                {portsFor(s.kind).map((port) => {
                  const current = connections.find((c) => c.fromId === s.id && c.branch === port.branch)?.toId ?? "";
                  return (
                    <label key={port.branch} className="mt-2.5 block text-sm font-bold">
                      {portsFor(s.kind).length > 1 ? `If ${port.label}, go to` : "Then go to"}
                      <select aria-label={`${s.name} ${port.label} target`} value={current}
                        onChange={(e) => {
                          snapshot();
                          applyConnections(e.target.value
                            ? connectNodes(connections, s.id, e.target.value, port.branch)
                            : disconnectNodes(connections, s.id, current, port.branch));
                        }}
                        className="mt-1 block min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 font-semibold">
                        <option value="">End here</option>
                        {draft.steps.filter((x) => x.id !== s.id).map((x) => (
                          <option key={x.id} value={x.id}>{x.name || paletteByKind(x.kind).label}</option>
                        ))}
                      </select>
                    </label>
                  );
                })}
              </li>
            ))}
          </ol>
          {draft.steps.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">No nodes yet. Add one above.</p>}
        </div>
      )}

      {selected && view === "canvas" && (
        <div className="mt-4 flex flex-wrap items-end gap-2 rounded-2xl bg-[var(--surface2)] p-4">
          <label className="min-w-56 flex-1 text-sm font-bold">Selected node name
            <input aria-label="Selected node name" value={selected.name}
              onChange={(e) => setDraft((d) => ({ ...d, steps: d.steps.map((s) => s.id === selected.id ? { ...s, name: e.target.value } : s) }))}
              className="mt-1 min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-3 font-bold outline-none" />
          </label>
          <p className="text-sm text-[var(--dim)]">{paletteByKind(selected.kind).plain}</p>
        </div>
      )}

      {connections.length > 0 && (
        <details className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <summary className="flex min-h-12 cursor-pointer items-center font-extrabold">Lines ({connections.length})</summary>
          <ul className="mt-2 space-y-2 text-sm">
            {connections.map((c) => (
              <li key={`${c.fromId}-${c.toId}-${c.branch}`} className="flex items-center gap-2">
                <span className="min-w-0 flex-1">
                  {draft.steps.find((s) => s.id === c.fromId)?.name}
                  {branchWord(c.branch) ? ` — ${branchWord(c.branch)} → ` : " → "}
                  {draft.steps.find((s) => s.id === c.toId)?.name}
                </span>
                <button type="button" aria-label="Remove this line"
                  onClick={() => { snapshot(); applyConnections(disconnectNodes(connections, c.fromId, c.toId, c.branch)); }}
                  className="min-h-12 shrink-0 rounded-xl border border-[var(--border)] px-3 py-2 font-semibold">Remove line</button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {run && (
        <div className="mt-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5" role="status" aria-label="Test run results">
          <h4 className="font-extrabold">Test run (pretend data)</h4>
          <ol className="mt-3 space-y-2 text-sm">
            {run.steps.map((s, i) => (
              <li key={`${s.stepId}-${i}`} className={`flex gap-2.5 rounded-xl p-3 ${i === runIndex ? "bg-[var(--surface2)] font-bold" : i < runIndex ? "" : "opacity-50"}`}>
                <span className="font-mono text-xs font-bold">{i < runIndex || runIndex >= run.steps.length ? "✓" : i + 1}</span>
                <span><strong>{s.name}.</strong> <span className="text-[var(--dim)]">{s.detail}</span></span>
              </li>
            ))}
          </ol>
          {runIndex >= run.steps.length && <p className="mt-3 text-sm font-bold">{run.endNote}</p>}
        </div>
      )}
    </div>
  );
}
