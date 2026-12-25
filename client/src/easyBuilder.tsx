import { useEffect, useMemo, useRef, useState } from "react";
import {
  EASY_EXAMPLES, EASY_GOALS, draftConnections, draftFromExample, draftFromGoal, draftFromProblem,
  easyProblems, ensureEasySafety, friendlyFieldLabel, newStep, paletteByKind, plainStepLabel,
  safetyChecklist, stepIcon, type BuilderDraft, type BuilderStep,
} from "./builderLogic";
import { RunnerPanel } from "./runner";

/* Easy Mode: the default builder for non-developers. One question per
   screen, goal-first, plain-English step names, safe defaults already
   on (approval, failure alert, permission wording, no double sends,
   sample test first). Technical words live in Advanced mode only. */

type Props = {
  draft: BuilderDraft;
  setDraft: (updater: (d: BuilderDraft) => BuilderDraft) => void;
  replaceDraft: (d: BuilderDraft) => void;
  snapshot: () => void;
  undo: () => void;
  canUndo: boolean;
  savedAt: string;
  setToast: (t: string) => void;
  download: () => void;
  copy: () => void;
  share: () => void;
  goFixTools: () => void;
  goAdvanced: () => void;
};

const SCREENS = [
  { question: "What should happen?", help: "Pick the job you want done. We build the steps for you, and you can change every word after. Example: a gym picks “Get more bookings” and trial members get a friendly reminder the day before." },
  { question: "When should it start?", help: "This is the moment your workflow wakes up. “Every morning” suits reminders and reports. “When a new enquiry arrives” suits fast replies. You set the exact time during setup." },
  { question: "Who gets the message?", help: "Tell us which people this is for. During setup you connect the list they live in, like your bookings or a spreadsheet. Only people who gave you permission to message them should ever be on the list." },
  { question: "What should the message say?", help: "Write it like you would talk to a customer. Where you see a name in curly brackets, each customer's own name goes there when it sends. Short and friendly beats long and formal." },
  { question: "What if there is no reply?", help: "One gentle nudge is polite. More than that feels like chasing. The nudge only goes to people who did not reply, and it stops after that." },
  { question: "Should you approve before it sends?", help: "With approval on, you see every message first and tap yes or no. It is the safest way to start. You can turn it off later once you trust the wording." },
  { question: "Try it with a sample customer", help: "This is a pretend run with a sample customer called Sam. Nothing real sends. Read the message as if you were Sam, then check what happens if Sam does not reply, or if sending fails." },
  { question: "You are done", help: "Download your workflow plan, then follow the setup steps: connect your account, send a test to yourself, and only then turn it on for real customers." },
] as const;

const chip = (active: boolean) =>
  `min-h-12 rounded-2xl border px-4 py-3 text-left font-semibold ${active ? "border-[var(--teal)] bg-[var(--teal)] text-[var(--on-teal)]" : "border-[var(--border)] bg-[var(--surface)]"}`;

export function EasyBuilder(p: Props) {
  const { draft } = p;
  const [screen, setScreen] = useState(0);
  const [ownWords, setOwnWords] = useState("");
  const [testDone, setTestDone] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  /* Each new question starts at its top, not wherever the last
     question's Next button happened to be on screen. */
  const firstScreen = useRef(true);
  useEffect(() => {
    if (firstScreen.current) { firstScreen.current = false; return; }
    document.getElementById("easy-wizard")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [screen]);

  const problems = useMemo(() => easyProblems(draft), [draft]);
  const safety = useMemo(() => safetyChecklist(draft, testDone), [draft, testDone]);
  const sends = draft.steps.filter((s) => s.kind === "whatsapp" || s.kind === "email");
  const firstSend = sends[0];
  const followUpSend = sends[1];
  const waitStep = draft.steps.find((s) => s.kind === "wait");
  const approvalOn = draft.steps.some((s) => s.kind === "approval");
  const channel = firstSend?.kind === "email" ? "email" : "whatsapp";
  const messageText = firstSend ? (firstSend.fields.textBody ?? firstSend.fields.text ?? "") : "";
  const editingIndex = draft.steps.findIndex((s) => s.id === editingId);
  const editingStep = editingIndex >= 0 ? draft.steps[editingIndex] : undefined;

  const updateStep = (id: string, patch: Partial<BuilderStep>) =>
    p.setDraft((d) => ({ ...d, steps: d.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));
  const scrollToFlow = () =>
    window.setTimeout(() => document.getElementById("easy-flow")?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);

  function pickGoal(id: string, label: string) {
    p.snapshot();
    p.replaceDraft(draftFromGoal(id));
    setTestDone(false);
    p.setToast(`Built for you: ${label}. Answer the next questions to make it yours.`);
    setScreen(1);
  }
  function pickExample(id: string, label: string) {
    p.snapshot();
    p.replaceDraft(draftFromExample(id));
    setTestDone(false);
    p.setToast(`Example loaded: ${label}. Change the words to match your business.`);
    setScreen(1);
  }
  function buildFromOwnWords() {
    if (!ownWords.trim()) { p.setToast("Tell us the job in plain words first, like: remind my patients about appointments."); return; }
    p.snapshot();
    p.replaceDraft(ensureEasySafety(draftFromProblem(ownWords)));
    setTestDone(false);
    p.setToast("Built from your words, with approval and safety steps added. Check each question next.");
    setScreen(1);
  }

  /* --- Wizard answers edit the draft directly --- */
  function setStart(kind: "schedule" | "webhook" | "manual", note?: string) {
    p.snapshot();
    p.setDraft((d) => {
      const first = d.steps[0];
      const name = kind === "schedule" ? `When this happens: ${note === "Every Monday at 9am" ? "every Monday morning" : "every morning"}`
        : kind === "webhook" ? "When this happens: a new enquiry or booking arrives"
        : "When this happens: I press a button";
      const fields: Record<string, string> = kind === "schedule" ? { scheduleNote: note ?? "Every day at 9am" }
        : kind === "webhook" ? { path: first?.kind === "webhook" ? (first.fields.path ?? "new-enquiry") : "new-enquiry" } : {};
      const start: BuilderStep = { id: first && paletteByKind(first.kind).isTrigger ? first.id : `easy-start-${Date.now()}`, kind, name, fields };
      const rest = first && paletteByKind(first.kind).isTrigger ? d.steps.slice(1) : d.steps;
      return { ...d, steps: [start, ...rest] };
    });
  }
  function setWho(note: string) {
    p.snapshot();
    p.setDraft((d) => {
      const existing = d.steps.find((s) => s.kind === "fetch");
      if (existing)
        return { ...d, steps: d.steps.map((s) => (s.id === existing.id ? { ...s, fields: { ...s.fields, sourceNote: note } } : s)) };
      const at = d.steps[0] && paletteByKind(d.steps[0].kind).isTrigger ? 1 : 0;
      const step: BuilderStep = { id: `easy-who-${Date.now()}`, kind: "fetch", name: "Get customer list", fields: { sourceNote: note } };
      return { ...d, steps: [...d.steps.slice(0, at), step, ...d.steps.slice(at)] };
    });
  }
  function setChannel(next: "whatsapp" | "email") {
    if (!firstSend || firstSend.kind === next) return;
    p.snapshot();
    p.setDraft((d) => ({
      ...d,
      steps: d.steps.map((s) => {
        if (s.kind !== "whatsapp" && s.kind !== "email") return s;
        const text = s.fields.textBody ?? s.fields.text ?? "";
        const isNudge = /no reply|nudge/i.test(s.name);
        return next === "whatsapp"
          ? { ...s, kind: "whatsapp", name: isNudge ? s.name : "Send WhatsApp message", fields: { recipientPhoneNumber: "{{customer_phone}}", textBody: text } }
          : { ...s, kind: "email", name: isNudge ? s.name : "Send email", fields: { fromEmail: "{{business_email}}", toEmail: "{{customer_email}}", subject: s.fields.subject ?? "Hello", text } };
      }),
    }));
  }
  function setMessage(text: string) {
    if (!firstSend) return;
    updateStep(firstSend.id, { fields: { ...firstSend.fields, [firstSend.kind === "whatsapp" ? "textBody" : "text"]: text } });
  }
  function setFollowUp(on: boolean, hours = 48) {
    p.snapshot();
    p.setDraft((d) => {
      let steps = d.steps.filter((s) => s.kind !== "wait" && !/no reply|nudge/i.test(s.name));
      if (!on) return { ...d, steps };
      const sendAt = steps.findIndex((s) => s.kind === "whatsapp" || s.kind === "email");
      if (sendAt < 0) return d;
      const send = steps[sendAt]!;
      const days = hours / 24;
      const wait: BuilderStep = { id: `easy-wait-${Date.now()}`, kind: "wait", name: `Wait ${days} day${days === 1 ? "" : "s"}`, fields: { amount: String(hours) } };
      const nudgeText = "Hi {{customer_name}}, just checking you got our last message. Happy to help whenever you are ready, no pressure at all.";
      const nudge: BuilderStep = send.kind === "whatsapp"
        ? { id: `easy-nudge-${Date.now()}`, kind: "whatsapp", name: "If no reply, send a gentle nudge", fields: { recipientPhoneNumber: "{{customer_phone}}", textBody: nudgeText } }
        : { id: `easy-nudge-${Date.now()}`, kind: "email", name: "If no reply, send a gentle nudge", fields: { fromEmail: "{{business_email}}", toEmail: "{{customer_email}}", subject: "Just checking in", text: nudgeText } };
      steps = [...steps.slice(0, sendAt + 1), wait, nudge, ...steps.slice(sendAt + 1)];
      return { ...d, steps };
    });
  }
  function setApproval(on: boolean) {
    p.snapshot();
    p.setDraft((d) => {
      if (!on) return { ...d, steps: d.steps.filter((s) => s.kind !== "approval") };
      if (d.steps.some((s) => s.kind === "approval")) return d;
      const at = d.steps.findIndex((s) => s.kind === "whatsapp" || s.kind === "email");
      const step: BuilderStep = { id: `easy-approve-${Date.now()}`, kind: "approval", name: "Ask my approval", fields: { approverNote: "I approve before anything sends to a customer" } };
      return { ...d, steps: at < 0 ? [...d.steps, step] : [...d.steps.slice(0, at), step, ...d.steps.slice(at)] };
    });
  }
  function addEasyStep(kind: string) {
    p.snapshot();
    const defaults: Record<string, { name: string; fields: Record<string, string> }> = {
      whatsapp: { name: "Send WhatsApp message", fields: { recipientPhoneNumber: "{{customer_phone}}", textBody: "Hi {{customer_name}}, thanks for getting in touch." } },
      email: { name: "Send email", fields: { fromEmail: "{{business_email}}", toEmail: "{{customer_email}}", subject: "Hello", text: "Hi {{customer_name}}, thanks for getting in touch." } },
      wait: { name: "Wait 1 day", fields: { amount: "24" } },
      approval: { name: "Ask my approval", fields: { approverNote: "I approve before anything sends to a customer" } },
      if: { name: "Check before sending", fields: { conditionNote: "Only if we have not already sent this to this person" } },
      fetch: { name: "Get customer list", fields: { sourceNote: "Customers who gave permission to be messaged" } },
      sheets: { name: "Save a note of what happened", fields: { sheetNote: "Sent messages log" } },
      slack: { name: "Alert me if it fails", fields: { channelId: "#my-alerts", text: "Something did not send. Please check and resend by hand if needed." } },
      ai: { name: "Write it for me", fields: { text: "Write a polite, helpful reply using only the information I give you. Mark anything unsure for me to check." } },
      calendar: { name: "Add to calendar", fields: { summary: "Appointment", start: "Tomorrow at 10am" } },
    };
    const def = defaults[kind] ?? { name: paletteByKind(kind).label, fields: {} };
    const step: BuilderStep = { ...newStep(kind), name: def.name, fields: def.fields };
    p.setDraft((d) => {
      /* New steps go before the closing note/alert steps, so the story
         still ends with “save a note, alert me if it fails”. */
      let at = d.steps.length;
      while (at > 0 && (d.steps[at - 1]?.kind === "sheets" || /fail/i.test(d.steps[at - 1]?.name ?? ""))) at -= 1;
      return { ...d, steps: [...d.steps.slice(0, at), step, ...d.steps.slice(at)] };
    });
    setAddOpen(false);
    setEditingId(step.id);
    p.setToast(`Added: ${def.name}. Make it yours, then tap Done.`);
  }
  function fixSafety(id: string) {
    if (id === "approval") setApproval(true);
    else if (id === "alert") addEasyStep("slack");
    else if (id === "duplicate") addEasyStep("if");
    else if (id === "consent") {
      const fetch = draft.steps.find((s) => s.kind === "fetch");
      if (fetch) updateStep(fetch.id, { fields: { ...fetch.fields, sourceNote: `${(fetch.fields.sourceNote ?? "Customers").replace(/,?\s*with permission.*$/i, "")}, with permission to message them` } });
      else setWho("Customers who gave permission to be messaged");
    } else if (id === "test") { setScreen(6); window.scrollTo({ top: 0, behavior: "smooth" }); return; }
    else if (id === "message" && firstSend) { setEditingId(firstSend.id); return; }
    p.setToast("Fixed. That safety step is on now.");
  }

  const previewText = (text: string) =>
    text.replace(/\{\{customer_name\}\}/g, "Sam").replace(/\{\{[^}]+\}\}/g, "…");
  const branchChips = (s: BuilderStep): string[] => {
    const conns = draftConnections(draft).filter((c) => c.fromId === s.id && c.branch !== "main");
    const word: Record<string, string> = { true: "Yes", false: "No", approved: "Approved", rejected: "Rejected", error: "Failed", loop: "Repeat" };
    return conns.map((c) => {
      const to = draft.steps.find((st) => st.id === c.toId);
      return `${word[c.branch] ?? c.branch} → ${to ? plainStepLabel(to) : ""}`;
    });
  };

  const startKind = draft.steps[0]?.kind;
  const whoNote = draft.steps.find((s) => s.kind === "fetch")?.fields.sourceNote ?? "";

  return (
    <div>
      <p role="status" className="mt-2 text-sm font-medium text-[var(--dim)]">
        {p.savedAt ? `✓ Saved on this device at ${p.savedAt}. Leave and come back any time.` : "Everything saves on this device as you go. No code, ever."}
      </p>

      {/* Guided wizard: one question per screen */}
      <div id="easy-wizard" className="mt-5 scroll-mt-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="flex items-center justify-between gap-3">
          <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--dim)]">Question {screen + 1} of {SCREENS.length}</p>
          <button type="button" disabled={!p.canUndo} onClick={p.undo} className="min-h-12 rounded-full border border-[var(--border)] px-4 py-2 text-sm font-semibold disabled:opacity-40">Undo</button>
        </div>
        <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-[var(--surface2)]" role="progressbar" aria-valuenow={screen + 1} aria-valuemin={1} aria-valuemax={SCREENS.length} aria-label={`Question ${screen + 1} of ${SCREENS.length}`}>
          <div className="h-full rounded-full bg-[var(--teal)] transition-all" style={{ width: `${((screen + 1) / SCREENS.length) * 100}%` }} />
        </div>
        <h3 className="mt-4 text-2xl font-extrabold tracking-tight">{SCREENS[screen]?.question}</h3>
        <details className="mt-2">
          <summary className="flex min-h-12 cursor-pointer items-center text-sm font-bold text-[var(--teal)]">Need help with this question?</summary>
          <p className="pb-2 text-sm leading-relaxed text-[var(--dim)]">{SCREENS[screen]?.help}</p>
        </details>

        {screen === 0 && (
          <div>
            <div className="grid gap-2 sm:grid-cols-2">
              {EASY_GOALS.map((g) => (
                <button key={g.id} type="button" onClick={() => pickGoal(g.id, g.label)} className="min-h-12 rounded-2xl border border-[var(--border)] bg-[var(--surface2)] p-4 text-left">
                  <span aria-hidden="true" className="text-xl">{g.icon}</span>
                  <span className="mt-1 block font-extrabold">{g.label}</span>
                  <span className="mt-1 block text-sm leading-relaxed text-[var(--dim)]">{g.plain}</span>
                </button>
              ))}
            </div>
            <h4 className="mt-6 font-extrabold">Or start from an example like your business</h4>
            <div className="mt-2 flex flex-wrap gap-2">
              {EASY_EXAMPLES.map((e) => (
                <button key={e.id} type="button" title={e.plain} onClick={() => pickExample(e.id, e.label)}
                  className="min-h-12 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-semibold">{e.label}</button>
              ))}
            </div>
            <h4 className="mt-6 font-extrabold">Or say it in your own words</h4>
            <form className="mt-2 flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); buildFromOwnWords(); }}>
              <input aria-label="Say what should happen, in your own words" value={ownWords} onChange={(e) => setOwnWords(e.target.value)}
                placeholder="Remind my patients about appointments on WhatsApp" enterKeyHint="go" autoComplete="off"
                className="min-h-12 min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3.5 py-3 outline-none" />
              <button type="submit" className="min-h-12 rounded-xl bg-[var(--accent)] px-5 py-3 font-semibold text-[var(--on-accent)]">Build it for me</button>
            </form>
            <p className="mt-2 text-sm text-[var(--dim)]">Typing is hard on a phone? Tap the microphone on your keyboard and say it out loud. Already started? Your current workflow is below, tap Next to keep going.</p>
          </div>
        )}

        {screen === 1 && (
          <div className="grid gap-2">
            <button type="button" aria-pressed={startKind === "schedule" && draft.steps[0]?.fields.scheduleNote !== "Every Monday at 9am"} onClick={() => setStart("schedule")} className={chip(startKind === "schedule" && draft.steps[0]?.fields.scheduleNote !== "Every Monday at 9am")}>Every morning<span className="block text-sm font-normal opacity-80">Best for reminders and reports. You pick the exact time in setup.</span></button>
            <button type="button" aria-pressed={startKind === "webhook"} onClick={() => setStart("webhook")} className={chip(startKind === "webhook")}>When a new enquiry or booking arrives<span className="block text-sm font-normal opacity-80">Best for fast replies. Setup connects your form or booking page.</span></button>
            <button type="button" aria-pressed={startKind === "schedule" && draft.steps[0]?.fields.scheduleNote === "Every Monday at 9am"} onClick={() => setStart("schedule", "Every Monday at 9am")} className={chip(startKind === "schedule" && draft.steps[0]?.fields.scheduleNote === "Every Monday at 9am")}>Once a week, Monday morning<span className="block text-sm font-normal opacity-80">Best for weekly summaries and gentle follow-ups.</span></button>
            <button type="button" aria-pressed={startKind === "manual"} onClick={() => setStart("manual")} className={chip(startKind === "manual")}>Only when I press a button<span className="block text-sm font-normal opacity-80">Best for your first test. Nothing runs until you say so.</span></button>
          </div>
        )}

        {screen === 2 && (
          <div className="grid gap-2">
            {[
              "People booked for tomorrow, with phone numbers, with permission to message them",
              "New leads who just enquired, with permission to message them",
              "Customers with an unpaid invoice, with permission to message them",
              "Past customers who visited recently, with permission to message them",
              "People on my spreadsheet list, with permission to message them",
              "I will choose the exact list during setup, with permission to message them",
            ].map((note) => (
              <button key={note} type="button" aria-pressed={whoNote === note} onClick={() => setWho(note)} className={chip(whoNote === note)}>
                {note.replace(", with permission to message them", "")}
              </button>
            ))}
            <p className="text-sm text-[var(--dim)]">Only message people who agreed to hear from you. That keeps your number safe from being blocked.</p>
          </div>
        )}

        {screen === 3 && (
          <div>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="How should the message be sent?">
              <button type="button" aria-pressed={channel === "whatsapp"} onClick={() => setChannel("whatsapp")} className={`${chip(channel === "whatsapp")} text-center`}>WhatsApp</button>
              <button type="button" aria-pressed={channel === "email"} onClick={() => setChannel("email")} className={`${chip(channel === "email")} text-center`}>Email</button>
            </div>
            {channel === "email" && firstSend && (
              <label className="mt-4 block text-sm font-bold">Email subject line
                <input aria-label="Email subject line" value={firstSend.fields.subject ?? ""} enterKeyHint="next"
                  onChange={(e) => updateStep(firstSend.id, { fields: { ...firstSend.fields, subject: e.target.value } })}
                  className="mt-1.5 min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3.5 py-3 font-normal outline-none" />
              </label>
            )}
            <label className="mt-4 block text-sm font-bold">Your message
              <textarea aria-label="Your message" value={messageText} rows={5} onChange={(e) => setMessage(e.target.value)}
                placeholder="Hi, thanks for getting in touch…" className="mt-1.5 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3.5 py-3 font-normal outline-none" />
            </label>
            <button type="button" onClick={() => setMessage(`${messageText}${messageText && !messageText.endsWith(" ") ? " " : ""}{{customer_name}}`)}
              className="mt-2 min-h-12 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-semibold">+ Add the customer's name</button>
            <div className="mt-4 rounded-2xl bg-[var(--surface2)] p-4">
              <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--dim)]">Sam, a sample customer, sees this</p>
              <div className="mt-2 max-w-sm rounded-2xl rounded-tl-md bg-[var(--surface)] p-3.5 text-sm leading-relaxed shadow-sm">
                {channel === "email" && <p className="mb-1 font-bold">{firstSend?.fields.subject || "Hello"}</p>}
                <p className="whitespace-pre-wrap">{previewText(messageText) || "Your message will appear here."}</p>
              </div>
            </div>
          </div>
        )}

        {screen === 4 && (
          <div className="grid gap-2">
            <button type="button" aria-pressed={Boolean(followUpSend)} onClick={() => setFollowUp(true, Number(waitStep?.fields.amount ?? 48))} className={chip(Boolean(followUpSend))}>Send one gentle nudge<span className="block text-sm font-normal opacity-80">Only to people who did not reply. Then it stops.</span></button>
            {followUpSend && (
              <div className="grid grid-cols-3 gap-2" role="group" aria-label="Wait how long before the nudge?">
                {[24, 48, 72].map((h) => (
                  <button key={h} type="button" aria-pressed={Number(waitStep?.fields.amount) === h} onClick={() => setFollowUp(true, h)}
                    className={`${chip(Number(waitStep?.fields.amount) === h)} text-center`}>After {h / 24} day{h === 24 ? "" : "s"}</button>
                ))}
              </div>
            )}
            <button type="button" aria-pressed={!followUpSend} onClick={() => setFollowUp(false)} className={chip(!followUpSend)}>Do nothing<span className="block text-sm font-normal opacity-80">One message only. Simplest and safest.</span></button>
          </div>
        )}

        {screen === 5 && (
          <div className="grid gap-2">
            <button type="button" aria-pressed={approvalOn} onClick={() => setApproval(true)} className={chip(approvalOn)}>Yes, ask me first (recommended)<span className="block text-sm font-normal opacity-80">You see every message and tap yes or no. Nothing sends without you.</span></button>
            <button type="button" aria-pressed={!approvalOn} onClick={() => setApproval(false)} className={chip(!approvalOn)}>No, send without asking<span className="block text-sm font-normal opacity-80">Faster, but a wrong message goes out before you see it.</span></button>
          </div>
        )}

        {screen === 6 && (
          <div>
            <p className="text-sm leading-relaxed text-[var(--dim)]">A pretend run with Sam, a sample customer. Nothing real sends.</p>
            <ol className="mt-3 space-y-2.5 text-sm leading-relaxed">
              <li className="flex gap-2.5"><span aria-hidden="true">▶</span><span><strong>It starts:</strong> {draft.steps[0]?.name.replace(/^When this happens: /, "") ?? "when you press the button"}.</span></li>
              <li className="flex gap-2.5"><span aria-hidden="true">☰</span><span><strong>Sam is on the list</strong> and gave permission to be messaged.</span></li>
              {approvalOn && <li className="flex gap-2.5"><span aria-hidden="true">✋</span><span><strong>You approve</strong> the message before Sam sees anything.</span></li>}
              <li className="flex gap-2.5"><span aria-hidden="true">✉</span><span><strong>Sam receives:</strong></span></li>
            </ol>
            <div className="ml-7 mt-1 max-w-sm rounded-2xl rounded-tl-md bg-[var(--surface2)] p-3.5 text-sm leading-relaxed">
              <p className="whitespace-pre-wrap">{previewText(messageText) || "Your message will appear here."}</p>
            </div>
            <ol className="mt-3 space-y-2.5 text-sm leading-relaxed">
              {followUpSend
                ? <li className="flex gap-2.5"><span aria-hidden="true">◷</span><span><strong>If Sam does not reply</strong> in {Number(waitStep?.fields.amount ?? 48) / 24} day{Number(waitStep?.fields.amount) === 24 ? "" : "s"}, one gentle nudge sends. Then it stops.</span></li>
                : <li className="flex gap-2.5"><span aria-hidden="true">◷</span><span><strong>If Sam does not reply,</strong> nothing more sends.</span></li>}
              <li className="flex gap-2.5"><span aria-hidden="true">⚠</span><span><strong>If sending fails,</strong> you get an alert so you can resend by hand. Sam never sees a broken message.</span></li>
              <li className="flex gap-2.5"><span aria-hidden="true">▤</span><span><strong>A note is saved</strong> of what was sent and when.</span></li>
            </ol>
            <button type="button" aria-pressed={testDone} onClick={() => { setTestDone(true); p.setToast("Sample test passed. One more question and you are done."); }}
              className={`mt-4 min-h-12 w-full rounded-xl px-5 py-3 font-semibold sm:w-auto ${testDone ? "bg-[var(--teal)] text-[var(--on-teal)]" : "border border-[var(--teal)]"}`}>
              {testDone ? "✓ Sample test passed" : "This looks right, test passed"}
            </button>
          </div>
        )}

        {screen === 7 && (
          <div>
            <p className="leading-relaxed">Your workflow <strong>“{draft.name || "My workflow"}”</strong> is ready: {draft.steps.length} steps, {approvalOn ? "with your approval before anything sends" : "sending without approval"}, {followUpSend ? "one gentle nudge if there is no reply" : "no follow-up nudge"}, and an alert to you if anything fails.</p>
            {problems.length > 0 && (
              <p className="mt-3 rounded-xl bg-[var(--surface2)] p-3.5 text-sm font-medium">{problems.length} small thing{problems.length === 1 ? "" : "s"} still to add below before setup. Each one has a one-tap fix.</p>
            )}
            <div className="mt-4 grid gap-2 sm:flex sm:flex-wrap">
              <button type="button" disabled={!draft.steps.length} onClick={p.download} className="min-h-12 rounded-xl bg-[var(--accent)] px-5 py-3 font-semibold text-[var(--on-accent)] disabled:opacity-50">Download my workflow plan, free</button>
              <button type="button" disabled={!draft.steps.length} onClick={p.copy} className="min-h-12 rounded-xl border border-[var(--border)] px-5 py-3 font-semibold disabled:opacity-50">Copy it</button>
              <button type="button" disabled={!draft.steps.length} onClick={p.share} className="min-h-12 rounded-xl border border-[var(--border)] px-5 py-3 font-semibold disabled:opacity-50">Share it</button>
            </div>
            <h4 className="mt-6 font-extrabold">What happens next, in setup</h4>
            <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-[var(--dim)]">
              <li><strong className="text-[var(--text)]">Connect your {channel === "whatsapp" ? "WhatsApp business number" : "email account"}.</strong> You sign in to your own account during setup. FlowCheck never asks for your password on this page.</li>
              <li><strong className="text-[var(--text)]">Send a test to yourself</strong> and read it like a customer.</li>
              <li><strong className="text-[var(--text)]">Turn it on</strong> only after the test looks right.</li>
            </ol>
            <p className="mt-3 rounded-xl bg-[var(--surface2)] p-3.5 text-sm font-medium">Honest limit: the Runner below is an MVP tested locally with pretend (mock) connections and sample data. Sending for real needs your own {channel === "whatsapp" ? "WhatsApp" : "email"} account connected in production, a test to yourself, and you switching it on. Downloading still gives you the blueprint plan file too.</p>
            <RunnerPanel draft={draft} />
            <p className="mt-2 text-sm text-[var(--dim)]">Stuck? <button type="button" onClick={p.goFixTools} className="inline-flex min-h-12 items-center font-semibold text-[var(--accent)] underline">Get help fixing a problem</button></p>
          </div>
        )}

        {/* Back / Skip / Next at the end of each question, in thumb reach
            without floating over the question itself. */}
        <div className="mt-6 flex gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface2)] p-2">
          <button type="button" disabled={screen === 0} onClick={() => setScreen((s) => Math.max(0, s - 1))}
            className="min-h-14 flex-1 rounded-xl border border-[var(--border)] px-3 py-3 font-bold disabled:opacity-40">← Back</button>
          {screen > 0 && screen < SCREENS.length - 1 && (
            <button type="button" onClick={() => setScreen((s) => Math.min(SCREENS.length - 1, s + 1))}
              className="min-h-14 flex-1 rounded-xl px-3 py-3 font-semibold text-[var(--dim)]">Skip</button>
          )}
          {screen < SCREENS.length - 1 ? (
            <button type="button" onClick={() => setScreen((s) => Math.min(SCREENS.length - 1, s + 1))}
              className="min-h-14 flex-[2] rounded-xl bg-[var(--teal)] px-3 py-3 font-bold text-[var(--on-teal)]">
              Next →
            </button>
          ) : (
            <button type="button" onClick={scrollToFlow}
              className="min-h-14 flex-[2] rounded-xl bg-[var(--teal)] px-3 py-3 font-bold text-[var(--on-teal)]">See my workflow ↓</button>
          )}
        </div>
      </div>

      {/* Visual flow, top to bottom, tap any step to change it */}
      <div id="easy-flow" className="mt-9 scroll-mt-4">
        <h3 className="text-xl font-extrabold">Your workflow, top to bottom</h3>
        <label className="mt-3 block max-w-xl text-sm font-bold">Name
          <input aria-label="Workflow name" value={draft.name} enterKeyHint="done" placeholder="My workflow"
            onChange={(e) => p.setDraft((d) => ({ ...d, name: e.target.value }))}
            className="mt-1.5 min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-3 text-base font-medium outline-none" />
        </label>
        {draft.steps.length ? (
          <ol className="mt-4" aria-label={`Your steps: ${draft.steps.map((s) => s.name).join(", then ")}`}>
            {draft.steps.map((s, i) => {
              const missing = paletteByKind(s.kind).fields.filter((f) => f.required && !(s.fields[f.key] ?? "").trim());
              const branches = branchChips(s);
              return (
                <li key={s.id}>
                  {i > 0 && <p aria-hidden="true" className="py-1 text-center text-lg leading-none text-[var(--dim)]">↓</p>}
                  <button type="button" aria-label={`Change step ${i + 1}: ${s.name}`} onClick={() => setEditingId(s.id)}
                    className="flex min-h-12 w-full items-start gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-left">
                    <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface2)] text-lg">{stepIcon(s)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words font-extrabold leading-snug">{s.name}</span>
                      <span className="mt-0.5 block text-sm text-[var(--dim)]">{plainStepLabel(s)}</span>
                      {branches.length > 0 && (
                        <span className="mt-2 flex flex-wrap gap-1.5">
                          {branches.map((b) => <span key={b} className="rounded-full bg-[var(--surface2)] px-2.5 py-1 text-xs font-bold">{b}</span>)}
                        </span>
                      )}
                      <span className={`mt-2 block text-sm font-bold ${missing.length ? "text-[var(--accent)]" : "text-[var(--teal)]"}`}>
                        {missing.length ? `Needs: ${missing.map((f) => friendlyFieldLabel(f.key, f.label).toLowerCase()).join(", ")} — tap to add` : "✓ Ready — tap to change"}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="mt-4 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-5 font-medium">No steps yet. Pick a goal in question 1 and we will build them for you.</p>
        )}
        <button type="button" onClick={() => setAddOpen(true)} className="mt-4 min-h-12 w-full rounded-xl bg-[var(--teal)] px-5 py-3 font-semibold text-[var(--on-teal)] sm:w-auto">+ Add a step</button>
      </div>

      {/* Plain problems with one-tap fixes */}
      <div className="mt-9 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h3 className="text-lg font-extrabold">{problems.length ? "Small things to add" : "✓ Everything is filled in"}</h3>
        {problems.length > 0 ? (
          <ul className="mt-3 space-y-2">
            {problems.map((prob) => (
              <li key={prob.message} className="rounded-2xl bg-[var(--surface2)] p-3.5">
                <p className="text-sm font-semibold">{prob.message}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {prob.safeFix && (
                    <button type="button" onClick={() => { p.snapshot(); updateStep(prob.safeFix!.stepId, { fields: { ...draft.steps.find((s) => s.id === prob.safeFix!.stepId)?.fields, [prob.safeFix!.key]: prob.safeFix!.value } }); p.setToast("Done for you. You can change it any time by tapping the step."); }}
                      className="min-h-12 rounded-xl bg-[var(--teal)] px-4 py-2.5 text-sm font-semibold text-[var(--on-teal)]">{prob.safeFix.label}</button>
                  )}
                  {prob.stepId && (
                    <button type="button" onClick={() => setEditingId(prob.stepId)} className="min-h-12 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-semibold">Show me</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-[var(--dim)]">Download your plan from question 8, connect your account in setup, test with yourself, then turn it on.</p>
        )}

        <h4 className="mt-6 font-extrabold">Safety checklist</h4>
        <ul className="mt-2 space-y-2">
          {safety.map((item) => (
            <li key={item.id} className="flex items-start gap-3 rounded-2xl bg-[var(--surface2)] p-3.5">
              <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-bold ${item.done ? "bg-[var(--teal)] text-[var(--on-teal)]" : "border border-[var(--accent)] text-[var(--accent)]"}`}>{item.done ? "✓" : "!"}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold">{item.label}</span>
                <span className="block text-sm text-[var(--dim)]">{item.hint}</span>
              </span>
              {!item.done && (
                <button type="button" onClick={() => fixSafety(item.id)} className="min-h-12 shrink-0 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-[var(--on-accent)]">Fix it</button>
              )}
            </li>
          ))}
        </ul>
        <details className="mt-5">
          <summary className="flex min-h-12 cursor-pointer items-center font-bold">Words we use, in plain English</summary>
          <ul className="space-y-1.5 pb-2 text-sm leading-relaxed text-[var(--dim)]">
            <li><strong className="text-[var(--text)]">Workflow:</strong> the steps that happen by themselves, in order, like a helpful routine.</li>
            <li><strong className="text-[var(--text)]">Step:</strong> one job in the routine, like “send a message” or “wait a day”.</li>
            <li><strong className="text-[var(--text)]">Approval:</strong> you see the message first and say yes or no.</li>
            <li><strong className="text-[var(--text)]">Sample customer:</strong> a pretend person, so you can test safely.</li>
            <li><strong className="text-[var(--text)]">Setup:</strong> connecting your own WhatsApp or email account so messages can really send.</li>
          </ul>
          <p className="pb-2 text-sm text-[var(--dim)]">Want full control over every detail? <button type="button" onClick={p.goAdvanced} className="inline-flex min-h-12 items-center font-semibold text-[var(--accent)] underline">Switch to Advanced mode</button></p>
        </details>
      </div>

      {/* Add a step, plain choices only */}
      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/50 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label="Add a step" onClick={() => setAddOpen(false)}>
          <div className="sheet-up max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-5 pb-safe sm:mx-auto sm:max-w-2xl sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-xl font-extrabold">What should happen next?</h3>
              <button type="button" autoFocus aria-label="Close add a step" onClick={() => setAddOpen(false)} className="min-h-12 shrink-0 rounded-xl border border-[var(--border)] px-4 py-2.5 font-semibold">Close</button>
            </div>
            <div className="mt-4 grid gap-2">
              {[
                ["whatsapp", "Send a WhatsApp message", "From your business number, after setup."],
                ["email", "Send an email", "From your own mailbox, after setup."],
                ["wait", "Wait a while", "Pause before the next step, like waiting a day."],
                ["approval", "Ask my approval", "Pause and let you say yes or no first."],
                ["if", "Check before sending", "Only continue if something is true, like not sent already."],
                ["fetch", "Get customer list", "The people this workflow is for."],
                ["ai", "Write it for me", "A helpful draft is written for you. You still approve it."],
                ["calendar", "Add to calendar", "Book an event into your calendar."],
                ["sheets", "Save a note of what happened", "A simple log you can look back on."],
                ["slack", "Alert me if it fails", "So a failed message never goes unnoticed."],
              ].map(([kind, label, plain]) => (
                <button key={kind} type="button" aria-label={`Add step: ${label}`} onClick={() => addEasyStep(kind!)}
                  className="min-h-12 rounded-2xl border border-[var(--border)] bg-[var(--surface2)] p-4 text-left">
                  <span className="font-bold">+ {label}</span>
                  <span className="mt-1 block text-sm text-[var(--dim)]">{plain}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Change one step */}
      {editingStep && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/50 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={`Change step ${editingIndex + 1}`} onClick={() => setEditingId(null)}>
          <div className="sheet-up max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-5 pb-safe sm:mx-auto sm:max-w-2xl sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--accent)]">Step {editingIndex + 1} of {draft.steps.length} · {plainStepLabel(editingStep)}</p>
                <h3 className="mt-1 break-words text-xl font-extrabold">{editingStep.name}</h3>
              </div>
              <button type="button" autoFocus onClick={() => setEditingId(null)} className="min-h-12 shrink-0 rounded-xl bg-[var(--teal)] px-5 py-2.5 font-semibold text-[var(--on-teal)]">Done</button>
            </div>
            <label className="mt-4 block text-sm font-bold">Step name
              <input aria-label="Step name" value={editingStep.name} enterKeyHint="next"
                onChange={(e) => updateStep(editingStep.id, { name: e.target.value })}
                className="mt-1.5 min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3.5 py-3 font-bold outline-none" />
            </label>
            {["code", "http", "merge", "loop", "set"].includes(editingStep.kind) ? (
              <p className="mt-4 rounded-2xl bg-[var(--surface2)] p-4 text-sm leading-relaxed">
                This is an extra step for full control. <button type="button" onClick={p.goAdvanced} className="inline-flex min-h-12 items-center font-semibold text-[var(--accent)] underline">Open Advanced mode</button> to change it. You can still move or delete it here.
              </p>
            ) : paletteByKind(editingStep.kind).fields.map((f) => {
              const value = editingStep.fields[f.key] ?? "";
              const set = (v: string) => updateStep(editingStep.id, { fields: { ...editingStep.fields, [f.key]: v } });
              const quick: { label: string; value: string }[] =
                f.key === "recipientPhoneNumber" ? [{ label: "Use each customer's phone number", value: "{{customer_phone}}" }]
                : f.key === "toEmail" ? [{ label: "Use each customer's email address", value: "{{customer_email}}" }]
                : f.key === "fromEmail" ? [{ label: "Use my business email", value: "{{business_email}}" }]
                : f.key === "amount" ? [{ label: "1 hour", value: "1" }, { label: "1 day", value: "24" }, { label: "2 days", value: "48" }, { label: "3 days", value: "72" }]
                : f.key === "scheduleNote" ? [{ label: "Every day at 9am", value: "Every day at 9am" }, { label: "Every Monday at 9am", value: "Every Monday at 9am" }, { label: "Every day at 6pm", value: "Every day at 6pm" }]
                : f.key === "channelId" ? [{ label: "Alert me", value: "#my-alerts" }]
                : [];
              const inputProps = f.key === "recipientPhoneNumber" ? { type: "tel", inputMode: "tel" as const, autoComplete: "tel" }
                : f.key === "fromEmail" || f.key === "toEmail" ? { type: "email", inputMode: "email" as const, autoComplete: "email", autoCapitalize: "none", spellCheck: false }
                : f.key === "amount" || f.key === "chatId" ? { type: "number", inputMode: "numeric" as const }
                : { type: "text" };
              return (
                <div key={f.key} className="mt-4">
                  <label className="block text-sm font-bold">{friendlyFieldLabel(f.key, f.label)}{f.required ? " *" : ""}
                    {f.multiline ? (
                      <textarea aria-label={friendlyFieldLabel(f.key, f.label)} value={value} rows={4} placeholder="Write it like you would talk to a customer"
                        onChange={(e) => set(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3.5 py-3 font-normal outline-none" />
                    ) : (
                      <input {...inputProps} aria-label={friendlyFieldLabel(f.key, f.label)} value={value} enterKeyHint="next"
                        onChange={(e) => set(e.target.value)}
                        className="mt-1.5 min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3.5 py-3 font-normal outline-none" />
                    )}
                  </label>
                  {quick.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {quick.map((q) => (
                        <button key={q.label} type="button" aria-pressed={value === q.value} onClick={() => set(q.value)}
                          className={`min-h-12 rounded-full border px-4 py-2.5 text-sm font-semibold ${value === q.value ? "border-[var(--teal)] bg-[var(--teal)] text-[var(--on-teal)]" : "border-[var(--border)]"}`}>{q.label}</button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            <p role="status" className="mt-3 text-sm font-medium text-[var(--dim)]">Changes save on this device as you type.</p>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button type="button" disabled={editingIndex === 0} onClick={() => { p.snapshot(); p.setDraft((d) => { const steps = [...d.steps]; const [it] = steps.splice(editingIndex, 1); if (it) steps.splice(editingIndex - 1, 0, it); return { ...d, steps }; }); }}
                className="min-h-12 rounded-xl border border-[var(--border)] px-4 py-3 font-semibold disabled:opacity-40">↑ Move up</button>
              <button type="button" disabled={editingIndex === draft.steps.length - 1} onClick={() => { p.snapshot(); p.setDraft((d) => { const steps = [...d.steps]; const [it] = steps.splice(editingIndex, 1); if (it) steps.splice(editingIndex + 1, 0, it); return { ...d, steps }; }); }}
                className="min-h-12 rounded-xl border border-[var(--border)] px-4 py-3 font-semibold disabled:opacity-40">↓ Move down</button>
              <button type="button" onClick={() => { p.snapshot(); const copy = { ...structuredClone(editingStep), id: `easy-copy-${Date.now()}`, name: `${editingStep.name} copy` }; p.setDraft((d) => ({ ...d, steps: [...d.steps.slice(0, editingIndex + 1), copy, ...d.steps.slice(editingIndex + 1)] })); setEditingId(copy.id); }}
                className="min-h-12 rounded-xl border border-[var(--border)] px-4 py-3 font-semibold">Make a copy</button>
              <button type="button" onClick={() => { p.snapshot(); p.setDraft((d) => ({ ...d, steps: d.steps.filter((s) => s.id !== editingStep.id) })); setEditingId(null); p.setToast("Step deleted. Undo brings it back."); }}
                className="min-h-12 rounded-xl border border-[var(--accent)] px-4 py-3 font-semibold text-[var(--accent)]">Delete step</button>
            </div>
            <button type="button" onClick={() => setEditingId(null)} className="mt-3 min-h-12 w-full rounded-xl bg-[var(--teal)] px-5 py-3 font-semibold text-[var(--on-teal)]">Done</button>
          </div>
        </div>
      )}
    </div>
  );
}
