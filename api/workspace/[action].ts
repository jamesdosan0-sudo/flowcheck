import { rateLimit, sessionUser } from "../../production/lib/accounts.js";
import { getDb } from "../../production/lib/db.js";
import { BODY_LIMITS, clientIp, csrfProblem, fail, json, readJson } from "../../production/lib/http.js";
import { handleWorkspace } from "../../production/lib/workspace.js";

/* Workspace (tenant) API: dashboard, members/roles, tenant-scoped
   workflows/runs, encrypted integration credentials and billing.
   Authorization and tenant filtering live in handleWorkspace. */
export async function POST(req: Request): Promise<Response> {
  try {
    const csrf = csrfProblem(req);
    if (csrf) return json({ ok: false, message: csrf }, 403);
    const db = getDb();
    const user = await sessionUser(db, req);
    if (!user) return json({ ok: false, message: "Log in first." }, 401);
    if (!(await rateLimit(db, `workspace:${user.id}:${clientIp(req)}`, 300, 3600_000)))
      return json({ ok: false, message: "Too many workspace requests. Try again later." }, 429);
    const action = new URL(req.url).pathname.split("/").pop() ?? "";
    const body = await readJson(req, BODY_LIMITS.workspace);
    const outcome = await handleWorkspace(db, user, action, body);
    return json(outcome.body, outcome.status);
  } catch (err) { return fail(err); }
}
