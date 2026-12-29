/* Visual canvas editor suite (27 Dec 2026 owner request).
   Locks in: node positions (saved layout wins, auto layout otherwise),
   Yes/No ports on condition nodes, connect/disconnect replacing a
   port's old line, mock Execute following the chosen condition
   answer with nothing sent, layout round-trip through export/import,
   and the canvas UI wiring (drag, pan, zoom, list fallback, save).
   Local only, no accounts. Run: bun production/tests/canvas-dec27.ts */

import { readFileSync } from "node:fs";
import { join } from "node:path";

let pass = 0, fail = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.log(`FAIL ${name}${detail ? ` -- ${detail}` : ""}`); }
}
const root = join(import.meta.dir, "..", "..");
const read = (rel: string): string => readFileSync(join(root, rel), "utf8");

const { exportWorkflowJson, sanitizeDraft } = await import("../../client/src/builderLogic.js");
const { nodePositions, portsFor, connectNodes, disconnectNodes, runMock } =
  await import("../../client/src/canvasLogic.js");

const draft = {
  name: "Course registration",
  steps: [
    { id: "a", kind: "webhook", name: "On form submission", fields: {} },
    { id: "b", kind: "fetch", name: "Get row in sheet", fields: {} },
    { id: "c", kind: "if", name: "Already registered?", fields: {} },
    { id: "d", kind: "sheets", name: "Append row in sheet", fields: {} },
    { id: "e", kind: "email", name: "Send welcome email", fields: {} },
    { id: "f", kind: "email", name: "Send already registered email", fields: {} },
  ],
  connections: [
    { fromId: "a", toId: "b", branch: "main" as const },
    { fromId: "b", toId: "c", branch: "main" as const },
    { fromId: "c", toId: "d", branch: "true" as const },
    { fromId: "d", toId: "e", branch: "main" as const },
    { fromId: "c", toId: "f", branch: "false" as const },
  ],
  layout: { a: { x: 500, y: 40 } },
};

/* --- Positions --- */
const pos = nodePositions(draft);
check("saved layout position wins", pos.a?.x === 500 && pos.a?.y === 40);
check("every node gets a position", draft.steps.every((s) => pos[s.id]));
check("auto layout flows left to right", (pos.b?.x ?? 0) < (pos.c?.x ?? 0) && (pos.c?.x ?? 0) < (pos.d?.x ?? 0));
check("branch targets do not overlap", pos.e?.x !== pos.f?.x || pos.e?.y !== pos.f?.y);

/* --- Ports and lines --- */
check("condition node has Yes and No ports",
  portsFor("if").map((p) => p.label).join(",") === "Yes,No");
check("approval node has Approved and Rejected ports",
  portsFor("approval").map((p) => p.label).join(",") === "Approved,Rejected");
check("plain node has one Next port", portsFor("email").length === 1);
const reconnected = connectNodes(draft.connections, "c", "e", "true");
check("connecting a port replaces its old line",
  reconnected.filter((c) => c.fromId === "c" && c.branch === "true").length === 1 &&
  reconnected.some((c) => c.fromId === "c" && c.toId === "e" && c.branch === "true"));
check("self connection refused", connectNodes(draft.connections, "c", "c", "true").length === draft.connections.length);
check("disconnect removes only that line",
  disconnectNodes(draft.connections, "c", "f", "false").length === draft.connections.length - 1);

/* --- Mock Execute --- */
const yes = runMock(draft, true);
check("execute Yes path visits welcome email",
  yes.steps.map((s) => s.stepId).join(",") === "a,b,c,d,e", yes.steps.map((s) => s.stepId).join(","));
const no = runMock(draft, false);
check("execute No path visits already registered email",
  no.steps.map((s) => s.stepId).join(",") === "a,b,c,f", no.steps.map((s) => s.stepId).join(","));
check("execute is honest mock, nothing sent",
  /nothing was sent|pretend/i.test(yes.steps.map((s) => s.detail).join(" ") + yes.endNote));
const loopDraft = {
  name: "Loop", steps: draft.steps.slice(0, 2),
  connections: [
    { fromId: "a", toId: "b", branch: "main" as const },
    { fromId: "b", toId: "a", branch: "main" as const },
  ],
};
check("execute stops on a loop instead of hanging", runMock(loopDraft, true).steps.length <= 6);
check("execute on empty draft explains", runMock({ name: "x", steps: [] }, true).steps.length === 0);

/* --- Layout round-trip through blueprint export/import --- */
const exported = exportWorkflowJson(draft);
check("export carries layout and branch lines",
  exported.includes('"layout"') && exported.includes('"branch": "false"'));
const restored = sanitizeDraft(JSON.parse(exported));
check("import restores layout and connections",
  restored?.layout?.a?.x === 500 && (restored?.connections?.length ?? 0) === 5);
const hostile = sanitizeDraft({
  name: "x", steps: draft.steps,
  layout: { a: { x: 1e9, y: "no" }, ghost: { x: 1, y: 1 } },
});
check("import caps hostile layout, drops unknown nodes",
  !hostile?.layout?.ghost && (hostile?.layout?.a === undefined || Math.abs(hostile.layout.a.x) <= 20000));

/* --- UI wiring and pricing/license unchanged --- */
const canvas = read("client/src/canvas.tsx");
check("canvas has drag, pan, zoom, execute, list fallback, save",
  canvas.includes("onNodePointerDown") && canvas.includes("onBackgroundPointerDown") &&
  canvas.includes("Zoom in") && canvas.includes("Execute test run") &&
  canvas.includes("Phone list view") && canvas.includes("saveLocalFlow"));
check("canvas has no competitor name", !/n8n/i.test(canvas + read("client/src/canvasLogic.ts")));
const builder = read("client/src/builder.tsx");
check("builder offers Canvas mode", builder.includes("CanvasEditor") && builder.includes('"canvas"'));
const readme = read("README.md");
check("readme keeps 20k free and Premium $20",
  readme.includes("20,000") && readme.includes("$20") && readme.includes("Payment method coming shortly"));
check("readme keeps sale and commercial license",
  /for sale/i.test(readme) && /commercial license/i.test(readme));
check("license file present", read("LICENSE").length > 100);

console.log(`\ncanvas-dec27: ${pass} pass / ${fail} fail`);
if (fail) process.exit(1);
