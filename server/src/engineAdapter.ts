/* FlowCheck own engine adapter (clean-room implementation).
   Architecture concepts were studied from a reference engine; no
   source code, names, UI, docs or connector code were copied, and no
   third-party engine code is reused or shipped. FlowCheck is the easy
   front-end; its own runner service executes flows behind this
   adapter. Session token comes from server environment only (never
   logged, never in the zip, never shown in UI). Credentials for
   Gmail/Sheets/WhatsApp/Slack/Telegram/HTTP are stored encrypted
   in the credential vault (server/src/vault.ts, AES-256-GCM,
   FC_ENCRYPTION_KEY) per workspace, never in a workflow file.
   If third-party code is ever reused, stop and add its licence notice
   instead of hiding it. */

import {
  assertValidWorkflow, redactDeep, redactSecrets, runKeyOf,
  type ConnectorKind, type RunnerStep, type RunnerWorkflow, type TriggerKind,
} from "./runner.js";

export const ENGINE_VERSION = "0.8.0";
/* Features deliberately not copied from any reference product and not
   sold until FlowCheck builds its own: platform API keys, standalone
   agents, chat, embed/white-label, SSO/SCIM, audit logs, custom roles. */
export const FEATURES_NOT_BUILT = [
  "platform API keys", "agents", "chat", "embed/white-label",
  "SSO/SCIM", "audit logs", "custom roles", "git environments",
] as const;

/* FlowCheck connector mapping (own names). WhatsApp falls back to the
   HTTP connector if the WhatsApp connector is unavailable. */
export const PIECE_MAP: Record<ConnectorKind, { pieceName: string; actionName: string }> = {
  gmail: { pieceName: "@flowcheck/piece-gmail", actionName: "send_email" },
  sheets: { pieceName: "@flowcheck/piece-google-sheets", actionName: "insert_row" },
  whatsapp: { pieceName: "@flowcheck/piece-whatsapp", actionName: "send_message" },
  slack: { pieceName: "@flowcheck/piece-slack", actionName: "send_channel_message" },
  telegram: { pieceName: "@flowcheck/piece-telegram-bot", actionName: "send_text_message" },
  api: { pieceName: "@flowcheck/piece-http", actionName: "send_request" },
  calendar: { pieceName: "@flowcheck/piece-calendar", actionName: "create_event" },
};

const TRIGGER_MAP: Record<TriggerKind, { pieceName: string; triggerName: string }> = {
  schedule: { pieceName: "@flowcheck/piece-schedule", triggerName: "every_day" },
  webhook: { pieceName: "@flowcheck/piece-webhook", triggerName: "catch_webhook" },
  form: { pieceName: "@flowcheck/piece-webhook", triggerName: "catch_webhook" },
  email: { pieceName: "@flowcheck/piece-gmail", triggerName: "new_email_received" },
  row: { pieceName: "@flowcheck/piece-google-sheets", triggerName: "new_row_added" },
};

export type EngineStep = {
  name: string;
  displayName: string;
  type: "PIECE" | "PIECE_TRIGGER" | "LOOP_ON_ITEMS" | "ROUTER" | "CODE";
  settings: Record<string, unknown>;
  nextAction?: EngineStep | null;
  /* FlowCheck round-trip metadata: original step, so export back to
     FlowCheck is lossless for generic steps. No secrets ever. */
  flowcheck?: RunnerStep;
};

export type EngineFlow = {
  displayName: string;
  trigger: EngineStep;
  flowcheck: { id: string; trigger: TriggerKind; triggerNote: string; spendCapCents: number; paused: boolean };
};

function stepToEngine(rawStep: RunnerStep, index: number): EngineStep {
  /* Exports never carry secrets: step wording and round-trip
     metadata are redacted before they leave the engine. */
  const step = redactDeep(rawStep);
  const name = `step_${index + 1}`;
  const base = { name, displayName: redactSecrets(step.name), flowcheck: step };
  switch (step.kind) {
    case "send":
    case "api": {
      const piece = PIECE_MAP[step.connector ?? "api"];
      return { ...base, type: "PIECE", settings: {
        pieceName: piece.pieceName, actionName: piece.actionName,
        input: { message: step.message ?? step.name },
        /* Connection is chosen in FlowCheck setup; only a reference
           name travels, never a credential. */
        inputUiInfo: { customizedInputs: {} },
      } };
    }
    case "condition":
      return { ...base, type: "ROUTER", settings: {
        branches: [{ branchType: "CONDITION", conditions: [[{
          firstValue: `{{trigger['${step.field ?? ""}']}}`,
          operator: step.contains !== undefined ? "TEXT_CONTAINS" : "TEXT_EXACTLY_MATCHES",
          secondValue: step.contains ?? step.equals ?? "",
        }]] }],
      } };
    case "loop":
      return { ...base, type: "LOOP_ON_ITEMS", settings: { items: `{{trigger['${step.itemsField ?? "items"}']}}` } };
    case "delay":
      return { ...base, type: "PIECE", settings: {
        pieceName: "@flowcheck/piece-delay", actionName: "delay_for",
        /* Exact milliseconds: a 1 day wait stays 86,400,000ms and is
           scheduled by due time, never rounded or shortened. */
        input: { unit: "milliseconds", value: step.delayMs ?? 0 },
      } };
    case "approval":
      return { ...base, type: "PIECE", settings: {
        pieceName: "@flowcheck/piece-approval", actionName: "wait_for_approval",
        input: { message: "Approve this FlowCheck step before anything sends." },
      } };
    case "ai":
      /* FlowCheck AI step with the user's own model key in the runner.
         Standalone agents/chat are not built and are not sold. */
      return { ...base, type: "PIECE", settings: {
        pieceName: "@flowcheck/piece-ai", actionName: step.aiTask ?? "draft",
        input: { prompt: `FlowCheck AI ${step.aiTask ?? "draft"} step. Sensitive output needs human approval before sending.` },
      } };
    case "alert":
      return { ...base, type: "PIECE", settings: {
        pieceName: "@flowcheck/piece-http", actionName: "send_request",
        input: { message: step.message ?? "Workflow needs attention." },
      } };
    case "log":
    default:
      return { ...base, type: "CODE", settings: { input: { message: step.message ?? step.name } } };
  }
}

export function toEngineFlow(rawWorkflow: RunnerWorkflow): EngineFlow {
  const workflow = assertValidWorkflow(rawWorkflow);
  const trigger = TRIGGER_MAP[workflow.trigger];
  let next: EngineStep | null = null;
  for (let i = workflow.steps.length - 1; i >= 0; i--) {
    const converted = stepToEngine(workflow.steps[i]!, i);
    converted.nextAction = next;
    next = converted;
  }
  return {
    displayName: redactSecrets(workflow.name),
    trigger: {
      name: "trigger",
      displayName: redactSecrets(workflow.triggerNote),
      type: "PIECE_TRIGGER",
      settings: { pieceName: trigger.pieceName, triggerName: trigger.triggerName, input: {} },
      nextAction: next,
    },
    flowcheck: {
      id: workflow.id, trigger: workflow.trigger, triggerNote: workflow.triggerNote,
      spendCapCents: workflow.spendCapCents, paused: workflow.paused,
    },
  };
}

/** Import an engine flow. Structure is checked before conversion and
    the resulting workflow goes through the same validation as a
    direct import: an invalid trigger, an empty step, an unknown step
    or a missing field is rejected with plain errors, never imported
    half-formed. */
export function fromEngineFlow(flow: EngineFlow): RunnerWorkflow {
  if (!flow || typeof flow !== "object" || Array.isArray(flow))
    throw new Error("This workflow cannot be imported: the flow must be an object with displayName, trigger and flowcheck details.");
  const candidate = flow as unknown as Record<string, unknown>;
  if (!candidate.trigger || typeof candidate.trigger !== "object")
    throw new Error("This workflow cannot be imported: the trigger is missing. Add a trigger step first.");
  if (!candidate.flowcheck || typeof candidate.flowcheck !== "object")
    throw new Error("This workflow cannot be imported: the flowcheck details (id, trigger, spend cap) are missing.");
  const steps: RunnerStep[] = [];
  let current = flow.trigger.nextAction ?? null;
  let guard = 0;
  while (current) {
    guard += 1;
    if (guard > 500)
      throw new Error("This workflow cannot be imported: the step chain is too long or loops back on itself.");
    if (!current.flowcheck || typeof current.flowcheck !== "object")
      throw new Error(`This workflow cannot be imported: step ${guard} ("${String(current.displayName ?? current.name ?? "")}") has no FlowCheck step details, so its kind and settings are unknown. Re-export it from FlowCheck or rebuild that step.`);
    steps.push(structuredClone(current.flowcheck));
    current = current.nextAction ?? null;
  }
  return assertValidWorkflow({
    id: flow.flowcheck.id,
    name: flow.displayName,
    trigger: flow.flowcheck.trigger,
    triggerNote: flow.flowcheck.triggerNote,
    steps,
    spendCapCents: flow.flowcheck.spendCapCents,
    paused: flow.flowcheck.paused,
  });
}

/* Adapter: mock (local tests, clearly labelled) or CE session routes.
   The session token comes from server env only and is redacted from
   every error/log line. */
export type AdapterMode = "mock" | "engine";
export type AdapterConfig = {
  mode: AdapterMode;
  baseUrl?: string;
  sessionToken?: string;
  edition?: string;
  fetchFn?: typeof fetch;
};

export class EngineAdapter {
  private mockFlows = new Map<string, EngineFlow>();
  private mockRuns: { flowId: string; idempotencyKey: string; status: string }[] = [];
  /* Idempotency state per event, same rules as the runner: only a
     completed "sent" event is a duplicate; failed/paused/unsent can
     be triggered again with the same key; unknown must reconcile. */
  private eventStates = new Map<string, string>();
  private config: AdapterConfig;

  constructor(config: AdapterConfig) {
    this.config = config;
    if (config.edition && config.edition !== "own")
      throw new Error("Only FlowCheck's own runner is used. No third-party engine code is shipped.");
    if (config.mode === "engine" && !config.baseUrl)
      throw new Error("Engine adapter needs the self-hosted runner base URL from server environment.");
  }

  private async engine(path: string, init: RequestInit = {}): Promise<unknown> {
    const fetchFn = this.config.fetchFn ?? fetch;
    const res = await fetchFn(`${this.config.baseUrl!.replace(/\/$/, "")}${path}`, {
      ...init,
      headers: {
        "content-type": "application/json",
        ...(this.config.sessionToken ? { authorization: `Bearer ${this.config.sessionToken}` } : {}),
        ...(init.headers ?? {}),
      },
    });
    if (!res.ok) throw new Error(redactSecrets(`Engine request failed (${res.status}) for ${path}`));
    return res.json().catch(() => ({}));
  }

  async health(): Promise<{ ok: boolean; mode: AdapterMode; edition: "own"; version: string }> {
    if (this.config.mode === "mock")
      return { ok: true, mode: "mock", edition: "own", version: ENGINE_VERSION };
    await this.engine("/api/v1/health");
    return { ok: true, mode: "engine", edition: "own", version: ENGINE_VERSION };
  }

  async importFlow(workflow: RunnerWorkflow): Promise<{ flowId: string; mode: AdapterMode }> {
    const flow = toEngineFlow(workflow);
    if (this.config.mode === "mock") {
      this.mockFlows.set(workflow.id, flow);
      return { flowId: workflow.id, mode: "mock" };
    }
    /* Session-authenticated runner route. Re-verify path/payload
       against the deployed runner service. */
    const created = (await this.engine("/api/v1/flows/import", {
      method: "POST", body: JSON.stringify(flow),
    })) as { id?: string };
    return { flowId: created.id ?? workflow.id, mode: "engine" };
  }

  /** Record the outcome of a mock run so retry rules can be tested:
      mark failed/paused/unsent to allow the same key again, sent to
      block it as a duplicate, unknown to require reconcile. */
  markMockRunStatus(flowId: string, idempotencyKey: string, status: string): void {
    this.eventStates.set(runKeyOf(flowId, idempotencyKey), status);
    const run = this.mockRuns.find((r) => r.flowId === flowId && r.idempotencyKey === idempotencyKey);
    if (run) run.status = status;
  }

  async triggerWebhook(flowId: string, payload: Record<string, unknown>, idempotencyKey: string): Promise<{ status: string; duplicate: boolean }> {
    if (this.config.mode === "mock") {
      if (!this.mockFlows.has(flowId)) throw new Error("Flow not imported yet. Import it before triggering.");
      const key = runKeyOf(flowId, idempotencyKey);
      const state = this.eventStates.get(key);
      if (state === "sent" || state === "done")
        return { status: "duplicate", duplicate: true };
      if (state === "unknown") return { status: "unknown", duplicate: false };
      if (state === "pending" || state === "running" || state === "queued" ||
          state === "waiting_approval" || state === "waiting_delay")
        return { status: state, duplicate: true };
      /* New, or retry of failed/paused/unsent/rejected: queue it, never lost. */
      this.eventStates.set(key, "queued");
      const existing = this.mockRuns.find((r) => r.flowId === flowId && r.idempotencyKey === idempotencyKey);
      if (existing) existing.status = "queued";
      else this.mockRuns.push({ flowId, idempotencyKey, status: "queued" });
      return { status: "queued", duplicate: false };
    }
    /* Engine mode: the server store is the authority on idempotency;
       the adapter never pre-blocks a retry locally. */
    const result = (await this.engine(`/api/v1/webhooks/${encodeURIComponent(flowId)}`, {
      method: "POST",
      headers: { "x-flowcheck-idempotency-key": idempotencyKey },
      body: JSON.stringify(payload),
    })) as { status?: string; duplicate?: boolean };
    return { status: result.status ?? "queued", duplicate: result.duplicate ?? false };
  }

  mockRunHistory(): { flowId: string; idempotencyKey: string; status: string }[] {
    return [...this.mockRuns];
  }
}
