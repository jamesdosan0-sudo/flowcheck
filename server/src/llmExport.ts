/* Use with any LLM: turn one FlowCheck workflow into the tool format
   every major LLM family understands, and turn any LLM's answer back
   into a checked FlowCheck workflow.

   Exports (per workflow): MCP server config + tool list, OpenAI
   function/tool JSON (strict-schema compliant), Anthropic tool JSON,
   Gemini function declaration, generic REST/OpenAPI description with
   a curl example, and a prompt pack (system prompt + tool rules +
   agent blueprint) for chat apps with no tool support.

   Creation (free models included): a prompt pack that makes any LLM
   (free Gemini, a local Ollama/LM Studio model, or any chat app)
   output FlowCheck blueprint JSON only, plus extraction from pasted
   prose/code fences, validation, and a repair prompt for the loop.

   Security rules enforced here, not just promised in copy:
   - Exports NEVER contain a real secret. Secret-shaped fields and
     values are stripped/redacted and counted in `warnings`; the API
     key is always the placeholder ${FLOWCHECK_API_KEY}.
   - The LLM gets run/read tools only. Approving a run is a separate
     scope (approvals:decide) that is never in the default export, so
     a model cannot approve its own customer sends.
   - Customer sends still wait for human approval inside FlowCheck
     (the runner's approval step), whatever the model asks for. */

export type LlmProviderId =
  | "chatgpt" | "claude" | "gemini" | "local" | "custom";

export const LLM_PROVIDERS: { id: LlmProviderId; label: string; hint: string }[] = [
  { id: "chatgpt", label: "ChatGPT / OpenAI", hint: "MCP connector or custom GPT Action" },
  { id: "claude", label: "Claude / Anthropic", hint: "Custom connector (MCP) or tool JSON" },
  { id: "gemini", label: "Gemini / Google", hint: "Function declarations, free tier works" },
  { id: "local", label: "Local model (free)", hint: "Ollama, LM Studio, llama.cpp on your machine" },
  { id: "custom", label: "Any other LLM / custom", hint: "REST API, OpenAPI, or paste the prompt pack" },
];

export type LlmScope =
  | "workflows:read" | "workflows:run" | "runs:read" | "approvals:decide";
export const DEFAULT_LLM_SCOPES: LlmScope[] = ["workflows:read", "workflows:run", "runs:read"];
export const ALL_LLM_SCOPES: LlmScope[] = [...DEFAULT_LLM_SCOPES, "approvals:decide"];

export type LlmDraftStep = { id: string; kind: string; name: string; fields: Record<string, string> };
export type LlmDraftAgent = {
  name?: string; role?: string; goal?: string; prompt?: string;
  tools?: string[]; memoryFields?: string[]; decisionRules?: string[];
  approvalPoints?: string[]; guardrails?: string[]; escalation?: string;
  setupSteps?: string[]; demo?: { from: string; text: string }[];
};
export type LlmDraft = {
  name: string;
  steps: LlmDraftStep[];
  connections?: { fromId: string; toId: string; branch: string }[];
  agent?: LlmDraftAgent;
};

const SECRET_FIELD = /(token|secret|password|passwd|apikey|api_key|accesskey|privatekey|authorization|credential|cookie|dsn|connectionstring|databaseurl)/i;
const SECRET_VALUE = /(sk-[A-Za-z0-9_-]{16,}|sk_(live|test)_[A-Za-z0-9]{16,}|AIza[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|fc_llm_[A-Za-z0-9_-]{16,})/g;

export const LLM_KEY_PLACEHOLDER = "${FLOWCHECK_API_KEY}";

/** Strip secret-shaped fields/values from a draft before it is shown
    to any LLM or written into an export file. Returns the clean draft
    plus how many things were removed, so the UI can say so plainly. */
export function redactDraftForLlm(draft: LlmDraft): { draft: LlmDraft; redactions: number } {
  let redactions = 0;
  const cleanText = (v: string): string => {
    const out = v.replace(SECRET_VALUE, () => { redactions += 1; return "[removed secret]"; });
    return out;
  };
  const steps = draft.steps.map((step) => {
    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(step.fields ?? {})) {
      if (SECRET_FIELD.test(k)) { redactions += 1; continue; }
      fields[k] = cleanText(String(v ?? ""));
    }
    return { id: step.id, kind: step.kind, name: cleanText(step.name), fields };
  });
  let agent: LlmDraftAgent | undefined;
  if (draft.agent) {
    const list = (xs?: string[]) => (xs ?? []).map(cleanText);
    agent = {
      name: draft.agent.name ? cleanText(draft.agent.name) : undefined,
      role: draft.agent.role ? cleanText(draft.agent.role) : undefined,
      goal: draft.agent.goal ? cleanText(draft.agent.goal) : undefined,
      prompt: draft.agent.prompt ? cleanText(draft.agent.prompt) : undefined,
      tools: list(draft.agent.tools),
      memoryFields: list(draft.agent.memoryFields),
      decisionRules: list(draft.agent.decisionRules),
      approvalPoints: list(draft.agent.approvalPoints),
      guardrails: list(draft.agent.guardrails),
      escalation: draft.agent.escalation ? cleanText(draft.agent.escalation) : undefined,
      setupSteps: list(draft.agent.setupSteps),
      demo: (draft.agent.demo ?? []).map((d) => ({ from: d.from, text: cleanText(d.text) })),
    };
  }
  return {
    draft: { name: cleanText(draft.name || "My workflow"), steps, connections: draft.connections, agent },
    redactions,
  };
}

/** True when text still contains a secret-shaped value. Used by tests
    and by the export path as a final belt-and-braces check. */
export function containsSecretShape(text: string): boolean {
  SECRET_VALUE.lastIndex = 0;
  return SECRET_VALUE.test(text);
}

export function toolNameFor(draftName: string, workflowId?: string): string {
  const slug = draftName.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  const base = slug ? `run_${slug}` : "run_workflow";
  return workflowId && /^(FC-|wf_)/.test(workflowId)
    ? `${base}_${workflowId.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(-12)}`.slice(0, 64)
    : base.slice(0, 64);
}

const FIELD_HINTS: Record<string, string> = {
  customer_name: "The customer's first name, exactly as they gave it.",
  customer_email: "The customer's email address.",
  customer_phone: "The customer's phone number with country code, for example +15550000000.",
  email: "Email address.",
  phone: "Phone number with country code.",
  name: "The person's name.",
  message: "The customer's message, word for word. Never rewrite or summarise it here.",
  subject: "Short subject line.",
  invoice: "Invoice number, for example INV-1042.",
  amount: "Amount as written on the invoice, for example $240.",
  status: "Current status, for example unpaid, paid, replied or no reply.",
  replied: "yes if the customer already replied, otherwise no.",
  time: "Appointment or booking time as the customer would read it.",
  date: "Date as the customer would read it.",
  appointment_time: "Appointment time as the customer would read it.",
  appointment_date: "Appointment date as the customer would read it.",
  due_date: "Due date as the customer would read it.",
  service: "The service booked or asked about.",
  need: "What the customer needs, in their words.",
  order_id: "Order number.",
  link: "The link to include, copied exactly. Never invent a link.",
  booking_link: "Booking link, copied exactly. Never invent a link.",
  payment_link: "Payment link, copied exactly. Never invent a link.",
  review_link: "Review link, copied exactly. Never invent a link.",
  team_chat_id: "Internal team chat id (optional; FlowCheck fills its alert channel if omitted).",
};
const SELF_FILLED = new Set(["business_email", "business_name", "agent_name", "staff_name", "doctor_name", "location", "address", "city", "company"]);

export type LlmInputField = { name: string; description: string; required: boolean; format?: string };

/** The data a model must supply to run this workflow: every
    {{placeholder}} in the steps, plus the recipient field each send
    step needs. Fields FlowCheck fills itself are left out. */
export function llmInputFields(draft: LlmDraft): LlmInputField[] {
  const found = new Map<string, boolean>(); // name -> required
  const add = (name: string, required: boolean) => {
    const top = name.split(".")[0] ?? "";
    if (!top || SELF_FILLED.has(top)) return;
    found.set(top, (found.get(top) ?? false) || required);
  };
  for (const step of draft.steps) {
    for (const value of Object.values(step.fields ?? {}))
      for (const m of String(value).matchAll(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g)) add(m[1] ?? "", true);
    if (step.kind === "whatsapp" || step.kind === "telegram") add("customer_phone", true);
    if (step.kind === "email") add("customer_email", true);
    if (step.kind === "if" && step.fields?.field) add(step.fields.field, false);
  }
  const fields: LlmInputField[] = [...found.entries()].map(([name, required]) => ({
    name,
    description: FIELD_HINTS[name] ?? `Value for ${name.replace(/_/g, " ")}, copied exactly from the source record. Never invent it.`,
    required,
    ...(name.includes("email") ? { format: "email" } : {}),
  }));
  const sendsToCustomer = draft.steps.some((s) => s.kind === "whatsapp" || s.kind === "email");
  if (sendsToCustomer)
    fields.push({
      name: "consent_confirmed",
      description: "true only when this customer gave permission to be messaged. If unsure, do not call the tool; ask a human.",
      required: true,
    });
  fields.push(
    {
      name: "idempotency_key",
      description: "A unique key for this one event, for example the booking or invoice id. Reusing the same key never runs the workflow twice.",
      required: true,
    },
    {
      name: "test",
      description: "true for a pretend sample run (nothing real sends). Use true first, every time, until a human says go live.",
      required: false,
    },
  );
  return fields;
}

function jsonSchema(fields: LlmInputField[], strict: boolean): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const f of fields) {
    const isBool = f.name === "consent_confirmed" || f.name === "test";
    properties[f.name] = strict
      ? { type: [isBool ? "boolean" : "string", "null"], description: f.description }
      : { type: isBool ? "boolean" : "string", description: f.description, ...(f.format ? { format: f.format } : {}) };
  }
  return {
    type: "object",
    properties,
    required: strict ? fields.map((f) => f.name) : fields.filter((f) => f.required).map((f) => f.name),
    additionalProperties: false,
  };
}

function geminiSchema(fields: LlmInputField[]): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const f of fields)
    properties[f.name] = {
      type: f.name === "consent_confirmed" || f.name === "test" ? "BOOLEAN" : "STRING",
      description: f.description,
    };
  return {
    type: "OBJECT",
    properties,
    required: fields.filter((f) => f.required).map((f) => f.name),
  };
}

export function workflowDescription(draft: LlmDraft): string {
  const steps = draft.steps.map((s) => s.name).join(" → ");
  const agent = draft.agent?.goal ? ` Agent goal: ${draft.agent.goal}` : "";
  const approval = draft.steps.some((s) => s.kind === "approval")
    ? " A human approves before anything sends to a customer; the run waits at waiting_approval until then."
    : "";
  return `Run the FlowCheck workflow "${draft.name}". Steps: ${steps}.${agent}${approval} ` +
    "Call this only with real data copied from the source record; never invent names, prices, links or availability. " +
    "Always send test=true first. The result reports the run status; waiting_approval means a person must approve in FlowCheck before anything sends.";
}

export type LlmPackOptions = {
  workflowId?: string;
  baseUrl?: string;
  provider?: LlmProviderId;
  scopes?: LlmScope[];
};

export function normalizeBaseUrl(raw?: string): string {
  const value = (raw ?? "").trim().replace(/\/+$/, "");
  if (!value) return "https://YOUR-FLOWCHECK-DOMAIN";
  try {
    const url = new URL(value);
    const local = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(url.hostname);
    if (url.protocol !== "https:" && !(local && url.protocol === "http:"))
      return "https://YOUR-FLOWCHECK-DOMAIN";
    if (url.username || url.password) return "https://YOUR-FLOWCHECK-DOMAIN";
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return "https://YOUR-FLOWCHECK-DOMAIN";
  }
}

export function providerSetupSteps(provider: LlmProviderId, baseUrl: string, toolName: string): string[] {
  const common = [
    "In FlowCheck, open My Flows → Use with any LLM and create an API key for this workspace (Pro/Lifetime/Agency). Copy it once; it is shown only at creation and stored hashed.",
    "Keep the key in the LLM app's secret/connector settings or your FLOWCHECK_API_KEY environment variable. Never paste it into a chat, a prompt, or a file you share.",
    `Run the mock test first, then one real call with test=true. A customer send waits for human approval in FlowCheck (waiting_approval) unless a person already approved the wording.`,
  ];
  switch (provider) {
    case "chatgpt":
      return [
        "ChatGPT with connectors/developer mode or a custom GPT: add an MCP connector (or a GPT Action from the REST/OpenAPI export) pointing at the MCP URL below.",
        `Set the connector URL to ${baseUrl}/api/mcp and authentication to Bearer token with your FlowCheck API key.`,
        `Ask ChatGPT to list tools; you should see ${toolName}. Consumer plans without connector/Action access can use the prompt pack instead and paste results back.`,
        ...common,
      ];
    case "claude":
      return [
        "Claude: Settings → Connectors → Add custom connector, or add the MCP config JSON below to your MCP client (Claude Code / desktop config).",
        `Connector URL: ${baseUrl}/api/mcp with header Authorization: Bearer <your FlowCheck API key>.`,
        `Start a new chat and confirm the ${toolName} tool appears before asking Claude to run anything.`,
        ...common,
      ];
    case "gemini":
      return [
        "Gemini API / AI Studio: add the Gemini function declaration below to your model's tools (function calling). The free Gemini tier can call functions; your own free key is enough.",
        `When Gemini returns a function call for ${toolName}, POST its arguments to ${baseUrl}/api/llm/invoke with your FlowCheck API key, then send the JSON result back as the function response.`,
        "Gemini in a plain chat window cannot call tools; paste the prompt pack there instead, or use AI Studio/API for real tool calls.",
        ...common,
      ];
    case "local":
      return [
        "Local models (Ollama, LM Studio, llama.cpp): load a model that supports tool/function calling, then give it the OpenAI tool JSON below (these servers speak the OpenAI-compatible chat format).",
        `When the model emits a tool call for ${toolName}, your local app POSTs the arguments to ${baseUrl}/api/llm/invoke. For a fully local setup, run FlowCheck standalone on the same machine and use http://localhost:3000 as the base URL.`,
        "No paid key is needed for the model itself. The FlowCheck API key still protects your workspace; keep it in an environment variable.",
        ...common,
      ];
    case "custom":
    default:
      return [
        "Any LLM with tool calling: use the format it speaks (MCP, OpenAI tools, Anthropic tools, Gemini declarations) from the tabs below.",
        `No tool support? Paste the prompt pack into the chat. The model will produce the exact JSON to POST to ${baseUrl}/api/llm/invoke, or a FlowCheck blueprint you can import.`,
        "Custom OpenAI-compatible endpoints (your own server or a gateway) work the same way: tool JSON in, invoke call out.",
        ...common,
      ];
  }
}

export function promptPack(draft: LlmDraft, opts: LlmPackOptions & { toolName: string; fields: LlmInputField[] }): string {
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const agent = draft.agent;
  const lines: string[] = [
    `# Use the "${draft.name}" workflow from any LLM`,
    "",
    "Paste this whole pack as the system prompt (or first message) in ChatGPT, Claude, Gemini, a local model, or any other LLM.",
    "It teaches the model when to run this FlowCheck workflow, what data to supply, and what never to do.",
    "",
    "## System prompt",
    "",
    agent?.prompt
      ? agent.prompt
      : `You are a careful assistant for the "${draft.name}" workflow. Use only facts the business gave you. Never invent prices, availability, links or outcomes. Keep replies short and plain. If unsure, ask a human to confirm.`,
    "",
    `Workflow: ${draft.name}`,
    `Steps, in order: ${draft.steps.map((s, i) => `${i + 1}. ${s.name} (${s.kind})`).join("  ")}`,
  ];
  if (agent?.name) lines.push(`Agent: ${agent.name}${agent.role ? ` — ${agent.role}` : ""}`);
  if (agent?.goal) lines.push(`Goal: ${agent.goal}`);
  if (agent?.decisionRules?.length) lines.push("", "Decision rules:", ...agent.decisionRules.map((r) => `- ${r}`));
  if (agent?.guardrails?.length) lines.push("", "Guardrails:", ...agent.guardrails.map((r) => `- ${r}`));
  if (agent?.approvalPoints?.length) lines.push("", "Human approval points:", ...agent.approvalPoints.map((r) => `- ${r}`));
  if (agent?.escalation) lines.push("", `Escalation: ${agent.escalation}`);
  lines.push(
    "",
    "## Tool rules (follow exactly)",
    "",
    `- To run the workflow, call the tool \`${opts.toolName}\` if you have tool calling. If you do not, output ONLY a JSON object shaped like the example below and tell the human to POST it to ${baseUrl}/api/llm/invoke with their FlowCheck API key. Never ask for, print, or guess the API key.`,
    "- Copy every value exactly from the source record. If a required value is missing, ask one short question and stop. Never invent a name, phone, email, price, link, date or availability.",
    "- Always run with \"test\": true first. Only run with \"test\": false when a human explicitly says go live for this exact event.",
    "- One event, one idempotency_key. If you are unsure whether a call already happened, reuse the same key; FlowCheck will not run it twice.",
    "- If the result status is waiting_approval, tell the human: \"Waiting for your approval in FlowCheck. Nothing has sent yet.\" Never claim a message sent before the result says so.",
    "- If consent_confirmed would be false or unknown for a customer message, do not call the tool. Ask a human.",
    "",
    "## Required data",
    "",
    ...opts.fields.map((f) => `- \`${f.name}\`${f.required ? " (required)" : " (optional)"}: ${f.description}`),
    "",
    "## Example call (sample data only)",
    "",
    "```json",
    JSON.stringify({
      workflowId: opts.workflowId ?? "YOUR_WORKFLOW_ID_FROM_MY_FLOWS",
      input: Object.fromEntries(opts.fields.map((f) => [f.name,
        f.name === "test" ? true
          : f.name === "consent_confirmed" ? true
          : f.name === "idempotency_key" ? "sample-event-1"
          : f.name === "customer_email" ? "sam@example.com"
          : f.name === "customer_phone" ? "+15550000000"
          : f.name === "customer_name" || f.name === "name" ? "Sam"
          : `<${f.name}>`])),
      test: true,
    }, null, 2),
    "```",
    "",
    "## Setup checklist for the human",
    "",
    "1. Add this workflow to My Flows and connect the accounts its steps ask for.",
    "2. Create a FlowCheck API key (My Flows → Use with any LLM). Pro/Lifetime/Agency; scopes workflows:run + runs:read are enough for most models.",
    "3. Give the model the tool JSON for its family, or paste this pack into a plain chat.",
    "4. Mock test, then test=true, then approve the first real send yourself and watch the first week.",
  );
  if (agent?.setupSteps?.length)
    lines.push("", "Agent setup steps:", ...agent.setupSteps.map((s, i) => `${i + 1}. ${s}`));
  if (agent?.demo?.length)
    lines.push("", "Demo conversation:", ...agent.demo.map((d) => `- ${d.from}: ${d.text}`));
  return lines.join("\n");
}

export type LlmPack = {
  toolName: string;
  workflowName: string;
  provider: LlmProviderId;
  baseUrl: string;
  scopes: LlmScope[];
  requiredFields: LlmInputField[];
  setupSteps: string[];
  warnings: string[];
  formats: {
    mcp: string;
    openai: string;
    anthropic: string;
    gemini: string;
    rest: string;
    promptPack: string;
  };
};

/** Build every export format for one workflow. Pure and deterministic:
    the same draft always produces the same pack, with no secret in it. */
export function buildLlmPack(rawDraft: LlmDraft, opts: LlmPackOptions = {}): LlmPack {
  const { draft, redactions } = redactDraftForLlm(rawDraft);
  const provider = opts.provider ?? "custom";
  const baseUrl = normalizeBaseUrl(opts.baseUrl);
  const scopes = (opts.scopes?.length ? opts.scopes : DEFAULT_LLM_SCOPES)
    .filter((s): s is LlmScope => (ALL_LLM_SCOPES as string[]).includes(s));
  const toolName = toolNameFor(draft.name, opts.workflowId);
  const fields = llmInputFields(draft);
  const description = workflowDescription(draft);
  const workflowId = opts.workflowId ?? "YOUR_WORKFLOW_ID_FROM_MY_FLOWS";

  const runTool = { name: toolName, description, inputSchema: jsonSchema(fields, false) };
  const statusTool = {
    name: "flowcheck_run_status",
    description: "Check a FlowCheck run by runId. Use after a run that returned waiting_approval or waiting_delay; never assume a message sent.",
    inputSchema: {
      type: "object",
      properties: { runId: { type: "string", description: "The runId returned by the run tool." } },
      required: ["runId"], additionalProperties: false,
    },
  };
  const listTool = {
    name: "flowcheck_list_workflows",
    description: "List the workflows this API key may run, with their tool names and required fields.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  };
  const approveTool = {
    name: "flowcheck_approve_run",
    description: "Approve a run waiting for approval. Only present when the API key was explicitly granted approvals:decide; a model must never approve its own sends by default.",
    inputSchema: {
      type: "object",
      properties: { runId: { type: "string", description: "The waiting runId." } },
      required: ["runId"], additionalProperties: false,
    },
  };
  const tools = [
    ...(scopes.includes("workflows:run") ? [runTool] : []),
    ...(scopes.includes("runs:read") ? [statusTool] : []),
    ...(scopes.includes("workflows:read") ? [listTool] : []),
    ...(scopes.includes("approvals:decide") ? [approveTool] : []),
  ];

  const mcp = {
    mcpServers: {
      flowcheck: {
        url: `${baseUrl}/api/mcp`,
        headers: { Authorization: `Bearer ${LLM_KEY_PLACEHOLDER}` },
      },
    },
    tools,
    notes: [
      "Remote MCP over HTTPS (JSON-RPC: initialize, tools/list, tools/call). Replace the key placeholder in your connector/secret settings, never in a shared file.",
      `This workflow's tool is ${toolName}; workflowId ${workflowId}.`,
      "Customer sends wait for human approval inside FlowCheck. Approving is not in the default scopes.",
    ],
  };
  const openai = {
    tools: tools.map((t) => ({
      type: "function",
      name: t.name,
      description: t.description,
      parameters: t.name === toolName ? jsonSchema(fields, true) : t.inputSchema,
      strict: t.name === toolName,
    })),
    notes: [
      "OpenAI Responses/Chat Completions function tools. The run tool uses a strict schema (every field present, null when unknown).",
      `Execute a ${toolName} call by POSTing its arguments to ${baseUrl}/api/llm/invoke with workflowId "${workflowId}" and your FlowCheck API key, then return the JSON result as the tool output.`,
    ],
  };
  const anthropic = {
    tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema })),
    notes: [
      "Anthropic Messages API tool definitions. Execute tool_use blocks by POSTing to the FlowCheck invoke endpoint, then return a tool_result with the JSON result.",
      `Invoke endpoint: POST ${baseUrl}/api/llm/invoke with workflowId "${workflowId}".`,
    ],
  };
  const gemini = {
    tools: [{
      functionDeclarations: tools.map((t) => ({
        name: t.name,
        description: t.description,
        parameters: t.name === toolName ? geminiSchema(fields) : {
          type: "OBJECT",
          properties: Object.fromEntries(Object.entries(
            (t.inputSchema as { properties?: Record<string, { description?: string }> }).properties ?? {},
          ).map(([k, v]) => [k, { type: "STRING", description: v.description ?? k }])),
          required: (t.inputSchema as { required?: string[] }).required ?? [],
        },
      })),
    }],
    notes: [
      "Gemini function declarations (AI Studio / Gemini API, free tier included). Execute a functionCall by POSTing its args to the FlowCheck invoke endpoint and return the result as functionResponse.",
      `Invoke endpoint: POST ${baseUrl}/api/llm/invoke with workflowId "${workflowId}".`,
    ],
  };
  const rest = {
    openapi: "3.1.0",
    info: { title: `FlowCheck workflow: ${draft.name}`, version: "1.0.0" },
    servers: [{ url: baseUrl }],
    paths: {
      "/api/llm/invoke": {
        post: {
          operationId: toolName,
          summary: description,
          security: [{ flowcheckApiKey: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    workflowId: { type: "string", example: workflowId },
                    input: jsonSchema(fields, false),
                    test: { type: "boolean", default: true },
                  },
                  required: ["workflowId", "input"],
                  additionalProperties: false,
                },
              },
            },
          },
          responses: {
            "200": { description: "Run result: status, runId, step summary. waiting_approval means a human must approve in FlowCheck." },
            "400": { description: "Missing required data, named in the message. Nothing ran." },
            "401": { description: "Missing, revoked or expired API key. Nothing ran." },
            "403": { description: "Key scope or workflow allowlist does not permit this call. Nothing ran." },
            "429": { description: "Rate limit for this key. Nothing ran; retry later with the same idempotency_key." },
          },
        },
      },
      "/api/llm/tools": {
        post: {
          operationId: "flowcheck_list_workflows",
          summary: "List workflows this API key may run, with tool definitions.",
          security: [{ flowcheckApiKey: [] }],
          responses: { "200": { description: "Tool list for this key." } },
        },
      },
      "/api/llm/run-status": {
        post: {
          operationId: "flowcheck_run_status",
          summary: "Check a run by runId.",
          security: [{ flowcheckApiKey: [] }],
          responses: { "200": { description: "Run status and step summary." } },
        },
      },
    },
    components: {
      securitySchemes: {
        flowcheckApiKey: { type: "http", scheme: "bearer", description: "FlowCheck API key (My Flows → Use with any LLM). Keep it in secret settings only." },
      },
    },
    curlExample: [
      `curl -X POST ${baseUrl}/api/llm/invoke \\`,
      `  -H "Authorization: Bearer $FLOWCHECK_API_KEY" \\`,
      `  -H "Content-Type: application/json" \\`,
      `  -d '{"workflowId":"${workflowId}","test":true,"input":{"idempotency_key":"sample-event-1","test":true}}'`,
    ].join("\n"),
  };

  const pack: LlmPack = {
    toolName,
    workflowName: draft.name,
    provider,
    baseUrl,
    scopes,
    requiredFields: fields,
    setupSteps: providerSetupSteps(provider, baseUrl, toolName),
    warnings: [
      ...(redactions ? [`${redactions} secret-shaped field/value(s) were removed from this export. Connect accounts in FlowCheck integration settings instead.`] : []),
      "This export contains no API key and no credentials. The key placeholder must be replaced only inside your LLM app's secret/connector settings.",
      baseUrl.includes("YOUR-FLOWCHECK-DOMAIN")
        ? "Replace YOUR-FLOWCHECK-DOMAIN with your deployed FlowCheck address (or http://localhost:3000 for a local standalone server) before connecting."
        : "",
      "Live calls need a deployed FlowCheck with this workflow in My Flows and a workspace API key (Pro/Lifetime/Agency). The prompt pack and mock test work anywhere, free.",
    ].filter(Boolean),
    formats: {
      mcp: JSON.stringify(mcp, null, 2),
      openai: JSON.stringify(openai, null, 2),
      anthropic: JSON.stringify(anthropic, null, 2),
      gemini: JSON.stringify(gemini, null, 2),
      rest: JSON.stringify(rest, null, 2),
      promptPack: promptPack(draft, { ...opts, toolName, fields }),
    },
  };
  for (const text of Object.values(pack.formats))
    if (containsSecretShape(text))
      throw new Error("Export blocked: a secret-shaped value survived redaction. Remove it from the workflow and export again.");
  return pack;
}

/** Pretend tool call: validates the model's arguments and walks the
    steps without sending anything. This is the mock test in the UI. */
export function mockLlmToolCall(rawDraft: LlmDraft, input: Record<string, unknown> = {}): {
  ok: boolean; status: string; message: string; missingFields: string[];
  steps: { name: string; kind: string; status: string; detail: string }[];
} {
  const { draft } = redactDraftForLlm(rawDraft);
  const fields = llmInputFields(draft);
  const missing = fields.filter((f) => f.required && f.name !== "consent_confirmed" &&
    (input[f.name] === undefined || input[f.name] === null || String(input[f.name]).trim() === ""))
    .map((f) => f.name);
  if (fields.some((f) => f.name === "consent_confirmed") && input.consent_confirmed !== true)
    missing.push("consent_confirmed");
  if (missing.length)
    return {
      ok: false, status: "missing_data", missingFields: missing, steps: [],
      message: `Mock test stopped before running: still needed ${missing.join(", ")}. Nothing was sent. Give the model the real values, never invented ones.`,
    };
  const steps: { name: string; kind: string; status: string; detail: string }[] = [];
  let waitingApproval = false;
  for (const step of draft.steps) {
    if (waitingApproval) {
      steps.push({ name: step.name, kind: step.kind, status: "waiting", detail: "Runs only after a human approves in FlowCheck." });
      continue;
    }
    if (step.kind === "approval") {
      waitingApproval = true;
      steps.push({ name: step.name, kind: step.kind, status: "waiting_approval", detail: "Mock run pauses here. A person approves; the model cannot approve its own send." });
      continue;
    }
    steps.push({
      name: step.name, kind: step.kind, status: "done (mock)",
      detail: ["whatsapp", "email", "slack", "telegram"].includes(step.kind)
        ? "Pretend send with sample data. Nothing real was sent."
        : "Pretend step completed with sample data.",
    });
  }
  return {
    ok: true,
    status: waitingApproval ? "waiting_approval" : "done",
    missingFields: [],
    steps,
    message: waitingApproval
      ? "Mock test passed and paused at human approval, exactly like a live run. Nothing real sent."
      : "Mock test passed with pretend connections. Nothing real sent. Run test=true live next, then approve the first real send yourself.",
  };
}

/* ------------------------------------------------------------------ */
/* Free LLM creation: make any model output FlowCheck JSON, then      */
/* extract, validate and repair it. No paid key required anywhere.    */
/* ------------------------------------------------------------------ */

export const BLUEPRINT_STEP_KINDS = [
  "manual", "schedule", "webhook", "fetch", "if", "approval", "ai",
  "whatsapp", "email", "slack", "telegram", "sheets", "calendar",
  "wait", "loop", "merge", "set",
] as const;

export function creationPromptPack(problem: string): string {
  const job = problem.trim() || "<describe the job in plain words>";
  return [
    "# Create a FlowCheck workflow with any LLM (free models welcome)",
    "",
    "Paste this whole pack into ChatGPT, Claude, Gemini (free tier), a local Ollama/LM Studio model,",
    "or any other LLM. It must reply with FlowCheck blueprint JSON only. Then paste its reply back",
    "into FlowCheck (Create → Free LLM create → Paste from any LLM). FlowCheck checks and repairs it.",
    "No paid API key is needed for this path. Do not include passwords, API keys or real customer data.",
    "",
    "## Prompt to send the model",
    "",
    `Build a FlowCheck workflow for this job: ${job}`,
    "",
    "Reply with ONLY one JSON object, no markdown fences, no explanation, in exactly this shape:",
    "",
    "```json",
    JSON.stringify({
      format: "flowcheck-blueprint",
      version: 2,
      name: "Short workflow name",
      steps: [
        { id: "start-1", kind: "schedule", name: "Every morning", fields: { scheduleNote: "Every day at 9am" } },
        { id: "fetch-1", kind: "fetch", name: "Get the records", fields: { sourceNote: "Due records with contact details and permission to message them" } },
        { id: "check-1", kind: "if", name: "Only if still needed", fields: { conditionNote: "Only if not already handled and the customer has not opted out" } },
        { id: "approve-1", kind: "approval", name: "Ask my approval", fields: { approverNote: "I approve before anything sends to a customer" } },
        { id: "send-1", kind: "whatsapp", name: "Send the message", fields: { recipientPhoneNumber: "{{customer_phone}}", textBody: "Hi {{customer_name}}, thanks for getting in touch." } },
        { id: "log-1", kind: "sheets", name: "Log the outcome", fields: { sheetNote: "Outcome log" } },
        { id: "alert-1", kind: "slack", name: "Alert me if it fails", fields: { channelId: "#my-alerts", text: "Something did not send. Please check before retrying." } },
      ],
    }, null, 2),
    "```",
    "",
    "Rules:",
    `- Step kind must be one of: ${BLUEPRINT_STEP_KINDS.join(", ")}. No code steps, no raw API steps.`,
    "- First step is a trigger: manual, schedule or webhook. 3 to 12 steps total. Every step id unique.",
    "- Always include, in this order around any customer message: a fetch/get-records step when records are needed, an if check (not already handled, consent present, not opted out), an approval step BEFORE the first whatsapp/email step, a log step, and a failure-alert step.",
    "- Message fields use placeholders like {{customer_name}}, {{customer_phone}}, {{customer_email}}. Never invent real names, prices, links, dates or availability; write \"<add your price>\" style placeholders for business facts.",
    "- Email steps need fromEmail \"{{business_email}}\", toEmail \"{{customer_email}}\", subject and text. WhatsApp steps need recipientPhoneNumber \"{{customer_phone}}\" and textBody.",
    "- Never include passwords, tokens, API keys or credentials anywhere.",
    "- Output JSON only. If you cannot build it, output {\"error\":\"one short reason\"}.",
  ].join("\n");
}

export function repairPrompt(raw: string, errors: string[]): string {
  return [
    "Your FlowCheck blueprint JSON failed validation. Fix ONLY these problems and reply with the complete corrected JSON object only, no markdown, no explanation:",
    ...errors.map((e) => `- ${e}`),
    "",
    "Your previous JSON:",
    raw.slice(0, 12000),
  ].join("\n");
}

/** Pull a JSON object out of whatever a model replied: raw JSON, a
    markdown fence, or prose around the object. Returns null when no
    balanced object exists. */
export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const text = raw.trim().slice(0, 200_000);
  const candidates: string[] = [];
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fence?.[1]) candidates.push(fence[1].trim());
  candidates.push(text);
  const start = text.indexOf("{");
  if (start >= 0) {
    let depth = 0, inString = false, escaped = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i]!;
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === "\"") inString = false;
        continue;
      }
      if (ch === "\"") inString = true;
      else if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) { candidates.push(text.slice(start, i + 1)); break; }
      }
    }
  }
  for (const candidate of candidates) {
    try {
      const value = JSON.parse(candidate) as unknown;
      if (value && typeof value === "object" && !Array.isArray(value))
        return value as Record<string, unknown>;
    } catch { /* try next candidate */ }
  }
  return null;
}
