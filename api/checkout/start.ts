import { csrfProblem, json } from "../../production/lib/http.js";

/* FlowCheck is free for everyone, supported by advertising. There is
   no checkout, subscription or paywall, and legacy payment settings
   cannot re-enable one. This endpoint only says so plainly. */
export async function POST(req: Request): Promise<Response> {
  const csrf = csrfProblem(req);
  if (csrf) return json({ ok: false, message: csrf }, 403);
  return json({
    ok: false,
    message: "FlowCheck is free with no login and no subscription, so there is nothing to buy and no payment is taken. The site is supported by clearly labelled advertising.",
  }, 410);
}
