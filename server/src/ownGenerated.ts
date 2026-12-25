/* FlowCheck generated blueprint library: exactly 30,000 unique original
   combinations, generated deterministically from business type, problem,
   trigger, delivery plan and follow-up path. Readiness report 25 Dec
   2026: the old cross-product sent 18,000 customer jobs only to a team
   channel or a spreadsheet, and paired businesses with jobs they do not
   have (a finance team "trial reminder"). Now every business gets only
   problems that fit it, every customer job includes a WhatsApp or email
   send to the customer with wording for that job, and team channels are
   either an extra copy or the honest recipient of an internal job
   (weekly digest, escalation alert, new order alert). These are
   generated blueprints, not hand-designed premium templates and not
   runtime tested. Each one is validated and quality-audited
   (auditGeneratedBlueprint) before it is shown. */

export type BuilderStep = { id: string; kind: string; name: string; fields: Record<string, string> };
export type Branch = "main" | "true" | "false" | "approved" | "rejected" | "error" | "loop";
export type BuilderConnection = { fromId: string; toId: string; branch: Branch };
export type BuilderDraft = { name: string; steps: BuilderStep[]; connections?: BuilderConnection[]; agent?: AgentProfile };


export const GENERATED_COUNT = 30000;
export const PREMIUM_GENERATED_COUNT = 10000;
export const STANDARD_GENERATED_COUNT = 20000;
export const FLAGSHIP_COUNT = 100;

const BUSINESSES: [string, string][] = [
  ["Gym", "Gym & Fitness"], ["Clinic", "Healthcare"], ["Online shop", "E-commerce"],
  ["Agency", "Agency"], ["Bookkeeping firm", "Bookkeeping"], ["Estate agency", "Real Estate"],
  ["Restaurant", "Restaurant"], ["Salon", "Salon & Beauty"], ["School", "Education"],
  ["Support team", "Customer Support"], ["Recruitment firm", "HR & Recruiting"], ["Law firm", "Legal"],
  ["Logistics company", "Logistics"], ["Event organiser", "Events"], ["Content studio", "Content & SEO"],
  ["Finance team", "Banking & Finance"], ["Property manager", "Property Management"], ["Dental practice", "Healthcare"],
  ["Fitness studio", "Gym & Fitness"], ["Boutique hotel", "Restaurant"], ["Tutoring centre", "Education"],
  ["Cleaning company", "Property Management"], ["Repair workshop", "Logistics"], ["Coaching practice", "Agency"],
  ["Veterinary clinic", "Healthcare"], ["Florist", "E-commerce"], ["Bakery", "Restaurant"],
  ["Driving school", "Education"], ["Photography studio", "Content & SEO"], ["Consultancy", "Agency"],
];

const PROBLEMS: [string, string][] = [
  ["trial reminder", "people book a first visit and forget to show up"],
  ["appointment confirmation", "bookings need instant confirmation"],
  ["no-show follow-up", "missed appointments waste paid time"],
  ["new lead reply", "new enquiries go cold before anyone replies"],
  ["invoice reminder", "unpaid invoices need polite chasing"],
  ["review request", "happy customers are never asked for reviews"],
  ["waitlist filler", "cancellations leave gaps nobody fills"],
  ["welcome sequence", "new customers do not know the next step"],
  ["rebooking nudge", "regulars drift away without a reminder"],
  ["feedback rescue", "unhappy feedback is found too late"],
  ["document chase", "missing documents block the work"],
  ["deadline warning", "deadlines are noticed at the last minute"],
  ["status update", "customers keep asking where things stand"],
  ["approval chaser", "approvals sit waiting for days"],
  ["onboarding pack", "new joiners need the same starter information"],
  ["birthday offer", "customer birthdays pass without a treat"],
  ["win-back offer", "lapsed customers are never invited back"],
  ["intake logger", "enquiries arrive incomplete and unlogged"],
  ["weekly digest", "the team needs one plain-English weekly summary"],
  ["escalation alert", "urgent cases hide among routine ones"],
  ["new order alert", "new orders sit unseen until someone checks"],
  ["quote follow-up", "sent quotes go quiet and jobs are lost"],
  ["renewal reminder", "renewals lapse because nobody warned the customer"],
  ["payment receipt", "customers are unsure their payment arrived"],
];


/* Real customer-facing copy for every problem. Internal labels such as
   "feedback rescue" or "win-back offer" never reach a customer message. */
const MESSAGE_COPY: Record<string, { subject: string; body: string }> = {
  "trial reminder": { subject: "Reminder: your first visit is coming up", body: "Hi, just a friendly reminder about your upcoming first visit. Reply here if you need to move it, and we will find a time that suits you." },
  "appointment confirmation": { subject: "Your appointment is confirmed", body: "Hello, your appointment is confirmed. Reply here if anything changes and you need a new time." },
  "no-show follow-up": { subject: "Sorry we missed you: shall we rebook?", body: "Hello, sorry we missed you at your appointment. Reply with a day that suits you and we will happily rebook." },
  "new lead reply": { subject: "Thanks for your enquiry", body: "Hi, thanks for getting in touch. We have your enquiry and a team member will reply shortly with the details you asked for." },
  "invoice reminder": { subject: "Friendly reminder: an invoice is due", body: "Hello, a polite reminder that an invoice is now due. If you have already paid, please ignore this. Reply here if anything looks wrong." },
  "review request": { subject: "How did we do?", body: "Hi, thanks for choosing us. If you have a minute, a short review helps other customers and helps us improve. Thank you." },
  "waitlist filler": { subject: "A slot just opened up", body: "Hello, good news: a slot has just opened. Reply YES if you would like to take it, and we will confirm straight away." },
  "welcome sequence": { subject: "Welcome: here is your next step", body: "Welcome aboard. Here is what happens next and the one thing we need from you to get started. Reply here with any questions." },
  "rebooking nudge": { subject: "Time for your next one?", body: "Hi, it has been a while since we last saw you. Reply here to book or order again at a time that suits you." },
  "feedback rescue": { subject: "We are sorry: can we put this right?", body: "Hello, we are sorry your experience was not what it should have been. Please reply and tell us what happened; a manager will personally look into it." },
  "document chase": { subject: "One document still needed", body: "Hello, we still need one document from you before we can move forward. Please send it when you can, or reply if you need help finding it." },
  "deadline warning": { subject: "Deadline coming up: action needed", body: "Hello, a quick heads-up that your deadline is coming up soon. Reply here if you need anything from us to meet it." },
  "status update": { subject: "An update on your order", body: "Hello, here is a quick update: your request is in progress and on track. Reply here if you need anything else." },
  "approval chaser": { subject: "Quick check: your approval is needed", body: "Hello, just checking on the approval we sent over. Happy to adjust anything; a quick reply keeps things moving." },
  "onboarding pack": { subject: "Your starter pack: everything you need", body: "Welcome. Here is your starter information: what happens first, who to contact, and what to bring. Reply here with any questions." },
  "birthday offer": { subject: "Happy birthday: a treat for you", body: "Happy birthday from all of us. As a thank you, there is a treat waiting for you on your next visit this month." },
  "win-back offer": { subject: "We miss you: come back and save", body: "Hi, we miss you. Come back this month and enjoy a welcome-back treat on us. Reply here to book." },
  "intake logger": { subject: "Thanks: we have your details", body: "Hi, thanks for sending your details. We have logged your enquiry and will reply once we have reviewed it. Reply here if anything is missing." },
  "weekly digest": { subject: "Team weekly digest", body: "Team weekly digest: what came in, what was completed, what is still open, and what needs a decision this week. Please review and log actions." },
  "escalation alert": { subject: "Escalation: urgent case needs a senior", body: "Escalation alert: an urgent case needs a senior team member now. Please pick it up, contact the customer, and log the outcome." },
  "new order alert": { subject: "New order arrived", body: "New order just arrived. Please pick it up, check stock or capacity, and log the outcome." },
  "quote follow-up": { subject: "Checking you received our quote", body: "Hello, checking you received our quote. Happy to answer questions or adjust it to fit your budget. Reply here whenever you are ready." },
  "renewal reminder": { subject: "Your renewal is coming up", body: "Hello, a quick heads-up that your renewal is coming up soon. Reply here to renew, change anything, or ask questions before it lapses." },
  "payment receipt": { subject: "Receipt: thank you for your payment", body: "Hello, thank you: we received your payment. This message is your receipt; reply here if anything looks wrong." },
};

/* Problems whose recipient is the team, never the customer. Every other
   problem is a customer job and must include a customer send step. */
const INTERNAL_PROBLEMS = new Set(["weekly digest", "escalation alert", "new order alert"]);
export const isInternalProblem = (problem: string): boolean => INTERNAL_PROBLEMS.has(problem);

/* Follow-up wording per problem: a birthday offer follow-up talks about
   the treat, not "your request". Internal follow-ups talk to the team. */
const FOLLOWUP_COPY: Record<string, string> = {
  "trial reminder": "Hello, just checking your trial visit still suits you. Reply here to keep it or move it to a better time.",
  "appointment confirmation": "Hello, just checking your appointment still suits you. Reply here to keep it or move it to a better time.",
  "no-show follow-up": "Hello, we would still love to rebook you. Reply with a day that suits you and we will sort it out.",
  "new lead reply": "Hello, just checking you got our reply to your enquiry. Happy to help whenever you are ready, no pressure at all.",
  "invoice reminder": "Hello, checking in once more about your open invoice. If anything looks wrong, reply here and we will sort it out together.",
  "review request": "Hello, just a gentle nudge: if you were happy with us, a quick review would mean a lot. No pressure if not.",
  "waitlist filler": "Hello, that slot may still be open. Reply YES if you would like it, and we will confirm straight away.",
  "welcome sequence": "Hello, just checking you got started okay. Reply here with anything you need.",
  "rebooking nudge": "Hello, still thinking about your next visit or order? Reply here and we will find a time that suits you.",
  "feedback rescue": "Hello, we would still like to put things right. Please reply and tell us what happened; a manager will personally look into it.",
  "document chase": "Hello, just checking on that document we still need. Reply here if anything is unclear and we will help.",
  "deadline warning": "Hello, your deadline is getting closer. Reply here and we will help you get it done in time.",
  "status update": "Hello, just checking everything arrived okay. Reply here if anything is wrong or missing.",
  "approval chaser": "Hello, still waiting on your approval whenever you are ready. Reply here with any changes you would like.",
  "onboarding pack": "Hello, just checking your starter pack made sense. Reply here with any questions at all.",
  "birthday offer": "Hello, your birthday treat is still waiting. Reply here to claim it before it expires.",
  "win-back offer": "Hello, your welcome-back treat is still here whenever you are ready. Reply here to book or order.",
  "intake logger": "Hello, we have your details logged and will reply once reviewed. Reply here if anything is missing.",
  "weekly digest": "Team reminder: please review the weekly digest and log your actions for this week.",
  "escalation alert": "Escalation reminder: this urgent case still needs a senior team member. Please pick it up now and log the outcome.",
  "new order alert": "Team reminder: a new order still needs picking up. Please claim it and log the outcome.",
  "quote follow-up": "Hello, your quote is still open whenever you are ready. Reply here with any questions, no pressure at all.",
  "renewal reminder": "Hello, your renewal is getting closer. Reply here to renew before it lapses.",
  "payment receipt": "Hello, just checking your payment receipt arrived safely. Reply here if anything looks wrong.",
};

/* Which records each job acts on, so a scheduled or manual run fetches
   real recipients instead of messaging placeholders. */
const FETCH_COPY: Record<string, string> = {
  "trial reminder": "Trial bookings coming up, with names, contact details and consent",
  "appointment confirmation": "Appointments coming up, with names, contact details and consent",
  "no-show follow-up": "Missed appointments from the last day, with contact details and consent",
  "new lead reply": "New enquiries not yet replied to, with contact details and consent",
  "invoice reminder": "Due and overdue invoices, with customer contact details and consent",
  "review request": "Recent happy customers not yet asked for a review, with contact details and consent",
  "waitlist filler": "Waitlisted customers who asked for an earlier slot, with contact details and consent",
  "welcome sequence": "New customers who have not had their welcome message, with contact details and consent",
  "rebooking nudge": "Regulars who are due again, with contact details and consent",
  "feedback rescue": "Customers whose feedback needs a reply, with contact details and consent",
  "document chase": "Customers with a document still missing, with contact details and consent",
  "deadline warning": "Deadlines coming up, with customer contact details and consent",
  "status update": "Orders or jobs whose status changed, with customer contact details and consent",
  "approval chaser": "Approvals still waiting, with contact details and consent",
  "onboarding pack": "New joiners who have not had their starter pack, with contact details and consent",
  "birthday offer": "Customers whose birthday is due, with contact details and consent",
  "win-back offer": "Lapsed customers who have not had this offer, with contact details and consent",
  "intake logger": "New enquiries to log and acknowledge, with contact details and consent",
  "weekly digest": "This week's cases: new, completed and still open, for the team summary",
  "escalation alert": "Urgent cases needing a senior, with the case details for the team",
  "new order alert": "New orders not yet picked up, with order details for the team",
  "quote follow-up": "Quotes sent with no reply yet, with customer contact details and consent",
  "renewal reminder": "Renewals coming up, with customer contact details and consent",
  "payment receipt": "Payments received without a receipt sent, with customer contact details and consent",
};

/* Business/problem fit: each business is paired only with the 20 of 24
   problems that fit it. The four excluded problems per business are the
   ones it does not have (no trial reminders for a finance team, no
   birthday offers from a law firm, no new-order alerts for a salon).
   30 businesses x 20 fitting problems x 5 triggers x 5 delivery plans
   x 2 follow-ups = exactly 30,000. */
const EXCLUDED_PROBLEMS: Record<string, string[]> = {
  "Gym": ["document chase", "deadline warning", "approval chaser", "new order alert"],
  "Clinic": ["trial reminder", "birthday offer", "new order alert", "quote follow-up"],
  "Online shop": ["trial reminder", "appointment confirmation", "no-show follow-up", "waitlist filler"],
  "Agency": ["trial reminder", "appointment confirmation", "no-show follow-up", "birthday offer"],
  "Bookkeeping firm": ["trial reminder", "appointment confirmation", "no-show follow-up", "birthday offer"],
  "Estate agency": ["trial reminder", "birthday offer", "win-back offer", "new order alert"],
  "Restaurant": ["trial reminder", "document chase", "deadline warning", "approval chaser"],
  "Salon": ["trial reminder", "document chase", "deadline warning", "new order alert"],
  "School": ["approval chaser", "win-back offer", "new order alert", "quote follow-up"],
  "Support team": ["trial reminder", "appointment confirmation", "no-show follow-up", "birthday offer"],
  "Recruitment firm": ["trial reminder", "birthday offer", "win-back offer", "new order alert"],
  "Law firm": ["trial reminder", "birthday offer", "win-back offer", "new order alert"],
  "Logistics company": ["trial reminder", "birthday offer", "rebooking nudge", "waitlist filler"],
  "Event organiser": ["trial reminder", "rebooking nudge", "approval chaser", "intake logger"],
  "Content studio": ["trial reminder", "appointment confirmation", "no-show follow-up", "birthday offer"],
  "Finance team": ["trial reminder", "appointment confirmation", "no-show follow-up", "birthday offer"],
  "Property manager": ["trial reminder", "birthday offer", "win-back offer", "new order alert"],
  "Dental practice": ["trial reminder", "birthday offer", "new order alert", "quote follow-up"],
  "Fitness studio": ["document chase", "deadline warning", "approval chaser", "new order alert"],
  "Boutique hotel": ["trial reminder", "document chase", "deadline warning", "approval chaser"],
  "Tutoring centre": ["approval chaser", "new order alert", "quote follow-up", "win-back offer"],
  "Cleaning company": ["birthday offer", "deadline warning", "approval chaser", "document chase"],
  "Repair workshop": ["trial reminder", "birthday offer", "onboarding pack", "deadline warning"],
  "Coaching practice": ["document chase", "deadline warning", "approval chaser", "new order alert"],
  "Veterinary clinic": ["trial reminder", "new order alert", "quote follow-up", "approval chaser"],
  "Florist": ["trial reminder", "appointment confirmation", "no-show follow-up", "waitlist filler"],
  "Bakery": ["trial reminder", "document chase", "deadline warning", "approval chaser"],
  "Driving school": ["approval chaser", "new order alert", "quote follow-up", "birthday offer"],
  "Photography studio": ["trial reminder", "onboarding pack", "document chase", "weekly digest"],
  "Consultancy": ["trial reminder", "appointment confirmation", "no-show follow-up", "birthday offer"],
};
const ALLOWED_PROBLEM_INDEXES: number[][] = BUSINESSES.map(([business]) => {
  const excluded = new Set(EXCLUDED_PROBLEMS[business] ?? []);
  return PROBLEMS.map(([problem], i) => ({ problem, i }))
    .filter(({ problem }) => !excluded.has(problem))
    .map(({ i }) => i);
});

const TRIGGERS: [string, string, Record<string, string>][] = [
  ["schedule", "Every morning check", { scheduleNote: "Every day at 9am" }],
  ["webhook", "New record arrives", { path: "new-record" }],
  ["schedule", "Weekly Monday batch", { scheduleNote: "Mondays at 8am" }],
  ["webhook", "Record updated", { path: "record-updated" }],
  ["manual", "Start when I press a button", {}],
];

/* Delivery plans: the primary send always reaches the right recipient.
   Customer jobs send WhatsApp or email to the customer (plans 2-4 add a
   team copy on Slack/Telegram). Internal jobs alert the team on
   Slack/Telegram (plans 2-3 add the spreadsheet log, plan 4 alerts
   both team channels). No plan is "log it and tell nobody". */
type DeliveryPlan = {
  label: string; primaryKind: string; primaryName: string;
  secondaryKind?: string; secondaryName?: string;
};
function deliveryPlan(problem: string, channelIdx: number): DeliveryPlan {
  if (isInternalProblem(problem)) {
    return [
      { label: "Slack team alert", primaryKind: "slack", primaryName: "Alert team on Slack" },
      { label: "Telegram team alert", primaryKind: "telegram", primaryName: "Alert team on Telegram" },
      { label: "Slack team alert + spreadsheet log", primaryKind: "slack", primaryName: "Alert team on Slack",
        secondaryKind: "sheets", secondaryName: "Log to spreadsheet" },
      { label: "Telegram team alert + spreadsheet log", primaryKind: "telegram", primaryName: "Alert team on Telegram",
        secondaryKind: "sheets", secondaryName: "Log to spreadsheet" },
      { label: "Slack + Telegram team alerts", primaryKind: "slack", primaryName: "Alert team on Slack",
        secondaryKind: "telegram", secondaryName: "Also alert team on Telegram" },
    ][channelIdx]!;
  }
  return [
    { label: "WhatsApp", primaryKind: "whatsapp", primaryName: "Send WhatsApp message" },
    { label: "email", primaryKind: "email", primaryName: "Send email" },
    { label: "WhatsApp + Slack team copy", primaryKind: "whatsapp", primaryName: "Send WhatsApp message",
      secondaryKind: "slack", secondaryName: "Notify team on Slack" },
    { label: "email + Telegram team copy", primaryKind: "email", primaryName: "Send email",
      secondaryKind: "telegram", secondaryName: "Notify team on Telegram" },
    { label: "WhatsApp + Telegram team copy", primaryKind: "whatsapp", primaryName: "Send WhatsApp message",
      secondaryKind: "telegram", secondaryName: "Notify team on Telegram" },
  ][channelIdx]!;
}
const planKinds = (problem: string, channelIdx: number): string[] => {
  const plan = deliveryPlan(problem, channelIdx);
  return [plan.primaryKind, ...(plan.secondaryKind ? [plan.secondaryKind] : [])];
};
function primaryFields(problem: string, kind: string): Record<string, string> {
  const copy = MESSAGE_COPY[problem]!;
  if (kind === "whatsapp") return { recipientPhoneNumber: "{{customer_phone}}", textBody: copy.body };
  if (kind === "email") return { fromEmail: "{{business_email}}", toEmail: "{{customer_email}}", subject: copy.subject, text: copy.body };
  if (kind === "slack") return { channelId: "#team-alerts", text: copy.body };
  return { chatId: "{{team_chat_id}}", text: copy.body };
}
function secondaryFields(business: string, problem: string, kind: string): Record<string, string> {
  if (kind === "sheets") return { sheetNote: `${business} ${problem} log` };
  const text = isInternalProblem(problem)
    ? MESSAGE_COPY[problem]!.body
    : "Customer message sent. Please pick up any reply and log the outcome.";
  return kind === "slack" ? { channelId: "#team-alerts", text } : { chatId: "{{team_chat_id}}", text };
}

const FOLLOWUPS: [string, string, Record<string, string>][] = [
  ["wait", "Wait one day before the follow-up", { amount: "24" }],
  ["if", "Only continue if still needed", { conditionNote: "Only if not already handled, still needed, consent is present, and the customer has not opted out" }],
];

/* Index decomposition, shared by generatedAt, rank metadata, search and
   Describe matching so they can never disagree about a blueprint. */
type GenParts = {
  premium: boolean; followIdx: number; channelIdx: number;
  triggerIdx: number; problemIdx: number; bizIdx: number;
};
function genParts(index: number): GenParts {
  const bizIdx = Math.floor(index / 1000) % 30;
  const slot = Math.floor(index / 50) % 20;
  return {
    premium: index % 3 === 0,
    followIdx: index % 2,
    channelIdx: Math.floor(index / 2) % 5,
    triggerIdx: Math.floor(index / 10) % 5,
    problemIdx: ALLOWED_PROBLEM_INDEXES[bizIdx]![slot]!,
    bizIdx,
  };
}

export type AgentProfile = {
  name: string; role: string; goal: string; prompt: string; tools: string[];
  memoryFields: string[]; decisionRules: string[]; approvalPoints: string[];
  guardrails: string[]; escalation: string; setupSteps: string[];
  demo: { from: "Customer" | "Agent"; text: string }[];
};

export type GeneratedBlueprint = {
  id: string; index: number; tier: "premium" | "standard";
  title: string; industry: string; business: string;
  problem: string; plain: string; auditBadge: string; security: string;
  setupMinutes: number; costNote: string; agentName: string; agent: AgentProfile;
  draft: BuilderDraft; checklist: string[];
};

const step = (kind: string, name: string, fields: Record<string, string> = {}): BuilderStep =>
  ({ id: `gen-${kind}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, kind, name, fields });


const cap = (v: string) => v.replace(/\b\w/g, (c) => c.toUpperCase()).replace(/Whatsapp/g, "WhatsApp");

function agentProfile(index: number, premium: boolean, business: string, industry: string,
  problem: string, pain: string, channelLabel: string, triggerName: string): AgentProfile {
  const name = `${business} ${cap(problem)} Agent ${index + 1}`;
  const base: AgentProfile = {
    name,
    role: `${industry} assistant for ${problem} at a ${business.toLowerCase()}`,
    goal: `Handle ${problem} promptly and politely, because ${pain}.`,
    prompt: `You are the ${name}. Help with ${problem} for this ${business.toLowerCase()} only. Use only facts the business gave you (prices, hours, policies). Never invent availability, prices or outcomes. Keep replies short, friendly and in plain English. If unsure, say a team member will confirm.`,
    tools: [cap(channelLabel), "Spreadsheet outcome log", "Business facts sheet (prices, hours, policies)"],
    memoryFields: ["Customer name", "Contact detail", "Last message time", "Outcome"],
    decisionRules: [
      `Start when: ${triggerName.toLowerCase()}.`,
      "If the customer already replied or the job is done, stop and log it.",
      "If information is missing, ask one short question, then wait.",
    ],
    approvalPoints: ["First message wording approved by the owner before going live."],
    guardrails: [
      "No invented prices, stock, availability or promises.",
      "No medical, legal or financial advice. Send those cases to a human.",
      "Never ask for passwords, card numbers or API keys in chat.",
    ],
    escalation: "Hand over to a named team member when the customer is angry, asks for a refund, or the agent is unsure twice.",
    setupSteps: [
      "Add your real prices, hours and policies to the facts sheet.",
      `Connect the ${channelLabel} account and the outcome log.`,
      "Approve the message wording and test with dummy data.",
      "Activate and review the first week of conversations.",
    ],
    demo: [
      { from: "Customer", text: "Hi, I need some help please." },
      { from: "Agent", text: `Hello, thanks for messaging. I can help with that, and a team member will confirm anything I cannot verify.` },
    ],
  };
  if (!premium) return base;
  return {
    ...base,
    tools: [...base.tools, "Calendar or booking list", "Human approval inbox", "Error alert channel"],
    memoryFields: [...base.memoryFields, "Preferred channel", "Consent to message", "Previous outcomes", "Do-not-contact flag"],
    decisionRules: [
      ...base.decisionRules,
      "Check consent and do-not-contact before any customer message.",
      "If the case is urgent, high value or sensitive, route to human approval first.",
      "If a send fails, retry once after a wait, then alert the team. Never send twice.",
      "Stop after the follow-up path ends. No endless chasing.",
    ],
    approvalPoints: [
      "Owner approves templates and facts before launch.",
      "Human approves sensitive, refund, complaint and high-value replies before sending.",
      "Weekly review of logged outcomes and escalations.",
    ],
    guardrails: [
      ...base.guardrails,
      "Respect opt-outs immediately and record them in memory.",
      "Keep customer data in the business accounts only; secrets never go in messages or files.",
    ],
    escalation: "Escalate instantly on anger, refund, safety, medical, legal or payment issues, with the full conversation summary attached for the human.",
    setupSteps: [
      ...base.setupSteps,
      "Set the approval inbox owner and escalation contact.",
      "Test the failure path: bad number, missing data and a simulated API error.",
      "Turn on the weekly outcome review.",
    ],
    demo: [
      ...base.demo,
      { from: "Customer", text: "Can you guarantee it today?" },
      { from: "Agent", text: "I cannot promise that without checking. I have asked a team member to confirm for you." },
    ],
  };
}

export function generatedAt(index: number): GeneratedBlueprint {
  /* Overnight QA 25 Dec: out-of-range indexes wrapped modulo the
     catalog (phantom pages fc-gen-99999) or crashed on negatives
     (fc-gen-00000 was a 500). The catalog is exactly 0..29,999. */
  if (!Number.isInteger(index) || index < 0 || index >= GENERATED_COUNT)
    throw new RangeError(`Generated workflow index ${index} is outside 0..${GENERATED_COUNT - 1}.`);
  // 30 businesses x 20 fitting problems x 5 triggers x 5 delivery plans
  // x 2 follow-ups = 30,000. Every third blueprint is premium
  // generated: exactly 10,000 premium, 20,000 standard.
  const { premium, followIdx, channelIdx, triggerIdx, problemIdx, bizIdx } = genParts(index);
  const [business, industry] = BUSINESSES[bizIdx]!;
  const [problem, pain] = PROBLEMS[problemIdx]!;
  const [triggerKind, triggerName, triggerFields] = TRIGGERS[triggerIdx]!;
  const plan = deliveryPlan(problem, channelIdx);
  const internal = isInternalProblem(problem);
  const [followKind, followName, followFields] = FOLLOWUPS[followIdx]!;
  const followLabel = followKind === "wait"
    ? (internal ? "next-day team follow-up" : "next-day follow-up") : "only if needed";
  const title = `${business} ${problem} via ${plan.label} (${triggerName.toLowerCase()}, ${followLabel})`;
  const agent = agentProfile(index, premium, business, industry, problem, pain, plan.label, triggerName);
  const triggerStep = step(triggerKind, triggerName, { ...triggerFields, ...(triggerKind === "webhook" ? { path: `${business.toLowerCase().replace(/[^a-z]+/g, "-")}-${problem.replace(/\s+/g, "-")}${triggerIdx === 3 ? "-updated" : ""}` } : {}) });
  const channelStep = step(plan.primaryKind, plan.primaryName, primaryFields(problem, plan.primaryKind));
  const secondaryStep = plan.secondaryKind && plan.secondaryName
    ? step(plan.secondaryKind, plan.secondaryName, secondaryFields(business, problem, plan.secondaryKind))
    : null;
  /* Scheduled and manual runs fetch the records they act on first, so
     recipients are real rows, not placeholders. Webhook runs carry the
     record in the event. */
  const needsRecipientFetch = triggerKind === "schedule" || triggerKind === "manual";
  const fetchStep = step("fetch", "Get the records to act on", {
    sourceNote: FETCH_COPY[problem]!,
  });
  const logStep = step("sheets", premium ? "Log outcome and agent memory" : "Log outcome", { sheetNote: `${business} ${problem} outcomes${premium ? " and memory" : ""}` });
  /* A spreadsheet secondary step is itself the outcome log; do not add
     a second generic log step for the same job. */
  const outcomeLogStep = secondaryStep?.kind === "sheets" ? secondaryStep : logStep;
  const hasSeparateLog = outcomeLogStep === logStep;
  const onlyIfStep = step("if", "Only continue if still needed", { conditionNote: "Only if not already handled, still needed, consent is present, and the customer has not opted out" });
  const waitStep = step("wait", followName, followFields);
  const followUpStep = step(plan.primaryKind,
    internal ? "Next-day team follow-up" : "Next-day follow-up message",
    plan.primaryKind === "whatsapp"
      ? { recipientPhoneNumber: "{{customer_phone}}", textBody: FOLLOWUP_COPY[problem]! }
      : plan.primaryKind === "email"
        ? { fromEmail: "{{business_email}}", toEmail: "{{customer_email}}", subject: `Re: ${MESSAGE_COPY[problem]!.subject}`, text: FOLLOWUP_COPY[problem]! }
        : plan.primaryKind === "slack"
          ? { channelId: "#team-alerts", text: FOLLOWUP_COPY[problem]! }
          : { chatId: "{{team_chat_id}}", text: FOLLOWUP_COPY[problem]! });
  let steps: BuilderStep[];
  let connections: BuilderConnection[];
  const link = (from: BuilderStep, to: BuilderStep, branch: Branch = "main"): BuilderConnection =>
    ({ fromId: from.id, toId: to.id, branch });
  /* After the primary send: optional team copy / sheet log, then the
     next-day follow-up, then the outcome log. */
  const afterSend: BuilderStep[] = [
    ...(secondaryStep ? [secondaryStep] : []),
    ...(followKind === "wait" ? [waitStep, followUpStep] : []),
  ];
  const afterSendLinks = (): BuilderConnection[] => {
    const chain = [channelStep, ...afterSend];
    const links = chain.slice(1).map((to, i) => link(chain[i]!, to));
    if (hasSeparateLog) links.push(link(chain[chain.length - 1]!, logStep));
    return links;
  };
  if (premium) {
    const prepareStep = step("set", "Prepare customer context", { fieldNote: `Business facts, consent and history for ${problem}` });
    const checkStep = step("if", "Check data is complete", { conditionNote: "Only if contact detail, consent and required facts are present" });
    const agentStep = step("ai", "Agent drafts and decides", { text: agent.prompt });
    const sensitiveStep = step("if", "Sensitive case check", { conditionNote: "Only if this case is sensitive, urgent, a refund, a complaint or high value" });
    const approvalStep = step("approval", "Human approval for sensitive cases", { approverNote: "Named approver checks the agent draft for sensitive, urgent, refund, complaint and high-value cases before anything sends" });
    const alertStep = step("slack", "Alert team if sending fails", { channelId: "#team-alerts", text: `A message failed to send (${problem}). Check the outcome log before retrying so nothing is sent twice.` });
    const missingStep = step("slack", "Alert team: data incomplete", { channelId: "#team-alerts", text: `A case is missing contact detail, consent or facts (${problem}). Nothing was sent; please complete the record.` });
    // The send step must use the agent/approved draft, not silently fall
    // back to fixed copy while claiming the agent decided.
    channelStep.fields = { ...channelStep.fields,
      messageSource: "Send the agent draft from the previous step after any required approval. The wording in this step is the approved fallback only if the agent returns no draft." };
    steps = [
      triggerStep,
      ...(needsRecipientFetch ? [fetchStep] : []),
      prepareStep, checkStep, agentStep, sensitiveStep, approvalStep,
      ...(followKind === "if" ? [onlyIfStep] : []),
      channelStep, ...afterSend,
      alertStep, missingStep,
      ...(hasSeparateLog ? [logStep] : []),
    ];
    const afterApproval = followKind === "if" ? onlyIfStep : channelStep;
    connections = [
      link(triggerStep, needsRecipientFetch ? fetchStep : prepareStep),
      ...(needsRecipientFetch ? [link(fetchStep, prepareStep)] : []),
      link(prepareStep, checkStep),
      link(checkStep, agentStep, "true"),
      link(checkStep, missingStep, "false"),
      link(missingStep, outcomeLogStep),
      link(agentStep, sensitiveStep),
      link(sensitiveStep, approvalStep, "true"),
      link(sensitiveStep, afterApproval, "false"),
      link(approvalStep, afterApproval, "approved"),
      link(approvalStep, outcomeLogStep, "rejected"),
      ...(followKind === "if" ? [link(onlyIfStep, channelStep, "true"), link(onlyIfStep, outcomeLogStep, "false")] : []),
      ...afterSendLinks(),
      link(channelStep, alertStep, "error"),
      ...(followKind === "wait" ? [link(followUpStep, alertStep, "error")] : []),
      ...(hasSeparateLog ? [link(alertStep, logStep)] : []),
    ];
  } else {
    /* Condition before the send, never after it; scheduled and manual
       runs fetch recipients first. False path skips the send straight
       to the log. */
    steps = [
      triggerStep,
      ...(needsRecipientFetch ? [fetchStep] : []),
      ...(followKind === "if" ? [onlyIfStep] : []),
      channelStep, ...afterSend,
      ...(hasSeparateLog ? [logStep] : []),
    ];
    const first = needsRecipientFetch ? fetchStep : followKind === "if" ? onlyIfStep : channelStep;
    connections = [
      link(triggerStep, first),
      ...(needsRecipientFetch ? [link(fetchStep, followKind === "if" ? onlyIfStep : channelStep)] : []),
      ...(followKind === "if" ? [link(onlyIfStep, channelStep, "true"), link(onlyIfStep, outcomeLogStep, "false")] : []),
      ...afterSendLinks(),
    ];
  }
  // Step ids are unique by kind + name in these blueprints; connections
  // reference them directly with explicit branch labels.
  const draft: BuilderDraft = { name: cap(title), steps, connections, agent };
  const valid = validateGenerated(draft) && validateAgent(agent).length === 0;
  const sendDescription = internal
    ? `alerts the team via ${plan.label.toLowerCase()}`
    : `sends the customer a ${plan.primaryKind === "whatsapp" ? "WhatsApp message" : "email"}${plan.secondaryKind ? ` and copies the team on ${plan.secondaryKind === "slack" ? "Slack" : "Telegram"}` : ""}`;
  return {
    id: `${premium ? "FC-PREM" : "FC-GEN"}-${String(index + 1).padStart(5, "0")}`,
    index,
    tier: premium ? "premium" : "standard",
    title: cap(title),
    industry, business, problem,
    plain: `For a ${business.toLowerCase()} where ${pain}. Starts with ${triggerName.toLowerCase()}${needsRecipientFetch ? ", fetches the records to act on" : ""}, ${followKind === "if" ? "checks it is still needed before sending, then " : ""}${sendDescription}, with ${followKind === "wait" ? (internal ? "a next-day team follow-up" : "a next-day follow-up message") : "a skip-to-log path when not needed"} and an outcome log.${premium ? " Premium: data check, agent decision, sensitive-case approval, error-branch failure alert." : ""} Includes its own agent blueprint: ${agent.name}.`,
    auditBadge: valid
      ? premium ? "Premium generated · structure checked" : "Generated · structure checked"
      : "Generated · needs review",
    security: premium
      ? "Consent check, human approval for sensitive cases, opt-out respected, no secrets in file"
      : internal ? "Internal team alert only; no customer message" : "Customer message: approve wording first",
    setupMinutes: premium ? 45 + triggerIdx * 3 + channelIdx * 2 : 15 + triggerIdx * 2 + channelIdx,
    costNote: "Uses your own app accounts; message and AI usage fees may apply. No credit trap: you see the accounts and costs.",
    agentName: agent.name,
    agent,
    draft,
    checklist: premium ? [
      "Approve the agent prompt, facts, prices and message wording.",
      "Connect accounts, approval inbox and error alert channel.",
      "Fill phone, email, sheet and calendar fields for your business.",
      "Test happy path, missing data, opt-out and a simulated send failure.",
      "Activate, review escalations daily for the first week.",
    ] : [
      "Check the wording sounds like your business.",
      "Connect the accounts each step asks for.",
      "Fill phone, email or sheet fields for your business.",
      "Test with dummy data and read every output.",
      "Activate and monitor the first week.",
    ],
  };
}

/** Lightweight ranking metadata without building the full blueprint.
   Overnight QA 25 Dec: rankedPages() built all 30,000 blueprints
   (~2s cold) just for slug/title/score. This computes the same
   values from the component tables; the overnight regression suite
   checks it against generatedAt() across the whole population. */
export function generatedRankMeta(index: number): {
  id: string; title: string; industry: string;
  tier: "premium" | "standard"; score: number;
} {
  if (!Number.isInteger(index) || index < 0 || index >= GENERATED_COUNT)
    throw new RangeError(`Generated workflow index ${index} is outside 0..${GENERATED_COUNT - 1}.`);
  const { premium, followIdx, channelIdx, triggerIdx, problemIdx, bizIdx } = genParts(index);
  const [business, industry] = BUSINESSES[bizIdx]!;
  const [problem, pain] = PROBLEMS[problemIdx]!;
  const [triggerKind, triggerName] = TRIGGERS[triggerIdx]!;
  const plan = deliveryPlan(problem, channelIdx);
  const internal = isInternalProblem(problem);
  const [followKind] = FOLLOWUPS[followIdx]!;
  const followLabel = followKind === "wait"
    ? (internal ? "next-day team follow-up" : "next-day follow-up") : "only if needed";
  const title = cap(`${business} ${problem} via ${plan.label} (${triggerName.toLowerCase()}, ${followLabel})`);
  const needsRecipientFetch = triggerKind === "schedule" || triggerKind === "manual";
  const hasSeparateLog = plan.secondaryKind !== "sheets";
  const stepCount = premium
    ? 1 + (needsRecipientFetch ? 1 : 0) + 5 + (followKind === "if" ? 1 : 0) + 1 +
      (plan.secondaryKind ? 1 : 0) + (followKind === "wait" ? 2 : 0) + 2 + (hasSeparateLog ? 1 : 0)
    : 1 + (needsRecipientFetch ? 1 : 0) + (followKind === "if" ? 1 : 0) + 1 +
      (plan.secondaryKind ? 1 : 0) + (followKind === "wait" ? 2 : 0) + (hasSeparateLog ? 1 : 0);
  const agentName = `${business} ${cap(problem)} Agent ${index + 1}`;
  const sendDescription = internal
    ? `alerts the team via ${plan.label.toLowerCase()}`
    : `sends the customer a ${plan.primaryKind === "whatsapp" ? "WhatsApp message" : "email"}${plan.secondaryKind ? ` and copies the team on ${plan.secondaryKind === "slack" ? "Slack" : "Telegram"}` : ""}`;
  const plain = `For a ${business.toLowerCase()} where ${pain}. Starts with ${triggerName.toLowerCase()}${needsRecipientFetch ? ", fetches the records to act on" : ""}, ${followKind === "if" ? "checks it is still needed before sending, then " : ""}${sendDescription}, with ${followKind === "wait" ? (internal ? "a next-day team follow-up" : "a next-day follow-up message") : "a skip-to-log path when not needed"} and an outcome log.${premium ? " Premium: data check, agent decision, sensitive-case approval, error-branch failure alert." : ""} Includes its own agent blueprint: ${agentName}.`;
  const score = stepCount * 10 + 5 * 2 + (premium ? 6 : 3) + (premium ? 5 : 3) +
    Math.min(20, Math.floor(plain.length / 40));
  return {
    id: `${premium ? "FC-PREM" : "FC-GEN"}-${String(index + 1).padStart(5, "0")}`,
    title, industry, tier: premium ? "premium" : "standard", score,
  };
}

export function validateAgent(agent: AgentProfile): string[] {
  const missing: string[] = [];
  if (!agent.name.trim()) missing.push("name");
  if (!agent.role.trim()) missing.push("role");
  if (!agent.goal.trim()) missing.push("goal");
  if (agent.prompt.trim().length < 80) missing.push("prompt");
  if (!agent.tools.length) missing.push("tools");
  if (!agent.memoryFields.length) missing.push("memoryFields");
  if (!agent.decisionRules.length) missing.push("decisionRules");
  if (!agent.approvalPoints.length) missing.push("approvalPoints");
  if (!agent.guardrails.length) missing.push("guardrails");
  if (!agent.escalation.trim()) missing.push("escalation");
  if (!agent.setupSteps.length) missing.push("setupSteps");
  if (agent.demo.length < 2) missing.push("demo");
  return missing;
}

export function validateGenerated(draft: BuilderDraft): boolean {
  if (!draft.name.trim() || draft.steps.length < 3) return false;
  const kinds = draft.steps.map((s) => s.kind);
  if (!["manual", "schedule", "webhook"].includes(kinds[0]!)) return false;
  if (new Set(draft.steps.map((s) => s.id)).size !== draft.steps.length) return false;
  if (new Set(draft.steps.map((s) => s.name.toLowerCase())).size !== draft.steps.length) return false;
  if (!draft.steps.every((s) => Object.values(s.fields).every((v) => !/(sk-[A-Za-z0-9_-]{16,}|password\s*[:=])/i.test(v)))) return false;
  const conns = draft.connections ?? [];
  const ids = new Set(draft.steps.map((s) => s.id));
  if (!conns.every((c) => ids.has(c.fromId) && ids.has(c.toId))) return false;
  const branchesFrom = (kind: string) => {
    const stepIds = new Set(draft.steps.filter((st) => st.kind === kind).map((st) => st.id));
    return conns.filter((c) => stepIds.has(c.fromId)).map((c) => c.branch);
  };
  // Every condition needs both paths; approval needs both outcomes.
  for (const st of draft.steps.filter((x) => x.kind === "if")) {
    const b = conns.filter((c) => c.fromId === st.id).map((c) => c.branch);
    if (!b.includes("true") || !b.includes("false")) return false;
  }
  for (const st of draft.steps.filter((x) => x.kind === "approval")) {
    const b = conns.filter((c) => c.fromId === st.id).map((c) => c.branch);
    if (!b.includes("approved") || !b.includes("rejected")) return false;
  }
  void branchesFrom;
  // A failure alert may only be reached on an error branch.
  for (const st of draft.steps.filter((x) => /if sending fails/i.test(x.name))) {
    const incoming = conns.filter((c) => c.toId === st.id);
    if (!incoming.length || incoming.some((c) => c.branch !== "error")) return false;
  }
  // Scheduled/manual sends need a recipient fetch before the send.
  const sendIdx = draft.steps.findIndex((st) =>
    ["whatsapp", "email", "slack", "telegram"].includes(st.kind) &&
    !/alert team if|alert team:|notify team|also alert/i.test(st.name));
  if (kinds[0] === "schedule" && sendIdx > 0 && !draft.steps.slice(0, sendIdx).some((st) => st.kind === "fetch")) return false;
  // The only-if-needed condition must sit before the send step.
  const onlyIfIdx = draft.steps.findIndex((st) => /only continue if still needed/i.test(st.name));
  if (onlyIfIdx >= 0 && sendIdx >= 0 && onlyIfIdx > sendIdx) return false;
  if (kinds[0] === "manual" && sendIdx > 0 && !draft.steps.slice(0, sendIdx).some((st) => st.kind === "fetch")) return false;
  // A wait must lead to a follow-up/review step, never straight to log.
  for (const st of draft.steps.filter((x) => x.kind === "wait")) {
    const outs = conns.filter((c) => c.fromId === st.id).map((c) => draft.steps.find((x) => x.id === c.toId));
    if (!outs.length || outs.some((x) => !x || /log outcome/i.test(x.name))) return false;
  }
  // No duplicate generic outcome logs.
  if (draft.steps.filter((st) => /^log outcome/i.test(st.name)).length > 1) return false;
  if (draft.steps.some((st) => st.name === "Log to spreadsheet") &&
      draft.steps.some((st) => /^log outcome/i.test(st.name))) return false;
  return true;
}

/** Generated quality audit (readiness report 25 Dec 2026): a blueprint
    must do what its title says. Checks business/problem fit, recipient,
    channel, message wording for the job, follow-up wording, trigger
    fetch, and that no customer job is team-alert-only or log-only.
    Returns plain issues; the regression suite runs it over all 30,000. */
export function auditGeneratedBlueprint(g: GeneratedBlueprint): string[] {
  const issues: string[] = [];
  const parts = genParts(g.index);
  if (BUSINESSES[parts.bizIdx]![0] !== g.business) issues.push("business does not match index");
  if (PROBLEMS[parts.problemIdx]![0] !== g.problem) issues.push("problem does not match index");
  if ((EXCLUDED_PROBLEMS[g.business] ?? []).includes(g.problem))
    issues.push(`odd combination: ${g.business} does not have ${g.problem}`);
  const plan = deliveryPlan(g.problem, parts.channelIdx);
  if (!g.title.toLowerCase().includes(`via ${plan.label.toLowerCase()}`))
    issues.push("title channel does not match delivery plan");
  const steps = g.draft.steps;
  const primary = steps.find((st) => st.name === plan.primaryName);
  if (!primary || primary.kind !== plan.primaryKind)
    issues.push("primary send step missing or wrong kind");
  if (plan.secondaryKind) {
    const secondary = steps.find((st) => st.name === plan.secondaryName);
    if (!secondary || secondary.kind !== plan.secondaryKind)
      issues.push("secondary team/log step missing or wrong kind");
  }
  const internal = isInternalProblem(g.problem);
  const customerSends = steps.filter((st) => st.kind === "whatsapp" || st.kind === "email");
  if (!internal && !customerSends.length)
    issues.push("customer job has no WhatsApp or email send to the customer");
  if (internal && customerSends.length)
    issues.push("internal job messages the customer");
  const copy = MESSAGE_COPY[g.problem]!;
  const primaryText = primary
    ? `${primary.fields.subject ?? ""} ${primary.fields.textBody ?? primary.fields.text ?? ""}` : "";
  if (primary && !primaryText.includes(copy.body.slice(0, 40)))
    issues.push("primary message wording is not the copy for this job");
  if (/case needs attention/i.test(steps.map((st) => st.fields.text ?? "").join(" ")))
    issues.push("generic case-needs-attention wording remains");
  const followUp = steps.find((st) => /next-day .*follow-up/i.test(st.name));
  if (parts.followIdx === 0) {
    if (!followUp) issues.push("next-day follow-up missing");
    else if (!`${followUp.fields.textBody ?? followUp.fields.text ?? ""}`.includes(FOLLOWUP_COPY[g.problem]!.slice(0, 40)))
      issues.push("follow-up wording is not for this job");
  }
  const triggerKind = steps[0]?.kind;
  if ((triggerKind === "schedule" || triggerKind === "manual") &&
      !steps.some((st) => st.kind === "fetch"))
    issues.push("scheduled/manual run has no recipient fetch");
  if (!validateGenerated(g.draft)) issues.push("structure validation failed");
  return issues;
}

/* Precomputed search haystacks: one per business, problem and channel, so a
   keystroke search over 30,000 blueprints stays a few milliseconds instead
   of rebuilding strings and running regexes for every index. */
const singular = (w: string): string =>
  w.length > 4 && w.endsWith("ies") ? `${w.slice(0, -3)}y`
  : w.length > 3 && w.endsWith("ses") ? w.slice(0, -2)
  : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w;
const hayTokens = (hay: string): Set<string> =>
  new Set(hay.split(/[^a-z0-9-]+/).filter(Boolean).flatMap((w) => [w, singular(w)]));

const BIZ_SYNONYMS: string[] = BUSINESSES.map(([business]) =>
  /\bshop\b|florist/i.test(business) ? "ecommerce cart checkout abandoned order orders store shop retail"
  : /\bgym\b|fitness/i.test(business) ? "gym fitness workout membership trial members"
  : /dental/i.test(business) ? "dentist dentists dental teeth clinic healthcare appointment appointments patient patients booking"
  : /clinic|veterinary/i.test(business) ? "clinic healthcare appointment appointments patient patients booking doctor vet"
  : /finance|bookkeeping/i.test(business) ? "banking finance invoice invoices payment payments accounting bookkeeping quote quotes estimate estimates"
  : /estate|property/i.test(business) ? "real estate property viewing tenant rent landlord"
  : /\brepair\b/i.test(business) ? "repair plumbing plumber plumbers trades tradesperson workshop quote quotes estimate estimates job jobs"
  : /cleaning/i.test(business) ? "cleaning cleaner cleaners quote quotes"
  : /salon/i.test(business) ? "salon hair beauty appointment appointments"
  : /restaurant|bakery|hotel/i.test(business) ? "restaurant food table booking bookings guests"
  : /school|tutoring|driving/i.test(business) ? "school education students parents lessons"
  : /\blaw\b/i.test(business) ? "legal lawyer solicitor intake"
  : /logistics/i.test(business) ? "logistics delivery deliveries shipping driver"
  : "");
const BIZ_HAY: string[] = BUSINESSES.map(([business, ind], i) =>
  `${business} ${ind} ${BIZ_SYNONYMS[i]} agent`.toLowerCase());
const PROBLEM_SEARCH_SYNONYMS: Record<string, string> = {
  "invoice reminder": "invoices billing payment payments overdue",
  "appointment confirmation": "appointments booking bookings confirm confirmed dentist",
  "trial reminder": "trials booking bookings",
  "new lead reply": "leads enquiry enquiries inquiry inquiries prospect reply replies",
  "approval chaser": "approvals approve quote quotes estimate estimates signoff",
  "document chase": "documents paperwork files missing",
  "no-show follow-up": "missed noshow absent rebook",
  "win-back offer": "lapsed abandoned cart checkout winback",
  "review request": "reviews rating ratings",
  "status update": "tracking progress delivery",
  "intake logger": "enquiry enquiries form forms",
  "birthday offer": "birthdays treat offer offers",
  "new order alert": "orders order sale sales alert alerts team slack telegram",
  "quote follow-up": "quotes quote estimates estimate followup chase",
  "renewal reminder": "renewals renew expiry expires deadline",
  "payment receipt": "receipts receipt payment paid thank",
  "weekly digest": "weekly summary report digest team",
  "escalation alert": "urgent escalation priority alert team",
};
const PROBLEM_HAY: string[] = PROBLEMS.map(([problem]) =>
  `${problem.toLowerCase()} ${PROBLEM_SEARCH_SYNONYMS[problem] ?? ""}`);
const BIZ_SEARCH_TOKENS = BIZ_HAY.map(hayTokens);
const PROBLEM_SEARCH_TOKENS = PROBLEM_HAY.map(hayTokens);
/* Delivery-plan search tokens per problem + plan, so "slack" finds
   plans that actually alert Slack and "whatsapp" finds customer
   WhatsApp sends, never a log-only blueprint. */
const PLAN_SEARCH_TOKENS: Set<string>[][] = PROBLEMS.map(([problem]) =>
  [0, 1, 2, 3, 4].map((channelIdx) => {
    const plan = deliveryPlan(problem, channelIdx);
    return hayTokens(`${plan.label} ${planKinds(problem, channelIdx).join(" ")}${planKinds(problem, channelIdx).includes("sheets") ? " sheets spreadsheet log" : ""}`.toLowerCase());
  }));
/* Overnight QA 25 Dec: exact-token sets were rebuilt for every one of
   30,000 indexes on every search (~65ms CPU each; 50 parallel
   searches took 3.1s). Precompute once and cache ranked index lists
   for repeat queries (pagination, load) with a small bounded cache. */
const BIZ_EXACT_TOKENS = BUSINESSES.map(([business]) => hayTokens(business.toLowerCase()));
const INDUSTRY_EXACT_TOKENS = BUSINESSES.map(([, ind]) => hayTokens(ind.toLowerCase()));
const PROBLEM_EXACT_TOKENS = PROBLEMS.map(([problem]) => hayTokens(problem));
const searchCache = new Map<string, { index: number; score: number }[]>();

export function searchGenerated(query: string, industry: string, page: number, perPage = 24, tier: "" | "premium" | "standard" = "") {
  /* Clamp paging inputs: page 0 returned nothing, page -5 returned
     page 1, perPage -1 returned 29,999 items and perPage 0 made
     pages Infinity. Callers validate, the function must not trust. */
  const safePage = Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1;
  const safePerPage = Number.isFinite(perPage) ? Math.min(100, Math.max(1, Math.floor(perPage))) : 24;
  const terms = query.trim().toLowerCase().split(/[^a-z0-9-]+/).filter(Boolean).map(singular);
  /* A punctuation/emoji-only query has no searchable words; it must
     match nothing, not the whole catalog. */
  if (query.trim() && !terms.length) return { total: 0, pages: 1, items: [] };
  const cacheKey = `${terms.join(" ")}|${industry}|${tier}`;
  const cached = searchCache.get(cacheKey);
  if (cached) {
    const start = (safePage - 1) * safePerPage;
    return {
      total: cached.length,
      pages: Math.max(1, Math.ceil(cached.length / safePerPage)),
      items: cached.slice(start, start + safePerPage).map(({ index }) => generatedAt(index)),
    };
  }
  const scored: { index: number; score: number }[] = [];
  for (let i = 0; i < GENERATED_COUNT; i++) {
    if (tier === "premium" && i % 3 !== 0) continue;
    if (tier === "standard" && i % 3 === 0) continue;
    const parts = genParts(i);
    const bizIdx = parts.bizIdx;
    if (industry && BUSINESSES[bizIdx]![1] !== industry) continue;
    let score = 0;
    if (terms.length) {
      const tierWord = i % 3 === 0 ? "premium" : "standard";
      const bizSet = BIZ_SEARCH_TOKENS[bizIdx]!;
      const problemSet = PROBLEM_SEARCH_TOKENS[parts.problemIdx]!;
      const channelSet = PLAN_SEARCH_TOKENS[parts.problemIdx]![parts.channelIdx]!;
      const bizExact = BIZ_EXACT_TOKENS[bizIdx]!;
      const industryExact = INDUSTRY_EXACT_TOKENS[bizIdx]!;
      const problemExact = PROBLEM_EXACT_TOKENS[parts.problemIdx]!;
      const plan = deliveryPlan(PROBLEMS[parts.problemIdx]![0], parts.channelIdx);
      const channelExact = plan.primaryKind;
      const termMatches = (t: string) => t === tierWord || [bizSet, problemSet, channelSet].some((set) =>
        set.has(t) || (t.length >= 3 && [...set].some((tok) => tok.startsWith(t))) ||
        /* "app" must find appointment/approval/WhatsApp flows. */
        ((t === "app" || t === "apps") &&
          ["appointment", "approval", "whatsapp", "application"].some((syn) => set.has(syn))));
      if (!terms.every(termMatches)) continue;
      // Rank, do not return raw index order: exact business/problem words
      // beat synonym-only matches, so "dentist" surfaces dental first and
      // "plumbing quotes" surfaces quote follow-up before trial reminders.
      for (const t of terms) {
        if (bizExact.has(t)) score += 12;
        else if (industryExact.has(t)) score += 7;
        else if (bizSet.has(t)) score += 6;
        if (problemExact.has(t)) score += 11;
        else if (problemSet.has(t)) score += 6;
        if (t === channelExact) score += 5;
        else if (plan.secondaryKind && t === plan.secondaryKind) score += 3;
        else if (channelSet.has(t)) score += 2;
        if (t === tierWord) score += 2;
      }
      // Prefer customer channels for customer-word queries on ties.
      if (channelExact === "whatsapp" || channelExact === "email") score += 0.5;
    }
    scored.push({ index: i, score });
  }
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  if (searchCache.size >= 64) searchCache.clear();
  searchCache.set(cacheKey, scored);
  const total = scored.length;
  const start = (safePage - 1) * safePerPage;
  const items = scored.slice(start, start + safePerPage).map(({ index }) => generatedAt(index));
  return { total, pages: Math.max(1, Math.ceil(total / safePerPage)), items };
}

/* Describe-to-Build matching: score every blueprint in the tier by weighted
   word overlap (business, problem, industry, channel, plain-English pain)
   using only index math, then build just the winner. Returns null when
   nothing matches at all, instead of recommending an unrelated workflow. */
const STOPWORDS = new Set(["the", "and", "for", "with", "our", "your", "you", "are", "have", "has", "need", "needs", "want", "wants", "when", "then", "that", "this", "from", "into", "every", "all", "not", "but", "get", "gets", "per", "via", "new", "one", "two", "day", "days", "company", "business", "team", "sending", "send", "sends", "using", "use", "help", "please", "really", "just", "also", "one"]);
const tokenize = (text: string): string[] =>
  text.toLowerCase().split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w))
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));
const tokenSet = (text: string) => new Set(tokenize(text));
const BIZ_TOKENS = BUSINESSES.map(([business], i) => tokenSet(`${business} ${BIZ_SYNONYMS[i]}`));
const INDUSTRY_TOKENS = BUSINESSES.map(([, ind]) => tokenSet(ind));
const PROBLEM_SYNONYMS: Record<string, string> = {
  "trial reminder": "trial booking show",
  "appointment confirmation": "appointment booking confirm",
  "no-show follow-up": "missed noshow absent",
  "new lead reply": "lead enquiry inquiry prospect",
  "invoice reminder": "unpaid overdue payment billing",
  "review request": "review rating stars",
  "waitlist filler": "waitlist cancellation slot gap",
  "welcome sequence": "welcome signup joined",
  "rebooking nudge": "rebook regular return",
  "feedback rescue": "unhappy complaint rating bad",
  "document chase": "missing paperwork documents files",
  "deadline warning": "deadline due late",
  "status update": "status tracking progress where",
  "approval chaser": "approval approve signoff waiting quote estimate",
  "onboarding pack": "onboarding starter joiner welcome",
  "birthday offer": "birthday treat",
  "win-back offer": "abandoned cart checkout lapsed winback return",
  "intake logger": "intake enquiry form incomplete",
  "weekly digest": "weekly summary report digest team",
  "escalation alert": "urgent escalation priority alert team",
  "new order alert": "order sale purchase alert team slack telegram",
  "quote follow-up": "quote estimate follow chase quiet",
  "renewal reminder": "renewal renew expiry lapse",
  "payment receipt": "receipt payment paid thank",
};
const PROBLEM_TOKENS = PROBLEMS.map(([problem]) => tokenSet(`${problem} ${PROBLEM_SYNONYMS[problem] ?? ""}`));
const PAIN_TOKENS = PROBLEMS.map(([, pain]) => tokenSet(pain));
const PLAN_TOKENS: Set<string>[][] = PROBLEMS.map(([problem]) =>
  [0, 1, 2, 3, 4].map((channelIdx) =>
    tokenSet(`${deliveryPlan(problem, channelIdx).label} ${planKinds(problem, channelIdx).join(" ")}`)));

export function bestGeneratedMatch(text: string, tier: "premium" | "standard"): GeneratedBlueprint | null {
  const words = [...new Set(tokenize(text))];
  if (!words.length) return null;
  const anyBizHit = words.some((w) => BIZ_TOKENS.some((set) => set.has(w)) || INDUSTRY_TOKENS.some((set) => set.has(w)));
  let bestIndex = -1;
  let bestScore = 0;
  for (let i = 0; i < GENERATED_COUNT; i++) {
    if (tier === "premium" ? i % 3 !== 0 : i % 3 === 0) continue;
    const parts = genParts(i);
    const biz = BIZ_TOKENS[parts.bizIdx]!;
    const ind = INDUSTRY_TOKENS[parts.bizIdx]!;
    const problem = PROBLEM_TOKENS[parts.problemIdx]!;
    const pain = PAIN_TOKENS[parts.problemIdx]!;
    const channel = PLAN_TOKENS[parts.problemIdx]![parts.channelIdx]!;
    let score = 0;
    let coreHit = false;
    for (const w of words) {
      if (biz.has(w)) { score += 3; coreHit = true; }
      if (problem.has(w)) { score += 3; coreHit = true; }
      if (ind.has(w)) score += 2;
      if (channel.has(w)) score += 2;
      if (pain.has(w)) score += 1;
    }
    // Intent phrases beat generic shared words: "follow up quotes" is an
    // approval/quote chase, not a no-show follow-up; "appointment
    // reminders" is confirmation, not a trial reminder.
    const problemName = PROBLEMS[parts.problemIdx]![0];
    const lower = text.toLowerCase();
    if (problemName === "quote follow-up" && /\bquotes?\b|\bestimates?\b/.test(lower)) score += 6;
    if (problemName === "appointment confirmation" && /\bappointments?\b/.test(lower)) score += 4;
    if (problemName === "invoice reminder" && /\binvoices?\b|\bunpaid\b/.test(lower)) score += 4;
    if (problemName === "new lead reply" && /\benquir|\binquir|\bleads?\b/.test(lower)) score += 2;
    if (problemName === "birthday offer" && /\bbirthdays?\b/.test(lower)) score += 6;
    if (problemName === "review request" && /\breviews?\b/.test(lower)) score += 6;
    if (problemName === "trial reminder" && /\btrials?\b/.test(lower)) score += 4;
    if (problemName === "new order alert" && /\borders?\b/.test(lower) &&
        /\b(slack|telegram|team|alert)\b/.test(lower)) score += 8;
    /* An explicit channel in the request must win: a Slack team alert
       never recommends a customer WhatsApp blueprint, and a review by
       email never recommends WhatsApp first. */
    const plan = deliveryPlan(problemName, parts.channelIdx);
    for (const kind of ["whatsapp", "email", "slack", "telegram"]) {
      if (!words.includes(kind)) continue;
      if (plan.primaryKind === kind) score += 5;
      else if (plan.secondaryKind === kind) score += 2;
      else score -= 4;
    }
    // No business named: prefer a generic operator over an arbitrary
    // specific trade (a plain "enquiries reply slowly" is not a gym).
    if (!anyBizHit && ["Support team", "Agency", "Consultancy"].includes(BUSINESSES[parts.bizIdx]![0])) score += 0.5;
    if (coreHit && score > bestScore) { bestScore = score; bestIndex = i; }
  }
  return bestIndex >= 0 && bestScore >= 3 ? generatedAt(bestIndex) : null; // no match beats a wrong match
}

export const GENERATED_INDUSTRIES = [...new Set(BUSINESSES.map(([, ind]) => ind))];
