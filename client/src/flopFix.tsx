import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api } from "./api";

const FIELDS = actionFields<typeof Actions>();
import { ERRORS, INDUSTRIES } from "./own";
import { downloadText } from "./clipboard";

/* Client pieces: honest promise, demo journey, activation checklist +
   sample-data test, locally saved workflows, help center, support
   tickets, status/known limits, monthly drops, owner metrics. The
   product is free with no login and no subscription, supported by
   labelled advertising. No fake users, reviews, results or counters. */

export function anonId(): string {
  try {
    let id = localStorage.getItem("flowcheck-anon");
    if (!id) { id = Math.random().toString(36).slice(2, 12); localStorage.setItem("flowcheck-anon", id); }
    return id;
  } catch { return "anon"; }
}
export function track(name: string, extra: { view?: string; tier?: string; industry?: string; plan?: string } = {}): void {
  void api.trackEvent({ name: name as never, anonId: anonId(), ...extra }).catch(() => undefined);
}

export const DOES = [
  "Original workflow blueprints and agent blueprints: prompt, tools, memory, decision rules, approval points, guardrails, demo.",
  "Step-by-step Setup Assistant: connect your accounts, approve facts and wording, test with sample data, fix errors, activate.",
  "Fix Tools, free for everyone: blueprint checker, secret cleaner, silent-failure check and a plain-English error decoder.",
];
export const DOES_NOT = [
  "Does not claim live running yet: the Runner is local/mock tested with sample data, and live sending with real accounts is untested. Nothing sends for real until you connect your own accounts in production, pass a sample test and switch it on; FlowCheck never asks for passwords or keys on this page.",
  "Is not a phone service. You connect your channels and numbers in production; sensitive replies wait for your approval.",
  "Never invents your prices, availability or policies, and never promises revenue, ratings or results.",
];

export function DoesDoesNot() {
  return (
    <section aria-label="What FlowCheck does and does not do" className="mt-14">
      <h2 className="text-2xl font-extrabold tracking-tight">What FlowCheck does, and what it does not do</h2>
      <p className="mt-2 max-w-3xl text-[var(--dim)]">Honest promise first: describe the job, FlowCheck builds it and tests it with pretend (mock) connections, and tells you plainly if a test breaks. Live running with real accounts is not tested yet; nothing sends for real until you connect your own accounts in production, pass a sample test and switch it on. Every workflow is a FlowCheck original; nothing is copied and nobody else is credited because nobody else wrote it.</p>
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h3 className="font-extrabold text-[var(--teal)]">FlowCheck does</h3>
          <ul className="mt-2 space-y-2 text-sm leading-relaxed">{DOES.map((d) => <li key={d}>✓ {d}</li>)}</ul>
        </div>
        <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h3 className="font-extrabold text-[var(--accent)]">FlowCheck does not</h3>
          <ul className="mt-2 space-y-2 text-sm leading-relaxed">{DOES_NOT.map((d) => <li key={d}>✕ {d}</li>)}</ul>
        </div>
      </div>
    </section>
  );
}

export function DemoJourney({ go }: { go: (v: string) => void }) {
  const steps = [
    ["1. Describe the problem", "Plain English: who, what slips, which channel. Free matching shows flagship, premium and normal options."],
    ["2. Open the draft", "Steps, fields and its own agent, already structured. Edit wording to sound like your team."],
    ["3. Test with sample data", "Run the sample-data test below. Read every output before any real customer sees anything."],
    ["4. Connect and activate", "Connect your own accounts, confirm consent and templates, activate for a small group first."],
    ["5. Success checks", "Day 2: did it fire? Day 7: replies versus the manual week. Day 30: minutes saved and next workflow."],
  ];
  return (
    <section aria-label="Demo journey" className="mt-14">
      <h2 className="text-2xl font-extrabold tracking-tight">Demo journey: problem to first successful test</h2>
      <p className="mt-2 max-w-3xl text-[var(--dim)]">This is the real product path, not a staged demo with invented customers. No testimonials yet: only real words from real users will ever be quoted.</p>
      <ol className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {steps.map(([t, d]) => (
          <li key={t} className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="font-extrabold">{t}</p><p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{d}</p>
          </li>
        ))}
      </ol>
      <div className="mt-5 grid gap-2.5 sm:flex sm:flex-wrap sm:gap-3">
        <button type="button" onClick={() => go("builder")} className="min-h-12 w-full rounded-xl bg-[var(--teal)] px-5 py-3.5 font-semibold text-[var(--on-teal)] sm:w-auto">Try the free builder</button>
        <button type="button" onClick={() => go("help")} className="min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-3.5 font-semibold sm:w-auto">Help center and known limits</button>
      </div>
    </section>
  );
}

const ACTIVATION = [
  "Pick one workflow for one repeated job",
  "Approve facts and wording (prices, hours, policies)",
  "Run the sample-data test and read every output",
  "Connect your own accounts (credentials stay there, never in the file)",
  "Confirm customer consent and message template approval",
  "Activate for a small group and watch the outcome log",
  "Day 7 success check: replies versus the manual week",
];

export function ActivationChecklist({ go }: { go: (v: string) => void }) {
  const [done, setDone] = useState<boolean[]>(() => {
    try { const v = JSON.parse(localStorage.getItem("flowcheck-activation") ?? "[]") as unknown; return Array.isArray(v) ? v.map(Boolean) : []; } catch { return []; }
  });
  useEffect(() => { try { localStorage.setItem("flowcheck-activation", JSON.stringify(done)); } catch { /* full */ } }, [done]);
  const count = ACTIVATION.filter((_, i) => done[i]).length;
  const pct = Math.round((count / ACTIVATION.length) * 100);
  return (
    <section aria-label="First success activation checklist" className="mt-14 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-2xl font-extrabold tracking-tight">First-success checklist</h2>
        <p className="font-mono text-sm text-[var(--dim)]">{count}/{ACTIVATION.length} · {pct}%</p>
      </div>
      <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-[var(--surface2)]" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Setup progress">
        <div className="h-full bg-[var(--teal)] transition-all" style={{ width: `${pct}%` }} />
      </div>
      <ol className="mt-4 space-y-2.5">
        {ACTIVATION.map((label, i) => (
          <li key={label}>
            <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-2 py-2 text-sm leading-relaxed">
              <input type="checkbox" aria-label={label} className="h-6 w-6 shrink-0" checked={Boolean(done[i])}
                onChange={(e) => {
                  const next = [...done]; next[i] = e.target.checked; setDone(next);
                  if (e.target.checked) track("activation_checklist_step", { view: `step-${i + 1}` });
                  if (e.target.checked && ACTIVATION.every((_, j) => (j === i ? true : done[j]))) track("activation_confirmed");
                }} />
              <span className={done[i] ? "text-[var(--dim)] line-through" : ""}>{label}</span>
            </label>
          </li>
        ))}
      </ol>
      {pct === 100 && <p role="status" className="mt-4 rounded-2xl bg-[var(--surface2)] p-4 font-semibold">First success confirmed. Keep the outcome log weekly; the day 30 check picks your next workflow.</p>}
      <p className="mt-4 text-sm text-[var(--dim)]">Stuck? <button type="button" onClick={() => go("tools")} className="inline-flex min-h-12 items-center px-1 font-semibold text-[var(--accent)] underline">Fix Tools and error decoder</button> or the <button type="button" onClick={() => go("help")} className="inline-flex min-h-12 items-center px-1 font-semibold text-[var(--accent)] underline">help center</button> with support templates.</p>
    </section>
  );
}

export function SampleTest({ title, stepNames }: { title: string; stepNames: string[] }) {
  const [ran, setRan] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const sample = ["Sample Customer (dummy data)", "sample@example.com", "+1 555 010 2030 (test number)"];
  return (
    <div className="mt-4 rounded-2xl bg-[var(--surface2)] p-4 text-sm leading-relaxed">
      <p className="font-extrabold">Sample-data test mode</p>
      <p className="mt-1 text-[var(--dim)]">Walk-through checklist for {title} with dummy data only: {sample.join(" · ")}. Nothing is sent and no account is touched.</p>
      {!ran ? (
        <button type="button" onClick={() => setRan(true)}
          className="mt-3 min-h-12 w-full rounded-xl bg-[var(--teal)] px-4 py-3 font-semibold text-[var(--on-teal)] sm:w-auto">Walk through sample-data checklist</button>
      ) : (
        <>
          <ol className="mt-3 space-y-1.5">
            {(stepNames.length ? stepNames : ["Trigger fires with sample data", "Agent drafts from approved facts", "Human approval check", "Outcome log row written"]).map((s, i) => (
              <li key={`${s}-${i}`}>Step {i + 1}: {s} <span className="text-[var(--dim)]">(check this output yourself in setup; nothing ran here)</span></li>
            ))}
          </ol>
          <label className="mt-3 flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-2 py-2">
            <input type="checkbox" aria-label="Confirm first successful test" className="h-6 w-6 shrink-0" checked={confirmed}
              onChange={(e) => { setConfirmed(e.target.checked); if (e.target.checked) { track("activation_test_passed", { view: "sample-test" }); track("activation_confirmed", { view: "sample-test" }); } }} />
            <span>I checked every step against the sample customer and the wording sounds like my team.</span>
          </label>
          {confirmed && <p role="status" className="mt-2 font-semibold">Confirmed. Next: connect your own accounts and activate for a small group.</p>}
        </>
      )}
    </div>
  );
}

export type SavedItem = { workflowRef: string; title: string; progress: number; savedAt: string };
export function loadSaved(): SavedItem[] {
  try {
    const v = JSON.parse(localStorage.getItem("flowcheck-saved") ?? "[]") as unknown;
    if (!Array.isArray(v)) return [];
    return v.flatMap((x) => {
      if (!x || typeof x !== "object") return [];
      const i = x as Partial<SavedItem>;
      return typeof i.workflowRef === "string" && typeof i.title === "string"
        ? [{ workflowRef: i.workflowRef.slice(0, 120), title: i.title.slice(0, 200), progress: Math.min(100, Math.max(0, Number(i.progress) || 0)), savedAt: typeof i.savedAt === "string" ? i.savedAt : "" }] : [];
    }).slice(0, 50);
  } catch { return []; }
}
function loadHiddenSaved(): string[] {
  try { const v = JSON.parse(localStorage.getItem("flowcheck-saved-hidden") ?? "[]") as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { return []; }
}
export function SaveButton({ workflowRef, title }: { workflowRef: string; title: string }) {
  const [note, setNote] = useState("");
  return (
    <>
      <button type="button" aria-label={`Save ${title}`} className="min-h-12 w-full rounded-xl border border-[var(--border)] px-4 py-3 text-sm font-semibold"
        onClick={() => {
          const items = loadSaved().filter((i) => i.workflowRef !== workflowRef);
          items.unshift({ workflowRef, title, progress: 0, savedAt: new Date().toISOString() });
          try { localStorage.setItem("flowcheck-saved", JSON.stringify(items.slice(0, 50))); } catch { /* full */ }
          track("workflow_saved", { view: workflowRef });
          setNote("Saved on this device. No account needed.");
        }}>Save workflow</button>
      {note && <p role="status" className="mt-2 w-full text-sm font-medium">{note}</p>}
    </>
  );
}

export function SavedSection({ go }: { go: (v: string) => void }) {
  const [items, setItems] = useState<SavedItem[]>(loadSaved);
  const [hidden, setHidden] = useState<string[]>(loadHiddenSaved);
  const merged = items.filter((i) => !hidden.includes(i.workflowRef));
  if (!merged.length) return null;
  return (
    <section aria-label="Saved workflows" className="mt-8 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
      <h3 className="text-lg font-extrabold">Your saved workflows</h3>
      <p className="mt-1 text-sm text-[var(--dim)]">Saved in this browser, no account needed. Success checks: day 2 did it fire, day 7 replies versus the manual week, day 30 minutes saved.</p>
      <ul className="mt-3 space-y-2 text-sm">
        {merged.map((i) => (
          <li key={i.workflowRef} className="flex flex-col gap-3 rounded-2xl bg-[var(--surface2)] px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <span><strong>{i.title}</strong> <span className="text-[var(--dim)]">· {i.workflowRef} · setup {i.progress}%</span></span>
            <span className="grid grid-cols-2 gap-2 sm:flex">
              <button type="button" onClick={() => go("builder")} className="min-h-12 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 font-semibold">Open builder</button>
              <button type="button" aria-label={`Remove saved ${i.title}`} className="min-h-12 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 font-semibold"
                onClick={() => { const next = items.filter((x) => x.workflowRef !== i.workflowRef); setItems(next); const nextHidden = [...new Set([...hidden, i.workflowRef])]; setHidden(nextHidden); try { localStorage.setItem("flowcheck-saved", JSON.stringify(next)); localStorage.setItem("flowcheck-saved-hidden", JSON.stringify(nextHidden)); } catch { /* full */ } }}>Remove</button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const inputCls = "mt-1.5 min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3.5 py-3 text-base font-normal outline-none";

export function UpdatesForm() {
  const [email, setEmail] = useState(""); const [useCase, setUseCase] = useState("");
  const [industry, setIndustry] = useState(""); const [pain, setPain] = useState("");
  const [willingness] = useState("free_only");
  const [preferredPlan] = useState("free_first");
  const [website, setWebsite] = useState(""); const [note, setNote] = useState("");
  const join = useMutation({
    mutationFn: () => api.submitEntry({
      kind: "waitlist", url: email.trim(), title: "Updates list",
      useCase: useCase.trim() || undefined, industry: industry || undefined,
      pain: pain.trim() || undefined,
      willingness: willingness as never, preferredPlan: preferredPlan as never,
      website: website || undefined,
    }),
    onSuccess: (r) => { setNote(r.message); if (r.ok) setEmail(""); },
    onError: () => setNote("That didn't go through. Try again in a moment."),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setNote("That doesn't look like an email address. Check it and try again."); return; }
    if (useCase.trim().length < 8) { setNote("Tell us the one job you want automated first, in a short sentence."); return; }
    join.mutate();
  };
  return (
    <form onSubmit={submit} className="mt-6 max-w-3xl rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6" noValidate aria-label="Updates list form">
      <h3 className="text-lg font-extrabold">Get FlowCheck updates (optional)</h3>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">FlowCheck is free with no login, so this list is only for news: new flagship drops and major features. Tell us the job you want automated first and it helps choose the monthly drops. No account is created and nothing is charged, ever.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-bold">Email<input {...FIELDS.submitEntry.url} aria-label="Email for FlowCheck updates" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} enterKeyHint="next" placeholder="you@business.com" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} /></label>
        <label className="block text-sm font-bold">Industry
          <select aria-label="Your industry" value={industry} onChange={(e) => setIndustry(e.target.value)} className={inputCls}>
            <option value="">Choose industry</option>{INDUSTRIES.map((i) => <option key={i} value={i}>{i}</option>)}
          </select></label>
        <label className="block text-sm font-bold sm:col-span-2">First job you want automated
          <input {...FIELDS.submitEntry.useCase} aria-label="First job you want automated" placeholder="Example: follow up new leads so none go cold" value={useCase} onChange={(e) => setUseCase(e.target.value)} className={inputCls} /></label>
        <label className="block text-sm font-bold sm:col-span-2">Current tool pain
          <input {...FIELDS.submitEntry.pain} aria-label="Current tool pain" placeholder="Example: templates exist but setup, credentials and errors eat my weekend" value={pain} onChange={(e) => setPain(e.target.value)} className={inputCls} /></label>
      </div>
      <label className="sr-only" aria-hidden="true">Website<input {...FIELDS.submitEntry.website} aria-label="Website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} /></label>
      <button type="submit" disabled={join.isPending} className="mt-4 min-h-14 w-full rounded-xl bg-[var(--accent)] px-5 py-3.5 font-semibold text-[var(--on-accent)] disabled:opacity-50 sm:w-auto">
        {join.isPending ? "Joining…" : "Join updates list"}
      </button>
      {note && <p role="status" className="mt-3 text-sm font-medium">{note}</p>}
    </form>
  );
}

export function RetentionSection() {
  const drops = [
    ["Month 1 after launch", "Lead follow-up pack: missed enquiries, quote follow-up, review requests."],
    ["Month 2 after launch", "No-show pack: reminders, waitlist filling, human approval points."],
    ["Month 3 after launch", "Money chase pack: invoice and receipt workflows with polite ladders."],
    ["Every month after", "Demand-gap pack chosen from support requests and library searches."],
  ];
  return (
    <section aria-label="Monthly flagship drops and success checks" className="mt-14">
      <h2 className="text-2xl font-extrabold tracking-tight">New flagship workflows every month</h2>
      <p className="mt-2 max-w-3xl text-[var(--dim)]">Everything stays free: a monthly flagship drop, success checks and new agent options, supported by clearly labelled ads. Email reminders are prepared but stay off until an email provider is connected; nothing claims to send today.</p>
      <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {drops.map(([t, d]) => (
          <div key={t} className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">{t}</p>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{d}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

export function HelpCenter({ go }: { go: (v: string) => void }) {
  const home = useQuery({ queryKey: ["home"], queryFn: () => api.getHome({}) });
  const supportEmail = home.data?.supportEmail ?? "";
  const [email, setEmail] = useState(""); const [category, setCategory] = useState("setup_stuck");
  const [message, setMessage] = useState(""); const [note, setNote] = useState("");
  const send = useMutation({
    mutationFn: () => api.submitEntry({ kind: "support", url: email.trim(), title: "Support ticket", note: message.trim(), category: category as never }),
    onSuccess: (r) => { setNote(r.message); if (r.ok) setMessage(""); },
    onError: () => setNote("That didn't go through. Try again in a moment."),
  });
  const articles = [
    ["Setup stuck: where do I start?", "One workflow, one job. Approve facts and wording, run the sample-data test, connect accounts, confirm consent and templates, activate small. The first-success checklist on the home page tracks each step."],
    ["WhatsApp template not approved or 24-hour window", "Outside the 24-hour reply window only approved template messages may start a chat. Use a dedicated business number, full international format, and test on your own number first."],
    ["Token or login expired quietly", "Reconnect before expiry, not after a failed run. Send yourself a weekly test message so a dead connection is noticed by you first."],
    ["Agent answered something wrong", "It only quotes your facts sheet. Add the missing answer there, shorten wording, keep guardrails strict, and route sensitive cases to a named human."],
    ["Is FlowCheck really free? Do I need an account?", "Yes, free, and no account: all 30,100 workflows, all 12 agents, the builder, Fix Tools and LLM exports work without login or subscription. The site is supported by clearly labelled advertising; ad cookies load only with your consent, and rejecting them changes nothing about access."],
    ["Is this a hosted AI receptionist?", "No. FlowCheck builds message workflows and tests them with pretend (mock) connections, with your approval on sensitive replies. Live running with real accounts is not tested yet; you connect your channels and numbers in production and switch a flow on only after a sample test. It is not a phone service."],
  ];
  return (
    <section className="pb-16 pt-6 sm:pt-10">
      <h2 className="text-[28px] font-extrabold leading-tight tracking-tight sm:text-3xl">Help center</h2>
      <p className="mt-2 max-w-3xl leading-relaxed text-[var(--dim)]">Top setup errors in plain English. {supportEmail
        ? <>Email <a className="font-semibold underline underline-offset-2" href={`mailto:${supportEmail}`}>{supportEmail}</a> or send a ticket below; replies within 2 business days.</>
        : "No support mailbox is configured yet; send a ticket below and it will be stored until a mailbox is connected."} Never send passwords, card numbers or API keys.</p>
      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        {articles.map(([t, d]) => (
          <article key={t} className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <h3 className="font-extrabold">{t}</h3><p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{d}</p>
          </article>
        ))}
      </div>
      <h3 className="mt-10 text-xl font-extrabold">Error decoder quick reference</h3>
      <ul className="mt-3 space-y-1.5 text-sm text-[var(--dim)]">
        {ERRORS.map((e) => <li key={e.title}><strong className="text-[var(--text)]">{e.title}:</strong> {e.plain} <span>Fix: {e.fix}</span></li>)}
      </ul>
      <button type="button" onClick={() => go("tools")} className="mt-4 min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-3.5 font-semibold sm:w-auto">Open Fix Tools error decoder</button>

      <h3 className="mt-12 text-xl font-extrabold">Status and known limits</h3>
      <ul className="mt-3 max-w-3xl list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-[var(--dim)]">
        <li>Free and ad-supported, no login. Deployment-ready and noindex by default; no domain or indexing until the owner switches them on, and real ads only after an AdSense publisher id is configured.</li>
        <li>Generated blueprints are structure checked, not runtime tested with real accounts. Always test with sample data first.</li>
        <li>Agent blueprints are setup templates, not hosted running agents. Message and AI usage fees from your providers may apply.</li>
        <li>Email sequences are prepared and disabled until an email provider is connected.</li>
        <li>Firefox, Safari and Edge are not yet verified; Chromium is the tested browser.</li>
      </ul>

      <form className="mt-10 max-w-3xl rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6" noValidate aria-label="Support ticket form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setNote("Add a valid email so support can reply."); return; }
          if (message.trim().length < 10) { setNote("Describe the problem in a sentence or two, including the exact error if there is one."); return; }
          send.mutate();
        }}>
        <h3 className="text-lg font-extrabold">Support ticket</h3>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-bold">Email<input {...FIELDS.submitEntry.url} aria-label="Support email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} enterKeyHint="next" placeholder="you@business.com" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} /></label>
          <label className="block text-sm font-bold">Category
            <select aria-label="Support category" value={category} onChange={(e) => setCategory(e.target.value)} className={inputCls}>
              <option value="setup_stuck">Setup stuck</option>
              <option value="error_message">Error message</option>
              <option value="billing_refund">Ads or free access</option>
              <option value="account_login">Saved flows on this device</option>
              <option value="workflow_request">Workflow request</option>
              <option value="other">Other</option>
            </select></label>
        </div>
        <label className="mt-3 block text-sm font-bold">What happened?
          <textarea {...FIELDS.submitEntry.note} aria-label="Support message" rows={4} placeholder="Exact error message, workflow name, and what you already tried. No passwords or API keys." value={message} onChange={(e) => setMessage(e.target.value)} className={inputCls} /></label>
        <button type="submit" disabled={send.isPending} className="mt-4 min-h-14 w-full rounded-xl bg-[var(--accent)] px-5 py-3.5 font-semibold text-[var(--on-accent)] disabled:opacity-50 sm:w-auto">
          {send.isPending ? "Sending…" : "Send support ticket"}
        </button>
        {note && <p role="status" className="mt-3 text-sm font-medium">{note}</p>}
      </form>
    </section>
  );
}

export function OwnerMetrics() {
  const stats = useQuery({ queryKey: ["founding-stats"], queryFn: () => api.foundingStats({}) });
  const metrics = useQuery({ queryKey: ["metrics-summary"], queryFn: () => api.metricsSummary({}) });
  if (!stats.data?.unlocked) return null;
  const rows = (stats.data.rows ?? []) as Record<string, string | null>[];
  const csv = ["email,use_case,industry,pain,willingness,preferred_plan,created_at",
    ...rows.map((r) => [r.email, r.useCase, r.industry, r.pain, r.willingness, r.preferredPlan, r.createdAt]
      .map((v) => { const text = String(v ?? ""); const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text; return `"${safe.replace(/"/g, '""')}"`; }).join(","))].join("\n");
  const tally = (label: string, items: { label: string; n: number }[]) => (
    <div><p className="font-bold">{label}</p>
      <ul className="mt-1 space-y-0.5 text-[var(--dim)]">{items.length ? items.map((i) => <li key={i.label}>{i.label}: {i.n}</li>) : <li>none yet</li>}</ul></div>
  );
  return (
    <section aria-label="Owner founding and metrics" className="mt-6 max-w-3xl rounded-3xl border border-[var(--teal)] bg-[var(--surface)] p-5 sm:p-6">
      <h3 className="text-lg font-extrabold">Owner only: updates list and usage</h3>
      <p className="mt-1 text-sm text-[var(--dim)]">Stored rows only, never shown publicly. The product is free and ad-supported; these numbers track updates-list signups and usage, not sales.</p>
      <p className="mt-3 font-mono text-sm">Updates list total {stats.data.total} · support tickets {stats.data.supportOpen}</p>
      <div className="mt-4 grid gap-4 text-sm sm:grid-cols-3">
        {tally("Willingness", stats.data.byWillingness as { label: string; n: number }[])}
        {tally("Preferred plan", stats.data.byPlan as { label: string; n: number }[])}
        {tally("Industry", stats.data.byIndustry as { label: string; n: number }[])}
      </div>
      {metrics.data?.unlocked && (
        <p className="mt-4 text-sm text-[var(--dim)]">Events: {(metrics.data.events as { name: string; n: number }[]).map((e) => `${e.name} ${e.n}`).join(" · ") || "none yet"}</p>
      )}
      <button type="button" onClick={() => downloadText("updates-list.csv", csv)}
        className="mt-4 min-h-12 w-full rounded-xl border border-[var(--border)] px-4 py-3 font-semibold sm:w-auto">Export updates list CSV</button>
    </section>
  );
}

/* Backwards-compatible alias: older imports named the founding form. */
export const FoundingForm = UpdatesForm;
