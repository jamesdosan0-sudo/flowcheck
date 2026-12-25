import { getDb } from "../../production/lib/db.js";
import { BODY_LIMITS, fail, json, readBodyLimited } from "../../production/lib/http.js";
import { handleWebhook } from "../../production/lib/payments.js";
import { suppressEmail } from "../../production/lib/launch.js";
import { timingSafeEqual } from "node:crypto";

/* Webhooks. FlowCheck is free and ad-supported: there is no checkout,
   so payment-provider webhooks are refused and grant nothing. The
   email bounce/complaint webhook stays, shared-secret authenticated.
   Raw body limits still apply before anything else. */
export async function POST(req: Request): Promise<Response> {
  try {
    const provider = new URL(req.url).pathname.split("/").pop() ?? "";
    const raw = await readBodyLimited(req, BODY_LIMITS.webhook);
    if (provider === "email") {
      /* Bounce/complaint suppression: shared-secret authenticated,
         fail closed when the secret is not configured. */
      const secret = process.env.FC_EMAIL_WEBHOOK_SECRET ?? "";
      const given = req.headers.get("x-flowcheck-secret") ?? "";
      const ok = secret.length >= 16 && given.length === secret.length &&
        timingSafeEqual(Buffer.from(given), Buffer.from(secret));
      if (!ok) return json({ ok: false, message: "Email webhook not authenticated." }, 401);
      const event = JSON.parse(raw || "{}") as Record<string, unknown>;
      const type = String(event.type ?? event.event ?? "").toLowerCase();
      const email = String(event.email ?? event.recipient ?? "").toLowerCase();
      if (email && /(bounce|complaint|spam|suppress)/.test(type)) {
        await suppressEmail(getDb(), email, type.slice(0, 100));
        return json({ ok: true, suppressed: true }, 200);
      }
      return json({ ok: true, suppressed: false }, 200);
    }
    void handleWebhook;
    return json({ ok: false, message: "FlowCheck is free with no subscription, so payment webhooks are not accepted and nothing is granted." }, 410);
  } catch (err) { return fail(err); }
}
