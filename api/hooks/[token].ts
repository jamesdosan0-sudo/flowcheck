/* Inbound webhook trigger: POST /hooks/<token> with header
   x-flowcheck-secret (or Authorization: Bearer <secret>) and an
   Idempotency-Key header. Tenant/workflow resolve from the hashed
   token server-side; caller-supplied ids are never trusted. */

import { getDb } from "../../production/lib/db.js";
import { BODY_LIMITS, json, readJson } from "../../production/lib/http.js";
import { handleWebhookTrigger } from "../../production/lib/workspace.js";

const hits = new Map<string, { start: number; count: number }>();
function rateLimited(token: string): boolean {
  const now = Date.now();
  const bucket = hits.get(token);
  if (!bucket || bucket.start + 3600_000 <= now) {
    hits.set(token, { start: now, count: 1 });
    if (hits.size > 5000) for (const [k, b] of hits) if (b.start + 3600_000 <= now) hits.delete(k);
    return false;
  }
  bucket.count += 1;
  return bucket.count > 120;
}

export async function POST(req: Request, context?: { params?: { token?: string } }): Promise<Response> {
  const url = new URL(req.url);
  const token = context?.params?.token ??
    url.searchParams.get("token") ??
    decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() ?? "");
  if (rateLimited(token))
    return json({ ok: false, message: "Too many webhook calls this hour. Nothing ran; retry later." }, 429);
  const secret = req.headers.get("x-flowcheck-secret") ??
    (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const idempotencyKey = req.headers.get("idempotency-key") ?? "";
  let event: Record<string, unknown> = {};
  try {
    const body = await readJson(req, BODY_LIMITS.webhook);
    if (body && typeof body === "object" && !Array.isArray(body))
      event = body as Record<string, unknown>;
  } catch {
    return json({ ok: false, message: "Send a JSON object as the webhook body." }, 400);
  }
  try {
    const outcome = await handleWebhookTrigger(getDb(), token, secret, idempotencyKey, event);
    return json(outcome.body, outcome.status);
  } catch {
    return json({ ok: false, message: "Webhook trigger failed. Nothing was sent; retry with the same Idempotency-Key." }, 500);
  }
}
