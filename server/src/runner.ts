/* FlowCheck Runner: describe a job in plain words, build it, test it
   with sample data, run it, and get told plainly if it breaks. For any
   business, not one trade.

   Honest limits: connectors shipped here are clearly labelled mocks.
   Live Gmail, Sheets, WhatsApp, Slack, Telegram and generic API
   connections require the user's own production credentials connected
   after domain, email and payment setup. Nothing here claims a live
   connection, a live AI model, or real sending. Secrets are never
   stored in workflows, shown in the UI, written to logs, or shipped in
   the zip: connections hold only a secret reference resolved by a
   production vault.

   Delivery safety model (see docs/ARCHITECTURE.md in the engine
   package): every event has an idempotency state machine
   (pending/running/failed/paused/unsent/sent/unknown). Only a
   completed "sent" event is blocked as a duplicate; failed, paused and
   unsent events can be retried with the same key and resume where they
   stopped. Before any connector call, a send intent is written to a
   persistent outbox with a connector idempotency key. Run ids are
   random UUIDs, recipient lists are never silently truncated (counts
   account for everyone), and workflow imports are validated. A send
   identity is workflow + event + step + recipient + subject
   (invoice/order/job/event number): the same customer's second
   invoice sends, a retry of the same invoice does not. A name alone
   is never a unique identity: two people with the same name are
   distinct rows. Corrected lists on retry preserve each recipient's
   original identity when contact details are added; when a match is
   genuinely ambiguous and someone may already have been sent to, the
   run stops as needs_confirmation for a person instead of guessing
   and risking a repeat. If the
   outcome of a send is unknown (crash, timeout or lost reply), the
   run stops in
   "unknown" and must be reconciled by a person; it is never blindly
   resent. That is still not an absolute no-duplicate guarantee for a
   real connector that ignores idempotency keys: it promises no blind
   resend, and duplicate suppression where the connector honours the
   key. Delays are scheduled with a persisted due time; a 1 day wait
   resumes 24 hours later, it does not sleep in the worker. */

export type TriggerKind = "schedule" | "webhook" | "form" | "email" | "row";
export type ConnectorKind = "gmail" | "sheets" | "whatsapp" | "slack" | "telegram" | "api" | "calendar";
export type StepKind =
  | "condition" | "delay" | "loop" | "approval" | "ai" | "send" | "api" | "log" | "alert";

export type RunnerStep = {
  id: string;
  name: string;
  kind: StepKind;
  connector?: ConnectorKind;
  action?: string;
  message?: string;
  /** condition: continue only if event[field] equals/contains value */
  field?: string;
  equals?: string;
  contains?: string;
  delayMs?: number;
  /** loop: repeat the next send/api step for each item in event[itemsField] */
  itemsField?: string;
  aiTask?: "classify" | "draft" | "reply";
  sensitive?: boolean;
  costCents?: number;
};

export type RunnerWorkflow = {
  id: string;
  name: string;
  trigger: TriggerKind;
  triggerNote: string;
  steps: RunnerStep[];
  spendCapCents: number;
  paused: boolean;
};

export type RecipientCounts = {
  total: number;
  sent: number;
  skippedAlreadySent: number;
  failed: number;
  remaining: number;
};

export type StepRecord = {
  stepId: string;
  name: string;
  status: "done" | "skipped" | "failed" | "blocked" | "waiting_approval" | "waiting_delay" | "unknown" | "rejected";
  attempts: number;
  detail: string;
  error?: string;
  fix?: string;
  backoffMs?: number[];
  /** Recipient accounting for loop sends: every recipient is counted
      as sent, already sent, failed or remaining. Never silent. */
  counts?: RecipientCounts;
};

/** Idempotency state of one event. Only "sent" (completed) blocks a
    retry as a duplicate. "unknown" blocks resending until a person
    reconciles what actually happened. */
export type IdempotencyState =
  | "pending" | "running" | "failed" | "paused" | "unsent" | "sent" | "unknown" | "rejected";

export type RunStatus =
  | "queued" | "running" | "done" | "failed" | "unsent" | "waiting_approval"
  | "waiting_delay" | "unknown" | "rejected" | "duplicate" | "paused"
  /** A corrected recipient list could not be matched safely to who
      already sent. Nothing new sends until a person confirms the
      proposed matching (approve) or supplies a clearer list. */
  | "needs_confirmation";

export type RunRecord = {
  id: string;
  workflowId: string;
  workflowName: string;
  trigger: TriggerKind;
  idempotencyKey: string;
  status: RunStatus;
  state: IdempotencyState;
  steps: StepRecord[];
  spentCents: number;
  alert?: string;
  createdAt: number;
  updatedAt: number;
  /** Persisted resume point: retries and restarts continue here. */
  nextStepIndex: number;
  /** Persisted due time while a delay step is waiting. */
  dueAt: number | null;
  /** Loop items carried across approval/delay/restart to the send step.
      The whole list is carried; it is never silently truncated. A
      corrected list supplied on retry replaces it (see enqueue). */
  loopItems: unknown[] | null;
  /** Stable send identity per loop row, parallel to loopItems and
      persisted with the run. Assigned when the loop is captured
      (same-name rows get distinct row identities) and preserved
      across a corrected list when email/phone/id details are added,
      so someone already sent is skipped under their original
      identity instead of being sent again under a new one. */
  loopRecipientKeys?: string[] | null;
  /** Set when a corrected list match is ambiguous and a repeat send
      is possible: the run waits for a person to confirm the proposed
      matching, or for a clearer list with stable ids. */
  needsConfirmation?: {
    reason: string; ambiguous: string[];
    /** Where the run returns once a person confirms the matching. */
    returnTo?: RunStatus;
  } | null;
  loopStepId: string | null;
  /** Event field the loop list came from, so a corrected list on
      retry can be recognised and applied. */
  loopItemsField?: string | null;
  /** Latest recipient accounting from a loop send step. */
  recipientCounts?: RecipientCounts;
  event: Record<string, unknown>;
};

export type OutboxStatus = "intent" | "sent" | "failed" | "unknown";
export type OutboxEntry = {
  /** Connector idempotency key, stable across retries and restarts. */
  key: string;
  runKey: string;
  workflowId: string;
  stepId: string;
  targetIndex: number;
  /** Stable recipient identity (email/phone/id/name+invoice hash), so
      a corrected list skips people already sent wherever they now sit
      in the list, instead of keying only on list position. */
  recipientKey?: string;
  provider: ConnectorKind;
  action: string;
  /** Redacted rendered message, kept so a person can reconcile. */
  message: string;
  messageHash: string;
  status: OutboxStatus;
  attempts: number;
  createdAt: number;
  updatedAt: number;
  detail?: string;
  error?: string;
};

export type StoredRun = {
  key: string;
  workflow: RunnerWorkflow;
  run: RunRecord;
  updatedAt: number;
};

/** Persistent store for runs, the send outbox and registered
    workflows. The engine package ships a file implementation
    (engineStore.ts, append-only log with snapshot compaction and
    retention, single process) plus this
    in-memory one for browser/sample use. A multi-replica deployment
    needs a transactional database implementation of this interface. */
export interface EngineStore {
  getRun(key: string): StoredRun | null;
  putRun(stored: StoredRun): void;
  listRuns(): StoredRun[];
  getOutbox(key: string): OutboxEntry | null;
  putOutbox(entry: OutboxEntry): void;
  listOutbox(): OutboxEntry[];
  getWorkflow(id: string): RunnerWorkflow | null;
  putWorkflow(workflow: RunnerWorkflow): void;
  listWorkflows(): RunnerWorkflow[];
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export class MemoryEngineStore implements EngineStore {
  private runs = new Map<string, StoredRun>();
  private outbox = new Map<string, OutboxEntry>();
  private workflows = new Map<string, RunnerWorkflow>();
  getRun(key: string): StoredRun | null {
    const found = this.runs.get(key);
    return found ? clone(found) : null;
  }
  putRun(stored: StoredRun): void { this.runs.set(stored.key, clone(stored)); }
  listRuns(): StoredRun[] { return [...this.runs.values()].map((r) => clone(r)); }
  getOutbox(key: string): OutboxEntry | null {
    const found = this.outbox.get(key);
    return found ? clone(found) : null;
  }
  putOutbox(entry: OutboxEntry): void { this.outbox.set(entry.key, clone(entry)); }
  listOutbox(): OutboxEntry[] { return [...this.outbox.values()].map((e) => clone(e)); }
  getWorkflow(id: string): RunnerWorkflow | null {
    const found = this.workflows.get(id);
    return found ? clone(found) : null;
  }
  putWorkflow(workflow: RunnerWorkflow): void { this.workflows.set(workflow.id, clone(workflow)); }
  listWorkflows(): RunnerWorkflow[] { return [...this.workflows.values()].map((w) => clone(w)); }
  /** Serialisable snapshot so the SaaS layer can persist a run
      (waiting approval/delay, outbox intents) in its database and
      restore it on the next request. Secrets are never in here:
      connectors resolve credentials outside the store. */
  snapshot(): { runs: StoredRun[]; outbox: OutboxEntry[]; workflows: RunnerWorkflow[] } {
    return { runs: this.listRuns(), outbox: this.listOutbox(), workflows: this.listWorkflows() };
  }
  static fromSnapshot(data: unknown): MemoryEngineStore {
    const store = new MemoryEngineStore();
    if (!data || typeof data !== "object" || Array.isArray(data)) return store;
    const d = data as { runs?: unknown; outbox?: unknown; workflows?: unknown };
    if (Array.isArray(d.runs)) for (const r of d.runs) {
      const item = r as StoredRun;
      if (item && typeof item.key === "string" && item.run && item.workflow) store.putRun(item);
    }
    if (Array.isArray(d.outbox)) for (const e of d.outbox) {
      const entry = e as OutboxEntry;
      if (entry && typeof entry.key === "string") store.putOutbox(entry);
    }
    if (Array.isArray(d.workflows)) for (const w of d.workflows) {
      const wf = w as RunnerWorkflow;
      if (wf && typeof wf.id === "string") store.putWorkflow(wf);
    }
    return store;
  }
}

/** The connector did not send (temporary or permanent refusal). Safe
    to retry with the same idempotency key. */
export class ConnectorNotSentError extends Error {
  readonly outcome = "not_sent" as const;
}
/** The send may or may not have happened (lost reply, crash after the
    request). Never retry blindly: reconcile first. */
export class ConnectorOutcomeUnknownError extends Error {
  readonly outcome = "unknown" as const;
}

export type ConnectionStatus = "not_connected" | "mock" | "connected";
export type Connection = {
  provider: ConnectorKind;
  label: string;
  status: ConnectionStatus;
  /** Reference into the production vault. Never the secret itself. */
  secretRef: string | null;
  note: string;
};

/* Credential vault abstraction. Production implementation: envelope
   encryption with a KMS-managed key, ciphertext at rest, plaintext only
   in memory for the outbound call, never logged or returned to the UI.
   The MVP ships the interface plus a mock vault that stores references
   only and refuses real secrets, so no credential can leak through it. */
export interface CredentialVault {
  put(provider: ConnectorKind, secret: string): Promise<string>;
  resolve(secretRef: string): Promise<string | null>;
  status(provider: ConnectorKind): ConnectionStatus;
}
export class MockVault implements CredentialVault {
  private refs = new Map<string, ConnectorKind>();
  async put(provider: ConnectorKind, _secret: string): Promise<string> {
    void _secret; // deliberately discarded: mock mode stores no secrets
    const ref = `mock-ref:${provider}`;
    this.refs.set(ref, provider);
    return ref;
  }
  async resolve(secretRef: string): Promise<string | null> {
    return this.refs.has(secretRef) ? "mock-credential-not-real" : null;
  }
  status(provider: ConnectorKind): ConnectionStatus {
    return [...this.refs.values()].includes(provider) ? "mock" : "not_connected";
  }
}

export const CONNECTIONS: Connection[] = [
  { provider: "gmail", label: "Gmail", status: "not_connected", secretRef: null, note: "Connect your Google account in production to send and watch email. Mock mode pretends." },
  { provider: "sheets", label: "Google Sheets", status: "not_connected", secretRef: null, note: "Connect your Google account in production to add and watch rows. Mock mode pretends." },
  { provider: "whatsapp", label: "WhatsApp", status: "not_connected", secretRef: null, note: "Connect your WhatsApp business number in production. Mock mode pretends." },
  { provider: "slack", label: "Slack", status: "not_connected", secretRef: null, note: "Connect your Slack workspace in production. Mock mode pretends." },
  { provider: "telegram", label: "Telegram", status: "not_connected", secretRef: null, note: "Connect your Telegram bot in production. Mock mode pretends." },
  { provider: "api", label: "Any other app (API step)", status: "not_connected", secretRef: null, note: "Add the other app's key to the vault in production. Mock mode pretends." },
];

/* Secret-shaped key names, in camelCase, snake_case and kebab-case.
   Used for JSON ("apiKey": "..."), assignments (token=...), headers
   (x-api-key: ...) and URL query strings (?access_token=...). */
const SECRET_KEY =
  "(?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|id[_-]?token|" +
  "client[_-]?secret|client[_-]?id|auth[_-]?token|session[_-]?token|" +
  "secret[_-]?key|private[_-]?key|password|passwd|secret|token|authorization)";

/** Strip anything that looks like a secret before it reaches a log,
    run history, error, alert or export. Covers Bearer/Basic headers,
    token= assignments, JSON secret fields, Google ya29. OAuth tokens,
    known key prefixes, JWTs and bot tokens. Template placeholders
    ({{token}}) are left alone: they are not secrets. */
export function redactSecrets(text: string): string {
  return text
    /* JSON fields: "apiKey": "value" / 'client_secret': 'value' */
    .replace(new RegExp(`(["']?${SECRET_KEY}["']?\\s*:\\s*)(["'])(?!\\{\\{)(?:(?!\\2).)*\\2`, "gi"),
      "$1$2[hidden]$2")
    /* Authorization schemes: Bearer xxx, Basic xxx */
    .replace(/\b(Bearer|Basic)\s+(?!\{\{)[A-Za-z0-9\-._~+/=]{4,}/gi, "$1 [hidden]")
    /* Google OAuth access tokens */
    .replace(/\bya29\.[A-Za-z0-9\-._~+/=]{8,}/g, "[hidden]")
    /* Known provider key prefixes */
    .replace(/\b(sk_live_|sk_test_|rk_live_|whsec_|sk-|AIza|ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|glpat-|xox[baprs]-|AKIA|ASIA)[A-Za-z0-9_\-]{8,}/g, "$1[hidden]")
    /* JWTs */
    .replace(/\beyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{4,}\.[A-Za-z0-9_\-]{4,}\b/g, "[hidden]")
    /* Telegram-style bot tokens */
    .replace(/\b\d{8,}:[A-Za-z0-9_\-]{20,}\b/g, "[hidden bot token]")
    /* key=value / key: value, including URL query parameters.
       Quoted values keep their quotes; placeholders are untouched. */
    .replace(new RegExp(`\\b(${SECRET_KEY}|x-api-key)(\\s*[:=]\\s*)(["']?)(?!\\{\\{|\\[hidden\\])[^\\s"',;&]+\\3`, "gi"),
      "$1$2$3[hidden]$3")
    /* PEM private key blocks */
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
      "[hidden private key]");
}

/** Deep-redact a value for history/export responses: secret-named
    fields are hidden whole, every string is passed through
    redactSecrets. The stored run keeps the real event for retry;
    only what leaves the engine is redacted. */
export function redactDeep<T>(value: T): T {
  if (typeof value === "string") return redactSecrets(value) as T;
  if (Array.isArray(value)) return value.map((item) => redactDeep(item)) as T;
  if (value && typeof value === "object") {
    const secretField = new RegExp(`^${SECRET_KEY}$`, "i");
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>))
      out[key] = secretField.test(key) && item !== null && item !== undefined && item !== ""
        ? "[hidden]"
        : redactDeep(item);
    return out as T;
  }
  return value;
}

/* Workflow import validation. An invalid trigger, an empty step, an
   unknown step kind or a missing required field is rejected with
   plain errors naming the step, before anything is registered or
   run. Returns a normalised copy with only known fields, so stray
   fields (including anything secret-shaped) never travel onwards. */
export const TRIGGER_KINDS: TriggerKind[] = ["schedule", "webhook", "form", "email", "row"];
export const CONNECTOR_KINDS: ConnectorKind[] = ["gmail", "sheets", "whatsapp", "slack", "telegram", "api", "calendar"];
export const STEP_KINDS: StepKind[] =
  ["condition", "delay", "loop", "approval", "ai", "send", "api", "log", "alert"];
export const MAX_WORKFLOW_STEPS = 200;
/** Explicit recipient limit for one loop send. Lists up to this size
    are processed in full; a longer list is blocked before anything
    sends, with counts, never silently truncated. */
export const MAX_LOOP_RECIPIENTS = 5000;

export type WorkflowValidation =
  | { ok: true; workflow: RunnerWorkflow; errors: [] }
  | { ok: false; workflow: null; errors: string[] };

export function validateWorkflow(value: unknown): WorkflowValidation {
  const errors: string[] = [];
  if (!value || typeof value !== "object" || Array.isArray(value))
    return { ok: false, workflow: null, errors: ["Workflow must be an object with id, name, trigger, steps and spendCapCents."] };
  const w = value as Record<string, unknown>;
  const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
  if (!nonEmpty(w.id)) errors.push("Workflow id is missing. Give the workflow a short id.");
  else if (w.id.includes(":"))
    errors.push("Workflow id must not contain ':'. It is the persistent run-key separator; use a hyphen instead, for example \"sales-flow\".");
  if (!nonEmpty(w.name)) errors.push("Workflow name is missing. Give the workflow a name.");
  if (!TRIGGER_KINDS.includes(w.trigger as TriggerKind))
    errors.push(`Trigger "${String(w.trigger ?? "")}" is not valid. Use one of: ${TRIGGER_KINDS.join(", ")}.`);
  if (w.triggerNote !== undefined && typeof w.triggerNote !== "string")
    errors.push("Trigger note must be text describing when the workflow starts.");
  if (typeof w.spendCapCents !== "number" || !Number.isFinite(w.spendCapCents) || w.spendCapCents < 0)
    errors.push("Spend cap (spendCapCents) must be a number of cents, 0 or more.");
  if (w.paused !== undefined && typeof w.paused !== "boolean")
    errors.push("Paused must be true or false.");
  if (!Array.isArray(w.steps) || w.steps.length === 0)
    errors.push("Workflow has no steps. Add at least one step.");
  else if (w.steps.length > MAX_WORKFLOW_STEPS)
    errors.push(`Workflow has ${w.steps.length} steps; the limit is ${MAX_WORKFLOW_STEPS}. Split it into smaller workflows.`);

  const steps: RunnerStep[] = [];
  const seenIds = new Set<string>();
  if (Array.isArray(w.steps)) {
    w.steps.forEach((raw, index) => {
      const label = `Step ${index + 1}`;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        errors.push(`${label} is empty. Every step needs an id, a name and a kind.`);
        return;
      }
      const s = raw as Record<string, unknown>;
      if (!nonEmpty(s.id)) errors.push(`${label} has no id. Give every step a short id.`);
      else if (seenIds.has(s.id)) errors.push(`${label} reuses id "${s.id}". Step ids must be unique.`);
      else seenIds.add(s.id);
      if (!nonEmpty(s.name)) errors.push(`${label} has no name. Name the step in plain words.`);
      if (!STEP_KINDS.includes(s.kind as StepKind)) {
        errors.push(`${label} kind "${String(s.kind ?? "")}" is not valid. Use one of: ${STEP_KINDS.join(", ")}.`);
        return;
      }
      const kind = s.kind as StepKind;
      const step: RunnerStep = {
        id: nonEmpty(s.id) ? s.id : `step-${index + 1}`,
        name: nonEmpty(s.name) ? s.name : label,
        kind,
      };
      if (s.connector !== undefined) {
        if (!CONNECTOR_KINDS.includes(s.connector as ConnectorKind))
          errors.push(`${label} connector "${String(s.connector)}" is not valid. Use one of: ${CONNECTOR_KINDS.join(", ")}.`);
        else step.connector = s.connector as ConnectorKind;
      }
      if ((kind === "send" || kind === "api") && s.connector === undefined)
        errors.push(`${label} is a ${kind} step with no connector. Choose where it sends (${CONNECTOR_KINDS.join(", ")}).`);
      if (s.action !== undefined) {
        if (!nonEmpty(s.action)) errors.push(`${label} action must be text, for example "send".`);
        else step.action = s.action;
      }
      if (kind === "send" || kind === "api" || kind === "log" || kind === "alert") {
        /* Present but blank/greeting-only wording passes import and is
           blocked at send time with the blank-message error. */
        if (typeof s.message !== "string" || s.message.length === 0)
          errors.push(`${label} (${kind}) has no message. Write the message wording, using {{field}} for values from the event.`);
        else step.message = s.message;
      } else if (s.message !== undefined) {
        if (typeof s.message !== "string") errors.push(`${label} message must be text.`);
        else step.message = s.message;
      }
      if (kind === "condition") {
        if (!nonEmpty(s.field)) errors.push(`${label} is a condition with no field to check. Name the event field, for example "status".`);
        else step.field = s.field;
        if (s.equals !== undefined) {
          if (typeof s.equals !== "string") errors.push(`${label} condition "equals" must be text.`);
          else step.equals = s.equals;
        }
        if (s.contains !== undefined) {
          if (typeof s.contains !== "string") errors.push(`${label} condition "contains" must be text.`);
          else step.contains = s.contains;
        }
      }
      if (kind === "delay") {
        if (typeof s.delayMs !== "number" || !Number.isFinite(s.delayMs) || s.delayMs < 0)
          errors.push(`${label} is a wait step with no valid length. Set delayMs in milliseconds (1 day = 86400000).`);
        else step.delayMs = s.delayMs;
      }
      if (kind === "loop") {
        if (s.itemsField !== undefined && !nonEmpty(s.itemsField))
          errors.push(`${label} is a loop with an empty list field. Name the event field holding the list, for example "invoices".`);
        else step.itemsField = nonEmpty(s.itemsField) ? s.itemsField : "items";
      }
      if (kind === "ai") {
        if (s.aiTask !== undefined && !["classify", "draft", "reply"].includes(s.aiTask as string))
          errors.push(`${label} AI task "${String(s.aiTask)}" is not valid. Use classify, draft or reply.`);
        else step.aiTask = (s.aiTask as RunnerStep["aiTask"]) ?? "draft";
      }
      if (s.sensitive !== undefined) {
        if (typeof s.sensitive !== "boolean") errors.push(`${label} sensitive must be true or false.`);
        else step.sensitive = s.sensitive;
      }
      if (s.costCents !== undefined) {
        if (typeof s.costCents !== "number" || !Number.isFinite(s.costCents) || s.costCents < 0)
          errors.push(`${label} cost must be a number of cents, 0 or more.`);
        else step.costCents = s.costCents;
      }
      steps.push(step);
    });
  }
  if (errors.length) return { ok: false, workflow: null, errors };
  return {
    ok: true, errors: [],
    workflow: {
      id: w.id as string, name: w.name as string,
      trigger: w.trigger as TriggerKind,
      triggerNote: typeof w.triggerNote === "string" ? w.triggerNote : "",
      steps, spendCapCents: w.spendCapCents as number,
      paused: w.paused === true,
    },
  };
}

/** Validate or throw one plain error listing every problem. */
export function assertValidWorkflow(value: unknown): RunnerWorkflow {
  const result = validateWorkflow(value);
  if (!result.ok)
    throw new Error(`This workflow cannot be imported or run: ${result.errors.join(" ")}`);
  return result.workflow;
}

/** Render {{field}} / {{ai.reply}} placeholders from a context object.
    Missing or empty values are reported, never silently blanked: the
    caller blocks the send so a customer never gets "Hi " with the
    name, quote or reply missing. */
export function fillTemplate(
  template: string,
  context: Record<string, unknown>,
): { text: string; missing: string[] } {
  const missing: string[] = [];
  const text = template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, path: string) => {
    let value: unknown = context;
    for (const part of path.split(".")) {
      value = value && typeof value === "object"
        ? (value as Record<string, unknown>)[part]
        : undefined;
    }
    if (value === undefined || value === null || value === "" ||
        (typeof value === "number" && Number.isNaN(value))) {
      if (!missing.includes(path)) missing.push(path);
      return "";
    }
    return typeof value === "object" ? JSON.stringify(value) : String(value);
  });
  return { text, missing };
}

/** A rendered message that is empty, punctuation only, or just a
    greeting ("Hi ", "Hello,") must never be sent. */
export function isBlankMessage(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (/^[\s,!.?;:\-–—]+$/.test(trimmed)) return true;
  return /^(hi|hello|hey|dear|thanks|thank you|good morning|good afternoon)[\s,!.]*$/i.test(trimmed);
}

function messageHash(text: string): string {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  return hash.toString(16).padStart(8, "0");
}

export type ConnectorCall = {
  provider: ConnectorKind;
  action: string;
  /** The exact rendered message handed to the connector. */
  message: string;
  detail: string;
  idempotencyKey: string | null;
  mock: true;
};
/** Connector contract, including the timeout policy every real
    connector must follow:
    - Resolve only when the provider confirmed the send.
    - Throw ConnectorNotSentError only when the provider definitely
      did not send (refusal, validation error, connection never made).
      Only this outcome is retried automatically.
    - Throw ConnectorOutcomeUnknownError on any timeout, abort,
      network drop or lost reply after the request may have reached
      the provider. A timeout is never "not sent": the message may
      already be on its way, so the run stops as unknown and a person
      reconciles. The runner also treats any other/unexpected error
      from a connector as unknown, never as a safe retry.
    - Honour payload.idempotencyKey: a repeat call with a key already
      sent must return the original result without sending again. */
export interface Connector {
  execute(action: string, payload: Record<string, unknown>): Promise<{ detail: string }>;
}

/** Classify a connector error. Only an explicit not-sent outcome is
    retryable; timeouts and everything unexpected are unknown. */
export function classifyConnectorError(error: unknown): "not_sent" | "unknown" {
  if (error instanceof ConnectorNotSentError) return "not_sent";
  return "unknown";
}

/** Clearly labelled mock connector for sample/test runs. Can refuse
    the first N calls before sending (not sent, retryable), always
    refuse (not sent), time out after the request may have sent
    (outcome unknown, never blindly retried), or lose the reply after
    sending (outcome unknown). It honours the idempotency key: a
    repeat call with a key it already sent returns the original
    result without sending again, which is the behaviour a real
    connector must have for duplicate suppression. */
export class MockConnector implements Connector {
  calls: ConnectorCall[] = [];
  private sentByKey = new Map<string, string>();
  readonly provider: ConnectorKind;
  private failTimes: number;
  private alwaysFail: boolean;
  private loseReplyTimes: number;
  private timeoutTimes: number;
  constructor(
    provider: ConnectorKind,
    failTimes = 0,
    alwaysFail = false,
    loseReplyTimes = 0,
    timeoutTimes = 0,
  ) {
    this.provider = provider;
    this.failTimes = failTimes;
    this.alwaysFail = alwaysFail;
    this.loseReplyTimes = loseReplyTimes;
    this.timeoutTimes = timeoutTimes;
  }
  async execute(action: string, payload: Record<string, unknown>): Promise<{ detail: string }> {
    const message = redactSecrets(String(payload.message ?? payload.detail ?? action));
    const key = typeof payload.idempotencyKey === "string" ? payload.idempotencyKey : null;
    if (key && this.sentByKey.has(key))
      return { detail: `${this.sentByKey.get(key)} (duplicate suppressed by connector idempotency key)` };
    this.calls.push({ provider: this.provider, action, message, detail: message, idempotencyKey: key, mock: true });
    if (this.alwaysFail)
      throw new ConnectorNotSentError(`${this.provider} refused the request (mock permanent failure, nothing sent)`);
    if (this.failTimes > 0) {
      this.failTimes -= 1;
      throw new ConnectorNotSentError(`${this.provider} refused the request before sending (mock temporary failure, nothing sent)`);
    }
    const detail = `Mock ${this.provider} ${action}: ${message}`;
    if (key) this.sentByKey.set(key, detail);
    if (this.timeoutTimes > 0) {
      this.timeoutTimes -= 1;
      /* The request reached the provider and may have sent; the
         answer never arrived. Unknown outcome, reconcile required. */
      throw new ConnectorOutcomeUnknownError(
        `${this.provider} timed out waiting for the provider reply; the message may have sent (mock timeout, outcome unknown)`);
    }
    if (this.loseReplyTimes > 0) {
      this.loseReplyTimes -= 1;
      throw new ConnectorOutcomeUnknownError(
        `${this.provider} may have sent but the reply was lost (mock unknown outcome)`);
    }
    return { detail };
  }
}

export function mockConnectors(
  failures: Partial<Record<ConnectorKind, { failTimes?: number; alwaysFail?: boolean; loseReplyTimes?: number; timeoutTimes?: number }>> = {},
): Record<ConnectorKind, MockConnector> {
  const make = (p: ConnectorKind) =>
    new MockConnector(p, failures[p]?.failTimes ?? 0, failures[p]?.alwaysFail ?? false,
      failures[p]?.loseReplyTimes ?? 0, failures[p]?.timeoutTimes ?? 0);
  return { gmail: make("gmail"), sheets: make("sheets"), whatsapp: make("whatsapp"), slack: make("slack"), telegram: make("telegram"), api: make("api"), calendar: make("calendar") };
}

/** Deterministic local AI stand-in for tests/sample runs and the
    rules fallback when Gemini is off/unconfigured/rate-limited. No
    live model is called here; the SaaS layer may inject the optional
    Gemini provider (server/src/gemini.ts) behind the same step,
    still under approval + spend cap + quota.
    Draft/reply output is customer-ready wording (the mock label lives
    in the step history, not in the text a customer receives), and it
    never echoes the customer's own message back at them. */
export function mockAi(task: "classify" | "draft" | "reply", input: string): string {
  const text = input.toLowerCase();
  if (task === "classify") {
    if (/refund|broken|angry|complaint|not working/.test(text)) return "complaint";
    if (/price|quote|cost|buy|order/.test(text)) return "sales";
    if (/invoice|payment|bill|overdue/.test(text)) return "billing";
    if (/urgent|down|emergency|asap/.test(text)) return "urgent";
    return "general";
  }
  if (task === "draft")
    return "Thanks for getting in touch. We have prepared everything and will confirm the next step shortly.";
  return "Sorry for the trouble. A person will follow up today with a fix or a refund option.";
}

const plainError = (raw: string): { error: string; fix: string } => {
  if (/unknown outcome|may have sent|reply was lost|timed out|timeout/.test(raw))
    return { error: "We could not confirm whether this message sent.", fix: "Check the app's sent history, then reconcile this run as sent or not sent. FlowCheck will not resend it blindly." };
  if (/temporary/.test(raw))
    return { error: "The other app refused this request before sending.", fix: "FlowCheck retried automatically. If it keeps failing, check that app is up, then run the same event again; work already sent will not send again." };
  if (/refused|permanent/.test(raw))
    return { error: "The other app refused this request.", fix: "Check the connection and the message details, fix them, then run the same event again. Nothing was sent for the failed step." };
  if (/spend cap/.test(raw))
    return { error: "This workflow hit its spend limit and stopped before spending more.", fix: "Raise the per-workflow spend cap only if the extra sends/AI are worth it, then run the same event again." };
  return { error: "A step failed.", fix: "Open the run history, fix the highlighted step, then run the same event again. Steps already sent will not send again." };
};

/** Run ids are random UUIDs, never a process counter: a counter
    resets on restart and reissues ids (run-1 for Alice, then run-1
    for Bob), which can approve or act on the wrong customer's run. */
export const newRunId = (): string => `run-${globalThis.crypto.randomUUID()}`;

/** Optional AI provider for ai steps (classify/draft/reply). The
    SaaS layer injects Gemini when the workspace opted in; without a
    provider the deterministic rules stand-in (mockAi) is used. The
    provider must never bypass approval: sensitive output still waits
    for a person, and the spend cap is checked before it is called. */
export type AiStepProvider = (
  task: "classify" | "draft" | "reply", input: string, step: RunnerStep,
) => Promise<{ text: string; source: string }>;

export type RunnerOptions = {
  connectors?: Record<ConnectorKind, Connector>;
  aiProvider?: AiStepProvider;
  maxAttempts?: number;
  /** Injectable so tests record backoff without waiting. The default
      really waits (retry backoff only; delay steps are scheduled). */
  sleep?: (ms: number) => Promise<void>;
  /** Injectable clock so tests can advance time past a due delay. */
  now?: () => number;
  /** Persistent store. Defaults to in-memory (browser/sample use);
      the engine server passes the file store so runs, outbox intents
      and due delays survive a restart. */
  store?: EngineStore;
  /** In-memory history kept for the UI/API. Older completed runs are
      dropped from memory (the store keeps its own retention); active
      and waiting runs are never dropped. Default 1000. */
  maxHistoryRuns?: number;
};

/* The persisted key format is part of the on-disk compatibility
   contract. Keep the historical separator, but reject it in either
   component so two pairs can never alias. */
export const runKeyOf = (workflowId: string, idempotencyKey: string) => {
  if (workflowId.includes(":") || idempotencyKey.includes(":"))
    throw new Error("Workflow IDs and idempotency keys must not contain ':' because it is the persistent run-key separator.");
  return `${workflowId}:${idempotencyKey}`;
};

/* Recipient + subject identity for loop sends.
   A send is to a recipient ABOUT something: an invoice, order, job,
   booking or event number. The subject is part of every identity,
   including a strong customer id, so the same customer's second
   invoice is a different send from the first, while a retry of the
   same invoice keeps the same identity and is skipped. The full
   outbox key adds workflow + event + step around this, so the same
   invoice in a different workflow/step is also a different send.
   A name alone is NOT a unique identity (see assignRecipientKeys:
   same-name rows are distinct people); name+subject is. */
export type RecipientFacets = {
  id: string; email: string; phone: string; name: string; subject: string;
};
const SUBJECT_FIELDS = [
  "invoice", "invoiceId", "invoice_id", "invoiceNumber", "invoice_number", "invoiceNo",
  "order", "orderId", "order_id", "orderNumber", "order_number", "orderNo",
  "job", "jobId", "job_id", "jobNumber", "job_number", "jobNo",
  "booking", "bookingId", "booking_id", "bookingNumber", "booking_number",
  "eventId", "event_id", "eventNumber", "event_number",
  "ticket", "ticketId", "ticket_id", "ticketNumber", "ticket_number",
  "reference", "referenceId", "reference_id", "ref",
];
export function recipientFacets(target: unknown): RecipientFacets {
  const empty: RecipientFacets = { id: "", email: "", phone: "", name: "", subject: "" };
  if (!target || typeof target !== "object") return empty;
  const item = target as Record<string, unknown>;
  const pick = (...fields: string[]): string => {
    for (const field of fields) {
      const value = item[field];
      if (typeof value === "string" && value.trim()) return value.trim().toLowerCase();
      if (typeof value === "number" && Number.isFinite(value)) return String(value);
    }
    return "";
  };
  return {
    id: pick("recipientId", "recipient_id", "customerId", "customer_id", "contactId", "contact_id", "id"),
    /* customer_phone / customer_email are what the default templates
       use, so they are first-class recipient aliases (v0.6.0 QA:
       a live run with only customer_phone failed "no recipient"). */
    email: pick("email", "customer_email", "customerEmail", "contact_email",
      "recipient_email", "recipientEmail", "toEmail", "emailAddress", "email_address"),
    phone: pick("phone", "customer_phone", "customerPhone", "contact_phone",
      "recipient_phone", "recipientPhone", "recipientPhoneNumber", "phoneNumber",
      "phone_number", "whatsapp_number", "mobile_number", "whatsapp", "mobile", "telegram"),
    name: pick("name", "customer", "customerName", "customer_name", "recipientName", "recipient_name"),
    subject: pick(...SUBJECT_FIELDS),
  };
}
const withSubject = (base: string, subject: string): string =>
  subject ? `${base}|subject:${subject}` : base;

export function recipientKeyOf(target: unknown): string {
  if (target === null || target === undefined) return "single";
  if (typeof target !== "object") return `value:${messageHash(String(target))}`;
  const f = recipientFacets(target);
  if (f.id) return `id:${messageHash(withSubject(f.id, f.subject))}`;
  if (f.email) return `email:${messageHash(withSubject(f.email, f.subject))}`;
  if (f.phone) return `phone:${messageHash(withSubject(f.phone, f.subject))}`;
  if (f.name) return `name:${messageHash(withSubject(f.name, f.subject))}`;
  if (f.subject) return `subject:${messageHash(f.subject)}`;
  const item = target as Record<string, unknown>;
  const stable = Object.keys(item).sort()
    .map((k) => `${k}=${JSON.stringify(item[k])}`).join("|");
  return `item:${messageHash(stable)}`;
}

/** Pre-fix identity (id/name/contact without the subject, name alone
    treated as unique), only so outbox entries written by older
    versions are adopted once instead of resent after an upgrade. */
function legacyRecipientKeyOf(target: unknown): string {
  if (!target || typeof target !== "object") return recipientKeyOf(target);
  const f = recipientFacets(target);
  if (f.id) return `id:${messageHash(f.id)}`;
  if (f.email) return `email:${messageHash(f.subject ? `${f.email}|${f.subject}` : f.email)}`;
  if (f.phone) return `phone:${messageHash(f.subject ? `${f.phone}|${f.subject}` : f.phone)}`;
  if (f.name) return `name:${messageHash(f.subject ? `${f.name}|${f.subject}` : f.name)}`;
  return recipientKeyOf(target);
}

/** Weak identities do not prove two rows are the same person: a name
    with no subject/contact/id, a bare value, or a whole-item hash.
    Duplicate weak rows in one list are distinct people (two
    customers both called Ali) and each gets a row identity.
    Duplicate strong identities (same id/email/phone/name for the
    same invoice/order) are the same send listed twice and keep one
    identity, so they send once. */
function isWeakRecipientKey(target: unknown, key: string): boolean {
  if (key.startsWith("value:") || key.startsWith("item:")) return true;
  if (!key.startsWith("name:")) return false;
  return !recipientFacets(target).subject;
}
export function assignRecipientKeys(items: unknown[]): string[] {
  const base = items.map((item) => recipientKeyOf(item));
  const totals = new Map<string, number>();
  for (const key of base) totals.set(key, (totals.get(key) ?? 0) + 1);
  const seen = new Map<string, number>();
  return items.map((item, index) => {
    const key = base[index]!;
    if ((totals.get(key) ?? 0) < 2 || !isWeakRecipientKey(item, key)) return key;
    const occurrence = (seen.get(key) ?? 0) + 1;
    seen.set(key, occurrence);
    return `${key}#row${occurrence}`;
  });
}

export type CorrectedMatch = {
  /** Send identity per corrected row: matched rows keep their
      original identity, added rows get a fresh one. */
  keys: string[];
  kept: number;
  changed: number;
  added: unknown[];
  removed: unknown[];
  /** Labels whose match was ambiguous where a repeat send was
      possible. Non-empty means a person must confirm the proposed
      matching before anything new sends. */
  ambiguous: string[];
};

/* Match a corrected recipient list to the original list.
   Rules, in plain terms:
   - A different invoice/order/job number is a different send and
     never matches, even for the same customer.
   - A unique match on id, email, phone, name+subject, subject, or
     (weakly) a unique name preserves the original send identity, so
     adding an email address to someone already sent by name skips
     them instead of sending again to the new address.
   - Same-name rows with no distinguishing detail are distinct
     people; if a correction makes it unclear which of them already
     sent, the match is reported ambiguous for human confirmation
     rather than guessed. Ambiguity with nobody sent yet is safe:
     each corrected row is simply a distinct recipient. */
export function matchCorrectedRecipients(
  oldItems: unknown[], oldKeys: string[], newItems: unknown[],
  alreadySentOld: ReadonlySet<number>,
): CorrectedMatch {
  const score = (oldItem: unknown, newItem: unknown): number => {
    if (JSON.stringify(oldItem) === JSON.stringify(newItem)) return 100;
    const a = recipientFacets(oldItem);
    const b = recipientFacets(newItem);
    if (a.subject && b.subject && a.subject !== b.subject) return 0;
    if (a.id && b.id && a.id !== b.id) return 0;
    if (a.id && a.id === b.id) return 90;
    if (a.email && a.email === b.email) return 85;
    if (a.phone && a.phone === b.phone) return 85;
    if (a.name && a.name === b.name && a.subject && a.subject === b.subject) return 75;
    if (a.subject && a.subject === b.subject) return 65;
    if (a.name && a.name === b.name) return 40;
    if (typeof oldItem !== "object" && String(oldItem) === String(newItem)) return 40;
    return 0;
  };
  const edges: { oldIndex: number; newIndex: number; score: number }[] = [];
  oldItems.forEach((oldItem, oldIndex) =>
    newItems.forEach((newItem, newIndex) => {
      const s = score(oldItem, newItem);
      if (s > 0) edges.push({ oldIndex, newIndex, score: s });
    }));
  const matchedOld = new Map<number, number>(); // old -> new
  const matchedNew = new Map<number, number>(); // new -> old
  const match = (oldIndex: number, newIndex: number) => {
    matchedOld.set(oldIndex, newIndex);
    matchedNew.set(newIndex, oldIndex);
  };
  /* Exact strong identity first: the same id/email/phone/name for
     the same subject listed again is the same send, however many
     times it is listed, and is never ambiguous. */
  const oldByBase = new Map<string, number[]>();
  oldItems.forEach((item, index) => {
    const base = recipientKeyOf(item);
    if (isWeakRecipientKey(item, base)) return;
    oldByBase.set(base, [...(oldByBase.get(base) ?? []), index]);
  });
  newItems.forEach((item, newIndex) => {
    const base = recipientKeyOf(item);
    if (isWeakRecipientKey(item, base)) return;
    const candidates = (oldByBase.get(base) ?? []).filter((i) => !matchedOld.has(i));
    if (candidates.length) match(candidates[0]!, newIndex);
  });
  /* Then unambiguous matches only: an edge that is the sole
     candidate for both rows, or the strictly strongest candidate
     for both (an email match beats a same-name cross-match, so a
     clearer list with stable contact details resolves itself).
     Equal-strength alternatives stay ambiguous. Repeat, because
     each match can make another edge unambiguous. */
  for (let progress = true; progress;) {
    progress = false;
    for (const edge of edges) {
      if (matchedOld.has(edge.oldIndex) || matchedNew.has(edge.newIndex)) continue;
      const oldCandidates = edges.filter((e) =>
        e.newIndex === edge.newIndex && !matchedOld.has(e.oldIndex));
      const newCandidates = edges.filter((e) =>
        e.oldIndex === edge.oldIndex && !matchedNew.has(e.newIndex));
      const soleForBoth = oldCandidates.length === 1 && newCandidates.length === 1;
      const strongestForBoth =
        oldCandidates.every((e) => e === edge || e.score < edge.score) &&
        newCandidates.every((e) => e === edge || e.score < edge.score);
      if (soleForBoth || strongestForBoth) {
        match(edge.oldIndex, edge.newIndex);
        progress = true;
      }
    }
  }
  /* Whatever is left connected by possible matches is ambiguous.
     Pair it in list order as the proposal a person can confirm;
     it only needs confirmation when someone in the group may
     already have been sent to. */
  const ambiguous: string[] = [];
  const proposedNew = new Set<number>();
  const remainingEdges = edges.filter((e) =>
    !matchedOld.has(e.oldIndex) && !matchedNew.has(e.newIndex));
  const visitedOld = new Set<number>();
  for (const edge of remainingEdges) {
    if (visitedOld.has(edge.oldIndex)) continue;
    const componentOld = new Set<number>();
    const componentNew = new Set<number>();
    const stack = [edge.oldIndex];
    while (stack.length) {
      const oldIndex = stack.pop()!;
      if (componentOld.has(oldIndex)) continue;
      componentOld.add(oldIndex);
      for (const e of remainingEdges) {
        if (e.oldIndex !== oldIndex) continue;
        componentNew.add(e.newIndex);
        for (const back of remainingEdges)
          if (back.newIndex === e.newIndex && !componentOld.has(back.oldIndex))
            stack.push(back.oldIndex);
      }
    }
    for (const oldIndex of componentOld) visitedOld.add(oldIndex);
    const sentRisk = [...componentOld].some((i) => alreadySentOld.has(i));
    if (!sentRisk) continue; // nobody sent: corrected rows are distinct
    const olds = [...componentOld].sort((a, b) => a - b);
    const news = [...componentNew].sort((a, b) => a - b);
    news.forEach((newIndex, position) => {
      const oldIndex = olds[position];
      if (oldIndex !== undefined && !matchedOld.has(oldIndex)) {
        match(oldIndex, newIndex);
        proposedNew.add(newIndex);
      }
      const label = recipientLabel(newItems[newIndex]);
      if (!ambiguous.includes(label)) ambiguous.push(label);
    });
  }
  const freshBase = assignRecipientKeys(newItems);
  const usedKeys = new Set<string>([
    ...[...matchedNew.values()].map((oldIndex) => oldKeys[oldIndex]!),
    ...oldKeys.filter((_, index) => alreadySentOld.has(index)),
  ]);
  const keys = newItems.map((item, newIndex) => {
    const oldIndex = matchedNew.get(newIndex);
    if (oldIndex !== undefined) return oldKeys[oldIndex]!;
    let key = freshBase[newIndex]!;
    /* A fresh row must never inherit a sent row's identity by
       coincidence; strong duplicates of a matched row share its key
       on purpose (same send listed twice, sends once). */
    const strongDuplicate = !isWeakRecipientKey(item, key) &&
      newItems.some((other, otherIndex) =>
        otherIndex !== newIndex && matchedNew.has(otherIndex) &&
        recipientKeyOf(other) === key);
    if (usedKeys.has(key) && !strongDuplicate) key = `${key}#added${newIndex + 1}`;
    usedKeys.add(key);
    return key;
  });
  const keptPairs = [...matchedNew.entries()];
  return {
    keys,
    kept: keptPairs.length,
    changed: keptPairs.filter(([newIndex, oldIndex]) =>
      JSON.stringify(oldItems[oldIndex]) !== JSON.stringify(newItems[newIndex])).length,
    added: newItems.filter((_, index) => !matchedNew.has(index)),
    removed: oldItems.filter((_, index) => !matchedOld.has(index)),
    ambiguous,
  };
}

const recipientLabel = (target: unknown): string => {
  if (target && typeof target === "object") {
    const item = target as Record<string, unknown>;
    const label = item.name ?? item.email ?? item.phone ?? item.invoice ?? item.id;
    if (typeof label === "string" && label.trim()) return redactSecrets(label.trim());
  }
  return "recipient";
};

export class Runner {
  readonly runs: RunRecord[] = [];
  readonly alerts: { runId: string; workflowName: string; message: string; at: number }[] = [];
  readonly activity: string[] = [];
  private queue: { workflow: RunnerWorkflow; run: RunRecord }[] = [];
  private connectors: Record<ConnectorKind, Connector>;
  private maxAttempts: number;
  private sleep: (ms: number) => Promise<void>;
  private now: () => number;
  private maxHistoryRuns: number;
  private aiProvider?: AiStepProvider;
  /** Workflow snapshot per live run, so pause/resume/due-job ticks
      work from memory instead of scanning and cloning all history. */
  private workflowByRun = new Map<string, RunnerWorkflow>();
  readonly store: EngineStore;

  constructor(opts: RunnerOptions = {}) {
    this.connectors = opts.connectors ?? mockConnectors();
    this.maxAttempts = opts.maxAttempts ?? 3;
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = opts.now ?? (() => Date.now());
    this.maxHistoryRuns = opts.maxHistoryRuns ?? 1000;
    this.aiProvider = opts.aiProvider;
    this.store = opts.store ?? new MemoryEngineStore();
    this.recover();
  }

  /** Restart recovery: reload persisted runs. Queued work is re-queued,
      a run that was mid-flight with a send intent becomes "unknown"
      (reconcile, never blind resend), a mid-flight run with no intent
      becomes retryable "unsent", and due delays wait for the worker's
      processDueJobs. Nothing is silently dropped or resent. */
  private recover(): void {
    const stored = this.store.listRuns().sort((a, b) => a.run.createdAt - b.run.createdAt);
    /* Group unconfirmed outbox intents once, not once per run. */
    const intentsByRun = new Map<string, OutboxEntry[]>();
    for (const entry of this.store.listOutbox()) {
      if (entry.status !== "intent" && entry.status !== "unknown") continue;
      const list = intentsByRun.get(entry.runKey) ?? [];
      list.push(entry);
      intentsByRun.set(entry.runKey, list);
    }
    for (const item of stored) {
      const run = item.run;
      this.runs.push(run);
      this.workflowByRun.set(run.id, item.workflow);
      if (run.state === "pending") {
        this.queue.push({ workflow: item.workflow, run });
      } else if (run.state === "running") {
        const intents = intentsByRun.get(item.key) ?? [];
        if (intents.length) {
          for (const entry of intents) {
            entry.status = "unknown";
            entry.updatedAt = this.now();
            entry.error = "Engine restarted after the send intent was recorded; outcome unconfirmed.";
            this.store.putOutbox(entry);
          }
          run.state = "unknown";
          run.status = "unknown";
          run.alert = `“${run.workflowName}” was interrupted while sending. Check whether the message sent, then reconcile; it will not be resent blindly.`;
          this.alerts.push({ runId: run.id, workflowName: run.workflowName, message: run.alert, at: this.now() });
          this.activity.push(`${run.workflowName}: recovered as unknown after restart, reconcile needed (${run.id})`);
        } else {
          run.state = "unsent";
          run.status = "unsent";
          this.activity.push(`${run.workflowName}: recovered unsent after restart, safe to retry (${run.id})`);
        }
        this.persist(item.workflow, run);
      }
    }
    this.trimHistory();
  }

  /** Keep in-memory history bounded as runs accumulate: drop the
      oldest completed runs beyond the cap. Active, waiting and
      unknown runs are never dropped from memory. */
  private trimHistory(): void {
    if (this.runs.length <= this.maxHistoryRuns) return;
    const completed = new Set(["done", "duplicate", "rejected"]);
    let excess = this.runs.length - this.maxHistoryRuns;
    for (let i = 0; i < this.runs.length && excess > 0;) {
      const run = this.runs[i]!;
      if (completed.has(run.status)) {
        this.runs.splice(i, 1);
        this.workflowByRun.delete(run.id);
        excess -= 1;
      } else i += 1;
    }
    if (this.activity.length > 1000) this.activity.splice(0, this.activity.length - 1000);
    if (this.alerts.length > 1000) this.alerts.splice(0, this.alerts.length - 1000);
  }

  private persist(workflow: RunnerWorkflow, run: RunRecord): void {
    run.updatedAt = this.now();
    this.workflowByRun.set(run.id, workflow);
    this.store.putRun({ key: runKeyOf(run.workflowId, run.idempotencyKey), workflow, run, updatedAt: run.updatedAt });
  }

  private liveRun(stored: StoredRun): { workflow: RunnerWorkflow; run: RunRecord } {
    /* Match on workflow + event key, not id alone: legacy ids could
       collide across restarts, and acting on the wrong customer's
       run must be impossible. */
    const existing = this.runs.find((r) =>
      r.workflowId === stored.run.workflowId &&
      r.idempotencyKey === stored.run.idempotencyKey &&
      r.status !== "duplicate");
    if (existing) {
      this.workflowByRun.set(existing.id, stored.workflow);
      return { workflow: stored.workflow, run: existing };
    }
    this.runs.push(stored.run);
    this.workflowByRun.set(stored.run.id, stored.workflow);
    return { workflow: stored.workflow, run: stored.run };
  }

  /** Resolve the run an action applies to from the store, so a stale
      or mismatched run object can never approve/reject/reconcile a
      different customer's run. */
  private resolveRun(workflow: RunnerWorkflow, run: RunRecord): RunRecord {
    if (workflow.id !== run.workflowId)
      throw new Error("This run belongs to a different workflow, so nothing was changed.");
    const stored = this.store.getRun(runKeyOf(run.workflowId, run.idempotencyKey));
    if (!stored) return run;
    return this.liveRun(stored).run;
  }

  registerWorkflow(workflow: RunnerWorkflow): RunnerWorkflow {
    const valid = assertValidWorkflow(workflow);
    this.store.putWorkflow(valid);
    return valid;
  }
  getWorkflow(id: string): RunnerWorkflow | null {
    return this.store.getWorkflow(id);
  }
  listWorkflows(): RunnerWorkflow[] {
    return this.store.listWorkflows();
  }
  outbox(): OutboxEntry[] {
    return this.store.listOutbox();
  }
  getRun(workflowId: string, idempotencyKey: string): RunRecord | null {
    const stored = this.store.getRun(runKeyOf(workflowId, idempotencyKey));
    return stored ? this.liveRun(stored).run : null;
  }

  /** Merge corrected event data into an existing run. If the run is
      carrying a loop list and the correction supplies a new list for
      the same field, each corrected row is matched to the original
      row it belongs to (see matchCorrectedRecipients): matched rows
      keep their original send identity even when an email/phone/id
      was added, so someone already sent is skipped, not resent to
      the new detail. The diff is audited in history. When matching
      is ambiguous and a repeat send is possible, the run is flagged
      needsConfirmation and nothing new sends until a person confirms
      the proposed matching or supplies a clearer list. */
  private applyCorrectedEvent(
    workflow: RunnerWorkflow, run: RunRecord, event: Record<string, unknown>,
  ): void {
    const field = run.loopItemsField ??
      workflow.steps.slice(0, run.nextStepIndex + 1)
        .filter((s) => s.kind === "loop").at(-1)?.itemsField ?? null;
    const corrected = field ? event[field] : undefined;
    run.event = { ...run.event, ...event };
    if (!field || !Array.isArray(corrected) || run.loopItems === null) return;
    if (!run.loopRecipientKeys || run.loopRecipientKeys.length !== run.loopItems.length)
      run.loopRecipientKeys = assignRecipientKeys(run.loopItems);
    if (JSON.stringify(corrected) === JSON.stringify(run.loopItems)) return;
    const oldItems = run.loopItems;
    const oldKeys = run.loopRecipientKeys;
    /* Which original rows may already have been sent to, under any
       identity spelling (current, base, or pre-fix legacy). */
    const runKey = runKeyOf(run.workflowId, run.idempotencyKey);
    const sentRecipientKeys = new Set(this.store.listOutbox()
      .filter((e) => e.runKey === runKey &&
        (e.status === "sent" || e.status === "intent" || e.status === "unknown"))
      .map((e) => e.recipientKey ?? ""));
    const alreadySentOld = new Set<number>();
    oldItems.forEach((item, index) => {
      if (sentRecipientKeys.has(oldKeys[index]!) ||
          sentRecipientKeys.has(recipientKeyOf(item)) ||
          sentRecipientKeys.has(legacyRecipientKeyOf(item)))
        alreadySentOld.add(index);
    });
    const match = matchCorrectedRecipients(oldItems, oldKeys, corrected, alreadySentOld);
    run.loopItems = [...corrected];
    run.loopRecipientKeys = match.keys;
    run.loopItemsField = field;
    const names = (items: unknown[]) =>
      items.slice(0, 5).map(recipientLabel).join(", ") + (items.length > 5 ? ` and ${items.length - 5} more` : "");
    run.steps.push({ stepId: "-", name: "Corrected list", status: "done", attempts: 0,
      detail: `Corrected ${field} list applied on retry: ${corrected.length} recipient(s) now ` +
        `(${match.kept} kept, ${match.changed} with corrected details, ${match.added.length} added` +
        `${match.added.length ? `: ${names(match.added)}` : ""}, ${match.removed.length} removed` +
        `${match.removed.length ? `: ${names(match.removed)}` : ""}). ` +
        "Kept recipients keep their original send identity, so anyone already sent is skipped " +
        "even if their email or phone was just added; new recipients are sent; " +
        "anyone removed who already received a message cannot be unsent." });
    if (match.ambiguous.length) {
      const reason =
        `The corrected list cannot be matched safely for ${match.ambiguous.join(", ")}: ` +
        "the same name appears more than once and one of them may already have been sent to, " +
        "so guessing could send the same person twice or skip the other. " +
        "Check the proposed matching in list order and approve to confirm it, " +
        "or retry with a clearer list that gives each person a stable id, email or invoice number.";
      run.needsConfirmation = {
        reason, ambiguous: match.ambiguous,
        returnTo: run.needsConfirmation?.returnTo ?? run.status,
      };
      run.steps.push({ stepId: "-", name: "Recipient match confirmation",
        status: "blocked", attempts: 0, detail: reason,
        error: "Recipient matching needs a person's confirmation before anything new sends.",
        fix: "Approve to confirm the proposed matching, or retry with stable ids for each person." });
      run.alert = `“${workflow.name}” needs confirmation: ${reason}`;
      this.alerts.push({ runId: run.id, workflowName: workflow.name, message: run.alert, at: this.now() });
      this.activity.push(`${workflow.name}: corrected list needs recipient confirmation (${run.id})`);
    } else {
      run.needsConfirmation = null;
      this.activity.push(`${workflow.name}: corrected list applied (${run.id})`);
    }
  }

  /** Queue a run for one event.
      - Completed ("sent") event: recorded as a duplicate, skipped.
      - Pending/waiting event: the existing run is returned, never
        queued twice; corrected data/list is merged in for when it runs.
      - Running event: returned unchanged (never mutated mid-flight).
      - Unknown outcome: the existing run is returned for reconcile;
        nothing resends.
      - Failed/paused/unsent/rejected event: retry is allowed with the same key
        (corrected event fields and corrected recipient lists are
        applied) and resumes at the step that stopped; recipients
        already confirmed sent in the outbox are skipped by identity. */
  enqueue(rawWorkflow: RunnerWorkflow, event: Record<string, unknown>, idempotencyKey: string): RunRecord {
    const workflow = assertValidWorkflow(rawWorkflow);
    const key = runKeyOf(workflow.id, idempotencyKey);
    const stored = this.store.getRun(key);
    if (stored) {
      const live = this.liveRun(stored);
      const run = live.run;
      if (run.state === "sent") {
        const duplicate: RunRecord = {
          id: newRunId(), workflowId: workflow.id, workflowName: workflow.name,
          trigger: workflow.trigger, idempotencyKey, status: "duplicate", state: run.state,
          steps: [{ stepId: "-", name: "Duplicate check", status: "skipped", attempts: 0,
            detail: "This event already completed. Skipped so nobody is messaged twice for one event." }],
          spentCents: 0, createdAt: this.now(), updatedAt: this.now(),
          nextStepIndex: workflow.steps.length, dueAt: null, loopItems: null, loopStepId: null, event,
        };
        this.runs.push(duplicate);
        this.trimHistory();
        this.activity.push(`${workflow.name}: duplicate event skipped (${idempotencyKey})`);
        return duplicate;
      }
      if (run.state === "unknown") {
        this.activity.push(`${workflow.name}: unknown outcome, reconcile before any resend (${idempotencyKey})`);
        return run;
      }
      if (run.state === "running") return run;
      if (run.status === "needs_confirmation") {
        /* A clearer corrected list can resolve the ambiguity; the
           same list again cannot. Either way nothing sends until
           the matching is confirmed or resolved. */
        const returnTo = run.needsConfirmation?.returnTo;
        this.applyCorrectedEvent(workflow, run, event);
        if (run.needsConfirmation) {
          run.status = "needs_confirmation";
          run.state = "unsent";
          this.persist(workflow, run);
          return run;
        }
        run.alert = undefined;
        run.steps.push({ stepId: "-", name: "Recipient match confirmation", status: "done",
          attempts: 0,
          detail: "The clearer corrected list matched every recipient safely, so no confirmation is needed." });
        if (returnTo === "waiting_approval") {
          run.status = "waiting_approval";
          run.state = "unsent";
          this.persist(workflow, run);
          return run;
        }
        if (returnTo === "waiting_delay" && run.dueAt !== null && run.dueAt > this.now()) {
          run.status = "waiting_delay";
          run.state = "unsent";
          this.persist(workflow, run);
          return run;
        }
        run.state = "pending";
        run.status = "queued";
        run.dueAt = null;
        this.persist(workflow, run);
        if (!this.queue.some((item) => item.run.id === run.id))
          this.queue.push({ workflow, run });
        return run;
      }
      if (run.state === "pending" ||
          run.status === "waiting_approval" || run.status === "waiting_delay") {
        /* Not queued twice, but corrected data/list still applies
           before it runs or is approved. */
        const beforeStatus = run.status;
        this.applyCorrectedEvent(workflow, run, event);
        if (run.needsConfirmation) {
          run.needsConfirmation.returnTo = beforeStatus;
          run.status = "needs_confirmation";
          run.state = "unsent";
          /* It must not run from the queue while unconfirmed. */
          this.queue = this.queue.filter((item) => item.run.id !== run.id);
        }
        this.persist(workflow, run);
        return run;
      }
      /* failed / paused / unsent / rejected: retry resumes, never
         lost. A rejected run waits for approval again; only a
         completed sent event is blocked as a duplicate. */
      this.applyCorrectedEvent(workflow, run, event);
      if (run.needsConfirmation) {
        run.needsConfirmation.returnTo = "queued";
        run.status = "needs_confirmation";
        run.state = "unsent";
        this.persist(workflow, run);
        this.activity.push(`${workflow.name}: retry needs recipient confirmation, nothing sent (${idempotencyKey})`);
        return run;
      }
      run.state = "pending";
      run.status = "queued";
      run.dueAt = null;
      run.alert = undefined;
      run.steps.push({ stepId: "-", name: "Retry", status: "done", attempts: 0,
        detail: `Retrying from step ${run.nextStepIndex + 1}. Steps already sent will not send again.` });
      this.persist(workflow, run);
      if (!this.queue.some((item) => item.run.id === run.id))
        this.queue.push({ workflow, run });
      this.activity.push(`${workflow.name}: retry queued (${idempotencyKey})`);
      return run;
    }
    const run: RunRecord = {
      id: newRunId(),
      workflowId: workflow.id,
      workflowName: workflow.name,
      trigger: workflow.trigger,
      idempotencyKey,
      status: "queued",
      state: "pending",
      steps: [],
      spentCents: 0,
      createdAt: this.now(),
      updatedAt: this.now(),
      nextStepIndex: 0,
      dueAt: null,
      loopItems: null,
      loopStepId: null,
      loopItemsField: null,
      event,
    };
    this.runs.push(run);
    this.trimHistory();
    this.persist(workflow, run);
    this.queue.push({ workflow, run });
    return run;
  }

  pause(workflow: RunnerWorkflow): void {
    workflow.paused = true;
    const registered = this.store.getWorkflow(workflow.id);
    if (registered) this.store.putWorkflow({ ...registered, paused: true });
    /* Only live runs are touched and persisted; completed history is
       not scanned, cloned or rewritten. */
    for (const item of this.queue)
      if (item.workflow.id === workflow.id) item.workflow.paused = true;
    for (const run of this.runs) {
      if (run.workflowId !== workflow.id || run.state === "sent") continue;
      const snapshot = this.workflowByRun.get(run.id);
      if (snapshot) snapshot.paused = true;
      if (run.status === "waiting_delay" || run.status === "waiting_approval" ||
          run.status === "needs_confirmation" ||
          run.state === "paused" || run.state === "pending")
        this.persist(snapshot ?? workflow, run);
    }
    this.activity.push(`${workflow.name}: paused by owner`);
  }

  /** Resume a paused workflow: paused runs and delays that came due
      while paused are queued again. Returns how many runs re-queued. */
  resume(workflow: RunnerWorkflow): number {
    workflow.paused = false;
    const registered = this.store.getWorkflow(workflow.id);
    if (registered) this.store.putWorkflow({ ...registered, paused: false });
    let requeued = 0;
    for (const item of this.queue)
      if (item.workflow.id === workflow.id) item.workflow.paused = false;
    for (const run of this.runs) {
      if (run.workflowId !== workflow.id || run.state === "sent") continue;
      const snapshot = this.workflowByRun.get(run.id);
      if (snapshot) snapshot.paused = false;
      const dueDelay = run.status === "waiting_delay" && run.dueAt !== null && run.dueAt <= this.now();
      if (run.state === "paused" || dueDelay) {
        run.state = "pending";
        run.status = "queued";
        run.dueAt = null;
        if (!this.queue.some((item) => item.run.id === run.id)) {
          this.queue.push({ workflow: snapshot ?? workflow, run });
          requeued += 1;
        }
        this.persist(snapshot ?? workflow, run);
      } else if (run.status === "waiting_delay" || run.status === "waiting_approval" ||
                 run.status === "needs_confirmation") {
        this.persist(snapshot ?? workflow, run);
      }
    }
    this.activity.push(`${workflow.name}: resumed by owner`);
    return requeued;
  }

  async processQueue(): Promise<RunRecord[]> {
    const done: RunRecord[] = [];
    while (this.queue.length) {
      const item = this.queue.shift()!;
      done.push(await this.execute(item.workflow, item.run, item.run.nextStepIndex));
    }
    return done;
  }

  /** Worker tick: queue every delay whose due time has arrived (and
      whose workflow is not paused), then process the queue. Delays are
      persisted due times, so this also recovers them after a restart. */
  private dueJobsInFlight: Promise<RunRecord[]> | null = null;

  async processDueJobs(): Promise<RunRecord[]> {
    /* Coalesce overlapping ticks so queue execution never overlaps,
       but a caller that arrives mid-tick (a webhook or runNow that
       just enqueued work the running tick cannot see) waits for that
       tick and then ticks again, so its work is not left queued
       until the next worker interval. */
    if (this.dueJobsInFlight) {
      await this.dueJobsInFlight.catch(() => undefined);
      return this.processDueJobs();
    }
    const work = this.processDueJobsOnce();
    this.dueJobsInFlight = work;
    try { return await work; }
    finally { if (this.dueJobsInFlight === work) this.dueJobsInFlight = null; }
  }

  private async processDueJobsOnce(): Promise<RunRecord[]> {
    /* Tick from memory: history size does not slow the worker. */
    for (const run of this.runs) {
      if (run.status !== "waiting_delay" || run.dueAt === null || run.dueAt > this.now()) continue;
      const workflow = this.workflowByRun.get(run.id) ??
        this.store.getRun(runKeyOf(run.workflowId, run.idempotencyKey))?.workflow;
      if (!workflow || workflow.paused) continue; // stays waiting until resume
      run.state = "pending";
      run.status = "queued";
      run.dueAt = null;
      this.persist(workflow, run);
      if (!this.queue.some((item) => item.run.id === run.id))
        this.queue.push({ workflow, run });
    }
    return this.processQueue();
  }

  async runNow(workflow: RunnerWorkflow, event: Record<string, unknown>, idempotencyKey: string): Promise<RunRecord> {
    const run = this.enqueue(workflow, event, idempotencyKey);
    if (run.status === "duplicate" || run.state === "unknown" ||
        run.status === "waiting_approval" || run.status === "needs_confirmation") return run;
    if (run.status === "waiting_delay" && (run.dueAt === null || run.dueAt > this.now())) return run;
    await this.processDueJobs();
    return run;
  }

  /** Approve a waiting run and continue from the approval step. Loop
      items and event context were persisted, so the send after
      approval still sends the right message to the right people.
      Approving a needs_confirmation run confirms the proposed
      recipient matching; the run then returns to where it was
      (approval wait, delay wait, or the send step). */
  async approve(rawWorkflow: RunnerWorkflow, passedRun: RunRecord): Promise<RunRecord> {
    const run = this.resolveRun(rawWorkflow, passedRun);
    if (run.status === "needs_confirmation") {
      const workflow = assertValidWorkflow(rawWorkflow);
      workflow.paused = this.workflowByRun.get(run.id)?.paused ?? workflow.paused;
      const returnTo = run.needsConfirmation?.returnTo;
      run.needsConfirmation = null;
      run.alert = undefined;
      const rec = [...run.steps].reverse()
        .find((s) => s.name === "Recipient match confirmation" && s.status === "blocked");
      if (rec) {
        rec.status = "done";
        rec.error = undefined;
        rec.fix = undefined;
        rec.detail = "Recipient matching confirmed by a person. Continuing with the proposed matching; anyone already sent is skipped.";
      }
      this.activity.push(`${workflow.name}: recipient matching confirmed by a person (${run.id})`);
      if (returnTo === "waiting_approval") {
        run.status = "waiting_approval";
        run.state = "unsent";
        this.persist(workflow, run);
        return run;
      }
      if (returnTo === "waiting_delay" && run.dueAt !== null && run.dueAt > this.now()) {
        run.status = "waiting_delay";
        run.state = "unsent";
        this.persist(workflow, run);
        return run;
      }
      run.dueAt = null;
      this.persist(workflow, run);
      return this.execute(workflow, run, run.nextStepIndex);
    }
    if (run.status !== "waiting_approval") return run;
    const workflow = assertValidWorkflow(rawWorkflow);
    workflow.paused = this.workflowByRun.get(run.id)?.paused ?? workflow.paused;
    const idx = run.steps.findIndex((s) => s.status === "waiting_approval");
    const rec = run.steps[idx];
    if (rec) { rec.status = "done"; rec.detail = "Approved by a person. Continuing."; }
    run.nextStepIndex += 1;
    this.activity.push(`${workflow.name}: approved by a person (${run.id})`);
    this.persist(workflow, run);
    return this.execute(workflow, run, run.nextStepIndex);
  }

  reject(workflow: RunnerWorkflow, passedRun: RunRecord): RunRecord {
    const run = this.resolveRun(workflow, passedRun);
    if (run.status === "needs_confirmation") {
      const rec = [...run.steps].reverse()
        .find((s) => s.name === "Recipient match confirmation" && s.status === "blocked");
      if (rec) { rec.status = "rejected"; rec.detail = "Recipient matching rejected by a person. Nothing new sent."; }
      run.needsConfirmation = null;
      run.status = "rejected";
      run.state = "rejected";
      this.persist(workflow, run);
      this.activity.push(`${workflow.name}: recipient matching rejected by a person (${run.id})`);
      return run;
    }
    if (run.status !== "waiting_approval") return run;
    const rec = run.steps.find((s) => s.status === "waiting_approval");
    if (rec) { rec.status = "rejected"; rec.detail = "Rejected by a person. Nothing after this step ran."; }
    run.status = "rejected";
    run.state = "rejected";
    this.persist(workflow, run);
    this.activity.push(`${workflow.name}: rejected by a person (${run.id})`);
    return run;
  }

  /** Reconcile an unknown outcome after checking the real app.
      "sent": mark the outbox sent and continue the run.
      "not_sent": mark it retryable and continue; the connector still
      receives the same idempotency key, so a connector that honours
      keys suppresses a duplicate if the message had in fact sent. */
  async reconcile(rawWorkflow: RunnerWorkflow, passedRun: RunRecord, decision: "sent" | "not_sent"): Promise<RunRecord> {
    const run = this.resolveRun(rawWorkflow, passedRun);
    if (run.state !== "unknown") return run;
    const workflow = assertValidWorkflow(rawWorkflow);
    workflow.paused = this.workflowByRun.get(run.id)?.paused ?? workflow.paused;
    const key = runKeyOf(run.workflowId, run.idempotencyKey);
    for (const entry of this.store.listOutbox()) {
      if (entry.runKey !== key || (entry.status !== "unknown" && entry.status !== "intent")) continue;
      entry.status = decision === "sent" ? "sent" : "failed";
      entry.updatedAt = this.now();
      entry.detail = decision === "sent"
        ? "Reconciled by a person: confirmed sent in the app."
        : "Reconciled by a person: confirmed not sent, safe to retry with the same key.";
      entry.error = undefined;
      this.store.putOutbox(entry);
    }
    const rec = run.steps.find((s) => s.status === "unknown");
    if (rec) {
      rec.status = decision === "sent" ? "done" : "failed";
      rec.detail = decision === "sent"
        ? "Reconciled: a person confirmed this sent. Continuing without resending."
        : "Reconciled: a person confirmed this did not send. Retrying with the same idempotency key.";
      rec.error = undefined;
      rec.fix = undefined;
    }
    run.state = "pending";
    run.status = "queued";
    run.alert = undefined;
    this.activity.push(`${workflow.name}: unknown outcome reconciled as ${decision} (${run.id})`);
    this.persist(workflow, run);
    return this.execute(workflow, run, run.nextStepIndex);
  }

  private context(run: RunRecord, target: unknown): Record<string, unknown> {
    const base: Record<string, unknown> = { ...run.event };
    if (target && typeof target === "object")
      Object.assign(base, target as Record<string, unknown>);
    return base;
  }

  private async execute(workflow: RunnerWorkflow, run: RunRecord, fromStep: number): Promise<RunRecord> {
    if (run.needsConfirmation) {
      /* Never run past an unconfirmed recipient matching, whatever
         path queued this run. */
      run.status = "needs_confirmation";
      run.state = "unsent";
      run.nextStepIndex = fromStep;
      this.persist(workflow, run);
      return run;
    }
    if (workflow.paused) {
      run.status = "paused";
      run.state = "paused";
      run.nextStepIndex = fromStep;
      run.steps.push({ stepId: "-", name: "Paused check", status: "skipped", attempts: 0,
        detail: "Workflow is paused. Nothing ran; resume it and retry the same event, it is not lost." });
      this.persist(workflow, run);
      return run;
    }
    run.status = "running";
    run.state = "running";
    this.persist(workflow, run);
    for (let i = fromStep; i < workflow.steps.length; i++) {
      const step = workflow.steps[i]!;
      run.nextStepIndex = i;
      const cost = step.costCents ?? (step.kind === "ai" ? 2 : step.kind === "send" ? 1 : 0);
      try {
        if (step.kind === "condition") {
          const value = String(run.event[step.field ?? ""] ?? "");
          const pass = step.equals !== undefined ? value === step.equals
            : step.contains !== undefined ? value.toLowerCase().includes(step.contains.toLowerCase())
            : value !== "";
          run.steps.push({ stepId: step.id, name: step.name, status: pass ? "done" : "skipped", attempts: 1, detail: redactSecrets(pass ? `Check passed (${step.field} = ${value}).` : `Check did not pass (${step.field} = ${value || "empty"}). Rest skipped safely.`) });
          run.nextStepIndex = i + 1;
          this.persist(workflow, run);
          if (!pass) return this.complete(workflow, run);
          continue;
        }
        if (step.kind === "delay") {
          const ms = step.delayMs ?? 0;
          if (!Number.isFinite(ms) || ms < 0)
            return this.block(workflow, run, step, i,
              "This wait step has an invalid length, so the run stopped safely.",
              "Set the wait to a real length (for example 1 day), then retry the same event.");
          if (ms === 0) {
            run.steps.push({ stepId: step.id, name: step.name, status: "done", attempts: 1, detail: "No wait needed." });
            run.nextStepIndex = i + 1;
            this.persist(workflow, run);
            continue;
          }
          /* Real delay: persist the due time and hand the run back to
             the scheduler. The worker never sleeps for a day, and a
             restart recovers the due job from the store. */
          run.dueAt = this.now() + ms;
          run.status = "waiting_delay";
          run.state = "unsent";
          run.nextStepIndex = i + 1;
          const hours = Math.round((ms / 3600_000) * 10) / 10;
          run.steps.push({ stepId: step.id, name: step.name, status: "waiting_delay", attempts: 1,
            detail: `Waiting ${hours}h. This run is saved and continues at ${new Date(run.dueAt).toISOString()}; other runs are not blocked.` });
          this.persist(workflow, run);
          this.activity.push(`${workflow.name}: waiting until ${new Date(run.dueAt).toISOString()} (${run.id})`);
          return run;
        }
        if (step.kind === "loop") {
          const field = step.itemsField ?? "items";
          const items = run.event[field];
          if (!Array.isArray(items) || items.length === 0)
            return this.block(workflow, run, step, i,
              `The list for this step (${field}) is empty, so nothing was sent.`,
              "Add the people/items to the list, then retry the same event. A blank message is never sent.");
          if (items.length > MAX_LOOP_RECIPIENTS) {
            run.recipientCounts = { total: items.length, sent: 0, skippedAlreadySent: 0, failed: 0, remaining: items.length };
            return this.block(workflow, run, step, i,
              `This list has ${items.length} recipients, over the explicit limit of ${MAX_LOOP_RECIPIENTS} for one send. Nothing was sent and nobody was silently dropped: all ${items.length} are still remaining.`,
              `Split the list into batches of ${MAX_LOOP_RECIPIENTS} or fewer, then retry with the first batch as a corrected list.`);
          }
          /* The whole list, never truncated. Every recipient is
             accounted for in the send step counts. Row identities
             are assigned now and persisted: same-name rows are
             distinct people, same recipient + same invoice/order
             listed twice is one send. */
          run.loopItems = [...items];
          run.loopRecipientKeys = assignRecipientKeys(items);
          run.loopStepId = step.id;
          run.loopItemsField = field;
          run.recipientCounts = { total: items.length, sent: 0, skippedAlreadySent: 0, failed: 0, remaining: items.length };
          run.steps.push({ stepId: step.id, name: step.name, status: "done", attempts: 1,
            detail: `Repeating the next send for all ${items.length} recipient(s) in ${field}.`,
            counts: { ...run.recipientCounts } });
          run.nextStepIndex = i + 1;
          this.persist(workflow, run);
          continue;
        }
        if (step.kind === "approval" || (step.kind === "ai" && step.sensitive)) {
          let detail = "Waiting for a person to approve. Nothing sends yet.";
          if (step.kind === "ai") {
            const blocked = await this.runAiStep(workflow, run, step, i, cost);
            if (blocked) return blocked;
            detail = redactSecrets(`Sensitive AI ${step.aiTask ?? "draft"} ready for a person to approve before anything sends: ${String(run.event[`ai_${step.id}`] ?? "")}`);
          } else {
            const draft = run.event.draft ?? run.event.reply;
            if (typeof draft === "string" && draft)
              detail = redactSecrets(`Waiting for a person to approve. Nothing sends yet. Draft to check: ${draft}`);
          }
          const warning = this.nextSendWarning(workflow, run, i);
          if (warning) detail += ` ${warning}`;
          run.steps.push({ stepId: step.id, name: step.name, status: "waiting_approval", attempts: 1, detail });
          run.status = "waiting_approval";
          run.state = "unsent";
          run.nextStepIndex = i;
          this.persist(workflow, run);
          this.activity.push(`${workflow.name}: waiting for approval (${run.id})`);
          return run;
        }
        if (step.kind === "ai") {
          const blocked = await this.runAiStep(workflow, run, step, i, cost);
          if (blocked) return blocked;
          run.steps.push({ stepId: step.id, name: step.name, status: "done", attempts: 1,
            detail: redactSecrets(`AI ${step.aiTask ?? "draft"} (${String(run.event[`ai_source_${step.id}`] ?? "rules")}): ${String(run.event[`ai_${step.id}`] ?? "")}`) });
          run.nextStepIndex = i + 1;
          this.persist(workflow, run);
          continue;
        }
        if (step.kind === "log") {
          const rendered = fillTemplate(step.message ?? "Logged.", this.context(run, null));
          run.steps.push({ stepId: step.id, name: step.name, status: "done", attempts: 1,
            detail: redactSecrets(rendered.text) + (rendered.missing.length ? ` (missing: ${rendered.missing.join(", ")})` : "") });
          run.nextStepIndex = i + 1;
          this.persist(workflow, run);
          continue;
        }
        if (step.kind === "alert") {
          const rendered = fillTemplate(step.message ?? "Workflow needs attention.", this.context(run, null));
          this.alerts.push({ runId: run.id, workflowName: workflow.name, message: redactSecrets(rendered.text), at: this.now() });
          run.steps.push({ stepId: step.id, name: step.name, status: "done", attempts: 1, detail: `Alert recorded for the owner: ${redactSecrets(rendered.text)}` });
          run.nextStepIndex = i + 1;
          this.persist(workflow, run);
          continue;
        }
        /* send / api through a connector, via the persistent outbox. */
        const outcome = await this.executeSend(workflow, run, step, i, cost);
        if (outcome) return outcome;
        run.nextStepIndex = i + 1;
        this.persist(workflow, run);
      } catch (e) {
        const raw = e instanceof Error ? e.message : String(e);
        const { error, fix } = plainError(raw);
        run.steps.push({ stepId: step.id, name: step.name, status: "failed", attempts: this.maxAttempts, detail: redactSecrets(raw), error, fix });
        return this.fail(workflow, run, error, i);
      }
    }
    return this.complete(workflow, run);
  }

  /** Run an AI step into the event context. Returns a finished run if
      blocked (missing input or spend cap), else null. Output lands in
      ai_<stepId>, aiOutput, and a task alias (category/draft/reply) so
      the following send templates the AI text, not the customer's
      original message. */
  private async runAiStep(
    workflow: RunnerWorkflow, run: RunRecord, step: RunnerStep, index: number, cost: number,
  ): Promise<RunRecord | null> {
    const input = String(run.event.message ?? run.event.text ?? run.event.subject ?? "");
    if (!input.trim())
      return this.block(workflow, run, step, index,
        "There is no customer message to work from, so nothing was drafted or sent.",
        "Retry the same event with the message text included.");
    if (cost > 0 && run.spentCents + cost > workflow.spendCapCents) {
      const { error, fix } = plainError("spend cap");
      run.steps.push({ stepId: step.id, name: step.name, status: "failed", attempts: 0,
        detail: `Spend cap ${workflow.spendCapCents}c reached at ${run.spentCents}c.`, error, fix });
      return this.fail(workflow, run, error, index);
    }
    const task = step.aiTask ?? "draft";
    const providerInput = step.message
      ? `${step.message}\nCustomer message: ${input}` : input;
    let output: string;
    let source = "rules (built-in, no live model)";
    if (this.aiProvider) {
      try {
        const provided = await this.aiProvider(task, providerInput, step);
        output = provided.text;
        source = provided.source;
      } catch {
        /* A provider failure never blocks or sends: rules fallback. */
        output = mockAi(task, input);
        source = "rules fallback (AI provider unavailable)";
      }
    } else output = mockAi(task, input);
    run.event[`ai_source_${step.id}`] = source;
    run.event[`ai_${step.id}`] = output;
    run.event.aiOutput = output;
    const ai = (run.event.ai && typeof run.event.ai === "object")
      ? run.event.ai as Record<string, unknown> : {};
    ai[task] = output;
    ai[step.id] = output;
    run.event.ai = ai;
    if (task === "classify") run.event.category = output;
    if (task === "draft") run.event.draft = output;
    if (task === "reply") run.event.reply = output;
    run.spentCents += cost;
    return null;
  }

  /** Warn at approval time if the next send would be blocked. */
  private nextSendWarning(workflow: RunnerWorkflow, run: RunRecord, fromIndex: number): string {
    for (let j = fromIndex + 1; j < workflow.steps.length; j++) {
      const next = workflow.steps[j]!;
      if (next.kind !== "send" && next.kind !== "api") continue;
      const targets = run.loopItems && run.loopItems.length ? run.loopItems : [null];
      for (const target of targets) {
        const rendered = fillTemplate(next.message ?? next.name, this.context(run, target));
        if (rendered.missing.length)
          return `Warning: ${rendered.missing.join(", ")} is missing, so sending will be blocked until it is filled in.`;
        if (isBlankMessage(rendered.text))
          return "Warning: the next message is blank, so sending will be blocked until it has real wording.";
      }
      return "";
    }
    return "";
  }

  private async executeSend(
    workflow: RunnerWorkflow, run: RunRecord, step: RunnerStep, index: number, cost: number,
  ): Promise<RunRecord | null> {
    const connector = this.connectors[step.connector ?? "api"];
    const provider = step.connector ?? "api";
    const isLoop = run.loopItems !== null;
    const targets: unknown[] = run.loopItems !== null ? run.loopItems : [null];
    const runKey = runKeyOf(run.workflowId, run.idempotencyKey);
    const counts: RecipientCounts = {
      total: targets.length, sent: 0, skippedAlreadySent: 0, failed: 0,
      remaining: targets.length,
    };
    const finishCounts = (): RecipientCounts => {
      counts.remaining = Math.max(0,
        counts.total - counts.sent - counts.skippedAlreadySent - counts.failed);
      run.recipientCounts = { ...counts };
      return { ...counts };
    };
    const countsText = () =>
      `${counts.sent} sent, ${counts.skippedAlreadySent} already sent and skipped, ` +
      `${counts.failed} failed, ${Math.max(0, counts.total - counts.sent - counts.skippedAlreadySent - counts.failed)} remaining, ` +
      `of ${counts.total} recipient(s)`;

    if (targets.length === 0) {
      /* A corrected list that removed everyone after some already
         sent completes honestly; an empty list with nothing sent
         blocks so no blank message goes out. */
      const alreadySent = this.store.listOutbox()
        .filter((e) => e.runKey === runKey && e.stepId === step.id && e.status === "sent").length;
      if (alreadySent > 0) {
        run.loopItems = null;
        run.loopRecipientKeys = null;
        run.loopStepId = null;
        run.loopItemsField = null;
        run.recipientCounts = { total: 0, sent: 0, skippedAlreadySent: alreadySent, failed: 0, remaining: 0 };
        run.steps.push({ stepId: step.id, name: step.name, status: "done", attempts: 0,
          detail: `Corrected list is now empty. ${alreadySent} recipient(s) already sent earlier and cannot be unsent; nobody else was sent to.`,
          counts: { ...run.recipientCounts } });
        return null;
      }
      return this.block(workflow, run, step, index,
        "The list for this send is empty, so nothing was sent.",
        "Add the people/items to the list, then retry the same event. A blank message is never sent.");
    }
    if (targets.length > MAX_LOOP_RECIPIENTS) {
      run.recipientCounts = { ...counts };
      return this.block(workflow, run, step, index,
        `This list has ${targets.length} recipients, over the explicit limit of ${MAX_LOOP_RECIPIENTS} for one send. Nothing was sent and nobody was silently dropped: all ${targets.length} are still remaining.`,
        `Split the list into batches of ${MAX_LOOP_RECIPIENTS} or fewer, then retry with the first batch as a corrected list.`);
    }

    /* Render and validate every message before sending any of them:
       a missing name/quote/reply blocks the whole step with a plain
       error instead of sending "Hi " to the first person. Recipients
       already sent are exempt: their corrected wording cannot unsend
       or resend what already went. */
    const rendered = targets.map((target) =>
      fillTemplate(step.message ?? step.name, this.context(run, target)));

    /* Outbox identity is workflow + event + step + recipient +
       subject (invoice/order/job number), using the row identity
       assigned at loop capture and preserved across corrected lists.
       It is never the list position and never a name alone, so a
       corrected/reordered list skips people already sent, the same
       customer's second invoice sends, and two same-name people
       each receive theirs. Outbox entries written by older versions
       (position keys, or identities without the subject) are adopted
       at most once, so upgrading cannot resend the first invoice
       or skip the second one. */
    if (isLoop && (!run.loopRecipientKeys || run.loopRecipientKeys.length !== targets.length))
      run.loopRecipientKeys = assignRecipientKeys(targets);
    const claimedLegacy = new Set<string>();
    const entries = rendered.map((item, targetIndex) => {
      const recipientKey = isLoop ? run.loopRecipientKeys![targetIndex]! : "single";
      const key = `${runKey}:${step.id}:${recipientKey}`;
      let existing = this.store.getOutbox(key);
      if (!existing && isLoop) {
        const variants = [...new Set([
          recipientKeyOf(targets[targetIndex]),
          legacyRecipientKeyOf(targets[targetIndex]),
        ])];
        for (const variant of variants) {
          if (variant === recipientKey || claimedLegacy.has(variant)) continue;
          const legacy = this.store.getOutbox(`${runKey}:${step.id}:${variant}`);
          /* Adopt only when it is plausibly this send: same rendered
             message, or a sent entry whose identity variant matches
             and no other row has claimed it. A second invoice has a
             different message and must not adopt the first one's
             sent record. */
          if (legacy && legacy.messageHash === messageHash(item.text)) {
            existing = legacy;
            claimedLegacy.add(variant);
            break;
          }
        }
      }
      if (!existing) {
        const legacy = this.store.getOutbox(`${runKey}:${step.id}:${targetIndex}`);
        if (legacy && !claimedLegacy.has(legacy.key) &&
            (legacy.recipientKey === undefined || legacy.recipientKey === recipientKey ||
             legacy.messageHash === messageHash(item.text))) {
          existing = legacy;
          claimedLegacy.add(legacy.key);
        }
      }
      return { item, targetIndex, recipientKey, key, existing };
    });
    /* Duplicate identities inside one list send once. */
    const seenRecipients = new Set<string>();
    for (const entry of entries) {
      if (seenRecipients.has(entry.recipientKey) && entry.existing?.status !== "sent")
        entry.existing = entry.existing ?? {
          key: entry.key, runKey, workflowId: run.workflowId, stepId: step.id,
          targetIndex: entry.targetIndex, recipientKey: entry.recipientKey,
          provider, action: step.action ?? "send",
          message: redactSecrets(entry.item.text), messageHash: messageHash(entry.item.text),
          status: "sent", attempts: 0, createdAt: this.now(), updatedAt: this.now(),
          detail: "Duplicate recipient in the same list; sent once.",
        };
      seenRecipients.add(entry.recipientKey);
    }

    for (const { item, existing } of entries) {
      if (existing?.status === "sent") continue;
      if (item.missing.length) {
        finishCounts();
        return this.block(workflow, run, step, index,
          `This message is missing ${item.missing.join(", ")} for ${recipientLabel(targets[entries.findIndex((e) => e.item === item)])}, so nothing new was sent. Recipients so far: ${countsText()}.`,
          `Fill in ${item.missing.join(", ")} and retry the same event with the corrected list. FlowCheck never sends a half-filled message.`);
      }
      if (isBlankMessage(item.text)) {
        finishCounts();
        return this.block(workflow, run, step, index,
          `This message is blank, so nothing new was sent. Recipients so far: ${countsText()}.`,
          "Write the real message wording, then retry the same event.");
      }
    }

    /* A leftover intent from a crash/lost reply/timeout is unknown
       outcome: stop and reconcile, never resend blindly. A corrected
       message for a recipient who definitely did not send (failed)
       is accepted and audited; a sent recipient is skipped whatever
       the correction says. */
    for (const { item, existing, targetIndex } of entries) {
      if (!existing) continue;
      if (existing.status === "intent" || existing.status === "unknown") {
        existing.status = "unknown";
        existing.updatedAt = this.now();
        this.store.putOutbox(existing);
        counts.sent = entries.filter((e) => e.existing?.status === "sent").length;
        finishCounts();
        return this.unknown(workflow, run, step, index,
          `A previous attempt to ${recipientLabel(targets[targetIndex])} may have sent and the outcome was never confirmed. Recipients so far: ${countsText()}.`);
      }
      if (existing.status === "failed" && existing.messageHash !== messageHash(item.text)) {
        run.steps.push({ stepId: step.id, name: "Corrected message", status: "done", attempts: 0,
          detail: `Corrected message accepted for ${recipientLabel(targets[targetIndex])}, who had not been sent to yet. The corrected wording is what will send.` });
        existing.message = redactSecrets(item.text);
        existing.messageHash = messageHash(item.text);
        existing.updatedAt = this.now();
        this.store.putOutbox(existing);
      }
    }
    const unsent = entries.filter(({ existing }) => existing?.status !== "sent");
    if (cost > 0 && run.spentCents + cost * unsent.length > workflow.spendCapCents) {
      const { error, fix } = plainError("spend cap");
      counts.skippedAlreadySent = entries.length - unsent.length;
      run.steps.push({ stepId: step.id, name: step.name, status: "failed", attempts: 0,
        detail: `Spend cap ${workflow.spendCapCents}c would be exceeded sending to ${unsent.length} remaining recipient(s). Recipients: ${countsText()}. Nothing new was sent.`,
        error, fix, counts: finishCounts() });
      return this.fail(workflow, run, `${error} Recipients: ${countsText()}.`, index);
    }

    let attempts = 0;
    const backoffMs: number[] = [];
    let detail = "";
    for (const { item, targetIndex, recipientKey, key, existing } of entries) {
      if (existing?.status === "sent") {
        counts.skippedAlreadySent += 1;
        detail = existing.detail ?? detail;
        continue;
      }
      const context = this.context(run, targets[targetIndex]);
      let sent = false;
      let lastError: Error | null = null;
      for (let attempt = 1; attempt <= this.maxAttempts && !sent; attempt++) {
        attempts += 1;
        /* Record the intent BEFORE the connector call, with the stable
           idempotency key the connector receives. A crash after this
           point recovers as unknown, not as a fresh send. */
        const entry: OutboxEntry = existing ?? {
          key, runKey, workflowId: run.workflowId, stepId: step.id, targetIndex,
          recipientKey, provider, action: step.action ?? "send",
          message: redactSecrets(item.text), messageHash: messageHash(item.text),
          status: "intent", attempts: 0, createdAt: this.now(), updatedAt: this.now(),
        };
        entry.key = entry.key || key;
        entry.recipientKey = recipientKey;
        entry.targetIndex = targetIndex;
        entry.message = redactSecrets(item.text);
        entry.messageHash = messageHash(item.text);
        entry.status = "intent";
        entry.attempts += 1;
        entry.updatedAt = this.now();
        this.store.putOutbox(entry);
        try {
          /* The rendered message is set last so event fields (above
             all the customer's own `message`) can never overwrite the
             quote/reply being sent. */
          const res = await connector.execute(step.action ?? "send", {
            ...context,
            message: item.text,
            idempotencyKey: entry.key,
            workflowId: run.workflowId,
            stepId: step.id,
            targetIndex,
            recipientKey,
          });
          entry.status = "sent";
          entry.detail = redactSecrets(res.detail);
          entry.error = undefined;
          entry.updatedAt = this.now();
          this.store.putOutbox(entry);
          detail = redactSecrets(res.detail);
          sent = true;
          counts.sent += 1;
          run.spentCents += cost;
          finishCounts();
          this.persist(workflow, run);
        } catch (e) {
          const error = e instanceof Error ? e : new Error(String(e));
          if (classifyConnectorError(error) === "unknown") {
            /* Timeout, lost reply or any unexpected connector error:
               the message may have sent. Stop as unknown with counts;
               never retry blindly and never mark the rest done. */
            entry.status = "unknown";
            entry.error = redactSecrets(error.message);
            entry.updatedAt = this.now();
            this.store.putOutbox(entry);
            counts.failed += 1;
            run.steps.push({ stepId: step.id, name: step.name, status: "unknown", attempts,
              detail: `${redactSecrets(error.message)} Recipients: ${countsText()}.`,
              error: "We could not confirm whether this message sent.",
              fix: "Check the app's sent history, then reconcile this run as sent or not sent. FlowCheck will not resend it blindly. Remaining recipients send after reconcile.",
              counts: finishCounts(),
              ...(backoffMs.length ? { backoffMs } : {}) });
            return this.unknown(workflow, run, step, index,
              `The connector outcome for ${recipientLabel(targets[targetIndex])} is unconfirmed (timeout or lost reply). Recipients: ${countsText()}.`, true);
          }
          lastError = error;
          entry.status = "failed";
          entry.error = redactSecrets(error.message);
          entry.updatedAt = this.now();
          this.store.putOutbox(entry);
          if (attempt < this.maxAttempts) {
            const wait = 1000 * 2 ** (attempt - 1); // 1s, 2s, 4s backoff
            backoffMs.push(wait);
            await this.sleep(wait);
          }
        }
      }
      if (!sent && lastError) {
        counts.failed += 1;
        const { error, fix } = plainError(lastError.message);
        run.steps.push({ stepId: step.id, name: step.name, status: "failed", attempts,
          detail: `${redactSecrets(lastError.message)} Recipients: ${countsText()}. ` +
            "Retry the same event, with a corrected list if needed: recipients already sent are skipped and the remaining recipients are sent.",
          error, fix, counts: finishCounts(),
          ...(backoffMs.length ? { backoffMs } : {}) });
        return this.fail(workflow, run, `${error} Recipients: ${countsText()}.`, index);
      }
    }
    run.loopItems = null;
    run.loopRecipientKeys = null;
    run.loopStepId = null;
    run.loopItemsField = null;
    run.steps.push({ stepId: step.id, name: step.name, status: "done", attempts,
      detail: isLoop || counts.total > 1
        ? `${detail} Recipients: ${countsText()}.`
        : counts.skippedAlreadySent
          ? `${detail} (already sent earlier, skipped so nobody gets it twice.)`
          : detail,
      counts: finishCounts(),
      ...(backoffMs.length ? { backoffMs } : {}) });
    return null;
  }

  private complete(workflow: RunnerWorkflow, run: RunRecord): RunRecord {
    run.status = "done";
    run.state = "sent";
    run.dueAt = null;
    run.nextStepIndex = workflow.steps.length;
    this.persist(workflow, run);
    this.trimHistory();
    this.activity.push(`${workflow.name}: run done (${run.id}, spent ${run.spentCents}c of ${workflow.spendCapCents}c cap)`);
    return run;
  }

  /** Blocked before anything sent (blank/missing/empty): state stays
      "unsent" so the same event can be retried once fixed. */
  private block(
    workflow: RunnerWorkflow, run: RunRecord, step: RunnerStep, index: number,
    error: string, fix: string,
  ): RunRecord {
    run.steps.push({ stepId: step.id, name: step.name, status: "blocked", attempts: 0,
      detail: error, error, fix,
      ...(run.recipientCounts ? { counts: { ...run.recipientCounts } } : {}) });
    run.status = "unsent";
    run.state = "unsent";
    run.nextStepIndex = index;
    run.alert = `“${workflow.name}” stopped safely: ${error} ${fix}`;
    this.alerts.push({ runId: run.id, workflowName: workflow.name, message: run.alert, at: this.now() });
    this.persist(workflow, run);
    this.activity.push(`${workflow.name}: blocked before sending, owner alerted (${run.id})`);
    return run;
  }

  private unknown(
    workflow: RunnerWorkflow, run: RunRecord, step: RunnerStep, index: number,
    reason: string, stepRecorded = false,
  ): RunRecord {
    if (!stepRecorded)
      run.steps.push({ stepId: step.id, name: step.name, status: "unknown", attempts: 0,
        detail: reason,
        error: "We could not confirm whether this message sent.",
        fix: "Check the app's sent history, then reconcile this run as sent or not sent. FlowCheck will not resend it blindly." });
    run.status = "unknown";
    run.state = "unknown";
    run.nextStepIndex = index;
    run.alert = `“${workflow.name}” needs reconcile: ${reason} It will not be resent blindly.`;
    this.alerts.push({ runId: run.id, workflowName: workflow.name, message: run.alert, at: this.now() });
    this.persist(workflow, run);
    this.activity.push(`${workflow.name}: unknown outcome, reconcile needed (${run.id})`);
    return run;
  }

  private fail(workflow: RunnerWorkflow, run: RunRecord, error: string, index: number): RunRecord {
    run.status = "failed";
    run.state = "failed";
    run.nextStepIndex = index;
    run.alert = `“${workflow.name}” broke: ${error} Open run history for the fix, then retry the same event; work already sent will not send again.`;
    this.alerts.push({ runId: run.id, workflowName: workflow.name, message: run.alert, at: this.now() });
    this.persist(workflow, run);
    this.activity.push(`${workflow.name}: run failed, owner alerted (${run.id})`);
    return run;
  }
}

/* 10 tested starter templates across sales, support, invoicing,
   marketing and operations. Each ships sample data so the sample run
   works end to end with mock connectors before any live connection. */
export type RunnerTemplate = {
  id: string;
  area: "Sales" | "Support" | "Invoicing" | "Marketing" | "Operations";
  label: string;
  plain: string;
  workflow: RunnerWorkflow;
  sampleEvent: Record<string, unknown>;
  sampleKey: string;
};

const wf = (
  id: string, name: string, trigger: TriggerKind, triggerNote: string,
  steps: RunnerStep[], spendCapCents = 100,
): RunnerWorkflow => ({ id, name, trigger, triggerNote, steps, spendCapCents, paused: false });

export const RUNNER_TEMPLATES: RunnerTemplate[] = [
  {
    id: "lead-followup", area: "Sales", label: "New lead follow-up",
    plain: "A form lead gets a WhatsApp reply in minutes, then a nudge if quiet.",
    workflow: wf("lead-followup", "New lead follow-up", "form", "When the enquiry form is submitted", [
      { id: "s1", name: "Reply on WhatsApp", kind: "send", connector: "whatsapp", action: "send", message: "Hi {{name}}, thanks for your enquiry. We can help with {{need}}. Reply here and we will book you in." },
      { id: "s2", name: "Wait a day", kind: "delay", delayMs: 24 * 3600_000 },
      { id: "s3", name: "Gentle nudge", kind: "send", connector: "whatsapp", action: "send", message: "Hi {{name}}, still happy to help with {{need}} whenever you are ready." },
      { id: "s4", name: "Log it", kind: "log", message: "Lead {{name}} followed up." },
    ]),
    sampleEvent: { name: "Sam", need: "a quote" }, sampleKey: "form-lead-1",
  },
  {
    id: "support-reply", area: "Support", label: "Support email, drafted reply",
    plain: "New support email is sorted by AI, a reply is drafted, you approve sensitive ones.",
    workflow: wf("support-reply", "Support email reply", "email", "When a new email arrives", [
      { id: "s1", name: "Sort the email (AI)", kind: "ai", aiTask: "classify" },
      { id: "s2", name: "Draft a reply (AI)", kind: "ai", aiTask: "reply", sensitive: true },
      { id: "s3", name: "Send the approved reply", kind: "send", connector: "gmail", action: "send", message: "{{reply}}" },
    ]),
    sampleEvent: { subject: "Refund for broken item", message: "This arrived broken, I want a refund" }, sampleKey: "email-1",
  },
  {
    id: "invoice-reminder", area: "Invoicing", label: "Invoice reminder",
    plain: "Every morning, unpaid invoices get a polite email reminder.",
    workflow: wf("invoice-reminder", "Invoice reminder", "schedule", "Every day at 9am", [
      { id: "s1", name: "Only if unpaid", kind: "condition", field: "status", equals: "unpaid" },
      { id: "s2", name: "Email the reminder", kind: "send", connector: "gmail", action: "send", message: "Hi {{name}}, invoice {{invoice}} for {{amount}} is due. Reply if you need the payment link again." },
      { id: "s3", name: "Log in the sheet", kind: "send", connector: "sheets", action: "add-row", message: "Reminder sent for {{invoice}}" },
    ]),
    sampleEvent: { name: "Sam", invoice: "INV-1042", amount: "$240", status: "unpaid" }, sampleKey: "sched-2026-12-24",
  },
  {
    id: "review-request", area: "Marketing", label: "Review request after a job",
    plain: "When a job is marked done, ask for a review on WhatsApp.",
    workflow: wf("review-request", "Review request", "webhook", "When another app says a job is done", [
      { id: "s1", name: "Only if job done", kind: "condition", field: "status", equals: "done" },
      { id: "s2", name: "Ask for a review", kind: "send", connector: "whatsapp", action: "send", message: "Hi {{name}}, thanks for choosing us. A short review would mean a lot: {{reviewLink}}" },
    ]),
    sampleEvent: { name: "Sam", status: "done", reviewLink: "example.com/review" }, sampleKey: "job-88",
  },
  {
    id: "daily-report", area: "Operations", label: "Daily numbers to Slack",
    plain: "Every morning the key numbers land in Slack for the team.",
    workflow: wf("daily-report", "Daily report", "schedule", "Every day at 8am", [
      { id: "s1", name: "Read the sheet", kind: "send", connector: "sheets", action: "read", message: "Yesterday: {{orders}} orders, {{revenue}} revenue" },
      { id: "s2", name: "Post to Slack", kind: "send", connector: "slack", action: "post", message: "Daily report: {{orders}} orders, {{revenue}} revenue, {{openTickets}} open tickets." },
    ]),
    sampleEvent: { orders: "37", revenue: "$1,240", openTickets: "4" }, sampleKey: "report-2026-12-24",
  },
  {
    id: "quote-approval", area: "Sales", label: "Quote with owner approval",
    plain: "A quote is drafted, the owner approves on Telegram, then it sends.",
    workflow: wf("quote-approval", "Quote approval", "form", "When a quote form is submitted", [
      { id: "s1", name: "Draft the quote (AI)", kind: "ai", aiTask: "draft" },
      { id: "s2", name: "Owner approval", kind: "approval" },
      { id: "s3", name: "Send the quote", kind: "send", connector: "gmail", action: "send", message: "Hi {{name}}, your quote for {{job}} is {{price}}. Reply to accept." },
      { id: "s4", name: "Tell the team", kind: "send", connector: "telegram", action: "send", message: "Quote sent to {{name}} for {{job}} ({{price}})." },
    ]),
    sampleEvent: { name: "Sam", job: "kitchen repair", price: "$480", message: "Kitchen repair quote please" }, sampleKey: "quote-7",
  },
  {
    id: "urgent-escalation", area: "Support", label: "Urgent ticket escalation",
    plain: "Urgent support email alerts Slack at once; normal email just logs.",
    workflow: wf("urgent-escalation", "Urgent escalation", "email", "When a new email arrives", [
      { id: "s1", name: "Sort the email (AI)", kind: "ai", aiTask: "classify" },
      { id: "s2", name: "Only if urgent", kind: "condition", field: "category", equals: "urgent" },
      { id: "s3", name: "Alert Slack", kind: "send", connector: "slack", action: "post", message: "Urgent ticket: {{subject}} — please pick this up now." },
      { id: "s4", name: "Owner alert", kind: "alert", message: "Urgent ticket escalated: {{subject}}" },
    ]),
    sampleEvent: { subject: "System down, urgent", message: "Everything is down, urgent help needed" }, sampleKey: "email-urgent-1",
  },
  {
    id: "overdue-loop", area: "Invoicing", label: "Overdue invoices, one by one",
    plain: "A new sheet row of overdue invoices emails each customer in turn.",
    workflow: wf("overdue-loop", "Overdue invoice loop", "row", "When a new row appears in the sheet", [
      { id: "s1", name: "For each overdue invoice", kind: "loop", itemsField: "invoices" },
      { id: "s2", name: "Email each customer", kind: "send", connector: "gmail", action: "send", message: "Hi {{name}}, invoice {{invoice}} ({{amount}}) is overdue. Please pay or reply today." },
      { id: "s3", name: "Log the batch", kind: "log", message: "Overdue batch emailed." },
    ]),
    sampleEvent: { invoices: [
      { name: "Sam", invoice: "INV-1", amount: "$90" },
      { name: "Jo", invoice: "INV-2", amount: "$130" },
      { name: "Ana", invoice: "INV-3", amount: "$75" },
    ] }, sampleKey: "row-batch-1",
  },
  {
    id: "lead-to-sheet", area: "Marketing", label: "Lead saved + team pinged",
    plain: "Every form lead is saved to Sheets and pinged to Slack.",
    workflow: wf("lead-to-sheet", "Lead to sheet", "form", "When the enquiry form is submitted", [
      { id: "s1", name: "Save the lead", kind: "send", connector: "sheets", action: "add-row", message: "{{name}}, {{email}}, {{need}}" },
      { id: "s2", name: "Ping Slack", kind: "send", connector: "slack", action: "post", message: "New lead: {{name}} needs {{need}}." },
    ]),
    sampleEvent: { name: "Sam", email: "sam@example.com", need: "a demo" }, sampleKey: "form-lead-9",
  },
  {
    id: "stock-alert", area: "Operations", label: "Low stock alert via API",
    plain: "Another app reports low stock through the API step; Telegram alerts you.",
    workflow: wf("stock-alert", "Low stock alert", "webhook", "When the stock app sends news", [
      { id: "s1", name: "Check stock (API)", kind: "api", connector: "api", action: "get", message: "Stock check for {{item}}" },
      { id: "s2", name: "Only if low", kind: "condition", field: "level", equals: "low" },
      { id: "s3", name: "Alert on Telegram", kind: "send", connector: "telegram", action: "send", message: "Low stock: {{item}} has {{left}} left. Reorder soon." },
    ]),
    sampleEvent: { item: "blue paint", level: "low", left: "3" }, sampleKey: "stock-42",
  },
];
