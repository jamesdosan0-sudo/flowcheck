import { dispatch } from "../production/lib/dispatch.js";
import { getDb } from "../production/lib/db.js";
import { BODY_LIMITS, csrfProblem, fail, HttpError, json, readJson } from "../production/lib/http.js";

/* Explicit allowlist: prototype names (toString, constructor,
   __proto__, hasOwnProperty) and anything unknown are a plain 400
   with no internal error text (24 Dec deploy QA). */
export const ACTION_NAMES = new Set([
  "getHome", "flagshipTeasers", "ownLibrary", "describeRecommend",
  "getAgents", "analyzeBlueprint", "submitEntry", "foundingStats",
  "trackEvent", "metricsSummary", "saveWorkflow", "listSaved", "aiStatus", "aiAssist",
]);

export async function POST(req: Request): Promise<Response> {
  try {
    const csrf = csrfProblem(req);
    if (csrf) return json({ ok: false, message: csrf }, 403);
    const body = await readJson(req, BODY_LIMITS.actions);
    const action = typeof body.action === "string" ? body.action : "";
    if (!ACTION_NAMES.has(action))
      throw new HttpError(400, "Unknown action.");
    if (body.args !== undefined && (typeof body.args !== "object" || body.args === null || Array.isArray(body.args)))
      throw new HttpError(400, "That request could not be read. Check it and try again.");
    const args = (body.args ?? {}) as Record<string, unknown>;
    return json(await dispatch(getDb(), req, action, args));
  } catch (e) {
    return fail(e);
  }
}
