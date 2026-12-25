/* Workspace (tenant) API handler shared by the production Vercel
   route (api/workspace/[action].ts) and the standalone local/test
   server. Every action: session user -> membership -> role check ->
   tenant-filtered query. Cross-tenant ids answer 404; insufficient
   role answers 403; usage limits answer 402-style plain messages.

   Both product in one workspace: blueprint library flows are added
   to My Flows here, then tested/run by the hosted engine here, under
   the same account, roles, plan limits and billing. The optional
   Gemini AI helper is server-side only (env key or workspace BYOK
   key in the encrypted vault), opt-in with a free-tier privacy
   acknowledgement, quota/cache/timeout guarded, and always falls
   back to deterministic rules. AI never bypasses approval, tenant
   isolation or plan limits.

   Actions: me, workflows, workflow-get/create/update/delete/
   duplicate, runs, run-get, run-record (hosted-engine test/run),
   run-approve, run-reject, run-resume, ai-settings,
   ai-settings-save, ai-assist, members, member-add/role/remove,
   credentials, credential-save/delete (incl. gemini BYOK), billing,
   integrations (provider specs + connection state, no secrets). */

import { getEntitlement, hasAccess, type Entitlement, type User } from "./accounts.js";
import { config, emailConfigured, killSwitchOn, killSwitches } from "./config.js";
import { num, type Db } from "./db.js";
import {
  PLAN_LIMITS, addMember, aiQuotaProblem, can, createWorkflow, deleteCredential, deleteWorkflow,
  duplicateWorkflow, getAiSettings, getRun, getRunRaw, getWorkflow, limitProblem, listCredentials,
  listMembers, listRuns, listWorkflows, membershipsForUser, recordAiUsage, recordRun,
  removeMember, resolveCredential, resolveMembership, saveAiSettings, saveCredential, setMemberRole,
  downgradeNote, updateRun, updateWorkflow, usageForTenant,
  type CredentialProvider, type Permission, type PlanName, type Role,
} from "./tenants.js";
import { PROVIDER_SPECS, connectorFor, connectorHealth, refreshGoogleCredential, revokeCredential } from "../../server/src/integrations.js";
import { vaultConfigured, vaultKeysFromEnv } from "../../server/src/vault.js";
import {
  CONNECTOR_KINDS, ConnectorNotSentError, MemoryEngineStore, Runner, mockConnectors, redactDeep,
  type Connector, type ConnectorKind, type RunRecord, type RunnerWorkflow,
} from "../../server/src/runner.js";
import {
  SAMPLE_EVENT, compileBlueprint, definitionToDraft, enforceBlueprintSafety,
  missingRunFields, requiredRunFields, templateDraft, validateBlueprintDraft,
  type BlueprintDraft,
} from "../../server/src/flowConvert.js";
import {
  claimDueScheduleTriggers, deleteTrigger, findWebhookTrigger, listTriggers,
  rotateWebhookSecret, saveScheduleTrigger, saveWebhookTrigger, secretMatches,
  validTimeZone, type TriggerKind,
} from "./triggers.js";
import {
  GEMINI_TASKS, aiAssist, aiLimitsForPlan, geminiPublicStatus, rulesAnswer,
  type AiInput, type AiResult, type GeminiTask,
} from "../../server/src/gemini.js";
import { buildLlmPack, mockLlmToolCall, ALL_LLM_SCOPES, type LlmProviderId } from "../../server/src/llmExport.js";
import {
  LLM_PROVIDER_CATALOG, createWorkflowWithFallback, llmBaseUrlProblem,
  llmChat, llmProviderSpec,
} from "../../server/src/llmProviders.js";
import {
  LLM_DAILY_LIMITS, createLlmKey, deleteProviderSetting, handleLlmApi as handleLlmApiCore,
  listLlmCalls, listLlmKeys, listProviderSettings, llmQuotaProblem, logLlmCall,
  publicKey, revokeLlmKey, saveProviderSetting,
} from "./llmApi.js";
import {
  acceptInvite as acceptWorkspaceInvite, cancelJob, createInvite, enqueueJob,
  listAudit, listInvites, listJobs, processJobById, processOneJob, recordAudit, recordMilestone,
  RescheduleJobError, revokeInvite, supportDiagnostics,
} from "./launch.js";
import { sendEmailWithRetry } from "./email.js";
import {
  DEFAULT_APPROVAL_POLICY, approvalExpired, isQuietTime, messagingSafetyProblem,
  nextAllowedSendTime, normalizeRecipient,
} from "../../server/src/launchSafety.js";

export type WorkspaceOutcome = { status: number; body: Record<string, unknown> };
const out = (status: number, body: Record<string, unknown>): WorkspaceOutcome => ({ status, body });
const s = (v: unknown, max: number): string => String(v ?? "").slice(0, max);

/* --- Optional Gemini AI (server-side only) --- */

async function aiPublicState(db: Db, tenantId: string, plan: PlanName) {
  const [settings, credentials, usage] = await Promise.all([
    getAiSettings(db, tenantId), listCredentials(db, tenantId), usageForTenant(db, tenantId),
  ]);
  const status = geminiPublicStatus();
  return {
    settings,
    byokConnected: credentials.some((c) => c.provider === "gemini"),
    serverKeyConfigured: status.serverKeyConfigured,
    modelOptions: status.modelOptions,
    privacyWarning: status.privacyWarning,
    limits: aiLimitsForPlan(plan),
    usage: { today: usage.aiToday, thisMonth: usage.aiThisMonth },
    quotaProblem: aiQuotaProblem(plan, usage),
  };
}

/** One metered AI assist for this workspace. Quota is checked before
    any Gemini call; over quota (or AI off) the deterministic rules
    answer is returned and metered as rules, never as Gemini usage. */
async function runAi(
  db: Db, user: User, tenantId: string, plan: PlanName,
  task: GeminiTask, input: AiInput,
): Promise<AiResult> {
  const settings = await getAiSettings(db, tenantId);
  let result: AiResult;
  if (killSwitchOn("ai")) {
    result = {
      ok: true, task, source: "rules", model: null, cached: false,
      usage: { promptTokens: 0, outputTokens: 0, totalTokens: 0, requests: 0 },
      data: rulesAnswer(task, input),
      message: "Gemini is paused by the operator kill switch, so FlowCheck rules answered. Nothing left FlowCheck.",
      fallbackReason: "ai kill switch",
    };
    await recordAiUsage(db, tenantId, user.id, result).catch(() => undefined);
    return result;
  }
  const quota = settings.enabled && settings.freeTierAcknowledged
    ? aiQuotaProblem(plan, await usageForTenant(db, tenantId)) : null;
  if (quota) {
    result = {
      ok: true, task, source: "rules", model: null, cached: false,
      usage: { promptTokens: 0, outputTokens: 0, totalTokens: 0, requests: 0 },
      data: rulesAnswer(task, input), message: quota, fallbackReason: quota,
    };
  } else {
    /* BYOK: the workspace's own key, decrypted from the vault for
       this call only. A broken BYOK row must not silently fall back
       to the platform key, so it resolves to an explicit empty key. */
    let apiKey: string | undefined;
    const credentials = await listCredentials(db, tenantId);
    if (credentials.some((c) => c.provider === "gemini")) {
      try {
        const fields = await resolveCredential(db, tenantId, "gemini", vaultKeysFromEnv());
        apiKey = fields?.apiKey ?? "";
      } catch { apiKey = ""; }
    }
    result = await aiAssist({
      tenantId, task, input,
      optIn: settings.enabled,
      freeTierAcknowledged: settings.freeTierAcknowledged,
      redactPii: settings.redactPii,
      apiKey, model: settings.model,
    });
  }
  await recordAiUsage(db, tenantId, user.id, result).catch(() => undefined);
  return result;
}

/* --- Hosted engine execution for My Flows --- */

async function connectorsFor(
  db: Db, tenantId: string, test = false,
): Promise<Record<ConnectorKind, Connector>> {
  if (killSwitchOn("connectors") && !test) {
    const out = {} as Record<ConnectorKind, Connector>;
    for (const provider of CONNECTOR_KINDS) out[provider] = {
      async execute(): Promise<{ detail: string }> {
        throw new ConnectorNotSentError("Connectors are paused by the operator kill switch, so nothing was sent.");
      },
    };
    return out;
  }
  if (config.connectorMode !== "live" || test) return mockConnectors();
  const out = {} as Record<ConnectorKind, Connector>;
  for (const provider of CONNECTOR_KINDS) {
    let fields = null;
    try { fields = await resolveCredential(db, tenantId, provider, vaultKeysFromEnv()); }
    catch { fields = null; }
    if (fields && (provider === "gmail" || provider === "sheets" || provider === "calendar") &&
        fields.tokenExpiresAt && Number(fields.tokenExpiresAt) < Date.now() && fields.refreshToken) {
      try {
        fields = await refreshGoogleCredential(fields);
        await saveCredential(db, tenantId, "system", provider, PROVIDER_SPECS[provider].label,
          fields, vaultKeysFromEnv());
      } catch { /* expired token will refuse plainly at send time */ }
    }
    out[provider] = fields
      ? connectorFor(provider, "live", fields)
      : {
          async execute(): Promise<{ detail: string }> {
            throw new ConnectorNotSentError(
              `${PROVIDER_SPECS[provider].label} is not connected for this workspace, so nothing was sent. ` +
              "Connect it in Integrations, or run a sample test (pretend connections).");
          },
        };
  }
  return out;
}

function runSummary(run: RunRecord, test: boolean) {
  return redactDeep({
    id: run.id, workflowId: run.workflowId, workflowName: run.workflowName,
    status: run.status, state: run.state, trigger: run.trigger,
    steps: run.steps, alert: run.alert ?? null, spentCents: run.spentCents,
    dueAt: run.dueAt, recipientCounts: run.recipientCounts ?? null,
    needsConfirmation: run.needsConfirmation ?? null,
    connectorMode: config.connectorMode, test,
    createdAt: run.createdAt, updatedAt: run.updatedAt,
  });
}

function stripSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSecrets);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/(token|secret|password|passwd|apikey|api_key|authorization|credential|cookie)/i.test(k)) continue;
      out[k] = stripSecrets(v);
    }
    return out;
  }
  return value;
}

async function makeRunner(
  db: Db, user: User, tenantId: string, plan: PlanName,
  store: MemoryEngineStore, now?: () => number, test = false,
): Promise<Runner> {
  return new Runner({
    store, now,
    connectors: await connectorsFor(db, tenantId, test),
    aiProvider: async (task, input) => {
      const result = await runAi(db, user, tenantId, plan, task, { message: input });
      const data = result.data as { text?: string; category?: string };
      return {
        text: data.text ?? data.category ?? "",
        source: result.source === "gemini" ? `Gemini ${result.model ?? ""}`.trim() : "rules (built-in)",
      };
    },
  });
}

async function persistRun(
  db: Db, tenantId: string, runRowId: string,
  store: MemoryEngineStore, run: RunRecord, test: boolean,
  event?: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const summary = runSummary(run, test);
  /* The event rides along server-side only (never in the public
     summary) so approval can re-check opt-outs and quiet hours
     against the real recipient at send time. */
  await updateRun(db, tenantId, runRowId, run.status,
    JSON.stringify({ summary, snapshot: store.snapshot(), test, ...(event ? { event } : {}) }));
  return summary as Record<string, unknown>;
}

/** AI assist for a signed-in user outside the workspace API (the
    builder panel): resolves their workspace + owner plan, then the
    same opt-in/quota/metering path as ai-assist. */
export async function aiAssistForUser(
  db: Db, user: User, task: GeminiTask, input: AiInput,
): Promise<AiResult> {
  const membership = await resolveMembership(db, user, null);
  const tenantId = membership?.tenantId ?? `ten_${user.id}`;
  const ownerRow = await db.one("SELECT owner_user_id FROM tenants WHERE id = ?", [tenantId]).catch(() => null);
  const ownerId = ownerRow ? String(ownerRow.owner_user_id) : user.id;
  const ownerEnt = await getEntitlement(db, ownerId).catch(() => null);
  const plan: PlanName = ownerEnt &&
    (ownerEnt.plan === "pro" || ownerEnt.plan === "lifetime" || ownerEnt.plan === "agency") &&
    (ownerEnt.status === "active" ||
      ((ownerEnt.status === "canceled" || ownerEnt.status === "past_due") &&
        ownerEnt.currentPeriodEnd && ownerEnt.currentPeriodEnd > Date.now()))
    ? ownerEnt.plan : "free";
  return runAi(db, user, tenantId, plan, task, input);
}

/* --- Send-time safety recheck (v0.6.0 QA) ---
   Approval and delayed execution re-check the world as it is NOW,
   not as it was when the run was created: opt-outs added since,
   a paused or archived flow, kill switches and quiet hours all
   stop the send. */
const RECIPIENT_FIELDS = [
  "customer_email", "email", "contact_email", "recipient_email",
  "customer_phone", "phone", "contact_phone", "recipient_phone",
  "recipientPhoneNumber", "phoneNumber", "whatsapp_number", "mobile_number",
] as const;
export function eventRecipients(event: Record<string, unknown>): string[] {
  const out: string[] = [];
  const collect = (item: Record<string, unknown>) => {
    for (const field of RECIPIENT_FIELDS) {
      const value = item[field];
      if (typeof value === "string" && value.trim()) { out.push(value.trim()); return; }
      if (typeof value === "number") { out.push(String(value)); return; }
    }
  };
  collect(event);
  if (Array.isArray(event.items))
    for (const item of event.items)
      if (item && typeof item === "object") collect(item as Record<string, unknown>);
  return [...new Set(out)];
}

export async function sendRecheck(
  db: Db, tenantId: string,
  flow: { paused: boolean; archived: boolean },
  draft: BlueprintDraft, event: Record<string, unknown>, test: boolean,
): Promise<{ problem: string; quietUntil?: number } | null> {
  if (test) return null;
  if (flow.archived)
    return { problem: "That flow was archived after this run was created, so nothing was sent. Restore the flow and run it again." };
  if (flow.paused)
    return { problem: "That flow was paused after this run was created, so nothing was sent. Enable the flow, then approve or run it again." };
  if (killSwitchOn("dispatch"))
    return { problem: "Automation dispatch is paused by the operator kill switch, so nothing was sent." };
  if (killSwitchOn("connectors"))
    return { problem: "Connectors are paused by the operator kill switch, so nothing was sent." };
  if (event.optedOut === true || event.opt_out === true)
    return { problem: "That recipient has opted out, so nothing was sent." };
  const recipients = eventRecipients(event);
  if (recipients.length) {
    const rows = await db.query(
      "SELECT recipient, channel FROM message_suppressions WHERE tenant_id = ?",
      [tenantId]).catch(() => []);
    const suppressions = rows.map((r) => `${String(r.channel)}:${normalizeRecipient(String(r.recipient))}`);
    const channel = draft.steps.some((st) => st.kind === "whatsapp") ? "whatsapp" : "email";
    for (const recipient of recipients) {
      const safety = messagingSafetyProblem({
        channel, recipient,
        consentConfirmed: typeof event.consentConfirmed === "boolean" ? event.consentConfirmed : undefined,
        suppressions,
      });
      if (safety) return { problem: safety };
    }
  }
  if (draft.steps.some((st) => st.kind === "whatsapp" || st.kind === "email")) {
    const timeZone = typeof event.timeZone === "string" && event.timeZone
      ? event.timeZone : (process.env.FC_QUIET_TIMEZONE || DEFAULT_APPROVAL_POLICY.timeZone);
    try {
      if (isQuietTime(new Date(), timeZone,
          DEFAULT_APPROVAL_POLICY.quietStartHour, DEFAULT_APPROVAL_POLICY.quietEndHour)) {
        const quietUntil = nextAllowedSendTime(new Date(), timeZone,
          DEFAULT_APPROVAL_POLICY.quietStartHour, DEFAULT_APPROVAL_POLICY.quietEndHour).getTime();
        return {
          problem: `Quiet hours: customer messages wait until ${new Date(quietUntil).toISOString()}. Nothing has sent yet.`,
          quietUntil,
        };
      }
    } catch { /* invalid timezone: approval still gates the send */ }
  }
  return null;
}

/** Execute one dispatch job (workflow_run or run_approve) as the
    given user under the workspace plan. Shared by the manual
    process-next button, the cron worker and tests. */
async function executeDispatchJob(
  db: Db, user: User, tenantId: string, plan: PlanName,
  job: { id: string; kind: string; workflowId: string | null; runId: string | null;
         payload: Record<string, unknown> },
): Promise<{ runId: string; status: string; summary: Record<string, unknown> }> {
  const payload = job.payload;
  const workflowId = String(payload.workflowId ?? job.workflowId ?? "");
  const runRowId = String(payload.runRowId ?? job.runId ?? "");
  const flow = await getWorkflow(db, tenantId, workflowId);
  if (!flow) throw new Error("Workflow no longer exists.");
  const draft = definitionToDraft(flow.definition, flow.name);
  if (!draft) throw new Error("Workflow definition cannot be run.");
  const test = payload.test === true;

  if (job.kind === "run_approve") {
    const raw = await getRunRaw(db, tenantId, runRowId);
    if (!raw) throw new Error("Run no longer exists.");
    let detail: { snapshot?: unknown; test?: boolean; event?: Record<string, unknown> } = {};
    try { detail = JSON.parse(raw.detail ?? "{}") as typeof detail; } catch { /* legacy */ }
    const store = MemoryEngineStore.fromSnapshot(detail.snapshot);
    const stored = store.listRuns()[0];
    if (!stored) throw new Error("Run has no resumable engine state.");
    const event = detail.event ?? {};
    const recheck = await sendRecheck(db, tenantId, flow, draft, event, test);
    if (recheck?.quietUntil)
      throw new RescheduleJobError(recheck.problem, recheck.quietUntil);
    if (recheck) {
      await updateRun(db, tenantId, runRowId, "blocked",
        JSON.stringify({ summary: { id: runRowId, workflowId, status: "blocked", steps: [], test, detail: recheck.problem }, test, event }));
      await recordAudit(db, "run.blocked_at_send", { tenantId, userId: user.id, resource: runRowId, detail: { reason: recheck.problem } });
      return { runId: runRowId, status: "blocked", summary: { status: "blocked", detail: recheck.problem } };
    }
    const claimed = await db.query(
      `UPDATE workflow_runs SET status = 'approving', updated_at = ?
       WHERE tenant_id = ? AND id = ? AND status = 'waiting_approval' RETURNING id`,
      [Date.now(), tenantId, runRowId]);
    if (!claimed.length)
      return { runId: runRowId, status: raw.status, summary: { status: raw.status, detail: "Approval was already claimed or finished; nothing sent twice." } };
    try {
      const runner = await makeRunner(db, user, tenantId, plan, store, undefined, test);
      const run = await runner.approve(stored.workflow, stored.run);
      const summary = await persistRun(db, tenantId, runRowId, store, run, test, event);
      return { runId: runRowId, status: run.status, summary };
    } catch (e) {
      await db.query(
        "UPDATE workflow_runs SET status = 'waiting_approval', updated_at = ? WHERE tenant_id = ? AND id = ? AND status = 'approving'",
        [Date.now(), tenantId, runRowId]).catch(() => []);
      throw e;
    }
  }

  const workflow = compileBlueprint(draft, { id: flow.id, paused: test ? false : flow.paused }).workflow;
  const event = payload.event && typeof payload.event === "object"
    ? payload.event as Record<string, unknown> : {};
  const recheck = await sendRecheck(db, tenantId, flow, draft, event, test);
  if (recheck?.quietUntil) {
    await updateRun(db, tenantId, runRowId, "waiting_delay",
      JSON.stringify({ summary: { id: runRowId, workflowId, status: "waiting_delay", steps: [], test, dueAt: recheck.quietUntil }, test, event }));
    throw new RescheduleJobError(recheck.problem, recheck.quietUntil);
  }
  if (recheck) {
    await updateRun(db, tenantId, runRowId, "blocked",
      JSON.stringify({ summary: { id: runRowId, workflowId, status: "blocked", steps: [], test, detail: recheck.problem }, test, event }));
    await recordAudit(db, "run.blocked_at_send", { tenantId, userId: user.id, resource: runRowId, detail: { reason: recheck.problem } });
    return { runId: runRowId, status: "blocked", summary: { status: "blocked", detail: recheck.problem } };
  }
  const store = new MemoryEngineStore();
  const runner = await makeRunner(db, user, tenantId, plan, store, undefined, test);
  const run = await runner.runNow(workflow, event, String(payload.idempotencyKey ?? job.id));
  const summary = await persistRun(db, tenantId, runRowId, store, run, test, event);
  return { runId: runRowId, status: run.status, summary };
}

export async function handleWorkspace(
  db: Db, user: User | null, action: string, body: Record<string, unknown>,
  entitlementOverride?: Entitlement | null,
): Promise<WorkspaceOutcome> {
  if (!user) return out(401, { ok: false, message: "Log in first." });
  const membership = await resolveMembership(db, user, s(body.tenantId, 120) || null);
  if (!membership) return out(404, { ok: false, message: "Workspace not found." });
  const tenantId = membership.tenantId;
  const entitlement = entitlementOverride ?? await getEntitlement(db, user.id).catch(() => null);
  /* Usage limits belong to the workspace, so they follow the
     workspace owner's plan, not whichever member happens to click.
     A free-plan admin in an Agency workspace gets Agency limits;
     an Agency member in a Free workspace gets Free limits. */
  const ownerRow = await db.one("SELECT owner_user_id FROM tenants WHERE id = ?", [tenantId]).catch(() => null);
  const ownerId = ownerRow ? String(ownerRow.owner_user_id) : user.id;
  let plan: PlanName = entitlement && hasAccess(user, entitlement) ? entitlement.plan : "free";
  if (ownerId !== user.id) {
    const ownerEnt = await getEntitlement(db, ownerId).catch(() => null);
    if (ownerEnt && (ownerEnt.plan === "pro" || ownerEnt.plan === "lifetime" || ownerEnt.plan === "agency") &&
        (ownerEnt.status === "active" ||
          ((ownerEnt.status === "canceled" || ownerEnt.status === "past_due") &&
            ownerEnt.currentPeriodEnd && ownerEnt.currentPeriodEnd > Date.now())))
      plan = ownerEnt.plan;
    else plan = "free";
  }
  const need = (permission: Permission): WorkspaceOutcome | null =>
    can(membership.role, permission)
      ? null
      : out(403, { ok: false, message: `Your ${membership.role} role cannot do that in this workspace.` });

  switch (action) {
    case "me": {
      const [usage, memberships] = await Promise.all([
        usageForTenant(db, tenantId), membershipsForUser(db, user.id),
      ]);
      return out(200, {
        ok: true,
        workspace: { id: tenantId, name: membership.tenantName, role: membership.role, personal: membership.personal },
        workspaces: memberships.map((m) => ({ id: m.tenantId, name: m.tenantName, role: m.role, personal: m.personal })),
        plan, limits: PLAN_LIMITS[plan], usage,
        connectorMode: config.connectorMode,
        vaultConfigured: vaultConfigured(),
        approvalPolicy: DEFAULT_APPROVAL_POLICY,
        killSwitches: killSwitches(),
        downgradeNote: downgradeNote(plan, usage),
        ai: await aiPublicState(db, tenantId, plan),
      });
    }
    case "workflows": {
      const workflows = await listWorkflows(db, tenantId, {
        query: s(body.query, 120), folder: s(body.folder, 80), tag: s(body.tag, 60),
        archived: typeof body.archived === "boolean" ? body.archived : undefined,
      });
      const all = await listWorkflows(db, tenantId);
      return out(200, {
        ok: true, workflows,
        folders: [...new Set(all.map((f) => f.folder).filter(Boolean))].sort(),
        tags: [...new Set(all.flatMap((f) => f.tags))].sort(),
        total: all.length, limit: PLAN_LIMITS[plan].workflows, plan,
      });
    }
    case "workflow-get": {
      const workflow = await getWorkflow(db, tenantId, s(body.workflowId, 120));
      return workflow ? out(200, { ok: true, workflow }) : out(404, { ok: false, message: "Workflow not found." });
    }
    case "workflow-create": {
      const denied = need("edit_workflow"); if (denied) return denied;
      const name = s(body.name, 200).trim();
      const definition = s(body.definition, 200_000);
      if (!name) return out(400, { ok: false, message: "Give the workflow a name." });
      let parsed: Record<string, unknown> = {};
      if (definition) {
        try {
          const value = JSON.parse(definition) as unknown;
          if (!value || typeof value !== "object" || Array.isArray(value))
            return out(400, { ok: false, message: "That flow definition is not a FlowCheck blueprint. Check the import and try again." });
          parsed = value as Record<string, unknown>;
        } catch {
          return out(400, { ok: false, message: "That flow definition is not valid JSON. Check the import and try again." });
        }
      }
      const problem = limitProblem(plan, await usageForTenant(db, tenantId), "workflows");
      if (problem) return out(402, { ok: false, message: problem });
      const source = ["blank", "describe", "template", "import", "duplicate"].includes(s(body.source, 20))
        ? s(body.source, 20) : "blank";
      const tags = Array.isArray(body.tags)
        ? body.tags.slice(0, 10).map((t) => s(t, 40).trim()).filter(Boolean) : [];
      /* Both, integrated: whatever the source (library blueprint,
         Describe-to-Build, template, import), My Flows stores a real
         validated blueprint the hosted engine can test/run. Describe
         uses Gemini when the workspace opted in, rules otherwise;
         the validator + safety steps are the source of truth either
         way. */
      let draft: BlueprintDraft | null = null;
      let aiNote: { source: string; message: string } | null = null;
      if (parsed.kind === "describe" && typeof parsed.description === "string") {
        const result = await runAi(db, user, tenantId, plan, "build_flow",
          { problem: parsed.description.slice(0, 2000) });
        draft = (result.data as { draft: BlueprintDraft }).draft;
        aiNote = { source: result.source, message: result.message };
      } else if (parsed.kind === "template" && typeof parsed.template === "string") {
        draft = templateDraft(parsed.template);
      } else if (Array.isArray(parsed.steps) && parsed.steps.length) {
        const validated = validateBlueprintDraft(
          { name: typeof parsed.name === "string" && parsed.name.trim() ? parsed.name : name,
            steps: parsed.steps, connections: parsed.connections, agent: parsed.agent });
        if (!validated.ok)
          return out(400, { ok: false, message: `That blueprint cannot be added: ${validated.errors.join(" ")}` });
        draft = enforceBlueprintSafety(validated.draft);
      } else {
        draft = definitionToDraft(definition || "{}", name);
      }
      if (!draft) return out(400, { ok: false, message: "That flow definition could not be read as a FlowCheck blueprint." });
      try { compileBlueprint(draft, { id: "compile-check" }); }
      catch (e) {
        return out(400, { ok: false, message: e instanceof Error ? e.message : "That flow cannot run on the hosted engine." });
      }
      const stored = JSON.stringify({ format: "flowcheck-blueprint", version: 2, ...draft, name });
      const id = await createWorkflow(db, tenantId, user.id, name, stored,
        { folder: s(body.folder, 80).trim(), tags, source, cap: PLAN_LIMITS[plan].workflows });
      if (!id)
        return out(402, { ok: false, message: limitProblem(plan,
          { ...(await usageForTenant(db, tenantId)), workflows: PLAN_LIMITS[plan].workflows },
          "workflows") ?? "This workspace is at the free fair-use flow limit." });
      await recordAudit(db, "workflow.created", { tenantId, userId: user.id, resource: id, detail: { source } });
      await recordMilestone(db, "first_flow_saved", user.id, tenantId).catch(() => false);
      return out(200, { ok: true, workflowId: id, ...(aiNote ? { ai: aiNote } : {}) });
    }
    case "workflow-delete": {
      const denied = need("edit_workflow"); if (denied) return denied;
      const deleted = await deleteWorkflow(db, tenantId, s(body.workflowId, 120));
      return deleted ? out(200, { ok: true }) : out(404, { ok: false, message: "Workflow not found." });
    }
    case "workflow-update": {
      const denied = need("edit_workflow"); if (denied) return denied;
      const patch: Parameters<typeof updateWorkflow>[3] = {};
      if (typeof body.name === "string" && body.name.trim()) patch.name = s(body.name, 200).trim();
      if (typeof body.folder === "string") patch.folder = s(body.folder, 80).trim();
      if (Array.isArray(body.tags)) patch.tags = body.tags.slice(0, 10).map((t) => s(t, 40).trim()).filter(Boolean);
      if (typeof body.archived === "boolean") patch.archived = body.archived;
      if (typeof body.paused === "boolean") patch.paused = body.paused;
      if (typeof body.definition === "string") {
        let value: unknown;
        try { value = JSON.parse(body.definition); } catch {
          return out(400, { ok: false, message: "That flow definition is not valid JSON." });
        }
        const draft = definitionToDraft(s(body.definition, 200_000), patch.name ?? "My workflow");
        if (!draft || !value || typeof value !== "object")
          return out(400, { ok: false, message: "That flow definition is not a usable FlowCheck blueprint." });
        try { compileBlueprint(draft, { id: s(body.workflowId, 120) || "compile-check" }); }
        catch (e) {
          return out(400, { ok: false, message: e instanceof Error ? e.message : "That flow cannot run on the hosted engine." });
        }
        patch.definition = JSON.stringify({ format: "flowcheck-blueprint", version: 2, ...draft });
      }
      const updated = await updateWorkflow(db, tenantId, s(body.workflowId, 120), patch);
      if (updated) await recordAudit(db, "workflow.updated", { tenantId, userId: user.id, resource: s(body.workflowId, 120) });
      return updated ? out(200, { ok: true }) : out(404, { ok: false, message: "Workflow not found." });
    }
    case "workflow-duplicate": {
      const denied = need("edit_workflow"); if (denied) return denied;
      const problem = limitProblem(plan, await usageForTenant(db, tenantId), "workflows");
      if (problem) return out(402, { ok: false, message: problem });
      if (!(await getWorkflow(db, tenantId, s(body.workflowId, 120))))
        return out(404, { ok: false, message: "Workflow not found." });
      const id = await duplicateWorkflow(db, tenantId, user.id, s(body.workflowId, 120),
        PLAN_LIMITS[plan].workflows);
      return id ? out(200, { ok: true, workflowId: id })
        : out(402, { ok: false, message: `This workspace is at the free fair-use limit of ${PLAN_LIMITS[plan].workflows} workflows. Archive or remove one to add more; there is no upgrade to buy.` });
    }
    case "runs":
      return out(200, { ok: true, runs: await listRuns(db, tenantId, 50, s(body.workflowId, 120) || undefined) });
    case "run-get": {
      const run = await getRun(db, tenantId, s(body.runId, 120));
      return run ? out(200, { ok: true, run }) : out(404, { ok: false, message: "Run not found." });
    }
    case "run-record": {
      /* Hosted engine: the same My Flows blueprint is executed here,
         in this workspace, with mock connectors by default (live only
         with FC_CONNECTOR_MODE=live + the workspace's vault
         credential). Approval, idempotency, outbox and plain failure
         history are the engine's; the run row is tenant-scoped. */
      const denied = need("run_workflow"); if (denied) return denied;
      const workflowId = s(body.workflowId, 120);
      const idempotencyKey = s(body.idempotencyKey, 200).trim();
      if (!workflowId || !idempotencyKey)
        return out(400, { ok: false, message: "A workflow and an idempotency key are required to record a run." });
      if (idempotencyKey.includes(":"))
        return out(400, { ok: false, message: "Idempotency key must not contain ':'." });
      const flow = await getWorkflow(db, tenantId, workflowId);
      if (!flow) return out(404, { ok: false, message: "Workflow not found." });
      if (flow.archived) return out(400, { ok: false, message: "That flow is archived. Restore it before running." });
      const test = body.test === true;
      if (flow.paused && !test)
        return out(400, { ok: false, message: "That flow is paused. Enable it, or run a sample test." });
      const draft = definitionToDraft(flow.definition, flow.name);
      if (!draft)
        return out(400, { ok: false, message: "This flow's definition cannot be run. Open it in the builder, fix the steps, and save it again." });
      const usage = await usageForTenant(db, tenantId);
      const problem = limitProblem(plan, usage, "runsThisMonth") ??
        limitProblem(plan, usage, "concurrentRuns");
      if (problem) return out(402, { ok: false, message: problem });
      if (killSwitchOn("dispatch"))
        return out(503, { ok: false, message: "Automation dispatch is paused by the operator kill switch. Nothing was queued or sent." });
      let workflow: RunnerWorkflow;
      try {
        workflow = compileBlueprint(draft, { id: flow.id, paused: test ? false : flow.paused }).workflow;
      } catch (e) {
        return out(400, { ok: false, message: e instanceof Error ? e.message : "That flow cannot run on the hosted engine." });
      }
      const eventRaw = body.event && typeof body.event === "object" && !Array.isArray(body.event)
        ? stripSecrets(body.event) as Record<string, unknown> : {};
      if (JSON.stringify(eventRaw).length > 50_000)
        return out(400, { ok: false, message: "That event is too large to run (over 50,000 characters)." });
      const event = test ? { ...structuredClone(SAMPLE_EVENT), ...eventRaw } : eventRaw;
      /* H: consent / opt-out / duplicate recipient guard before any
         customer send. Suppressions are tenant-scoped. */
      if (!test) {
        const recheck = await sendRecheck(db, tenantId,
          { paused: false, archived: false }, draft, event, false);
        if (recheck && !recheck.quietUntil)
          return out(400, { ok: false, message: recheck.problem });
        /* Quiet hours are handled by the durable queue below. */
        /* Real runs need the customer's data (v0.6.1 QA): refuse
           before approval, naming every missing field, instead of
           creating a run that can only block. */
        const missing = missingRunFields(draft, event);
        if (missing.length)
          return out(400, { ok: false, missingFields: missing,
            requiredFields: requiredRunFields(draft),
            message: `Add the customer data first: ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} missing. Use the run form or upload a list, then run again. Nothing was sent.` });
      }
      const recorded = await recordRun(db, tenantId, workflowId, idempotencyKey, "queued",
        { runsPerMonth: PLAN_LIMITS[plan].runsPerMonth });
      if (recorded.limited)
        return out(402, { ok: false, message: `This workspace used its free fair-use allowance of ${PLAN_LIMITS[plan].runsPerMonth} workflow runs this month. It resets next month; there is no upgrade to buy.` });
      if (recorded.duplicate) {
        const existing = await getRun(db, tenantId, recorded.id);
        return out(200, { ok: true, runId: recorded.id, duplicate: true,
          status: existing?.status ?? "duplicate",
          run: existing?.detail ? JSON.parse(existing.detail) as unknown : null,
          message: "This event already ran for this flow, so it was not run again. Nobody is messaged twice for one event." });
      }
      await db.query("UPDATE workflow_runs SET queued_at = ? WHERE tenant_id = ? AND id = ?",
        [Date.now(), tenantId, recorded.id]).catch(() => []);
      /* Quiet hours: real customer sends wait in the durable queue
         until the next allowed local time. Sample tests are exempt
         and labelled pretend. */
      const timeZone = typeof event.timeZone === "string" && event.timeZone
        ? event.timeZone : (process.env.FC_QUIET_TIMEZONE || DEFAULT_APPROVAL_POLICY.timeZone);
      let availableAt = Date.now();
      if (!test && draft.steps.some((st) => st.kind === "whatsapp" || st.kind === "email")) {
        try {
          if (isQuietTime(new Date(), timeZone, DEFAULT_APPROVAL_POLICY.quietStartHour, DEFAULT_APPROVAL_POLICY.quietEndHour))
            availableAt = nextAllowedSendTime(new Date(), timeZone,
              DEFAULT_APPROVAL_POLICY.quietStartHour, DEFAULT_APPROVAL_POLICY.quietEndHour).getTime();
        } catch { /* invalid timezone: approval still gates the send */ }
      }
      let job;
      try {
        job = await enqueueJob(db, {
          tenantId, workflowId, runId: recorded.id, kind: "workflow_run",
          payload: { workflowId, runRowId: recorded.id, idempotencyKey, test, event },
          idempotencyKey: `run:${workflowId}:${idempotencyKey}`,
          availableAt,
        });
      } catch (e) {
        return out(503, { ok: false, runId: recorded.id, status: "queued",
          message: e instanceof Error ? e.message : "Dispatch queue is unavailable. The run is recorded as queued, not successful." });
      }
      if (availableAt > Date.now()) {
        await updateRun(db, tenantId, recorded.id, "waiting_delay",
          JSON.stringify({ summary: { id: recorded.id, workflowId, status: "waiting_delay", steps: [], test, dueAt: availableAt }, test }));
        await recordAudit(db, "run.queued_quiet_hours", { tenantId, userId: user.id, resource: recorded.id });
        return out(202, { ok: true, runId: recorded.id, jobId: job.id, duplicate: false,
          status: "waiting_delay", dueAt: availableAt,
          message: `Queued for after quiet hours. It runs at ${new Date(availableAt).toISOString()}; nothing has sent yet.` });
      }
      /* A: durable dispatch. The job row is claimed with a lease and
         heartbeat, then the hosted engine executes. A queued row is
         never reported as success; crash recovery reclaims the lease. */
      let executed: { status: string; summary: Record<string, unknown>; simulatedWaits: number } | null = null;
      const processed = await processJobById(db, job.id, `workspace-${user.id}`, async () => {
        await db.query("UPDATE workflow_runs SET started_at = ? WHERE tenant_id = ? AND id = ?",
          [Date.now(), tenantId, recorded.id]).catch(() => []);
        const store = new MemoryEngineStore();
        let runner = await makeRunner(db, user, tenantId, plan, store, undefined, test);
        let run = await runner.runNow(workflow, event, idempotencyKey);
        let simulatedWaits = 0;
        while (test && run.status === "waiting_delay" && run.dueAt && simulatedWaits < 5) {
          simulatedWaits += 1;
          const dueAt = run.dueAt;
          runner = await makeRunner(db, user, tenantId, plan, store, () => dueAt + 1000, test);
          const due = await runner.processDueJobs();
          run = due.find((r) => r.idempotencyKey === idempotencyKey) ?? run;
        }
        const summary = await persistRun(db, tenantId, recorded.id, store, run, test, event);
        executed = { status: run.status, summary, simulatedWaits };
      }).catch((e) => {
        throw e;
      });
      if (!executed) {
        return out(202, { ok: true, runId: recorded.id, jobId: job.id, duplicate: false,
          status: "queued", jobStatus: processed?.status ?? "queued",
          message: "Run is queued in the durable dispatch queue. It has not run yet; check History for the worker result." });
      }
      const done = executed as { status: string; summary: Record<string, unknown>; simulatedWaits: number };
      await db.query("UPDATE workflow_runs SET finished_at = ? WHERE tenant_id = ? AND id = ?",
        [Date.now(), tenantId, recorded.id]).catch(() => []);
      await recordAudit(db, "run.executed", {
        tenantId, userId: user.id, resource: recorded.id,
        detail: { status: done.status, test, jobId: job.id },
      });
      if (!test && ["done", "succeeded", "completed"].includes(done.status))
        await recordMilestone(db, "first_successful_run", user.id, tenantId).catch(() => false);
      return out(200, { ok: true, runId: recorded.id, jobId: job.id, duplicate: false,
        status: done.status, run: done.summary, simulatedWaits: done.simulatedWaits,
        message: done.status === "waiting_approval"
          ? "Waiting for your approval. Nothing has sent yet."
          : done.status === "waiting_delay"
            ? "Waiting as scheduled. The next step runs at its due time."
            : test
              ? `Sample test finished (${done.status.replace(/_/g, " ")}). Pretend connections were used; nothing real sent.`
              : `Run finished (${done.status.replace(/_/g, " ")}).` });
    }
    case "run-preview": {
      const denied = need("view"); if (denied) return denied;
      const flow = await getWorkflow(db, tenantId, s(body.workflowId, 120));
      if (!flow) return out(404, { ok: false, message: "Workflow not found." });
      const draft = definitionToDraft(flow.definition, flow.name);
      if (!draft) return out(400, { ok: false, message: "This flow's definition cannot be run. Open it in the builder, fix the steps, and save it again." });
      const eventRaw = body.event && typeof body.event === "object" && !Array.isArray(body.event)
        ? stripSecrets(body.event) as Record<string, unknown> : {};
      const requiredFields = requiredRunFields(draft);
      const missingFields = missingRunFields(draft, eventRaw);
      const items = Array.isArray(eventRaw.items) ? eventRaw.items : [];
      const triggers = await listTriggers(db, tenantId, flow.id);
      return out(200, { ok: true, workflowId: flow.id, requiredFields, missingFields,
        recipientCount: items.length || (eventRecipients(eventRaw).length ? 1 : 0),
        paused: flow.paused, archived: flow.archived,
        triggers: triggers.map((tr) => ({ kind: tr.kind, enabled: tr.enabled,
          time: tr.time, days: tr.days, timeZone: tr.timeZone,
          nextRunAt: tr.nextRunAt, lastRunAt: tr.lastRunAt })),
        message: missingFields.length
          ? `Still needed: ${missingFields.join(", ")}.`
          : "All required data is present. A person still approves before anything sends." });
    }
    case "triggers": {
      const denied = need("view"); if (denied) return denied;
      const flow = await getWorkflow(db, tenantId, s(body.workflowId, 120));
      if (!flow) return out(404, { ok: false, message: "Workflow not found." });
      const triggers = await listTriggers(db, tenantId, flow.id);
      return out(200, { ok: true, triggers: triggers.map((tr) => ({
        kind: tr.kind, enabled: tr.enabled, time: tr.time, days: tr.days,
        timeZone: tr.timeZone, event: tr.event, nextRunAt: tr.nextRunAt,
        lastRunAt: tr.lastRunAt, hasSecret: tr.hasSecret })) });
    }
    case "trigger-save": {
      const denied = need("edit_workflow"); if (denied) return denied;
      const flow = await getWorkflow(db, tenantId, s(body.workflowId, 120));
      if (!flow) return out(404, { ok: false, message: "Workflow not found." });
      const kind = s(body.kind, 20) as TriggerKind;
      if (kind === "schedule") {
        const time = s(body.time, 5);
        const days = Array.isArray(body.days)
          ? [...new Set(body.days.map(Number).filter((d) => d >= 0 && d <= 6))] : [];
        const timeZone = s(body.timezone ?? body.timeZone, 60) || "UTC";
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
          return out(400, { ok: false, message: "Pick a time like 09:00 (24-hour)." });
        if (!days.length)
          return out(400, { ok: false, message: "Pick at least one day for the schedule." });
        if (!validTimeZone(timeZone))
          return out(400, { ok: false, message: "That timezone is not recognised. Use one like Asia/Karachi or Europe/London." });
        const event = body.event && typeof body.event === "object" && !Array.isArray(body.event)
          ? stripSecrets(body.event) as Record<string, unknown> : {};
        if (JSON.stringify(event).length > 10_000)
          return out(400, { ok: false, message: "That trigger data is too large." });
        const trigger = await saveScheduleTrigger(db, tenantId, flow.id, user.id,
          { enabled: body.enabled !== false, time, days, timeZone, event });
        await recordAudit(db, "trigger.schedule_saved",
          { tenantId, userId: user.id, resource: flow.id });
        return out(200, { ok: true, nextRunAt: trigger.nextRunAt,
          trigger: { kind: trigger.kind, enabled: trigger.enabled,
          time: trigger.time, days: trigger.days, timeZone: trigger.timeZone,
          nextRunAt: trigger.nextRunAt, lastRunAt: trigger.lastRunAt },
          message: trigger.enabled
            ? `Schedule saved. Next run ${trigger.nextRunAt ? new Date(trigger.nextRunAt).toISOString() : "soon"} (${timeZone}). Approval still gates customer sends.`
            : "Schedule saved but paused. Enable it to run automatically." });
      }
      if (kind === "webhook") {
        const saved = await saveWebhookTrigger(db, tenantId, flow.id, user.id,
          { enabled: body.enabled !== false });
        await recordAudit(db, "trigger.webhook_saved",
          { tenantId, userId: user.id, resource: flow.id });
        const withSecret = "token" in saved ? saved : null;
        return out(200, { ok: true,
          trigger: { kind: "webhook", enabled: saved.trigger.enabled, hasSecret: true },
          ...(withSecret ? { webhookPath: `/hooks/${withSecret.token}`, webhookUrl: `/hooks/${withSecret.token}`,
            secret: withSecret.secret, webhookSecret: withSecret.secret } : {}),
          message: withSecret
            ? "Webhook trigger created. Copy the URL and secret now; the secret is shown once and stored only as a hash."
            : "Webhook trigger updated. The existing URL and secret still work; rotate to replace them." });
      }
      return out(400, { ok: false, message: "Trigger kind must be schedule or webhook." });
    }
    case "trigger-rotate-secret": {
      const denied = need("edit_workflow"); if (denied) return denied;
      const flow = await getWorkflow(db, tenantId, s(body.workflowId, 120));
      if (!flow) return out(404, { ok: false, message: "Workflow not found." });
      const rotated = await rotateWebhookSecret(db, tenantId, flow.id);
      if (!rotated) return out(404, { ok: false, message: "No webhook trigger on this flow yet. Create one first." });
      await recordAudit(db, "trigger.webhook_rotated",
        { tenantId, userId: user.id, resource: flow.id });
      return out(200, { ok: true, webhookPath: `/hooks/${rotated.token}`, webhookUrl: `/hooks/${rotated.token}`,
        secret: rotated.secret, webhookSecret: rotated.secret,
        message: "New webhook URL and secret created. The old ones stop working now; copy these, the secret is shown once." });
    }
    case "trigger-delete": {
      const denied = need("edit_workflow"); if (denied) return denied;
      const flow = await getWorkflow(db, tenantId, s(body.workflowId, 120));
      if (!flow) return out(404, { ok: false, message: "Workflow not found." });
      const kind = s(body.kind, 20) as TriggerKind;
      if (kind !== "schedule" && kind !== "webhook")
        return out(400, { ok: false, message: "Trigger kind must be schedule or webhook." });
      await deleteTrigger(db, tenantId, flow.id, kind);
      await recordAudit(db, "trigger.deleted",
        { tenantId, userId: user.id, resource: flow.id, detail: { kind } });
      return out(200, { ok: true, message: `${kind === "schedule" ? "Schedule" : "Webhook"} trigger removed. This flow is manual-run only until a trigger is saved again.` });
    }
    case "run-cancel": {
      const denied = need("run_workflow"); if (denied) return denied;
      const raw = await getRunRaw(db, tenantId, s(body.runId, 120));
      if (!raw) return out(404, { ok: false, message: "Run not found." });
      if (["done", "succeeded", "completed", "failed", "rejected", "canceled"].includes(raw.status))
        return out(400, { ok: false, message: `That run is already ${raw.status}, so it cannot be canceled.` });
      const jobs = await listJobs(db, tenantId, 100).catch(() => []);
      for (const job of jobs.filter((j) => j.runId === raw.id)) await cancelJob(db, tenantId, job.id);
      await updateRun(db, tenantId, raw.id, "canceled",
        JSON.stringify({ summary: { id: raw.id, workflowId: raw.workflowId, status: "canceled", steps: [] }, test: false }));
      await recordAudit(db, "run.canceled", { tenantId, userId: user.id, resource: raw.id });
      return out(200, { ok: true, runId: raw.id, status: "canceled", message: "Run canceled. Nothing further will send from it." });
    }
    case "run-approve":
    case "run-reject":
    case "run-resume": {
      const denied = need("run_workflow"); if (denied) return denied;
      const raw = await getRunRaw(db, tenantId, s(body.runId, 120));
      if (!raw) return out(404, { ok: false, message: "Run not found." });
      let detail: { snapshot?: unknown; test?: boolean; event?: Record<string, unknown> } = {};
      try { detail = JSON.parse(raw.detail ?? "{}") as typeof detail; } catch { /* legacy */ }
      const store = MemoryEngineStore.fromSnapshot(detail.snapshot);
      const stored = store.listRuns()[0];
      if (!stored)
        return out(400, { ok: false, message: "This run has no resumable engine state (it may be an older recorded test). Run a fresh test instead." });
      const test = detail.test === true;
      const event = detail.event ?? {};
      /* A reassigned approval belongs to the assignee; owners and
         admins can still step in. */
      if (action !== "run-resume" && raw.approvalAssignee &&
          raw.approvalAssignee.toLowerCase() !== user.email.toLowerCase() &&
          membership.role !== "owner" && membership.role !== "admin")
        return out(403, { ok: false, message: `This approval was reassigned to ${raw.approvalAssignee}. They approve or reject it in History.` });
      if (action === "run-resume" && stored.run.status === "waiting_delay" &&
          stored.run.dueAt && stored.run.dueAt > Date.now() && !test)
        return out(200, { ok: true, runId: raw.id, status: stored.run.status,
          run: runSummary(stored.run, test),
          message: `Still waiting. The next step runs at ${new Date(stored.run.dueAt).toISOString()}.` });
      /* Atomic claim (v0.6.0 QA: 5 simultaneous approvals sent 5
         WhatsApp messages). Exactly one caller moves the run out
         of its waiting state; the rest get a plain 409. */
      const expected = action === "run-resume" ? "waiting_delay" : "waiting_approval";
      const claimedStatus = action === "run-approve" ? "approving"
        : action === "run-reject" ? "rejecting" : "resuming";
      const claimed = await db.query(
        `UPDATE workflow_runs SET status = ?, updated_at = ?
         WHERE tenant_id = ? AND id = ? AND status = ? RETURNING id`,
        [claimedStatus, Date.now(), tenantId, raw.id, expected]);
      if (!claimed.length) {
        const fresh = await getRunRaw(db, tenantId, raw.id);
        return out(409, { ok: false, runId: raw.id, status: fresh?.status ?? raw.status,
          message: `That run is ${String(fresh?.status ?? raw.status).replace(/_/g, " ")}, so it cannot be ${action === "run-reject" ? "rejected" : action === "run-resume" ? "resumed" : "approved"} again. Nothing was sent twice.` });
      }
      const restoreClaim = async () => {
        await db.query(
          "UPDATE workflow_runs SET status = ?, updated_at = ? WHERE tenant_id = ? AND id = ? AND status = ?",
          [expected, Date.now(), tenantId, raw.id, claimedStatus]).catch(() => []);
      };
      try {
        if (action === "run-approve" && approvalExpired(raw.createdAt, Date.now())) {
          await updateRun(db, tenantId, raw.id, "rejected",
            JSON.stringify({ summary: { id: raw.id, workflowId: raw.workflowId, status: "rejected", steps: [], test }, test, event }));
          return out(400, { ok: false, runId: raw.id, status: "rejected",
            message: `That approval expired after ${DEFAULT_APPROVAL_POLICY.approvalTimeoutHours} hours, so nothing sent. Run it again for a fresh approval.` });
        }
        /* Re-check opt-out, pause, archive, kill switches and quiet
           hours at send time, not creation time. */
        if (action !== "run-reject") {
          const flow = await getWorkflow(db, tenantId, raw.workflowId);
          const draft = flow ? definitionToDraft(flow.definition, flow.name) : null;
          if (flow && draft) {
            const recheck = await sendRecheck(db, tenantId, flow, draft, event, test);
            if (recheck?.quietUntil && action === "run-approve") {
              await restoreClaim();
              const job = await enqueueJob(db, {
                tenantId, workflowId: raw.workflowId, runId: raw.id, kind: "run_approve",
                payload: { workflowId: raw.workflowId, runRowId: raw.id, test },
                idempotencyKey: `approve:${raw.id}:${recheck.quietUntil}`,
                availableAt: recheck.quietUntil,
              }).catch(() => null);
              await recordAudit(db, "run.approval_queued_quiet_hours",
                { tenantId, userId: user.id, resource: raw.id, detail: { dueAt: recheck.quietUntil } });
              return out(202, { ok: true, runId: raw.id, jobId: job?.id ?? null,
                status: "waiting_approval", dueAt: recheck.quietUntil,
                message: `${recheck.problem} The approval is queued and runs then; you can still reject it before that.` });
            }
            if (recheck) {
              await restoreClaim();
              return out(400, { ok: false, runId: raw.id, status: expected, message: recheck.problem });
            }
          }
        }
        let runner = await makeRunner(db, user, tenantId, plan, store, undefined, test);
        let run: RunRecord;
        if (action === "run-approve") run = await runner.approve(stored.workflow, stored.run);
        else if (action === "run-reject") run = runner.reject(stored.workflow, stored.run);
        else {
          const due = await runner.processDueJobs();
          run = due.find((r) => r.idempotencyKey === stored.run.idempotencyKey) ?? stored.run;
          if (run.status === "waiting_delay" && run.dueAt && run.dueAt > Date.now() && !test) {
            await persistRun(db, tenantId, raw.id, store, run, test, event);
            return out(200, { ok: true, runId: raw.id, status: run.status,
              run: runSummary(run, test),
              message: `Still waiting. The next step runs at ${new Date(run.dueAt).toISOString()}.` });
          }
        }
        let simulatedWaits = 0;
        while (test && run.status === "waiting_delay" && run.dueAt && simulatedWaits < 5) {
          simulatedWaits += 1;
          const dueAt = run.dueAt;
          runner = await makeRunner(db, user, tenantId, plan, store, () => dueAt + 1000, test);
          const due = await runner.processDueJobs();
          run = due.find((r) => r.idempotencyKey === stored.run.idempotencyKey) ?? run;
        }
        const summary = await persistRun(db, tenantId, raw.id, store, run, test, event);
        await recordAudit(db, action === "run-reject" ? "run.rejected" : "run.approved",
          { tenantId, userId: user.id, resource: raw.id, detail: { status: run.status, test } });
        return out(200, { ok: true, runId: raw.id, status: run.status, run: summary, simulatedWaits,
          message: action === "run-reject" ? "Rejected. Nothing sent."
            : run.status === "waiting_approval" ? "Waiting for your approval. Nothing has sent yet."
            : `Run ${run.status.replace(/_/g, " ")}.` });
      } catch (e) {
        await restoreClaim();
        return out(503, { ok: false, runId: raw.id, status: expected,
          message: "That approval could not be processed, so nothing was sent. Try again in a moment." });
      }
    }
    case "run-reassign": {
      const denied = need("run_workflow"); if (denied) return denied;
      const raw = await getRunRaw(db, tenantId, s(body.runId, 120));
      if (!raw) return out(404, { ok: false, message: "Run not found." });
      if (raw.status !== "waiting_approval")
        return out(400, { ok: false, message: "That run is not waiting for approval." });
      const assignee = s(body.assigneeEmail, 254).trim().toLowerCase();
      const members = await listMembers(db, tenantId);
      if (!members.some((m) => m.email.toLowerCase() === assignee && m.role !== "viewer"))
        return out(400, { ok: false, message: "Choose a workspace member (not a viewer) to approve this run." });
      /* Real reassignment: stored on the run and enforced at
         approve/reject time, not just a log entry (v0.6.0 QA). */
      const updated = await db.query(
        `UPDATE workflow_runs SET approval_assignee = ?, updated_at = ?
         WHERE tenant_id = ? AND id = ? AND status = 'waiting_approval' RETURNING id`,
        [assignee, Date.now(), tenantId, raw.id]);
      if (!updated.length)
        return out(409, { ok: false, message: "That run is no longer waiting for approval." });
      await recordAudit(db, "run.approval_reassigned", {
        tenantId, userId: user.id, resource: raw.id, detail: { assignee },
      });
      return out(200, { ok: true, runId: raw.id, approvalAssignee: assignee,
        message: `Approval reassigned to ${assignee}. Nothing has sent yet; they approve or reject in History.` });
    }
    case "ai-settings":
      return out(200, { ok: true, ai: await aiPublicState(db, tenantId, plan) });
    case "ai-settings-save": {
      const denied = need("manage_credentials"); if (denied) return denied;
      const result = await saveAiSettings(db, tenantId, {
        enabled: body.enabled === true,
        freeTierAcknowledged: body.freeTierAcknowledged === true,
        redactPii: body.redactPii !== false,
        model: s(body.model, 80).trim().toLowerCase() || "gemini-flash-lite-latest",
      });
      if (!result.ok) return out(400, { ok: false, message: result.message });
      return out(200, { ok: true, ai: await aiPublicState(db, tenantId, plan),
        message: body.enabled === true
          ? "Gemini AI helper is on for this workspace. Rules and approval still guard every flow."
          : "Gemini AI helper is off. FlowCheck rules still build and explain flows." });
    }
    case "ai-assist": {
      const denied = need("run_workflow"); if (denied) return denied;
      const task = s(body.task, 40) as GeminiTask;
      if (!(GEMINI_TASKS as readonly string[]).includes(task))
        return out(400, { ok: false, message: "Unknown AI task." });
      let draft: BlueprintDraft | undefined;
      if (body.draft && typeof body.draft === "object") {
        const validated = validateBlueprintDraft(body.draft);
        if (validated.ok) draft = validated.draft;
      } else if (typeof body.workflowId === "string" && body.workflowId) {
        const flow = await getWorkflow(db, tenantId, s(body.workflowId, 120));
        if (!flow) return out(404, { ok: false, message: "Workflow not found." });
        draft = definitionToDraft(flow.definition, flow.name) ?? undefined;
      }
      const input: AiInput = {
        problem: s(body.problem, 2000) || undefined,
        message: s(body.message, 4000) || undefined,
        error: s(body.error, 4000) || undefined,
        industry: s(body.industry, 120) || undefined,
        output: s(body.output, 300) || undefined,
        apps: Array.isArray(body.apps) ? body.apps.slice(0, 10).map((a) => s(a, 40)) : undefined,
        draft,
      };
      if ((task === "build_flow" && !(input.problem ?? input.message)?.trim()) ||
          ((task === "classify" || task === "draft" || task === "reply") && !(input.message ?? input.problem)?.trim()) ||
          (task === "fix_error" && !(input.error ?? input.message)?.trim()))
        return out(400, { ok: false, message: "Describe the job or paste the message/error first." });
      const result = await runAi(db, user, tenantId, plan, task, input);
      return out(200, { ...result, ai: await aiPublicState(db, tenantId, plan) });
    }
    case "members":
      return out(200, { ok: true, members: await listMembers(db, tenantId) });
    case "member-add": {
      const denied = need("manage_members"); if (denied) return denied;
      const email = s(body.email, 254).trim().toLowerCase();
      const role = s(body.role, 20) as Role;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        return out(400, { ok: false, message: "That doesn't look like an email address." });
      if (!["admin", "member", "viewer"].includes(role))
        return out(400, { ok: false, message: "Role must be admin, member or viewer. Owners are made by an existing owner." });
      const existing = await listMembers(db, tenantId);
      if (existing.some((m) => m.email === email))
        return out(409, { ok: false, message: "That person is already a workspace member. Adding them again does not change their role; use the role control instead." });
      const problem = limitProblem(plan, await usageForTenant(db, tenantId), "members");
      if (problem) return out(402, { ok: false, message: problem });
      const result = await addMember(db, tenantId, email, role, PLAN_LIMITS[plan].members);
      if (result.ok) {
        await recordAudit(db, "member.added", { tenantId, userId: user.id, detail: { email, role } });
        return out(200, { ok: true, message: "Member added." });
      }
      if (result.code === "exists") return out(409, { ok: false, message: result.message });
      if (result.code === "limited") return out(402, { ok: false, message: result.message });
      /* M: invite lifecycle for people without an account yet. The
         token is shown once to the inviting admin and emailed when a
         provider/domain is configured; it expires in 7 days and can
         be revoked. */
      const invite = await createInvite(db, tenantId, email, role, user.id);
      let emailed = false;
      if (emailConfigured() && config.siteUrl) {
        const sent = await sendEmailWithRetry(db, email, "You are invited to a FlowCheck workspace",
          `Accept your FlowCheck workspace invite within 7 days: ${config.siteUrl}/login?invite=${invite.token}`);
        emailed = sent.sent;
      }
      await recordAudit(db, "member.invited", { tenantId, userId: user.id, resource: invite.id, detail: { email, role, emailed } });
      return out(200, { ok: true, inviteId: invite.id, inviteToken: invite.token,
        message: emailed
          ? "Invite emailed. It expires in 7 days and can be revoked in Members."
          : "Invite created. Email sending is not configured yet, so share this one-time invite token with them yourself. It expires in 7 days." });
    }
    case "member-role": {
      const denied = need("manage_members"); if (denied) return denied;
      const role = s(body.role, 20) as Role;
      if (!["owner", "admin", "member", "viewer"].includes(role))
        return out(400, { ok: false, message: "Unknown role." });
      if (role === "owner" && membership.role !== "owner")
        return out(403, { ok: false, message: "Only an owner can make another owner." });
      const targetRole = (await listMembers(db, tenantId))
        .find((m) => m.userId === s(body.userId, 120));
      if (targetRole?.role === "owner" && membership.role !== "owner")
        return out(403, { ok: false, message: "Only an owner can change an owner's role." });
      const result = await setMemberRole(db, tenantId, s(body.userId, 120), role);
      return result.ok ? out(200, { ok: true }) : out(400, { ok: false, message: result.message });
    }
    case "member-remove": {
      const denied = need("manage_members"); if (denied) return denied;
      const targetRemove = (await listMembers(db, tenantId))
        .find((m) => m.userId === s(body.userId, 120));
      if (targetRemove?.role === "owner" && membership.role !== "owner")
        return out(403, { ok: false, message: "Only an owner can remove an owner." });
      const result = await removeMember(db, tenantId, s(body.userId, 120));
      return result.ok ? out(200, { ok: true }) : out(400, { ok: false, message: result.message });
    }
    case "integrations": {
      const connected = await listCredentials(db, tenantId);
      return out(200, {
        ok: true,
        connectorMode: config.connectorMode,
        vaultConfigured: vaultConfigured(),
        providers: CONNECTOR_KINDS.map((provider) => ({
          ...PROVIDER_SPECS[provider],
          connected: connected.some((c) => c.provider === provider),
          label: connected.find((c) => c.provider === provider)?.label ?? PROVIDER_SPECS[provider].label,
        })),
        /* Optional Gemini BYOK: metadata only, the key never leaves
           the encrypted vault. */
        gemini: {
          provider: "gemini", label: "Gemini AI (your free key)",
          connected: connected.some((c) => c.provider === "gemini"),
          serverKeyConfigured: geminiPublicStatus().serverKeyConfigured,
          setupNote: "Optional. Paste your own free Gemini API key from Google AI Studio; it is encrypted in the vault, used only on the server, and never shown again. Or leave it empty to use the server key / built-in rules.",
        },
        ai: await aiPublicState(db, tenantId, plan),
      });
    }
    case "credentials":
      return out(200, { ok: true, credentials: await listCredentials(db, tenantId) });
    case "credential-save": {
      const denied = need("manage_credentials"); if (denied) return denied;
      const provider = s(body.provider, 40) as CredentialProvider;
      if (provider !== "gemini" && !CONNECTOR_KINDS.includes(provider as ConnectorKind))
        return out(400, { ok: false, message: "Unknown integration provider." });
      const fieldsRaw = body.fields;
      if (!fieldsRaw || typeof fieldsRaw !== "object" || Array.isArray(fieldsRaw))
        return out(400, { ok: false, message: "Add the connection fields for this integration." });
      const fields: Record<string, string> = {};
      for (const [k, v] of Object.entries(fieldsRaw as Record<string, unknown>))
        if (typeof v === "string" && v.trim()) fields[k] = v.trim();
      const existing = await listCredentials(db, tenantId);
      if (provider !== "gemini" && !existing.some((c) => c.provider === provider)) {
        const problem = limitProblem(plan, await usageForTenant(db, tenantId), "credentials");
        if (problem) return out(402, { ok: false, message: problem });
      }
      const label = provider === "gemini" ? "Gemini AI (your free key)" : PROVIDER_SPECS[provider as ConnectorKind].label;
      const result = await saveCredential(
        db, tenantId, user.id, provider,
        s(body.label, 120).trim() || label,
        fields, vaultKeysFromEnv(), PLAN_LIMITS[plan].credentials);
      if (result.ok) {
        await recordAudit(db, "credential.saved", { tenantId, userId: user.id, resource: provider });
        if (provider !== "gemini") await recordMilestone(db, "connector_connected", user.id, tenantId).catch(() => false);
      }
      return result.ok
        ? out(200, { ok: true, message: `${label} credential saved encrypted. It is never shown again.` })
        : out(400, { ok: false, message: result.message });
    }
    case "credential-delete": {
      const denied = need("manage_credentials"); if (denied) return denied;
      const provider = s(body.provider, 40);
      let revokeNote = "";
      if (config.connectorMode === "live" && CONNECTOR_KINDS.includes(provider as ConnectorKind)) {
        try {
          const fields = await resolveCredential(db, tenantId, provider as ConnectorKind, vaultKeysFromEnv());
          if (fields) revokeNote = ` ${(await revokeCredential(provider as ConnectorKind, fields)).detail}`;
        } catch { revokeNote = " Provider revocation could not be confirmed; rotate the token in that provider too."; }
      }
      const deleted = await deleteCredential(db, tenantId, provider);
      if (deleted) await recordAudit(db, "credential.deleted", { tenantId, userId: user.id, resource: provider });
      return deleted
        ? out(200, { ok: true, message: s(body.provider, 40) === "gemini"
            ? "Your Gemini key was removed. FlowCheck rules (and any server key) still work."
            : `Integration disconnected.${revokeNote}` })
        : out(404, { ok: false, message: "That integration is not connected." });
    }
    case "jobs":
      return out(200, { ok: true, jobs: await listJobs(db, tenantId, 50).catch(() => []) });
    case "job-cancel": {
      const denied = need("run_workflow"); if (denied) return denied;
      const canceled = await cancelJob(db, tenantId, s(body.jobId, 120));
      return canceled ? out(200, { ok: true, message: "Job canceled." })
        : out(404, { ok: false, message: "Job not found or already finished." });
    }
    case "process-next-job": {
      const denied = need("run_workflow"); if (denied) return denied;
      let result: Record<string, unknown> | null = null;
      const processed = await processOneJob(db, `workspace-${user.id}`, async (job) => {
        if (job.tenantId !== tenantId) throw new Error("Job belongs to another workspace.");
        const done = await executeDispatchJob(db, user, tenantId, plan, job);
        result = { runId: done.runId, status: done.status, run: done.summary };
      }, tenantId);
      if (!processed) return out(200, { ok: true, processed: false, message: "No due job in this workspace queue." });
      await recordAudit(db, "job.processed", { tenantId, userId: user.id, resource: processed.job.id, detail: { status: processed.status } });
      return out(200, { ok: true, processed: true, jobId: processed.job.id,
        jobStatus: processed.status, ...(result ?? {}) });
    }
    case "audit": {
      const denied = need("manage_members"); if (denied) return denied;
      return out(200, { ok: true, audit: await listAudit(db, tenantId, 100).catch(() => []) });
    }
    case "diagnostics": {
      const denied = need("manage_members"); if (denied) return denied;
      return out(200, { ok: true, diagnostics: await supportDiagnostics(db, tenantId) });
    }
    case "invites": {
      const denied = need("manage_members"); if (denied) return denied;
      return out(200, { ok: true, invites: await listInvites(db, tenantId).catch(() => []) });
    }
    case "invite-revoke": {
      const denied = need("manage_members"); if (denied) return denied;
      const revoked = await revokeInvite(db, tenantId, s(body.inviteId, 120));
      if (revoked) await recordAudit(db, "member.invite_revoked", { tenantId, userId: user.id, resource: s(body.inviteId, 120) });
      return revoked ? out(200, { ok: true, message: "Invite revoked." })
        : out(404, { ok: false, message: "Invite not found or already used." });
    }
    case "invite-accept": {
      const result = await acceptWorkspaceInvite(db, s(body.token, 200), user.id, user.email);
      if (!result.ok) return out(400, { ok: false, message: result.message });
      await recordAudit(db, "workspace.invite_accepted", { tenantId: result.tenantId, userId: user.id });
      return out(200, { ok: true, tenantId: result.tenantId, role: result.role, message: "Workspace invite accepted." });
    }
    case "connector-health": {
      const health = [];
      for (const provider of CONNECTOR_KINDS) {
        let fields = null;
        try { fields = await resolveCredential(db, tenantId, provider, vaultKeysFromEnv()); } catch { fields = null; }
        const item = await connectorHealth(provider, fields, config.connectorMode);
        health.push(item);
        await db.query(
          `INSERT INTO connector_health (tenant_id, provider, status, detail, checked_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(tenant_id, provider) DO UPDATE SET status = excluded.status,
             detail = excluded.detail, checked_at = excluded.checked_at, expires_at = excluded.expires_at`,
          [tenantId, provider, item.status, item.detail, item.checkedAt, item.expiresAt]).catch(() => []);
      }
      return out(200, { ok: true, connectorMode: config.connectorMode, health });
    }
    case "suppressions": {
      const rows = await db.query(
        "SELECT recipient, channel, reason, created_at FROM message_suppressions WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 200",
        [tenantId]).catch(() => []);
      return out(200, { ok: true, suppressions: rows.map((r) => ({
        recipient: String(r.recipient), channel: String(r.channel),
        reason: String(r.reason), createdAt: Number(r.created_at),
      })) });
    }
    case "suppression-add": {
      const denied = need("edit_workflow"); if (denied) return denied;
      const recipient = normalizeRecipient(s(body.recipient, 254));
      const channel = ["whatsapp", "email", "sms", "any"].includes(s(body.channel, 20)) ? s(body.channel, 20) : "any";
      if (!recipient) return out(400, { ok: false, message: "Add the recipient who opted out." });
      await db.query(
        `INSERT INTO message_suppressions (tenant_id, recipient, channel, reason, created_at)
         VALUES (?, ?, ?, ?, ?) ON CONFLICT(tenant_id, recipient, channel) DO UPDATE SET reason = excluded.reason`,
        [tenantId, recipient, channel, s(body.reason, 200) || "opted out", Date.now()]);
      await recordAudit(db, "suppression.added", { tenantId, userId: user.id, detail: { channel } });
      return out(200, { ok: true, message: "Opt-out saved. That recipient will not be messaged by this workspace." });
    }
    case "suppression-remove": {
      const denied = need("manage_credentials"); if (denied) return denied;
      const rows = await db.query(
        "DELETE FROM message_suppressions WHERE tenant_id = ? AND recipient = ? AND channel = ? RETURNING recipient",
        [tenantId, normalizeRecipient(s(body.recipient, 254)), s(body.channel, 20) || "any"]);
      return rows.length ? out(200, { ok: true, message: "Opt-out removed by an admin." })
        : out(404, { ok: false, message: "Opt-out not found." });
    }
    case "llm-providers": {
      const denied = need("view"); if (denied) return denied;
      const [credentials, settings] = await Promise.all([
        listCredentials(db, tenantId), listProviderSettings(db, tenantId),
      ]);
      return out(200, {
        ok: true, plan,
        providers: LLM_PROVIDER_CATALOG.map((spec) => {
          const setting = settings.find((x) => x.provider === spec.id);
          return {
            ...spec,
            connected: credentials.some((c) => c.provider === `llm:${spec.id}`) ||
              (spec.id === "gemini" && credentials.some((c) => c.provider === "gemini")),
            model: setting?.model || spec.defaultModel,
            baseUrl: setting?.baseUrl || spec.baseUrl,
            fallbackOrder: setting?.fallbackOrder ?? 0,
          };
        }),
        privacyWarning: "Hosted providers receive only what you send after acknowledging. FlowCheck removes secrets always and personal details by default, and never sends your credentials. Free tiers (especially Gemini free) may use content to improve the provider's products and human reviewers may read it, so never send sensitive customer data. Local Ollama/LM Studio models run on your machine: your browser calls them directly and nothing goes to FlowCheck's server.",
        quotas: { dailyHostedCalls: LLM_DAILY_LIMITS[plan] ?? 20, plan },
      });
    }
    case "llm-provider-save": {
      const denied = need("manage_credentials"); if (denied) return denied;
      const spec = llmProviderSpec(s(body.provider, 40));
      if (!spec) return out(400, { ok: false, message: "Unknown LLM provider." });
      const model = s(body.model, 200).trim() || spec.defaultModel;
      const baseUrl = (s(body.baseUrl, 500).trim() || spec.baseUrl).replace(/\/+$/, "");
      const problem = llmBaseUrlProblem(spec, baseUrl);
      if (problem) return out(400, { ok: false, message: problem });
      const apiKey = s(body.apiKey, 512).trim();
      if (apiKey) {
        const credentialProvider = (spec.id === "gemini" ? "gemini" : `llm:${spec.id}`) as CredentialProvider;
        const saved = await saveCredential(db, tenantId, user.id, credentialProvider,
          `${spec.label} (your key)`, { apiKey }, vaultKeysFromEnv());
        if (!saved.ok) return out(400, { ok: false, message: saved.message });
      } else if (!spec.browserDirect) {
        const existing = await listCredentials(db, tenantId);
        const connected = existing.some((c) => c.provider === `llm:${spec.id}`) ||
          (spec.id === "gemini" && existing.some((c) => c.provider === "gemini"));
        if (!connected)
          return out(400, { ok: false, message: `${spec.label} needs your API key (BYOK) to connect. It is stored encrypted and never shown again.` });
      }
      await saveProviderSetting(db, tenantId, {
        provider: spec.id, model, baseUrl,
        fallbackOrder: Math.max(0, Math.min(99, Math.floor(num(body.fallbackOrder) || 0))),
      });
      await recordAudit(db, "llm.provider_saved", {
        tenantId, userId: user.id, resource: spec.id, detail: { model, keyUpdated: Boolean(apiKey) },
      });
      return out(200, {
        ok: true,
        message: spec.browserDirect
          ? `${spec.label} saved. It runs on your machine; use the browser test/create buttons here.`
          : `${spec.label} connected. Your key is encrypted in the vault and never shown again. Run the test call to prove the model answers.`,
      });
    }
    case "llm-provider-delete": {
      const denied = need("manage_credentials"); if (denied) return denied;
      const spec = llmProviderSpec(s(body.provider, 40));
      if (!spec) return out(400, { ok: false, message: "Unknown LLM provider." });
      const deleted = await deleteCredential(db, tenantId, `llm:${spec.id}`);
      const deletedGemini = spec.id === "gemini"
        ? await deleteCredential(db, tenantId, "gemini") : false;
      await deleteProviderSetting(db, tenantId, spec.id);
      await recordAudit(db, "llm.provider_deleted", { tenantId, userId: user.id, resource: spec.id });
      return out(200, {
        ok: true, deleted: deleted || deletedGemini,
        message: `${spec.label} disconnected. Its stored key was deleted; rotate it at the provider too if it was ever shared.`,
      });
    }
    case "llm-provider-test": {
      const denied = need("manage_credentials"); if (denied) return denied;
      const spec = llmProviderSpec(s(body.provider, 40));
      if (!spec) return out(400, { ok: false, message: "Unknown LLM provider." });
      if (killSwitchOn("ai"))
        return out(503, { ok: false, message: "AI calls are paused by the operator kill switch. Local browser models, paste import and built-in rules still work." });
      const quota = await llmQuotaProblem(db, tenantId, plan);
      if (quota) return out(429, { ok: false, message: quota });
      const settings = await listProviderSettings(db, tenantId);
      const setting = settings.find((x) => x.provider === spec.id);
      const model = s(body.model, 200).trim() || setting?.model || spec.defaultModel;
      const baseUrl = (s(body.baseUrl, 500).trim() || setting?.baseUrl || spec.baseUrl).replace(/\/+$/, "");
      let apiKey = s(body.apiKey, 512).trim();
      if (!apiKey && !spec.browserDirect) {
        const fields = await resolveCredential(db, tenantId,
          (spec.id === "gemini" ? "gemini" : `llm:${spec.id}`) as CredentialProvider,
          vaultKeysFromEnv()).catch(() => null);
        apiKey = fields?.apiKey ?? "";
      }
      const started = Date.now();
      const reply = await llmChat({
        spec, baseUrl, model, apiKey,
        messages: [{ role: "user", content: "Reply with exactly: OK" }],
        maxTokens: 16, timeoutMs: 30_000,
        allowLocalServerCall: process.env.FC_ALLOW_LOCAL_LLM === "1",
      });
      await logLlmCall(db, {
        tenantId, action: "provider-test", status: reply.ok ? "ok" : `error_${reply.status}`,
        detail: { provider: spec.id, model, latencyMs: Date.now() - started },
      });
      await recordAudit(db, "llm.provider_tested", {
        tenantId, userId: user.id, resource: spec.id,
        detail: { model, ok: reply.ok },
      });
      return reply.ok
        ? out(200, { ok: true, provider: spec.id, model, latencyMs: Date.now() - started,
            message: `${spec.label} answered (${model}, ${Date.now() - started}ms). It can create workflows and, with a FlowCheck API key, use your workflows as tools.` })
        : out(reply.status >= 400 && reply.status < 600 ? reply.status : 502,
            { ok: false, provider: spec.id, model, message: reply.message });
    }
    case "llm-create": {
      const denied = need("edit_workflow"); if (denied) return denied;
      const problemText = s(body.problem, 2000).trim();
      if (problemText.length < 8)
        return out(400, { ok: false, message: "Describe the job in a sentence or two first." });
      const providerId = s(body.provider, 40) || "auto";
      if (killSwitchOn("ai") && providerId !== "rules")
        return out(503, { ok: false, message: "AI calls are paused by the operator kill switch. Local browser models, paste import and built-in rules still work." });
      const [credentials, settings] = await Promise.all([
        listCredentials(db, tenantId), listProviderSettings(db, tenantId),
      ]);
      const connected = LLM_PROVIDER_CATALOG
        .filter((spec) => !spec.browserDirect)
        .filter((spec) => credentials.some((c) => c.provider === `llm:${spec.id}`) ||
          (spec.id === "gemini" && credentials.some((c) => c.provider === "gemini")))
        .sort((a, b) => {
          const order = (id: string) => settings.find((x) => x.provider === id)?.fallbackOrder ?? 50;
          return order(a.id) - order(b.id);
        });
      const chosen = providerId === "auto" ? connected
        : connected.filter((spec) => spec.id === providerId);
      if (providerId !== "auto" && providerId !== "rules" && !chosen.length) {
        const spec = llmProviderSpec(providerId);
        return out(400, { ok: false, message: spec?.browserDirect
          ? `${spec.label} runs on your machine, so creation happens in your browser with the local create button. Nothing is sent to FlowCheck's server.`
          : `${spec?.label ?? providerId} is not connected yet. Connect your key above, use Auto fallback, a free local model, paste-from-any-LLM, or built-in rules.` });
      }
      if (chosen.length && body.acknowledged !== true)
        return out(400, { ok: false, message: "Acknowledge the privacy warning first: your description goes to the chosen provider, secrets and personal details are removed, and free tiers may use content to improve the provider's products." });
      if (chosen.length) {
        const quota = await llmQuotaProblem(db, tenantId, plan);
        if (quota) return out(429, { ok: false, message: quota });
      }
      const providers = [];
      for (const spec of chosen) {
        const setting = settings.find((x) => x.provider === spec.id);
        const fields = await resolveCredential(db, tenantId,
          (spec.id === "gemini" ? "gemini" : `llm:${spec.id}`) as CredentialProvider,
          vaultKeysFromEnv()).catch(() => null);
        providers.push({
          spec,
          baseUrl: setting?.baseUrl || spec.baseUrl,
          model: (providerId === spec.id && s(body.model, 200).trim()) || setting?.model || spec.defaultModel,
          apiKey: fields?.apiKey ?? "",
        });
      }
      const result = await createWorkflowWithFallback(providers, problemText, {
        redactPii: body.redactPii !== false,
        allowLocalServerCall: process.env.FC_ALLOW_LOCAL_LLM === "1",
      });
      await logLlmCall(db, {
        tenantId, action: chosen.length ? "provider-create" : "rules-create",
        status: result.ok ? "ok" : "rules_fallback",
        detail: { provider: providerId, source: result.source, attempts: result.attempts.length },
      });
      await recordAudit(db, "llm.workflow_created", {
        tenantId, userId: user.id, resource: result.source,
        detail: { provider: providerId, ok: result.ok },
      });
      return out(200, {
        ok: true, source: result.source, draft: result.draft,
        attempts: result.attempts, errors: result.errors, message: result.message,
      });
    }
    case "llm-keys": {
      const denied = need("manage_credentials"); if (denied) return denied;
      const keys = await listLlmKeys(db, tenantId);
      return out(200, { ok: true, plan, keys: keys.map(publicKey),
        scopes: ALL_LLM_SCOPES,
        message: "Keys are shown once at creation and stored hashed. Revoke any key you no longer use." });
    }
    case "llm-key-create": {
      const denied = need("manage_credentials"); if (denied) return denied;
      const created = await createLlmKey(db, {
        tenantId, userId: user.id, plan,
        name: s(body.name, 120),
        scopes: Array.isArray(body.scopes) ? body.scopes.map((x) => s(x, 40)) : [],
        workflowIds: Array.isArray(body.workflowIds)
          ? body.workflowIds.map((x) => s(x, 120)).filter(Boolean) : null,
        rateLimitPerHour: num(body.rateLimitPerHour) || 60,
        approvalRequired: body.approvalRequired !== false,
        expiresInDays: body.expiresInDays == null ? null : num(body.expiresInDays),
      });
      if (!created.ok) return out(created.status, { ok: false, message: created.message });
      await recordAudit(db, "llm.key_created", {
        tenantId, userId: user.id, resource: created.record.id,
        detail: { scopes: created.record.scopes, workflowIds: created.record.workflowIds },
      });
      return out(200, {
        ok: true, key: created.key, record: publicKey(created.record),
        message: "Copy this key now. It is shown once, stored hashed, and cannot be recovered. Put it only in your LLM app's secret/connector settings.",
      });
    }
    case "llm-key-revoke": {
      const denied = need("manage_credentials"); if (denied) return denied;
      const revoked = await revokeLlmKey(db, tenantId, s(body.keyId, 120));
      if (revoked) await recordAudit(db, "llm.key_revoked", {
        tenantId, userId: user.id, resource: s(body.keyId, 120),
      });
      return revoked
        ? out(200, { ok: true, message: "Key revoked. Any LLM using it stops working immediately." })
        : out(404, { ok: false, message: "That key was not found or is already revoked." });
    }
    case "llm-export": {
      const denied = need("view"); if (denied) return denied;
      const flow = await getWorkflow(db, tenantId, s(body.workflowId, 120));
      if (!flow) return out(404, { ok: false, message: "Workflow not found." });
      const draft = definitionToDraft(flow.definition, flow.name);
      if (!draft) return out(400, { ok: false, message: "This flow's definition cannot be exported. Open it in the builder, fix the steps, and save it again." });
      const provider = (["chatgpt", "claude", "gemini", "local", "custom"].includes(s(body.provider, 20))
        ? s(body.provider, 20) : "custom") as LlmProviderId;
      const pack = buildLlmPack(
        { name: draft.name, steps: draft.steps, connections: draft.connections, agent: draft.agent as never },
        { workflowId: flow.id, provider, baseUrl: s(body.baseUrl, 300) });
      const mock = body.test === true ? mockLlmToolCall(
        { name: draft.name, steps: draft.steps, connections: draft.connections, agent: draft.agent as never },
        { customer_name: "Sam", customer_email: "sam@example.com", customer_phone: "+15550000000",
          name: "Sam", email: "sam@example.com", phone: "+15550000000",
          consent_confirmed: true, idempotency_key: "mock-test-1", test: true }) : null;
      await recordAudit(db, "llm.exported", {
        tenantId, userId: user.id, resource: flow.id, detail: { provider },
      });
      return out(200, { ok: true, locked: false, pack, mock,
        message: "Export ready. It contains no API key and no credentials." });
    }
    case "llm-audit": {
      const denied = need("manage_credentials"); if (denied) return denied;
      return out(200, { ok: true, calls: await listLlmCalls(db, tenantId, 50) });
    }
    case "billing": {
      const denied = need("manage_billing"); if (denied) return denied;
      return out(200, {
        ok: true,
        plan: "free",
        monetization: "free-ad-supported",
        message: "FlowCheck is free for everyone, supported by advertising. There is no subscription, checkout or billing portal.",
        status: "active",
        currentPeriodEnd: null,
        cancelAt: null,
        foundingNumber: null,
        customerPortalUrl: null,
        checkoutEnabled: false,
        orders: [],
      });
    }
    default:
      return out(404, { ok: false, message: "Unknown workspace action." });
  }
}

/** Scheduled dispatch worker entry (production/scripts/worker.ts):
    claims one due job globally with a lease, executes it as the
    workspace owner under that workspace's plan, persists the run.
    Crash recovery is the lease expiry in claimJob. */
export async function runDispatchWorkerOnce(
  db: Db, workerId = `worker-${process.pid}`,
): Promise<{ processed: boolean; jobId?: string; status?: string }> {
  const holder: { result: { jobId: string; status: string } | null } = { result: null };
  const processed = await processOneJob(db, workerId, async (job) => {
    const tenantId = job.tenantId;
    const ownerRow = await db.one(
      "SELECT owner_user_id FROM tenants WHERE id = ?", [tenantId]).catch(() => null);
    const ownerId = ownerRow ? String(ownerRow.owner_user_id) : "";
    const ownerRowUser = ownerId
      ? await db.one("SELECT id, email FROM users WHERE id = ?", [ownerId]).catch(() => null)
      : null;
    if (!ownerRowUser) throw new Error("Workspace owner no longer exists.");
    const owner: User = { id: String(ownerRowUser.id), email: String(ownerRowUser.email) } as User;
    const ownerEnt = await getEntitlement(db, owner.id).catch(() => null);
    const plan: PlanName = ownerEnt &&
      (ownerEnt.plan === "pro" || ownerEnt.plan === "lifetime" || ownerEnt.plan === "agency") &&
      (ownerEnt.status === "active" ||
        ((ownerEnt.status === "canceled" || ownerEnt.status === "past_due") &&
          ownerEnt.currentPeriodEnd && ownerEnt.currentPeriodEnd > Date.now()))
      ? ownerEnt.plan : "free";
    const done = await executeDispatchJob(db, owner, tenantId, plan, job);
    await recordAudit(db, "job.worker_processed", {
      tenantId, userId: owner.id, resource: job.id, detail: { status: done.status },
    });
    holder.result = { jobId: job.id, status: done.status };
  });
  if (!processed) return { processed: false };
  return { processed: true, jobId: processed.job.id, status: holder.result?.status ?? processed.status };
}

/* --- Schedule + webhook trigger firing (v0.6.1 QA) ---
   Both reuse the run-record path as the workspace owner, so plan
   limits, approval, opt-out/quiet-hours rechecks and idempotency
   apply exactly as for a dashboard run. */

async function ownerUserForTenant(db: Db, tenantId: string): Promise<User | null> {
  const ownerRow = await db.one(
    "SELECT owner_user_id FROM tenants WHERE id = ?", [tenantId]).catch(() => null);
  if (!ownerRow) return null;
  const row = await db.one("SELECT id, email FROM users WHERE id = ?",
    [String(ownerRow.owner_user_id)]).catch(() => null);
  return row ? ({ id: String(row.id), email: String(row.email) } as User) : null;
}

export async function fireDueScheduleTriggers(
  db: Db, nowMs = Date.now(),
): Promise<{ fired: number; results: { workflowId: string; status: number }[] }> {
  const due = await claimDueScheduleTriggers(db, nowMs);
  const results: { workflowId: string; status: number }[] = [];
  for (const trigger of due) {
    const owner = await ownerUserForTenant(db, trigger.tenantId);
    if (!owner) { results.push({ workflowId: trigger.workflowId, status: 404 }); continue; }
    const when = new Date(trigger.occurrenceAt);
    const fmt = (opts: Intl.DateTimeFormatOptions) => {
      try { return new Intl.DateTimeFormat("en-GB", { timeZone: trigger.timeZone ?? "UTC", ...opts }).format(when); }
      catch { return when.toISOString(); }
    };
    const outcome = await handleWorkspace(db, owner, "run-record", {
      tenantId: trigger.tenantId, workflowId: trigger.workflowId,
      idempotencyKey: `schedule-${trigger.workflowId}-${trigger.occurrenceAt}`,
      test: false,
      event: { ...trigger.event, scheduled_at: when.toISOString(),
        date: fmt({ weekday: "long", day: "numeric", month: "long", year: "numeric" }),
        time: fmt({ hour: "numeric", minute: "2-digit", hour12: true }),
        timeZone: trigger.timeZone ?? "UTC" },
    }).catch(() => ({ status: 500, body: {} as Record<string, unknown> }));
    await recordAudit(db, "trigger.schedule_fired", {
      tenantId: trigger.tenantId, userId: owner.id, resource: trigger.workflowId,
      detail: { occurrenceAt: trigger.occurrenceAt, status: outcome.status },
    }).catch(() => undefined);
    results.push({ workflowId: trigger.workflowId, status: outcome.status });
  }
  return { fired: results.filter((r) => r.status === 200 || r.status === 202).length, results };
}

export async function handleWebhookTrigger(
  db: Db, token: string, secret: string, idempotencyKey: string,
  event: Record<string, unknown>,
): Promise<WorkspaceOutcome> {
  const trigger = await findWebhookTrigger(db, token);
  if (!trigger) return out(404, { ok: false, message: "Webhook trigger not found." });
  if (!trigger.enabled)
    return out(403, { ok: false, message: "That webhook trigger is paused, so nothing ran." });
  if (!secretMatches(secret, trigger.secretHash))
    return out(401, { ok: false, message: "Wrong webhook secret, so nothing ran." });
  if (!idempotencyKey.trim())
    return out(400, { ok: false, message: "Send an Idempotency-Key header so a retry cannot run the flow twice." });
  const owner = await ownerUserForTenant(db, trigger.tenantId);
  if (!owner) return out(404, { ok: false, message: "Workspace not found." });
  const outcome = await handleWorkspace(db, owner, "run-record", {
    tenantId: trigger.tenantId, workflowId: trigger.workflowId,
    idempotencyKey: `webhook-${idempotencyKey.trim().replace(/:/g, "-").slice(0, 150)}`,
    test: false, event,
  });
  await recordAudit(db, "trigger.webhook_fired", {
    tenantId: trigger.tenantId, userId: owner.id, resource: trigger.workflowId,
    detail: { status: outcome.status, duplicate: outcome.body.duplicate === true },
  }).catch(() => undefined);
  return outcome;
}

/** Public LLM API (REST + MCP): authenticated by a per-tenant API
    key, executed through the exact dashboard run path as the
    workspace owner, so consent, missing-data, quiet-hours, plan
    limits, idempotency and human approval all apply. The model
    never gets a shortcut around approval. */
export async function handleLlmApi(
  db: Db, action: string, bearer: string, body: Record<string, unknown>,
  baseUrl = "",
): Promise<WorkspaceOutcome> {
  return handleLlmApiCore(db, action, bearer, body, {
    baseUrl,
    run: async ({ tenantId, workflowId, input, test, idempotencyKey }) => {
      const owner = await ownerUserForTenant(db, tenantId);
      if (!owner) return { status: 404, body: { ok: false, message: "Workspace not found. Nothing ran." } };
      return handleWorkspace(db, owner, "run-record", {
        tenantId, workflowId, idempotencyKey, test, event: input,
      });
    },
    approve: async ({ tenantId, runId, approve }) => {
      const owner = await ownerUserForTenant(db, tenantId);
      if (!owner) return { status: 404, body: { ok: false, message: "Workspace not found." } };
      return handleWorkspace(db, owner, approve ? "run-approve" : "run-reject", {
        tenantId, runId,
      });
    },
  });
}
