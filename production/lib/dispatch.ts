/* Production action dispatch: the same own-only product actions the
   preview serves (20,000 normal, 10,000 premium, 100 flagship, 30,100
   own, 12 agents). Free for everyone with no login and no paywall:
   every payload is served in full to anonymous visitors, with
   per-connection rate limits as abuse protection only. Revenue is
   advertising (see server/src/monetization.ts). */

import { randomUUID } from "node:crypto";
import { bestGeneratedMatch, generatedAt, searchGenerated, type GeneratedBlueprint } from "../../server/src/ownGenerated.js";
import { buildLlmPack, creationPromptPack, mockLlmToolCall, repairPrompt, type LlmDraft, type LlmProviderId } from "../../server/src/llmExport.js";
import { LLM_PROVIDER_CATALOG, validateLlmBlueprint } from "../../server/src/llmProviders.js";
import { AGENTS, LIBRARY, searchLibrary, type Agent, type LibraryTemplate } from "../../server/src/ownLibrary.js";
import { analyzeImport, analyzeSilent, cleanedWorkflow } from "../../server/src/ownFix.js";
import { getEntitlement, rateLimit, sessionUser } from "./accounts.js";
import { nowMs, num, type Db } from "./db.js";
import { notifySupport } from "./email.js";
import { config } from "./config.js";
import { clientIp } from "./http.js";
import { METRIC_EVENTS, PREFERRED_PLANS, SUPPORT_CATEGORIES, WILLINGNESS } from "../../server/src/flopFix.js";
import { GEMINI_TASKS, aiAssist, geminiPublicStatus, type GeminiTask } from "../../server/src/gemini.js";
import { validateBlueprintDraft } from "../../server/src/flowConvert.js";
import { aiAssistForUser } from "./workspace.js";

const flagshipFull = (t: LibraryTemplate) => ({ ...t, stepCount: t.draft.steps.length, agentName: t.agent.name, agentRole: t.agent.role });
const generatedFull = (g: GeneratedBlueprint) => ({ ...g, agentRole: g.agent.role, agentGoal: g.agent.goal, stepCount: g.draft.steps.length });
const PREMIUM_PRICE_USD = 20;
const premiumTeaser = (g: GeneratedBlueprint) => ({ ...generatedFull(g), draft: null, agent: null, checklist: null, locked: true, priceUsd: PREMIUM_PRICE_USD, paymentNotice: "Premium unlock is $20. Payment method coming shortly; no checkout is available yet." });
const generatedView = (g: GeneratedBlueprint) => g.tier === "premium" ? premiumTeaser(g) : { ...generatedFull(g), locked: false };
const flagshipTeaser = (t: LibraryTemplate) => ({ ...flagshipFull(t), draft: null, agent: null, locked: true, priceUsd: PREMIUM_PRICE_USD, paymentNotice: "Premium unlock is $20. Payment method coming shortly; no checkout is available yet." });

const STOPWORDS = new Set(["the", "and", "for", "with", "our", "your", "you", "are", "have", "has", "need", "needs", "want", "wants", "when", "then", "that", "this", "from", "into", "every", "all", "not", "but", "get", "gets", "per", "via", "new", "one", "two", "day", "days", "company", "business", "team", "sending", "send", "sends", "using", "use", "help", "please", "really", "just", "also", "one"]);
const tokenize = (text: string): string[] =>
  text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOPWORDS.has(w))
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));
const SCORE_SYNONYMS: Record<string, string[]> = {
  dentist: ["dental", "clinic"], invoice: ["billing", "payment"], quote: ["invoice", "approval"],
  plumbing: ["repair"], plumber: ["repair"], enquiry: ["lead"], appointment: ["booking"],
};
function scoreText(hay: string, text: string): number {
  const hayTokens = new Set(tokenize(hay));
  return [...new Set(tokenize(text))].reduce((n, w) =>
    n + (hayTokens.has(w) || (SCORE_SYNONYMS[w] ?? []).some((syn) => hayTokens.has(syn)) ? 1 : 0), 0);
}
function bestScored<T>(items: T[], hay: (item: T) => string, text: string, minScore: number): T | null {
  let best: T | null = null;
  let bestScore = 0;
  for (const item of items) {
    const score = scoreText(hay(item), text);
    if (score > bestScore) { bestScore = score; best = item; }
  }
  return bestScore >= minScore ? best : null;
}

const s = (v: unknown, max: number): string => String(v ?? "").slice(0, max);

export async function dispatch(db: Db, req: Request, action: string, args: Record<string, unknown>): Promise<unknown> {
  const user = await sessionUser(db, req).catch(() => null);
  const entitlement = user ? await getEntitlement(db, user.id).catch(() => null) : null;
  const ok = true; // free for everyone, signed in or not
  void entitlement;
  const isOwnerAdmin = Boolean(user && config.ownerEmail && user.email === config.ownerEmail);
  const agentView = (a: Agent) => ({ ...a, does: [], guardrail: "", locked: true, priceUsd: PREMIUM_PRICE_USD, paymentNotice: "Agents unlock with Premium for $20. Payment method coming shortly; no checkout is available yet." });
  const ip = clientIp(req); // trusted platform IP; never the spoofable first forwarded value

  switch (action) {
    case "getHome":
      return { isOwner: ok, supportEmail: config.supportEmail, templates: 100, agents: 12, premiumGenerated: 10000, standardGenerated: 20000, generated: 30000, ownTotal: 30100,
        monetization: config.monetization,
        ads: { configured: config.ads.configured, enabled: config.ads.enabled,
          publisherId: config.ads.configured ? config.ads.publisherId : "",
          requireConsent: config.ads.requireConsent, slots: config.ads.slots } };
    case "flagshipTeasers":
      return { unlocked: ok, templates: LIBRARY.filter((t) => t.industry !== "Healthcare").slice(0, 6).map((t) => flagshipTeaser(t)) };
    case "ownLibrary": {
      if (!(await rateLimit(db, `library:${ip}`, 600, 3600_000)))
        return { unlocked: ok, locked: false, flagship: [], items: [], total: 0, pages: 1 };
      const tab = s(args.tab, 20);
      const query = s(args.query, 120);
      const industry = s(args.industry, 60);
      const page = Math.min(100000, Math.max(1, Math.floor(num(args.page) || 1)));
      if (tab === "flagship") {
        const shown = searchLibrary(query, industry);
        return { unlocked: ok, locked: false, flagship: shown.map(flagshipTeaser), items: [], total: shown.length, pages: 1 };
      }
      const tier = tab === "all" ? "" : tab === "premium" ? "premium" : "standard";
      const result = searchGenerated(query, industry, page, 24, tier as "" | "premium" | "standard");
      return { unlocked: ok, locked: false, flagship: [], items: result.items.map((g) => generatedView(g)), total: result.total, pages: result.pages };
    }
    case "describeRecommend": {
      if (!(await rateLimit(db, `describe:${ip}`, 120, 3600_000)))
        throw new Error("Too many descriptions from this connection this hour. Try again later.");
      const problem = s(args.problem, 500).trim();
      if (problem.length < 8) throw new Error("Describe the problem in a sentence or two.");
      const industry = s(args.industry, 60);
      const apps = Array.isArray(args.apps) ? args.apps.slice(0, 10).map((a) => s(a, 40)) : [];
      const text = `${problem} ${industry} ${apps.join(" ")} ${s(args.output, 80)}`;
      const flagship = bestScored(LIBRARY, (t) => `${t.label} ${t.industry} ${t.plain}`, `${args.problem} ${args.industry}`, 3);
      const premium = bestGeneratedMatch(text, "premium");
      const standard = bestGeneratedMatch(text, "standard");
      const agentText = `${problem} ${industry}`;
      const agent = bestScored(AGENTS, (a) => `${a.name} ${a.industry} ${a.problem}`, agentText, 2);
      return {
        unlocked: ok,
        flagship: flagship ? flagshipTeaser(flagship) : null,
        premium: premium ? premiumTeaser(premium) : null,
        standard: standard ? generatedView(standard) : null,
        agent: agent ? agentView(agent) : null,
      };
    }
    case "getAgents":
      return { unlocked: ok, includedAgent: null, agents: AGENTS.map(agentView) };
    case "analyzeBlueprint": {
      if (!(await rateLimit(db, `analyze:${ip}`, 120, 3600_000)))
        return { ok: false, message: "Too many blueprint checks from this connection this hour. Try again later.", findings: [], silent: [], cleaned: null, stepCount: 0 };
      if (typeof args.raw === "string" && args.raw.length > 2000000)
        return { ok: false, message: "That blueprint is too large to check here (over 2,000,000 characters). Split it or remove embedded data, then try again.", findings: [], silent: [], cleaned: null, stepCount: 0 };
      const raw = s(args.raw, 2000000);
      const analysis = analyzeImport(raw);
      return { ok: true, message: "", findings: analysis.findings, silent: analyzeSilent(raw), cleaned: analysis.workflow != null ? cleanedWorkflow(analysis.workflow) : null, stepCount: analysis.stepCount };
    }
    case "submitEntry": {
      const kind = s(args.kind, 20);
      if (!["waitlist", "report", "request", "support"].includes(kind)) throw new Error("Unknown submission kind.");
      if (s(args.website, 200).trim()) return { ok: true, message: "Received. Thank you." }; // honeypot
      if (!(await rateLimit(db, `submit:${kind}:${ip}`, 20, 3600_000)))
        return { ok: false, message: "Too many submissions from this connection this hour. Please try again later." };
      const url = s(args.url, 500).trim();
      const pick = (v: unknown, allowed: readonly string[]): string | null => {
        const x = s(v, 60); return allowed.includes(x) ? x : null;
      };
      if (kind === "waitlist") {
        const email = url.toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
          return { ok: false, message: "That doesn't look like an email address. Check it and try again." };
        if (!(await rateLimit(db, `submit:${email}`, 5, 3600_000)))
          return { ok: false, message: "Too many submissions for this email this hour. Please try again later." };
        const fields = [s(args.title, 200) || "Founding waitlist", s(args.note, 1000) || null,
          s(args.useCase, 300) || null, s(args.industry, 60) || null, s(args.pain, 300) || null,
          pick(args.willingness, WILLINGNESS), pick(args.preferredPlan, PREFERRED_PLANS)];
        const dupe = await db.one("SELECT id FROM submissions WHERE kind = 'waitlist' AND url = ?", [email]);
        if (dupe) {
          // SECURITY: insert-only; existing founding row is never updated
          // without verified email ownership.
          return { ok: true, message: "You are on the updates list. FlowCheck is free with no login, so there is nothing to pay and no account to create." };
        }
        await db.query("INSERT INTO submissions (id, kind, url, title, note, use_case, industry, pain, willingness, preferred_plan, created_at) VALUES (?, 'waitlist', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          [randomUUID(), email, ...fields, nowMs()]);
        await db.query("INSERT INTO metric_events (id, name, anon_id, props, created_at) VALUES (?, 'founding_intent_submitted', NULL, ?, ?)",
          [randomUUID(), JSON.stringify({ plan: fields[6] ?? "", industry: fields[3] ?? "" }), nowMs()]);
        if (fields[5] === "yes_at_15" || fields[5] === "yes_lifetime_150")
          await db.query("INSERT INTO metric_events (id, name, anon_id, props, created_at) VALUES (?, 'paid_intent_strong', NULL, ?, ?)",
            [randomUUID(), JSON.stringify({ willingness: fields[5] }), nowMs()]);
        await notifySupport("New founding waitlist signup", email);
        return { ok: true, message: "You are on the updates list. FlowCheck is free with no login, so there is nothing to pay and no account to create." };
      }
      if (kind === "support") {
        const email = url.toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
          return { ok: false, message: "Add a valid email so support can reply." };
        const note = s(args.note, 1000).trim();
        if (!note) return { ok: false, message: "Describe the problem so support can help." };
        const category = pick(args.category, SUPPORT_CATEGORIES) ?? "other";
        await db.query("INSERT INTO submissions (id, kind, url, title, note, industry, category, created_at) VALUES (?, 'support', ?, ?, ?, ?, ?, ?)",
          [randomUUID(), email, s(args.title, 200) || "Support ticket", note, s(args.industry, 60) || null, category, nowMs()]);
        await db.query("INSERT INTO metric_events (id, name, anon_id, props, created_at) VALUES (?, 'support_ticket_submitted', NULL, ?, ?)",
          [randomUUID(), JSON.stringify({ category }), nowMs()]);
        await notifySupport(`Support ticket (${category})`, `${email}\n${note}`);
        return { ok: true, message: config.supportEmail ? "Support ticket received. We reply within 2 business days. Never send passwords or API keys." : "Support ticket stored. No support mailbox is configured yet, so replies wait until one is connected. Never send passwords or API keys." };
      }
      if (url.length < 3) return { ok: false, message: "Add the link or reference this is about." };
      await db.query("INSERT INTO submissions (id, kind, url, title, note, workflow_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [randomUUID(), kind, url, s(args.title, 200) || null, s(args.note, 1000) || null,
         typeof args.workflowId === "number" && Number.isInteger(args.workflowId) ? args.workflowId : null, nowMs()]);
      return { ok: true, message: "Received. Thank you." };
    }
    case "foundingStats": {
      if (!isOwnerAdmin) return { unlocked: false, total: 0, strongIntent: 0, byWillingness: [], byPlan: [], byIndustry: [], supportOpen: 0, rows: [] };
      const rows = await db.query("SELECT url, use_case, industry, pain, willingness, preferred_plan, created_at FROM submissions WHERE kind = 'waitlist' ORDER BY created_at DESC LIMIT 500");
      const totalRow = await db.one("SELECT COUNT(*) AS n FROM submissions WHERE kind = 'waitlist'");
      const strongRow = await db.one("SELECT COUNT(*) AS n FROM submissions WHERE kind = 'waitlist' AND willingness IN ('yes_at_15', 'yes_lifetime_150')");
      const support = await db.one("SELECT COUNT(*) AS n FROM submissions WHERE kind = 'support'");
      const tally = (key: string) => {
        const m = new Map<string, number>();
        for (const r of rows) { const k = String(r[key] ?? "") || "not stated"; m.set(k, (m.get(k) ?? 0) + 1); }
        return [...m.entries()].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n);
      };
      return {
        unlocked: true, total: num(totalRow?.n), truncated: num(totalRow?.n) > rows.length,
        strongIntent: num(strongRow?.n),
        byWillingness: tally("willingness"), byPlan: tally("preferred_plan"), byIndustry: tally("industry"),
        supportOpen: num(support?.n),
        rows: rows.map((r) => ({ email: r.url, useCase: r.use_case, industry: r.industry, pain: r.pain,
          willingness: r.willingness, preferredPlan: r.preferred_plan,
          createdAt: new Date(num(r.created_at)).toISOString() })),
      };
    }
    case "trackEvent": {
      const name = s(args.name, 60);
      if (!(METRIC_EVENTS as readonly string[]).includes(name)) return { ok: false };
      if (!(await rateLimit(db, `events:${ip}`, 600, 3600_000))) return { ok: false };
      await db.query("INSERT INTO metric_events (id, name, anon_id, props, created_at) VALUES (?, ?, ?, ?, ?)",
        [randomUUID(), name, s(args.anonId, 64) || null,
         JSON.stringify({ view: s(args.view, 40), tier: s(args.tier, 40), industry: s(args.industry, 60), plan: s(args.plan, 40) }), nowMs()]);
      return { ok: true };
    }
    case "metricsSummary": {
      if (!isOwnerAdmin) return { unlocked: false, events: [] };
      const rows = await db.query("SELECT name, COUNT(*) AS n FROM metric_events GROUP BY name");
      return { unlocked: true, events: rows.map((r) => ({ name: String(r.name), n: num(r.n) })).sort((a, b) => b.n - a.n) };
    }
    case "aiStatus": {
      const status = geminiPublicStatus();
      return {
        serverKeyConfigured: status.serverKeyConfigured, model: status.model,
        modelOptions: status.modelOptions, privacyWarning: status.privacyWarning,
      };
    }
    case "aiAssist": {
      if (!(await rateLimit(db, `ai:${ip}`, 120, 3600_000)))
        return { ok: false, task: s(args.task, 40), source: "rules", model: null, cached: false,
          usage: { promptTokens: 0, outputTokens: 0, totalTokens: 0, requests: 0 }, data: null,
          message: "Too many AI helper requests from this connection this hour. The built-in builder still works; try again later." };
      const task = s(args.task, 40) as GeminiTask;
      if (!(GEMINI_TASKS as readonly string[]).includes(task)) throw new Error("Unknown AI task.");
      let draft;
      if (args.draft && typeof args.draft === "object") {
        const validated = validateBlueprintDraft(args.draft);
        if (validated.ok) draft = validated.draft;
      }
      const input = {
        problem: s(args.problem, 2000) || undefined,
        message: s(args.message, 4000) || undefined,
        error: s(args.error, 4000) || undefined,
        industry: s(args.industry, 120) || undefined,
        output: s(args.output, 300) || undefined,
        apps: Array.isArray(args.apps) ? args.apps.slice(0, 10).map((a) => s(a, 40)) : [],
        draft,
      };
      /* Signed-in: workspace opt-in/quota/BYOK path. Signed-out: rules
         only unless the caller explicitly opted in to a server key. */
      if (user) return aiAssistForUser(db, user, task, input);
      return aiAssist({
        tenantId: `anon:${ip}`, task, input,
        optIn: args.optIn === true,
        freeTierAcknowledged: args.freeTierAcknowledged === true,
        redactPii: args.redactPii !== false,
      });
    }
    case "llmProviders":
      return { providers: LLM_PROVIDER_CATALOG.map((spec) => ({ ...spec })) };
    case "llmExport": {
      if (!(await rateLimit(db, `llm-export:${ip}`, 120, 3600_000)))
        return { ok: false, locked: false, message: "Too many LLM exports from this connection this hour. Try again later.", pack: null, mock: null };
      let draft: LlmDraft | null = null;
      let workflowId: string | undefined;
      if (args.source === "library") {
        const ref = s(args.workflowRef, 120).trim();
        const flagship = LIBRARY.find((x) => x.id === ref);
        if (flagship) return { ok: false, locked: true, message: "Premium unlock is $20. Payment method coming shortly; no checkout is available yet.", pack: null, mock: null };
        else {
          const m = /^FC-(?:PREM|GEN)-(\d{5})$/.exec(ref);
          const index = m ? Number(m[1]) - 1 : -1;
          if (index >= 0 && index < 30000) {
            const generated = generatedAt(index);
            if (generated.id === ref && generated.tier === "premium") return { ok: false, locked: true, message: "Premium unlock is $20. Payment method coming shortly; no checkout is available yet.", pack: null, mock: null };
            if (generated.id === ref) { draft = generated.draft as LlmDraft; workflowId = generated.id; }
          }
        }
        if (!draft) return { ok: false, locked: false, message: "That library workflow was not found.", pack: null, mock: null };
      } else {
        const definition = s(args.definition, 200000);
        if (!definition)
          return { ok: false, locked: false, message: "Add a workflow draft first, then export it for your LLM.", pack: null, mock: null };
        try {
          const parsed = JSON.parse(definition) as { name?: unknown; steps?: unknown; connections?: unknown; agent?: unknown };
          const validated = validateBlueprintDraft(
            { name: typeof parsed.name === "string" ? parsed.name : "My workflow", steps: parsed.steps, connections: parsed.connections, agent: parsed.agent });
          if (!validated.ok)
            return { ok: false, locked: false, message: `Fix the workflow first: ${validated.errors.join(" ")}`, pack: null, mock: null };
          draft = { ...validated.draft, agent: validated.draft.agent as LlmDraft["agent"] };
        } catch {
          return { ok: false, locked: false, message: "That workflow definition is not valid JSON.", pack: null, mock: null };
        }
      }
      const provider = (["chatgpt", "claude", "gemini", "local", "custom"].includes(s(args.provider, 20))
        ? s(args.provider, 20) : "custom") as LlmProviderId;
      const pack = buildLlmPack(draft, { workflowId, provider, baseUrl: s(args.baseUrl, 300) });
      const testInput = args.testInput && typeof args.testInput === "object" && !Array.isArray(args.testInput)
        ? args.testInput as Record<string, unknown> : {};
      const mock = args.test === true ? mockLlmToolCall(draft, {
        customer_name: "Sam", customer_email: "sam@example.com", customer_phone: "+15550000000",
        name: "Sam", email: "sam@example.com", phone: "+15550000000",
        consent_confirmed: true, idempotency_key: "mock-test-1", test: true, ...testInput,
      }) : null;
      return { ok: true, locked: false, pack, mock,
        message: "Export ready. It contains no API key and no credentials; add your FlowCheck key only inside your LLM app's secret/connector settings." };
    }
    case "llmCreatePrompt":
      return { promptPack: creationPromptPack(s(args.problem, 2000)) };
    case "llmValidate": {
      if (!(await rateLimit(db, `llm-validate:${ip}`, 240, 3600_000)))
        return { ok: false, message: "Too many checks from this connection this hour. Try again later.", errors: [], draft: null, repairPrompt: null };
      const raw = s(args.raw, 200000);
      const checked = validateLlmBlueprint(raw, s(args.problem, 2000));
      if (checked.ok && checked.draft)
        return { ok: true, errors: [], draft: checked.draft, repairPrompt: null,
          message: "Checked and ready. FlowCheck kept approval before customer sends, the outcome log and the failure alert. Test with sample data before anything sends." };
      return { ok: false, errors: checked.errors, draft: null,
        repairPrompt: repairPrompt(raw, checked.errors),
        message: `That reply cannot be used yet: ${checked.errors.join(" ")} Copy the repair prompt back to the same LLM, then paste its new reply here.` };
    }
    case "saveWorkflow": {
      if (!user) return { ok: true, message: "Saved in My Flows on this device. No account needed; export it any time to keep a copy." };
      const ref = s(args.workflowRef, 120).trim(); const title = s(args.title, 200).trim();
      if (!ref || !title) return { ok: false, message: "Pick a workflow to save." };
      const progress = Math.min(100, Math.max(0, Math.floor(num(args.progress) || 0)));
      let definition: string | null = null;
      if (typeof args.definition === "string" && args.definition) {
        if (args.definition.length > 200000) return { ok: false, message: "That blueprint is too large to save." };
        try {
          const parsed = JSON.parse(args.definition) as { name?: unknown; steps?: unknown; connections?: unknown; agent?: unknown };
          const validated = validateBlueprintDraft(
            { name: typeof parsed.name === "string" ? parsed.name : title, steps: parsed.steps, connections: parsed.connections, agent: parsed.agent });
          if (!validated.ok)
            return { ok: false, message: `That blueprint cannot be added to My Flows: ${validated.errors.join(" ")}` };
          definition = JSON.stringify({ format: "flowcheck-blueprint", version: 2, ...validated.draft, name: title });
        } catch { return { ok: false, message: "That flow definition is not valid JSON." }; }
      }
      const source = s(args.source, 40) || null;
      const existing = await db.one("SELECT id FROM saved_workflows WHERE owner_key = ? AND workflow_ref = ?", [`user:${user.id}`, ref]);
      if (!existing) {
        const countRow = await db.one("SELECT COUNT(*) AS n FROM saved_workflows WHERE owner_key = ?", [`user:${user.id}`]);
        if (num(countRow?.n) >= 100) return { ok: false, message: "Saved workflow limit reached (100). Remove one before saving more." };
      }
      if (existing) await db.query("UPDATE saved_workflows SET title = ?, progress = ?, definition = ?, source = ?, updated_at = ? WHERE id = ?", [title, progress, definition, source, nowMs(), existing.id]);
      else await db.query("INSERT INTO saved_workflows (id, owner_key, tenant_id, workflow_ref, title, progress, definition, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [randomUUID(), `user:${user.id}`, `ten_${user.id}`, ref, title, progress, definition, source, nowMs(), nowMs()]);
      return { ok: true, message: definition
        ? "Added to My Flows. Open My Flows to test it."
        : "Saved. We will nudge you for the day 2 and day 7 success checks." };
    }
    case "listSaved": {
      if (!user) return { items: [] };
      const rows = await db.query("SELECT workflow_ref, title, progress, definition, source FROM saved_workflows WHERE owner_key = ? ORDER BY updated_at DESC LIMIT 100", [`user:${user.id}`]);
      return { items: rows.map((r) => ({
        workflowRef: String(r.workflow_ref), title: String(r.title), progress: num(r.progress),
        definition: r.definition ? String(r.definition) : null,
        source: r.source ? String(r.source) : null,
      })) };
    }
    default:
      throw new Error("Unknown action.");
  }
}
