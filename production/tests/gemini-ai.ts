/* Gemini optional AI helper tests: fake fetch only, no real key,
   no live Gemini claim. Opt-in, redaction, structured validation,
   repair retry, 429/timeout/401 fallback, per-tenant cache,
   approval flags, free-model allowlist. */

delete process.env.GEMINI_API_KEY;
delete process.env.GEMINI_MODEL;

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const {
  aiAssist, clearAiCache, geminiPublicStatus, isAllowedGeminiModel,
  redactForAi, aiLimitsForPlan,
} = await import("../../server/src/gemini.js");

const KEY = "test-gemini-key-not-real-1234567890";
type Call = { url: string; headers: Record<string, string>; body: string };
function fakeFetch(handler: (call: Call, n: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fn = (async (url: unknown, init?: RequestInit) => {
    const call: Call = {
      url: String(url),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: String(init?.body ?? ""),
    };
    calls.push(call);
    return handler(call, calls.length);
  }) as typeof fetch;
  return { fn, calls };
}
const geminiJson = (payload: unknown, status = 200) => new Response(JSON.stringify({
  candidates: [{ content: { parts: [{ text: typeof payload === "string" ? payload : JSON.stringify(payload) }] } }],
  usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 7, totalTokenCount: 18 },
}), { status, headers: { "content-type": "application/json" } });

const goodFlow = {
  name: "Invoice reminder",
  steps: [
    { id: "s1", kind: "schedule", name: "Every morning", fields: { scheduleNote: "9am daily" } },
    { id: "s2", kind: "if", name: "Still unpaid?", fields: { conditionNote: "invoice unpaid", field: "status", contains: "unpaid" } },
    { id: "s3", kind: "email", name: "Send reminder", fields: {
      fromEmail: "{{business_email}}", toEmail: "{{customer_email}}",
      subject: "Invoice reminder", text: "Hi {{customer_name}}, invoice {{invoice}} is still due." } },
  ],
  setupQuestions: ["Which inbox sends reminders?"],
  logicNotes: ["Only unpaid invoices get a reminder."],
};
const base = {
  tenantId: "ten_test_a", task: "build_flow" as const,
  input: { problem: "Remind customers with unpaid invoices by email" },
  optIn: true, freeTierAcknowledged: true, apiKey: KEY,
};

/* Model allowlist: free Flash/Flash-Lite/Gemma only. */
check("flash-lite alias allowed", isAllowedGeminiModel("gemini-flash-lite-latest"));
check("flash alias allowed", isAllowedGeminiModel("gemini-flash-latest"));
check("gemma allowed", isAllowedGeminiModel("gemma-3-27b-it"));
check("pro model rejected", !isAllowedGeminiModel("gemini-2.5-pro"));
check("unknown model rejected", !isAllowedGeminiModel("some-paid-model"));
check("public status never returns a key",
  !JSON.stringify(geminiPublicStatus({ GEMINI_API_KEY: KEY })).includes(KEY));
check("plan AI quotas: free 20/day pro 200 agency 1000",
  aiLimitsForPlan("free").daily === 20 && aiLimitsForPlan("pro").daily === 200 &&
  aiLimitsForPlan("agency").daily === 1000);

/* Opt-in off / acknowledgement missing / no key: rules, no network. */
{
  const { fn, calls } = fakeFetch(() => geminiJson(goodFlow));
  const off = await aiAssist({ ...base, optIn: false, fetchFn: fn });
  check("opt-in off uses rules, no fetch", off.source === "rules" && calls.length === 0);
  const noAck = await aiAssist({ ...base, freeTierAcknowledged: false, fetchFn: fn });
  check("no free-tier acknowledgement uses rules, no fetch",
    noAck.source === "rules" && calls.length === 0);
  const noKey = await aiAssist({ ...base, apiKey: "", fetchFn: fn });
  check("no key uses rules, no fetch, no live claim",
    noKey.source === "rules" && calls.length === 0 && /rules/i.test(noKey.message));
  const draft = (off.data as { draft: { steps: { kind: string; name: string }[] } }).draft;
  check("rules draft has approval, log and failure alert",
    draft.steps.some((s) => s.kind === "approval") &&
    draft.steps.some((s) => s.kind === "set" && /note of what happened/i.test(s.name)) &&
    draft.steps.some((s) => /alert/i.test(s.name)));
}

/* Successful structured build_flow. */
clearAiCache();
{
  const { fn, calls } = fakeFetch(() => geminiJson(goodFlow));
  const res = await aiAssist({ ...base, fetchFn: fn });
  const draft = (res.data as { draft: { steps: { kind: string; name: string }[] } }).draft;
  check("gemini build_flow succeeds", res.source === "gemini" && res.model === "gemini-flash-lite-latest");
  check("key only in header, never URL/body/response",
    calls[0]!.headers["x-goog-api-key"] === KEY &&
    !calls[0]!.url.includes(KEY) && !calls[0]!.body.includes(KEY) &&
    !JSON.stringify(res).includes(KEY));
  check("request uses structured schema",
    calls[0]!.body.includes("responseSchema") && calls[0]!.body.includes("application/json"));
  check("safety steps enforced on gemini draft",
    draft.steps.some((s) => s.kind === "approval") &&
    draft.steps.some((s) => s.kind === "set" && /note of what happened/i.test(s.name)) &&
    draft.steps.some((s) => /alert/i.test(s.name)));
  check("usage metered from usageMetadata",
    res.usage.requests === 1 && res.usage.totalTokens === 18);

  /* Cache: same tenant hit, other tenant miss. */
  const again = await aiAssist({ ...base, fetchFn: fn });
  check("same tenant cache hit, zero new requests",
    again.cached === true && again.usage.requests === 0 && calls.length === 1);
  const other = await aiAssist({ ...base, tenantId: "ten_test_b", fetchFn: fn });
  check("other tenant does not share cache", other.cached === false && calls.length === 2);
}

/* Repair retry: invalid then valid; invalid twice falls back. */
clearAiCache();
{
  const { fn, calls } = fakeFetch((_c, n) =>
    n === 1 ? geminiJson({ name: "Bad", steps: [{ id: "x", kind: "code", name: "Run code", fields: {} }] })
      : geminiJson(goodFlow));
  const res = await aiAssist({ ...base, tenantId: "ten_repair", fetchFn: fn });
  check("invalid answer repaired on retry", res.source === "gemini" && calls.length === 2);
  check("repair prompt carries validator errors",
    calls[1]!.body.includes("rejected by the FlowCheck validator"));
}
clearAiCache();
{
  const { fn, calls } = fakeFetch(() => geminiJson("not json at all"));
  const res = await aiAssist({ ...base, tenantId: "ten_bad", fetchFn: fn });
  check("invalid twice falls back to rules", res.source === "rules" && calls.length === 2);
}

/* 429 / timeout / 401 fallback. */
for (const [label, handler] of [
  ["429", () => new Response("quota", { status: 429 })],
  ["401", () => new Response("bad key", { status: 401 })],
  ["timeout", () => { const e = new Error("timed out"); e.name = "TimeoutError"; throw e; }],
] as const) {
  clearAiCache();
  const { fn } = fakeFetch(handler as () => Response);
  const res = await aiAssist({ ...base, tenantId: `ten_${label}`, fetchFn: fn });
  check(`${label} falls back to rules`, res.source === "rules" && !JSON.stringify(res).includes(KEY));
}

/* Redaction: secrets always, PII by default, placeholders kept. */
{
  const text = "Email sam@example.com or +1 555 123 4567, card 4242 4242 4242 4242, " +
    "api_key=sk-secretvalue123456789 for {{customer_name}}";
  const redacted = redactForAi(text);
  check("PII and secrets redacted by default",
    !redacted.includes("sam@example.com") && !redacted.includes("4242") &&
    !redacted.includes("sk-secretvalue") && redacted.includes("{{customer_name}}"));
  const piiKept = redactForAi(text, { redactPii: false });
  check("redactPii off still removes secrets", !piiKept.includes("sk-secretvalue"));
  clearAiCache();
  const { fn, calls } = fakeFetch(() => geminiJson(goodFlow));
  await aiAssist({ ...base, tenantId: "ten_redact",
    input: { problem: `Remind sam@example.com about invoice, token sk-secretvalue123456789` },
    fetchFn: fn });
  check("prompt sent to gemini is redacted",
    !calls[0]!.body.includes("sam@example.com") && !calls[0]!.body.includes("sk-secretvalue"));
}

/* Classify/draft/reply need approval; other tasks structured. */
clearAiCache();
{
  const answers: Record<string, unknown> = {
    classify: { category: "billing" },
    draft: { text: "Hi {{customer_name}}, thanks for asking." },
    reply: { text: "Sorry for the delay; a person will confirm." },
    suggest_logic: { suggestions: ["Add a condition before sending."] },
    explain_flow: { explanation: "It checks unpaid invoices, then asks you before sending." },
    fix_error: { fix: "Reconnect the account, then test with sample data." },
    setup_questions: { questions: ["Which inbox sends this?"] },
  };
  for (const [task, payload] of Object.entries(answers)) {
    const { fn } = fakeFetch(() => geminiJson(payload));
    const res = await aiAssist({
      tenantId: `ten_${task}`, task: task as typeof base.task,
      input: { problem: "Help", message: "Where is my invoice?", error: "401 unauthorized" },
      optIn: true, freeTierAcknowledged: true, apiKey: KEY, fetchFn: fn,
    });
    const data = res.data as Record<string, unknown>;
    const approvalOk = ["classify", "draft", "reply"].includes(task)
      ? data.needsApproval === true : true;
    check(`gemini ${task} structured${approvalOk ? "" : " (approval missing)"}`,
      res.source === "gemini" && approvalOk, JSON.stringify(res.data));
  }
  /* Rules fallback shapes for the same tasks. */
  for (const task of Object.keys(answers)) {
    const res = await aiAssist({
      tenantId: "ten_rules", task: task as typeof base.task,
      input: { problem: "Remind unpaid invoices", message: "Where is my invoice?", error: "429" },
      optIn: false, freeTierAcknowledged: false,
    });
    check(`rules ${task} answer present`, res.source === "rules" && res.data != null);
  }
}

console.log(`\nGemini AI: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
