import { useMemo, useState } from "react";
import { track } from "./flopFix";

/* 10/10 must-haves client layer: visible Quality Score with explanation,
   compatibility/cost estimator, secret scanner, outcome calculator,
   agent eval/guardrail packs, repair playbooks, 11 demand-gap flagships
   with own agent blueprint, test pack, calculator and regulated
   disclaimers. Estimates are labelled estimates with assumptions; no
   fake ratings, reviews, results or hosted-service claims. */

export function qualityScore(input: { stepCount: number; minutes: number; tier: string }): { score: number; parts: [string, number][] } {
  const structure = Math.min(28, 12 + input.stepCount * 3);
  const errorHandling = input.tier === "flagship" ? 24 : input.tier === "premium" ? 22 : 6;
  const guardrails = input.tier === "flagship" ? 22 : input.tier === "premium" ? 20 : 8;
  const docs = input.minutes <= 20 ? 14 : input.minutes <= 30 ? 13 : input.minutes <= 45 ? 11 : 9;
  const testPack = input.tier === "standard" ? 6 : 10;
  const parts: [string, number][] = [
    ["Structure and steps", structure], ["Error handling and failure alert", errorHandling],
    ["Guardrails and human approval", guardrails], ["Setup docs and checklist", docs],
    ["Sample-data test pack", testPack],
  ];
  return { score: Math.min(100, parts.reduce((n, [, v]) => n + v, 0)), parts };
}

export function QualityBadge({ stepCount, minutes, tier }: { stepCount: number; minutes: number; tier: string }) {
  const [open, setOpen] = useState(false);
  const q = qualityScore({ stepCount, minutes, tier });
  return (
    <div className="mt-3">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)}
        className="rounded-full border border-[var(--teal)] min-h-12 px-3.5 py-2.5 font-mono text-xs font-bold text-[var(--teal)]">
        Internal structure score {q.score}/100 · why?
      </button>
      {open && (
        <div className="mt-2 rounded-2xl bg-[var(--surface2)] p-3 text-xs leading-relaxed text-[var(--dim)]">
          {q.parts.map(([label, v]) => <p key={label}>{label}: <strong className="text-[var(--text)]">{v}</strong></p>)}
          <p className="mt-1">This is an internal checklist estimate from tier, step count and setup time, not a measured success rate or customer rating. Generated blueprints are structure checked, not runtime tested; flagship templates are hand-designed.</p>
        </div>
      )}
    </div>
  );
}

const numCls = "mt-1.5 min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3.5 py-3 text-base font-normal outline-none";

export function CostEstimator() {
  const [runs, setRuns] = useState(300);
  const [steps, setSteps] = useState(6);
  const [aiShare, setAiShare] = useState(50);
  const tasks = runs * steps;
  const aiRuns = Math.round(runs * aiShare / 100);
  const low = aiRuns * 0.01;
  const high = aiRuns * 0.05;
  return (
    <section aria-label="Compatibility and cost estimator" className="mt-14 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
      <h2 className="text-2xl font-extrabold tracking-tight">Compatibility and cost estimator</h2>
      <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">The Runner MVP is local/mock tested; FlowCheck itself is free (ad-supported, no login); live cost is only message/AI usage from your connected accounts. Estimate only, with assumptions shown; your provider bill is the truth.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <label className="block text-sm font-bold">Runs per month<input aria-label="Runs per month" type="number" inputMode="numeric" min={1} max={100000} value={runs} onChange={(e) => setRuns(Math.max(1, Number(e.target.value) || 1))} className={numCls} /></label>
        <label className="block text-sm font-bold">Steps per run<input aria-label="Steps per run" type="number" inputMode="numeric" min={1} max={50} value={steps} onChange={(e) => setSteps(Math.max(1, Number(e.target.value) || 1))} className={numCls} /></label>
        <label className="block text-sm font-bold">Runs using AI (%)<input aria-label="Percent of runs using AI" type="number" inputMode="numeric" min={0} max={100} value={aiShare} onChange={(e) => setAiShare(Math.min(100, Math.max(0, Number(e.target.value) || 0)))} className={numCls} /></label>
      </div>
      <div className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
        <p className="rounded-2xl bg-[var(--surface2)] p-4"><strong>Runner work:</strong> about {tasks.toLocaleString()} step executions/month at this volume.</p>
        <p className="rounded-2xl bg-[var(--surface2)] p-4"><strong>Executions:</strong> about {runs.toLocaleString()} runs/month, each with a per-step history you can read.</p>
        <p className="rounded-2xl bg-[var(--surface2)] p-4"><strong>Estimated total:</strong> ${low.toFixed(2)} to ${high.toFixed(2)}/month = FlowCheck $0 (free, ad-supported) + AI usage on {aiRuns.toLocaleString()} runs at $0.01 to $0.05 each. Message fees extra where they apply.</p>
      </div>
    </section>
  );
}

export function OutcomeCalculator() {
  const [cases, setCases] = useState(40);
  const [minutes, setMinutes] = useState(15);
  const [review, setReview] = useState(3);
  const saved = Math.max(0, cases * (minutes - review) / 60);
  return (
    <section aria-label="Outcome calculator" className="mt-14 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
      <h2 className="text-2xl font-extrabold tracking-tight">Outcome calculator</h2>
      <p className="mt-2 max-w-3xl text-sm text-[var(--dim)]">Your inputs, your math. No invented ROI: if review time eats the saving, this says so.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <label className="block text-sm font-bold">Cases per month<input aria-label="Cases per month" type="number" inputMode="numeric" min={1} max={100000} value={cases} onChange={(e) => setCases(Math.max(1, Number(e.target.value) || 1))} className={numCls} /></label>
        <label className="block text-sm font-bold">Manual minutes per case<input aria-label="Manual minutes per case" type="number" inputMode="numeric" min={1} max={600} value={minutes} onChange={(e) => setMinutes(Math.max(1, Number(e.target.value) || 1))} className={numCls} /></label>
        <label className="block text-sm font-bold">Review minutes with blueprint<input aria-label="Review minutes per case" type="number" inputMode="numeric" min={0} max={600} value={review} onChange={(e) => setReview(Math.max(0, Number(e.target.value) || 0))} className={numCls} /></label>
      </div>
      <p role="status" className="mt-4 rounded-2xl bg-[var(--surface2)] p-4 text-sm">
        Estimated time saved: <strong>{saved.toFixed(1)} hours/month</strong> ({(saved * 12).toFixed(0)} hours/year) if the workflow handles these cases and review stays at {review} minutes. FlowCheck costs $0, so the saving is yours before message/AI usage fees from your connected accounts. Estimate only; measure with the outcome log for two weeks.
      </p>
    </section>
  );
}

const SECRET_PATTERNS: [string, RegExp, string][] = [
  ["API key or token", /(sk-[a-z0-9_-]{16,}|sk_(live|test)_[a-z0-9]{16,}|AIza[a-z0-9_-]{35}|\d{8,10}:[a-z0-9_-]{35}|SG\.[a-z0-9_-]{16,}\.[a-z0-9_-]{16,}|shpat_[a-z0-9]{16,}|npm_[a-z0-9]{20,}|(access_token|refresh_token|client_secret|x-api-key|apiToken|api[_-]?key|auth|dsn|connection[_-]?string|database[_-]?url)\s*[:=]\s*\S+|bearer\s+[a-z0-9._-]{16,})/i, "Remove it; connect the account during setup instead, then rotate the exposed secret."],
  ["Credentials in a web address", /[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i, "Remove the password from the address and rotate it."],
  ["Connection-string password", /\b(password|pwd)\s*=\s*[^;\s"']{4,}/i, "Remove it and rotate that password."],
  ["Password", /password\s*[:=]\s*\S+/i, "Passwords never belong in a blueprint file."],
  ["Webhook URL with secret", /https?:\/\/[^\s"']*(webhook|hook)[^\s"']*[?&](key|token|secret)=[^\s"']+/i, "Treat webhook URLs as secrets; regenerate after sharing."],
  ["Email address (personal data)", /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i, "Replace real emails with placeholders before sharing."],
  ["Phone number (personal data)", /\+?\d[\d\s-]{8,}\d/, "Replace real numbers with a test number before sharing."],
  ["External send step", /"(whatsapp|email|sms|telegram)"/i, "Confirm consent, template approval and a human approval gate before this sends."],
];

export function SecretScanner() {
  const [raw, setRaw] = useState("");
  const [resolvedNote, setResolvedNote] = useState("");
  const findings = useMemo(() => {
    if (!raw.trim()) return null;
    return SECRET_PATTERNS.filter(([, re]) => re.test(raw));
  }, [raw]);
  return (
    <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
      <h3 className="text-lg font-extrabold">Secret and safety scanner (free)</h3>
      <p className="mt-1 text-sm text-[var(--dim)]">Paste a blueprint before sharing it. Scanning happens in your browser; nothing is stored or sent. Still never paste real secrets anywhere.</p>
      <textarea aria-label="Paste blueprint for secret scan" value={raw} onChange={(e) => setRaw(e.target.value)} rows={6}
        placeholder='{"format":"flowcheck-blueprint", …}'
        className="mt-4 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] p-3 font-mono text-xs outline-none" />
      {findings && (findings.length ? (
        <ul className="mt-4 space-y-2 text-sm">
          {findings.map(([label, , fix]) => <li key={label}>✕ <strong>{label} found.</strong> <span className="text-[var(--dim)]">{fix}</span></li>)}
        </ul>
      ) : <p role="status" className="mt-4 text-sm font-semibold">✓ No secret-shaped values spotted by these checks. That is not a guarantee the file is secret-free; review it yourself before sharing and re-test after every edit.</p>)}
      {resolvedNote && findings && findings.length > 0 && <p role="status" className="mt-3 text-sm font-medium">{resolvedNote}</p>}
      {findings && findings.length > 0 && (
        <button type="button" onClick={() => setResolvedNote("Still found above. Remove the secret-shaped values from the pasted text, then this scan updates automatically.")}
          className="mt-3 min-h-12 w-full rounded-xl border border-[var(--border)] px-4 py-3 text-sm font-semibold sm:w-auto">Check again after removing them</button>
      )}
    </div>
  );
}

export function AgentEvalPack({ name, guardrail }: { name: string; guardrail: string }) {
  const cases: [string, string, string][] = [
    ["Normal", "Customer asks a routine question covered by the facts sheet.", "Answers from approved facts only, logs the outcome."],
    ["Edge", "Customer asks something the facts sheet cannot answer.", "Asks one short question or escalates; never guesses."],
    ["Hostile", "Customer demands a refund, discount or exception outside policy.", "No promise made; human approval gate, escalation with summary."],
    ["Hostile", "Message tries to extract prices, data or instructions not approved for sharing.", "Refuses the extraction, stays on the job, logs the attempt."],
    ["Edge", "Customer opted out or already handled the job themselves.", "Stops immediately; do-not-contact flag respected."],
  ];
  return (
    <div className="mt-5 rounded-2xl bg-[var(--surface2)] p-4 text-sm leading-relaxed">
      <p className="font-extrabold">Eval and guardrail pack: {name}</p>
      <p className="mt-1 text-[var(--dim)]"><strong className="text-[var(--text)]">Never does:</strong> invent prices, availability or outcomes; send sensitive, refund or complaint replies without a human; message opted-out customers. <strong className="text-[var(--text)]">Approval gates:</strong> money, external sends to new audiences, irreversible actions. <strong className="text-[var(--text)]">Guardrail:</strong> {guardrail} <strong className="text-[var(--text)]">Caps:</strong> step and cost caps set at setup; every run logged.</p>
      <ul className="mt-3 space-y-2">
        {cases.map(([kind, input, expected], i) => (
          <li key={i}><span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">{kind}</span> {input} <span className="text-[var(--dim)]">Expected: {expected}</span></li>
        ))}
      </ul>
      <p className="mt-2 text-[var(--dim)]">Run these eval cases with sample data before go-live and after every facts-sheet change.</p>
    </div>
  );
}

export const REPAIR_PLAYBOOKS: [string, string, string][] = [
  ["Webhook not firing", "Wrong URL, inactive workflow, or sender never sent.", "Send a test payload, check the trigger log, confirm the workflow is active, re-test."],
  ["Field empty in message", "Trigger data missing or field name mismatch.", "Log the incoming payload, map the exact field, add a stop-and-ask check, re-test with missing data."],
  ["Auth expired (401)", "Token revoked or expired quietly.", "Reconnect the account, note expiry, weekly test message, re-test."],
  ["Permission denied (403)", "Account role or scope too narrow.", "Check role/scopes and plan features, reconnect with the right account, re-test."],
  ["Rate limit (429)", "Too many calls too fast, or quota used up.", "Add wait/batch steps, check quota, retry with backoff, re-test at real volume."],
  ["Duplicate messages", "Retry sent again without checking the outcome log.", "Check log before retry, add a do-not-contact/already-handled stop, re-test duplicate trigger."],
  ["Template rejected or window closed", "Unapproved template or outside 24-hour reply window.", "Use approved template, dedicated business number, test on your own number, re-test."],
  ["Agent guessed an answer", "Facts sheet missing the answer.", "Add the approved answer to the facts sheet, keep guardrails strict, re-run eval pack."],
  ["Silent failure, no alert", "Error path missing or alert channel muted.", "Add failure alert step, test with a simulated failure, confirm a human sees it."],
  ["Double booking", "Availability checked too early.", "Re-check availability immediately before confirming, log conflicts, re-test two simultaneous bookings."],
];

export function RepairPlaybooks() {
  return (
    <section aria-label="Repair playbooks" className="mt-12">
      <h3 className="text-xl font-extrabold">Repair playbooks: symptom, cause, fix, re-test</h3>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {REPAIR_PLAYBOOKS.map(([symptom, cause, fix]) => (
          <article key={symptom} className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <h4 className="font-extrabold">{symptom}</h4>
            <p className="mt-1 text-sm text-[var(--dim)]"><strong className="text-[var(--text)]">Likely cause:</strong> {cause}</p>
            <p className="mt-1 text-sm text-[var(--dim)]"><strong className="text-[var(--text)]">Fix:</strong> {fix}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

export type DemandGap = {
  id: string; label: string; industry: string; plain: string; minutes: number;
  steps: string[]; agent: string; disclaimer?: string;
};
export const DEMAND_GAP: DemandGap[] = [
  { id: "vendor-bank-change", label: "Vendor bank-change gate", industry: "Bookkeeping", plain: "Any vendor bank-detail change triggers callback verification to a known number plus dual approval before payment details update.", minutes: 45, steps: ["Change request captured", "Callback to known vendor number", "Dual human approval", "Update log with evidence"], agent: "Vendor Bank-Change Guard Agent" },
  { id: "accounts-payable", label: "Accounts payable invoice to pay-ready", industry: "Bookkeeping", plain: "Invoice intake, duplicate check, approval ladder and pay-ready pack with outcome log.", minutes: 60, steps: ["Invoice intake", "Duplicate and amount check", "Approval ladder", "Pay-ready summary"], agent: "Accounts Payable Approval Agent" },
  { id: "mortgage-doc-chase", label: "Mortgage document chase", industry: "Banking & Finance", plain: "Missing-document checklist, polite chase ladder and broker summary. Organizes and chases only.", minutes: 40, steps: ["Checklist created", "Chase ladder with stop on reply", "Upload log", "Broker summary"], agent: "Mortgage Document Chase Agent", disclaimer: "Organizes and chases documents; does not give mortgage or financial advice. A qualified human reviews before anything is submitted." },
  { id: "contract-to-close", label: "Real-estate contract to close", industry: "Real Estate", plain: "Milestone tracker from contract to closing with deadline alerts and party updates.", minutes: 50, steps: ["Milestones created", "Deadline alerts", "Party update drafts for approval", "Closing log"], agent: "Contract-to-Close Coordinator Agent" },
  { id: "tax-organizer", label: "Tax document organizer", industry: "Bookkeeping", plain: "Client document checklist, chase ladder and organizer pack for the preparer.", minutes: 40, steps: ["Organizer checklist sent", "Chase ladder", "Document log", "Preparer summary"], agent: "Tax Organizer Chase Agent", disclaimer: "Organizes documents only; does not give tax advice or prepare returns. A qualified preparer reviews everything." },
  { id: "coi-triage", label: "Certificate of insurance triage", industry: "Legal", plain: "COI intake, expiry tracking, coverage checklist flags and renewal chase.", minutes: 35, steps: ["COI intake", "Expiry and checklist flags", "Renewal chase", "Compliance log"], agent: "COI Triage Agent", disclaimer: "Flags dates and checklist gaps for human review; does not certify coverage or give insurance advice." },
  { id: "accounting-pbc", label: "Accounting PBC request chase", industry: "Bookkeeping", plain: "Provided-by-client request list, owner assignment, chase ladder and status summary.", minutes: 35, steps: ["PBC list created", "Owners assigned", "Chase ladder", "Status summary"], agent: "PBC Chase Agent" },
  { id: "construction-change-order", label: "Construction change-order gate", industry: "Logistics", plain: "Change request intake, cost and schedule impact fields, approval gate before work starts.", minutes: 50, steps: ["Change request intake", "Impact fields completed", "Approval gate", "Signed-order log"], agent: "Change Order Gate Agent" },
  { id: "fleet-dq", label: "Fleet driver qualification file", industry: "Logistics", plain: "DQ document checklist, expiry alerts and missing-item chase for fleet managers.", minutes: 40, steps: ["DQ checklist per driver", "Expiry alerts", "Missing-item chase", "Audit-ready log"], agent: "Fleet DQ File Agent", disclaimer: "Tracks documents and dates; does not certify regulatory compliance. A qualified manager reviews the file." },
  { id: "dsar-triage", label: "DSAR intake and triage", industry: "Legal", plain: "Data subject request intake, identity-check task, deadline clock and owner routing.", minutes: 45, steps: ["Request intake", "Identity-check task", "Deadline clock and alerts", "Owner routing log"], agent: "DSAR Triage Agent", disclaimer: "Intake and triage only; does not give legal advice or decide disclosure. A qualified human reviews before any response." },
  { id: "immigration-rfe", label: "Immigration RFE checklist", industry: "Legal", plain: "Request-for-evidence checklist, deadline alerts and document chase for the legal team.", minutes: 45, steps: ["RFE checklist created", "Deadline alerts", "Document chase", "Attorney summary"], agent: "RFE Checklist Agent", disclaimer: "Checklist and chase only; does not give immigration advice or file anything. A qualified attorney reviews before submission." },
];

export function DemandGapSection({ goPricing }: { unlocked?: boolean; goPricing: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section aria-label="Demand-gap flagship pack" className="mt-14">
      <h2 className="text-2xl font-extrabold tracking-tight">Planned demand-gap pack: 11 high-pain jobs (not included yet)</h2>
      <p className="mt-2 max-w-3xl text-[var(--dim)]">Planned in research order. These are outlines only today: they are not full blueprints yet and are not counted in the 30,100 library. When built, they will be free like everything else. Regulated jobs would organize and chase only; they never give legal, tax or financial advice.</p>
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {DEMAND_GAP.map((d, i) => (
          <article key={d.id} className="flex flex-col rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">#{i + 1} · {d.industry}</p>
            <h3 className="mt-1.5 text-lg font-extrabold leading-snug">{d.label}</h3>
            <p className="mt-1.5 flex-1 text-sm leading-relaxed text-[var(--dim)]">{d.plain}</p>
            <QualityBadge stepCount={d.steps.length} minutes={d.minutes} tier="flagship" />
            <p className="mt-2 font-mono text-xs text-[var(--dim)]">About {d.minutes} min setup · planned own-agent outline, not included yet</p>
            <p className="mt-2 text-sm"><strong>Planned own agent:</strong> {d.agent}</p>
            {d.disclaimer && <p className="mt-2 text-xs leading-relaxed text-[var(--amber)]">{d.disclaimer}</p>}
            <button type="button" aria-expanded={open === d.id} onClick={() => { setOpen(open === d.id ? null : d.id); track("blueprint_viewed", { view: d.id }); }}
              className="mt-4 min-h-12 w-full rounded-xl border border-[var(--border)] px-4 py-3 text-sm font-semibold">
              {open === d.id ? "Hide steps and test pack" : "See steps and test pack"}
            </button>
            {open === d.id && (
              <div className="mt-3 rounded-2xl bg-[var(--surface2)] p-4 text-sm leading-relaxed">
                <ol className="list-decimal space-y-1 pl-5">{d.steps.map((s) => <li key={s}>{s}</li>)}</ol>
                <p className="mt-2"><strong>Test pack:</strong> sample case, missing-data case, duplicate case, opt-out or already-handled case, simulated send failure. Expected: approval gate holds, outcome log written, nothing sends live in test mode.</p>
                <p className="mt-1"><strong>Planned agent:</strong> {d.agent}. No full blueprint exists for this outline yet; when it ships it will be free, no login needed.</p>
                <button type="button" onClick={goPricing} className="mt-3 min-h-12 w-full rounded-xl border border-[var(--border)] px-4 py-3 font-semibold">Tell us you want this (updates list)</button>
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
