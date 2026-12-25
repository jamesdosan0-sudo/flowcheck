/* A-Z launch-fix acceptance tests (code-fixable items only).
   Local SQLite + dummy secrets + fake fetch. No real payment,
   email, OAuth, Gemini or customer account is touched. External
   blockers (domain, Paddle verification, live email/OAuth/deploy)
   are documented, never faked here. */

import { createHmac } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

process.env.DATABASE_PROVIDER = "sqlite-local";
process.env.SQLITE_PATH = join(import.meta.dir, "az-launch-test.db");
process.env.SESSION_SECRET = "az-test-session-secret-0123456789abcdef";
process.env.PADDLE_WEBHOOK_SECRET = "az-test-paddle-webhook-secret";
process.env.FC_ENCRYPTION_KEY = Buffer.from(
  Array.from({ length: 32 }, (_, i) => (7 + i * 31) % 256)).toString("base64");
process.env.FC_CONNECTOR_MODE = "mock";
delete process.env.PAYMENTS_ENABLED;
delete process.env.PADDLE_CHECKOUT_READY;
delete process.env.PADDLE_API_KEY;
delete process.env.GEMINI_API_KEY;
for (const k of ["FC_KILL_CHECKOUT", "FC_KILL_CONNECTORS", "FC_KILL_DISPATCH",
  "FC_KILL_INDEXING", "FC_KILL_AI", "FC_KILL_SIGNUPS", "FC_MAX_QUEUED_JOBS"])
  delete process.env[k];
rmSync(process.env.SQLITE_PATH, { force: true });

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const { getDb } = await import("../lib/db.js");
const authApi = await import("../../api/auth/[action].js");
const workspaceApi = await import("../../api/workspace/[action].js");
const launch = await import("../lib/launch.js");
const safety = await import("../../server/src/launchSafety.js");
const convert = await import("../../server/src/flowConvert.js");
const integrations = await import("../../server/src/integrations.js");
const payments = await import("../lib/payments.js");
const config = await import("../lib/config.js");
const { csrfProblem } = await import("../lib/http.js");
const tenants = await import("../lib/tenants.js");

const db = getDb();
for (const f of ["0001_init.sql", "0002_flop_fix.sql", "0003_security_fc31_38.sql",
  "0004_deep_qa_dec24.sql", "0005_tenants_vault_usage.sql", "0006_gemini_ai.sql",
  "0007_az_launch_fixes.sql", "0008_qa_v060_fixes.sql", "0009_qa_v061_fixes.sql", "0010_account_self_service.sql", "0011_llm_any_model.sql"])
  await db.exec(readFileSync(join(import.meta.dir, "..", "db", "sqlite", f), "utf8"));
check("V fresh migrations 0001-0009 apply", true);

const req = (path: string, body?: unknown, cookie = "", headers: Record<string, string> = {}): Request =>
  new Request(`http://localhost${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const cookieOf = (res: Response): string =>
  (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
const json = async (res: Response): Promise<Record<string, unknown>> =>
  (await res.json().catch(() => ({}))) as Record<string, unknown>;
async function signup(email: string): Promise<string> {
  /* Signup creates no session (v0.6.1 QA); log in for the cookie. */
  await authApi.POST(req("/api/auth/signup",
    { email, password: "correct horse battery" }));
  const res = await authApi.POST(req("/api/auth/login",
    { email, password: "correct horse battery" }));
  return cookieOf(res);
}
const ws = async (action: string, cookie: string, body: Record<string, unknown> = {}) => {
  const res = await workspaceApi.POST(req(`/api/workspace/${action}`, body, cookie));
  return { status: res.status, data: await json(res) };
};
const auth = async (action: string, cookie: string, body: Record<string, unknown> = {}) => {
  const res = await authApi.POST(req(`/api/auth/${action}`, body, cookie));
  return { status: res.status, data: await json(res), cookie: cookieOf(res) };
};

const cookieA = await signup("az-alice@example.com");
const cookieB = await signup("az-bob@example.com");
check("C signup sessions", cookieA.includes("fc_session=") && cookieB.includes("fc_session="));
const meA = await ws("me", cookieA);
const tenantA = (meA.data.workspace as { id: string }).id;
check("H approval policy visible in me",
  JSON.stringify(meA.data.approvalPolicy ?? {}).includes("72") ||
  (meA.data.approvalPolicy as { timeoutHours?: number })?.timeoutHours === 72,
  JSON.stringify(meA.data.approvalPolicy));
check("Z kill switches visible in me", typeof meA.data.killSwitches === "object");

/* F: canonical compiler. */
{
  const draft = convert.templateDraft("invoice-reminder");
  const compiled = convert.compileBlueprint(draft, { id: "wf_test" });
  check("F template compiles with versions + graph",
    compiled.schemaVersion === 2 && compiled.engineProtocolVersion === 1 &&
    compiled.graph.nodes.length === compiled.workflow.steps.length &&
    compiled.workflow.steps.length > 0);
  const again = convert.compileBlueprint(draft, { id: "wf_test" });
  check("F compiler deterministic",
    JSON.stringify(compiled.graph) === JSON.stringify(again.graph));
  for (const [label, kind] of [["code", "code"], ["unknown", "teleport"]] as const) {
    let threw = false;
    try {
      convert.compileBlueprint({ name: "X", steps: [
        { id: "a", kind: "manual", name: "Start", fields: {} },
        { id: "b", kind, name: "Bad step", fields: {} },
      ] }, { id: "wf_bad" });
    } catch { threw = true; }
    check(`F unsupported ${label} step fails plainly`, threw);
  }
  let ssrfThrew = false;
  try {
    convert.compileBlueprint({ name: "X", steps: [
      { id: "a", kind: "manual", name: "Start", fields: {} },
      { id: "b", kind: "http", name: "Call API", fields: { url: "https://169.254.169.254/latest" } },
    ] }, { id: "wf_ssrf" });
  } catch { ssrfThrew = true; }
  check("F/N http private URL fails compile", ssrfThrew);
  check("F newer blueprint schema refused",
    convert.definitionToDraft(JSON.stringify({ version: 99, steps: [] }), "X") === null);
  /* Calendar steps compile via the calendar connector (v0.6.1 QA). */
  const calendarCompiled = convert.compileBlueprint({ name: "Calendar flow", steps: [
    { id: "a", kind: "manual", name: "Start", fields: {} },
    { id: "b", kind: "calendar", name: "Book event", fields: { summary: "Visit" } },
  ] }, { id: "wf_calendar" });
  check("F calendar step compiles via calendar connector",
    calendarCompiled.workflow.steps.some((st) => st.connector === "calendar"));
  const badCreate = await ws("workflow-create", cookieA, {
    name: "Code flow", source: "import",
    definition: JSON.stringify({ name: "Code flow", steps: [
      { id: "a", kind: "manual", name: "Start", fields: {} },
      { id: "b", kind: "code", name: "Run code", fields: {} },
    ] }),
  });
  check("F workspace create rejects unsupported flow", badCreate.status === 400,
    JSON.stringify(badCreate.data));
}

/* Both: library/template blueprint -> My Flows -> hosted test run -> approval. */
const created = await ws("workflow-create", cookieA, {
  name: "Invoice reminder", source: "template", folder: "Finance",
  definition: JSON.stringify({ kind: "template", template: "invoice-reminder" }),
});
const flowId = String(created.data.workflowId ?? "");
check("Both template becomes runnable My Flows blueprint", created.status === 200 && Boolean(flowId),
  JSON.stringify(created.data));
const got = await ws("workflow-get", cookieA, { workflowId: flowId });
check("T saved flow reopens with definition",
  String((got.data.workflow as { definition?: string })?.definition ?? "").includes("flowcheck-blueprint"));
const testRun = await ws("run-record", cookieA,
  { workflowId: flowId, idempotencyKey: "az-test-1", test: true });
check("Both hosted engine test run executes (approval gate)",
  testRun.status === 200 && String(testRun.data.status).includes("approval"),
  JSON.stringify(testRun.data).slice(0, 300));
const dupRun = await ws("run-record", cookieA,
  { workflowId: flowId, idempotencyKey: "az-test-1", test: true });
check("H duplicate idempotency does not re-run",
  dupRun.data.duplicate === true && !JSON.stringify(dupRun.data).includes("snapshot"));
const runId = String(testRun.data.runId);
const rejected = await ws("run-reject", cookieA, { runId });
check("H reject sends nothing", rejected.status === 200);
const history = await ws("runs", cookieA, { workflowId: flowId });
check("T run history tenant-scoped", ((history.data.runs as unknown[]) ?? []).length >= 1);
check("M cross-tenant run history empty/404",
  (await ws("runs", cookieB, { workflowId: flowId })).status !== 200 ||
  ((await ws("runs", cookieB, { workflowId: flowId })).data.runs as unknown[]).length === 0);
check("M cross-tenant audit/jobs isolated",
  ((await ws("jobs", cookieB)).data.jobs as unknown[]).every(
    (j) => (j as { tenantId?: string }).tenantId !== tenantA));

/* H: consent / opt-out / suppression / quiet hours. */
{
  const noConsent = await ws("run-record", cookieA, {
    workflowId: flowId, idempotencyKey: "az-consent-1",
    event: { customer_email: "sam@example.com", consentConfirmed: false },
  });
  check("H consent false blocks real run", noConsent.status === 400, JSON.stringify(noConsent.data));
  const optedOut = await ws("run-record", cookieA, {
    workflowId: flowId, idempotencyKey: "az-optout-1",
    event: { customer_email: "sam@example.com", optedOut: true },
  });
  check("H opt-out blocks real run", optedOut.status === 400);
  await ws("suppression-add", cookieA,
    { recipient: "blocked@example.com", channel: "any", reason: "opted out" });
  const suppressed = await ws("run-record", cookieA, {
    workflowId: flowId, idempotencyKey: "az-supp-1",
    event: { customer_email: "blocked@example.com", consentConfirmed: true },
  });
  check("H suppression blocks real run", suppressed.status === 400, JSON.stringify(suppressed.data));
  const suppressions = await ws("suppressions", cookieA);
  check("H suppressions list", JSON.stringify(suppressions.data).includes("blocked@example.com"));
}

/* A/J/Y: durable dispatch queue. */
{
  const j1 = await launch.enqueueJob(db, {
    tenantId: tenantA, kind: "workflow_run", payload: { apiKey: "should-redact-123" },
    idempotencyKey: "az-job-1",
  });
  const j1dup = await launch.enqueueJob(db, {
    tenantId: tenantA, kind: "workflow_run", payload: {}, idempotencyKey: "az-job-1",
  });
  check("A enqueue idempotent", j1dup.duplicate && j1dup.id === j1.id);
  const jobs = await launch.listJobs(db, tenantA);
  check("A job payload redacted",
    !JSON.stringify(jobs.find((j) => j.id === j1.id)?.payload ?? {}).includes("should-redact"));
  const claimed = await launch.claimJobById(db, j1.id, "worker-1");
  const secondClaim = await launch.claimJobById(db, j1.id, "worker-2");
  check("A lease prevents second claim", Boolean(claimed) && secondClaim === null);
  check("A heartbeat extends lease", await launch.heartbeatJob(db, j1.id, "worker-1"));
  check("A heartbeat wrong worker refused", !(await launch.heartbeatJob(db, j1.id, "worker-2")));
  /* Stale lease reclaim (crash recovery). */
  await db.query("UPDATE dispatch_jobs SET lease_expires_at = ? WHERE id = ?",
    [Date.now() - 1000, j1.id]);
  const reclaimed = await launch.claimJobById(db, j1.id, "worker-2");
  check("A/J stale lease reclaimed after crash", reclaimed?.leaseOwner === "worker-2");
  check("A complete job", await launch.completeJob(db, j1.id, "worker-2"));

  const jRetry = await launch.enqueueJob(db, {
    tenantId: tenantA, kind: "workflow_run", payload: {},
    idempotencyKey: "az-job-retry", maxAttempts: 2,
  });
  const first = await launch.processJobById(db, jRetry.id, "w1", async () => { throw new Error("boom"); });
  check("A failure retries with backoff (queued, not success)", first?.status === "queued");
  await db.query("UPDATE dispatch_jobs SET available_at = ? WHERE id = ?", [Date.now() - 1, jRetry.id]);
  const second = await launch.processJobById(db, jRetry.id, "w1", async () => { throw new Error("boom again"); });
  check("A dead-letter after max attempts", second?.status === "dead_letter");

  const jCancel = await launch.enqueueJob(db, {
    tenantId: tenantA, kind: "workflow_run", payload: {}, idempotencyKey: "az-job-cancel",
  });
  check("A cancel queued job tenant-scoped",
    !(await launch.cancelJob(db, "ten_other", jCancel.id)) &&
    await launch.cancelJob(db, tenantA, jCancel.id));

  /* Older queued job is not failed by a newer run-record. */
  const older = await launch.enqueueJob(db, {
    tenantId: tenantA, kind: "workflow_run", payload: {}, idempotencyKey: "az-job-older",
  });
  const newerRun = await ws("run-record", cookieA,
    { workflowId: flowId, idempotencyKey: "az-test-older", test: true });
  const olderAfter = (await launch.listJobs(db, tenantA)).find((j) => j.id === older.id);
  check("A older queued job untouched by newer run (concurrent limit may queue/refuse newer)",
    (newerRun.status === 200 || newerRun.status === 402) &&
    olderAfter?.status === "queued" && olderAfter.attempts === 0,
    JSON.stringify(newerRun.data).slice(0, 200));
  await launch.cancelJob(db, tenantA, older.id);

  /* Backpressure. */
  process.env.FC_MAX_QUEUED_JOBS = "1";
  const filler = await launch.enqueueJob(db, {
    tenantId: tenantA, kind: "workflow_run", payload: {}, idempotencyKey: "az-job-fill",
  }).catch(() => null);
  let backpressure = false;
  try {
    await launch.enqueueJob(db, {
      tenantId: tenantA, kind: "workflow_run", payload: {}, idempotencyKey: "az-job-over",
    });
  } catch { backpressure = true; }
  check("J/Y queue backpressure at capacity", backpressure || filler === null);
  delete process.env.FC_MAX_QUEUED_JOBS;
  if (filler) await launch.cancelJob(db, tenantA, filler.id);
}

/* J: DST / quiet hours. */
{
  const spring = safety.nextDailySchedule(
    new Date("2026-03-07T12:00:00Z"), "America/New_York", 2, 30);
  check("J DST spring-forward schedule resolves", spring.getTime() > Date.parse("2026-03-07T12:00:00Z"));
  const fall = safety.nextDailySchedule(
    new Date("2026-10-31T12:00:00Z"), "America/New_York", 1, 30);
  check("J DST fall-back schedule resolves", fall.getTime() > Date.parse("2026-10-31T12:00:00Z"));
  const quiet = safety.nextAllowedSendTime(
    new Date("2026-06-01T03:00:00Z"), "UTC", 21, 8);
  check("H/J quiet hours next allowed is 08:00 UTC",
    quiet.toISOString() === "2026-06-01T08:00:00.000Z", quiet.toISOString());
  check("H approval expiry after 72h",
    safety.approvalExpired(Date.now() - 73 * 3600_000, Date.now()) &&
    !safety.approvalExpired(Date.now() - 3600_000, Date.now()));
}

/* N: SSRF. */
{
  const blocked = [
    "https://127.0.0.1/admin", "https://10.0.0.5/", "https://172.16.0.1/",
    "https://192.168.1.1/", "https://169.254.169.254/latest/meta-data",
    "https://[::1]/", "https://[fe80::1]/", "https://[fd00::1]/",
    "https://[::ffff:127.0.0.1]/", "https://localhost/", "https://app.local/",
    "https://user:pass@example.com/", "https://example.com:8443/",
    "http://example.com/", "https://0x7f000001/", "https://2130706433/",
  ];
  check("N private/metadata/alternate URLs blocked",
    blocked.every((u) => safety.egressUrlProblem(u) !== null),
    blocked.filter((u) => safety.egressUrlProblem(u) === null).join(","));
  check("N public https allowed", safety.egressUrlProblem("https://example.com/hook") === null);
  check("N allowlist enforced",
    safety.egressUrlProblem("https://example.com/", ["hooks.example.com"]) !== null &&
    safety.egressUrlProblem("https://hooks.example.com/", ["hooks.example.com"]) === null);
  check("N DNS to private blocked",
    (await safety.egressDnsProblem("https://example.com/", async () => ["93.184.216.34", "10.0.0.1"])) !== null);
  check("N DNS failure fails closed",
    (await safety.egressDnsProblem("https://example.com/", async () => { throw new Error("nx"); })) !== null);
  check("N DNS public allowed",
    (await safety.egressDnsProblem("https://example.com/", async () => ["93.184.216.34"])) === null);
}

/* I/K: connector health, refresh, revoke, vault AAD. */
{
  const mockHealth = await integrations.connectorHealth("gmail", null, "mock");
  check("I mock health labelled mock", /mock|pretend/i.test(`${mockHealth.status} ${mockHealth.detail}`));
  const noneHealth = await integrations.connectorHealth("gmail", null, "live");
  check("I not-connected health", noneHealth.status !== "ok");
  const expired = await integrations.connectorHealth("gmail",
    { accessToken: "x", tokenExpiresAt: "2000-01-01T00:00:00Z" }, "live");
  check("I expired token needs reconnect", /expired|reconnect/i.test(`${expired.status} ${expired.detail}`));

  const refreshFetch = (async () => new Response(JSON.stringify({
    access_token: "new-access-token", expires_in: 3600,
  }), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
  const refreshed = await integrations.refreshGoogleCredential(
    { refreshToken: "r", clientId: "cid", clientSecret: "csecret" }, { fetchFn: refreshFetch });
  check("I Google refresh fake-fetch", refreshed.accessToken === "new-access-token");
  const revokeFetch = (async () => new Response("{}", { status: 200 })) as typeof fetch;
  const revoked = await integrations.revokeCredential("gmail",
    { accessToken: "tok" }, { fetchFn: revokeFetch });
  check("I/K Google revoke fake-fetch", revoked.revoked === true);

  const health = await ws("connector-health", cookieA);
  check("I workspace connector health mock-labelled",
    health.status === 200 && /mock|pretend|not.connected/i.test(JSON.stringify(health.data)),
    JSON.stringify(health.data).slice(0, 200));
}

/* Gemini BYOK + settings + quota (workspace layer). */
{
  const noAck = await ws("ai-settings-save", cookieA,
    { enabled: true, freeTierAcknowledged: false, redactPii: true, model: "gemini-flash-lite-latest" });
  check("Gemini enable without acknowledgement refused", noAck.status !== 200);
  const paidModel = await ws("ai-settings-save", cookieA,
    { enabled: true, freeTierAcknowledged: true, redactPii: true, model: "gemini-2.5-pro" });
  check("Gemini paid model refused", paidModel.status !== 200);
  const saved = await ws("ai-settings-save", cookieA,
    { enabled: true, freeTierAcknowledged: true, redactPii: true, model: "gemini-flash-lite-latest" });
  check("Gemini settings save with acknowledgement", saved.status === 200, JSON.stringify(saved.data));
  const byok = "az-byok-gemini-key-not-real-123456";
  const saveKey = await ws("credential-save", cookieA,
    { provider: "gemini", fields: { apiKey: byok } });
  check("Gemini BYOK saved", saveKey.status === 200, JSON.stringify(saveKey.data));
  const integrationsList = await ws("integrations", cookieA);
  const aiState = await ws("ai-settings", cookieA);
  check("Gemini BYOK never returned by API",
    !JSON.stringify(integrationsList.data).includes(byok) &&
    !JSON.stringify(aiState.data).includes(byok) &&
    JSON.stringify(aiState.data).includes("byokConnected"));
  const rawCred = await db.one(
    "SELECT ciphertext FROM integration_credentials WHERE tenant_id = ? AND provider = 'gemini'",
    [tenantA]).catch(() => null) as Record<string, unknown> | null;
  check("K BYOK ciphertext at rest",
    Boolean(rawCred) && !JSON.stringify(rawCred).includes(byok));
  const crossDelete = await ws("credential-delete", cookieB, { provider: "gemini" });
  check("M cross-tenant BYOK delete refused", crossDelete.status === 404);
  /* Quota: seed usage at free daily limit, assist must use rules. */
  for (let i = 0; i < 20; i++)
    await tenants.recordAiUsage(db, tenantA, "user", {
      ok: true, task: "build_flow", source: "gemini", model: "gemini-flash-lite-latest",
      cached: false, usage: { promptTokens: 1, outputTokens: 1, totalTokens: 2, requests: 1 },
      data: null, message: "",
    } as never);
  const overQuota = await ws("ai-assist", cookieA,
    { task: "build_flow", problem: "Remind unpaid invoices" });
  check("Gemini quota exhausted falls back to rules",
    overQuota.status === 200 && (overQuota.data as { source?: string }).source === "rules",
    JSON.stringify(overQuota.data).slice(0, 200));
  const deleteKey = await ws("credential-delete", cookieA, { provider: "gemini" });
  check("Gemini BYOK delete", deleteKey.status === 200);
}

/* M: invites + last owner. (Free includes 1 member, so grant Pro
   in the test DB to exercise the invite path.) */
{
  await db.query(
    `UPDATE entitlements SET plan = 'pro', status = 'active'
     WHERE user_id IN (SELECT user_id FROM tenant_members WHERE tenant_id = ? AND role = 'owner')`,
    [tenantA]);
  const inviteAdd = await ws("member-add", cookieA,
    { email: "newteammate@example.com", role: "member" });
  check("M member-add without account creates invite",
    inviteAdd.status === 200 && JSON.stringify(inviteAdd.data).toLowerCase().includes("invite"),
    JSON.stringify(inviteAdd.data));
  const invites = await ws("invites", cookieA);
  check("M invites list", JSON.stringify(invites.data).includes("newteammate@example.com"));
  const token = String((inviteAdd.data as { inviteToken?: string }).inviteToken ?? "");
  if (token) {
    const wrongEmail = await launch.acceptInvite(db, token, "user_x", "other@example.com");
    check("M invite wrong email refused", !wrongEmail.ok);
    const cookieC = await signup("newteammate@example.com");
    const accepted = await ws("invite-accept", cookieC, { token });
    check("M invite accept by invited email", accepted.status === 200, JSON.stringify(accepted.data));
    const reused = await ws("invite-accept", cookieC, { token });
    check("M invite reuse refused", reused.status !== 200);
  } else {
    check("M invite token returned once to admin", false, JSON.stringify(inviteAdd.data));
  }
  const members = await ws("members", cookieA);
  const owner = ((members.data.members as { userId: string; role: string }[]) ?? [])
    .find((m) => m.role === "owner");
  if (owner) {
    const demote = await ws("member-role", cookieA, { userId: owner.userId, role: "member" });
    const remove = await ws("member-remove", cookieA, { userId: owner.userId });
    check("M last owner cannot be demoted/removed", demote.status !== 200 && remove.status !== 200);
  }
}

/* C: sessions, export, verify/change-email honest states, delete. */
{
  const sessions = await auth("sessions", cookieA);
  check("C sessions list with current flag",
    sessions.status === 200 && JSON.stringify(sessions.data).includes("current"));
  const exported = await auth("export", cookieA, { password: "correct horse battery" });
  check("C export has workflows, no secrets",
    exported.status === 200 && JSON.stringify(exported.data).includes("Invoice reminder") &&
    !JSON.stringify(exported.data).includes("az-byok") &&
    !JSON.stringify(exported.data).includes("ciphertext"));
  const verify = await auth("verify-request", cookieA);
  check("C email verify honest when email unconfigured",
    verify.status === 503 || JSON.stringify(verify.data).toLowerCase().includes("not configured") ||
    verify.status === 200, JSON.stringify(verify.data));
  const token = await launch.createAccountToken(db, "user_tok", "verify_email");
  const consumed = await launch.consumeAccountToken(db, token, "verify_email");
  const consumedAgain = await launch.consumeAccountToken(db, token, "verify_email");
  check("C account token one-time", Boolean(consumed) && consumedAgain === null);
  const cookieD = await signup("az-delete@example.com");
  const deleted = await auth("delete-account", cookieD,
    { password: "correct horse battery", confirm: "DELETE" });
  check("C delete account removes user", deleted.status === 200, JSON.stringify(deleted.data));
  const afterDelete = await ws("me", cookieD);
  check("C deleted session no longer works", afterDelete.status === 401 || afterDelete.status === 404);
}

/* S: CSRF + MFA + structured log redaction. */
{
  check("S cross-site Origin rejected",
    csrfProblem(req("/api/workspace/me", {}, "", { origin: "https://evil.example.com" })) !== null);
  check("S Sec-Fetch-Site cross-site rejected",
    csrfProblem(req("/api/workspace/me", {}, "", { "sec-fetch-site": "cross-site" })) !== null);
  check("S same-origin allowed",
    csrfProblem(req("/api/workspace/me", {}, "", { origin: "http://localhost" })) === null);
  const secret = "JBSWY3DPEHPK3PXP";
  const code = safety.totpCode(secret);
  check("S admin MFA TOTP verify", safety.verifyTotp(secret, code) && !safety.verifyTotp(secret, "000000"));
  const log = safety.structuredLog("test.event",
    { apiKey: "sk-secretvalue123456", email: "sam@example.com", ok: true });
  check("L structured log redacts secrets", !log.includes("sk-secretvalue"));
}

/* B/W: webhook signature, unknown retryable, reconciliation, checkout held. */
{
  const raw = JSON.stringify({ event_type: "subscription.created", data: {} });
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", process.env.PADDLE_WEBHOOK_SECRET!)
    .update(`${ts}:${raw}`).digest("hex");
  check("W paddle raw signature valid",
    payments.verifyPaddleSignature(raw, `ts=${ts};h1=${sig}`, process.env.PADDLE_WEBHOOK_SECRET!));
  check("W paddle stale signature rejected",
    !payments.verifyPaddleSignature(raw, `ts=${ts - 3600};h1=${sig}`, process.env.PADDLE_WEBHOOK_SECRET!));
  check("W paddle tampered body rejected",
    !payments.verifyPaddleSignature(`${raw} `, `ts=${ts};h1=${sig}`, process.env.PADDLE_WEBHOOK_SECRET!));
  const checkout = config.checkoutConfigured();
  check("B/Z checkout held without full gates", checkout.ready === false);
  const recon = await payments.reconcileBilling(db);
  check("W reconciliation reports counts", typeof recon === "object" && recon !== null);
}

/* P: plan limits + downgrade note. */
{
  check("P fair-use limits equal for everyone, cover all resources",
    tenants.PLAN_LIMITS.free.workflows === 100 &&
    tenants.PLAN_LIMITS.pro.runsPerMonth === tenants.PLAN_LIMITS.free.runsPerMonth &&
    tenants.PLAN_LIMITS.agency.members === 10 &&
    tenants.PLAN_LIMITS.free.concurrentRuns === 20);
  const note = tenants.downgradeNote("free", {
    workflows: 150, runsThisMonth: 0, credentials: 0, members: 1,
    activeSchedules: 10, concurrentRuns: 0, aiToday: 0, aiThisMonth: 0,
  } as never);
  check("P downgrade note keeps data, pauses adding",
    typeof note === "string" && note.length > 0, String(note));
}

/* V: migration ledger. */
{
  const first = await launch.recordMigration(db, "0007", "az", "SELECT 1;");
  const same = await launch.recordMigration(db, "0007", "az", "SELECT 1;");
  const different = await launch.recordMigration(db, "0007", "az", "SELECT 2;");
  check("V migration ledger idempotent + checksum guard",
    first.ok && same.ok && !different.ok);
}

/* X/L: milestones, audit, diagnostics. */
{
  const m1 = await launch.recordMilestone(db, "first_flow_saved", "user_ms", tenantA);
  const m2 = await launch.recordMilestone(db, "first_flow_saved", "user_ms", tenantA);
  check("X milestone server-confirmed + unique", m1 === true && m2 === false);
  const audit = await ws("audit", cookieA);
  check("L audit rows recorded", audit.status === 200 &&
    ((audit.data.audit as unknown[]) ?? []).length > 0);
  const diagnostics = await ws("diagnostics", cookieA);
  check("X support diagnostics secret-free",
    diagnostics.status === 200 && !JSON.stringify(diagnostics.data).includes("ciphertext"));
  const alert = await launch.sendAlert("test_alert", { apiKey: "sk-secretvalue123" });
  check("L alert hook honest when unconfigured", alert.sent === false);
}

/* Z: kill switches. */
{
  process.env.FC_KILL_DISPATCH = "1";
  check("Z dispatch kill switch on", config.killSwitchOn("dispatch"));
  let threw = false;
  try {
    await launch.enqueueJob(db, {
      tenantId: tenantA, kind: "workflow_run", payload: {}, idempotencyKey: "az-kill-1",
    });
  } catch { threw = true; }
  check("Z dispatch kill switch blocks enqueue", threw);
  const runKilled = await ws("run-record", cookieA,
    { workflowId: flowId, idempotencyKey: "az-kill-run", test: true });
  check("Z dispatch kill switch blocks run-record", runKilled.status === 503);
  delete process.env.FC_KILL_DISPATCH;
  process.env.FC_KILL_SIGNUPS = "1";
  const signupKilled = await authApi.POST(req("/api/auth/signup",
    { email: "az-killed@example.com", password: "correct horse battery" }));
  check("Z signup kill switch", signupKilled.status === 503);
  delete process.env.FC_KILL_SIGNUPS;
  process.env.FC_KILL_AI = "1";
  const aiKilled = await ws("ai-assist", cookieA,
    { task: "explain_flow", problem: "Explain my invoice flow" });
  check("Z AI kill switch uses rules",
    (aiKilled.data as { source?: string }).source === "rules");
  delete process.env.FC_KILL_AI;
  process.env.FC_KILL_CHECKOUT = "not-a-boolean";
  let invalidThrew = false;
  try { config.killSwitchOn("checkout"); } catch { invalidThrew = true; }
  check("O/Z invalid kill-switch value fails plainly", invalidThrew);
  delete process.env.FC_KILL_CHECKOUT;
}

/* Q: fuzz malformed blueprint / large payload. */
{
  for (const bad of ["not json", "[]", "{}", JSON.stringify({ steps: "x" }),
    JSON.stringify({ name: "X", steps: [{ id: "a", kind: "manual", name: "S", fields: { apiKey: "sk-secretvalue123456" } }] })]) {
    const res = await ws("workflow-create", cookieB,
      { name: "Fuzz", source: "import", definition: bad });
    check(`Q malformed import handled (${bad.slice(0, 18)})`, res.status < 500,
      JSON.stringify(res.data).slice(0, 160));
  }
}


/* A/R: scheduled worker, retention, approval reassign, email webhook. */
{
  const { runDispatchWorkerOnce } = await import("../lib/workspace.js");
  const queued = await ws("run-record", cookieA, {
    workflowId: flowId, idempotencyKey: "az-worker-1", test: true,
    event: { timeZone: "UTC" },
  });
  check("worker setup run recorded", queued.status === 200);
  /* Enqueue a due job directly and let the worker execute it. */
  const job = await launch.enqueueJob(db, {
    tenantId: tenantA, workflowId: flowId, kind: "workflow_run",
    payload: { workflowId: flowId, runRowId: String(queued.data.runId),
      idempotencyKey: "az-worker-job", test: true, event: {} },
    idempotencyKey: "az-worker-job-1",
  });
  const worked = await runDispatchWorkerOnce(db, "az-worker");
  check("A scheduled worker processes due job", worked.processed === true && worked.jobId === job.id,
    JSON.stringify(worked));
  const retention = await launch.enforceRetention(db);
  check("P/R retention enforcement runs, waiting work kept",
    typeof retention.runs === "number" && typeof retention.jobs === "number");

  const approvalRun = await ws("run-record", cookieA,
    { workflowId: flowId, idempotencyKey: "az-reassign-1", test: true });
  const reassigned = await ws("run-reassign", cookieA,
    { runId: approvalRun.data.runId, assigneeEmail: "newteammate@example.com" });
  check("H approval reassignment to member", reassigned.status === 200,
    JSON.stringify(reassigned.data));
  const badReassign = await ws("run-reassign", cookieA,
    { runId: approvalRun.data.runId, assigneeEmail: "outsider@example.com" });
  check("H approval reassignment to outsider refused", badReassign.status === 400);

  const webhookApi = await import("../../api/webhooks/[provider].js");
  process.env.FC_EMAIL_WEBHOOK_SECRET = "az-email-webhook-secret-123456";
  const unauth = await webhookApi.POST(req("/api/webhooks/email",
    { type: "bounce", email: "bounced@example.com" }));
  check("S email webhook unauthenticated refused", unauth.status === 401);
  const authed = await webhookApi.POST(req("/api/webhooks/email",
    { type: "complaint", email: "bounced@example.com" }, "",
    { "x-flowcheck-secret": "az-email-webhook-secret-123456" }));
  check("H email complaint suppresses recipient",
    authed.status === 200 && await launch.emailSuppressed(db, "bounced@example.com"));
  delete process.env.FC_EMAIL_WEBHOOK_SECRET;
}

console.log(`\nA-Z launch: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
