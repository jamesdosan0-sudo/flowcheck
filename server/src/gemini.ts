/* FlowCheck optional Gemini integration (free tier, server-side only).

   Yes, FlowCheck can use the free Gemini API to make logic easier:
   plain words -> structured flow, logic/condition/branch/loop
   suggestions, explain a flow, fix errors in plain English,
   classify/draft/reply (always behind human approval), and setup
   questions. It is OPTIONAL and OFF by default:

   - The key lives only on the server: GEMINI_API_KEY in the server
     environment, or a workspace's own key (BYOK) encrypted in the
     credential vault. A key is never sent to, stored in, or used by
     the browser. There is no browser-side Gemini call anywhere.
   - A workspace must opt in, and must separately acknowledge the
     free-tier privacy terms, before any content is sent. Free-tier
     (unpaid) Gemini content may be used by Google to improve its
     products and may be read by human reviewers, so FlowCheck warns
     about that in the UI, redacts secrets (always) and personal data
     (by default), and never sends credentials. Customer-sensitive
     content is not sent unless the workspace opted in.
   - Deterministic rules are the source of truth. Every AI flow
     proposal is validated by validateBlueprintDraft and passed
     through enforceBlueprintSafety; invalid output gets one repair
     retry, then the rules builder takes over. AI cannot bypass
     approval, tenant isolation, plan limits or quotas: those are
     enforced by the caller (workspace API) before/after this module.
   - Quotas per workspace/plan, an in-memory cache, a timeout, and
     429/error fallback to rules/templates keep the free tier safe:
     when Gemini is busy or absent, FlowCheck still works.
   - Model is env-configurable (GEMINI_MODEL) but restricted to free
     Flash / Flash-Lite / Gemma model ids, so a typo cannot quietly
     switch the product to a paid model.

   No real key is bundled and no live Gemini call is claimed in this
   build: tests use a fake fetch. */

import {
  describeIntentIssues, enforceBlueprintSafety, rulesDraftFromProblem,
  validateBlueprintDraft,
  type BlueprintDraft,
} from "./flowConvert.js";
import { mockAi, redactSecrets } from "./runner.js";

export const GEMINI_TASKS = [
  "build_flow", "suggest_logic", "explain_flow", "fix_error",
  "classify", "draft", "reply", "setup_questions",
] as const;
export type GeminiTask = (typeof GEMINI_TASKS)[number];

export const GEMINI_MODEL_OPTIONS = [
  { id: "gemini-flash-lite-latest", label: "Gemini Flash-Lite (free, highest quota)" },
  { id: "gemini-flash-latest", label: "Gemini Flash (free, stronger logic)" },
  { id: "gemma-3-27b-it", label: "Gemma (free, open model)" },
] as const;

export const DEFAULT_GEMINI_MODEL = "gemini-flash-lite-latest";

/** Free Flash / Flash-Lite / Gemma ids only. Pro and other paid or
    unknown models are refused so the free-tier promise holds. */
export function isAllowedGeminiModel(model: string): boolean {
  const m = model.trim().toLowerCase();
  return m === "gemini-flash-latest" || m === "gemini-flash-lite-latest" ||
    /^gemini-\d+(\.\d+)?-flash(-lite)?(-preview)?$/.test(m) ||
    /^gemma-[a-z0-9][a-z0-9.-]*$/.test(m);
}

export type GeminiConfig = {
  /** Server-side only. Never serialise this object to a client. */
  apiKey: string;
  model: string;
  timeoutMs: number;
  cacheTtlMs: number;
  maxOutputTokens: number;
};

function positiveInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= min && n <= max ? Math.floor(n) : fallback;
}

/** Read Gemini config from the server environment. An invalid model
    falls back to the default free model rather than failing the
    whole product, and is reported by geminiPublicStatus. */
const serverEnv = (): Record<string, string | undefined> =>
  (globalThis as { process?: { env?: Record<string, string | undefined> } })
    .process?.env ?? {};

export function geminiConfigFromEnv(
  env: Record<string, string | undefined> = serverEnv(),
): GeminiConfig {
  const model = (env.GEMINI_MODEL ?? "").trim().toLowerCase();
  return {
    apiKey: (env.GEMINI_API_KEY ?? "").trim(),
    model: model && isAllowedGeminiModel(model) ? model : DEFAULT_GEMINI_MODEL,
    timeoutMs: positiveInt(env.GEMINI_TIMEOUT_MS, 20_000, 1_000, 120_000),
    cacheTtlMs: positiveInt(env.GEMINI_CACHE_TTL_MS, 600_000, 0, 86_400_000),
    maxOutputTokens: positiveInt(env.GEMINI_MAX_OUTPUT_TOKENS, 4096, 256, 32768),
  };
}

/** What the UI may know: whether a server key exists and which model
    would be used. Never the key itself. */
export function geminiPublicStatus(env: Record<string, string | undefined> = serverEnv()) {
  const config = geminiConfigFromEnv(env);
  const requested = (env.GEMINI_MODEL ?? "").trim().toLowerCase();
  return {
    serverKeyConfigured: config.apiKey.length > 0,
    model: config.model,
    modelOptions: GEMINI_MODEL_OPTIONS.map((o) => ({ ...o })),
    ...(requested && !isAllowedGeminiModel(requested)
      ? { modelWarning: `GEMINI_MODEL "${requested}" is not a free Flash, Flash-Lite or Gemma model, so ${config.model} is used instead.` }
      : {}),
    privacyWarning:
      "Free-tier Gemini: Google may use content sent to the unpaid Gemini API to improve its products, and human reviewers may read it. " +
      "FlowCheck only sends content after you opt in, always removes secrets, removes personal details by default, and never sends credentials. " +
      "Do not send sensitive customer information on the free tier.",
  };
}

/* AI quotas per workspace plan (requests). Enforced by the workspace
   API against the ai_usage table; cached and rules-fallback answers
   are metered too but do not consume Gemini quota. */
export const AI_PLAN_LIMITS: Record<string, { daily: number; monthly: number }> = {
  free: { daily: 20, monthly: 200 },
  pro: { daily: 200, monthly: 3000 },
  lifetime: { daily: 200, monthly: 3000 },
  agency: { daily: 1000, monthly: 15000 },
};
export const aiLimitsForPlan = (plan: string) => AI_PLAN_LIMITS[plan] ?? AI_PLAN_LIMITS.free!;

/** Remove secrets (always) and personal data (default) before any
    text leaves FlowCheck for Gemini. Placeholders like
    {{customer_name}} are kept: they are not personal data. */
export function redactForAi(text: string, opts: { redactPii?: boolean } = {}): string {
  let out = redactSecrets(text);
  if (opts.redactPii !== false) {
    out = out
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email removed]")
      /* Card-like digit runs and phone-like numbers. Short numbers
         (amounts, hours, counts) are left alone. */
      .replace(/\b(?:\d[ -]?){13,19}\b/g, "[number removed]")
      .replace(/\+\d[\d\s()-]{7,}\d/g, "[phone removed]")
      .replace(/\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/g, "[phone removed]")
      /* Overnight QA 25 Dec: SSN, IBAN and "password is ..." were
         sent to the AI helper unredacted. */
      .replace(/\b\d{3}-\d{2}-\d{4}\b/g, "[id removed]")
      .replace(/\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,3})?\b/g, "[iban removed]")
      .replace(/\b(password|passwd|pwd)\s+(is|:)\s+\S{4,}/gi, "$1 [removed]");
  }
  return out;
}

export type AiUsage = { promptTokens: number; outputTokens: number; totalTokens: number; requests: number };
export type AiResult<T = unknown> = {
  ok: true;
  task: GeminiTask;
  /** gemini = model answered; rules = deterministic fallback. */
  source: "gemini" | "rules";
  model: string | null;
  cached: boolean;
  usage: AiUsage;
  data: T;
  message: string;
  fallbackReason?: string;
};

const noUsage = (): AiUsage => ({ promptTokens: 0, outputTokens: 0, totalTokens: 0, requests: 0 });

/* --- Deterministic rules fallback for every task --- */

export function explainDraft(draft: BlueprintDraft): string {
  const lines = draft.steps.map((s, i) => {
    const plain: Record<string, string> = {
      manual: "starts when you press Run", schedule: "starts on a schedule",
      webhook: "starts when another app sends news", fetch: "gets the customer/record list",
      if: "checks a condition before continuing", approval: "waits for a person to approve",
      ai: "asks AI to write or decide (a person approves sensitive output)",
      whatsapp: "sends a WhatsApp message", email: "sends an email",
      slack: "sends a team message", telegram: "sends a Telegram message",
      sheets: "saves a note/log row", calendar: "adds a calendar event",
      wait: "waits before the next step", loop: "repeats for each person/item",
      http: "calls another app", merge: "combines two lists", set: "writes down a value",
      code: "a code step (not run by the hosted engine)",
    };
    return `${i + 1}. ${s.name} — ${plain[s.kind] ?? s.kind}.`;
  });
  return `"${draft.name}" in plain English:\n${lines.join("\n")}\n` +
    "Safety: nothing sends to a customer before approval, every run is logged, and you are alerted if sending fails.";
}

export function suggestLogic(draft: BlueprintDraft): string[] {
  const kinds = draft.steps.map((s) => s.kind);
  const out: string[] = [];
  if (!kinds.includes("if"))
    out.push("Add a condition (Check before sending): only continue if the customer has not already been sent this, has not replied, and has not opted out. Yes continues to the send; no skips to the log.");
  if (kinds.includes("fetch") && !kinds.includes("loop"))
    out.push("Add a loop (Repeat for each person) after Get the records, batch size 10, so each person gets their own message and already-sent people are skipped on retry.");
  if (!kinds.includes("approval"))
    out.push("Add human approval before the first customer message. Approved continues to the send; rejected skips the send and goes to the log.");
  if (kinds.includes("ai") && !kinds.includes("approval"))
    out.push("AI output is sensitive by default: keep an approval step after the AI step so a person checks every draft before it sends.");
  if (!kinds.includes("wait"))
    out.push("Add a wait + no-reply branch: wait 2 days, check \"no reply yet?\", then send one gentle nudge. Stop after one nudge.");
  if (!draft.steps.some((s) => /fail/i.test(s.name)))
    out.push("Add a failure alert (Alert me if it fails) on the error branch of each send, so a broken connection tells you plainly instead of failing silently.");
  if (!kinds.includes("sheets") && !kinds.includes("set"))
    out.push("Add a log step (Save a note of what happened) so every run leaves a record in FlowCheck run history. Google Sheets logging is optional.");
  if (!out.length)
    out.push("Logic looks complete: condition, approval, loop/wait handling, log and failure alert are all present. Test with sample data, then run a test to yourself.");
  return out;
}

export function fixErrorPlain(error: string): string {
  const e = error.toLowerCase();
  if (/429|rate.?limit|quota|resource_exhausted/.test(e))
    return "The AI service is busy or the free quota is used up for now. Nothing was sent. FlowCheck falls back to its built-in rules; try Gemini again later or add your own free Gemini key in AI settings.";
  if (/401|403|api key|permission|unauthori[sz]ed/.test(e))
    return "The Gemini key was refused. Check the key in AI settings (or GEMINI_API_KEY on the server), make sure it is a Gemini API key from Google AI Studio, then save it again. The key is stored encrypted and never shown.";
  if (/timeout|timed out|deadline/.test(e))
    return "Gemini did not reply in time, so FlowCheck used its built-in rules instead. Nothing was sent to a customer. Try again, or pick the Flash-Lite model for faster replies.";
  if (/unknown outcome|may have sent|reconcile/.test(e))
    return "We could not confirm whether a message sent. Check the app's sent history first, then reconcile the run as sent or not sent. FlowCheck will not resend it blindly.";
  if (/missing|blank|empty/.test(e))
    return "A message was missing a value (like a name or invoice number), so nothing sent. Fill in the missing field in the step, test with sample data, then run again.";
  if (/not connected|credential|connect/.test(e))
    return "That app is not connected yet. Open Integrations, connect your own account (the credential is encrypted in the vault), run a sample test, then enable the flow.";
  if (/spend cap|limit/.test(e))
    return "A plan or spend limit was reached, so the flow stopped safely before spending more. Check your plan limits in My Flows, or wait for the next period.";
  return "Something failed, and the run history shows the exact step. Fix that step, test with sample data, then run the same event again: steps already sent will not send again.";
}

export function setupQuestions(draft: BlueprintDraft): string[] {
  const kinds = new Set(draft.steps.map((s) => s.kind));
  const out: string[] = [];
  if (kinds.has("whatsapp")) out.push("Which WhatsApp business number sends these messages, and are customers inside the 24-hour reply window or do you need an approved template?");
  if (kinds.has("email")) out.push("Which mailbox sends this email, and what name should customers see as the sender?");
  if (kinds.has("fetch")) out.push("Where does the customer/record list live (sheet, booking system, shop), and how do we know each person gave permission to be messaged?");
  if (kinds.has("schedule")) out.push("What exact time and timezone should this run?");
  if (kinds.has("webhook")) out.push("Which app sends the starting news, and does it need a secret/authentication header?");
  if (kinds.has("approval")) out.push("Who approves before sending, and how quickly must they respond?");
  if (kinds.has("ai")) out.push("What prices, opening hours or facts may the AI use, and what must it never promise (discounts, refunds, medical/legal advice)?");
  if (kinds.has("sheets")) out.push("Which spreadsheet/log should results be saved to?");
  if (!out.length) out.push("Who is this for, when should it start, and who approves the first real send?");
  out.push("Have you run a sample test and one test to yourself before enabling it for customers?");
  return out;
}

export type AiInput = {
  problem?: string;
  draft?: BlueprintDraft;
  error?: string;
  message?: string;
  industry?: string;
  apps?: string[];
  output?: string;
};

/** Rules answer for a task. Always available, no key, no network. */
export function rulesAnswer(task: GeminiTask, input: AiInput): unknown {
  switch (task) {
    case "build_flow":
      return { draft: rulesDraftFromProblem(input.problem ?? input.message ?? "Follow up new enquiries",
        { industry: input.industry, apps: input.apps, output: input.output }),
        setupQuestions: [] as string[], logicNotes: [] as string[] };
    case "suggest_logic":
      return { suggestions: suggestLogic(input.draft ?? rulesDraftFromProblem(input.problem ?? "")) };
    case "explain_flow":
      return { explanation: explainDraft(input.draft ?? rulesDraftFromProblem(input.problem ?? "")) };
    case "fix_error":
      return { fix: fixErrorPlain(input.error ?? input.message ?? "") };
    case "classify":
      return { category: mockAi("classify", input.message ?? input.problem ?? ""), needsApproval: true };
    case "draft":
      return { text: mockAi("draft", input.message ?? input.problem ?? ""), needsApproval: true };
    case "reply":
      return { text: mockAi("reply", input.message ?? input.problem ?? ""), needsApproval: true };
    case "setup_questions":
      return { questions: setupQuestions(input.draft ?? rulesDraftFromProblem(input.problem ?? "")) };
  }
}

/* --- Gemini structured-output schemas (REST responseSchema dialect) --- */

const str = { type: "STRING" } as const;
const strList = { type: "ARRAY", items: str } as const;
const FLOW_SCHEMA = {
  type: "OBJECT",
  properties: {
    name: str,
    steps: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          id: str, kind: str, name: str,
          fields: { type: "OBJECT", additionalProperties: str },
        },
        required: ["id", "kind", "name", "fields"],
      },
    },
    setupQuestions: strList,
    logicNotes: strList,
  },
  required: ["name", "steps"],
} as const;

function schemaFor(task: GeminiTask): unknown {
  switch (task) {
    case "build_flow": return FLOW_SCHEMA;
    case "suggest_logic":
      return { type: "OBJECT", properties: { suggestions: strList }, required: ["suggestions"] };
    case "explain_flow":
      return { type: "OBJECT", properties: { explanation: str }, required: ["explanation"] };
    case "fix_error":
      return { type: "OBJECT", properties: { fix: str }, required: ["fix"] };
    case "classify":
      return { type: "OBJECT", properties: { category: str }, required: ["category"] };
    case "draft": case "reply":
      return { type: "OBJECT", properties: { text: str }, required: ["text"] };
    case "setup_questions":
      return { type: "OBJECT", properties: { questions: strList }, required: ["questions"] };
  }
}

const SYSTEM_RULES = [
  "You are the FlowCheck logic helper for small businesses. Reply with JSON only, matching the schema.",
  "Plain English, short steps, no code, no API keys, no passwords, no invented prices or facts.",
  "A flow starts with manual, schedule or webhook. Allowed step kinds: manual, schedule, webhook, fetch, if, approval, ai, whatsapp, email, slack, telegram, sheets, calendar, wait, loop, merge, set.",
  "Always include: a condition check before sending where it makes sense, human approval before the first customer message, a set log step named 'Save a note of what happened' (run history log, never a forced Google Sheets step), and a slack step named 'Alert me if it fails'.",
  "Message wording uses placeholders like {{customer_name}}. AI-drafted customer text always needs human approval.",
  "Never suggest removing approval, safety checks, consent wording or duplicate-send checks.",
].join(" ");

function promptFor(task: GeminiTask, input: AiInput, redactPii: boolean): string {
  const clean = (v: unknown, max = 4000) =>
    redactForAi(typeof v === "string" ? v : JSON.stringify(v ?? ""), { redactPii }).slice(0, max);
  switch (task) {
    case "build_flow":
      return `${SYSTEM_RULES}\nBuild a workflow for this job: ${clean(input.problem ?? input.message)}` +
        (input.industry ? `\nIndustry: ${clean(input.industry, 120)}` : "") +
        (input.apps?.length ? `\nApps they use: ${clean(input.apps.join(", "), 300)}` : "") +
        (input.output ? `\nWanted outcome: ${clean(input.output, 300)}` : "") +
        "\nStep fields: whatsapp needs recipientPhoneNumber and textBody; email needs fromEmail, toEmail, subject, text; " +
        "if needs conditionNote (and field/equals/contains when known); wait needs amount (hours); loop needs batchSize; " +
        "ai needs text and aiTask (classify, draft or reply); fetch needs sourceNote; schedule needs scheduleNote; webhook needs path.";
    case "suggest_logic":
      return `${SYSTEM_RULES}\nSuggest logic improvements (conditions, branches, loops, waits, approval, failure handling) for this flow:\n${clean(input.draft ?? input.problem, 8000)}`;
    case "explain_flow":
      return `${SYSTEM_RULES}\nExplain this flow in plain English for a non-technical owner:\n${clean(input.draft ?? input.problem, 8000)}`;
    case "fix_error":
      return `${SYSTEM_RULES}\nExplain this error in plain English and give the safest fix:\n${clean(input.error ?? input.message)}`;
    case "classify":
      return `${SYSTEM_RULES}\nClassify this customer message as one of: sales, billing, complaint, urgent, general.\nMessage: ${clean(input.message ?? input.problem)}`;
    case "draft":
      return `${SYSTEM_RULES}\nDraft a short, polite business message for this request. A human will approve it before sending.\nRequest: ${clean(input.message ?? input.problem)}`;
    case "reply":
      return `${SYSTEM_RULES}\nDraft a polite reply to this customer message. Use only facts given; mark anything unsure for a human. A human will approve it before sending.\nMessage: ${clean(input.message ?? input.problem)}`;
    case "setup_questions":
      return `${SYSTEM_RULES}\nList the setup questions to ask before this flow goes live:\n${clean(input.draft ?? input.problem, 8000)}`;
  }
}

/** Validate/normalise a parsed Gemini answer. Returns null when the
    answer is unusable, which triggers the repair retry / fallback. */
export function validateAiAnswer(task: GeminiTask, value: unknown, input: AiInput = {}): { data: unknown } | { errors: string[] } {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return { errors: ["Answer was not a JSON object."] };
  const v = value as Record<string, unknown>;
  const list = (x: unknown): string[] | null =>
    Array.isArray(x) && x.every((i) => typeof i === "string")
      ? x.slice(0, 20).map((i) => redactSecrets(i.slice(0, 1000))) : null;
  const text = (x: unknown): string | null =>
    typeof x === "string" && x.trim() ? redactSecrets(x.trim().slice(0, 8000)) : null;
  switch (task) {
    case "build_flow": {
      const validated = validateBlueprintDraft(
        { name: v.name, steps: v.steps, connections: v.connections }, { ai: true, maxSteps: 50 });
      if (!validated.ok) return { errors: validated.errors };
      const safeDraft = enforceBlueprintSafety(validated.draft);
      const intentIssues = describeIntentIssues(
        input.problem ?? input.message ?? "", safeDraft,
        { industry: input.industry, apps: input.apps, output: input.output });
      if (intentIssues.length) return { errors: intentIssues };
      return { data: {
        draft: safeDraft,
        setupQuestions: list(v.setupQuestions) ?? [],
        logicNotes: list(v.logicNotes) ?? [],
      } };
    }
    case "suggest_logic": {
      const suggestions = list(v.suggestions);
      return suggestions?.length ? { data: { suggestions } } : { errors: ["suggestions must be a list of text."] };
    }
    case "explain_flow": {
      const explanation = text(v.explanation);
      return explanation ? { data: { explanation } } : { errors: ["explanation must be text."] };
    }
    case "fix_error": {
      const fix = text(v.fix);
      return fix ? { data: { fix } } : { errors: ["fix must be text."] };
    }
    case "classify": {
      const category = text(v.category)?.toLowerCase();
      return category && ["sales", "billing", "complaint", "urgent", "general"].includes(category)
        ? { data: { category, needsApproval: true } }
        : { errors: ["category must be sales, billing, complaint, urgent or general."] };
    }
    case "draft": case "reply": {
      const t = text(v.text);
      return t ? { data: { text: t, needsApproval: true } } : { errors: ["text must be the drafted message."] };
    }
    case "setup_questions": {
      const questions = list(v.questions);
      return questions?.length ? { data: { questions } } : { errors: ["questions must be a list of text."] };
    }
  }
}

/* --- Cache (per tenant, in-memory; never shared across workspaces) --- */

const cache = new Map<string, { at: number; result: AiResult }>();
function cacheKey(tenantId: string, task: GeminiTask, model: string, prompt: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  const s = `${tenantId}\n${task}\n${model}\n${prompt}`;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  return `${(h2 >>> 0).toString(16)}${(h1 >>> 0).toString(16)}`;
}
export function clearAiCache(): void { cache.clear(); }

export type GeminiCallOptions = {
  tenantId: string;
  task: GeminiTask;
  input: AiInput;
  /** Workspace opt-in + free-tier acknowledgement, checked by caller
      and re-checked here: without both, no content leaves FlowCheck. */
  optIn: boolean;
  freeTierAcknowledged: boolean;
  redactPii?: boolean;
  /** BYOK key decrypted from the vault, or the server env key. */
  apiKey?: string;
  model?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  cacheTtlMs?: number;
  maxOutputTokens?: number;
  now?: () => number;
};

function rulesResult(task: GeminiTask, input: AiInput, reason: string): AiResult {
  return {
    ok: true, task, source: "rules", model: null, cached: false,
    usage: noUsage(), data: rulesAnswer(task, input),
    message: reason, fallbackReason: reason,
  };
}

async function geminiRequest(
  config: GeminiConfig, task: GeminiTask, prompt: string, fetchFn: typeof fetch,
): Promise<{ text: string; usage: AiUsage } | { error: string; status: number }> {
  let res: Response;
  try {
    res = await fetchFn(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:generateContent`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": config.apiKey },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema: schemaFor(task),
            maxOutputTokens: config.maxOutputTokens,
            temperature: 0.2,
          },
        }),
        signal: AbortSignal.timeout(config.timeoutMs),
      });
  } catch (e) {
    const name = e instanceof Error ? e.name : "";
    return { error: name === "TimeoutError" || name === "AbortError" ? "timeout" : "network", status: 0 };
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) return { error: `gemini_${res.status}`, status: res.status };
  const candidates = data.candidates as { content?: { parts?: { text?: string }[] } }[] | undefined;
  const text = candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  const usageRaw = (data.usageMetadata ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return {
    text,
    usage: {
      promptTokens: num(usageRaw.promptTokenCount),
      outputTokens: num(usageRaw.candidatesTokenCount),
      totalTokens: num(usageRaw.totalTokenCount),
      requests: 1,
    },
  };
}

/** One AI assist call with every guard: opt-in, redaction, cache,
    timeout, structured-schema validation, one repair retry, and
    rules fallback on 429/errors/invalid output. Quota and tenant
    authorisation are the caller's job (workspace API). */
export async function aiAssist(opts: GeminiCallOptions): Promise<AiResult> {
  const { task, input } = opts;
  if (!opts.optIn || !opts.freeTierAcknowledged)
    return rulesResult(task, input,
      "Gemini is off for this workspace, so FlowCheck used its built-in rules. Turn on the AI helper and accept the free-tier privacy note in AI settings to use Gemini.");
  const envConfig = geminiConfigFromEnv();
  const config: GeminiConfig = {
    apiKey: (opts.apiKey ?? envConfig.apiKey).trim(),
    model: opts.model && isAllowedGeminiModel(opts.model) ? opts.model.toLowerCase() : envConfig.model,
    timeoutMs: opts.timeoutMs ?? envConfig.timeoutMs,
    cacheTtlMs: opts.cacheTtlMs ?? envConfig.cacheTtlMs,
    maxOutputTokens: opts.maxOutputTokens ?? envConfig.maxOutputTokens,
  };
  if (!config.apiKey)
    return rulesResult(task, input,
      "No Gemini key is configured on the server or in this workspace, so FlowCheck used its built-in rules. Add a free Gemini key in AI settings, or set GEMINI_API_KEY on the server.");

  const redactPii = opts.redactPii !== false;
  const prompt = promptFor(task, input, redactPii);
  const now = opts.now ?? Date.now;
  const key = cacheKey(opts.tenantId, task, config.model, prompt);
  if (config.cacheTtlMs > 0) {
    const hit = cache.get(key);
    if (hit && now() - hit.at < config.cacheTtlMs)
      return { ...hit.result, cached: true, usage: { ...hit.result.usage, requests: 0 } };
    if (hit) cache.delete(key);
  }

  const fetchFn = opts.fetchFn ?? fetch;
  const usage = noUsage();
  let lastErrors: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const attemptPrompt = attempt === 0 ? prompt
      : `${prompt}\n\nYour previous answer was rejected by the FlowCheck validator: ${lastErrors.join(" ")} ` +
        "Return corrected JSON only, matching the schema exactly.";
    const res = await geminiRequest(config, task, attemptPrompt, fetchFn);
    if ("error" in res) {
      const reason = res.status === 429
        ? "Gemini free quota/rate limit reached (429), so FlowCheck used its built-in rules. Nothing was lost; try again later."
        : res.error === "timeout"
          ? "Gemini did not reply in time, so FlowCheck used its built-in rules."
          : res.status === 401 || res.status === 403
            ? "The Gemini key was refused, so FlowCheck used its built-in rules. Check the key in AI settings."
            : "Gemini could not be reached, so FlowCheck used its built-in rules.";
      const fallback = rulesResult(task, input, reason);
      fallback.usage = usage;
      return fallback;
    }
    usage.promptTokens += res.usage.promptTokens;
    usage.outputTokens += res.usage.outputTokens;
    usage.totalTokens += res.usage.totalTokens;
    usage.requests += res.usage.requests;
    let parsed: unknown;
    try { parsed = JSON.parse(res.text); }
    catch { lastErrors = ["Answer was not valid JSON."]; continue; }
    const validated = validateAiAnswer(task, parsed, input);
    if ("data" in validated) {
      const result: AiResult = {
        ok: true, task, source: "gemini", model: config.model, cached: false,
        usage, data: validated.data,
        message: task === "draft" || task === "reply" || task === "classify"
          ? "Gemini drafted this. A person must approve it before anything sends."
          : "Gemini suggested this; FlowCheck checked it with its own validator and safety steps.",
      };
      if (config.cacheTtlMs > 0) {
        if (cache.size > 500) cache.clear();
        cache.set(key, { at: now(), result });
      }
      return result;
    }
    lastErrors = validated.errors;
  }
  const fallback = rulesResult(task, input,
    `Gemini's answer did not pass FlowCheck's checker (${lastErrors.join(" ")}), so FlowCheck used its built-in rules instead.`);
  fallback.usage = usage;
  return fallback;
}
