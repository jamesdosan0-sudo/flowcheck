/* Public LLM API: POST /api/llm/invoke, /api/llm/tools,
   /api/llm/run-status, /api/llm/approve and /api/llm/mcp
   (also rewritten as /api/mcp). Authenticated only by a per-tenant
   FlowCheck API key (Authorization: Bearer fc_llm_… or
   x-flowcheck-api-key). No session cookie is accepted here, so a
   browser session can never be ridden by an LLM connector.
   Scopes, workflow allowlist, per-key rate limit, audit and human
   approval all live in production/lib/llmApi.ts + workspace.ts. */

import { getDb } from "../../production/lib/db.js";
import { BODY_LIMITS, json, readJson } from "../../production/lib/http.js";
import { handleLlmApi } from "../../production/lib/workspace.js";
import { config } from "../../production/lib/config.js";

const hits = new Map<string, { start: number; count: number }>();
function ipRateLimited(ip: string): boolean {
  const now = Date.now();
  const bucket = hits.get(ip);
  if (!bucket || bucket.start + 3600_000 <= now) {
    hits.set(ip, { start: now, count: 1 });
    if (hits.size > 5000) for (const [k, b] of hits) if (b.start + 3600_000 <= now) hits.delete(k);
    return false;
  }
  bucket.count += 1;
  return bucket.count > 600;
}

export async function POST(req: Request, context?: { params?: { action?: string } }): Promise<Response> {
  const url = new URL(req.url);
  const action = context?.params?.action ??
    decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() ?? "");
  const ip = req.headers.get("x-real-ip") ?? "unknown";
  if (ipRateLimited(ip))
    return json({ ok: false, message: "Too many LLM API calls from this connection this hour. Nothing ran; retry later." }, 429);
  const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "") ||
    (req.headers.get("x-flowcheck-api-key") ?? "");
  let body: Record<string, unknown> = {};
  try {
    const parsed = await readJson(req, BODY_LIMITS.workspace);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      body = parsed as Record<string, unknown>;
  } catch {
    return json({ ok: false, message: "Send a JSON object as the request body." }, 400);
  }
  try {
    const baseUrl = config.siteUrl || `${url.protocol}//${url.host}`;
    const outcome = await handleLlmApi(getDb(), action, bearer, body, baseUrl);
    return json(outcome.body, outcome.status);
  } catch {
    return json({ ok: false, message: "LLM API call failed. Nothing was sent; retry with the same idempotency_key." }, 500);
  }
}

export async function GET(): Promise<Response> {
  return json({
    ok: true,
    service: "FlowCheck LLM API",
    endpoints: ["POST /api/llm/invoke", "POST /api/llm/tools", "POST /api/llm/run-status", "POST /api/mcp"],
    auth: "Authorization: Bearer <FlowCheck API key from My Flows → Use with any LLM>",
    note: "Customer sends wait for human approval in FlowCheck. Always test=true first.",
  });
}
