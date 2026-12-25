/* FlowCheck blueprint <-> hosted-engine conversion (Both product:
   blueprint library and hosted automation engine in one workspace).

   A blueprint draft is the user-facing shape (builder/library/AI).
   A RunnerWorkflow is the hosted-engine shape. This module is the
   single deterministic bridge between them, plus the validator that
   is the source of truth for anything an AI suggests: AI output is
   only ever a proposal until validateBlueprintDraft accepts it and
   enforceBlueprintSafety has added the approval / log / failure-alert
   steps. AI can never remove those, skip approval, or smuggle a
   secret field into a flow. */

import {
  assertValidWorkflow,
  type RunnerStep, type RunnerWorkflow, type TriggerKind,
} from "./runner.js";
import {
  BLUEPRINT_SCHEMA_VERSION, ENGINE_PROTOCOL_VERSION, egressUrlProblem,
} from "./launchSafety.js";
export { BLUEPRINT_SCHEMA_VERSION, ENGINE_PROTOCOL_VERSION };

export type BlueprintStep = {
  id: string; kind: string; name: string; fields: Record<string, string>;
};
export type BlueprintConnection = { fromId: string; toId: string; branch: string };
export type BlueprintDraft = {
  name: string;
  steps: BlueprintStep[];
  connections?: BlueprintConnection[];
  agent?: unknown;
};

export const BLUEPRINT_KINDS = [
  "manual", "schedule", "webhook", "fetch", "if", "approval", "ai",
  "whatsapp", "email", "slack", "telegram", "sheets", "calendar",
  "http", "wait", "loop", "merge", "set", "code",
] as const;

/* Kinds an AI may propose. Code and raw API calls are excluded: an AI
   suggestion must never become executable code or an arbitrary call. */
export const AI_BLUEPRINT_KINDS = BLUEPRINT_KINDS.filter(
  (k) => k !== "code" && k !== "http");

const SECRET_FIELD = /(token|secret|password|passwd|apikey|api_key|accesskey|privatekey|authorization|credential|cookie|dsn|connectionstring|databaseurl)/i;
const SECRET_VALUE = /(sk-[A-Za-z0-9_-]{16,}|sk_(live|test)_[A-Za-z0-9]{16,}|AIza[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;

export type BlueprintValidation =
  | { ok: true; draft: BlueprintDraft; errors: [] }
  | { ok: false; draft: null; errors: string[] };

/** Deterministic validator for blueprint drafts from any source
    (library, builder, import, AI). Returns a normalised copy with
    only known kinds/fields, or plain errors. Strict mode (AI/import
    into My Flows) rejects secret-shaped fields and values instead of
    silently dropping them, so a bad proposal is repaired or refused,
    never half-trusted. */
export function validateBlueprintDraft(
  value: unknown, opts: { ai?: boolean; maxSteps?: number } = {},
): BlueprintValidation {
  const errors: string[] = [];
  if (!value || typeof value !== "object" || Array.isArray(value))
    return { ok: false, draft: null, errors: ["Flow must be an object with a name and steps."] };
  const d = value as Record<string, unknown>;
  const name = typeof d.name === "string" ? d.name.trim().slice(0, 200) : "";
  if (!name) errors.push("Give the flow a name.");
  if (!Array.isArray(d.steps) || d.steps.length === 0)
    errors.push("Flow has no steps. Add at least a start step and one action.");
  const maxSteps = opts.maxSteps ?? 100;
  if (Array.isArray(d.steps) && d.steps.length > maxSteps)
    errors.push(`Flow has ${d.steps.length} steps; the limit is ${maxSteps}. Split it into smaller flows.`);

  const allowed = new Set<string>(opts.ai ? AI_BLUEPRINT_KINDS : BLUEPRINT_KINDS);
  const steps: BlueprintStep[] = [];
  const seenIds = new Set<string>();
  if (Array.isArray(d.steps)) {
    d.steps.slice(0, maxSteps).forEach((raw, index) => {
      const label = `Step ${index + 1}`;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        errors.push(`${label} is empty. Every step needs an id, kind and name.`);
        return;
      }
      const s = raw as Record<string, unknown>;
      const kind = typeof s.kind === "string" ? s.kind : "";
      if (!allowed.has(kind)) {
        errors.push(opts.ai && (kind === "code" || kind === "http")
          ? `${label} kind "${kind}" is not allowed from AI. Use a ready-made step instead.`
          : `${label} kind "${kind || "(missing)"}" is not valid. Use one of: ${[...allowed].join(", ")}.`);
        return;
      }
      let id = typeof s.id === "string" && s.id.trim() ? s.id.trim().slice(0, 80) : `step-${index + 1}`;
      if (id.includes(":")) { errors.push(`${label} id must not contain ':'.`); id = id.replace(/:/g, "-"); }
      if (seenIds.has(id)) errors.push(`${label} reuses id "${id}". Step ids must be unique.`);
      seenIds.add(id);
      const stepName = typeof s.name === "string" && s.name.trim()
        ? s.name.trim().slice(0, 200) : label;
      const fields: Record<string, string> = {};
      if (s.fields !== undefined && (typeof s.fields !== "object" || s.fields === null || Array.isArray(s.fields)))
        errors.push(`${label} fields must be an object of text values.`);
      else if (s.fields) {
        for (const [k, v] of Object.entries(s.fields as Record<string, unknown>).slice(0, 50)) {
          if (!/^[A-Za-z][A-Za-z0-9_]{0,60}$/.test(k)) {
            errors.push(`${label} field name "${k}" is not valid.`);
            continue;
          }
          if (SECRET_FIELD.test(k)) {
            errors.push(`${label} field "${k}" looks like a secret. Credentials belong in the encrypted vault, never in a flow.`);
            continue;
          }
          const text = typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v)
            : typeof v === "boolean" ? String(v) : null;
          if (text === null) { errors.push(`${label} field "${k}" must be text.`); continue; }
          if (SECRET_VALUE.test(text)) {
            errors.push(`${label} field "${k}" looks like it contains a secret key. Remove it; connect the account in integration settings instead.`);
            continue;
          }
          fields[k] = text.slice(0, 10000);
        }
      }
      const need = (key: string, what: string) => {
        if (!(fields[key] ?? "").trim()) errors.push(`${label} (${stepName}) needs ${what}.`);
      };
      if (kind === "whatsapp") need("textBody", "the message wording (textBody)");
      if (kind === "email") { need("subject", "an email subject"); need("text", "the email wording (text)"); }
      if (kind === "slack" || kind === "telegram") need("text", "the message wording (text)");
      if (kind === "ai") need("text", "plain instructions for what to write or decide (text)");
      if (kind === "webhook" && fields.path && !/^[a-z0-9-]+$/i.test(fields.path))
        errors.push(`${label} webhook name can only use letters, numbers and dashes.`);
      if (kind === "wait") {
        const hours = Number(fields.amount ?? "24");
        if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 365)
          errors.push(`${label} wait must be a number of hours above zero (amount).`);
      }
      if (kind === "loop" && fields.batchSize !== undefined) {
        const n = Number(fields.batchSize);
        if (!Number.isInteger(n) || n <= 0 || n > 10000)
          errors.push(`${label} loop batch size must be a whole number above zero.`);
      }
      if (kind === "http" && fields.url) {
        const problem = egressUrlProblem(fields.url);
        if (problem) errors.push(`${label} ${problem}`);
      }
      /* Overnight QA 25 Dec: header injection and nonsense values
         passed validation (email subject/to with CRLF + Bcc, bad
         addresses, non-numeric WhatsApp numbers, invented HTTP
         methods). Template placeholders ({{...}}) stay allowed:
         they are filled and checked again at run time. */
      const hasTemplate = (v: string) => v.includes("{{");
      if (kind === "email") {
        for (const key of ["fromEmail", "toEmail", "subject"]) {
          const v = fields[key] ?? "";
          if (/[\r\n]/.test(v))
            errors.push(`${label} (${stepName}) ${key} must be one line; line breaks can inject extra email headers.`);
          else if ((key === "fromEmail" || key === "toEmail") && v.trim() && !hasTemplate(v) &&
              !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()))
            errors.push(`${label} (${stepName}) ${key} does not look like an email address.`);
        }
      }
      if (kind === "whatsapp") {
        const v = (fields.recipientPhoneNumber ?? fields.toPhone ?? "").trim();
        if (v && !hasTemplate(v) && !/^\+?[\d\s()-]{7,20}$/.test(v))
          errors.push(`${label} (${stepName}) recipient phone number does not look like a phone number.`);
      }
      if (kind === "http" && fields.method &&
          !["GET", "POST", "PUT", "PATCH", "DELETE"].includes(fields.method.trim().toUpperCase()))
        errors.push(`${label} API method must be GET, POST, PUT, PATCH or DELETE.`);
      steps.push({ id, kind, name: stepName, fields });
    });
  }
  const first = steps[0];
  if (first && !["manual", "schedule", "webhook"].includes(first.kind))
    errors.push("The first step must say how the flow starts (manual, schedule or webhook).");

  let connections: BlueprintConnection[] | undefined;
  if (Array.isArray(d.connections)) {
    const branches = new Set(["main", "true", "false", "approved", "rejected", "error", "loop"]);
    connections = [];
    const byName = new Map(steps.map((st) => [st.name, st.id]));
    /* Overnight QA 25 Dec: invalid connections were silently
       dropped, so an imported branched flow deployed as a straight
       line (rejected/error paths could send). Name the problem. */
    for (const [ci, raw] of d.connections.slice(0, 500).entries()) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        errors.push(`Connection ${ci + 1} is empty. Every connection needs fromId, toId and branch.`);
        continue;
      }
      const c = raw as Record<string, unknown>;
      const fromId = typeof c.fromId === "string" ? c.fromId : typeof c.from === "string" ? c.from : "";
      const toId = typeof c.toId === "string" ? c.toId : typeof c.to === "string" ? c.to : "";
      const branch = typeof c.branch === "string" ? c.branch : "";
      const from = seenIds.has(fromId) ? fromId : byName.get(fromId) ?? "";
      const to = seenIds.has(toId) ? toId : byName.get(toId) ?? "";
      if (!from || !to) {
        errors.push(`Connection ${ci + 1} points at a step that does not exist ("${fromId}" to "${toId}"). Fix or remove it.`);
        continue;
      }
      if (from === to) {
        errors.push(`Connection ${ci + 1} connects step "${from}" to itself. Remove it.`);
        continue;
      }
      if (!branches.has(branch)) {
        errors.push(`Connection ${ci + 1} branch "${branch || "(missing)"}" is not valid. Use main, true, false, approved, rejected, error or loop.`);
        continue;
      }
      connections.push({ fromId: from, toId: to, branch });
    }
    /* A main-path cycle would loop forever; the loop branch is the
       one intended back-edge (repeat for each item). */
    const mainEdges = new Map<string, string[]>();
    for (const c of connections) {
      if (c.branch === "loop") continue;
      mainEdges.set(c.fromId, [...(mainEdges.get(c.fromId) ?? []), c.toId]);
    }
    const visiting = new Set<string>();
    const visited = new Set<string>();
    let cycleAt = "";
    const dfs = (node: string): boolean => {
      if (visiting.has(node)) { cycleAt = node; return true; }
      if (visited.has(node)) return false;
      visiting.add(node);
      for (const next of mainEdges.get(node) ?? []) if (dfs(next)) return true;
      visiting.delete(node);
      visited.add(node);
      return false;
    };
    if (steps.some((st) => dfs(st.id)))
      errors.push(`The flow loops back to step "${cycleAt}" on its main path, so it would never finish. Use a loop step for repeats, or remove the back connection.`);
    if (!connections.length) connections = undefined;
  }
  if (errors.length) return { ok: false, draft: null, errors };
  return {
    ok: true, errors: [],
    draft: { name, steps, ...(connections ? { connections } : {}),
      ...(d.agent && typeof d.agent === "object" ? { agent: d.agent } : {}) },
  };
}

let safetyCounter = 0;
const safetyStep = (kind: string, name: string, fields: Record<string, string>): BlueprintStep => {
  safetyCounter += 1;
  return { id: `safety-${kind}-${safetyCounter}`, kind, name, fields };
};

/** Safety steps no source (AI included) can remove: human approval
    before the first customer message, a log of what happened, and a
    failure alert. Existing equivalent steps are kept as-is. */
export function enforceBlueprintSafety(draft: BlueprintDraft): BlueprintDraft {
  const steps = [...draft.steps];
  const firstSend = steps.findIndex((s) => s.kind === "whatsapp" || s.kind === "email");
  if (firstSend >= 0 && !steps.slice(0, firstSend).some((s) => s.kind === "approval"))
    steps.splice(firstSend, 0, safetyStep("approval", "Ask my approval",
      { approverNote: "I approve before anything sends to a customer" }));
  /* The run log lives in FlowCheck run history, never in a forced
     Google Sheets step: an auto-added Sheets log used to fail live
     runs after the message had already sent, and it burned the
     free plan's single integration slot (v0.6.0 QA). A Sheets step
     the user adds themselves still runs as a real connector step. */
  if (!steps.some((s) => s.kind === "sheets" || s.kind === "set"))
    steps.push(safetyStep("set", "Save a note of what happened",
      { fieldNote: "Sent messages log (saved in FlowCheck run history)" }));
  if (!steps.some((s) => /fail/i.test(s.name) && ["slack", "telegram", "email"].includes(s.kind)))
    steps.push(safetyStep("slack", "Alert me if it fails",
      { channelId: "#my-alerts", text: "Something did not send. Please check and resend by hand if needed." }));
  return { ...draft, steps, connections: undefined };
}

const has = (text: string, ...words: string[]) =>
  words.some((w) => new RegExp(`\\b${w}\\b`).test(text));

/* Describe-to-Build intent engine (readiness report 25 Dec 2026).
   The old rules builder had one specific message (unpaid invoice) and
   sent everything else a generic "thanks for getting in touch", to the
   customer, from a button. That made a gym trial reminder, a dental
   reminder, a review request, a birthday offer and a Slack team alert
   all wrong in trigger, recipient and wording. Now the request is
   classified into an intent first, and trigger, recipient, channel,
   condition and message all come from that intent. An explicit channel
   or recipient in the typed request always beats the app/output
   pickers, so "by email" is never overridden by a default WhatsApp
   chip, and "alert my team on Slack" never messages the customer. */

export type DescribeOpts = { industry?: string; apps?: string[]; output?: string };
type CustomerChannel = "whatsapp" | "email";
type TeamChannel = "slack" | "telegram";

type Intent = {
  id: string;
  triggerKind: "schedule" | "webhook" | "manual";
  triggerName: string;
  triggerFields: Record<string, string>;
  fetchName?: string;
  fetchNote?: string;
  conditionName?: string;
  conditionNote?: string;
  conditionField?: { field: string; equals?: string; contains?: string };
  recipient: "customer" | "team" | "both";
  customerChannel: CustomerChannel;
  teamChannel: TeamChannel;
  sendName: string;
  subject: string;
  message: string;
  teamMessage?: string;
  waitBeforeHours?: number;
  followUpName: string;
  followUpSubject: string;
  followUpMessage: string;
  keywords: RegExp;
};

function detectIntent(problem: string, opts: DescribeOpts): Intent {
  const p = ` ${problem.toLowerCase()} `;
  const apps = (opts.apps ?? []).map((a) => a.toLowerCase());
  const output = (opts.output ?? "").toLowerCase();
  const explicitCustomer: CustomerChannel | null =
    has(p, "whatsapp") && !has(p, "email", "mail") ? "whatsapp"
    : has(p, "email", "mail") && !has(p, "whatsapp") ? "email" : null;
  const explicitTeam: TeamChannel | null =
    has(p, "telegram") && !has(p, "slack") ? "telegram"
    : has(p, "slack") ? "slack" : null;
  const appCustomer: CustomerChannel | null =
    apps.includes("email") && !apps.includes("whatsapp") ? "email"
    : apps.includes("whatsapp") && !apps.includes("email") ? "whatsapp" : null;
  const appTeam: TeamChannel | null =
    apps.includes("telegram") && !apps.includes("slack") ? "telegram"
    : apps.includes("slack") ? "slack" : null;
  const channel = (fallback: CustomerChannel): CustomerChannel =>
    explicitCustomer ?? appCustomer ?? fallback;
  const teamChannel: TeamChannel = explicitTeam ?? appTeam ?? "slack";
  const teamAsked =
    /\b(alert|notify|tell|message|ping)\b[^.]*\b(my team|the team|our team|staff)\b/.test(p) ||
    /\b(team|staff)\b[^.]*\b(alert|notification)\b/.test(p) ||
    output.includes("alert my team") ||
    (explicitTeam !== null && !explicitCustomer &&
      !/\b(customer|customers|client|clients|member|members|patient|patients)\b[^.]*\b(whatsapp|email)\b/.test(p));
  const customerAlsoAsked = teamAsked && explicitCustomer !== null &&
    /\b(customer|customers|client|clients|member|members|patient|patients|them)\b/.test(p);
  const recipient: Intent["recipient"] = teamAsked
    ? (customerAlsoAsked ? "both" : "team") : "customer";
  const dayBefore = /day before|tomorrow|24 hours before/.test(p);
  const weekly = has(p, "weekly") || /every monday|each monday|once a week/.test(p);
  const daily = has(p, "daily", "every") || /every morning|each morning|every day/.test(p);
  const manual = /press a button|by hand|manually|when i run/.test(p);
  const schedule = (name: string, note: string) => ({
    triggerKind: "schedule" as const, triggerName: name,
    triggerFields: { scheduleNote: note },
  });
  const morning = schedule("Every morning check", "Every day at 9am");
  const monday = schedule("Weekly Monday check", "Mondays at 8am");
  const webhook = (name: string, path: string) => ({
    triggerKind: "webhook" as const, triggerName: name, triggerFields: { path },
  });
  const byHand = {
    triggerKind: "manual" as const, triggerName: "Start when I press a button",
    triggerFields: {} as Record<string, string>,
  };
  const timed = (fallback: ReturnType<typeof schedule>) =>
    manual ? byHand : weekly ? monday : fallback;
  const base = {
    recipient, teamChannel,
    customerChannel: channel("whatsapp"),
    followUpName: "If no reply, send a gentle nudge",
    followUpSubject: "Just checking in",
    followUpMessage: "Hi {{customer_name}}, just checking you got our last message. Happy to help whenever you are ready, no pressure at all.",
  };

  if (teamAsked && has(p, "order", "orders", "sale", "sales", "purchase", "purchases"))
    return { ...base, id: "team-order-alert",
      ...webhook("New order arrives", "new-order"),
      fetchName: "Get the order details",
      fetchNote: "The new order: order number, items, total and customer name",
      sendName: teamChannel === "slack" ? "Alert my team on Slack" : "Alert my team on Telegram",
      subject: "New order",
      message: "New order {{order_id}} just arrived: {{product}} ({{quantity}}), total {{total}}, from {{customer_name}}. Please pick it up and log the outcome.",
      teamMessage: "New order {{order_id}} just arrived: {{product}} ({{quantity}}), total {{total}}, from {{customer_name}}. Please pick it up and log the outcome.",
      followUpName: "If not picked up, alert the team again",
      followUpMessage: "Reminder: order {{order_id}} still needs picking up. Please claim it and log the outcome.",
      keywords: /order/i };
  if (has(p, "birthday", "birthdays"))
    return { ...base, id: "birthday-offer", customerChannel: channel("whatsapp"),
      ...timed(morning),
      fetchName: dayBefore ? "Get clients with a birthday tomorrow" : "Get clients with a birthday today",
      fetchNote: `Clients whose birthday is ${dayBefore ? "tomorrow" : "today"}, with contact details and permission to message them`,
      conditionName: "Only on their birthday",
      conditionNote: "Only if it really is their birthday, we have not sent this year's birthday message, and they have not opted out",
      sendName: "Send birthday offer",
      subject: "Happy birthday: a treat for you",
      message: "Happy birthday {{customer_name}}! As a thank you for being a customer, here is a birthday treat for you: {{offer}}. Reply here to claim it before it expires.",
      followUpName: "If no reply, remind about the birthday treat",
      followUpSubject: "Your birthday treat is still waiting",
      followUpMessage: "Hi {{customer_name}}, your birthday treat ({{offer}}) is still waiting. Reply here to claim it before it expires.",
      keywords: /birthday/i };
  if (has(p, "review", "reviews", "rating", "ratings"))
    return { ...base, id: "review-request", customerChannel: channel("email"),
      ...(/after|when|once/.test(p) && has(p, "appointment", "visit", "job", "purchase", "order", "completed", "finished", "done")
        ? webhook("Visit or job completed", "job-completed") : timed(morning)),
      fetchName: "Get happy customers to ask",
      fetchNote: "Customers who recently visited or bought and were happy, with contact details and permission to message them",
      conditionName: "Only happy customers, asked once",
      conditionNote: "Only if the customer was happy, we have not asked them for a review before, and they have not opted out",
      sendName: "Ask for a review",
      subject: "How did we do? A quick review would help",
      message: "Hi {{customer_name}}, thanks for choosing us. If you were happy, would you leave us a quick Google review? It takes a minute and really helps: {{review_link}}. Thank you!",
      followUpName: "If no review yet, ask once more",
      followUpSubject: "One minute: how did we do?",
      followUpMessage: "Hi {{customer_name}}, just a gentle nudge: if you were happy with us, a quick review here would mean a lot: {{review_link}}. No pressure if not.",
      keywords: /review/i };
  if (has(p, "invoice", "invoices", "unpaid", "overdue") ||
      (has(p, "payment", "payments") && has(p, "remind", "reminder", "chase", "due", "late", "overdue")))
    return { ...base, id: "invoice-reminder", customerChannel: channel("email"),
      ...timed(morning),
      fetchName: "Get unpaid invoices",
      fetchNote: "Due and overdue invoices with customer contact details and permission to message them",
      conditionName: "Only if still unpaid",
      conditionNote: "Only if the invoice is still unpaid, not already reminded today, and the customer has not opted out",
      conditionField: { field: "status", contains: "unpaid" },
      sendName: "Send payment reminder",
      subject: "Friendly reminder: an invoice is due",
      message: "Hi {{customer_name}}, a polite reminder that invoice {{invoice}} ({{amount}}) is now due. If you have already paid, please ignore this. Reply here if anything looks wrong.",
      followUpName: "If still unpaid, remind once more",
      followUpSubject: "Still open: your invoice",
      followUpMessage: "Hi {{customer_name}}, checking in once more about invoice {{invoice}} ({{amount}}). If anything looks wrong, reply here and we will sort it out together.",
      keywords: /invoice|payment/i };
  if (has(p, "quote", "quotes", "estimate", "estimates"))
    return { ...base, id: "quote-follow-up", customerChannel: channel("whatsapp"),
      ...timed(morning),
      fetchName: "Get quotes awaiting reply",
      fetchNote: "Quotes sent with no reply yet, with customer contact details and permission to message them",
      conditionName: "Only if no reply yet",
      conditionNote: "Only if the customer has not replied, the quote is still open, and we have not followed up before",
      conditionField: { field: "replied", equals: "no" },
      sendName: "Follow up the quote",
      subject: "Checking you received our quote",
      message: "Hi {{customer_name}}, checking you received our quote. Happy to answer questions or adjust it to fit your budget. Reply here whenever you are ready.",
      followUpName: "If no reply, nudge about the quote",
      followUpSubject: "Your quote is still open",
      followUpMessage: "Hi {{customer_name}}, your quote is still open whenever you are ready. Reply here with any questions, no pressure at all.",
      keywords: /quote|estimate/i };
  if (has(p, "trial", "trials") || (has(p, "gym", "fitness") && has(p, "member", "members", "visit", "class", "session")))
    return { ...base, id: "trial-reminder", customerChannel: channel("whatsapp"),
      ...(/when|once/.test(p) && has(p, "book", "booked", "booking", "signs", "joins") && !has(p, "remind", "reminder")
        ? webhook("Trial booked", "trial-booked") : timed(morning)),
      fetchName: dayBefore || has(p, "remind", "reminder", "forget", "show")
        ? "Get tomorrow's trial bookings" : "Get upcoming trial bookings",
      fetchNote: "Trial bookings coming up, with member names, phone numbers and permission to message them",
      conditionName: "Only if the trial is still booked",
      conditionNote: "Only if the trial is still booked, not cancelled, not already reminded, and the member has not opted out",
      sendName: "Remind trial member",
      subject: "Reminder: your trial visit is coming up",
      message: "Hi {{customer_name}}, a friendly reminder that your trial visit is tomorrow at {{appointment_time}}. Reply here if you need to move it, and we will find a time that suits you.",
      followUpName: "If no reply, check the trial still suits",
      followUpSubject: "Still good for your trial?",
      followUpMessage: "Hi {{customer_name}}, just checking your trial visit still suits you. Reply here to keep it or move it to a better time.",
      keywords: /trial/i };
  if (has(p, "appointment", "appointments", "booking", "bookings", "visit", "visits") ||
      (has(p, "dental", "dentist", "clinic", "salon") && has(p, "remind", "reminder", "confirm", "patient", "patients", "client", "clients")))
    return { ...base, id: "appointment-reminder", customerChannel: channel("whatsapp"),
      ...(/confirm/.test(p) && /when|once|new booking|booking arrives/.test(p) && !dayBefore
        ? webhook("New booking arrives", "new-booking") : timed(morning)),
      fetchName: dayBefore || has(p, "remind", "reminder")
        ? "Get tomorrow's appointments" : "Get upcoming appointments",
      fetchNote: "Appointments coming up, with customer names, contact details and permission to message them",
      conditionName: "Only if still booked",
      conditionNote: "Only if the appointment is still booked, not cancelled, not already reminded, and the customer has not opted out",
      sendName: /confirm/.test(p) && !has(p, "remind", "reminder")
        ? "Confirm the appointment" : "Send appointment reminder",
      subject: "Reminder: your appointment is coming up",
      message: "Hi {{customer_name}}, a friendly reminder about your appointment tomorrow at {{appointment_time}}. Reply here if you need to reschedule, and we will find a time that suits you.",
      followUpName: "If no reply, check the appointment still suits",
      followUpSubject: "Still good for your appointment?",
      followUpMessage: "Hi {{customer_name}}, just checking your appointment still suits you. Reply here to keep it or move it to a better time.",
      keywords: /appointment|visit|booking/i };
  if (has(p, "cart", "carts", "basket", "checkout") && has(p, "abandoned", "left", "leave", "leaves", "forgot", "reminder", "nudge", "recover"))
    return { ...base, id: "abandoned-cart", customerChannel: channel("email"),
      ...webhook("Cart left behind", "basket-left"),
      fetchName: "Get the customer and basket details",
      fetchNote: "The customer's name, contact details, basket items and checkout link, with permission to message them",
      conditionName: "Only if they have not bought yet",
      conditionNote: "Only if the customer has not completed checkout, has not already been nudged, and has not opted out",
      waitBeforeHours: 24,
      sendName: "Send one helpful basket reminder",
      subject: "Still thinking it over?",
      message: "Hi {{customer_name}}, you left {{product}} in your basket. Here is your checkout link when you are ready: {{link}}. Reply here if you need any help.",
      followUpName: "If still not bought, one last nudge",
      followUpSubject: "Your basket is still saved",
      followUpMessage: "Hi {{customer_name}}, your basket is still saved here: {{link}}. No pressure at all if you changed your mind.",
      keywords: /basket|cart|checkout/i };
  if (has(p, "document", "documents", "paperwork", "form", "forms") && has(p, "chase", "missing", "need", "needed", "send", "remind"))
    return { ...base, id: "document-chase", customerChannel: channel("email"),
      ...timed(morning),
      fetchName: "Get customers with documents missing",
      fetchNote: "Customers with a document still missing, with contact details and permission to message them",
      conditionName: "Only if still missing",
      conditionNote: "Only if the document is still missing, not already chased today, and the customer has not opted out",
      sendName: "Chase the missing document",
      subject: "One document still needed",
      message: "Hi {{customer_name}}, we still need one document from you before we can move forward. Please send it when you can, or reply here if you need help finding it.",
      followUpName: "If still missing, chase once more",
      followUpSubject: "Still needed: one document",
      followUpMessage: "Hi {{customer_name}}, just checking on that document we still need. Reply here if anything is unclear and we will help.",
      keywords: /document|paperwork/i };
  if (has(p, "deadline", "deadlines", "renewal", "renewals", "expiry", "expires", "renew"))
    return { ...base, id: "deadline-reminder", customerChannel: channel("email"),
      ...timed(morning),
      fetchName: "Get upcoming deadlines",
      fetchNote: "Deadlines or renewals coming up, with customer contact details and permission to message them",
      conditionName: "Only if action is still needed",
      conditionNote: "Only if the deadline is coming up, the customer has not already acted, and they have not opted out",
      sendName: "Send deadline reminder",
      subject: "Deadline coming up: action needed",
      message: "Hi {{customer_name}}, a quick heads-up that your deadline is coming up on {{due_date}}. Reply here if you need anything from us to meet it.",
      followUpName: "If no action yet, remind again",
      followUpSubject: "Your deadline is getting closer",
      followUpMessage: "Hi {{customer_name}}, your deadline on {{due_date}} is getting closer. Reply here and we will help you get it done in time.",
      keywords: /deadline|renew/i };
  if (has(p, "approval", "approve", "approvals", "signoff") || /sign off/.test(p))
    return { ...base, id: "approval-chaser", customerChannel: channel("email"),
      ...timed(morning),
      fetchName: "Get approvals still waiting",
      fetchNote: "Approvals sent and still waiting, with contact details and permission to message them",
      conditionName: "Only if still waiting",
      conditionNote: "Only if approval is still outstanding, not already chased today, and the customer has not opted out",
      sendName: "Chase the approval",
      subject: "Quick check: your approval is needed",
      message: "Hi {{customer_name}}, just checking on the approval we sent over. Happy to adjust anything; a quick reply keeps things moving.",
      followUpName: "If still waiting, nudge once more",
      followUpSubject: "Still waiting on your approval",
      followUpMessage: "Hi {{customer_name}}, still waiting on your approval whenever you are ready. Reply here with any changes you would like.",
      keywords: /approval|approve/i };
  if (has(p, "welcome", "onboarding", "signup", "signups", "joined", "joiners") ||
      /new (customer|client|member)/.test(p))
    return { ...base, id: "welcome", customerChannel: channel("email"),
      ...webhook("New customer arrives", "customer-signup"),
      fetchName: "Get the new customer details",
      fetchNote: "The new customer's name and contact details, with permission to message them",
      sendName: "Send welcome message",
      subject: "Welcome: here is your next step",
      message: "Welcome {{customer_name}}! Here is what happens next and the one thing we need from you to get started. Reply here with any questions.",
      followUpName: "If no reply, check they got started",
      followUpSubject: "Getting started: any questions?",
      followUpMessage: "Hi {{customer_name}}, just checking you got started okay. Reply here with anything you need.",
      keywords: /welcome|next step|started/i };
  if (has(p, "lapsed", "inactive") || /win.?back|come back|haven'?t (visited|bought|ordered)/.test(p))
    return { ...base, id: "win-back", customerChannel: channel("whatsapp"),
      ...timed(morning),
      fetchName: "Get lapsed customers",
      fetchNote: "Customers who have not visited or bought for a while, with contact details and permission to message them",
      conditionName: "Only lapsed customers, once",
      conditionNote: "Only if the customer is still lapsed, has not had this offer before, and has not opted out",
      sendName: "Send win-back offer",
      subject: "We miss you: come back and save",
      message: "Hi {{customer_name}}, we miss you. Come back this month and enjoy a welcome-back treat on us: {{offer}}. Reply here to book or order.",
      followUpName: "If no reply, one last invitation",
      followUpSubject: "Your welcome-back treat is still here",
      followUpMessage: "Hi {{customer_name}}, your welcome-back treat ({{offer}}) is still here whenever you are ready.",
      keywords: /miss you|come back|welcome-back/i };
  if (has(p, "feedback", "complaint", "complaints", "unhappy", "survey"))
    return { ...base, id: "feedback", customerChannel: channel("email"),
      ...timed(morning),
      fetchName: "Get recent customers to ask",
      fetchNote: "Recent customers, with contact details and permission to message them",
      conditionName: "Only asked once",
      conditionNote: "Only if we have not asked this customer for feedback before and they have not opted out",
      sendName: "Ask for feedback",
      subject: "How was your experience?",
      message: "Hi {{customer_name}}, how was your experience with us? Reply here and tell us honestly; if anything was not right, a manager will personally look into it.",
      followUpName: "If no reply, ask once more",
      followUpSubject: "One minute: how did we do?",
      followUpMessage: "Hi {{customer_name}}, just a gentle nudge: how was your experience? A one-line reply really helps us improve.",
      keywords: /feedback|experience/i };
  if (teamAsked)
    return { ...base, id: "team-alert",
      ...webhook("New event arrives", "new-event"),
      fetchName: "Get the event details",
      fetchNote: "What just happened, who it is about, and anything the team needs to act",
      sendName: teamChannel === "slack" ? "Alert my team on Slack" : "Alert my team on Telegram",
      subject: "Team alert",
      message: "Team alert: {{message}} Please pick this up and log the outcome.",
      teamMessage: "Team alert: {{message}} Please pick this up and log the outcome.",
      followUpName: "If not picked up, alert the team again",
      followUpMessage: "Reminder: this still needs picking up. Please claim it and log the outcome.",
      keywords: /alert|pick/i };
  if (has(p, "order", "orders", "delivery", "deliveries", "shipped", "tracking") &&
      has(p, "update", "updates", "status", "tell", "notify", "message", "confirm"))
    return { ...base, id: "order-update", customerChannel: channel("email"),
      ...webhook("Order status changes", "order-status"),
      fetchName: "Get the order and customer details",
      fetchNote: "The order number, its new status and the customer's contact details",
      sendName: "Send order update",
      subject: "An update on your order",
      message: "Hi {{customer_name}}, an update on order {{order_id}}: it is on its way and on track. Reply here if you need anything else.",
      followUpName: "If no reply, check the order arrived",
      followUpSubject: "Did your order arrive okay?",
      followUpMessage: "Hi {{customer_name}}, just checking order {{order_id}} arrived okay. Reply here if anything is wrong.",
      keywords: /order/i };
  if (has(p, "enquiry", "enquiries", "inquiry", "inquiries", "lead", "leads") ||
      (has(p, "reply", "replies", "answer", "respond") && has(p, "message", "messages", "customer", "customers", "form")))
    return { ...base, id: "lead-reply", customerChannel: channel("whatsapp"),
      ...webhook("New enquiry arrives", "new-enquiry"),
      fetchName: "Get the customer details",
      fetchNote: "The customer's name, contact details and what they asked about, with permission to message them",
      sendName: "Reply to the enquiry",
      subject: "Thanks for your enquiry",
      message: "Hi {{customer_name}}, thanks for getting in touch. We got your message about {{need}} and will reply properly very soon. Anything urgent, just reply here.",
      followUpName: "If they go quiet, send a gentle nudge",
      followUpSubject: "Just checking in",
      followUpMessage: "Hi {{customer_name}}, just checking you got our last message about {{need}}. Happy to help whenever you are ready, no pressure at all.",
      keywords: /enquiry|message|thanks/i };
  if (has(p, "receipt", "receipts") || /thank.*(payment|paid|purchase|order)/.test(p))
    return { ...base, id: "payment-receipt", customerChannel: channel("email"),
      ...webhook("Payment received", "payment-received"),
      fetchName: "Get the payment and customer details",
      fetchNote: "The payment amount, what it was for, and the customer's contact details",
      sendName: "Send payment receipt",
      subject: "Receipt: thank you for your payment",
      message: "Hi {{customer_name}}, thank you: we received your payment of {{amount}}. This message is your receipt; reply here if anything looks wrong.",
      followUpName: "If no reply, check the receipt arrived",
      followUpSubject: "Your payment receipt",
      followUpMessage: "Hi {{customer_name}}, just checking your payment receipt for {{amount}} arrived safely.",
      keywords: /receipt|payment/i };
  if (has(p, "offer", "offers", "promotion", "promo", "discount", "sale"))
    return { ...base, id: "offer", customerChannel: channel("whatsapp"),
      ...timed(morning),
      fetchName: "Get customers for this offer",
      fetchNote: "Customers who agreed to hear about offers, with contact details",
      conditionName: "Only customers who opted in",
      conditionNote: "Only if the customer opted in to offers, has not had this offer before, and has not opted out",
      sendName: "Send the offer",
      subject: "A treat for you",
      message: "Hi {{customer_name}}, a treat for you: {{offer}}. Reply here to claim it before it expires.",
      followUpName: "If no reply, remind about the offer",
      followUpSubject: "Your treat is still waiting",
      followUpMessage: "Hi {{customer_name}}, your treat ({{offer}}) is still waiting. Reply here to claim it before it expires.",
      keywords: /offer|treat/i };
  if (has(p, "remind", "reminder", "reminders"))
    return { ...base, id: "reminder", customerChannel: channel("whatsapp"),
      ...timed(morning),
      fetchName: "Get the people to remind",
      fetchNote: "People due a reminder, with contact details and permission to message them",
      conditionName: "Only if still due",
      conditionNote: "Only if the reminder is still due, not already sent, and the customer has not opted out",
      sendName: "Send the reminder",
      subject: "A friendly reminder",
      message: "Hi {{customer_name}}, a friendly reminder about {{need}}. Reply here if you need to change anything.",
      followUpName: "If no reply, remind once more",
      followUpSubject: "Still a friendly reminder",
      followUpMessage: "Hi {{customer_name}}, just a gentle second reminder about {{need}}. Reply here whenever you are ready.",
      keywords: /reminder/i };
  /* Unknown job: an honest starter the owner finishes, never a
     confident message about something they did not ask for. */
  const scheduled = daily || weekly;
  const incoming = has(p, "when", "arrives", "submitted", "new");
  return { ...base, id: "custom",
    ...(manual ? byHand : scheduled ? (weekly ? monday : morning)
      : incoming ? webhook("When this arrives", "new-event") : byHand),
    fetchName: scheduled || manual ? "Get the records to act on" : "Get the customer details",
    fetchNote: "The records this flow acts on, with contact details and permission to message them",
    conditionName: "Check before sending",
    conditionNote: "Only if we have not already sent this to this person and they have not opted out",
    sendName: "Send the message (edit the wording)",
    subject: "Hello from us",
    message: `Hi {{customer_name}}, [write the exact message for this job: ${problem.trim().slice(0, 120)}] Reply here if you need anything.`,
    keywords: /./ };
}

/** Deterministic rules builder: plain words -> safe blueprint draft.
    This is the fallback when Gemini is off, unconfigured, over quota
    or rate-limited, and the baseline the AI proposal is checked
    against. No model is called here. */
export function rulesDraftFromProblem(
  problem: string, opts: DescribeOpts = {},
): BlueprintDraft {
  const intent = detectIntent(problem, opts);
  const p = ` ${problem.toLowerCase()} `;
  const steps: BlueprintStep[] = [{
    id: "rules-start", kind: intent.triggerKind, name: intent.triggerName,
    fields: intent.triggerFields,
  }];
  if (intent.fetchName)
    steps.push({ id: "rules-fetch", kind: "fetch", name: intent.fetchName,
      fields: { sourceNote: intent.fetchNote ?? "" } });
  if (intent.conditionName)
    steps.push({ id: "rules-check", kind: "if", name: intent.conditionName,
      fields: { conditionNote: intent.conditionNote ?? "",
        ...(intent.conditionField ?? {}) } });
  if (/\bfor each\b|\brepeat for each\b/.test(p))
    steps.push({ id: "rules-loop", kind: "loop", name: "Repeat for each person",
      fields: { batchSize: "10", itemsField: "items" } });
  if (has(p, "classify", "categorise", "categorize") ||
      (has(p, "ai") && has(p, "sort", "classify", "categorise", "categorize")))
    steps.push({ id: "rules-ai", kind: "ai", name: "Sort it for me",
      fields: { text: "Classify this message as sales, billing, complaint, urgent or general. Reply with the category only.", aiTask: "classify" } });
  else if ((has(p, "ai") && has(p, "draft", "write", "reply", "answer")) ||
      (intent.id === "lead-reply" && has(p, "reply", "replies", "answer", "faster")))
    steps.push({ id: "rules-ai", kind: "ai", name: "Write it for me",
      fields: { text: "Write a polite, helpful reply using only the information I give you. Mark anything unsure for a human. Never promise a discount or refund.", aiTask: "reply" } });
  if (intent.waitBeforeHours)
    steps.push({ id: "rules-wait-before", kind: "wait",
      name: `Wait ${intent.waitBeforeHours / 24} day before sending`,
      fields: { amount: String(intent.waitBeforeHours) } });
  const customerStep = (name: string, message: string, subject: string): BlueprintStep =>
    intent.customerChannel === "whatsapp"
      ? { id: `rules-${name}`, kind: "whatsapp", name,
          fields: { recipientPhoneNumber: "{{customer_phone}}", textBody: message } }
      : { id: `rules-${name}`, kind: "email", name,
          fields: { fromEmail: "{{business_email}}", toEmail: "{{customer_email}}", subject, text: message } };
  const teamStep = (name: string, message: string): BlueprintStep =>
    intent.teamChannel === "slack"
      ? { id: `rules-${name}`, kind: "slack", name,
          fields: { channelId: "#team-alerts", text: message } }
      : { id: `rules-${name}`, kind: "telegram", name,
          fields: { chatId: "{{team_chat_id}}", text: message } };
  if (intent.recipient !== "team")
    steps.push(customerStep(intent.sendName, intent.message, intent.subject));
  if (intent.recipient !== "customer")
    steps.push(teamStep(
      intent.recipient === "both"
        ? (intent.teamChannel === "slack" ? "Alert my team on Slack" : "Alert my team on Telegram")
        : intent.sendName,
      intent.teamMessage ?? intent.message));
  if (has(p, "calendar") || (opts.output ?? "").toLowerCase().includes("calendar"))
    steps.push({ id: "rules-calendar", kind: "calendar", name: "Book it in calendar",
      fields: { summary: "{{need}}", start: "{{appointment_date}} {{appointment_time}}" } });
  if (has(p, "sheet", "spreadsheet") || (opts.output ?? "").toLowerCase().includes("sheet"))
    steps.push({ id: "rules-sheet", kind: "sheets", name: "Log it in a sheet",
      fields: { sheetNote: "Outcome log" } });
  /* A follow-up wait exists only when the owner asked for one. The
     word "remind" alone used to add a 48-hour wait and a generic
     nudge to every reminder flow. */
  const followUpAsked = /follow.?up|nudge|no reply|go(es)? quiet|remind (them|again|once more)|second message|chase again/.test(p) &&
    intent.id !== "quote-follow-up";
  if (followUpAsked) {
    const days = /after (\d+) days?/.exec(p);
    const hours = days ? Number(days[1]) * 24 : /tomorrow|next day/.test(p) ? 24 : 48;
    steps.push({ id: "rules-wait", kind: "wait",
      name: hours % 24 === 0 ? `Wait ${hours / 24} day${hours === 24 ? "" : "s"}` : `Wait ${hours} hours`,
      fields: { amount: String(hours) } });
    steps.push({ id: "rules-nudge-check", kind: "if",
      name: intent.recipient === "team" ? "Check: still not picked up?" : "Check: no reply yet?",
      fields: { conditionNote: intent.id === "invoice-reminder"
          ? "Only if the invoice is still unpaid, the customer has not replied, and they have not opted out"
          : "Only if this has not already been sorted, the customer has not replied, and they have not opted out",
        field: "replied", equals: "no" } });
    if (intent.recipient !== "team")
      steps.push(customerStep(intent.followUpName, intent.followUpMessage, intent.followUpSubject));
    if (intent.recipient !== "customer")
      steps.push(teamStep(intent.followUpName, intent.followUpMessage));
  }
  const name = problem.trim().replace(/\s+/g, " ").slice(0, 60) || "My workflow";
  return enforceBlueprintSafety({ name, steps });
}

/** Semantic checker for AI/model drafts: the draft must do what the
    typed request says (trigger, recipient, channel, message subject),
    not merely be structurally valid. Returns plain issues; empty
    means the draft matches. The rules draft is the baseline. */
export function describeIntentIssues(
  problem: string, draft: BlueprintDraft, opts: DescribeOpts = {},
): string[] {
  if (!problem.trim()) return [];
  const intent = detectIntent(problem, opts);
  const issues: string[] = [];
  const first = draft.steps[0];
  if (intent.id !== "custom" && first && first.kind !== intent.triggerKind)
    issues.push(`Trigger is wrong: this job starts with ${intent.triggerName.toLowerCase()} (${intent.triggerKind}), not ${first.kind}.`);
  const sends = draft.steps.filter((s) =>
    ["whatsapp", "email", "slack", "telegram"].includes(s.kind) &&
    !/fail/i.test(s.name));
  const customerSends = sends.filter((s) => s.kind === "whatsapp" || s.kind === "email");
  const teamSends = sends.filter((s) => s.kind === "slack" || s.kind === "telegram");
  if (intent.recipient === "team" && customerSends.length)
    issues.push("Recipient is wrong: this job alerts the team only; it must not message the customer.");
  if (intent.recipient === "customer" && !customerSends.length)
    issues.push("Recipient is wrong: this job messages the customer, but the draft has no WhatsApp or email send step.");
  if (intent.recipient !== "team" && customerSends.length &&
      !customerSends.some((s) => s.kind === intent.customerChannel))
    issues.push(`Channel is wrong: the customer message must go by ${intent.customerChannel === "whatsapp" ? "WhatsApp" : "email"}.`);
  if (intent.recipient !== "customer" && !teamSends.some((s) => s.kind === intent.teamChannel))
    issues.push(`Recipient is wrong: the team alert must go to ${intent.teamChannel === "slack" ? "Slack" : "Telegram"}.`);
  const relevant = intent.recipient === "team" ? teamSends : customerSends;
  const wording = relevant.map((s) =>
    `${s.name} ${s.fields.subject ?? ""} ${s.fields.textBody ?? s.fields.text ?? ""}`).join(" ");
  if (intent.id !== "custom" && relevant.length && !intent.keywords.test(wording))
    issues.push(`Message is wrong: the send step wording does not mention what this job is about (${intent.id.replace(/-/g, " ")}).`);
  if (intent.id !== "lead-reply" && intent.id !== "custom" &&
      /thanks for getting in touch/i.test(wording) && !intent.keywords.test(wording))
    issues.push("Message is wrong: a generic thanks-for-getting-in-touch reply does not do this job.");
  if (intent.id !== "invoice-reminder" &&
      draft.steps.some((s) => s.kind === "if" &&
        (s.fields.contains === "unpaid" || /still unpaid/i.test(s.name))))
    issues.push("Condition is wrong: this job does not check for an unpaid invoice.");
  return issues;
}

/** Known dashboard starter templates as real blueprint drafts, so a
    template added to My Flows can be tested/run by the hosted engine
    immediately instead of being a placeholder definition. */
export function templateDraft(template: string): BlueprintDraft {
  switch (template) {
    case "invoice-reminder":
      return rulesDraftFromProblem("Every morning remind customers about unpaid invoices by email and follow up if no reply");
    case "appointment-reminder":
      return rulesDraftFromProblem("Every morning remind tomorrow's bookings on WhatsApp");
    case "review-request":
      return rulesDraftFromProblem("Every day ask happy customers for a review on WhatsApp and follow up once");
    case "lead-follow-up":
    default:
      return rulesDraftFromProblem("When a new lead arrives, reply on WhatsApp and follow up if they go quiet");
  }
}

/** Any stored My Flows definition -> blueprint draft. Handles the
    blueprint shape, Describe-to-Build placeholders, starter templates
    and blank flows. Returns null only for unusable definitions. */
export function definitionToDraft(definition: string, fallbackName: string): BlueprintDraft | null {
  let parsed: unknown;
  try { parsed = JSON.parse(definition); } catch { return null; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const d = parsed as Record<string, unknown>;
  const version = typeof d.version === "number" ? d.version : 1;
  if (version > BLUEPRINT_SCHEMA_VERSION) return null; // newer schema: refuse, never guess
  if (d.kind === "describe" && typeof d.description === "string")
    return rulesDraftFromProblem(d.description);
  if (d.kind === "template" && typeof d.template === "string")
    return templateDraft(d.template);
  if (d.kind === "blank" || (Array.isArray(d.steps) && d.steps.length === 0))
    return enforceBlueprintSafety({ name: fallbackName || "My workflow", steps: [
      { id: "blank-start", kind: "manual", name: "Start when I press a button", fields: {} },
      { id: "blank-log", kind: "set", name: "Write down a value", fields: { fieldNote: "Add your steps in the builder" } },
    ] });
  const validated = validateBlueprintDraft(
    { name: typeof d.name === "string" && d.name.trim() ? d.name : fallbackName, steps: d.steps, connections: d.connections, agent: d.agent });
  return validated.ok ? enforceBlueprintSafety(validated.draft) : null;
}

function conditionFields(step: BlueprintStep): { field: string; equals?: string; contains?: string } {
  const f = step.fields;
  if (f.field) return { field: f.field, ...(f.equals !== undefined ? { equals: f.equals } : {}),
    ...(f.contains !== undefined ? { contains: f.contains } : {}) };
  const note = `${step.name} ${f.conditionNote ?? ""}`.toLowerCase();
  if (/unpaid|overdue|still due/.test(note)) return { field: "status", contains: "unpaid" };
  if (/no reply|not replied|gone quiet/.test(note)) return { field: "replied", equals: "no" };
  if (/paid/.test(note)) return { field: "status", contains: "paid" };
  return { field: "status", contains: "" };
}

export type CompiledBlueprint = {
  schemaVersion: number;
  engineProtocolVersion: number;
  workflow: RunnerWorkflow;
  graph: { nodes: { id: string; kind: string; name: string }[];
           edges: { fromId: string; toId: string; branch: string }[] };
};

/** Canonical versioned compiler (A-Z F): one blueprint schema for
    library, builder, importer, API and engine. Unsupported hosted
    steps fail before deployment with a plain message; they are
    never silently skipped or turned into a pretend log. */
export function compileBlueprint(
  draft: BlueprintDraft, opts: { id: string; spendCapCents?: number; paused?: boolean },
): CompiledBlueprint {
  const workflow = blueprintToRunnerWorkflow(draft, opts);
  const nodes = workflow.steps.map((step) => ({ id: step.id, kind: step.kind, name: step.name }));
  const edges = nodes.slice(1).map((node, i) => ({
    fromId: nodes[i]!.id, toId: node.id, branch: "main",
  }));
  return {
    schemaVersion: BLUEPRINT_SCHEMA_VERSION,
    engineProtocolVersion: ENGINE_PROTOCOL_VERSION,
    workflow, graph: { nodes, edges },
  };
}

/** Blueprint draft -> hosted-engine workflow. Deterministic mapping;
    the result always passes assertValidWorkflow or throws plainly.
    Code steps are unsupported by the hosted engine and fail
    compilation; calendar steps compile to the calendar connector;
    a failure-alert step becomes an owner alert. */
export function blueprintToRunnerWorkflow(
  draft: BlueprintDraft, opts: { id: string; spendCapCents?: number; paused?: boolean } ,
): RunnerWorkflow {
  const safe = enforceBlueprintSafety(draft);
  const steps: RunnerStep[] = [];
  let pendingAiTask: string | null = null;
  const withAiDraft = (message: string): string =>
    pendingAiTask && (pendingAiTask === "reply" || pendingAiTask === "draft") &&
      !/\{\{\s*(reply|draft|ai[._])/.test(message)
      ? `${message}\n\n{{${pendingAiTask}}}` : message;
  let trigger: TriggerKind = "webhook";
  let triggerNote = "When you press Run";
  safe.steps.forEach((s, stepIndex) => {
    const msg = s.fields.textBody ?? s.fields.text ?? s.fields.message ?? s.name;
    const isAlert = /fail/i.test(s.name) && ["slack", "telegram", "email"].includes(s.kind);
    switch (s.kind) {
      case "schedule":
        trigger = "schedule"; triggerNote = s.fields.scheduleNote ?? s.name; break;
      case "webhook":
        trigger = "webhook"; triggerNote = s.name; break;
      case "manual":
        trigger = "webhook"; triggerNote = "When you press Run"; break;
      case "whatsapp":
        steps.push({ id: s.id, name: s.name, kind: "send", connector: "whatsapp", action: "send", message: withAiDraft(msg) });
        pendingAiTask = null; break;
      case "email":
        if (isAlert) steps.push({ id: s.id, name: s.name, kind: "alert", message: msg });
        else { steps.push({ id: s.id, name: s.name, kind: "send", connector: "gmail", action: "send", message: withAiDraft(msg) }); pendingAiTask = null; }
        break;
      case "slack":
        if (isAlert) steps.push({ id: s.id, name: s.name, kind: "alert", message: msg });
        else steps.push({ id: s.id, name: s.name, kind: "send", connector: "slack", action: "post", message: msg });
        break;
      case "telegram":
        if (isAlert) steps.push({ id: s.id, name: s.name, kind: "alert", message: msg });
        else steps.push({ id: s.id, name: s.name, kind: "send", connector: "telegram", action: "send", message: msg });
        break;
      case "sheets": {
        /* Legacy safety log steps (auto-added before v0.6.1) and any
           log-only Sheets step without a real spreadsheet target are
           optional: they record in run history and are skipped as a
           connector call, clearly, instead of failing the run after
           a successful send. A Sheets step with a spreadsheet id is
           a real user step and still sends. */
        const optionalLog = s.id.startsWith("safety-sheets-") ||
          (!s.fields.spreadsheetId && /log|note of what happened/i.test(`${s.name} ${s.fields.sheetNote ?? ""}`));
        if (optionalLog)
          steps.push({ id: s.id, name: s.name, kind: "log",
            message: "Log saved in FlowCheck run history. Optional Google Sheets log skipped: no spreadsheet is connected for this step, and the run does not need one." });
        else
          steps.push({ id: s.id, name: s.name, kind: "send", connector: "sheets", action: "add-row",
            message: s.fields.sheetNote ? `Log: ${s.fields.sheetNote}` : msg });
        break;
      }
      case "http": {
        if (s.fields.url) {
          const problem = egressUrlProblem(s.fields.url);
          if (problem) throw new Error(`Step "${s.name}" cannot run: ${problem}`);
        }
        steps.push({ id: s.id, name: s.name, kind: "api", connector: "api", action: "call", message: msg }); break;
      }
      case "approval":
        steps.push({ id: s.id, name: s.name, kind: "approval" }); break;
      case "ai": {
        const task = ["classify", "draft", "reply"].includes(s.fields.aiTask ?? "")
          ? s.fields.aiTask as RunnerStep["aiTask"]
          : /sort|classif|categor/i.test(s.name) ? "classify" : "reply";
        /* Sensitive AI waits for approval itself only when no approval
           step follows before the send; otherwise that approval step
           is the single human check (no double approval). */
        const approvalFollows = safe.steps.slice(stepIndex + 1)
          .some((x) => x.kind === "approval");
        pendingAiTask = task ?? null;
        steps.push({ id: s.id, name: s.name, kind: "ai", aiTask: task,
          sensitive: !approvalFollows, message: s.fields.text });
        break;
      }
      case "wait":
        steps.push({ id: s.id, name: s.name, kind: "delay",
          delayMs: Math.round((Number(s.fields.amount) || 24) * 3600_000) }); break;
      case "loop":
        steps.push({ id: s.id, name: s.name, kind: "loop", itemsField: s.fields.itemsField || "items" }); break;
      case "if":
        steps.push({ id: s.id, name: s.name, kind: "condition", ...conditionFields(s) }); break;
      case "fetch":
        steps.push({ id: s.id, name: s.name, kind: "log",
          message: `Records ready: ${s.fields.sourceNote ?? s.name}` }); break;
      case "set":
        steps.push({ id: s.id, name: s.name, kind: "log",
          message: `Context prepared: ${s.fields.fieldNote ?? s.name}` }); break;
      case "merge":
        steps.push({ id: s.id, name: s.name, kind: "log",
          message: "Lists combined for the steps after this." }); break;
      case "code":
        throw new Error(`Step "${s.name}" is a code step. The hosted engine does not run custom code, so this flow cannot be deployed until that step is replaced with a ready-made step.`);
      case "calendar": {
        /* Calendar connector (mock in tests, Google Calendar when
           connected live). Summary/start placeholders become the
           run-data fields the user fills in. */
        const summary = s.fields.summary?.trim() || s.name;
        const rawStart = s.fields.start?.trim() ?? "";
        const start = rawStart.includes("{{") ? rawStart
          : "{{appointment_date}} {{appointment_time}}";
        steps.push({ id: s.id, name: s.name, kind: "send", connector: "calendar",
          action: "create-event", message: `${summary} | ${start}` }); break;
      }
      default:
        throw new Error(`Step "${s.name}" kind "${s.kind}" is not supported by the hosted engine. Replace it before deploying; nothing was silently skipped.`);
    }
  });
  if (!steps.length) steps.push({ id: "log-1", name: "Log the run", kind: "log", message: "Sample run finished." });
  return assertValidWorkflow({
    id: opts.id.replace(/:/g, "-"),
    name: safe.name || "My workflow",
    trigger, triggerNote,
    steps,
    spendCapCents: opts.spendCapCents ?? 100,
    paused: opts.paused ?? false,
  });
}

/** Sample event for test runs: every placeholder the blueprint and
    rules builder use is filled, so a sample test shows the real step
    order instead of blocking on missing fields. Clearly sample data. */
export const SAMPLE_EVENT: Record<string, unknown> = {
  name: "Sam", customer_name: "Sam",
  email: "sam@example.com", customer_email: "sam@example.com",
  phone: "+15550000000", customer_phone: "+15550000000",
  business_email: "hello@yourbusiness.example",
  need: "a quote", status: "unpaid", replied: "no",
  invoice: "INV-1042", amount: "$240",
  subject: "Sample enquiry", message: "Hi, can you help with a quote?",
  /* Time/date and other fields templates commonly use, so a sample
     test never blocks on {{time}} (v0.6.1 QA). Clearly sample. */
  time: "10:30 AM", date: "Monday 5 January 2026",
  appointment_time: "10:30 AM", appointment_date: "Monday 5 January 2026",
  due_date: "Friday 9 January 2026", service: "Sample service",
  location: "Sample Business, 12 Main Street",
  business_name: "Sample Business", order_id: "SAMPLE-1001",
  link: "https://example.com/sample", booking_link: "https://example.com/book",
  payment_link: "https://example.com/pay", review_link: "https://example.com/review",
  offer: "20% off your next visit this month",
  address: "12 Main Street", city: "Sample City", company: "Sample Company",
  product: "Sample product", quantity: "1", total: "$120", price: "$120",
  agent_name: "Sam Sample", staff_name: "Sam Sample", doctor_name: "Dr Sample",
  items: [
    { name: "Sam", customer_name: "Sam", email: "sam@example.com", customer_email: "sam@example.com",
      phone: "+15550000000", customer_phone: "+15550000000", status: "unpaid", replied: "no", invoice: "INV-1042",
      time: "10:30 AM", date: "Monday 5 January 2026", service: "Sample service" },
    { name: "Jo", customer_name: "Jo", email: "jo@example.com", customer_email: "jo@example.com",
      phone: "+15550000001", customer_phone: "+15550000001", status: "unpaid", replied: "no", invoice: "INV-1043",
      time: "2:00 PM", date: "Tuesday 6 January 2026", service: "Sample repair" },
  ],
};

/* Fields a real run needs from the user: every {{placeholder}} in the
   compiled steps (send/log/alert/condition), minus fields FlowCheck
   fills itself. Drives the dashboard run-data form and the server
   missing-data refusal, so a real run never starts half-filled. */
const SELF_FILLED_FIELDS = new Set(["business_email"]);
export function requiredRunFields(draft: BlueprintDraft): string[] {
  const compiled = compileBlueprint(draft, { id: "run-preview" }).workflow;
  const fields: string[] = [];
  const add = (field: string) => {
    const top = field.split(".")[0];
    if (top && !SELF_FILLED_FIELDS.has(top) && !fields.includes(top)) fields.push(top);
  };
  for (const step of compiled.steps) {
    for (const m of (step.message ?? "").matchAll(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g)) add(m[1] ?? "");
    if (step.kind === "condition" && step.field) add(step.field);
    if (step.kind === "send" && (step.connector === "whatsapp" || step.connector === "telegram"))
      add("customer_phone");
    if (step.kind === "send" && step.connector === "gmail") add("customer_email");
  }
  return fields;
}

export function missingRunFields(
  draft: BlueprintDraft, event: Record<string, unknown>,
): string[] {
  const has = (field: string): boolean => {
    const v = event[field];
    if (v !== undefined && v !== null && String(v).trim() !== "") return true;
    /* A list run fills fields per row. */
    const items = event.items;
    return Array.isArray(items) && items.length > 0 && items.every((row) =>
      row && typeof row === "object" &&
      (row as Record<string, unknown>)[field] !== undefined &&
      String((row as Record<string, unknown>)[field]).trim() !== "");
  };
  return requiredRunFields(draft).filter((f) => !has(f));
}
