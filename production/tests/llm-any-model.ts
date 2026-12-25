/* Use with any LLM + Free LLM create + provider matrix acceptance.
   Local SQLite + dummy secrets + fake provider fetch only. No real
   LLM account, key, payment or customer data is touched. */

import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

process.env.DATABASE_PROVIDER = "sqlite-local";
process.env.SQLITE_PATH = join(import.meta.dir, "llm-any-model-test.db");
process.env.SESSION_SECRET = "test-session-secret-llm-any-model-0123456789";
process.env.PADDLE_WEBHOOK_SECRET = "test-webhook-secret";
process.env.FC_ENCRYPTION_KEY = Buffer.from(
  Array.from({ length: 32 }, (_, i) => (11 + i * 17) % 256)).toString("base64");
process.env.FC_CONNECTOR_MODE = "mock";
delete process.env.GEMINI_API_KEY;
delete process.env.FC_ALLOW_LOCAL_LLM;
delete process.env.FC_KILL_AI;
rmSync(process.env.SQLITE_PATH, { force: true });

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const { getDb } = await import("../lib/db.js");
const authApi = await import("../../api/auth/[action].js");
const workspaceApi = await import("../../api/workspace/[action].js");
const llmApiRoute = await import("../../api/llm/[action].js");
const exp = await import("../../server/src/llmExport.js");
const prov = await import("../../server/src/llmProviders.js");
const { dispatch } = await import("../lib/dispatch.js");

const db = getDb();
for (const f of ["0001_init.sql", "0002_flop_fix.sql", "0003_security_fc31_38.sql",
  "0004_deep_qa_dec24.sql", "0005_tenants_vault_usage.sql", "0006_gemini_ai.sql",
  "0007_az_launch_fixes.sql", "0008_qa_v060_fixes.sql", "0009_qa_v061_fixes.sql",
  "0010_account_self_service.sql", "0011_llm_any_model.sql"])
  await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", f), "utf8"));
check("migrations 0001-0011 apply", true);
const pg = readFileSync(join(import.meta.dir, "..", "db", "postgres", "0011_llm_any_model.sql"), "utf8");
check("postgres 0011 has llm tables", ["llm_api_keys", "llm_provider_settings", "llm_api_calls"]
  .every((t) => pg.includes(t)));

/* ---- Pure export formats ---- */
const draft = {
  name: "Invoice reminder",
  steps: [
    { id: "a", kind: "manual", name: "Start", fields: {} },
    { id: "b", kind: "approval", name: "Approve send", fields: {} },
    { id: "c", kind: "email", name: "Send reminder", fields: {
      subject: "Invoice {{invoice_id}} is due",
      text: "Hi {{customer_name}}, please pay invoice {{invoice_id}}.",
    } },
    { id: "d", kind: "set", name: "Log outcome", fields: { note: "sent" } },
  ],
  agent: {
    name: "Invoice agent", role: "Chases invoices politely", goal: "Get invoices paid",
    prompt: "Be polite and brief.", tools: ["email"], memoryFields: ["invoice_id"],
    decisionRules: ["Only remind when unpaid"], approvalPoints: ["Before every send"],
    guardrails: ["Never invent amounts"], escalation: "Ask the owner",
    setup: ["Connect email"], demo: [{ from: "agent", text: "Hi Sam" }],
  },
};
const pack = exp.buildLlmPack(draft, { provider: "chatgpt", baseUrl: "https://flow.example.com", workflowId: "wf_1" });
const mcp = JSON.parse(pack.formats.mcp) as Record<string, unknown>;
check("mcp config url + placeholder auth",
  JSON.stringify(mcp).includes("https://flow.example.com/api/mcp") &&
  JSON.stringify(mcp).includes("${FLOWCHECK_API_KEY}"));
check("mcp tools include run/status/list, no approve by default",
  pack.formats.mcp.includes(pack.toolName) &&
  pack.formats.mcp.includes("flowcheck_run_status") &&
  pack.formats.mcp.includes("flowcheck_list_workflows") &&
  !pack.formats.mcp.includes("flowcheck_approve_run"));
const openai = JSON.parse(pack.formats.openai) as { tools: { parameters: Record<string, unknown> }[] };
const params = openai.tools[0]!.parameters as {
  properties: Record<string, { type: unknown }>; required: string[]; additionalProperties: boolean;
};
check("openai strict schema all required nullable",
  params.additionalProperties === false &&
  params.required.length === Object.keys(params.properties).length &&
  JSON.stringify(params.properties.customer_email?.type).includes("null"));
check("anthropic input_schema", pack.formats.anthropic.includes('"input_schema"'));
check("gemini uppercase schema", pack.formats.gemini.includes('"OBJECT"') && pack.formats.gemini.includes('"STRING"'));
check("rest openapi paths + bearer + curl placeholder",
  pack.formats.rest.includes("/api/llm/invoke") && pack.formats.rest.includes("bearer") &&
  pack.formats.rest.includes("$FLOWCHECK_API_KEY"));
check("prompt pack agent/rules/fields/no-key warning",
  pack.formats.promptPack.includes("Invoice agent") &&
  pack.formats.promptPack.includes("Never invent amounts") &&
  pack.formats.promptPack.includes("customer_email") &&
  /never (ask|print|guess)/i.test(pack.formats.promptPack));
check("required fields derived", ["customer_name", "invoice_id", "customer_email", "consent_confirmed", "idempotency_key"]
  .every((f) => pack.requiredFields.some((x) => x.name === f && x.required)));
const approvePack = exp.buildLlmPack(draft, { scopes: exp.ALL_LLM_SCOPES });
check("approve tool only with explicit scope", approvePack.formats.mcp.includes("flowcheck_approve_run"));
const secretDraft = structuredClone(draft) as typeof draft & { steps: { fields: Record<string, string> }[] };
secretDraft.steps[2]!.fields.apiKey = "sk-proj-1234567890abcdefghijklmnop";
secretDraft.steps[2]!.fields.text += " key fc_llm_abcd1234_secretsecretsecret";
const secretPack = exp.buildLlmPack(secretDraft, {});
check("export redacts secret fields and values",
  !JSON.stringify(secretPack).includes("sk-proj-") &&
  !JSON.stringify(secretPack).includes("secretsecret") &&
  secretPack.warnings.some((w) => /removed/.test(w)));
check("containsSecretShape stable across calls",
  exp.containsSecretShape("sk-1234567890abcdefghij") && exp.containsSecretShape("sk-1234567890abcdefghij") &&
  !exp.containsSecretShape("plain text"));
const mockMissing = exp.mockLlmToolCall(draft, {});
check("mock missing data stops, nothing sent",
  !mockMissing.ok && mockMissing.status === "missing_data" && /Nothing was sent/.test(mockMissing.message));
const mockOk = exp.mockLlmToolCall(draft, {
  customer_name: "Sam", invoice_id: "INV-1", customer_email: "sam@example.com",
  consent_confirmed: true, idempotency_key: "m1",
});
check("mock pauses at approval", mockOk.ok && mockOk.status === "waiting_approval" &&
  mockOk.steps.some((s) => s.status === "waiting_approval") &&
  mockOk.steps.some((s) => s.status === "waiting"));

/* ---- Free creation helpers ---- */
const creation = exp.creationPromptPack("Remind unpaid invoice customers");
check("creation prompt pack json-only safety no secrets",
  /ONLY one JSON object/.test(creation) && creation.includes("approval") &&
  /API keys/.test(creation) && creation.includes("Remind unpaid invoice customers"));
const validJson = JSON.stringify({ name: "Lead reply", steps: [
  { id: "a", kind: "webhook", name: "New lead arrives", fields: { path: "new-lead" } },
  { id: "b", kind: "fetch", name: "Get the lead details",
    fields: { sourceNote: "Lead name, phone and enquiry, with consent" } },
  { id: "c", kind: "whatsapp", name: "Reply to the enquiry",
    fields: { recipientPhoneNumber: "{{customer_phone}}",
      textBody: "Hi {{customer_name}}, thanks for your enquiry. We will reply properly very soon." } },
] });
check("extract raw/fenced/prose json",
  exp.extractJsonObject(validJson)?.name === "Lead reply" &&
  exp.extractJsonObject("```json\n" + validJson + "\n```")?.name === "Lead reply" &&
  exp.extractJsonObject(`Here you go: ${validJson} hope it helps`)?.name === "Lead reply" &&
  exp.extractJsonObject("no json here") === null);
const checkedValid = prov.validateLlmBlueprint(validJson);
check("validate adds approval/log/alert safety",
  checkedValid.ok && checkedValid.draft!.steps.some((s) => s.kind === "approval") &&
  checkedValid.draft!.steps.length > 2);
const checkedCode = prov.validateLlmBlueprint(JSON.stringify({ name: "Bad", steps: [
  { id: "a", kind: "manual", name: "Start", fields: {} },
  { id: "b", kind: "code", name: "Run code", fields: {} },
] }));
check("validate refuses code step", !checkedCode.ok);
const checkedSecret = prov.validateLlmBlueprint(JSON.stringify({ name: "Bad", steps: [
  { id: "a", kind: "manual", name: "Start", fields: { apiKey: "sk-1234567890abcdefghij" } },
] }));
check("validate refuses secret field", !checkedSecret.ok);
check("repair prompt carries errors",
  exp.repairPrompt("{}", ["steps missing"]).includes("steps missing"));

/* ---- Provider catalog + adapters (fake fetch) ---- */
const ids = prov.LLM_PROVIDER_CATALOG.map((p) => p.id);
check("provider matrix complete", ["openai", "anthropic", "gemini", "xai", "meta-llama", "mistral",
  "deepseek", "qwen", "cohere", "openrouter", "ollama", "lmstudio", "custom"]
  .every((id) => ids.includes(id)), ids.join(","));
check("free labels present", prov.LLM_PROVIDER_CATALOG
  .filter((p) => ["gemini", "ollama", "lmstudio"].includes(p.id))
  .every((p) => p.cost !== "byok"));
const fakeFetch = (handler: (url: string, init: RequestInit) => Response): typeof fetch =>
  (async (input: unknown, init?: RequestInit) => handler(String(input), init ?? {})) as typeof fetch;
const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

for (const id of ["openai", "gemini", "xai", "mistral", "deepseek", "qwen", "openrouter", "meta-llama"]) {
  const spec = prov.llmProviderSpec(id)!;
  let seenUrl = "", seenAuth = "";
  const r = await prov.llmChat({
    spec, baseUrl: spec.baseUrl, model: spec.defaultModel, apiKey: "test-key-123456",
    messages: [{ role: "user", content: "hi" }],
    fetchFn: fakeFetch((url, init) => {
      seenUrl = url;
      seenAuth = String((init.headers as Record<string, string>).authorization ?? "");
      return jsonRes({ choices: [{ message: { content: "OK" } }], usage: { prompt_tokens: 3, completion_tokens: 1 } });
    }),
  });
  check(`adapter ${id} openai-compatible`, r.ok && r.text === "OK" &&
    seenUrl.endsWith("/chat/completions") && seenAuth === "Bearer test-key-123456", seenUrl);
}
{
  const spec = prov.llmProviderSpec("anthropic")!;
  let seenUrl = "", seenKey = "";
  const r = await prov.llmChat({
    spec, baseUrl: spec.baseUrl, model: spec.defaultModel, apiKey: "test-key-123456",
    messages: [{ role: "system", content: "sys" }, { role: "user", content: "hi" }],
    fetchFn: fakeFetch((url, init) => {
      seenUrl = url;
      seenKey = String((init.headers as Record<string, string>)["x-api-key"] ?? "");
      return jsonRes({ content: [{ type: "text", text: "OK" }], usage: { input_tokens: 2, output_tokens: 1 } });
    }),
  });
  check("adapter anthropic native", r.ok && r.text === "OK" && seenUrl.endsWith("/messages") && seenKey === "test-key-123456");
}
{
  const spec = prov.llmProviderSpec("cohere")!;
  const r = await prov.llmChat({
    spec, baseUrl: spec.baseUrl, model: spec.defaultModel, apiKey: "test-key-123456",
    messages: [{ role: "user", content: "hi" }],
    fetchFn: fakeFetch((url) => {
      check("adapter cohere url", url.endsWith("/chat"), url);
      return jsonRes({ message: { content: [{ type: "text", text: "OK" }] } });
    }),
  });
  check("adapter cohere native", r.ok && r.text === "OK");
}
{
  const spec = prov.llmProviderSpec("openai")!;
  for (const [status, label] of [[401, "key"], [404, "model"], [429, "quota"]] as const) {
    const r = await prov.llmChat({
      spec, baseUrl: spec.baseUrl, model: "m", apiKey: "test-key-123456",
      messages: [{ role: "user", content: "hi" }],
      fetchFn: fakeFetch(() => jsonRes({ error: { message: "boom sk-1234567890abcdefghij" } }, status)),
    });
    check(`provider error ${status} honest + redacted`, !r.ok &&
      !r.message.includes("sk-1234567890") && r.message.length > 10, r.message);
    void label;
  }
  const noKey = await prov.llmChat({
    spec, baseUrl: spec.baseUrl, model: "m",
    messages: [{ role: "user", content: "hi" }], fetchFn: fakeFetch(() => jsonRes({})),
  });
  check("hosted call without BYOK refused", !noKey.ok);
}
{
  const ollama = prov.llmProviderSpec("ollama")!;
  const refused = await prov.llmChat({
    spec: ollama, baseUrl: ollama.baseUrl, model: "llama3.1",
    messages: [{ role: "user", content: "hi" }],
    fetchFn: fakeFetch(() => jsonRes({ choices: [{ message: { content: "OK" } }] })),
  });
  check("server localhost call refused by default", !refused.ok);
  const allowed = await prov.llmChat({
    spec: ollama, baseUrl: ollama.baseUrl, model: "llama3.1",
    messages: [{ role: "user", content: "hi" }], allowLocalServerCall: true,
    fetchFn: fakeFetch(() => jsonRes({ choices: [{ message: { content: "OK" } }] })),
  });
  check("self-hosted local call allowed with opt-in", allowed.ok);
  check("browser-direct hosted url refused",
    prov.llmBaseUrlProblem(ollama, "https://api.openai.com/v1") !== null);
  const custom = prov.llmProviderSpec("custom")!;
  check("custom http hosted refused", prov.llmBaseUrlProblem(custom, "http://example.com/v1") !== null);
  check("custom private host refused", prov.llmBaseUrlProblem(custom, "https://169.254.169.254/v1") !== null);
  check("custom url credentials refused", prov.llmBaseUrlProblem(custom, "https://user:pass@example.com/v1") !== null);
}
/* Create + repair + fallback */
{
  const spec = prov.llmProviderSpec("gemini")!;
  let calls = 0;
  const repaired = await prov.createWorkflowWithProvider({
    spec, baseUrl: spec.baseUrl, model: spec.defaultModel, apiKey: "test-key-123456",
    problem: "Reply to new leads on WhatsApp",
    fetchFn: fakeFetch(() => {
      calls++;
      return jsonRes({ choices: [{ message: { content: calls === 1 ? "not json" : validJson } }] });
    }),
  });
  check("create repair round succeeds", repaired.ok && calls === 2 && repaired.attempts.length === 2);
  const fallback = await prov.createWorkflowWithFallback([
    { spec, baseUrl: spec.baseUrl, model: spec.defaultModel, apiKey: "test-key-123456" },
    { spec: prov.llmProviderSpec("openrouter")!, baseUrl: prov.llmProviderSpec("openrouter")!.baseUrl,
      model: "x:free", apiKey: "test-key-123456" },
  ], "Reply to new leads on WhatsApp", {
    fetchFn: fakeFetch((url) => url.includes("generativelanguage")
      ? jsonRes({ error: { message: "down" } }, 500)
      : jsonRes({ choices: [{ message: { content: validJson } }] })),
  });
  check("fallback chain second provider wins, attempts reported",
    fallback.ok && fallback.source === "openrouter" && fallback.attempts.length >= 2);
  const rules = await prov.createWorkflowWithFallback([], "Remind unpaid invoice customers by email");
  check("no provider rules fallback labelled", !rules.ok && rules.source === "rules-fallback" && Boolean(rules.draft));
}

/* ---- Workspace + public LLM API chain ---- */
const req = (path: string, body?: unknown, cookie = "", headers: Record<string, string> = {}): Request =>
  new Request(`http://localhost${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const cookieOf = (res: Response): string => (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
const json = async (res: Response): Promise<Record<string, unknown>> =>
  (await res.json().catch(() => ({}))) as Record<string, unknown>;
async function signup(email: string): Promise<string> {
  await authApi.POST(req("/api/auth/signup", { email, password: "correct horse battery" }));
  return cookieOf(await authApi.POST(req("/api/auth/login", { email, password: "correct horse battery" })));
}
const ws = async (action: string, cookie: string, body: Record<string, unknown> = {}) => {
  const res = await workspaceApi.POST(req(`/api/workspace/${action}`, body, cookie));
  return { status: res.status, data: await json(res) };
};
const cookieA = await signup("llm-alice@example.com");
const cookieB = await signup("llm-bob@example.com");
const created = await ws("workflow-create", cookieA, {
  name: "Invoice reminder", source: "template",
  definition: JSON.stringify({ kind: "template", template: "invoice-reminder" }),
});
const flowId = String(created.data.workflowId ?? "");
check("flow created for llm chain", created.status === 200 && Boolean(flowId), JSON.stringify(created.data));

const providers = await ws("llm-providers", cookieA);
check("workspace provider matrix 13 + quota",
  providers.status === 200 && (providers.data.providers as unknown[]).length === 13 &&
  typeof providers.data.quotas === "object");
const freeKey = await ws("llm-key-create", cookieA, { name: "Free key", scopes: ["workflows:read"] });
check("api key creation free for everyone",
  freeKey.status === 200, JSON.stringify(freeKey.data));
const savedProvider = await ws("llm-provider-save", cookieA, {
  provider: "openrouter", model: "meta-llama/llama-3.3-70b-instruct:free",
  baseUrl: "https://openrouter.ai/api/v1", apiKey: "sk-or-testkey123456789", fallbackOrder: 1,
});
check("byok provider saved", savedProvider.status === 200, JSON.stringify(savedProvider.data));
const credRow = await db.one(
  "SELECT ciphertext FROM integration_credentials WHERE provider='llm:openrouter'");
check("byok encrypted at rest, no plaintext",
  Boolean(credRow) && !String(credRow!.ciphertext).includes("sk-or-testkey"));
const providers2 = await ws("llm-providers", cookieA);
const orRow = (providers2.data.providers as Record<string, unknown>[])
  .find((p) => p.id === "openrouter")!;
check("provider list connected, no key shown",
  orRow.connected === true && !JSON.stringify(providers2.data).includes("sk-or-testkey"));
const meA = await ws("me", cookieA);
check("llm credential does not consume integration slot",
  Number((meA.data.usage as Record<string, number>)?.credentials ?? 0) === 0,
  JSON.stringify(meA.data.usage));
const noAck = await ws("llm-create", cookieA, {
  provider: "openrouter", problem: "Reply to new leads on WhatsApp", acknowledged: false,
});
check("hosted create requires privacy acknowledgement", noAck.status === 400);
const localCreate = await ws("llm-create", cookieA, {
  provider: "ollama", problem: "Reply to new leads on WhatsApp", acknowledged: true,
});
check("local provider directs to browser create",
  localCreate.status === 400 && /browser/.test(String(localCreate.data.message)));
const rulesCreate = await ws("llm-create", cookieA, {
  provider: "rules", problem: "Remind unpaid invoice customers by email", acknowledged: true,
});
check("rules create free", rulesCreate.status === 200 && rulesCreate.data.source === "rules-fallback");
const exportOwn = await ws("llm-export", cookieA, {
  workflowId: flowId, provider: "claude", baseUrl: "https://flow.example.com", test: true,
});
check("my flow export + mock", exportOwn.status === 200 &&
  Boolean((exportOwn.data.pack as Record<string, unknown>)?.formats) &&
  Boolean(exportOwn.data.mock), JSON.stringify(exportOwn.data).slice(0, 200));
const exportCross = await ws("llm-export", cookieB, { workflowId: flowId, provider: "claude" });
check("cross-tenant export 404", exportCross.status === 404);

/* Dispatch (production actions): library lock + draft free */
const anonReq = req("/api/actions", {});
const libLocked = await dispatch(db, anonReq, "llmExport",
  { source: "library", workflowRef: "FC-PREM-00001", provider: "chatgpt" }) as Record<string, unknown>;
check("library llm pack free for everyone", libLocked.ok === true && libLocked.locked === false);
const draftFree = await dispatch(db, anonReq, "llmExport",
  { source: "draft", definition: validJson, provider: "gemini", test: true }) as Record<string, unknown>;
check("own draft export free + mock", draftFree.ok === true && Boolean(draftFree.pack));
const catalog = await dispatch(db, anonReq, "llmProviders", {}) as Record<string, unknown>;
check("dispatch provider catalog", (catalog.providers as unknown[]).length === 13);
const validatePaste = await dispatch(db, anonReq, "llmValidate", { raw: "```json\n" + validJson + "\n```" }) as Record<string, unknown>;
check("paste validate via dispatch", validatePaste.ok === true && Boolean(validatePaste.draft));

/* Grant Pro directly (test DB only) and exercise keys + public API */
await db.query("UPDATE entitlements SET plan='pro', status='active' WHERE user_id IN (SELECT id FROM users WHERE email='llm-alice@example.com')");
const keyRes = await ws("llm-key-create", cookieA, {
  name: "ChatGPT key", scopes: ["workflows:read", "workflows:run", "runs:read"],
  workflowIds: [flowId], rateLimitPerHour: 60,
});
const apiKey = String(keyRes.data.key ?? "");
check("pro api key created shown once", keyRes.status === 200 && apiKey.startsWith("fc_llm_"),
  JSON.stringify(keyRes.data));
const keyList = await ws("llm-keys", cookieA);
check("key list has prefix only, no full key/hash",
  keyList.status === 200 && !JSON.stringify(keyList.data).includes(apiKey) &&
  !JSON.stringify(keyList.data).includes("key_hash"));
const llmCall = async (action: string, body: Record<string, unknown>, key = apiKey) => {
  const res = await llmApiRoute.POST(
    req(`/api/llm/${action}`, body, "", key ? { authorization: `Bearer ${key}` } : {}),
    { params: { action } });
  return { status: res.status, data: await json(res) };
};
check("llm api no key 401", (await llmCall("tools", {}, "")).status === 401);
check("llm api bad key 401", (await llmCall("tools", {}, "fc_llm_deadbeef_wrongwrongwrong")).status === 401);
const tools = await llmCall("tools", {});
check("llm tools list scoped", tools.status === 200 &&
  JSON.stringify(tools.data).includes(flowId) &&
  !JSON.stringify(tools.data).includes("flowcheck_approve_run"));
const noIdem = await llmCall("invoke", { workflowId: flowId, input: {}, test: true });
check("invoke requires idempotency key", noIdem.status === 400);
const invoke = await llmCall("invoke", {
  workflowId: flowId, test: true,
  input: { idempotency_key: "llm-test-1", customer_email: "sam@example.com",
    customer_name: "Sam", consent_confirmed: true },
});
check("invoke test run approval gate", invoke.status === 200 &&
  String(invoke.data.status).includes("approval"), JSON.stringify(invoke.data).slice(0, 300));
const runId = String(invoke.data.runId ?? "");
const dup = await llmCall("invoke", {
  workflowId: flowId, test: true,
  input: { idempotency_key: "llm-test-1", customer_email: "sam@example.com",
    customer_name: "Sam", consent_confirmed: true },
});
check("invoke duplicate idempotency no re-run", dup.status === 200 && dup.data.duplicate === true);
const status = await llmCall("run-status", { runId });
check("run status scoped", status.status === 200 && String(status.data.runId) === runId);
const approveDenied = await llmCall("approve", { runId, decision: "reject" });
check("approve denied without scope", approveDenied.status === 403);
const crossInvoke = await llmCall("invoke", {
  workflowId: "wf_does_not_exist", test: true,
  input: { idempotency_key: "x1", consent_confirmed: true },
});
check("unknown/disallowed workflow 404", crossInvoke.status === 404);
const mcpInit = await llmCall("mcp", { jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
check("mcp initialize", mcpInit.status === 200 && JSON.stringify(mcpInit.data).includes("FlowCheck"));
const mcpTools = await llmCall("mcp", { jsonrpc: "2.0", id: 2, method: "tools/list" });
check("mcp tools/list", mcpTools.status === 200 && JSON.stringify(mcpTools.data).includes(flowId));
const mcpUnknown = await llmCall("mcp", { jsonrpc: "2.0", id: 3, method: "nope/nope" });
check("mcp unknown method error", JSON.stringify(mcpUnknown.data).includes("error"));
const audit = await ws("llm-audit", cookieA);
check("llm audit rows, no key/content",
  audit.status === 200 && (audit.data.calls as unknown[]).length >= 3 &&
  !JSON.stringify(audit.data).includes(apiKey) &&
  !JSON.stringify(audit.data).includes("sam@example.com"));
/* Rate limit: tiny key */
const tiny = await ws("llm-key-create", cookieA, {
  name: "Tiny", scopes: ["workflows:read"], rateLimitPerHour: 2,
});
const tinyKey = String(tiny.data.key ?? "");
await llmCall("tools", {}, tinyKey);
await llmCall("tools", {}, tinyKey);
check("per-key rate limit 429", (await llmCall("tools", {}, tinyKey)).status === 429);
/* Revoke */
const keysNow = await ws("llm-keys", cookieA);
const mainKeyId = String((keysNow.data.keys as Record<string, unknown>[])
  .find((k) => k.name === "ChatGPT key")!.id);
const revoked = await ws("llm-key-revoke", cookieA, { keyId: mainKeyId });
check("key revoke", revoked.status === 200);
check("revoked key 401", (await llmCall("tools", {})).status === 401);
const deletedProvider = await ws("llm-provider-delete", cookieA, { provider: "openrouter" });
check("provider disconnect deletes credential+settings", deletedProvider.status === 200 &&
  !(await db.one("SELECT provider FROM integration_credentials WHERE provider='llm:openrouter'")));

console.log(`\nLLM any-model: ${passed} pass, ${failed} fail`);
if (failed) process.exit(1);
