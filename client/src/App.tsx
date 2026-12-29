import { useEffect, useMemo, useState, type FormEvent } from "react";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api } from "./api";
import { WorkflowBuilder } from "./builder";
import { exportWorkflowJson, type BuilderDraft } from "./builderLogic";
import { AddToMyFlowsButton, LocalFlowsPage } from "./myFlows";
import { AdChoicesButton, AdConsentBanner, AdSlot } from "./ads";
import { draftFromProblem, ensureEasySafety } from "./builderLogic";
import {
  ERRORS, FLAGSHIP_COUNT, GENERATED_COUNT, INDUSTRIES, PREMIUM_GENERATED_COUNT,
  STANDARD_GENERATED_COUNT, type Agent, type Finding, type GeneratedBlueprint,
  type LibraryTemplate,
} from "./own";
import { copyText, downloadText } from "./clipboard";
import { FreeLlmCreatePanel, ProviderMatrixPanel, UseWithAnyLlmPanel, type LlmPackResult } from "./llmPanel";
import { MediaGallery } from "./mediaGallery";
import { AgentEvalPack, CostEstimator, DemandGapSection, OutcomeCalculator, QualityBadge, RepairPlaybooks, SecretScanner } from "./quality";
import { ActivationChecklist, DemoJourney, DoesDoesNot, HelpCenter, OwnerMetrics, RetentionSection, SampleTest, SaveButton, SavedSection, UpdatesForm, track } from "./flopFix";

const FIELDS = actionFields<typeof Actions>();
type View = "home" | "llm" | "media" | "library" | "agents" | "builder" | "tools" | "pricing" | "login" | "dashboard" | "help" | "terms" | "privacy" | "refund" | "acceptable-use" | "support";
const VIEWS: View[] = ["home", "llm", "media", "library", "agents", "builder", "tools", "pricing", "login", "dashboard", "help", "terms", "privacy", "refund", "acceptable-use", "support"];
/* Every view has its own address (#/library, #/agents/clinic, ...) so
   Back works and pages can be bookmarked or shared. Clean paths from
   the production/standalone servers (/library, /builder, /login) map
   to the same views on load. */
function viewFromLocation(): View | null {
  const hash = window.location.hash.replace(/^#\/?/, "").split(/[/?]/)[0] ?? "";
  if ((VIEWS as string[]).includes(hash)) return hash as View;
  const path = window.location.pathname.replace(/^\//, "").split("/")[0] ?? "";
  if ((VIEWS as string[]).includes(path)) return path as View;
  if (path === "" ) return "home";
  return null;
}

function useStored<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch { return initial; }
  });
  useEffect(() => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* full */ } }, [key, value]);
  return [value, setValue] as const;
}

export function App() {
  const [storedView, setStoredView] = useStored<View>("flowcheck-view", "home");
  /* A stored view from an older build (e.g. the removed public QA
     report) falls back to home instead of a blank page. */
  const [view, setViewState] = useState<View>(() =>
    viewFromLocation() ?? (VIEWS.includes(storedView) ? storedView : "home"));
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  const setView = (v: View) => { setViewState(v); setStoredView(v); };
  const [builderDraft, setBuilderDraft] = useState<BuilderDraft | undefined>(undefined);
  const [moreOpen, setMoreOpen] = useState(false);
  const [builderKey, setBuilderKey] = useState(0);
  const home = useQuery({ queryKey: ["home"], queryFn: () => api.getHome({}) });
  const unlocked = false; // Premium locked until $20 payment method is added shortly; standard workflows free
  const go = (v: View) => {
    setMoreOpen(false);
    setView(v);
    window.history.pushState(null, "", `#/${v}`);
    window.scrollTo({ top: 0 });
  };
  useEffect(() => {
    const onNav = () => { const v = viewFromLocation(); if (v) setView(v); };
    window.addEventListener("popstate", onNav);
    window.addEventListener("hashchange", onNav);
    return () => { window.removeEventListener("popstate", onNav); window.removeEventListener("hashchange", onNav); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const openTemplate = (t: LibraryTemplate) => { if (!t.draft) { go("pricing"); return; } openTemplateInner(t); };
  const openTemplateInner = (t: LibraryTemplate) => {
    if (!t.draft) return;
    setBuilderDraft(structuredClone(t.draft));
    setBuilderKey((k) => k + 1);
    go("builder");
  };
  /* Legacy account links (#/login, #/pricing, #/dashboard) land on the
     free product: My Flows on this device and the why-free page. No
     login is ever asked for. */
  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMoreOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [moreOpen]);
  useEffect(() => { if (!VIEWS.includes(view)) setView("library"); }, [view]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { track(view === "pricing" ? "free_view" : view === "help" ? "help_view" : "visitor_view", { view }); }, [view]);

  const nav: { id: View; label: string }[] = [
    { id: "home", label: "Home" },
    { id: "media", label: "Video & images" },
    { id: "library", label: "Workflows" },
    { id: "agents", label: "AI Agents" },
    { id: "llm", label: "Use with any LLM" },
    { id: "builder", label: "Create free" },
    { id: "tools", label: "Fix Tools" },
    { id: "dashboard", label: "My Flows" },
    { id: "pricing", label: "Why free?" },
    { id: "help", label: "Help" },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--canvas)" />
      <header className="canvas-dots border-b border-[var(--border)]">
        <div className="mx-auto max-w-6xl px-4 pb-6 pt-5 sm:px-6 sm:pb-8 sm:pt-12">
          <div className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1 sm:mb-5">
            <span className="text-lg font-extrabold tracking-tight">FlowCheck<span className="text-[var(--accent)]">.</span></span>
            <span className="text-xs text-[var(--dim)]">30,100 own workflows, each with its own AI agent blueprint. Free for everyone, no login.</span>
          </div>
          <nav className="hidden flex-wrap items-center gap-2 sm:flex" aria-label="FlowCheck">
            {nav.map((n) => (
              <button key={n.id} type="button" onClick={() => go(n.id)}
                className={`min-h-12 rounded-full min-h-12 px-4 py-3 text-sm font-semibold ${view === n.id
                  ? n.id === "builder" ? "bg-[var(--teal)] text-[var(--on-teal)]" : "bg-[var(--text)] text-[var(--bg)]"
                  : "border border-[var(--border)] bg-[var(--surface)]"}`}>
                {n.label}
              </button>
            ))}
          </nav>
          {view === "home" && (
            <div className="mt-6 max-w-3xl sm:mt-10">
              <h1 className="text-[32px] font-extrabold leading-[1.12] tracking-tight sm:text-5xl sm:leading-tight">
                Describe the job. FlowCheck builds it and tests it with pretend connections.
              </h1>
              <p className="mt-4 text-base leading-relaxed text-[var(--dim)] sm:text-lg">
                Start with 100 flagship templates or {(home.data?.ownTotal ?? GENERATED_COUNT + FLAGSHIP_COUNT).toLocaleString()} own
                workflows, each with its own agent blueprint. Live running with real accounts is
                not tested yet; nothing sends for real until you connect accounts and switch a flow on.
              </p>
              <div className="mt-6 grid gap-2.5 sm:flex sm:flex-wrap sm:gap-3">
                <button type="button" onClick={() => go("builder")} className="min-h-12 w-full rounded-xl bg-[var(--teal)] px-5 py-3.5 font-semibold text-[var(--on-teal)] sm:w-auto">Create your workflow free</button>
                <button type="button" onClick={() => go("agents")} className="min-h-12 w-full rounded-xl bg-[var(--accent)] px-5 py-3.5 font-semibold text-[var(--on-accent)] sm:w-auto">See the 12 AI agents</button>
                <button type="button" onClick={() => go("library")} className="min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-3.5 font-semibold sm:w-auto">Browse all workflows</button>
                <button type="button" onClick={() => go("llm")} className="min-h-12 w-full rounded-xl border border-[var(--accent)] bg-[var(--surface)] px-5 py-3.5 font-semibold text-[var(--accent)] sm:w-auto">Use with any LLM — free models create too</button>
              </div>
              <p className="mt-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm leading-relaxed">
                <strong>20,000 standard workflows free, no login:</strong> all 30,100 workflows
                (20,000 normal, 10,000 premium, 100 flagship), all 12 AI agents, the builder, Fix Tools,
                downloads and LLM exports. Save flows on this device and export them any time.
                FlowCheck is supported by clearly labelled advertising, never inside the builder.
              </p>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 sm:px-6">
        {!online && <p role="alert" className="mx-auto mt-3 max-w-6xl rounded-xl border border-[var(--accent)] p-3 text-sm font-semibold">You are offline. Your builder draft is saved on this device; reconnect to save, test or run flows.</p>}
        {view === "home" && <Home unlocked={unlocked} go={go} openTemplate={openTemplate} openDraft={(d) => { setBuilderDraft(structuredClone(d)); setBuilderKey((k) => k + 1); go("builder"); }} />}
        {view === "llm" && <LlmPage go={go} openDraft={(d) => { setBuilderDraft(structuredClone(d)); setBuilderKey((k) => k + 1); go("builder"); }} />}
        {view === "media" && <MediaGallery />}
        {view === "library" && <Library unlocked={unlocked} goPricing={() => go("pricing")} openTemplate={openTemplate} openDraft={(d) => { setBuilderDraft(structuredClone(d)); setBuilderKey((k) => k + 1); go("builder"); }} />}
        {view === "agents" && <AgentStore />}
        {view === "builder" && <WorkflowBuilder key={builderKey} unlocked={unlocked} initialDraft={builderDraft} onInitialDraftConsumed={() => setBuilderDraft(undefined)} goFixTools={() => go("tools")} goPricing={() => go("pricing")} />}
        {view === "tools" && <FixTools unlocked={unlocked} goPricing={() => go("pricing")} />}
        {view === "pricing" && <FreePage go={go} />}
        {view === "help" && <><HelpCenter go={(v) => go(v as View)} /><AdSlot placement="help" /><div className="pb-16"><RepairPlaybooks /></div></>}
        {(view === "login" || view === "dashboard") && <LocalFlowsPage goBuilder={() => go("builder")} openDraft={(d) => { setBuilderDraft(structuredClone(d)); setBuilderKey((k) => k + 1); go("builder"); }} />}
        {(view === "terms" || view === "privacy" || view === "refund" || view === "acceptable-use" || view === "support") && <LegalPage kind={view} goPricing={() => go("pricing")} goHelp={() => go("help")} supportEmail={home.data?.supportEmail ?? ""} />}
      </main>

      <footer className="border-t border-[var(--border)]">
        <div className="mx-auto max-w-6xl px-4 pb-28 pt-8 text-sm text-[var(--dim)] sm:px-6 sm:pb-8">
          <p><strong className="text-[var(--text)]">FlowCheck.</strong> {(GENERATED_COUNT + FLAGSHIP_COUNT).toLocaleString()} own workflows: {STANDARD_GENERATED_COUNT.toLocaleString()} normal, {PREMIUM_GENERATED_COUNT.toLocaleString()} premium and {FLAGSHIP_COUNT} flagship hand-designed templates, each with its own agent blueprint, plus 12 original AI agents, Fix Tools and the Setup Assistant.</p>
          <p className="mt-2 flex flex-wrap gap-x-1 gap-y-1">
            {(["terms", "privacy", "refund", "acceptable-use", "support"] as View[]).map((v) => (
              <button key={v} type="button" onClick={() => go(v)} className="inline-flex min-h-12 items-center px-2 font-semibold underline underline-offset-2">
                {v === "terms" ? "Terms" : v === "privacy" ? "Privacy" : v === "refund" ? "No payments" : v === "acceptable-use" ? "Acceptable use" : "Support"}
              </button>
            ))}
            <AdChoicesButton />
          </p>
          <p className="mt-2">Copyright © 2026 Abdul Wali Qureshi. All rights reserved. Company, industry, commercial, hosting, redistribution or resale use of FlowCheck software requires a paid written license. FlowCheck software is available for sale / commercial license; contact owner Abdul Wali Qureshi through <button type="button" onClick={() => go("support")} className="font-semibold underline underline-offset-2">Support</button>.</p>
          <p className="mt-2">FlowCheck builds your workflow and tests it with pretend (mock) connections, and tells you plainly if a test breaks. Live running with real accounts is not tested yet: nothing sends for real until you connect your own accounts in production, pass a sample test and switch it on. Credentials never belong in a workflow file.</p>
          <p className="mt-2">Support: {home.data?.supportEmail
            ? <a className="font-semibold underline underline-offset-2" href={`mailto:${home.data.supportEmail}`}>{home.data.supportEmail}</a>
            : <>no support mailbox is configured yet; <button type="button" onClick={() => go("help")} className="inline-flex min-h-12 items-center font-semibold underline underline-offset-2">send a support ticket in Help</button> and it will be stored until a mailbox is connected.</>}</p>
        </div>
      </footer>

      <AdConsentBanner goPrivacy={() => go("privacy")} />

      {/* Mobile bottom navigation: thumb reach, safe-area padded.
          Create is the prominent centre action; the rest lives in More. */}
      <nav aria-label="FlowCheck mobile" className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border)] bg-[var(--surface)] pb-safe sm:hidden">
        <div className="grid grid-cols-5">
          {([
            { id: "home" as View, label: "Home", icon: "⌂" },
            { id: "library" as View, label: "Workflows", icon: "▦" },
            { id: "builder" as View, label: "Create", icon: "+" },
            { id: "agents" as View, label: "Agents", icon: "✦" },
          ]).map((n) => (
            <button key={n.id} type="button" aria-label={n.id === "builder" ? "Create free" : n.label} aria-current={view === n.id ? "page" : undefined}
              onClick={() => go(n.id)}
              className={`flex min-h-16 flex-col items-center justify-center gap-0.5 px-1 py-2 text-[11px] font-bold leading-tight ${n.id === "builder" ? "text-[var(--teal)]" : view === n.id ? "text-[var(--accent)]" : "text-[var(--dim)]"}`}>
              <span aria-hidden="true" className={`flex h-8 w-12 items-center justify-center rounded-full text-lg leading-none ${n.id === "builder" ? "bg-[var(--teal)] text-[var(--on-teal)]" : view === n.id ? "bg-[var(--surface2)]" : ""}`}>{n.icon}</span>
              {n.label}
            </button>
          ))}
          <button type="button" aria-label="More" aria-expanded={moreOpen} onClick={() => setMoreOpen(true)}
            className={`flex min-h-16 flex-col items-center justify-center gap-0.5 px-1 py-2 text-[11px] font-bold leading-tight ${["media", "tools", "pricing", "help", "dashboard", "llm"].includes(view) ? "text-[var(--accent)]" : "text-[var(--dim)]"}`}>
            <span aria-hidden="true" className="flex h-8 w-12 items-center justify-center rounded-full text-lg leading-none">☰</span>
            More
          </button>
        </div>
      </nav>

      {moreOpen && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/50 sm:hidden" role="dialog" aria-modal="true" aria-label="More FlowCheck pages" onClick={() => setMoreOpen(false)}>
          <div className="sheet-up max-h-[88dvh] w-full overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-5 pb-safe" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-xl font-extrabold">More</h2>
              <button type="button" autoFocus aria-label="Close menu" onClick={() => setMoreOpen(false)}
                className="min-h-12 shrink-0 rounded-xl border border-[var(--border)] min-h-12 px-4 py-3 font-semibold">Close</button>
            </div>
            <div className="mt-4 grid gap-2">
              {([
                { id: "media" as View, label: "Video & images", hint: "One whole-product walkthrough video and every screen" },
                { id: "llm" as View, label: "Use with any LLM", hint: "ChatGPT, Claude, Gemini, local free models, provider matrix" },
                { id: "tools" as View, label: "Fix Tools", hint: "Checker, secret cleaner, error decoder" },
                { id: "pricing" as View, label: "Why free?", hint: "No login, no subscription, ad-supported" },
                { id: "help" as View, label: "Help", hint: "Help center, repair playbooks, support" },
                { id: "dashboard" as View, label: "My Flows", hint: "Saved on this device, export and import" },
                { id: "terms" as View, label: "Terms", hint: "Terms of service" },
                { id: "privacy" as View, label: "Privacy", hint: "Privacy policy" },
                { id: "refund" as View, label: "No payments", hint: "Nothing to buy, nothing to refund" },
                { id: "support" as View, label: "Support", hint: "How support works" },
              ]).map((n) => (
                <button key={n.id} type="button" onClick={() => go(n.id)}
                  className={`flex min-h-14 items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left ${view === n.id ? "border-[var(--accent)]" : "border-[var(--border)]"}`}>
                  <span><span className="block font-bold">{n.label}</span>
                  <span className="block text-sm text-[var(--dim)]">{n.hint}</span></span>
                  <span aria-hidden="true" className="text-lg text-[var(--dim)]">›</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function LlmPage({ go, openDraft }: { go: (v: View) => void; openDraft: (d: BuilderDraft) => void }) {
  return (
    <section className="pb-16 pt-6 sm:pt-10">
      <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Use with any LLM. Create with free models.</h2>
      <p className="mt-3 max-w-3xl leading-relaxed text-[var(--dim)]">
        Add any FlowCheck workflow to ChatGPT, Claude, Gemini, a free local model, or any other LLM
        as a tool: MCP server config and tools, OpenAI tool JSON, Anthropic tool JSON, Gemini
        function declarations, generic REST/OpenAPI, and a prompt pack for plain chats. Exports
        contain no API key, everything here is free with no login, and customer
        sends still wait for human approval. Open any workflow card, your builder draft, or a My
        Flow and choose <strong className="text-[var(--text)]">Use with any LLM</strong>.
      </p>
      <div className="mt-4 grid gap-2.5 sm:flex sm:flex-wrap">
        <button type="button" onClick={() => go("library")} className="min-h-12 rounded-xl bg-[var(--teal)] px-5 py-3.5 font-semibold text-[var(--on-teal)]">Pick a workflow</button>
        <button type="button" onClick={() => go("builder")} className="min-h-12 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-3.5 font-semibold">Export my builder draft free</button>
        <button type="button" onClick={() => go("dashboard")} className="min-h-12 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-3.5 font-semibold">My Flows on this device</button>
      </div>
      <div className="mt-8 space-y-6">
        <FreeLlmCreatePanel onApplyDraft={openDraft} />
        <ProviderMatrixPanel onApplyDraft={openDraft} />
      </div>
    </section>
  );
}

function Home({ unlocked, go, openTemplate, openDraft }: { unlocked: boolean; go: (v: View) => void; openTemplate: (t: LibraryTemplate) => void; openDraft: (d: BuilderDraft) => void }) {
  const flagship = useQuery({ queryKey: ["flagship-teasers"], queryFn: () => api.flagshipTeasers({}) });
  const templates = (flagship.data?.templates ?? []) as LibraryTemplate[];
  return (
    <section className="pb-16 pt-6 sm:pt-10">
      <DescribeToBuild unlocked={unlocked} openTemplate={openTemplate} openDraft={openDraft} go={go} />
      <AdSlot placement="home" />
      <DoesDoesNot />
      <DemoJourney go={(v) => go(v as View)} />
      <ActivationChecklist go={(v) => go(v as View)} />
      <SavedSection go={(v) => go(v as View)} />
      <RetentionSection />
      <DemandGapSection unlocked={unlocked} goPricing={() => go("pricing")} />
      <CostEstimator />
      <OutcomeCalculator />
      <h2 className="mt-14 text-2xl font-extrabold tracking-tight">Start from an original template</h2>
      <p className="mt-2 max-w-2xl text-[var(--dim)]">Written by FlowCheck for real small-business jobs. Flagship templates are Premium $20; payment method coming shortly.</p>
      {flagship.isPending ? <p role="status" className="mt-6 text-sm text-[var(--dim)]">Loading flagship templates…</p>
      : flagship.isError ? (
        <p role="status" className="mt-6 text-sm">Flagship templates did not load. <button type="button" onClick={() => void flagship.refetch()} className="inline-flex min-h-12 items-center px-2 font-semibold text-[var(--accent)] underline">Try again</button></p>
      ) : (
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {templates.map((t) => <TemplateCard key={t.id} t={t} openTemplate={openTemplate} />)}
      </div>
      )}
      <button type="button" onClick={() => go("library")} className="mt-6 min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-3.5 font-semibold sm:w-auto">
        See {GENERATED_COUNT.toLocaleString()} generated blueprints + {FLAGSHIP_COUNT} additional flagship templates
      </button>

      <h2 className="mt-14 text-2xl font-extrabold tracking-tight">How FlowCheck works</h2>
      <ol className="mt-4 grid gap-4 sm:grid-cols-3">
        {[
          ["1. Pick or build", "Start from an original template or agent, or build your own workflow free in plain English."],
          ["2. Follow the Setup Assistant", "Step by step: connect accounts, fill fields, test with dummy data, fix errors, activate, monitor."],
          ["3. Keep control", "Your accounts, your data, your blueprint file. Guardrails send sensitive cases to a human."],
        ].map(([title, text]) => (
          <li key={title} className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="font-extrabold">{title}</p>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

const DESCRIBE_APPS = ["WhatsApp", "Email", "Google Sheets", "Calendar", "Slack", "Telegram"];
const DESCRIBE_OUTPUTS = ["Message the customer", "Alert my team", "Log it in a sheet", "Book it in calendar", "Draft for my approval"];

function DescribeToBuild({ openTemplate, openDraft, go }: {
  unlocked: boolean; openTemplate: (t: LibraryTemplate) => void; openDraft: (d: BuilderDraft) => void; go: (v: View) => void;
}) {
  const [problem, setProblem] = useState("");
  const [industry, setIndustry] = useState("");
  const [apps, setApps] = useState<string[]>(["WhatsApp"]);
  const [output, setOutput] = useState(DESCRIBE_OUTPUTS[0]!);
  const [submitted, setSubmitted] = useState<null | { problem: string; industry: string; apps: string[]; output: string }>(null);
  const [note, setNote] = useState("");

  const recommend = useQuery({
    queryKey: ["describe-recommend", submitted],
    queryFn: () => api.describeRecommend({
      problem: submitted!.problem, industry: submitted!.industry,
      apps: submitted!.apps, output: submitted!.output,
    }),
    enabled: Boolean(submitted),
  });
  useEffect(() => {
    if (submitted && recommend.data) {
      document.getElementById("describe-results")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recommend.data]);
  const flagship = (recommend.data?.flagship ?? null) as LibraryTemplate | null;
  const generated = (recommend.data?.premium ?? null) as GeneratedBlueprint | null;
  const standard = (recommend.data?.standard ?? null) as GeneratedBlueprint | null;
  const agent = (recommend.data?.agent ?? null) as Agent | null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (problem.trim().length < 8) { setNote("Describe the problem in a short sentence, for example: gym trial members forget and do not show up."); return; }
    setNote("");
    track("describe_submitted", { industry }); setSubmitted({ problem: problem.trim(), industry, apps, output });
  };

  const createDraft = () => {
    if (!submitted) return;
    /* The created draft is built from the typed request itself, so its
       trigger, recipient, channel and message match what was asked
       for. Library matches beside it are recommendations to browse;
       substituting a generated blueprint here is how a Slack team
       alert used to become a customer WhatsApp message. */
    const base = ensureEasySafety(draftFromProblem(submitted.problem, { industry: submitted.industry, apps: submitted.apps, output: submitted.output }));
    base.name = submitted.problem.slice(0, 70);
    openDraft(base);
  };

  return (
    <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-7">
      <h2 className="text-2xl font-extrabold tracking-tight">Describe it. We build the draft.</h2>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--dim)]">
        Plain English, no technical words needed. Your draft is built from your description, with
        the trigger, recipient, channel and message you asked for. Library matches beside it are
        separate recommendations. Standard workflows are free in full; premium and agents are $20 Premium, payment method coming shortly.
        Test with sample data in the Runner; live sending needs
        your accounts connected in production.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        {[
          "Gym trial members forget and do not show up on WhatsApp",
          "Customers miss appointments and phone calls eat the morning",
          "Online shop customers leave abandoned carts and never buy",
        ].map((example) => (
          <button key={example} type="button" onClick={() => setProblem(example)}
            className="min-h-12 w-full rounded-2xl border border-[var(--border)] px-4 py-3 text-left text-sm font-semibold sm:w-auto sm:rounded-full">{example}</button>
        ))}
      </div>
      <form onSubmit={submit} className="mt-5 grid gap-5">
        <div>
          <label htmlFor="describe-problem" className="font-bold">1. What job keeps slipping?</label>
          <p className="mt-1 text-sm text-[var(--dim)]">Plain words. On a phone, tap the microphone on your keyboard and say it.</p>
          <textarea {...FIELDS.describeRecommend.problem} id="describe-problem" aria-label="Describe your business problem" value={problem} onChange={(e) => setProblem(e.target.value)}
            rows={4} placeholder="Example: New gym trial bookings forget to come. Remind them on WhatsApp the day before."
            autoComplete="off" className="mt-2 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] p-4 text-base outline-none" />
        </div>
        <div>
          <label htmlFor="describe-industry" className="font-bold">2. Your industry</label>
          <select id="describe-industry" aria-label="Your industry" value={industry} onChange={(e) => setIndustry(e.target.value)}
            className="mt-2 min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-4 py-3 text-base sm:max-w-sm">
            <option value="">Any industry</option>
            {INDUSTRIES.map((i) => <option key={i} value={i}>{i}</option>)}
          </select>
        </div>
        <fieldset>
          <legend className="font-bold">3. Apps you already use</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {DESCRIBE_APPS.map((app) => (
              <button key={app} type="button" aria-label={app} aria-pressed={apps.includes(app)}
                onClick={() => setApps((cur) => cur.includes(app) ? cur.filter((a) => a !== app) : [...cur, app])}
                className={`min-h-12 rounded-full border px-4 py-2.5 text-sm font-semibold ${apps.includes(app) ? "border-[var(--teal)] bg-[var(--teal)] text-[var(--on-teal)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
                {apps.includes(app) ? "✓ " : ""}{app}
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="font-bold">4. What should happen?</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {DESCRIBE_OUTPUTS.map((o) => (
              <button key={o} type="button" aria-label={o} aria-pressed={output === o} onClick={() => setOutput(o)}
                className={`min-h-12 rounded-full border px-4 py-2.5 text-sm font-semibold ${output === o ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
                {output === o ? "✓ " : ""}{o}
              </button>
            ))}
          </div>
        </fieldset>
        <button type="submit" className="min-h-14 w-full rounded-xl bg-[var(--accent)] px-5 py-3.5 text-base font-bold text-[var(--on-accent)] sm:w-auto">
          Find my workflow and agent
        </button>
        {note && <p role="status" className="text-sm font-medium">{note}</p>}
      </form>

      <div id="describe-results" className="scroll-mt-4" />
      {submitted && recommend.isPending && <p role="status" className="mt-6 text-sm text-[var(--dim)]">Finding your workflow and agent…</p>}
      {submitted && recommend.isError && (
        <p role="status" className="mt-6 text-sm">That search did not go through. <button type="button" onClick={() => void recommend.refetch()} className="inline-flex min-h-12 items-center px-2 font-semibold text-[var(--accent)] underline">Try again</button></p>
      )}
      {submitted && !recommend.isPending && !recommend.isError && !flagship && !generated && !standard && !agent && (
        <p role="status" className="mt-6 rounded-2xl bg-[var(--surface2)] p-4 text-sm leading-relaxed">
          <strong>No close match in the library for that yet.</strong> We would rather say so than recommend the wrong workflow.
          You can still create a free starter draft from your description in the builder, or reword it with your business type and the job that slips.
          <button type="button" onClick={createDraft} className="mt-3 block min-h-12 w-full rounded-xl bg-[var(--teal)] px-5 py-3.5 font-semibold text-[var(--on-teal)] sm:w-auto">Use this — create my draft</button>
        </p>
      )}
      {submitted && !recommend.isPending && !recommend.isError && (flagship || generated || standard || agent) && (
        <div className="mt-6 grid gap-4 lg:grid-cols-2">
          <div className="rounded-2xl bg-[var(--surface2)] p-5">
            <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--teal)]">Your created draft</p>
            <h3 className="mt-1 text-lg font-extrabold leading-snug">{submitted.problem}</h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
              Built from your description: the trigger, recipient, channel and message match what you typed. Library matches are separate recommendations.
              Edit fields in the builder, validate, then copy or download the blueprint.
              Setup Assistant guides connect, test, fix and activate. Test the run with sample data in the builder first.
            </p>
            <button type="button" onClick={createDraft} className="mt-4 min-h-14 w-full rounded-xl bg-[var(--teal)] px-5 py-3.5 text-base font-bold text-[var(--on-teal)]">
              Use this workflow
            </button>
          </div>
          <div className="grid gap-4">
            {flagship && (
              <div className="rounded-2xl border border-[var(--border)] p-5">
                <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">Flagship hand-designed template</p>
                <h3 className="mt-1 font-extrabold">{flagship.label}</h3>
                <p className="mt-1 text-sm text-[var(--dim)]">{flagship.plain}</p>
                <button type="button" onClick={() => openTemplate(flagship)} className="mt-3 min-h-12 w-full rounded-xl border border-[var(--border)] px-4 py-3 text-sm font-semibold sm:w-auto">Flagship is Premium $20, payment coming shortly</button>
              </div>
            )}
            {agent && (
              <div className="rounded-2xl border border-[var(--border)] p-5">
                <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">Matching AI agent</p>
                <h3 className="mt-1 font-extrabold">{agent.name}</h3>
                <p className="mt-1 text-sm text-[var(--dim)]">{agent.problem} All 12 agents are Premium ($20); payment method coming shortly.</p>
                <button type="button" onClick={() => go("agents")} className="mt-3 min-h-12 w-full rounded-xl border border-[var(--border)] px-4 py-3 text-sm font-semibold sm:w-auto">See this agent</button>
              </div>
            )}
            {standard && (
              <div className="rounded-2xl border border-[var(--border)] p-5">
                <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--amber)]">Normal workflow match</p>
                <h3 className="mt-1 font-extrabold">{standard.title}</h3>
                <p className="mt-1 text-sm text-[var(--dim)]">{standard.plain}</p>
                <p className="mt-2 text-sm"><strong>Its own agent:</strong> {standard.agentName}. {standard.agentGoal}</p>
                <button type="button" onClick={() => go("library")} className="mt-3 min-h-12 w-full rounded-xl border border-[var(--border)] px-4 py-3 text-sm font-semibold sm:w-auto">Browse normal workflows</button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}


function TemplateCard({ t, openTemplate }: { t: LibraryTemplate; openTemplate: (t: LibraryTemplate) => void }) {
  const [note, setNote] = useState("");
  const [showAgent, setShowAgent] = useState(false);
  const json = useMemo(() => t.draft ? exportWorkflowJson(t.draft) : "", [t]);
  return (
    <article className="flex min-w-0 flex-col rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
      <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">{t.industry}</p>
      <h3 className="mt-1.5 text-lg font-extrabold leading-snug">{t.label}</h3>
      <p className="mt-1.5 flex-1 text-sm leading-relaxed text-[var(--dim)]">{t.plain}</p>
      <p className="mt-3 font-mono text-xs text-[var(--dim)]">{t.stepCount} steps · about {t.minutes} min setup · FlowCheck original</p>
      <QualityBadge stepCount={t.stepCount} minutes={t.minutes} tier="flagship" />
      {t.draft && (
        <ol className="mt-3 space-y-1 text-sm text-[var(--dim)]">
          {t.draft.steps.map((s, i) => <li key={s.id}>{i + 1}. {s.name}</li>)}
        </ol>
      )}
      <p className="mt-3 text-sm"><strong>Own agent:</strong> {t.agentName}</p>
      <p className="text-xs text-[var(--dim)]">{t.agentRole}. Agent blueprint included in the builder and inside the downloaded file: prompt, memory, approval points, guardrails and demo.</p>
      {t.agent && (
        <>
          <button type="button" onClick={() => setShowAgent((v) => !v)} aria-expanded={showAgent}
            className="mt-3 min-h-12 w-full rounded-xl border border-[var(--border)] px-4 py-3 text-sm font-semibold">
            {showAgent ? "Hide agent blueprint" : "See agent blueprint"}
          </button>
          {showAgent && (
            <div className="mt-3 space-y-2 rounded-2xl bg-[var(--surface2)] p-4 text-sm leading-relaxed">
              <p><strong>Goal:</strong> {t.agent.goal}</p>
              <p><strong>Prompt:</strong> {t.agent.prompt}</p>
              <p><strong>Tools:</strong> {t.agent.tools.join(", ")}</p>
              <p><strong>Memory:</strong> {t.agent.memoryFields.join(", ")}</p>
              <div><strong>Decision rules</strong><ul className="mt-1 list-disc space-y-1 pl-5 text-[var(--dim)]">{t.agent.decisionRules.map((r) => <li key={r}>{r}</li>)}</ul></div>
              <div><strong>Human approval</strong><ul className="mt-1 list-disc space-y-1 pl-5 text-[var(--dim)]">{t.agent.approvalPoints.map((r) => <li key={r}>{r}</li>)}</ul></div>
              <div><strong>Guardrails</strong><ul className="mt-1 list-disc space-y-1 pl-5 text-[var(--dim)]">{t.agent.guardrails.map((r) => <li key={r}>{r}</li>)}</ul></div>
              <p><strong>Escalation:</strong> {t.agent.escalation}</p>
              <div><strong>Demo conversation</strong>
                {t.agent.demo.map((d, i) => <p key={i} className="mt-1 text-[var(--dim)]"><strong className="text-[var(--text)]">{d.from}:</strong> {d.text}</p>)}
              </div>
            </div>
          )}
        </>
      )}
      {t.locked && <p className="mt-3 rounded-xl bg-[var(--surface2)] p-3 text-sm font-semibold">🔒 Premium $20. Payment method coming shortly; no checkout yet.</p>}
      <p className="mt-1 text-sm"><a href={`/workflows/${t.id}`} className="inline-flex min-h-12 items-center font-semibold text-[var(--accent)] underline underline-offset-2">Workflow page</a></p>
      {
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button type="button" onClick={() => openTemplate(t)} className="col-span-2 min-h-12 rounded-xl bg-[var(--teal)] px-4 py-3 text-sm font-semibold text-[var(--on-teal)]">Open in builder</button>
        <button type="button" onClick={() => void copyText(json).then(() => setNote("Blueprint copied.")).catch(() => setNote("Copy was blocked here. Open it in the builder and use Show JSON."))}
          className="min-h-12 rounded-xl border border-[var(--border)] px-3 py-3 text-sm font-semibold">Copy blueprint</button>
        <button type="button" onClick={() => { downloadText(`${t.id}.json`, json); setNote("Blueprint downloaded."); }}
          className="min-h-12 rounded-xl border border-[var(--border)] px-3 py-3 text-sm font-semibold">Download</button>
      </div>
      }
      {t.draft && <div className="mt-3"><AddToMyFlowsButton title={t.label} definition={json} source="template" workflowRef={t.id} /></div>}
      <div className="mt-3"><UseWithAnyLlmPanel title={t.label}
        loadPack={async (provider, baseUrl, test) => await api.llmExport({ source: "library", workflowRef: t.id, provider, baseUrl: baseUrl || undefined, test }) as LlmPackResult} /></div>
      <div className="mt-3 flex flex-wrap gap-2"><SaveButton workflowRef={t.id} title={t.label} /></div>
      <SampleTest title={t.label} stepNames={t.draft ? t.draft.steps.map((s) => s.name) : []} />
      {note && <p role="status" className="mt-2 text-sm font-medium">{note}</p>}
    </article>
  );
}


function GeneratedCard({ g, openDraft }: { g: GeneratedBlueprint; openDraft: (d: BuilderDraft) => void }) {
  const [note, setNote] = useState("");
  const [showAgent, setShowAgent] = useState(false);
  const json = useMemo(() => g.draft ? exportWorkflowJson(g.draft) : "", [g]);
  return (
    <article className="flex min-w-0 flex-col rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
      <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">
        {g.tier === "premium" ? "Premium generated" : "Standard generated"} · {g.id}
      </p>
      <h3 className="mt-1.5 text-lg font-extrabold leading-snug">{g.title}</h3>
      <p className="mt-1.5 flex-1 text-sm leading-relaxed text-[var(--dim)]">{g.plain}</p>
      <p className="mt-3 font-mono text-xs text-[var(--dim)]">
        {g.auditBadge} · {g.stepCount} steps · about {g.setupMinutes} min setup
      </p>
      <p className="mt-1 text-xs text-[var(--dim)]"><strong className="text-[var(--text)]">Security:</strong> {g.security}</p>
      <p className="mt-1 text-xs text-[var(--dim)]"><strong className="text-[var(--text)]">Cost:</strong> {g.costNote}</p>
      <QualityBadge stepCount={g.stepCount} minutes={g.setupMinutes} tier={g.tier} />
      <p className="mt-2 text-sm"><strong>Own agent:</strong> {g.agentName}</p>
      <p className="text-xs text-[var(--dim)]">{g.agentRole}. Agent blueprint included, not a separately hosted running agent.</p>
      {<button type="button" onClick={() => setShowAgent((v) => !v)} aria-expanded={showAgent}
        className="mt-3 min-h-12 w-full rounded-xl border border-[var(--border)] px-4 py-3 text-sm font-semibold">
        {showAgent ? "Hide agent and checklist" : "See agent, demo and checklist"}
      </button>}
      {showAgent && g.agent && g.checklist && (
        <div className="mt-3 space-y-3 rounded-2xl bg-[var(--surface2)] p-4 text-sm leading-relaxed">
          <p><strong>Goal:</strong> {g.agent.goal}</p>
          <p><strong>Prompt:</strong> {g.agent.prompt}</p>
          <p><strong>Tools:</strong> {g.agent.tools.join(", ")}</p>
          <p><strong>Memory:</strong> {g.agent.memoryFields.join(", ")}</p>
          <div><strong>Decision rules</strong><ul className="mt-1 list-disc space-y-1 pl-5 text-[var(--dim)]">{g.agent.decisionRules.map((r) => <li key={r}>{r}</li>)}</ul></div>
          <div><strong>Human approval</strong><ul className="mt-1 list-disc space-y-1 pl-5 text-[var(--dim)]">{g.agent.approvalPoints.map((r) => <li key={r}>{r}</li>)}</ul></div>
          <div><strong>Guardrails</strong><ul className="mt-1 list-disc space-y-1 pl-5 text-[var(--dim)]">{g.agent.guardrails.map((r) => <li key={r}>{r}</li>)}</ul></div>
          <p><strong>Escalation:</strong> {g.agent.escalation}</p>
          <div><strong>Demo conversation</strong>
            {g.agent.demo.map((d, i) => <p key={i} className="mt-1 text-[var(--dim)]"><strong className="text-[var(--text)]">{d.from}:</strong> {d.text}</p>)}
          </div>
          <div><strong>Setup checklist</strong><ol className="mt-1 list-decimal space-y-1 pl-5 text-[var(--dim)]">{g.checklist.map((c) => <li key={c}>{c}</li>)}</ol></div>
        </div>
      )}
      {
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button type="button" onClick={() => g.draft && openDraft(g.draft)} className="col-span-2 min-h-12 rounded-xl bg-[var(--teal)] px-4 py-3 text-sm font-semibold text-[var(--on-teal)]">Customize in builder</button>
        <button type="button" onClick={() => void copyText(json).then(() => setNote("Blueprint copied.")).catch(() => setNote("Copy was blocked here. Open it in the builder and use Show JSON."))}
          className="min-h-12 rounded-xl border border-[var(--border)] px-3 py-3 text-sm font-semibold">Copy blueprint</button>
        <button type="button" onClick={() => { downloadText(`${g.id.toLowerCase()}.json`, json); setNote("Blueprint downloaded."); }}
          className="min-h-12 rounded-xl border border-[var(--border)] px-3 py-3 text-sm font-semibold">Download</button>
      </div>
      }
      {g.draft && <div className="mt-3"><AddToMyFlowsButton title={g.title} definition={json} source="template" workflowRef={g.id} /></div>}
      <div className="mt-3"><UseWithAnyLlmPanel title={g.title}
        loadPack={async (provider, baseUrl, test) => await api.llmExport({ source: "library", workflowRef: g.id, provider, baseUrl: baseUrl || undefined, test }) as LlmPackResult} /></div>
      <div className="mt-3 flex flex-wrap gap-2"><SaveButton workflowRef={g.id} title={g.title} /></div>
      {g.locked && <p className="mt-3 rounded-xl bg-[var(--surface2)] p-3 text-sm font-semibold">🔒 Premium $20. Payment method coming shortly; no checkout yet.</p>}
      <p className="mt-1 text-sm"><a href={`/workflows/${g.id.toLowerCase()}`} className="inline-flex min-h-12 items-center font-semibold text-[var(--accent)] underline underline-offset-2">Workflow page</a></p>
      {note && <p role="status" className="mt-2 text-sm font-medium">{note}</p>}
    </article>
  );
}

function Library({ openTemplate, openDraft }: { unlocked?: boolean; goPricing?: () => void; openTemplate: (t: LibraryTemplate) => void; openDraft: (d: BuilderDraft) => void }) {
  const [tab, setTab] = useState<"flagship" | "premium" | "standard" | "all">("flagship");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [industry, setIndustry] = useState("");
  const [page, setPage] = useState(1);
  // Search as you type, but only after a short pause, and keep the current
  // results on screen while the next page loads so nothing flashes or jumps.
  useEffect(() => {
    const id = window.setTimeout(() => { setDebouncedQuery(query); setPage(1); }, 250);
    return () => window.clearTimeout(id);
  }, [query]);
  const library = useQuery({
    queryKey: ["own-library", tab, debouncedQuery, industry, page],
    queryFn: () => api.ownLibrary({ tab, query: debouncedQuery, industry, page }),
    placeholderData: keepPreviousData,
  });
  const shown = (library.data?.flagship ?? []) as LibraryTemplate[];
  const generated = library.data
    ? { items: library.data.items as GeneratedBlueprint[], total: library.data.total, pages: library.data.pages }
    : null;
  const reset = (fn: () => void) => { fn(); setPage(1); };
  const tabs = [
    { id: "flagship" as const, label: `Flagship (${FLAGSHIP_COUNT})`, full: `Flagship hand-designed (${FLAGSHIP_COUNT})` },
    { id: "premium" as const, label: `Premium (${PREMIUM_GENERATED_COUNT.toLocaleString()})`, full: `Premium generated (${PREMIUM_GENERATED_COUNT.toLocaleString()})` },
    { id: "standard" as const, label: `Normal (${STANDARD_GENERATED_COUNT.toLocaleString()})`, full: `Standard generated (${STANDARD_GENERATED_COUNT.toLocaleString()})` },
    { id: "all" as const, label: `Generated (${GENERATED_COUNT.toLocaleString()})`, full: `All generated, flagship separate (${GENERATED_COUNT.toLocaleString()})` },
  ];
  return (
    <section className="pb-16 pt-6 sm:pt-10">
      <h2 className="text-[28px] font-extrabold leading-tight tracking-tight sm:text-3xl">Our own workflow library</h2>
      <p className="mt-2 max-w-3xl leading-relaxed text-[var(--dim)]">
        {(GENERATED_COUNT + FLAGSHIP_COUNT).toLocaleString()} own workflows: {STANDARD_GENERATED_COUNT.toLocaleString()} normal,{" "}
        {PREMIUM_GENERATED_COUNT.toLocaleString()} premium and {FLAGSHIP_COUNT} flagship, each with its own agent blueprint.
        20,000 standard workflows are free in full with downloads. 10,000 premium workflows, 100 flagship templates and all 12 AI agents are locked in Premium for $20. Payment method coming shortly; no checkout is available yet.
      </p>
      <details className="mt-2 max-w-3xl">
        <summary className="flex min-h-12 cursor-pointer items-center font-semibold text-[var(--accent)]">Counts, tiers and what “generated” means</summary>
        <p className="leading-relaxed text-[var(--dim)]">
          Counts kept separate and honest: {GENERATED_COUNT.toLocaleString()} generated blueprints plus {FLAGSHIP_COUNT} additional flagship hand-designed templates, {(GENERATED_COUNT + FLAGSHIP_COUNT).toLocaleString()} own workflows in total:{" "}
          <strong className="text-[var(--text)]">{PREMIUM_GENERATED_COUNT.toLocaleString()} premium generated blueprints</strong> with deeper logic,
          human approval and failure handling, and <strong className="text-[var(--text)]">{STANDARD_GENERATED_COUNT.toLocaleString()} standard generated blueprints</strong>.
          Generated means built by our generation system and structure checked, not hand-made and not runtime tested.
          Every one of the {GENERATED_COUNT.toLocaleString()} includes its own agent blueprint with prompt, tools, memory,
          decision rules, approval points, guardrails, escalation, setup steps and a demo conversation.
          20,000 standard workflows are free in full. Premium ($20) will unlock 10,000 premium workflows, 100 flagship templates and all 12 AI agents when the payment method is added shortly. Setup Assistant and Fix Tools remain free. The site is also supported by clearly labelled ads outside the builder.
        </p>
      </details>
      <SavedSection go={() => undefined} />
      <div className="mt-6 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap" role="tablist" aria-label="Library sections">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} aria-label={t.full} onClick={() => reset(() => setTab(t.id))}
            className={`min-h-12 rounded-full px-3 py-3 text-sm font-semibold ${tab === t.id ? "bg-[var(--text)] text-[var(--bg)]" : "border border-[var(--border)] bg-[var(--surface)]"}`}>
            {t.label}
          </button>
        ))}
      </div>
      <div className="sticky top-0 z-20 -mx-4 mt-5 flex flex-col gap-2 bg-[var(--bg)]/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:flex-row sm:px-6">
        <div className="relative min-w-0 flex-1">
          <input {...FIELDS.ownLibrary.query} type="search" inputMode="search" enterKeyHint="search" autoComplete="off" aria-label="Search own workflows" placeholder="Try lead follow-up, appointment reminder, invoice…" value={query}
            onChange={(e) => reset(() => setQuery(e.target.value))}
            className="min-h-12 w-full min-w-0 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 pr-20 text-base outline-none" />
          {query && (
            <button type="button" aria-label="Clear search" onClick={() => reset(() => setQuery(""))}
              className="absolute right-1 top-1/2 min-h-12 -translate-y-1/2 rounded-lg px-3 text-sm font-bold text-[var(--accent)]">Clear</button>
          )}
        </div>
        <select aria-label="Industry" value={industry} onChange={(e) => reset(() => setIndustry(e.target.value))}
          className="min-h-12 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-base">
          <option value="">All industries</option>
          {INDUSTRIES.filter((i) => tab === "flagship" || i !== "AI Agents").map((i) => <option key={i} value={i}>{i}</option>)}
        </select>
      </div>

      {library.isPending ? (
        <p role="status" className="mt-6 text-sm text-[var(--dim)]">Loading workflows…</p>
      ) : library.isError ? (
        <p role="status" className="mt-6 text-sm">Workflows did not load. <button type="button" onClick={() => void library.refetch()} className="inline-flex min-h-12 items-center px-2 font-semibold text-[var(--accent)] underline">Try again</button></p>
      ) : tab === "flagship" ? (
        <>
          <p role="status" className="mt-4 text-sm text-[var(--dim)]">{shown.length} of {FLAGSHIP_COUNT} flagship templates</p>
          {shown.length ? (
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {shown.map((t) => <TemplateCard key={t.id} t={t} openTemplate={openTemplate} />)}
            </div>
          ) : (
            <div className="mt-6 rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-6">
              <p className="font-bold">No flagship template matches that yet.</p>
              <p className="mt-1 text-sm text-[var(--dim)]">Try the premium generated tab, clear the search, or build it yourself free.</p>
              <button type="button" onClick={() => { setQuery(""); setIndustry(""); }} className="mt-3 rounded-xl border border-[var(--border)] min-h-12 px-4 py-3 font-semibold">Clear search</button>
            </div>
          )}
        </>
      ) : generated && (
        <>
          <p role="status" className="mt-4 text-sm text-[var(--dim)]">
            {generated.total.toLocaleString()} blueprints · page {page.toLocaleString()} of {generated.pages.toLocaleString()}
            {library.isFetching ? " · updating…" : ""}
          </p>
          {generated.items.length ? (
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {generated.items.map((g) => <GeneratedCard key={g.id} g={g} openDraft={openDraft} />)}
            </div>
          ) : (
            <div className="mt-6 rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-6">
              <p className="font-bold">No generated blueprint matches that yet.</p>
              <p className="mt-1 text-sm text-[var(--dim)]">Try fewer words, for example lead, appointment, invoice or cart.</p>
              <button type="button" onClick={() => reset(() => { setQuery(""); setIndustry(""); })} className="mt-3 rounded-xl border border-[var(--border)] min-h-12 px-4 py-3 font-semibold">Clear search</button>
            </div>
          )}
          <div className="mt-6 grid grid-cols-2 items-center gap-2 sm:flex sm:flex-wrap sm:gap-3">
            <button type="button" disabled={page <= 1} onClick={() => { setPage(1); window.scrollTo({ top: 0, behavior: "smooth" }); }}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface)] min-h-12 px-4 py-3 font-semibold disabled:opacity-50">First</button>
            <button type="button" disabled={page <= 1} onClick={() => { setPage((p) => Math.max(1, p - 1)); window.scrollTo({ top: 0, behavior: "smooth" }); }}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface)] min-h-12 px-4 py-3 font-semibold disabled:opacity-50">Previous</button>
            <span className="col-span-2 text-center text-sm text-[var(--dim)] sm:col-span-1">Page {page.toLocaleString()} of {generated.pages.toLocaleString()}</span>
            <button type="button" disabled={page >= generated.pages} onClick={() => { setPage((p) => p + 1); window.scrollTo({ top: 0, behavior: "smooth" }); }}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface)] min-h-12 px-4 py-3 font-semibold disabled:opacity-50">Next</button>
            <button type="button" disabled={page >= generated.pages} onClick={() => { setPage(generated.pages); window.scrollTo({ top: 0, behavior: "smooth" }); }}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface)] min-h-12 px-4 py-3 font-semibold disabled:opacity-50">Last</button>
          </div>
        </>
      )}
      <AdSlot placement="library" />
    </section>
  );
}

function AgentStore() {
  const [selected, setSelected] = useState<Agent | null>(null);
  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setSelected(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected]);
  const agentsQuery = useQuery({ queryKey: ["agents"], queryFn: () => api.getAgents({}) });
  const agents = (agentsQuery.data?.agents ?? []) as Agent[];
  useEffect(() => {
    const id = window.location.hash.replace(/^#\/?agents\/?/, "").split(/[/?]/)[0];
    if (id && agents.length && !selected) {
      const found = agents.find((a) => a.id === id);
      if (found) setSelected(found);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agents.length]);
  const openAgent = (a: Agent) => { setSelected(a); window.history.pushState(null, "", `#/agents/${a.id}`); };
  const closeAgent = () => { setSelected(null); window.history.pushState(null, "", "#/agents"); };
  return (
    <section className="pb-16 pt-6 sm:pt-10">
      <h2 className="text-[28px] font-extrabold leading-tight tracking-tight sm:text-3xl">12 original AI agents, Premium $20</h2>
      <p className="mt-2 max-w-2xl leading-relaxed text-[var(--dim)]">
        Designed and written by FlowCheck for one job each, with guardrails that send sensitive
        cases to a human. All 12 agents are part of Premium for $20, with the step-by-step Setup Assistant. Payment method coming shortly; no checkout is available yet, so agent blueprints are locked for now.
      </p>
      <p className="mt-3 max-w-3xl rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm leading-relaxed">
        <strong>Honest label:</strong> these are agent setup blueprints, not hosted running agents and not a hosted AI receptionist or phone service.
        You connect your own channels, numbers, calendar and facts sheet; the agent template answers only from what you approve, with human approval for sensitive cases.
      </p>
      {agentsQuery.isPending && <p role="status" className="mt-6 text-sm text-[var(--dim)]">Loading agents…</p>}
      {agentsQuery.isError && (
        <p role="status" className="mt-6 text-sm">Agents did not load. <button type="button" onClick={() => void agentsQuery.refetch()} className="inline-flex min-h-12 items-center px-2 font-semibold text-[var(--accent)] underline">Try again</button></p>
      )}
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {agents.map((a) => (
          <article key={a.id} className="flex min-w-0 flex-col rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
            <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">{a.industry}</p>
            <h3 className="mt-1.5 text-lg font-extrabold leading-snug">{a.name}</h3>
            <p className="mt-1.5 flex-1 text-sm leading-relaxed text-[var(--dim)]">{a.problem}</p>
            <p className="mt-3 font-mono text-xs text-[var(--dim)]">{a.channels} · {a.setup}</p>
            <div className="mt-4 grid gap-2">
              <button type="button" onClick={() => openAgent(a)} className="min-h-12 w-full rounded-xl bg-[var(--teal)] px-4 py-3 text-sm font-semibold text-[var(--on-teal)]">
                Preview agent, Premium $20
              </button>
            </div>
          </article>
        ))}
      </div>
      <AdSlot placement="agents" />
      {selected && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/50 p-0 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={selected.name}
          onClick={closeAgent}>
          <div className="sheet-up h-[100dvh] w-full overflow-y-auto bg-[var(--surface)] p-5 pb-safe sm:mx-auto sm:h-auto sm:max-h-[92dvh] sm:max-w-2xl sm:rounded-3xl sm:p-6"
            onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">{selected.industry}</p>
                <h3 className="mt-1 text-2xl font-extrabold">{selected.name}</h3>
              </div>
              <button type="button" autoFocus aria-label="Close agent details" onClick={closeAgent} className="min-h-12 shrink-0 rounded-xl border border-[var(--border)] px-4 py-2.5 font-semibold">Close</button>
            </div>
            <p className="mt-3 leading-relaxed text-[var(--dim)]">{selected.problem}</p>
            <h4 className="mt-5 font-extrabold">What it does</h4>
            <ul className="mt-2 space-y-1.5 text-sm leading-relaxed">
              {selected.does.map((d) => <li key={d}>✓ {d}</li>)}
            </ul>
            <p className="mt-4 text-sm"><strong>Channels:</strong> {selected.channels}</p>
            <p className="mt-1 text-sm"><strong>Setup:</strong> {selected.setup}, with the Setup Assistant checklist.</p>
            <p className="mt-1 text-sm"><strong>Guardrail:</strong> {selected.guardrail}</p>
            <AgentEvalPack name={selected.name} guardrail={selected.guardrail || "Sensitive cases go to a human; only approved facts are quoted."} />
            <div className="mt-5 rounded-2xl bg-[var(--surface2)] p-4 text-sm leading-relaxed">
              <p className="font-bold">Setup Assistant, step by step</p>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-[var(--dim)]">
                <li>Check this agent fits your job and accounts.</li>
                <li>Connect your channels and calendar or sheet.</li>
                <li>Fill in your prices, hours and rules. Only yours, nothing invented.</li>
                <li>Test with dummy messages, fix errors with Fix Tools.</li>
                <li>Activate, then monitor the first week closely.</li>
              </ol>
              <p className="mt-2 text-[var(--dim)]">A guided checklist in the product, not a live human or chat AI. It runs nothing for you.</p>
            </div>
            <p role="status" className="mt-5 rounded-xl bg-[var(--surface2)] p-4 text-sm font-bold">Free in full. No account needed to use this agent blueprint.</p>
          </div>
        </div>
      )}
    </section>
  );
}

function Findings({ findings }: { findings: Finding[] }) {
  return (
    <ul className="mt-4 space-y-2 text-sm">
      {findings.map((f, i) => (
        <li key={i} className="flex gap-2">
          <span className={`font-bold ${f.level === "error" ? "text-[var(--accent)]" : f.level === "warn" ? "text-[var(--amber)]" : "text-[var(--teal)]"}`}>
            {f.level === "error" ? "✕" : f.level === "warn" ? "!" : "✓"}
          </span>
          <span>{f.text}{f.fix && <span className="block text-[var(--dim)]">{f.fix}</span>}</span>
        </li>
      ))}
    </ul>
  );
}

function FixTools({ goPricing }: { unlocked?: boolean; goPricing: () => void }) {
  const [raw, setRaw] = useState("");
  const [errorText, setErrorText] = useState("");
  const [checkError, setCheckError] = useState("");
  const check = useMutation({
    mutationFn: () => api.analyzeBlueprint({ raw }),
    onSuccess: () => setCheckError(""),
    onError: () => setCheckError("The checker did not go through. Check your connection and try again."),
  });
  const analysis = check.data?.ok ? { findings: check.data.findings as Finding[], cleaned: check.data.cleaned } : null;
  const silent = check.data?.ok ? (check.data.silent as Finding[]) : null;
  const decoded = useMemo(() => {
    if (!errorText.trim()) return null;
    return ERRORS.find((e) => e.match.test(errorText)) ?? null;
  }, [errorText]);
  return (
    <section className="pb-16 pt-6 sm:pt-10">
      <h2 className="text-[28px] font-extrabold leading-tight tracking-tight sm:text-3xl">Fix Tools</h2>
      <p className="mt-2 max-w-2xl leading-relaxed text-[var(--dim)]">
        Our own tools for checking a blueprint before setup, removing secrets from a file you
        need to share, catching silent failures, and decoding API errors in plain English.
        Everything here is free with no login. The checker runs on our server; do not paste real secrets.
      </p>

      <div className="mt-8"><SecretScanner /></div>
      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        {<div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
          <h3 className="text-lg font-extrabold">Blueprint checker and secret cleaner</h3>
          <p className="mt-1 text-sm text-[var(--dim)]">Paste a FlowCheck blueprint JSON. We check steps, connections, empty fields and secret-shaped values.</p>
          <textarea {...FIELDS.analyzeBlueprint.raw} aria-label="Paste blueprint JSON" value={raw} onChange={(e) => setRaw(e.target.value)} rows={10}
            placeholder='{"format":"flowcheck-blueprint", …}'
            className="mt-4 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] p-3 font-mono text-xs outline-none" />
          <button type="button" disabled={!raw.trim() || check.isPending} onClick={() => {
              if (raw.length > 2000000) { setCheckError("That blueprint is too large to check here (over 2,000,000 characters). Split it or remove embedded data, then try again."); return; }
              check.mutate();
            }}
            className="mt-4 min-h-12 w-full rounded-xl bg-[var(--teal)] px-4 py-3 font-semibold text-[var(--on-teal)] disabled:opacity-50 sm:w-auto">
            {check.isPending ? "Checking…" : "Check blueprint"}
          </button>
          {checkError && <p role="status" className="mt-3 text-sm font-medium">{checkError}</p>}
          {check.data && !check.data.ok && <p role="status" className="mt-3 text-sm font-medium">{check.data.message}</p>}
          {analysis && <Findings findings={analysis.findings} />}
          {analysis?.cleaned != null && (
            <button type="button" onClick={() => downloadText("blueprint-cleaned.json", analysis.cleaned!)}
              className="mt-4 min-h-12 w-full rounded-xl bg-[var(--accent)] px-4 py-3 font-semibold text-[var(--on-accent)] sm:w-auto">
              Download cleaned copy (secrets removed)
            </button>
          )}
          {silent && (
            <>
              <h4 className="mt-6 font-extrabold">Silent failure check</h4>
              <Findings findings={silent} />
            </>
          )}
        </div>}

        <div className="space-y-6">
          <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
            <h3 className="text-lg font-extrabold">Error decoder</h3>
            <p className="mt-1 text-sm text-[var(--dim)]">Paste the exact error message an app gave you.</p>
            <textarea aria-label="Paste error message" value={errorText} onChange={(e) => setErrorText(e.target.value)} rows={4}
              placeholder="Example: Request failed with status code 429"
              className="mt-4 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] p-3 font-mono text-xs outline-none" />
            {errorText.trim() && (decoded ? (
              <div className="mt-4 rounded-2xl bg-[var(--surface2)] p-4 text-sm leading-relaxed">
                <p className="font-extrabold">{decoded.title}</p>
                <p className="mt-1">{decoded.plain}</p>
                <p className="mt-2"><strong>Fix:</strong> {decoded.fix}</p>
              </div>
            ) : (
              <p role="status" className="mt-4 text-sm">No match yet. Copy the full error including any status code number, and try again.</p>
            ))}
            <ul className="mt-4 space-y-1 text-sm text-[var(--dim)]">
              {ERRORS.map((e) => <li key={e.title}><strong className="text-[var(--text)]">{e.title}:</strong> {e.plain}</li>)}
            </ul>
          </div>

          <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
            <h3 className="text-lg font-extrabold">WhatsApp setup checklist</h3>
            <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-[var(--dim)]">
              <li>Use a dedicated business number, not a personal one.</li>
              <li>Outside the 24-hour reply window, only approved template messages may start a chat.</li>
              <li>Phone numbers in full international format, country code first.</li>
              <li>Test with your own number before any customer sees it.</li>
              <li>Keep a human handoff for complaints, refunds and anything sensitive.</li>
            </ol>
            <h3 className="mt-6 text-lg font-extrabold">Token expiry guard</h3>
            <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-[var(--dim)]">
              <li>Note which connected accounts expire quietly: email, calendar, sheets, chat apps.</li>
              <li>Reconnect before expiry, not after a failed run.</li>
              <li>Send yourself a weekly test message so a dead connection is noticed by you first.</li>
            </ol>
            <button type="button" onClick={goPricing} className="mt-5 min-h-12 w-full rounded-xl border border-[var(--border)] px-4 py-3 font-semibold sm:w-auto">Pricing: free standard, Premium $20</button>
          </div>
        </div>
      </div>
    </section>
  );
}

function FreePage({ go }: { go: (v: View) => void }) {
  const included = [
    ["20,000 standard workflows free", "Free in full with downloads. Premium $20 will unlock 10,000 premium workflows and 100 flagship templates; payment method coming shortly."],
    ["12 AI agents in Premium", "All 12 agent blueprints are locked in Premium for $20. Payment method coming shortly; no checkout is available yet."],
    ["Builder, Easy and Advanced", "Describe the job in plain words or build step by step on your phone. Drafts autosave in this browser."],
    ["Fix Tools", "Blueprint checker, secret cleaner, silent-failure check and plain-English error decoder."],
    ["Use with any LLM", "MCP, OpenAI, Anthropic, Gemini, REST/OpenAPI and prompt-pack exports for any workflow, plus free-model creation and paste-from-any-LLM import."],
    ["My Flows on this device", "Save workflows locally with export and import. No account, nothing trapped."],
  ];
  return (
    <section className="pb-16 pt-6 sm:pt-10">
      <h2 className="text-[28px] font-extrabold leading-tight tracking-tight sm:text-3xl">20,000 workflows free. Premium $20 coming shortly.</h2>
      <p className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 leading-relaxed"><strong>FlowCheck software is available for sale / commercial license.</strong> Contact owner Abdul Wali Qureshi through <button type="button" onClick={() => go("support")} className="font-semibold underline underline-offset-2">Support</button>. The hosted website remains free to use for your own workflows.</p>
      <p className="mt-3 max-w-3xl leading-relaxed text-[var(--dim)]">
        People can come and use 20,000 standard workflows free, build and download their own workflows without creating an account. Premium is $20 and will unlock 10,000 premium workflows, 100 flagship templates and all 12 AI agents. Payment method will be added shortly; there is no checkout yet and no payment can be taken today. Clearly labelled advertising also supports the free website: ads never appear inside the builder, never disguise themselves as download buttons, and ad cookies load only with your consent.
      </p>
      <div className="mt-6 grid gap-2.5 sm:flex sm:flex-wrap">
        <button type="button" onClick={() => go("builder")} className="min-h-12 rounded-xl bg-[var(--teal)] px-5 py-3.5 font-semibold text-[var(--on-teal)]">Create your workflow free</button>
        <button type="button" onClick={() => go("library")} className="min-h-12 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-3.5 font-semibold">Browse all 30,100 workflows</button>
        <button type="button" onClick={() => go("agents")} className="min-h-12 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-3.5 font-semibold">See the 12 Premium agents</button>
      </div>
      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {included.map(([title, text]) => (
          <div key={title} className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--teal)]">Free standard / Premium $20</p>
            <h3 className="mt-1.5 text-lg font-extrabold">{title}</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{text}</p>
          </div>
        ))}
      </div>
      <AdSlot placement="blog" />
      <div className="mt-6 max-w-3xl rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
        <h3 className="text-lg font-extrabold">How the ads work, honestly</h3>
        <ul className="mt-3 space-y-2 text-sm leading-relaxed text-[var(--dim)]">
          <li><strong className="text-[var(--text)]">Labelled:</strong> every ad slot says “Advertisement”. Nothing paid is disguised as a workflow, download or recommendation.</li>
          <li><strong className="text-[var(--text)]">Consent first:</strong> when real ads are connected, Google AdSense cookies load only after you accept. Rejecting keeps everything free and loads no ad script. Change your choice any time with “Ad choices” in the footer.</li>
          <li><strong className="text-[var(--text)]">Not in the builder:</strong> no ads on the builder canvas, in downloads, or between you and a button you meant to tap.</li>
          <li><strong className="text-[var(--text)]">Your costs:</strong> Standard workflows are $0; Premium is $20 when payment is added shortly. Message or AI usage from accounts you connect (WhatsApp, email, your own LLM key) is billed by those providers, and you see those accounts directly.</li>
          <li><strong className="text-[var(--text)]">Fair use:</strong> rate limits protect the free service from abuse and scraping. Premium content is locked until the $20 payment method is added shortly.</li>
        </ul>
      </div>
      <DoesDoesNot />
      <RetentionSection />
      <UpdatesForm />
      <OwnerMetrics />
    </section>
  );
}

function LegalPage({ kind, goPricing, goHelp, supportEmail }: { kind: "terms" | "privacy" | "refund" | "acceptable-use" | "support"; goPricing: () => void; goHelp: () => void; supportEmail: string }) {
  const pages: Record<string, { title: string; lines: string[] }> = {
    terms: { title: "Terms of service", lines: [
      "FlowCheck has 20,000 standard workflows free with no login. Premium workflows and agents are $20, with payment method coming shortly. It provides the original blueprint library and a hosted automation engine design in one product (My Flows), plus agent blueprints, a builder, Fix Tools and a Setup Assistant. Mock connections are labelled pretend; live sending requires your own app accounts connected. Human approval is required before customer messages, and opt-outs and quiet hours are honoured.",
      "20,000 standard workflows are free with downloads, Fix Tools, the Setup Assistant and LLM exports for free workflows. Premium is $20 and will unlock 10,000 premium workflows, 100 flagship templates and all 12 AI agents. Payment method coming shortly; no checkout is available yet and no payment can be taken on this site today. The site is also supported by clearly labelled advertising.",
      "Saved workflows live in your browser unless you export them. Clearing browser data removes them, so export anything important. Message or AI usage from accounts you connect is billed by those providers.",
      "Keep credentials and API keys out of blueprint files. Get consent before messaging customers and follow the acceptable use policy.",
      "Ownership and paid license: FlowCheck code, content, design, workflow library and brand belong to Abdul Wali Qureshi. All rights reserved. Using this free hosted website lets you make and use your own workflows; it does not give you ownership of FlowCheck. Any company, industry, commercial, hosting, redistribution, resale or white-label use of the FlowCheck software requires a paid written license from Abdul Wali Qureshi first.",
    ] },
    privacy: { title: "Privacy policy", lines: [
      "No account is needed to use FlowCheck. Builder drafts, saved workflows, checklist state and your ad-consent choice are stored in your browser on your device. If you send a support ticket or join the optional updates list, we store the email and message you sent. Privacy-light usage counts use a random anonymous browser id and short labels only, never message content or credentials.",
      "Advertising: when real ads are connected, Google AdSense may set cookies to show and measure ads, but only after you accept in the consent banner. If you reject, no ad script loads. You can change your choice any time with “Ad choices” in the footer. Ads are always labelled “Advertisement” and never appear inside the builder. We do not sell personal data.",
      "Optional Gemini AI helper: off by default and server-side only. If you opt in, redacted text may be sent to Google's free-tier Gemini API. Google may use free-tier content to improve its products and human reviewers may read it, so do not send sensitive customer information. Secrets are always removed, personal details are removed by default, credentials are never sent, and built-in rules answer when Gemini is off or unavailable.",
      "Blueprints you check with Fix Tools are sent to the server to return findings and are not stored as account content; the secret scanner runs in your browser. Do not paste real secrets anywhere.",
    ] },
    refund: { title: "No payments", lines: [
      "Premium is $20, but the payment method will be added shortly. No checkout is available yet, no card details are taken, and no payment can be made today, so there is nothing to refund or cancel yet.",
      "The site is supported by clearly labelled advertising. The only costs you may ever see are from providers you connect yourself, such as WhatsApp, email or your own LLM API key, billed by them directly.",
      "If any page ever asks you to pay for FlowCheck access, it is not us. Tell us through Support so we can warn others.",
    ] },
    "acceptable-use": { title: "Acceptable use", lines: [
      "Use FlowCheck only for lawful business automation with consent. No spam or messages to people who opted out. No impersonation or deceptive content.",
      "Never put passwords, card numbers or API keys into blueprint files or agent prompts. Do not scrape the library in bulk, hammer the free service, or republish the library as your own product.",
      "Agent blueprints must not give medical, legal or financial advice without a qualified human. Follow the terms of every app you connect. Never click ads on this site to “support” it: invalid ad clicks break advertiser rules and can get the site banned from advertising.",
    ] },
    support: { title: "Support", lines: [
      supportEmail
        ? `Email ${supportEmail} and we reply within 2 business days. You can also send a support ticket in Help.`
        : "No support mailbox is configured yet, so no address is invented here. Send a support ticket in Help instead: tickets are stored until a mailbox is connected.",
      "Setup help is built in and free: every workflow carries its own agent blueprint and checklist, plus the step-by-step Setup Assistant and Fix Tools. No login is needed for any of it.",
      "Never send passwords, card numbers or API keys to support.",
    ] },
  };
  const page = pages[kind]!;
  return (
    <section className="mx-auto max-w-3xl pb-16 pt-6 sm:pt-10">
      <h2 className="text-[28px] font-extrabold leading-tight tracking-tight sm:text-3xl">{page.title}</h2>
      {page.lines.map((line) => (
        <p key={line.slice(0, 32)} className="mt-4 leading-relaxed text-[var(--dim)]">{line}</p>
      ))}
      {kind === "privacy" && (
        <p className="mt-6"><AdChoicesButton /></p>
      )}
      {kind === "support" && !supportEmail && (
        <button type="button" onClick={goHelp} className="mt-6 min-h-12 w-full rounded-xl bg-[var(--teal)] px-5 py-3.5 font-semibold text-[var(--on-teal)] sm:w-auto">Send a support ticket in Help</button>
      )}
      {kind === "support" && supportEmail && (
        <a href={`mailto:${supportEmail}`} className="mt-6 flex min-h-12 w-full items-center justify-center rounded-xl bg-[var(--teal)] px-5 py-3.5 font-semibold text-[var(--on-teal)] sm:w-auto">Email {supportEmail}</a>
      )}
      <button type="button" onClick={goPricing} className="mt-6 min-h-12 w-full rounded-xl bg-[var(--accent)] px-5 py-3.5 font-semibold text-[var(--on-accent)] sm:w-auto">Why FlowCheck is free</button>
    </section>
  );
}
