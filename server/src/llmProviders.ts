/* Provider matrix: connect (almost) every LLM family to FlowCheck.

   One catalog drives the UI matrix, BYOK credential storage, the
   test call, workflow creation and fallback order. Most hosted
   providers speak the OpenAI-compatible chat format; Anthropic and
   Cohere get native adapters; Gemini reuses its OpenAI-compatible
   endpoint here (the dedicated free-tier Gemini helper with quotas
   and privacy acknowledgement stays in gemini.ts); Ollama and
   LM Studio run on the user's own machine, so the browser talks to
   them directly and FlowCheck's server never dials a user's
   localhost (SSRF) unless a self-hosted operator explicitly opts in
   with FC_ALLOW_LOCAL_LLM=1.

   Honest labels: "free" means a real free path exists today (local
   models, Gemini free tier, some OpenRouter free models). Others are
   BYOK: the workspace brings its own key and pays that provider
   directly; FlowCheck never resells model usage and never invents a
   price. Model names are suggestions the user can edit, because
   providers rename models often; the test call proves the chosen
   model answers before anything depends on it. */

import { egressUrlProblem } from "./launchSafety.js";
import { redactSecrets } from "./runner.js";
import { creationPromptPack, extractJsonObject, repairPrompt } from "./llmExport.js";
import {
  describeIntentIssues, enforceBlueprintSafety, rulesDraftFromProblem,
  validateBlueprintDraft,
  type BlueprintDraft,
} from "./flowConvert.js";
import { redactForAi } from "./gemini.js";

export type LlmProviderKind = "openai-compatible" | "anthropic" | "cohere" | "local";
export type LlmCostLabel = "free" | "free-tier" | "byok";

export type LlmProviderSpec = {
  id: string;
  label: string;
  kind: LlmProviderKind;
  /** Default API base. Editable in the UI; hosted bases must stay HTTPS. */
  baseUrl: string;
  cost: LlmCostLabel;
  costNote: string;
  /** Suggested model ids; the picker also accepts any typed model. */
  models: string[];
  defaultModel: string;
  keyHint: string;
  /** True when the browser must call it (user's own machine). */
  browserDirect: boolean;
  supportsTools: string;
};

export const LLM_PROVIDER_CATALOG: LlmProviderSpec[] = [
  {
    id: "openai", label: "OpenAI (ChatGPT models)", kind: "openai-compatible",
    baseUrl: "https://api.openai.com/v1", cost: "byok",
    costNote: "Paid API, your own key. A ChatGPT subscription is not an API key.",
    models: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini"], defaultModel: "gpt-4o-mini",
    keyHint: "Paste your OpenAI API key. Stored encrypted, never shown again.",
    browserDirect: false, supportsTools: "Function tools + MCP connectors",
  },
  {
    id: "anthropic", label: "Anthropic (Claude)", kind: "anthropic",
    baseUrl: "https://api.anthropic.com/v1", cost: "byok",
    costNote: "Paid API, your own key. A Claude subscription is not an API key.",
    models: ["claude-sonnet-4-5", "claude-haiku-4-5"], defaultModel: "claude-haiku-4-5",
    keyHint: "Paste your Anthropic API key. Stored encrypted, never shown again.",
    browserDirect: false, supportsTools: "Tool use + MCP connectors",
  },
  {
    id: "gemini", label: "Google Gemini", kind: "openai-compatible",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", cost: "free-tier",
    costNote: "Free tier with your own free key. Free-tier content may be used by Google to improve its products; do not send sensitive customer data.",
    models: ["gemini-flash-lite-latest", "gemini-flash-latest", "gemma-3-27b-it"],
    defaultModel: "gemini-flash-lite-latest",
    keyHint: "Paste your free Gemini API key from Google AI Studio. Stored encrypted.",
    browserDirect: false, supportsTools: "Function declarations",
  },
  {
    id: "xai", label: "xAI (Grok)", kind: "openai-compatible",
    baseUrl: "https://api.x.ai/v1", cost: "byok",
    costNote: "Paid API, your own key.",
    models: ["grok-4", "grok-3-mini"], defaultModel: "grok-3-mini",
    keyHint: "Paste your xAI API key. Stored encrypted, never shown again.",
    browserDirect: false, supportsTools: "Function tools (OpenAI-compatible)",
  },
  {
    id: "meta-llama", label: "Meta Llama", kind: "openai-compatible",
    baseUrl: "https://api.llama.com/compat/v1", cost: "free-tier",
    costNote: "Open weights: free locally via Ollama/LM Studio, or hosted with your own key (Meta Llama API or a gateway such as OpenRouter). Check your host's pricing.",
    models: ["Llama-4-Maverick-17B-128E-Instruct-FP8", "meta-llama/llama-3.3-70b-instruct"],
    defaultModel: "meta-llama/llama-3.3-70b-instruct",
    keyHint: "Paste the API key from your Llama host. If you use OpenRouter, connect OpenRouter below instead and pick a Llama model there.",
    browserDirect: false, supportsTools: "Function tools where the host supports them",
  },
  {
    id: "mistral", label: "Mistral", kind: "openai-compatible",
    baseUrl: "https://api.mistral.ai/v1", cost: "free-tier",
    costNote: "Free tier may be available on Mistral's platform; otherwise your own paid key. Open models also run free locally.",
    models: ["mistral-small-latest", "mistral-medium-latest", "codestral-latest"],
    defaultModel: "mistral-small-latest",
    keyHint: "Paste your Mistral API key. Stored encrypted, never shown again.",
    browserDirect: false, supportsTools: "Function tools (OpenAI-compatible)",
  },
  {
    id: "deepseek", label: "DeepSeek", kind: "openai-compatible",
    baseUrl: "https://api.deepseek.com/v1", cost: "byok",
    costNote: "Low-cost paid API, your own key. Open models also run free locally.",
    models: ["deepseek-chat", "deepseek-reasoner"], defaultModel: "deepseek-chat",
    keyHint: "Paste your DeepSeek API key. Stored encrypted, never shown again.",
    browserDirect: false, supportsTools: "Function tools (OpenAI-compatible)",
  },
  {
    id: "qwen", label: "Qwen (Alibaba)", kind: "openai-compatible",
    baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", cost: "free-tier",
    costNote: "Free quota may be available on Alibaba Model Studio; otherwise your own paid key. Open Qwen models run free locally.",
    models: ["qwen-plus", "qwen-turbo", "qwen-max"], defaultModel: "qwen-turbo",
    keyHint: "Paste your Alibaba Model Studio (DashScope) API key. Stored encrypted.",
    browserDirect: false, supportsTools: "Function tools (OpenAI-compatible)",
  },
  {
    id: "cohere", label: "Cohere (Command)", kind: "cohere",
    baseUrl: "https://api.cohere.com/v2", cost: "free-tier",
    costNote: "Trial/free keys may be available; production use is your own paid key.",
    models: ["command-a-03-2025", "command-r-plus", "command-r"], defaultModel: "command-r",
    keyHint: "Paste your Cohere API key. Stored encrypted, never shown again.",
    browserDirect: false, supportsTools: "Tool use (native Cohere format)",
  },
  {
    id: "openrouter", label: "OpenRouter (many models, one key)", kind: "openai-compatible",
    baseUrl: "https://openrouter.ai/api/v1", cost: "free-tier",
    costNote: "One key for Llama, Qwen, DeepSeek, Mistral and more. Some models are free (ids ending :free); others bill your OpenRouter balance.",
    models: [
      "meta-llama/llama-3.3-70b-instruct:free",
      "deepseek/deepseek-chat-v3-0324:free",
      "qwen/qwen3-235b-a22b:free",
      "openai/gpt-4o-mini",
    ],
    defaultModel: "meta-llama/llama-3.3-70b-instruct:free",
    keyHint: "Paste your OpenRouter API key. Stored encrypted, never shown again.",
    browserDirect: false, supportsTools: "Function tools where the chosen model supports them",
  },
  {
    id: "ollama", label: "Ollama (local, free)", kind: "local",
    baseUrl: "http://localhost:11434/v1", cost: "free",
    costNote: "Free and private: the model runs on your own machine. Your browser talks to it directly; nothing is sent to FlowCheck's server.",
    models: ["llama3.1", "qwen2.5", "mistral", "gemma3"], defaultModel: "llama3.1",
    keyHint: "No key needed. Start Ollama, pull a model, and allow this site origin (OLLAMA_ORIGINS) if the browser test is blocked.",
    browserDirect: true, supportsTools: "Tool calling on supported local models",
  },
  {
    id: "lmstudio", label: "LM Studio (local, free)", kind: "local",
    baseUrl: "http://localhost:1234/v1", cost: "free",
    costNote: "Free and private: the model runs on your own machine. Your browser talks to it directly; enable CORS in LM Studio's server settings if the test is blocked.",
    models: ["local-model"], defaultModel: "local-model",
    keyHint: "No key needed (any placeholder works). Start LM Studio's local server and load a model first.",
    browserDirect: true, supportsTools: "Tool calling on supported local models",
  },
  {
    id: "custom", label: "Custom OpenAI-compatible endpoint", kind: "openai-compatible",
    baseUrl: "", cost: "byok",
    costNote: "Your own gateway or provider. Hosted endpoints must be HTTPS; a localhost endpoint is called from your browser only.",
    models: [], defaultModel: "",
    keyHint: "Paste the endpoint base URL (ending /v1), model name, and key if it needs one.",
    browserDirect: false, supportsTools: "Depends on your endpoint",
  },
];

export const llmProviderSpec = (id: string): LlmProviderSpec | null =>
  LLM_PROVIDER_CATALOG.find((p) => p.id === id) ?? null;

export const isLocalBaseUrl = (raw: string): boolean => {
  try {
    const url = new URL(raw);
    return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname);
  } catch { return false; }
};

/** Where a provider call may go. Hosted: HTTPS public endpoint only
    (full SSRF guard). Local: loopback only, and only from the
    browser or a self-hosted server that opted in. */
export function llmBaseUrlProblem(spec: LlmProviderSpec, rawBaseUrl: string): string | null {
  const baseUrl = rawBaseUrl.trim().replace(/\/+$/, "");
  if (!baseUrl) return `${spec.label} needs an API base URL (for example https://api.example.com/v1).`;
  let url: URL;
  try { url = new URL(baseUrl); } catch { return "That API base URL is not a valid web address."; }
  if (url.username || url.password) return "Remove the username/password from the API base URL; the key belongs in the key field.";
  if (isLocalBaseUrl(baseUrl)) {
    if (url.protocol !== "http:" && url.protocol !== "https:")
      return "A local model address must start with http://localhost or https://localhost.";
    return null;
  }
  if (spec.browserDirect)
    return `${spec.label} runs on your machine, so its address must be localhost. Use Custom for a hosted endpoint.`;
  return egressUrlProblem(baseUrl);
}

export type LlmChatMessage = { role: "system" | "user" | "assistant"; content: string };
export type LlmChatResult =
  | { ok: true; text: string; model: string; usage: { promptTokens: number; outputTokens: number } }
  | { ok: false; message: string; status: number };

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** One chat completion against a provider, normalised to plain text.
    fetchFn is injectable so tests prove every adapter against a fake
    provider; no live key is ever needed to verify the shapes. */
export async function llmChat(opts: {
  spec: LlmProviderSpec;
  baseUrl: string;
  model: string;
  apiKey?: string;
  messages: LlmChatMessage[];
  maxTokens?: number;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  /** Self-hosted operator opt-in for server-side localhost calls. */
  allowLocalServerCall?: boolean;
}): Promise<LlmChatResult> {
  const { spec } = opts;
  const baseUrl = opts.baseUrl.trim().replace(/\/+$/, "");
  const model = opts.model.trim();
  if (!model) return { ok: false, status: 400, message: `Pick a model for ${spec.label} first.` };
  const problem = llmBaseUrlProblem(spec, baseUrl);
  if (problem) return { ok: false, status: 400, message: problem };
  if (isLocalBaseUrl(baseUrl) && !opts.allowLocalServerCall)
    return {
      ok: false, status: 400,
      message: `${spec.label} runs on your machine, so your browser must call it directly (FlowCheck's server cannot reach your localhost, and must not try). Use the browser test/create buttons, or set FC_ALLOW_LOCAL_LLM=1 on a self-hosted server.`,
    };
  if (!spec.browserDirect && !(opts.apiKey ?? "").trim())
    return { ok: false, status: 400, message: `${spec.label} needs your API key (BYOK). Connect it first; the key is stored encrypted and never shown again.` };

  const fetchFn = opts.fetchFn ?? fetch;
  const maxTokens = Math.min(8192, Math.max(16, opts.maxTokens ?? 2048));
  let url: string;
  let init: RequestInit;
  const jsonHeaders = (extra: Record<string, string> = {}): Record<string, string> =>
    ({ "content-type": "application/json", ...extra });

  if (spec.kind === "anthropic") {
    url = `${baseUrl}/messages`;
    const system = opts.messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    init = {
      method: "POST",
      headers: jsonHeaders({ "x-api-key": opts.apiKey ?? "", "anthropic-version": "2023-06-01" }),
      body: JSON.stringify({
        model, max_tokens: maxTokens,
        ...(system ? { system } : {}),
        messages: opts.messages.filter((m) => m.role !== "system")
          .map((m) => ({ role: m.role, content: m.content })),
      }),
    };
  } else if (spec.kind === "cohere") {
    url = `${baseUrl}/chat`;
    init = {
      method: "POST",
      headers: jsonHeaders({ authorization: `Bearer ${opts.apiKey ?? ""}` }),
      body: JSON.stringify({
        model, max_tokens: maxTokens,
        messages: opts.messages.map((m) => ({ role: m.role, content: m.content })),
      }),
    };
  } else {
    url = `${baseUrl}/chat/completions`;
    init = {
      method: "POST",
      headers: jsonHeaders(opts.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : {}),
      body: JSON.stringify({ model, messages: opts.messages, max_tokens: maxTokens, temperature: 0.2 }),
    };
  }

  let res: Response;
  try {
    res = await fetchFn(url, {
      ...init, redirect: "manual",
      signal: AbortSignal.timeout(Math.min(120_000, Math.max(1_000, opts.timeoutMs ?? 45_000))),
    });
  } catch (e) {
    return {
      ok: false, status: 502,
      message: `${spec.label} did not reply (${redactSecrets(e instanceof Error ? e.message : "network error")}). Check the base URL, model name and key, then test again. FlowCheck rules still work meanwhile.`,
    };
  }
  const rawText = await res.text().catch(() => "");
  if (rawText.length > 1_000_000)
    return { ok: false, status: 502, message: `${spec.label} returned an oversized response, so it was discarded.` };
  let data: Record<string, unknown> = {};
  try { data = JSON.parse(rawText) as Record<string, unknown>; } catch { /* handled below */ }
  if (!res.ok) {
    const detail = redactSecrets(
      typeof (data.error as { message?: unknown } | undefined)?.message === "string"
        ? String((data.error as { message: string }).message)
        : rawText.slice(0, 240));
    const hint = res.status === 401 || res.status === 403
      ? "The key was refused. Check it belongs to this provider and has not expired."
      : res.status === 404
        ? "Not found. Check the model name and base URL; providers rename models often."
        : res.status === 429
          ? "Rate limited or out of quota/credit at the provider. Wait, switch model, or use a free local model."
          : "Check the model, base URL and key, then test again.";
    return { ok: false, status: res.status, message: `${spec.label} refused the call (${res.status}). ${hint} Provider said: ${detail}` };
  }

  let text = "";
  let usage = { promptTokens: 0, outputTokens: 0 };
  if (spec.kind === "anthropic") {
    const content = Array.isArray(data.content) ? data.content : [];
    text = content.map((block) =>
      block && typeof block === "object" && (block as { type?: unknown }).type === "text"
        ? String((block as { text?: unknown }).text ?? "") : "").join("");
    const u = (data.usage ?? {}) as Record<string, unknown>;
    usage = { promptTokens: num(u.input_tokens), outputTokens: num(u.output_tokens) };
  } else if (spec.kind === "cohere") {
    const message = (data.message ?? {}) as { content?: unknown };
    const content = Array.isArray(message.content) ? message.content : [];
    text = content.map((block) =>
      block && typeof block === "object" ? String((block as { text?: unknown }).text ?? "") : "").join("")
      || (typeof data.text === "string" ? data.text : "");
    const u = ((data.usage as { tokens?: Record<string, unknown> } | undefined)?.tokens ?? {});
    usage = { promptTokens: num(u.input_tokens), outputTokens: num(u.output_tokens) };
  } else {
    const choices = Array.isArray(data.choices) ? data.choices : [];
    const first = (choices[0] ?? {}) as { message?: { content?: unknown }; text?: unknown };
    text = typeof first.message?.content === "string" ? first.message.content
      : typeof first.text === "string" ? first.text : "";
    const u = (data.usage ?? {}) as Record<string, unknown>;
    usage = { promptTokens: num(u.prompt_tokens), outputTokens: num(u.completion_tokens) };
  }
  if (!text.trim())
    return { ok: false, status: 502, message: `${spec.label} replied with no text. Try a different model; some reasoning models need a larger token limit.` };
  return { ok: true, text: redactSecrets(text), model, usage };
}

export type LlmCreateResult = {
  ok: boolean;
  source: string; // provider id, "rules-fallback", or "paste"
  draft: BlueprintDraft;
  message: string;
  attempts: { provider: string; ok: boolean; message: string }[];
  errors: string[];
};

/** Validate one model's blueprint answer. The checker is the source
    of truth: secret fields, code/http steps and missing safety steps
    can never survive, whatever the model produced. */
export function validateLlmBlueprint(raw: string, problem = ""): {
  ok: boolean; draft: BlueprintDraft | null; errors: string[];
} {
  const parsed = extractJsonObject(raw);
  if (!parsed)
    return { ok: false, draft: null, errors: ["No JSON object found in the reply. Ask the model to reply with JSON only, no markdown and no explanation."] };
  if (typeof parsed.error === "string" && !Array.isArray(parsed.steps))
    return { ok: false, draft: null, errors: [`The model said it could not build this: ${parsed.error.slice(0, 200)}`] };
  const validated = validateBlueprintDraft(
    { name: parsed.name, steps: parsed.steps, connections: parsed.connections, agent: parsed.agent },
    { ai: true });
  if (!validated.ok) return { ok: false, draft: null, errors: validated.errors };
  const safeDraft = enforceBlueprintSafety(validated.draft);
  const intentIssues = describeIntentIssues(problem, safeDraft);
  if (intentIssues.length) return { ok: false, draft: null, errors: intentIssues };
  return { ok: true, draft: safeDraft, errors: [] };
}

/** Create a workflow with one connected provider: prompt, validate,
    one repair round with the exact errors, then honest fallback. */
export async function createWorkflowWithProvider(opts: {
  spec: LlmProviderSpec;
  baseUrl: string;
  model: string;
  apiKey?: string;
  problem: string;
  redactPii?: boolean;
  fetchFn?: typeof fetch;
  allowLocalServerCall?: boolean;
}): Promise<LlmCreateResult> {
  const problem = redactForAi(opts.problem.trim().slice(0, 2000), { redactPii: opts.redactPii !== false });
  const attempts: LlmCreateResult["attempts"] = [];
  const messages: LlmChatMessage[] = [
    { role: "system", content: "You build FlowCheck workflow blueprints. Reply with JSON only." },
    { role: "user", content: creationPromptPack(problem) },
  ];
  let lastErrors: string[] = [];
  for (let round = 0; round < 2; round++) {
    const reply = await llmChat({
      spec: opts.spec, baseUrl: opts.baseUrl, model: opts.model, apiKey: opts.apiKey,
      messages, maxTokens: 4096, fetchFn: opts.fetchFn,
      allowLocalServerCall: opts.allowLocalServerCall,
    });
    if (!reply.ok) {
      attempts.push({ provider: opts.spec.id, ok: false, message: reply.message });
      break;
    }
    const checked = validateLlmBlueprint(reply.text, problem);
    if (checked.ok && checked.draft) {
      attempts.push({ provider: opts.spec.id, ok: true, message: round ? "Repaired after checker feedback." : "Passed the FlowCheck checker." });
      return {
        ok: true, source: opts.spec.id, draft: checked.draft, attempts, errors: [],
        message: `${opts.spec.label} (${opts.model}) built this flow${round ? " after one repair round" : ""}. FlowCheck checked it and kept approval, log and failure-alert steps. Test with sample data before anything sends.`,
      };
    }
    lastErrors = checked.errors;
    attempts.push({ provider: opts.spec.id, ok: false, message: `Checker refused the draft: ${checked.errors.join(" ")}` });
    messages.push(
      { role: "assistant", content: reply.text.slice(0, 12000) },
      { role: "user", content: repairPrompt(reply.text, checked.errors) },
    );
  }
  return {
    ok: false, source: "rules-fallback",
    draft: rulesDraftFromProblem(problem),
    attempts, errors: lastErrors,
    message: `${opts.spec.label} could not produce a checked flow, so FlowCheck's built-in rules built this starter instead. Nothing was sent anywhere else; edit it in the builder or try another model.`,
  };
}

/** Fallback chain: try each connected provider in order, then rules.
    Every attempt is reported; a silent switch never happens. */
export async function createWorkflowWithFallback(
  providers: {
    spec: LlmProviderSpec; baseUrl: string; model: string; apiKey?: string;
  }[],
  problem: string,
  opts: { redactPii?: boolean; fetchFn?: typeof fetch; allowLocalServerCall?: boolean } = {},
): Promise<LlmCreateResult> {
  const attempts: LlmCreateResult["attempts"] = [];
  for (const provider of providers) {
    const result = await createWorkflowWithProvider({ ...provider, problem, ...opts });
    attempts.push(...result.attempts);
    if (result.ok) return { ...result, attempts };
  }
  return {
    ok: false, source: "rules-fallback",
    draft: rulesDraftFromProblem(redactForAi(problem.trim().slice(0, 2000), { redactPii: opts.redactPii !== false })),
    attempts, errors: [],
    message: providers.length
      ? "Every connected model failed or was refused by the checker, so FlowCheck's built-in rules built this starter. The attempts above say exactly what happened."
      : "No LLM is connected yet, so FlowCheck's built-in rules built this starter free. Connect Gemini free, a local model, or any provider above to let a model draft it instead.",
  };
}
