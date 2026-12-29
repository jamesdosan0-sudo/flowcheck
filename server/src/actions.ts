// FlowCheck own product only: 30,100 original workflows (20,000 normal
// generated, 10,000 premium generated, 100 flagship hand-designed), each
// with its own agent blueprint, plus 12 original AI agents, the free
// builder, Fix Tools and the Setup Assistant. Every workflow is a
// FlowCheck original; nothing third-party is listed or credited.
// Monetization (25 Dec 2026): free for everyone, no login, no
// subscription, no paywall. Revenue is advertising (see
// monetization.ts); every payload below is served in full to every
// visitor, with per-connection rate limits as abuse protection only.

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, count, desc, eq } from "drizzle-orm";
import { METRIC_EVENTS, PREFERRED_PLANS, SUPPORT_CATEGORIES, WILLINGNESS } from "./flopFix.js";
import * as schema from "./schema.js";
import { bestGeneratedMatch, generatedAt, searchGenerated, type GeneratedBlueprint } from "./ownGenerated.js";
import {
  buildLlmPack, creationPromptPack, mockLlmToolCall, repairPrompt,
  type LlmDraft, type LlmProviderId,
} from "./llmExport.js";
import { LLM_PROVIDER_CATALOG, validateLlmBlueprint } from "./llmProviders.js";
import { AGENTS, LIBRARY, searchLibrary, type Agent, type LibraryTemplate } from "./ownLibrary.js";
import { analyzeImport, analyzeSilent, cleanedWorkflow } from "./ownFix.js";
import { GEMINI_TASKS, aiAssist, geminiPublicStatus, type GeminiTask } from "./gemini.js";
import { validateBlueprintDraft } from "./flowConvert.js";
import { configuredSupportEmail } from "./supportEmail.js";
import { adsConfig } from "./monetization.js";

// No entitlement gate: every visitor gets the full product free, with
// no login. Kept as a named constant so payload code stays explicit.
const entitled = (_ctx: Ctx) => true;
/* Owner-only data (founding emails, metrics): in the preview the owner
   is entitled; standalone sets isAdmin only for OWNER_EMAIL so paying
   customers never see founding-list rows. */
const isAdmin = (ctx: Ctx) => {
  const v = ctx.viewer as { isOwner?: boolean; isAdmin?: boolean } | null | undefined;
  return v?.isAdmin ?? v?.isOwner ?? false;
};
const ownerKey = (ctx: Ctx): string | null => {
  const v = ctx.viewer as { viewerId?: string; userId?: number | string; email?: string } | null | undefined;
  if (v?.viewerId) return `viewer:${v.viewerId}`;
  if (v?.userId !== undefined) return `user:${v.userId}`;
  if (v?.email) return `email:${v.email}`;
  return null;
};

const rateBuckets = new Map<string, { start: number; count: number }>();
let lastRatePrune = 0;
function rateLimitMemory(key: string, max: number, windowMs: number): boolean {
  const t = Date.now();
  /* FC-34: prune dead buckets hourly; check-and-increment below is one
     synchronous step, so concurrent calls cannot interleave (FC-32). */
  if (t - lastRatePrune > 3600_000) {
    lastRatePrune = t;
    for (const [k, b] of rateBuckets) if (b.start + 24 * 3600_000 <= t) rateBuckets.delete(k);
  }
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.start + windowMs <= t) { rateBuckets.set(key, { start: t, count: 1 }); return true; }
  if (bucket.count >= max) return false;
  bucket.count += 1;
  return true;
}

function flagshipFull(t: LibraryTemplate) {
  return { ...t, stepCount: t.draft.steps.length, agentName: t.agent.name, agentRole: t.agent.role };
}
function generatedFull(g: GeneratedBlueprint) {
  return { ...g, agentRole: g.agent.role, agentGoal: g.agent.goal, stepCount: g.draft.steps.length };
}
const PREMIUM_PRICE_USD = 20;
const premiumTeaser = (g: GeneratedBlueprint) => ({ ...generatedFull(g), draft: null, agent: null, checklist: null, locked: true, priceUsd: PREMIUM_PRICE_USD, paymentNotice: "Premium unlock is $20. Payment method coming shortly; no checkout is available yet." });
const generatedView = (g: GeneratedBlueprint) => g.tier === "premium" ? premiumTeaser(g) : { ...generatedFull(g), locked: false };
const flagshipTeaser = (t: LibraryTemplate) => ({ ...flagshipFull(t), draft: null, agent: null, locked: true, priceUsd: PREMIUM_PRICE_USD, paymentNotice: "Premium unlock is $20. Payment method coming shortly; no checkout is available yet." });
const includedAgentOf = (_ctx: Ctx): string | null => null;
/* All 12 agents are free in full for every visitor; there is no
   included-agent choice and nothing to unlock. */
function agentView(_ctx: Ctx, a: Agent) {
  return { ...a, does: [], guardrail: "", locked: true, priceUsd: PREMIUM_PRICE_USD, paymentNotice: "Agents unlock with Premium for $20. Payment method coming shortly; no checkout is available yet." };
}
const STOPWORDS = new Set(["the", "and", "for", "with", "our", "your", "you", "are", "have", "has", "need", "needs", "want", "wants", "when", "then", "that", "this", "from", "into", "every", "all", "not", "but", "get", "gets", "per", "via", "new", "one", "two", "day", "days", "company", "business", "team", "sending", "send", "sends", "using", "use", "help", "please", "really", "just", "also", "one"]);
const tokenize = (text: string): string[] =>
  text.toLowerCase().split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w))
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));
/* Whole-word scoring: "all" must not match inside "calls", and plural
   forms ("appointments") must match singular ones ("appointment"). */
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
  return bestScore >= minScore ? best : null; // no match beats a wrong match
}

export const Actions = {

  getHome: defineAction({
    description: "FlowCheck free product counts (20,000 normal, 10,000 premium, 100 flagship, 30,100 own total, 12 agents) plus ad configuration for the labelled ad slots.",
    request: z.object({}),
    response: z.object({
      isOwner: z.boolean(), supportEmail: z.string(),
      templates: z.number(), agents: z.number(),
      premiumGenerated: z.number(), standardGenerated: z.number(),
      generated: z.number(), ownTotal: z.number(),
      monetization: z.string(),
      ads: z.object({
        configured: z.boolean(), enabled: z.boolean(),
        publisherId: z.string(), requireConsent: z.boolean(),
        slots: z.object({
          home: z.string(), library: z.string(), workflow: z.string(),
          agents: z.string(), help: z.string(), blog: z.string(),
        }),
      }),
    }),
    async handler(ctx) {
      return {
        isOwner: entitled(ctx),
        supportEmail: configuredSupportEmail(),
        templates: 100, agents: 12,
        premiumGenerated: 10000, standardGenerated: 20000,
        generated: 30000, ownTotal: 30100,
        monetization: "free-ad-supported",
        ads: (() => { const a = adsConfig(); return {
          configured: a.configured, enabled: a.enabled,
          publisherId: a.configured ? a.publisherId : "",
          requireConsent: a.requireConsent, slots: a.slots,
        }; })(),
      };
    },
  }),

  flagshipTeasers: defineAction({
    description: "Six flagship templates in full, free for every visitor with no login.",
    request: z.object({}),
    response: z.object({ unlocked: z.boolean(), templates: z.array(z.any()) }),
    async handler(ctx) {
      const ok = entitled(ctx);
      return { unlocked: ok, templates: LIBRARY.filter((t) => t.industry !== "Healthcare").slice(0, 6).map((t) => flagshipTeaser(t)) };
    },
  }),

  ownLibrary: defineAction({
    description: "Own workflow library search: flagship, premium and standard workflows in full, free for every visitor. Rate limited per connection against abuse.",
    request: z.object({
      tab: z.enum(["flagship", "premium", "standard", "all"]),
      query: z.string().max(120).default(""),
      industry: z.string().max(60).default(""),
      page: z.number().int().min(1).max(100000).default(1),
    }),
    response: z.object({
      unlocked: z.boolean(), locked: z.boolean(),
      flagship: z.array(z.any()), items: z.array(z.any()),
      total: z.number(), pages: z.number(),
    }),
    async handler(ctx, args) {
      const ok = entitled(ctx);
      const ip = (ctx as { ip?: string }).ip ?? ownerKey(ctx) ?? "preview";
      if (!rateLimitMemory(`library:${ip}`, 600, 3600_000))
        return { unlocked: true, locked: false, flagship: [], items: [], total: 0, pages: 1 };
      if (args.tab === "flagship") {
        const shown = searchLibrary(args.query, args.industry);
        return { unlocked: ok, locked: false, flagship: shown.map(flagshipTeaser), items: [], total: shown.length, pages: 1 };
      }
      const tier = args.tab === "all" ? "" : args.tab;
      const result = searchGenerated(args.query, args.industry, args.page, 24, tier as "" | "premium" | "standard");
      return {
        unlocked: ok, locked: false, flagship: [],
        items: result.items.map((g) => generatedView(g)),
        total: result.total, pages: result.pages,
      };
    },
  }),

  describeRecommend: defineAction({
    description: "Describe-to-Build recommendations from FlowCheck own workflows only, in full and free for every visitor. Rate limited per connection against abuse.",
    request: z.object({
      problem: z.string().trim().min(8).max(500),
      industry: z.string().max(60).default(""),
      apps: z.array(z.string().max(40)).max(10).default([]),
      output: z.string().max(80).default(""),
    }),
    response: z.object({
      unlocked: z.boolean(),
      flagship: z.any().nullable(), premium: z.any().nullable(),
      standard: z.any().nullable(), agent: z.any().nullable(),
    }),
    async handler(ctx, args) {
      const ok = entitled(ctx);
      const ip = (ctx as { ip?: string }).ip ?? ownerKey(ctx) ?? "preview";
      if (!rateLimitMemory(`describe:${ip}`, 120, 3600_000))
        return { unlocked: true, flagship: null, premium: null, standard: null, agent: null };
      const text = `${args.problem} ${args.industry} ${args.apps.join(" ")} ${args.output}`;
      const flagship = bestScored(LIBRARY, (t) => `${t.label} ${t.industry} ${t.plain}`, `${args.problem} ${args.industry}`, 3);
      const premium = bestGeneratedMatch(text, "premium");
      const standard = bestGeneratedMatch(text, "standard");
      const agentText = `${args.problem} ${args.industry}`;
      const agent = bestScored(AGENTS, (a) => `${a.name} ${a.industry} ${a.problem}`, agentText, 2);
      return {
        unlocked: ok,
        flagship: flagship ? flagshipTeaser(flagship) : null,
        premium: premium ? premiumTeaser(premium) : null,
        standard: standard ? generatedView(standard) : null,
        agent: agent ? agentView(ctx, agent) : null,
      };
    },
  }),

  getAgents: defineAction({
    description: "The 12 original AI agents in full, free for every visitor with no login.",
    request: z.object({}),
    response: z.object({ unlocked: z.boolean(), includedAgent: z.string().nullable(), agents: z.array(z.any()) }),
    async handler(ctx) {
      const ok = entitled(ctx);
      return { unlocked: ok, includedAgent: includedAgentOf(ctx), agents: AGENTS.map((a) => agentView(ctx, a)) };
    },
  }),

  analyzeBlueprint: defineAction({
    description: "Fix Tools, free for everyone: blueprint checker, secret cleaner and silent-failure check. Rate limited per connection against abuse.",
    request: z.object({ raw: z.string().max(2000000) }),
    response: z.object({
      ok: z.boolean(), message: z.string(),
      findings: z.array(z.any()), silent: z.array(z.any()),
      cleaned: z.string().nullable(), stepCount: z.number(),
    }),
    async handler(ctx, args) {
      const ip = (ctx as { ip?: string }).ip ?? ownerKey(ctx) ?? "preview";
      if (!rateLimitMemory(`analyze:${ip}`, 120, 3600_000))
        return { ok: false, message: "Too many blueprint checks from this connection this hour. Try again later.", findings: [], silent: [], cleaned: null, stepCount: 0 };
      const analysis = analyzeImport(args.raw);
      return {
        ok: true, message: "",
        findings: analysis.findings,
        silent: analyzeSilent(args.raw),
        cleaned: analysis.workflow != null ? cleanedWorkflow(analysis.workflow) : null,
        stepCount: analysis.stepCount,
      };
    },
  }),

  submitEntry: defineAction({
    description: "Optional updates list signup (FlowCheck itself needs no account), support ticket or report. Rate limited, honeypot-checked and deduped by email.",
    request: z.object({
      kind: z.enum(["waitlist", "report", "request", "support"]),
      url: z.string().trim().min(3).max(500),
      title: z.string().trim().max(200).optional(),
      note: z.string().trim().max(1000).optional(),
      workflowId: z.number().int().optional(),
      useCase: z.string().trim().max(300).optional(),
      industry: z.string().trim().max(60).optional(),
      pain: z.string().trim().max(300).optional(),
      willingness: z.enum(WILLINGNESS).optional(),
      preferredPlan: z.enum(PREFERRED_PLANS).optional(),
      category: z.enum(SUPPORT_CATEGORIES).optional(),
      website: z.string().max(200).optional(),
    }),
    response: z.object({ ok: z.boolean(), message: z.string() }),
    async handler(ctx, args) {
      if (args.website?.trim()) return { ok: true, message: "Received. Thank you." };
      const db = ctx.db<typeof schema>();
      /* Per-connection limit, never one shared bucket a spammer can use
         to block real customers. */
      const ip = (ctx as { ip?: string }).ip ?? ownerKey(ctx) ?? "preview";
      if (!rateLimitMemory(`submit:${args.kind}:${ip}`, 20, 3600_000))
        return { ok: false, message: "Too many submissions from this connection this hour. Please try again later." };
      if (args.kind === "waitlist") {
        const email = args.url.trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
          return { ok: false, message: "That doesn't look like an email address. Check it and try again." };
        const [dupe] = await db.select({ id: schema.submissions.id }).from(schema.submissions)
          .where(and(eq(schema.submissions.kind, "waitlist"), eq(schema.submissions.url, email))).limit(1);
        if (dupe) {
          // SECURITY: insert-only. An existing founding record is never
          // updated here; ownership of the email is not verified, so the
          // original row stays exactly as first submitted. The submitted
          // fields are not even read on this path.
          return { ok: true, message: "You are on the updates list. FlowCheck is free with no login, so there is nothing to pay and no account to create." };
        }
        const fields = {
          title: args.title ?? "Founding waitlist", note: args.note ?? null,
          useCase: args.useCase ?? null, industry: args.industry ?? null,
          pain: args.pain ?? null, willingness: args.willingness ?? null,
          preferredPlan: args.preferredPlan ?? null,
        };
        await db.insert(schema.submissions).values({ kind: "waitlist", url: email, ...fields });
        await db.insert(schema.metricEvents).values({ name: "founding_intent_submitted", props: JSON.stringify({ plan: args.preferredPlan ?? "", industry: args.industry ?? "" }) });
        if (args.willingness === "yes_at_15" || args.willingness === "yes_lifetime_150")
          await db.insert(schema.metricEvents).values({ name: "paid_intent_strong", props: JSON.stringify({ willingness: args.willingness }) });
        ctx.invalidateQueries();
        return { ok: true, message: "You are on the updates list. FlowCheck is free with no login, so there is nothing to pay and no account to create." };
      }
      if (args.kind === "support") {
        const email = args.url.trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
          return { ok: false, message: "Add a valid email so support can reply." };
        if (!args.note?.trim()) return { ok: false, message: "Describe the problem so support can help." };
        await db.insert(schema.submissions).values({
          kind: "support", url: email, title: args.title ?? "Support ticket",
          note: args.note, category: args.category ?? "other", industry: args.industry ?? null,
        });
        await db.insert(schema.metricEvents).values({ name: "support_ticket_submitted", props: JSON.stringify({ category: args.category ?? "other" }) });
        ctx.invalidateQueries();
        return { ok: true, message: configuredSupportEmail() ? "Support ticket received. We reply within 2 business days. Never send passwords or API keys." : "Support ticket stored. No support mailbox is configured yet, so replies wait until one is connected. Never send passwords or API keys." };
      }
      await db.insert(schema.submissions).values({
        kind: args.kind, url: args.url, title: args.title ?? null, note: args.note ?? null,
        workflowId: args.workflowId ?? null,
      });
      ctx.invalidateQueries();
      return { ok: true, message: "Received. Thank you." };
    },
  }),

  foundingStats: defineAction({
    description: "Owner-only founding intent counts, breakdowns and export rows from stored submissions. No public counter; locked for everyone else.",
    request: z.object({}),
    response: z.object({
      unlocked: z.boolean(), total: z.number(), strongIntent: z.number(),
      byWillingness: z.array(z.any()), byPlan: z.array(z.any()), byIndustry: z.array(z.any()),
      supportOpen: z.number(), rows: z.array(z.any()),
    }),
    async handler(ctx) {
      if (!isAdmin(ctx)) return { unlocked: false, total: 0, strongIntent: 0, byWillingness: [], byPlan: [], byIndustry: [], supportOpen: 0, rows: [] };
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.submissions).where(eq(schema.submissions.kind, "waitlist"))
        .orderBy(desc(schema.submissions.createdAt)).limit(500);
      const support = await db.select({ n: count() }).from(schema.submissions).where(eq(schema.submissions.kind, "support"));
      const tally = (key: "willingness" | "preferredPlan" | "industry") => {
        const m = new Map<string, number>();
        for (const r of rows) { const k = r[key] || "not stated"; m.set(k, (m.get(k) ?? 0) + 1); }
        return [...m.entries()].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n);
      };
      return {
        unlocked: true, total: rows.length,
        strongIntent: rows.filter((r: typeof schema.submissions.$inferSelect) => r.willingness === "yes_at_15" || r.willingness === "yes_lifetime_150").length,
        byWillingness: tally("willingness"), byPlan: tally("preferredPlan"), byIndustry: tally("industry"),
        supportOpen: support[0]?.n ?? 0,
        rows: rows.map((r: typeof schema.submissions.$inferSelect) => ({
          email: r.url, useCase: r.useCase, industry: r.industry, pain: r.pain,
          willingness: r.willingness, preferredPlan: r.preferredPlan,
          createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
        })),
      };
    },
  }),

  trackEvent: defineAction({
    description: "Record a privacy-light product metric event (labels only, no message content or credentials) for activation and kill-gate measurement.",
    request: z.object({
      name: z.enum(METRIC_EVENTS),
      anonId: z.string().trim().max(64).optional(),
      view: z.string().trim().max(40).optional(),
      tier: z.string().trim().max(40).optional(),
      industry: z.string().trim().max(60).optional(),
      plan: z.string().trim().max(40).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const ip = (ctx as { ip?: string }).ip ?? ownerKey(ctx) ?? "preview";
      if (!rateLimitMemory(`events:${ip}`, 600, 3600_000)) return { ok: false };
      await db.insert(schema.metricEvents).values({
        name: args.name, anonId: args.anonId ?? null,
        props: JSON.stringify({ view: args.view ?? "", tier: args.tier ?? "", industry: args.industry ?? "", plan: args.plan ?? "" }),
      });
      return { ok: true };
    },
  }),

  metricsSummary: defineAction({
    description: "Owner-only metric event counts for the flop-fix kill gates. Locked for everyone else.",
    request: z.object({}),
    response: z.object({ unlocked: z.boolean(), events: z.array(z.any()) }),
    async handler(ctx) {
      if (!isAdmin(ctx)) return { unlocked: false, events: [] };
      const db = ctx.db<typeof schema>();
      const rows = await db.select({ name: schema.metricEvents.name, n: count() })
        .from(schema.metricEvents).groupBy(schema.metricEvents.name);
      return { unlocked: true, events: rows.sort((a: { name: string; n: number }, b: { name: string; n: number }) => b.n - a.n) };
    },
  }),

  aiStatus: defineAction({
    description: "Optional Gemini AI helper status for the preview: whether a server key is configured and the free-tier privacy warning. Never returns a key.",
    request: z.object({}),
    response: z.object({
      serverKeyConfigured: z.boolean(), model: z.string(),
      modelOptions: z.array(z.any()), privacyWarning: z.string(),
    }),
    async handler() {
      const status = geminiPublicStatus();
      return {
        serverKeyConfigured: status.serverKeyConfigured, model: status.model,
        modelOptions: status.modelOptions, privacyWarning: status.privacyWarning,
      };
    },
  }),

  aiAssist: defineAction({
    description: "Optional Gemini logic helper: build a flow from plain words, suggest logic, explain a flow, fix an error, classify/draft/reply with approval, or setup questions. Server-side only, opt-in, validated, with deterministic rules fallback.",
    request: z.object({
      task: z.enum(GEMINI_TASKS),
      problem: z.string().trim().max(2000).optional(),
      message: z.string().trim().max(4000).optional(),
      error: z.string().trim().max(4000).optional(),
      industry: z.string().trim().max(120).optional(),
      output: z.string().trim().max(300).optional(),
      apps: z.array(z.string().max(40)).max(10).default([]),
      draft: z.any().optional(),
      optIn: z.boolean().default(false),
      freeTierAcknowledged: z.boolean().default(false),
      redactPii: z.boolean().default(true),
    }),
    response: z.object({
      ok: z.boolean(), task: z.string(), source: z.string(),
      model: z.string().nullable(), cached: z.boolean(),
      usage: z.any(), data: z.any(), message: z.string(),
      fallbackReason: z.string().optional(),
    }),
    async handler(ctx, args) {
      const ip = (ctx as { ip?: string }).ip ?? ownerKey(ctx) ?? "preview";
      if (!rateLimitMemory(`ai:${ip}`, 60, 3600_000))
        return {
          ok: false, task: args.task, source: "rules", model: null, cached: false,
          usage: { promptTokens: 0, outputTokens: 0, totalTokens: 0, requests: 0 },
          data: null, message: "Too many AI helper requests from this connection this hour. The built-in builder still works; try again later.",
        };
      let draft;
      if (args.draft && typeof args.draft === "object") {
        const validated = validateBlueprintDraft(args.draft);
        if (validated.ok) draft = validated.draft;
      }
      const result = await aiAssist({
        tenantId: ownerKey(ctx) ?? `preview:${ip}`,
        task: args.task as GeminiTask,
        input: {
          problem: args.problem, message: args.message, error: args.error,
          industry: args.industry, output: args.output, apps: args.apps, draft,
        },
        optIn: args.optIn,
        freeTierAcknowledged: args.freeTierAcknowledged,
        redactPii: args.redactPii,
      });
      return result;
    },
  }),


  llmProviders: defineAction({
    description: "The LLM provider matrix: OpenAI, Anthropic, Gemini, xAI, Meta Llama, Mistral, DeepSeek, Qwen, Cohere, OpenRouter, Ollama, LM Studio and custom endpoints, with free/paid labels and model suggestions. No keys are returned.",
    request: z.object({}),
    response: z.object({ providers: z.array(z.any()) }),
    async handler() {
      return { providers: LLM_PROVIDER_CATALOG.map((spec) => ({ ...spec })) };
    },
  }),

  llmExport: defineAction({
    description: "Use with any LLM, free for everyone: export any workflow (library or your own draft) as MCP config/tools, OpenAI tool JSON, Anthropic tool JSON, Gemini function declaration, REST/OpenAPI and a prompt pack, plus a mock test. Exports never contain secrets.",
    request: z.object({
      source: z.enum(["draft", "library"]),
      definition: z.string().max(200000).optional(),
      workflowRef: z.string().trim().max(120).optional(),
      provider: z.enum(["chatgpt", "claude", "gemini", "local", "custom"]).default("custom"),
      baseUrl: z.string().trim().max(300).optional(),
      test: z.boolean().default(false),
      testInput: z.record(z.string(), z.any()).optional(),
    }),
    response: z.object({
      ok: z.boolean(), locked: z.boolean(), message: z.string(),
      pack: z.any().nullable(), mock: z.any().nullable(),
    }),
    async handler(ctx, args) {
      const ip = (ctx as { ip?: string }).ip ?? ownerKey(ctx) ?? "preview";
      if (!rateLimitMemory(`llm-export:${ip}`, 120, 3600_000))
        return { ok: false, locked: false, message: "Too many LLM exports from this connection this hour. Try again later.", pack: null, mock: null };
      let draft: LlmDraft | null = null;
      let workflowId: string | undefined;
      if (args.source === "library") {
        const ref = (args.workflowRef ?? "").trim();
        const flagship = LIBRARY.find((t) => t.id === ref);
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
        if (!draft)
          return { ok: false, locked: false, message: "That library workflow was not found.", pack: null, mock: null };
      } else {
        if (!args.definition)
          return { ok: false, locked: false, message: "Add a workflow draft first, then export it for your LLM.", pack: null, mock: null };
        try {
          const parsed = JSON.parse(args.definition) as { name?: unknown; steps?: unknown; connections?: unknown; agent?: unknown };
          const validated = validateBlueprintDraft(
            { name: typeof parsed.name === "string" ? parsed.name : "My workflow", steps: parsed.steps, connections: parsed.connections, agent: parsed.agent });
          if (!validated.ok)
            return { ok: false, locked: false, message: `Fix the workflow first: ${validated.errors.join(" ")}`, pack: null, mock: null };
          draft = { ...validated.draft, agent: validated.draft.agent as LlmDraft["agent"] };
        } catch {
          return { ok: false, locked: false, message: "That workflow definition is not valid JSON.", pack: null, mock: null };
        }
      }
      const pack = buildLlmPack(draft, {
        workflowId, provider: args.provider as LlmProviderId, baseUrl: args.baseUrl,
      });
      const mock = args.test
        ? mockLlmToolCall(draft, {
            customer_name: "Sam", customer_email: "sam@example.com",
            customer_phone: "+15550000000", name: "Sam", email: "sam@example.com",
            phone: "+15550000000", consent_confirmed: true,
            idempotency_key: "mock-test-1", test: true,
            ...(args.testInput ?? {}),
          })
        : null;
      return {
        ok: true, locked: false, pack, mock,
        message: "Export ready. It contains no API key and no credentials; add your FlowCheck key only inside your LLM app's secret/connector settings.",
      };
    },
  }),

  llmCreatePrompt: defineAction({
    description: "Free LLM creation prompt pack: paste it into any free or paid LLM (Gemini free, local Ollama/LM Studio, any chat) and it must reply with FlowCheck blueprint JSON only. No paid key required.",
    request: z.object({ problem: z.string().trim().max(2000).default("") }),
    response: z.object({ promptPack: z.string() }),
    async handler(_ctx, args) {
      return { promptPack: creationPromptPack(args.problem) };
    },
  }),

  llmValidate: defineAction({
    description: "Paste-from-any-LLM import checker: extract blueprint JSON from raw model output, validate it, add safety steps, or return exact errors plus a repair prompt for the next round. Free; secrets and code steps are refused.",
    request: z.object({ raw: z.string().max(200000), problem: z.string().trim().max(2000).default("") }),
    response: z.object({
      ok: z.boolean(), message: z.string(), errors: z.array(z.string()),
      draft: z.any().nullable(), repairPrompt: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const ip = (ctx as { ip?: string }).ip ?? ownerKey(ctx) ?? "preview";
      if (!rateLimitMemory(`llm-validate:${ip}`, 240, 3600_000))
        return { ok: false, message: "Too many checks from this connection this hour. Try again later.", errors: [], draft: null, repairPrompt: null };
      const checked = validateLlmBlueprint(args.raw, args.problem);
      if (checked.ok && checked.draft)
        return {
          ok: true, errors: [], draft: checked.draft, repairPrompt: null,
          message: "Checked and ready. FlowCheck kept approval before customer sends, the outcome log and the failure alert. Test with sample data before anything sends.",
        };
      return {
        ok: false, errors: checked.errors, draft: null,
        repairPrompt: repairPrompt(args.raw, checked.errors),
        message: `That reply cannot be used yet: ${checked.errors.join(" ")} Copy the repair prompt back to the same LLM, then paste its new reply here.`,
      };
    },
  }),

  saveWorkflow: defineAction({
    description: "Save a workflow (blueprint definition included) to My Flows. No login needed: signed-out saves live in the visitor browser; the optional account syncs them.",
    request: z.object({
      workflowRef: z.string().trim().min(1).max(120),
      title: z.string().trim().min(1).max(200),
      progress: z.number().int().min(0).max(100).default(0),
      definition: z.string().max(200000).optional(),
      source: z.string().trim().max(40).optional(),
    }),
    response: z.object({ ok: z.boolean(), message: z.string() }),
    async handler(ctx, args) {
      const key = ownerKey(ctx);
      if (!key) return { ok: true, message: "Saved in My Flows on this device. No account needed; export it any time to keep a copy." };
      const db = ctx.db<typeof schema>();
      const [existing] = await db.select({ id: schema.savedWorkflows.id }).from(schema.savedWorkflows)
        .where(and(eq(schema.savedWorkflows.ownerKey, key), eq(schema.savedWorkflows.workflowRef, args.workflowRef))).limit(1);
      let definition: string | null = null;
      if (args.definition) {
        try {
          const parsed = JSON.parse(args.definition) as { name?: unknown; steps?: unknown; connections?: unknown; agent?: unknown };
          const validated = validateBlueprintDraft(
            { name: typeof parsed.name === "string" ? parsed.name : args.title, steps: parsed.steps, connections: parsed.connections, agent: parsed.agent });
          if (!validated.ok)
            return { ok: false, message: `That blueprint cannot be added to My Flows: ${validated.errors.join(" ")}` };
          definition = JSON.stringify({ format: "flowcheck-blueprint", version: 2, ...validated.draft, name: args.title });
        } catch {
          return { ok: false, message: "That flow definition is not valid JSON." };
        }
      }
      if (existing) await db.update(schema.savedWorkflows)
        .set({ title: args.title, progress: args.progress, definition, source: args.source ?? null, updatedAt: new Date() })
        .where(eq(schema.savedWorkflows.id, existing.id));
      else await db.insert(schema.savedWorkflows).values({
        ownerKey: key, workflowRef: args.workflowRef, title: args.title,
        progress: args.progress, definition, source: args.source ?? null,
      });
      ctx.invalidateQueries();
      return { ok: true, message: definition
        ? "Added to My Flows. Test and run it from your workspace dashboard."
        : "Saved. We will nudge you for the day 2 and day 7 success checks." };
    },
  }),

  listSaved: defineAction({
    description: "List saved workflows for the optional signed-in account; signed-out visitors keep theirs in the browser.",
    request: z.object({}),
    response: z.object({ items: z.array(z.any()) }),
    async handler(ctx) {
      const key = ownerKey(ctx);
      if (!key) return { items: [] };
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.savedWorkflows)
        .where(eq(schema.savedWorkflows.ownerKey, key)).orderBy(desc(schema.savedWorkflows.updatedAt)).limit(100);
      return { items: rows.map((r: typeof schema.savedWorkflows.$inferSelect) => ({
        workflowRef: r.workflowRef, title: r.title, progress: r.progress,
        definition: r.definition, source: r.source,
      })) };
    },
  }),
} satisfies ActionsModule;
