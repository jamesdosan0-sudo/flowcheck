/* Visual canvas logic, pure and testable. Original FlowCheck design:
   nodes are the same BuilderSteps the list builder edits, lines are
   the same BuilderConnections the blueprint exports, and positions
   live in draft.layout so a saved flow reopens where you left it.
   Execute is a mock walk only: nothing sends, no account is touched. */

import {
  draftConnections, paletteByKind,
  type Branch, type BuilderConnection, type BuilderDraft, type NodePosition,
} from "./builderLogic";

export const NODE_W = 208;
export const NODE_H = 92;

/** Position for every step: saved layout first, then a tidy
    left-to-right auto layout following connection depth. */
export function nodePositions(draft: BuilderDraft): Record<string, NodePosition> {
  const out: Record<string, NodePosition> = {};
  const conns = draftConnections(draft);
  const depth = new Map<string, number>();
  const ids = new Set(draft.steps.map((s) => s.id));
  // Longest-path depth from any start, cycle-safe (loop back-edges ignored).
  for (let pass = 0; pass < draft.steps.length; pass++) {
    let changed = false;
    for (const c of conns) {
      if (c.branch === "loop" && (depth.get(c.toId) ?? 0) <= (depth.get(c.fromId) ?? 0)) continue;
      const want = (depth.get(c.fromId) ?? 0) + 1;
      if (want > (depth.get(c.toId) ?? 0) && want <= draft.steps.length) {
        depth.set(c.toId, want); changed = true;
      }
    }
    if (!changed) break;
  }
  const rowAtDepth = new Map<number, number>();
  draft.steps.forEach((s, i) => {
    const saved = draft.layout?.[s.id];
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
      out[s.id] = { x: saved.x, y: saved.y };
      return;
    }
    const d = ids.size && conns.length ? (depth.get(s.id) ?? i) : i;
    const row = rowAtDepth.get(d) ?? 0;
    rowAtDepth.set(d, row + 1);
    out[s.id] = { x: 32 + d * (NODE_W + 72), y: 32 + row * (NODE_H + 44) };
  });
  return out;
}

/** Branch a new line from this node should carry. Condition and
    approval nodes offer their two labelled ports; everything else
    is a plain main line. */
export function portsFor(kind: string): { branch: Branch; label: string }[] {
  if (kind === "if") return [{ branch: "true", label: "Yes" }, { branch: "false", label: "No" }];
  if (kind === "approval") return [{ branch: "approved", label: "Approved" }, { branch: "rejected", label: "Rejected" }];
  return [{ branch: "main", label: "Next" }];
}

export function branchWord(branch: Branch): string {
  switch (branch) {
    case "true": return "Yes";
    case "false": return "No";
    case "approved": return "Approved";
    case "rejected": return "Rejected";
    case "error": return "If it fails";
    case "loop": return "Repeat";
    default: return "";
  }
}

/** Add a line, replacing any existing line on the same port so a
    Yes/No port always points at exactly one next node. */
export function connectNodes(
  conns: BuilderConnection[], fromId: string, toId: string, branch: Branch,
): BuilderConnection[] {
  if (fromId === toId) return conns;
  const kept = conns.filter((c) => !(c.fromId === fromId && c.branch === branch) && !(c.fromId === fromId && c.toId === toId));
  return [...kept, { fromId, toId, branch }];
}

export function disconnectNodes(
  conns: BuilderConnection[], fromId: string, toId: string, branch: Branch,
): BuilderConnection[] {
  return conns.filter((c) => !(c.fromId === fromId && c.toId === toId && c.branch === branch));
}

export type MockRunStep = { stepId: string; name: string; detail: string };
export type MockRun = { steps: MockRunStep[]; endNote: string };

const MOCK_DETAIL: Record<string, string> = {
  manual: "Started by hand with sample data.",
  schedule: "Schedule fired with sample data.",
  webhook: "Sample news arrived at the web address.",
  fetch: "Fetched 3 sample records (pretend list).",
  if: "Condition checked on sample data.",
  approval: "Pretend approver said yes.",
  loop: "Batch of sample items ready.",
  merge: "Two sample lists combined.",
  wait: "Wait skipped in test run.",
  ai: "AI step mocked: sample text written, nothing sent to a model.",
  set: "Value written down for later steps.",
  code: "Code step not run in mock test.",
  whatsapp: "WhatsApp message mocked. Nothing was sent.",
  email: "Email mocked. Nothing was sent.",
  slack: "Slack message mocked. Nothing was sent.",
  telegram: "Telegram message mocked. Nothing was sent.",
  sheets: "Sheet row mocked. No spreadsheet was touched.",
  calendar: "Calendar event mocked. Nothing was booked.",
  http: "API call mocked. No other app was contacted.",
};

/** Walk the graph the way a run would, following the chosen
    condition answer. Error lines never fire in a mock run. */
export function runMock(draft: BuilderDraft, conditionAnswer: boolean): MockRun {
  const conns = draftConnections(draft);
  const byId = new Map(draft.steps.map((s) => [s.id, s]));
  const hasIncoming = new Set(conns.filter((c) => c.branch !== "loop").map((c) => c.toId));
  const start = draft.steps.find((s) => paletteByKind(s.kind).isTrigger)
    ?? draft.steps.find((s) => !hasIncoming.has(s.id))
    ?? draft.steps[0];
  if (!start) return { steps: [], endNote: "Add a step first, then test run." };
  const steps: MockRunStep[] = [];
  const visited = new Map<string, number>();
  let current: string | undefined = start.id;
  let endNote = "Test run finished. This was pretend data only; nothing was sent.";
  while (current) {
    const step = byId.get(current);
    if (!step) break;
    const count = (visited.get(current) ?? 0) + 1;
    visited.set(current, count);
    if (count > 2) { endNote = "Test run stopped: this path loops back more than twice."; break; }
    if (steps.length >= 50) { endNote = "Test run stopped after 50 steps."; break; }
    let detail = MOCK_DETAIL[step.kind] ?? "Step mocked.";
    if (step.kind === "if") detail = `Condition checked on sample data: answer was ${conditionAnswer ? "Yes" : "No"}.`;
    steps.push({ stepId: step.id, name: step.name || paletteByKind(step.kind).label, detail });
    const outgoing = conns.filter((c) => c.fromId === current && c.branch !== "error");
    let next: BuilderConnection | undefined;
    if (step.kind === "if") next = outgoing.find((c) => c.branch === (conditionAnswer ? "true" : "false")) ?? outgoing[0];
    else if (step.kind === "approval") next = outgoing.find((c) => c.branch === "approved") ?? outgoing[0];
    else next = outgoing.find((c) => c.branch === "main") ?? outgoing.find((c) => c.branch === "loop") ?? outgoing[0];
    if (!next) {
      if (step.kind === "if" && outgoing.length === 0)
        endNote = "Test run ended at the condition: connect its Yes and No ports to continue.";
      break;
    }
    current = next.toId;
  }
  return { steps, endNote };
}
