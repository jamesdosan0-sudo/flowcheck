# Use with any LLM + Free LLM create (v0.7.0)

Every FlowCheck workflow can be added to any LLM model, every LLM
provider can connect to FlowCheck, and even free models can create
workflows for free. Prepared and locally tested; not publicly
launched. Domain, deploy, payments, live email/connectors and real
provider accounts remain external gates. No live provider call with a
real key was made for this feature; adapters are verified with fake
fetch, and the in-product Test button proves a chosen model answers.

## Use a workflow with any LLM

On any library card, in the builder, and on each My Flow:
**Use with any LLM**. Provider picker: ChatGPT, Claude, Gemini
(free), Local (free), Any other LLM. Export formats, copy or
download:

- MCP server config + tools (`POST /api/mcp`, JSON-RPC initialize,
  ping, tools/list, tools/call)
- OpenAI function/tool JSON (strict schema)
- Anthropic tool JSON (`input_schema`)
- Gemini function declarations (AI Studio / Gemini API)
- Generic REST API (OpenAPI 3.1, `POST /api/llm/invoke`,
  `/api/llm/tools`, `/api/llm/run-status`)
- Prompt pack (system prompt, agent goal/rules/guardrails, tool
  rules, required data, example call, setup checklist) for plain
  chats without connectors

Exports contain no API key and no credentials; secret-shaped fields
and values are stripped and counted in warnings. The key placeholder
`${FLOWCHECK_API_KEY}` is replaced only inside the LLM app's
secret/connector settings. A mock test walks the steps with sample
data and pauses at human approval; nothing real sends.

Entitlement: library workflow tool packs (flagship, premium, full
normal) are Pro server-side. Your own builder draft export and My
Flow export are available without that lock. Live FlowCheck API keys
are Pro/Lifetime/Agency.

Honest limits: consumer ChatGPT/Claude/Gemini plans without
connector, Action or API access cannot call tools; use the prompt
pack there. Gemini plain chat cannot call functions; AI Studio or
the Gemini API can.

## FlowCheck API keys (per tenant)

My Flows → Use with any LLM → API keys. One key per LLM app, shown
once, stored SHA-256 hashed. Scopes: `workflows:read`,
`workflows:run`, `runs:read` by default; `approvals:decide` only
when the owner explicitly grants it, so a model cannot approve its
own customer sends by default. Optional workflow allowlist,
per-key hourly rate limit, expiry, revoke, last-used, and an audit
log of every call (action, status, workflow/key ids, field names
only, never content or secrets). Invoke requires an
`idempotency_key`; retries never run twice. Customer sends still go
through consent/opt-out, missing-data refusal, quiet hours, plan
limits and human approval.

## Connect each LLM model (provider matrix)

OpenAI, Anthropic, Gemini, xAI, Meta Llama, Mistral, DeepSeek,
Qwen, Cohere, OpenRouter, Ollama, LM Studio, and custom
OpenAI-compatible endpoints. Each: free/free-tier/BYOK-paid label,
model picker (suggestions, editable; the test call proves the
model), base URL, connect with your own key (BYOK encrypted in the
vault as `llm:<provider>`, Gemini reuses the existing Gemini key),
test, create workflow, use workflow, disconnect, fallback order.
Auto creation tries connected hosted providers in fallback order,
each with prompt → checker → one repair round, then built-in rules.
Every attempt is reported; no silent switch.

Hosted calls are server-side with SSRF/egress guards (HTTPS, no URL
credentials, no private/metadata hosts). Ollama/LM Studio/localhost
are browser-direct by default because a hosted server cannot and
must not dial a user's machine; self-hosted operators may set
`FC_ALLOW_LOCAL_LLM=1`. Daily hosted-call quotas: Free 20, Pro and
Lifetime 200, Agency 1000. Rules, paste and local-browser creation
are free and uncounted.

Privacy: hosted creation needs acknowledgement. Secrets are always
removed and personal details redacted by default before sending.
Free tiers (especially Gemini free) may use content to improve the
provider's products and human reviewers may read it. Never send
sensitive customer data.

## Free LLM create (no paid key required)

- Gemini free/BYOK and any connected provider (above)
- Local Ollama (`http://localhost:11434/v1`) or LM Studio
  (`http://localhost:1234/v1`) from the browser; allow this origin
  (`OLLAMA_ORIGINS`, LM Studio CORS) if the browser is blocked
- Custom OpenAI-compatible endpoint from the browser; its key stays
  in page memory and goes only to that endpoint
- Paste from any LLM: raw JSON, code fence, or prose around JSON;
  the checker validates, adds approval/log/failure-alert steps, and
  returns exact errors plus a repair prompt when refused. Code and
  raw HTTP steps and secrets are refused.
- Prompt pack that makes any free or paid LLM reply with FlowCheck
  blueprint JSON only
- Built-in rules fallback, always free

## Storage

Migration `0011_llm_any_model` (SQLite + Postgres): `llm_api_keys`
(hashed keys, scopes, allowlist, rate limit, expiry),
`llm_provider_settings` (model/base URL/fallback order, no secret),
`llm_api_calls` (audit + quota). BYOK keys live encrypted in
`integration_credentials` and do not consume integration slots.
Account deletion removes keys, settings and call rows.

## Tests

`production/tests/llm-any-model.ts`: export formats, secret
redaction, mock approval, creation prompt/extract/validate/repair,
all 13 providers, native Anthropic/Cohere adapters, error handling,
SSRF/localhost rules, fallback chain, BYOK encryption, entitlement
locks, API keys, scopes, allowlist, idempotency, rate limit,
revoke, MCP, audit. Fake fetch and dummy accounts only.
