/* Free workflow builder logic: plain-English palette -> FlowCheck blueprint JSON.
   Pure functions so export can be tested against the Fix Tools checker. */

export type BuilderField = { key: string; label: string; placeholder: string; multiline?: boolean; required?: boolean };
export type PaletteItem = {
  kind: string; label: string; plain: string; group: "Start (trigger)" | "Send a message" | "Save or fetch data" | "Think and decide";
  isTrigger?: boolean;
  fields: BuilderField[]; needsAccount?: string; note?: string;
};
export type BuilderStep = { id: string; kind: string; name: string; fields: Record<string, string> };
export type Branch = "main" | "true" | "false" | "approved" | "rejected" | "error" | "loop";
export type BuilderConnection = { fromId: string; toId: string; branch: Branch };
export type DraftAgent = {
  name: string; role: string; goal: string; prompt: string; tools: string[];
  memoryFields: string[]; decisionRules: string[]; approvalPoints: string[];
  guardrails: string[]; escalation: string; setupSteps: string[];
  demo: { from: "Customer" | "Agent"; text: string }[];
};
export type NodePosition = { x: number; y: number };
export type BuilderDraft = { name: string; steps: BuilderStep[]; connections?: BuilderConnection[]; layout?: Record<string, NodePosition>; agent?: DraftAgent };

export const PALETTE: PaletteItem[] = [
  { kind: "manual", label: "Start when I press a button", plain: "You run it by hand. Best for your first test.", group: "Start (trigger)", isTrigger: true, fields: [] },
  { kind: "schedule", label: "Start on a schedule", plain: "Runs by itself at set times, like every morning at 9.", group: "Start (trigger)", isTrigger: true,
    fields: [{ key: "scheduleNote", label: "When should it run? (note for yourself, set the exact time in setup)", placeholder: "Every day at 9am", required: true }],
    note: "Set the exact time and timezone during setup." },
  { kind: "webhook", label: "Start when another app sends news", plain: "A webhook: you get a special web address, another app sends news there to start this.", group: "Start (trigger)", isTrigger: true,
    fields: [{ key: "path", label: "Webhook name (letters and dashes, no spaces)", placeholder: "new-trial-booking", required: true }],
    note: "Add authentication to the webhook before going live." },
  { kind: "whatsapp", label: "Send a WhatsApp message", plain: "Sends a WhatsApp message from your business number.", group: "Send a message", needsAccount: "WhatsApp Business Cloud (Meta)",
    fields: [
      { key: "recipientPhoneNumber", label: "Send to (phone number with country code)", placeholder: "+44 7000 000000", required: true },
      { key: "textBody", label: "Message text", placeholder: "Hi! Reminder: your trial is tomorrow at 7pm.", multiline: true, required: true },
    ],
    note: "Pick your sender business number during setup. Outside the 24-hour window after a customer messages you, WhatsApp needs a Meta-approved template message." },
  { kind: "email", label: "Send an email", plain: "Sends a normal email from your mailbox.", group: "Send a message", needsAccount: "Your email (SMTP) account",
    fields: [
      { key: "fromEmail", label: "From email address", placeholder: "hello@yourbusiness.com", required: true },
      { key: "toEmail", label: "To email address", placeholder: "customer@example.com", required: true },
      { key: "subject", label: "Subject", placeholder: "Your appointment reminder", required: true },
      { key: "text", label: "Email text", placeholder: "Hi, this is a reminder about tomorrow.", multiline: true, required: true },
    ] },
  { kind: "slack", label: "Send a Slack message", plain: "Posts a message into a Slack channel.", group: "Send a message", needsAccount: "Slack",
    fields: [
      { key: "channelId", label: "Channel name", placeholder: "#general", required: true },
      { key: "text", label: "Message text", placeholder: "New booking just came in.", multiline: true, required: true },
    ] },
  { kind: "telegram", label: "Send a Telegram message", plain: "Sends a Telegram message through your bot.", group: "Send a message", needsAccount: "Telegram bot",
    fields: [
      { key: "chatId", label: "Chat ID", placeholder: "123456789", required: true },
      { key: "text", label: "Message text", placeholder: "New lead just arrived.", multiline: true, required: true },
    ] },
  { kind: "sheets", label: "Add a row to Google Sheets", plain: "Saves one new row in a spreadsheet, like a log book.", group: "Save or fetch data", needsAccount: "Google Sheets",
    fields: [{ key: "sheetNote", label: "Which spreadsheet?", placeholder: "Trial bookings sheet", required: true }],
    note: "During setup, pick the spreadsheet, the sheet tab and which columns to fill." },
  { kind: "calendar", label: "Create a calendar event", plain: "Books an event into Google Calendar.", group: "Save or fetch data", needsAccount: "Google Calendar",
    fields: [
      { key: "summary", label: "Event title", placeholder: "Free trial session", required: true },
      { key: "start", label: "Starts (note for yourself, set the exact date and time in setup)", placeholder: "Tomorrow 19:00", required: true },
    ], note: "During setup, pick the calendar and set the exact start and end date/time. Your note travels with the step." },
  { kind: "http", label: "Call another app's API", plain: "Asks another app or website for data, or sends data to it. For when there is no ready-made step.", group: "Save or fetch data",
    fields: [
      { key: "method", label: "Method (GET asks for data, POST sends data)", placeholder: "GET", required: true },
      { key: "url", label: "Web address (URL)", placeholder: "https://example.com/api/bookings", required: true },
    ],
    note: "Never paste API keys into a file you share. Add them as a credential during setup instead." },
  { kind: "fetch", label: "Get the records (customers, bookings, invoices)", plain: "Fetches the list this workflow acts on, for example tomorrow's bookings or unpaid invoices, so later steps have real recipients instead of placeholders.", group: "Save or fetch data", needsAccount: "Your booking, shop, sheet or CRM list",
    fields: [
      { key: "sourceNote", label: "Which list, and which records? (note for yourself, connect the exact list in setup)", placeholder: "Tomorrow's trial bookings with phone numbers and consent", required: true },
    ], note: "Connect the real list during setup and filter to records that are due and consented." },
  { kind: "approval", label: "Human approval before sending", plain: "Pauses and asks a named person to approve. Approved continues to the send step; rejected skips the send and goes to the log.", group: "Think and decide",
    fields: [
      { key: "approverNote", label: "Who approves, and what must they check?", placeholder: "Owner approves sensitive, refund or complaint replies", required: true },
    ], note: "Set the approval inbox owner during setup. Nothing on the approved path sends before approval." },
  { kind: "ai", label: "Ask AI to write or decide", plain: "An AI agent step. You connect your own AI account to it during setup.", group: "Think and decide", needsAccount: "Your own AI account",
    fields: [{ key: "text", label: "What should the AI do? Write it like instructions to a helper", placeholder: "Reply to this enquiry politely using only these prices: ...", multiline: true, required: true }],
    note: "Connect your AI account during setup, or this step cannot run." },
  { kind: "if", label: "Only continue if… (condition)", plain: "Checks something before anything sends. True continues to the next step; false skips the send and goes to the log step.", group: "Think and decide",
    fields: [{ key: "conditionNote", label: "What must be true? (note for yourself, set the exact check in setup)", placeholder: "Only if the customer booked a trial", required: true }] },
  { kind: "wait", label: "Wait before the next step", plain: "Pauses, for example wait 1 day before sending a reminder.", group: "Think and decide",
    fields: [{ key: "amount", label: "Wait how many hours?", placeholder: "24", required: true }] },
  { kind: "loop", label: "Repeat for each item (loop)", plain: "Goes through a list in small batches. Steps after it run for each batch, then it comes back for the next batch.", group: "Think and decide",
    fields: [{ key: "batchSize", label: "How many items at a time?", placeholder: "10", required: true }],
    note: "The last step of the loop returns to this step to fetch the next batch." },
  { kind: "merge", label: "Combine two lists (merge)", plain: "Joins data arriving from two paths into one list for the steps after it.", group: "Think and decide",
    fields: [{ key: "mergeNote", label: "What are you combining? (note for yourself)", placeholder: "Orders from the shop and orders from email", required: true }],
    note: "Connect the second path to Merge's second input during setup." },
  { kind: "code", label: "Run a small piece of code", plain: "JavaScript that transforms the data. It runs only where you deploy it, never here. Only paste code you understand.", group: "Think and decide",
    fields: [{ key: "jsCode", label: "JavaScript code (return the items)", placeholder: "return $input.all();", multiline: true, required: true }],
    note: "Never paste API keys or passwords into code. Add them as credentials during setup instead." },
  { kind: "set", label: "Write down a value", plain: "Saves a value (a name, a price, a note) for later steps to use.", group: "Think and decide",
    fields: [
      { key: "fieldNote", label: "What value? (note for yourself, set it exactly in setup)", placeholder: "Gym name = Riverside Fitness", required: true },
    ] },
];

export const paletteByKind = (kind: string): PaletteItem => PALETTE.find((p) => p.kind === kind) ?? PALETTE[0]!;

let counter = 0;
export const newStep = (kind: string): BuilderStep => {
  const item = paletteByKind(kind);
  counter += 1;
  return { id: `step-${Date.now()}-${counter}`, kind, name: item.label, fields: {} };
};

export type BuilderTemplate = { id: string; label: string; plain: string; draft: BuilderDraft };
const step = (kind: string, name: string, fields: Record<string, string> = {}): BuilderStep => ({ id: `tpl-${kind}-${name}`, kind, name, fields });

export const TEMPLATES: BuilderTemplate[] = [
  {
    id: "gym", label: "Gym trial reminder", plain: "Every day, remind tomorrow's trial members on WhatsApp and log it in a sheet.",
    draft: { name: "Gym trial reminder", steps: [
      step("schedule", "Every morning", { scheduleNote: "Every day at 9am" }),
      step("fetch", "Get tomorrow's trial bookings", { sourceNote: "Trial bookings for tomorrow with phone numbers and consent" }),
      step("whatsapp", "Remind trial member", { recipientPhoneNumber: "{{customer_phone}}", textBody: "Hi! Reminder: your free trial is tomorrow. Reply here if you need to move it." }),
      step("sheets", "Log reminder sent", { sheetNote: "Trial bookings sheet" }),
    ] },
  },
  {
    id: "clinic", label: "Appointment reminder", plain: "When a booking arrives, confirm by WhatsApp and add it to the calendar.",
    draft: { name: "Appointment reminder", steps: [
      step("webhook", "New booking arrives", { path: "new-appointment" }),
      step("calendar", "Book into calendar", { summary: "Customer appointment", start: "Set from booking" }),
      step("whatsapp", "Confirm to customer", { recipientPhoneNumber: "{{customer_phone}}", textBody: "Hello, your appointment is confirmed. Reply here to reschedule." }),
    ] },
  },
  {
    id: "ecommerce", label: "Shop abandoned-cart nudge", plain: "Wait a day after a cart is left, then send one helpful email.",
    draft: { name: "Abandoned cart nudge", steps: [
      step("webhook", "Cart left behind", { path: "abandoned-cart" }),
      step("wait", "Wait one day", { amount: "24" }),
      step("email", "Send one helpful email", { fromEmail: "{{business_email}}", toEmail: "{{customer_email}}", subject: "Still thinking it over?", text: "Hi, you left something in your basket. Here is your checkout link when you are ready." }),
    ] },
  },
  {
    id: "blank", label: "Start blank", plain: "An empty canvas. Add a start step first, then what happens next.",
    draft: { name: "My workflow", steps: [] },
  },
];

/** Start from a problem sentence. Mirrors the server rules builder
    (server/src/flowConvert.ts): intent first, so trigger, recipient,
    channel, condition and message match the typed request. The
    readiness regression suite checks both builders on every example. */
const has = (text: string, ...words: string[]) =>
  words.some((w) => new RegExp(`\\b${w}\\b`).test(text));

/* Describe-to-Build intent engine (readiness report 25 Dec 2026).
   The old rules builder had one specific message (unpaid invoice) and
   sent everything else a generic "thanks for getting in touch", to the
   customer, from a button. That made a gym trial reminder, a dental
   reminder, a review request, a birthday offer and a Slack team alert
   all wrong in trigger, recipient and wording. Now the request is
   classified into an intent first, and trigger, recipient, channel,
   condition and message all come from that intent. An explicit channel
   or recipient in the typed request always beats the app/output
   pickers, so "by email" is never overridden by a default WhatsApp
   chip, and "alert my team on Slack" never messages the customer. */

type DescribeOpts = { industry?: string; apps?: string[]; output?: string };
type CustomerChannel = "whatsapp" | "email";
type TeamChannel = "slack" | "telegram";

type Intent = {
  id: string;
  triggerKind: "schedule" | "webhook" | "manual";
  triggerName: string;
  triggerFields: Record<string, string>;
  fetchName?: string;
  fetchNote?: string;
  conditionName?: string;
  conditionNote?: string;
  conditionField?: { field: string; equals?: string; contains?: string };
  recipient: "customer" | "team" | "both";
  customerChannel: CustomerChannel;
  teamChannel: TeamChannel;
  sendName: string;
  subject: string;
  message: string;
  teamMessage?: string;
  waitBeforeHours?: number;
  followUpName: string;
  followUpSubject: string;
  followUpMessage: string;
  keywords: RegExp;
};

function detectIntent(problem: string, opts: DescribeOpts): Intent {
  const p = ` ${problem.toLowerCase()} `;
  const apps = (opts.apps ?? []).map((a) => a.toLowerCase());
  const output = (opts.output ?? "").toLowerCase();
  const explicitCustomer: CustomerChannel | null =
    has(p, "whatsapp") && !has(p, "email", "mail") ? "whatsapp"
    : has(p, "email", "mail") && !has(p, "whatsapp") ? "email" : null;
  const explicitTeam: TeamChannel | null =
    has(p, "telegram") && !has(p, "slack") ? "telegram"
    : has(p, "slack") ? "slack" : null;
  const appCustomer: CustomerChannel | null =
    apps.includes("email") && !apps.includes("whatsapp") ? "email"
    : apps.includes("whatsapp") && !apps.includes("email") ? "whatsapp" : null;
  const appTeam: TeamChannel | null =
    apps.includes("telegram") && !apps.includes("slack") ? "telegram"
    : apps.includes("slack") ? "slack" : null;
  const channel = (fallback: CustomerChannel): CustomerChannel =>
    explicitCustomer ?? appCustomer ?? fallback;
  const teamChannel: TeamChannel = explicitTeam ?? appTeam ?? "slack";
  const teamAsked =
    /\b(alert|notify|tell|message|ping)\b[^.]*\b(my team|the team|our team|staff)\b/.test(p) ||
    /\b(team|staff)\b[^.]*\b(alert|notification)\b/.test(p) ||
    output.includes("alert my team") ||
    (explicitTeam !== null && !explicitCustomer &&
      !/\b(customer|customers|client|clients|member|members|patient|patients)\b[^.]*\b(whatsapp|email)\b/.test(p));
  const customerAlsoAsked = teamAsked && explicitCustomer !== null &&
    /\b(customer|customers|client|clients|member|members|patient|patients|them)\b/.test(p);
  const recipient: Intent["recipient"] = teamAsked
    ? (customerAlsoAsked ? "both" : "team") : "customer";
  const dayBefore = /day before|tomorrow|24 hours before/.test(p);
  const weekly = has(p, "weekly") || /every monday|each monday|once a week/.test(p);
  const daily = has(p, "daily", "every") || /every morning|each morning|every day/.test(p);
  const manual = /press a button|by hand|manually|when i run/.test(p);
  const schedule = (name: string, note: string) => ({
    triggerKind: "schedule" as const, triggerName: name,
    triggerFields: { scheduleNote: note },
  });
  const morning = schedule("Every morning check", "Every day at 9am");
  const monday = schedule("Weekly Monday check", "Mondays at 8am");
  const webhook = (name: string, path: string) => ({
    triggerKind: "webhook" as const, triggerName: name, triggerFields: { path },
  });
  const byHand = {
    triggerKind: "manual" as const, triggerName: "Start when I press a button",
    triggerFields: {} as Record<string, string>,
  };
  const timed = (fallback: ReturnType<typeof schedule>) =>
    manual ? byHand : weekly ? monday : fallback;
  const base = {
    recipient, teamChannel,
    customerChannel: channel("whatsapp"),
    followUpName: "If no reply, send a gentle nudge",
    followUpSubject: "Just checking in",
    followUpMessage: "Hi {{customer_name}}, just checking you got our last message. Happy to help whenever you are ready, no pressure at all.",
  };

  if (teamAsked && has(p, "order", "orders", "sale", "sales", "purchase", "purchases"))
    return { ...base, id: "team-order-alert",
      ...webhook("New order arrives", "new-order"),
      fetchName: "Get the order details",
      fetchNote: "The new order: order number, items, total and customer name",
      sendName: teamChannel === "slack" ? "Alert my team on Slack" : "Alert my team on Telegram",
      subject: "New order",
      message: "New order {{order_id}} just arrived: {{product}} ({{quantity}}), total {{total}}, from {{customer_name}}. Please pick it up and log the outcome.",
      teamMessage: "New order {{order_id}} just arrived: {{product}} ({{quantity}}), total {{total}}, from {{customer_name}}. Please pick it up and log the outcome.",
      followUpName: "If not picked up, alert the team again",
      followUpMessage: "Reminder: order {{order_id}} still needs picking up. Please claim it and log the outcome.",
      keywords: /order/i };
  if (has(p, "birthday", "birthdays"))
    return { ...base, id: "birthday-offer", customerChannel: channel("whatsapp"),
      ...timed(morning),
      fetchName: dayBefore ? "Get clients with a birthday tomorrow" : "Get clients with a birthday today",
      fetchNote: `Clients whose birthday is ${dayBefore ? "tomorrow" : "today"}, with contact details and permission to message them`,
      conditionName: "Only on their birthday",
      conditionNote: "Only if it really is their birthday, we have not sent this year's birthday message, and they have not opted out",
      sendName: "Send birthday offer",
      subject: "Happy birthday: a treat for you",
      message: "Happy birthday {{customer_name}}! As a thank you for being a customer, here is a birthday treat for you: {{offer}}. Reply here to claim it before it expires.",
      followUpName: "If no reply, remind about the birthday treat",
      followUpSubject: "Your birthday treat is still waiting",
      followUpMessage: "Hi {{customer_name}}, your birthday treat ({{offer}}) is still waiting. Reply here to claim it before it expires.",
      keywords: /birthday/i };
  if (has(p, "review", "reviews", "rating", "ratings"))
    return { ...base, id: "review-request", customerChannel: channel("email"),
      ...(/after|when|once/.test(p) && has(p, "appointment", "visit", "job", "purchase", "order", "completed", "finished", "done")
        ? webhook("Visit or job completed", "job-completed") : timed(morning)),
      fetchName: "Get happy customers to ask",
      fetchNote: "Customers who recently visited or bought and were happy, with contact details and permission to message them",
      conditionName: "Only happy customers, asked once",
      conditionNote: "Only if the customer was happy, we have not asked them for a review before, and they have not opted out",
      sendName: "Ask for a review",
      subject: "How did we do? A quick review would help",
      message: "Hi {{customer_name}}, thanks for choosing us. If you were happy, would you leave us a quick Google review? It takes a minute and really helps: {{review_link}}. Thank you!",
      followUpName: "If no review yet, ask once more",
      followUpSubject: "One minute: how did we do?",
      followUpMessage: "Hi {{customer_name}}, just a gentle nudge: if you were happy with us, a quick review here would mean a lot: {{review_link}}. No pressure if not.",
      keywords: /review/i };
  if (has(p, "invoice", "invoices", "unpaid", "overdue") ||
      (has(p, "payment", "payments") && has(p, "remind", "reminder", "chase", "due", "late", "overdue")))
    return { ...base, id: "invoice-reminder", customerChannel: channel("email"),
      ...timed(morning),
      fetchName: "Get unpaid invoices",
      fetchNote: "Due and overdue invoices with customer contact details and permission to message them",
      conditionName: "Only if still unpaid",
      conditionNote: "Only if the invoice is still unpaid, not already reminded today, and the customer has not opted out",
      conditionField: { field: "status", contains: "unpaid" },
      sendName: "Send payment reminder",
      subject: "Friendly reminder: an invoice is due",
      message: "Hi {{customer_name}}, a polite reminder that invoice {{invoice}} ({{amount}}) is now due. If you have already paid, please ignore this. Reply here if anything looks wrong.",
      followUpName: "If still unpaid, remind once more",
      followUpSubject: "Still open: your invoice",
      followUpMessage: "Hi {{customer_name}}, checking in once more about invoice {{invoice}} ({{amount}}). If anything looks wrong, reply here and we will sort it out together.",
      keywords: /invoice|payment/i };
  if (has(p, "quote", "quotes", "estimate", "estimates"))
    return { ...base, id: "quote-follow-up", customerChannel: channel("whatsapp"),
      ...timed(morning),
      fetchName: "Get quotes awaiting reply",
      fetchNote: "Quotes sent with no reply yet, with customer contact details and permission to message them",
      conditionName: "Only if no reply yet",
      conditionNote: "Only if the customer has not replied, the quote is still open, and we have not followed up before",
      conditionField: { field: "replied", equals: "no" },
      sendName: "Follow up the quote",
      subject: "Checking you received our quote",
      message: "Hi {{customer_name}}, checking you received our quote. Happy to answer questions or adjust it to fit your budget. Reply here whenever you are ready.",
      followUpName: "If no reply, nudge about the quote",
      followUpSubject: "Your quote is still open",
      followUpMessage: "Hi {{customer_name}}, your quote is still open whenever you are ready. Reply here with any questions, no pressure at all.",
      keywords: /quote|estimate/i };
  if (has(p, "trial", "trials") || (has(p, "gym", "fitness") && has(p, "member", "members", "visit", "class", "session")))
    return { ...base, id: "trial-reminder", customerChannel: channel("whatsapp"),
      ...(/when|once/.test(p) && has(p, "book", "booked", "booking", "signs", "joins") && !has(p, "remind", "reminder")
        ? webhook("Trial booked", "trial-booked") : timed(morning)),
      fetchName: dayBefore || has(p, "remind", "reminder", "forget", "show")
        ? "Get tomorrow's trial bookings" : "Get upcoming trial bookings",
      fetchNote: "Trial bookings coming up, with member names, phone numbers and permission to message them",
      conditionName: "Only if the trial is still booked",
      conditionNote: "Only if the trial is still booked, not cancelled, not already reminded, and the member has not opted out",
      sendName: "Remind trial member",
      subject: "Reminder: your trial visit is coming up",
      message: "Hi {{customer_name}}, a friendly reminder that your trial visit is tomorrow at {{appointment_time}}. Reply here if you need to move it, and we will find a time that suits you.",
      followUpName: "If no reply, check the trial still suits",
      followUpSubject: "Still good for your trial?",
      followUpMessage: "Hi {{customer_name}}, just checking your trial visit still suits you. Reply here to keep it or move it to a better time.",
      keywords: /trial/i };
  if (has(p, "appointment", "appointments", "booking", "bookings", "visit", "visits") ||
      (has(p, "dental", "dentist", "clinic", "salon") && has(p, "remind", "reminder", "confirm", "patient", "patients", "client", "clients")))
    return { ...base, id: "appointment-reminder", customerChannel: channel("whatsapp"),
      ...(/confirm/.test(p) && /when|once|new booking|booking arrives/.test(p) && !dayBefore
        ? webhook("New booking arrives", "new-booking") : timed(morning)),
      fetchName: dayBefore || has(p, "remind", "reminder")
        ? "Get tomorrow's appointments" : "Get upcoming appointments",
      fetchNote: "Appointments coming up, with customer names, contact details and permission to message them",
      conditionName: "Only if still booked",
      conditionNote: "Only if the appointment is still booked, not cancelled, not already reminded, and the customer has not opted out",
      sendName: /confirm/.test(p) && !has(p, "remind", "reminder")
        ? "Confirm the appointment" : "Send appointment reminder",
      subject: "Reminder: your appointment is coming up",
      message: "Hi {{customer_name}}, a friendly reminder about your appointment tomorrow at {{appointment_time}}. Reply here if you need to reschedule, and we will find a time that suits you.",
      followUpName: "If no reply, check the appointment still suits",
      followUpSubject: "Still good for your appointment?",
      followUpMessage: "Hi {{customer_name}}, just checking your appointment still suits you. Reply here to keep it or move it to a better time.",
      keywords: /appointment|visit|booking/i };
  if (has(p, "cart", "carts", "basket", "checkout") && has(p, "abandoned", "left", "leave", "leaves", "forgot", "reminder", "nudge", "recover"))
    return { ...base, id: "abandoned-cart", customerChannel: channel("email"),
      ...webhook("Cart left behind", "basket-left"),
      fetchName: "Get the customer and basket details",
      fetchNote: "The customer's name, contact details, basket items and checkout link, with permission to message them",
      conditionName: "Only if they have not bought yet",
      conditionNote: "Only if the customer has not completed checkout, has not already been nudged, and has not opted out",
      waitBeforeHours: 24,
      sendName: "Send one helpful basket reminder",
      subject: "Still thinking it over?",
      message: "Hi {{customer_name}}, you left {{product}} in your basket. Here is your checkout link when you are ready: {{link}}. Reply here if you need any help.",
      followUpName: "If still not bought, one last nudge",
      followUpSubject: "Your basket is still saved",
      followUpMessage: "Hi {{customer_name}}, your basket is still saved here: {{link}}. No pressure at all if you changed your mind.",
      keywords: /basket|cart|checkout/i };
  if (has(p, "document", "documents", "paperwork", "form", "forms") && has(p, "chase", "missing", "need", "needed", "send", "remind"))
    return { ...base, id: "document-chase", customerChannel: channel("email"),
      ...timed(morning),
      fetchName: "Get customers with documents missing",
      fetchNote: "Customers with a document still missing, with contact details and permission to message them",
      conditionName: "Only if still missing",
      conditionNote: "Only if the document is still missing, not already chased today, and the customer has not opted out",
      sendName: "Chase the missing document",
      subject: "One document still needed",
      message: "Hi {{customer_name}}, we still need one document from you before we can move forward. Please send it when you can, or reply here if you need help finding it.",
      followUpName: "If still missing, chase once more",
      followUpSubject: "Still needed: one document",
      followUpMessage: "Hi {{customer_name}}, just checking on that document we still need. Reply here if anything is unclear and we will help.",
      keywords: /document|paperwork/i };
  if (has(p, "deadline", "deadlines", "renewal", "renewals", "expiry", "expires", "renew"))
    return { ...base, id: "deadline-reminder", customerChannel: channel("email"),
      ...timed(morning),
      fetchName: "Get upcoming deadlines",
      fetchNote: "Deadlines or renewals coming up, with customer contact details and permission to message them",
      conditionName: "Only if action is still needed",
      conditionNote: "Only if the deadline is coming up, the customer has not already acted, and they have not opted out",
      sendName: "Send deadline reminder",
      subject: "Deadline coming up: action needed",
      message: "Hi {{customer_name}}, a quick heads-up that your deadline is coming up on {{due_date}}. Reply here if you need anything from us to meet it.",
      followUpName: "If no action yet, remind again",
      followUpSubject: "Your deadline is getting closer",
      followUpMessage: "Hi {{customer_name}}, your deadline on {{due_date}} is getting closer. Reply here and we will help you get it done in time.",
      keywords: /deadline|renew/i };
  if (has(p, "approval", "approve", "approvals", "signoff") || /sign off/.test(p))
    return { ...base, id: "approval-chaser", customerChannel: channel("email"),
      ...timed(morning),
      fetchName: "Get approvals still waiting",
      fetchNote: "Approvals sent and still waiting, with contact details and permission to message them",
      conditionName: "Only if still waiting",
      conditionNote: "Only if approval is still outstanding, not already chased today, and the customer has not opted out",
      sendName: "Chase the approval",
      subject: "Quick check: your approval is needed",
      message: "Hi {{customer_name}}, just checking on the approval we sent over. Happy to adjust anything; a quick reply keeps things moving.",
      followUpName: "If still waiting, nudge once more",
      followUpSubject: "Still waiting on your approval",
      followUpMessage: "Hi {{customer_name}}, still waiting on your approval whenever you are ready. Reply here with any changes you would like.",
      keywords: /approval|approve/i };
  if (has(p, "welcome", "onboarding", "signup", "signups", "joined", "joiners") ||
      /new (customer|client|member)/.test(p))
    return { ...base, id: "welcome", customerChannel: channel("email"),
      ...webhook("New customer arrives", "customer-signup"),
      fetchName: "Get the new customer details",
      fetchNote: "The new customer's name and contact details, with permission to message them",
      sendName: "Send welcome message",
      subject: "Welcome: here is your next step",
      message: "Welcome {{customer_name}}! Here is what happens next and the one thing we need from you to get started. Reply here with any questions.",
      followUpName: "If no reply, check they got started",
      followUpSubject: "Getting started: any questions?",
      followUpMessage: "Hi {{customer_name}}, just checking you got started okay. Reply here with anything you need.",
      keywords: /welcome|next step|started/i };
  if (has(p, "lapsed", "inactive") || /win.?back|come back|haven'?t (visited|bought|ordered)/.test(p))
    return { ...base, id: "win-back", customerChannel: channel("whatsapp"),
      ...timed(morning),
      fetchName: "Get lapsed customers",
      fetchNote: "Customers who have not visited or bought for a while, with contact details and permission to message them",
      conditionName: "Only lapsed customers, once",
      conditionNote: "Only if the customer is still lapsed, has not had this offer before, and has not opted out",
      sendName: "Send win-back offer",
      subject: "We miss you: come back and save",
      message: "Hi {{customer_name}}, we miss you. Come back this month and enjoy a welcome-back treat on us: {{offer}}. Reply here to book or order.",
      followUpName: "If no reply, one last invitation",
      followUpSubject: "Your welcome-back treat is still here",
      followUpMessage: "Hi {{customer_name}}, your welcome-back treat ({{offer}}) is still here whenever you are ready.",
      keywords: /miss you|come back|welcome-back/i };
  if (has(p, "feedback", "complaint", "complaints", "unhappy", "survey"))
    return { ...base, id: "feedback", customerChannel: channel("email"),
      ...timed(morning),
      fetchName: "Get recent customers to ask",
      fetchNote: "Recent customers, with contact details and permission to message them",
      conditionName: "Only asked once",
      conditionNote: "Only if we have not asked this customer for feedback before and they have not opted out",
      sendName: "Ask for feedback",
      subject: "How was your experience?",
      message: "Hi {{customer_name}}, how was your experience with us? Reply here and tell us honestly; if anything was not right, a manager will personally look into it.",
      followUpName: "If no reply, ask once more",
      followUpSubject: "One minute: how did we do?",
      followUpMessage: "Hi {{customer_name}}, just a gentle nudge: how was your experience? A one-line reply really helps us improve.",
      keywords: /feedback|experience/i };
  if (teamAsked)
    return { ...base, id: "team-alert",
      ...webhook("New event arrives", "new-event"),
      fetchName: "Get the event details",
      fetchNote: "What just happened, who it is about, and anything the team needs to act",
      sendName: teamChannel === "slack" ? "Alert my team on Slack" : "Alert my team on Telegram",
      subject: "Team alert",
      message: "Team alert: {{message}} Please pick this up and log the outcome.",
      teamMessage: "Team alert: {{message}} Please pick this up and log the outcome.",
      followUpName: "If not picked up, alert the team again",
      followUpMessage: "Reminder: this still needs picking up. Please claim it and log the outcome.",
      keywords: /alert|pick/i };
  if (has(p, "order", "orders", "delivery", "deliveries", "shipped", "tracking") &&
      has(p, "update", "updates", "status", "tell", "notify", "message", "confirm"))
    return { ...base, id: "order-update", customerChannel: channel("email"),
      ...webhook("Order status changes", "order-status"),
      fetchName: "Get the order and customer details",
      fetchNote: "The order number, its new status and the customer's contact details",
      sendName: "Send order update",
      subject: "An update on your order",
      message: "Hi {{customer_name}}, an update on order {{order_id}}: it is on its way and on track. Reply here if you need anything else.",
      followUpName: "If no reply, check the order arrived",
      followUpSubject: "Did your order arrive okay?",
      followUpMessage: "Hi {{customer_name}}, just checking order {{order_id}} arrived okay. Reply here if anything is wrong.",
      keywords: /order/i };
  if (has(p, "enquiry", "enquiries", "inquiry", "inquiries", "lead", "leads") ||
      (has(p, "reply", "replies", "answer", "respond") && has(p, "message", "messages", "customer", "customers", "form")))
    return { ...base, id: "lead-reply", customerChannel: channel("whatsapp"),
      ...webhook("New enquiry arrives", "new-enquiry"),
      fetchName: "Get the customer details",
      fetchNote: "The customer's name, contact details and what they asked about, with permission to message them",
      sendName: "Reply to the enquiry",
      subject: "Thanks for your enquiry",
      message: "Hi {{customer_name}}, thanks for getting in touch. We got your message about {{need}} and will reply properly very soon. Anything urgent, just reply here.",
      followUpName: "If they go quiet, send a gentle nudge",
      followUpSubject: "Just checking in",
      followUpMessage: "Hi {{customer_name}}, just checking you got our last message about {{need}}. Happy to help whenever you are ready, no pressure at all.",
      keywords: /enquiry|message|thanks/i };
  if (has(p, "receipt", "receipts") || /thank.*(payment|paid|purchase|order)/.test(p))
    return { ...base, id: "payment-receipt", customerChannel: channel("email"),
      ...webhook("Payment received", "payment-received"),
      fetchName: "Get the payment and customer details",
      fetchNote: "The payment amount, what it was for, and the customer's contact details",
      sendName: "Send payment receipt",
      subject: "Receipt: thank you for your payment",
      message: "Hi {{customer_name}}, thank you: we received your payment of {{amount}}. This message is your receipt; reply here if anything looks wrong.",
      followUpName: "If no reply, check the receipt arrived",
      followUpSubject: "Your payment receipt",
      followUpMessage: "Hi {{customer_name}}, just checking your payment receipt for {{amount}} arrived safely.",
      keywords: /receipt|payment/i };
  if (has(p, "offer", "offers", "promotion", "promo", "discount", "sale"))
    return { ...base, id: "offer", customerChannel: channel("whatsapp"),
      ...timed(morning),
      fetchName: "Get customers for this offer",
      fetchNote: "Customers who agreed to hear about offers, with contact details",
      conditionName: "Only customers who opted in",
      conditionNote: "Only if the customer opted in to offers, has not had this offer before, and has not opted out",
      sendName: "Send the offer",
      subject: "A treat for you",
      message: "Hi {{customer_name}}, a treat for you: {{offer}}. Reply here to claim it before it expires.",
      followUpName: "If no reply, remind about the offer",
      followUpSubject: "Your treat is still waiting",
      followUpMessage: "Hi {{customer_name}}, your treat ({{offer}}) is still waiting. Reply here to claim it before it expires.",
      keywords: /offer|treat/i };
  if (has(p, "remind", "reminder", "reminders"))
    return { ...base, id: "reminder", customerChannel: channel("whatsapp"),
      ...timed(morning),
      fetchName: "Get the people to remind",
      fetchNote: "People due a reminder, with contact details and permission to message them",
      conditionName: "Only if still due",
      conditionNote: "Only if the reminder is still due, not already sent, and the customer has not opted out",
      sendName: "Send the reminder",
      subject: "A friendly reminder",
      message: "Hi {{customer_name}}, a friendly reminder about {{need}}. Reply here if you need to change anything.",
      followUpName: "If no reply, remind once more",
      followUpSubject: "Still a friendly reminder",
      followUpMessage: "Hi {{customer_name}}, just a gentle second reminder about {{need}}. Reply here whenever you are ready.",
      keywords: /reminder/i };
  /* Unknown job: an honest starter the owner finishes, never a
     confident message about something they did not ask for. */
  const scheduled = daily || weekly;
  const incoming = has(p, "when", "arrives", "submitted", "new");
  return { ...base, id: "custom",
    ...(manual ? byHand : scheduled ? (weekly ? monday : morning)
      : incoming ? webhook("When this arrives", "new-event") : byHand),
    fetchName: scheduled || manual ? "Get the records to act on" : "Get the customer details",
    fetchNote: "The records this flow acts on, with contact details and permission to message them",
    conditionName: "Check before sending",
    conditionNote: "Only if we have not already sent this to this person and they have not opted out",
    sendName: "Send the message (edit the wording)",
    subject: "Hello from us",
    message: `Hi {{customer_name}}, [write the exact message for this job: ${problem.trim().slice(0, 120)}] Reply here if you need anything.`,
    keywords: /./ };
}

/** Deterministic rules builder: plain words -> safe blueprint draft.
    This is the fallback when Gemini is off, unconfigured, over quota
    or rate-limited, and the baseline the AI proposal is checked
    against. No model is called here. */
export function draftFromProblem(
  problem: string, opts: DescribeOpts = {},
): BuilderDraft {
  const intent = detectIntent(problem, opts);
  const p = ` ${problem.toLowerCase()} `;
  const steps: BuilderStep[] = [{
    id: "rules-start", kind: intent.triggerKind, name: intent.triggerName,
    fields: intent.triggerFields,
  }];
  if (intent.fetchName)
    steps.push({ id: "rules-fetch", kind: "fetch", name: intent.fetchName,
      fields: { sourceNote: intent.fetchNote ?? "" } });
  if (intent.conditionName)
    steps.push({ id: "rules-check", kind: "if", name: intent.conditionName,
      fields: { conditionNote: intent.conditionNote ?? "",
        ...(intent.conditionField ?? {}) } });
  if (/\bfor each\b|\brepeat for each\b/.test(p))
    steps.push({ id: "rules-loop", kind: "loop", name: "Repeat for each person",
      fields: { batchSize: "10", itemsField: "items" } });
  if (has(p, "classify", "categorise", "categorize") ||
      (has(p, "ai") && has(p, "sort", "classify", "categorise", "categorize")))
    steps.push({ id: "rules-ai", kind: "ai", name: "Sort it for me",
      fields: { text: "Classify this message as sales, billing, complaint, urgent or general. Reply with the category only.", aiTask: "classify" } });
  else if ((has(p, "ai") && has(p, "draft", "write", "reply", "answer")) ||
      (intent.id === "lead-reply" && has(p, "reply", "replies", "answer", "faster")))
    steps.push({ id: "rules-ai", kind: "ai", name: "Write it for me",
      fields: { text: "Write a polite, helpful reply using only the information I give you. Mark anything unsure for a human. Never promise a discount or refund.", aiTask: "reply" } });
  if (intent.waitBeforeHours)
    steps.push({ id: "rules-wait-before", kind: "wait",
      name: `Wait ${intent.waitBeforeHours / 24} day before sending`,
      fields: { amount: String(intent.waitBeforeHours) } });
  const customerStep = (name: string, message: string, subject: string): BuilderStep =>
    intent.customerChannel === "whatsapp"
      ? { id: `rules-${name}`, kind: "whatsapp", name,
          fields: { recipientPhoneNumber: "{{customer_phone}}", textBody: message } }
      : { id: `rules-${name}`, kind: "email", name,
          fields: { fromEmail: "{{business_email}}", toEmail: "{{customer_email}}", subject, text: message } };
  const teamStep = (name: string, message: string): BuilderStep =>
    intent.teamChannel === "slack"
      ? { id: `rules-${name}`, kind: "slack", name,
          fields: { channelId: "#team-alerts", text: message } }
      : { id: `rules-${name}`, kind: "telegram", name,
          fields: { chatId: "{{team_chat_id}}", text: message } };
  if (intent.recipient !== "team")
    steps.push(customerStep(intent.sendName, intent.message, intent.subject));
  if (intent.recipient !== "customer")
    steps.push(teamStep(
      intent.recipient === "both"
        ? (intent.teamChannel === "slack" ? "Alert my team on Slack" : "Alert my team on Telegram")
        : intent.sendName,
      intent.teamMessage ?? intent.message));
  if (has(p, "calendar") || (opts.output ?? "").toLowerCase().includes("calendar"))
    steps.push({ id: "rules-calendar", kind: "calendar", name: "Book it in calendar",
      fields: { summary: "{{need}}", start: "{{appointment_date}} {{appointment_time}}" } });
  if (has(p, "sheet", "spreadsheet") || (opts.output ?? "").toLowerCase().includes("sheet"))
    steps.push({ id: "rules-sheet", kind: "sheets", name: "Log it in a sheet",
      fields: { sheetNote: "Outcome log" } });
  /* A follow-up wait exists only when the owner asked for one. The
     word "remind" alone used to add a 48-hour wait and a generic
     nudge to every reminder flow. */
  const followUpAsked = /follow.?up|nudge|no reply|go(es)? quiet|remind (them|again|once more)|second message|chase again/.test(p) &&
    intent.id !== "quote-follow-up";
  if (followUpAsked) {
    const days = /after (\d+) days?/.exec(p);
    const hours = days ? Number(days[1]) * 24 : /tomorrow|next day/.test(p) ? 24 : 48;
    steps.push({ id: "rules-wait", kind: "wait",
      name: hours % 24 === 0 ? `Wait ${hours / 24} day${hours === 24 ? "" : "s"}` : `Wait ${hours} hours`,
      fields: { amount: String(hours) } });
    steps.push({ id: "rules-nudge-check", kind: "if",
      name: intent.recipient === "team" ? "Check: still not picked up?" : "Check: no reply yet?",
      fields: { conditionNote: intent.id === "invoice-reminder"
          ? "Only if the invoice is still unpaid, the customer has not replied, and they have not opted out"
          : "Only if this has not already been sorted, the customer has not replied, and they have not opted out",
        field: "replied", equals: "no" } });
    if (intent.recipient !== "team")
      steps.push(customerStep(intent.followUpName, intent.followUpMessage, intent.followUpSubject));
    if (intent.recipient !== "customer")
      steps.push(teamStep(intent.followUpName, intent.followUpMessage));
  }
  const name = problem.trim().replace(/\s+/g, " ").slice(0, 60) || "My workflow";
  return ensureEasySafety({ name, steps });
}


export function validateDraft(draft: BuilderDraft): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!draft.name.trim()) errors.push("Give your workflow a name at the top.");
  if (!draft.steps.length) errors.push("Add at least one step. Start with a trigger (how it starts).");
  const first = draft.steps[0];
  if (first && !paletteByKind(first.kind).isTrigger)
    warnings.push("Your first step is not a trigger, so nothing starts this workflow by itself. Add a Start step at the top, or run it by hand.");
  if (draft.steps.length === 1) warnings.push("Only one step so far. Add what should happen next.");
  /* Overnight QA 25 Dec: unknown step kinds silently fell back to
     the first palette item (no error, wrong trigger check) and
     duplicate step ids passed, breaking connection routing. */
  const seenStepIds = new Set<string>();
  draft.steps.forEach((s, i) => {
    if (!PALETTE.some((p) => p.kind === s.kind))
      errors.push(`Step ${i + 1} is a kind FlowCheck does not know ("${s.kind}"). Replace it with a ready-made step.`);
    if (seenStepIds.has(s.id))
      errors.push(`Step ${i + 1} reuses the same step id as an earlier step. Duplicate the step again so each step is separate.`);
    seenStepIds.add(s.id);
    const item = paletteByKind(s.kind);
    if (!s.name.trim()) errors.push(`Step ${i + 1} needs a name.`);
    item.fields.filter((f) => f.required && !(s.fields[f.key] ?? "").trim())
      .forEach((f) => errors.push(`Step ${i + 1} (${s.name || item.label}): fill in “${f.label}”.`));
    const field = (key: string) => (s.fields[key] ?? "").trim();
    if (s.kind === "webhook" && field("path") && !/^[a-z0-9-]+$/i.test(field("path")))
      errors.push(`Step ${i + 1}: webhook name can only use letters, numbers and dashes.`);
    if (s.kind === "wait" && field("amount") && !(Number.isFinite(Number(field("amount"))) && Number(field("amount")) > 0 && Number(field("amount")) <= 24 * 365))
      errors.push(`Step ${i + 1}: wait hours must be a number above zero.`);
    if (s.kind === "http" && field("method") && !["GET", "POST", "PUT", "PATCH", "DELETE"].includes(field("method").toUpperCase()))
      errors.push(`Step ${i + 1}: method must be GET (ask for data) or POST (send data).`);
    if (s.kind === "http" && field("url") && !/^https:\/\//i.test(field("url")))
      errors.push(`Step ${i + 1}: the web address must start with https://`);
    if (s.kind === "whatsapp" && field("recipientPhoneNumber") && !field("recipientPhoneNumber").startsWith("{{") && field("recipientPhoneNumber").replace(/\D/g, "").length < 7)
      errors.push(`Step ${i + 1}: that phone number looks too short. Use the full number with country code, like +44 7000 000000.`);
    if (s.kind === "loop" && field("batchSize") && !(Number.isInteger(Number(field("batchSize"))) && Number(field("batchSize")) > 0 && Number(field("batchSize")) <= 10000))
      errors.push(`Step ${i + 1}: batch size must be a whole number above zero, like 10.`);
    if (s.kind === "code" && field("jsCode") && /(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16}|password\s*[:=]\s*["'][^"']+)/.test(field("jsCode")))
      errors.push(`Step ${i + 1}: that code looks like it contains a secret. Remove it and use a credential during setup instead.`);
    if (s.kind === "email") for (const key of ["fromEmail", "toEmail"] as const) {
      const v = field(key);
      if (v && !v.startsWith("{{") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))
        errors.push(`Step ${i + 1}: “${v}” does not look like an email address.`);
    }
    if (item.needsAccount) warnings.push(`Step ${i + 1} (${s.name || item.label}) needs an account connected during setup: ${item.needsAccount}.`);
    if (item.note) warnings.push(`Step ${i + 1}: ${item.note}`);
  });
  const firstKind = draft.steps[0]?.kind;
  const sendsToCustomer = draft.steps.some((st) => ["whatsapp", "email"].includes(st.kind) &&
    Object.values(st.fields).some((v) => v.includes("{{customer_")));
  if (firstKind === "schedule" && sendsToCustomer && !draft.steps.some((st) => st.kind === "fetch"))
    warnings.push("This starts on a schedule and messages customers, but no step fetches the customer records. Add a Get the records step after the schedule.");
  const names = draft.steps.map((s) => s.name.trim().toLowerCase()).filter(Boolean);
  if (new Set(names).size !== names.length) warnings.push("Two steps share a name. Export renames copies automatically (… 2, … 3), but clearer names help you later.");
  return { errors, warnings: [...new Set(warnings)] };
}

/** Connections for export. Explicit draft connections (generated and
    flagship blueprints) are used as-is. For hand-built drafts, branch
    steps get real branches: a condition's true path goes to the next
    step and its false path skips to the log step; approval approved goes
    next and rejected skips to the log; a send step's error path goes to
    a failure-alert step when one exists. */
export function draftConnections(draft: BuilderDraft): BuilderConnection[] {
  const ids = new Set(draft.steps.map((st) => st.id));
  if (draft.connections?.length)
    return draft.connections.filter((c) => ids.has(c.fromId) && ids.has(c.toId) && c.fromId !== c.toId);
  const out: BuilderConnection[] = [];
  const isAlert = (st: BuilderStep) => /fail/i.test(st.name) && ["slack", "telegram", "email"].includes(st.kind);
  const alertStep = draft.steps.find(isAlert);
  const nextAfter = (i: number, skipAlerts = true): BuilderStep | undefined =>
    draft.steps.slice(i + 1).find((st) => !skipAlerts || !isAlert(st));
  const logAfter = (i: number): BuilderStep | undefined =>
    draft.steps.slice(i + 1).find((st) => st.kind === "sheets" && !isAlert(st));
  draft.steps.forEach((st, i) => {
    if (st.kind === "loop") {
      const next = nextAfter(i);
      if (next) out.push({ fromId: st.id, toId: next.id, branch: "loop" });
      const last = [...draft.steps].reverse().find((x) => !isAlert(x));
      if (last && last.id !== st.id) out.push({ fromId: last.id, toId: st.id, branch: "loop" });
      return;
    }
    if (st.kind === "if" || st.kind === "approval") {
      const yes = nextAfter(i);
      const yesBranch = st.kind === "if" ? "true" : "approved";
      const noBranch = st.kind === "if" ? "false" : "rejected";
      if (yes) out.push({ fromId: st.id, toId: yes.id, branch: yesBranch });
      // No path skips the send: first log AFTER this step, else the step
      // after the yes target. Never backwards to an earlier log, and
      // never into the failure alert.
      const yesIndex = yes ? draft.steps.indexOf(yes) : i;
      const skip = logAfter(i) && logAfter(i)!.id !== yes?.id ? logAfter(i) : nextAfter(yesIndex);
      if (skip && skip.id !== st.id) out.push({ fromId: st.id, toId: skip.id, branch: noBranch });
      return;
    }
    if (isAlert(st)) {
      const after = logAfter(i) ?? nextAfter(i);
      if (after) out.push({ fromId: st.id, toId: after.id, branch: "main" });
      return;
    }
    const next = nextAfter(i);
    if (next) out.push({ fromId: st.id, toId: next.id, branch: "main" });
    if (alertStep && ["whatsapp", "email", "slack", "telegram", "http"].includes(st.kind) && st.id !== alertStep.id)
      out.push({ fromId: st.id, toId: alertStep.id, branch: "error" });
  });
  const seen = new Set<string>();
  return out.filter((c) => {
    const key = `${c.fromId}->${c.toId}:${c.branch}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function exportWorkflowJson(draft: BuilderDraft): string {
  const used = new Map<string, number>();
  const uniqueName = (raw: string, fallback: string) => {
    const base = raw.trim() || fallback;
    const n = (used.get(base.toLowerCase()) ?? 0) + 1;
    used.set(base.toLowerCase(), n);
    return n === 1 ? base : `${base} ${n}`;
  };
  const steps = draft.steps.map((s, i) => {
    const item = paletteByKind(s.kind);
    const fields: Record<string, string | number> = {};
    for (const f of item.fields) {
      const value = (s.fields[f.key] ?? "").trim();
      if (!value) continue;
      const numeric = (s.kind === "wait" && f.key === "amount") || (s.kind === "loop" && f.key === "batchSize");
      fields[f.key] = numeric && Number.isFinite(Number(value)) ? Number(value)
        : s.kind === "http" && f.key === "method" ? value.toUpperCase() : value;
    }
    // Keep blueprint fields the palette does not model (fetch source,
    // approval note, condition note) instead of dropping them on export.
    for (const [k, v] of Object.entries(s.fields))
      if (!(k in fields) && v.trim()) fields[k] = v.trim();
    return {
      id: s.id,
      kind: s.kind,
      name: uniqueName(s.name, item.label),
      order: i + 1,
      ...(item.needsAccount ? { needsAccount: item.needsAccount } : {}),
      fields,
    };
  });
  const nameById = new Map(steps.map((st) => [st.id, st.name]));
  const connections = draftConnections(draft)
    .map((c) => ({ from: nameById.get(c.fromId) ?? c.fromId, to: nameById.get(c.toId) ?? c.toId, branch: c.branch }));
  return JSON.stringify({
    format: "flowcheck-blueprint",
    version: 2,
    name: draft.name.trim() || "My workflow",
    steps,
    connections,
    ...(draft.layout && Object.keys(draft.layout).length ? { layout: draft.layout } : {}),
    ...(draft.agent ? { agent: draft.agent } : {}),
    setup: "Connect the accounts each step asks for, fill any empty fields, test with dummy data, then activate. Branch labels: true/false from a condition, approved/rejected from human approval, error only when a send fails.",
  }, null, 2);
}

function sanitizeAgent(raw: unknown): DraftAgent | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const a = raw as Record<string, unknown>;
  const str = (v: unknown, max = 4000): string => typeof v === "string" ? v.slice(0, max) : "";
  const list = (v: unknown): string[] => Array.isArray(v)
    ? v.filter((x): x is string => typeof x === "string").slice(0, 50).map((x) => x.slice(0, 1000)) : [];
  if (!str(a.name, 200).trim() || !str(a.prompt).trim()) return undefined;
  const demo = Array.isArray(a.demo) ? a.demo.slice(0, 20).flatMap((d) => {
    if (!d || typeof d !== "object" || Array.isArray(d)) return [];
    const e = d as { from?: unknown; text?: unknown };
    return (e.from === "Customer" || e.from === "Agent") && typeof e.text === "string"
      ? [{ from: e.from as "Customer" | "Agent", text: e.text.slice(0, 2000) }] : [];
  }) : [];
  return {
    name: str(a.name, 200), role: str(a.role, 1000), goal: str(a.goal, 1000),
    prompt: str(a.prompt), tools: list(a.tools), memoryFields: list(a.memoryFields),
    decisionRules: list(a.decisionRules), approvalPoints: list(a.approvalPoints),
    guardrails: list(a.guardrails), escalation: str(a.escalation, 2000),
    setupSteps: list(a.setupSteps), demo,
  };
}

/** A saved or exported draft must never crash the builder, and an
 *  exported blueprint must round-trip: export writes connections as
 *  step names (from/to) and numeric fields as numbers, so import
 *  accepts both that shape and the internal fromId/toId shape, keeps
 *  every field, and preserves the agent. Malformed entries are
 *  dropped or capped, never trusted. */
export function sanitizeDraft(raw: unknown): BuilderDraft | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const d = raw as { name?: unknown; steps?: unknown; connections?: unknown; layout?: unknown; agent?: unknown };
  if (!Array.isArray(d.steps)) return null;
  const steps: BuilderStep[] = [];
  const usedIds = new Set<string>();
  for (const entry of d.steps.slice(0, 100)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const e = entry as { id?: unknown; kind?: unknown; name?: unknown; fields?: unknown };
    if (typeof e.kind !== "string" || !PALETTE.some((p) => p.kind === e.kind)) continue;
    const fields: Record<string, string> = {};
    if (e.fields && typeof e.fields === "object" && !Array.isArray(e.fields))
      for (const [k, v] of Object.entries(e.fields as Record<string, unknown>).slice(0, 50)) {
        const normalizedKey = k.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (/(token|secret|password|passwd|apikey|accesskey|privatekey|authorization|credential|cookie|dsn|connectionstring|databaseurl)/.test(normalizedKey)) continue;
        if (typeof v === "string") {
          if (/(sk-[A-Za-z0-9_-]{16,}|sk_(live|test)_[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|shpat_[A-Za-z0-9]{16,}|npm_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/.test(v)) continue;
          fields[k.slice(0, 80)] = v.slice(0, 10000);
        }
        else if (typeof v === "number" && Number.isFinite(v)) fields[k.slice(0, 80)] = String(v);
        else if (typeof v === "boolean") fields[k.slice(0, 80)] = String(v);
      }
    let id = typeof e.id === "string" && e.id ? e.id.slice(0, 120) : `step-restored-${steps.length + 1}`;
    if (usedIds.has(id)) id = `${id}-${steps.length + 1}`;
    usedIds.add(id);
    steps.push({
      id,
      kind: e.kind,
      name: typeof e.name === "string" && e.name.trim() ? e.name.slice(0, 200) : paletteByKind(e.kind).label,
      fields,
    });
  }
  if (!steps.length) return null;
  const byId = new Map(steps.map((st) => [st.id, st.id]));
  const byName = new Map<string, string>();
  for (const st of steps) if (!byName.has(st.name)) byName.set(st.name, st.id);
  const resolve = (v: unknown): string | null =>
    typeof v === "string" ? (byId.get(v) ?? byName.get(v) ?? null) : null;
  const branches = ["main", "true", "false", "approved", "rejected", "error", "loop"];
  const connections: BuilderConnection[] = Array.isArray(d.connections)
    ? d.connections.slice(0, 500).flatMap((c) => {
        if (!c || typeof c !== "object" || Array.isArray(c)) return [];
        const e = c as { fromId?: unknown; toId?: unknown; from?: unknown; to?: unknown; branch?: unknown };
        const fromId = resolve(e.fromId ?? e.from);
        const toId = resolve(e.toId ?? e.to);
        return fromId && toId && fromId !== toId &&
          typeof e.branch === "string" && branches.includes(e.branch)
          ? [{ fromId, toId, branch: e.branch as Branch }] : [];
      })
    : [];
  const layout: Record<string, NodePosition> = {};
  if (d.layout && typeof d.layout === "object" && !Array.isArray(d.layout))
    for (const [id, pos] of Object.entries(d.layout as Record<string, unknown>).slice(0, 200)) {
      if (!usedIds.has(id) || !pos || typeof pos !== "object") continue;
      const { x, y } = pos as { x?: unknown; y?: unknown };
      if (typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y))
        layout[id] = { x: Math.max(-4000, Math.min(20000, Math.round(x))), y: Math.max(-4000, Math.min(20000, Math.round(y))) };
    }
  const agent = sanitizeAgent(d.agent);
  return {
    name: typeof d.name === "string" && d.name.trim() ? d.name.slice(0, 200) : "My workflow",
    steps,
    ...(connections.length ? { connections } : {}),
    ...(Object.keys(layout).length ? { layout } : {}),
    ...(agent ? { agent } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Easy Mode: goal-first building for non-developers. Plain-English    */
/* step names, safe defaults (approval on, failure alert on, consent   */
/* wording, duplicate-send check), prefilled message copy. No code,    */
/* no technical terms in anything Easy Mode shows.                     */
/* ------------------------------------------------------------------ */

let easyCounter = 0;
const mk = (kind: string, name: string, fields: Record<string, string> = {}): BuilderStep => {
  easyCounter += 1;
  return { id: `easy-${Date.now()}-${easyCounter}`, kind, name, fields };
};

export type EasyGoal = { id: string; label: string; plain: string; icon: string };
export const EASY_GOALS: EasyGoal[] = [
  { id: "bookings", label: "Get more bookings", plain: "Remind people about their booking so fewer forget or cancel late.", icon: "◷" },
  { id: "leads", label: "Follow up new leads", plain: "Reply to every new enquiry quickly, then nudge once if they go quiet.", icon: "✉" },
  { id: "payment", label: "Remind about payment", plain: "Polite invoice reminders that stop as soon as the invoice is paid.", icon: "£" },
  { id: "reply", label: "Reply to customers faster", plain: "A helpful first reply is written for you. You approve it before it sends.", icon: "✎" },
  { id: "reviews", label: "Collect reviews", plain: "Ask happy customers for a review while the visit is still fresh.", icon: "★" },
  { id: "report", label: "Send me a daily report", plain: "One short summary each morning: bookings, sales and new leads.", icon: "▤" },
];

export type EasyExample = { id: string; label: string; plain: string };
export const EASY_EXAMPLES: EasyExample[] = [
  { id: "gym", label: "Gym trial reminder", plain: "Remind tomorrow's trial members on WhatsApp." },
  { id: "clinic", label: "Appointment reminder", plain: "Confirm appointments and remind customers the day before." },
  { id: "invoice", label: "Invoice reminder", plain: "Chase unpaid invoices politely by email." },
  { id: "plumbing", label: "Plumbing quote follow-up", plain: "Follow up sent quotes so jobs do not go quiet." },
  { id: "ecommerce", label: "Shop basket reminder", plain: "One helpful email after someone leaves a basket." },
  { id: "realestate", label: "Real estate lead reply", plain: "Reply to new property enquiries within minutes." },
];

type ChainOpts = {
  name: string;
  trigger: BuilderStep;
  source?: string;
  check?: string;
  writeForMe?: string;
  approval?: boolean;
  channel: "whatsapp" | "email";
  message: string;
  subject?: string;
  sendName?: string;
  waitHours?: number;
  followUp?: string;
  followUpSubject?: string;
  logNote?: string;
};

/** The safe Easy Mode chain: start, get the list, check, approve, send,
    wait, gentle nudge if no reply, save a note, alert me if it fails. */
function easyChain(o: ChainOpts): BuilderDraft {
  const steps: BuilderStep[] = [o.trigger];
  if (o.source) steps.push(mk("fetch", "Get customer list", { sourceNote: o.source }));
  if (o.check) steps.push(mk("if", "Check before sending", { conditionNote: o.check }));
  if (o.writeForMe) steps.push(mk("ai", "Write it for me", { text: o.writeForMe }));
  if (o.approval !== false)
    steps.push(mk("approval", "Ask my approval", { approverNote: "I approve before anything sends to a customer" }));
  const sendFields: Record<string, string> = o.channel === "whatsapp"
    ? { recipientPhoneNumber: "{{customer_phone}}", textBody: o.message }
    : { fromEmail: "{{business_email}}", toEmail: "{{customer_email}}", subject: o.subject ?? "Hello", text: o.message };
  steps.push(mk(o.channel, o.sendName ?? (o.channel === "whatsapp" ? "Send WhatsApp message" : "Send email"), sendFields));
  if (o.followUp) {
    const hours = o.waitHours ?? 48;
    steps.push(mk("wait", hours % 24 === 0 ? `Wait ${hours / 24} day${hours === 24 ? "" : "s"}` : `Wait ${hours} hours`, { amount: String(hours) }));
    const fuFields: Record<string, string> = o.channel === "whatsapp"
      ? { recipientPhoneNumber: "{{customer_phone}}", textBody: o.followUp }
      : { fromEmail: "{{business_email}}", toEmail: "{{customer_email}}", subject: o.followUpSubject ?? o.subject ?? "Hello", text: o.followUp };
    steps.push(mk("if", "Check: no reply yet?", { conditionNote: "Only if the customer has not replied, has not already sorted this, and has not opted out" }));
    steps.push(mk(o.channel, "If no reply, send a gentle nudge", fuFields));
  }
  steps.push(mk("set", "Save a note of what happened", { fieldNote: `${o.logNote ?? "Sent messages log"} (saved in FlowCheck run history)` }));
  steps.push(mk("slack", "Alert me if it fails", { channelId: "#my-alerts", text: "Something did not send. Please check and resend by hand if needed." }));
  return { name: o.name, steps };
}

const morning = (note = "Every day at 9am") => mk("schedule", "When this happens: every morning", { scheduleNote: note });
const arrives = (what: string, path: string) => mk("webhook", `When this happens: ${what}`, { path });
const CONSENT = ", with permission to message them";
const NO_DUPLICATE = "Only if we have not already sent this to this person";

export function draftFromGoal(goalId: string): BuilderDraft {
  switch (goalId) {
    case "leads":
      return easyChain({
        name: "Follow up new leads",
        trigger: arrives("a new lead arrives", "new-lead"),
        source: `The new lead's name, phone number and what they asked about${CONSENT}`,
        check: NO_DUPLICATE, channel: "whatsapp",
        message: "Hi {{customer_name}}, thanks for getting in touch. We got your message and will reply properly very soon. Anything urgent, just reply here.",
        waitHours: 48,
        followUp: "Hi {{customer_name}}, just checking you got our last message. Happy to help whenever you are ready, no pressure at all.",
      });
    case "payment":
      return easyChain({
        name: "Remind about payment",
        trigger: morning(),
        source: `Invoices that are due or overdue, with customer contact details${CONSENT}`,
        check: "Only if the invoice is still unpaid and we have not reminded them today",
        channel: "email", subject: "A friendly reminder about your invoice",
        message: "Hi {{customer_name}},\n\nJust a friendly reminder that your invoice is now due. If you have already paid, please ignore this message and thank you.\n\nAny questions, just reply to this email.",
        waitHours: 72, followUpSubject: "Still open: your invoice",
        followUp: "Hi {{customer_name}},\n\nChecking in once more about your open invoice. If anything looks wrong, reply here and we will sort it out together.",
      });
    case "reply":
      return easyChain({
        name: "Reply to customers faster",
        trigger: arrives("a customer message arrives", "new-customer-message"),
        source: `The customer's name, phone number and their message${CONSENT}`,
        writeForMe: "Write a polite, helpful first reply using only the prices and opening hours I give you. If you are unsure about anything, say a team member will confirm shortly. Never promise a discount.",
        channel: "whatsapp",
        message: "Hi {{customer_name}}, thanks for your message. We are looking into it now and will confirm shortly.",
        waitHours: 24,
        followUp: "Hi {{customer_name}}, just making sure you got our reply. Anything else we can help with?",
      });
    case "reviews":
      return easyChain({
        name: "Collect reviews",
        trigger: morning("Every day at 10am"),
        source: `Customers who visited or bought yesterday${CONSENT}`,
        check: "Only if we have not already asked this customer for a review",
        channel: "whatsapp",
        message: "Hi {{customer_name}}, thanks for choosing us yesterday. If you were happy, a short review would mean a lot to our small team. Thank you either way.",
        waitHours: 72,
        followUp: "Hi {{customer_name}}, no worries at all if you are busy. If you do get a spare minute, we would love to hear how we did.",
      });
    case "report": {
      const report = easyChain({
        name: "My daily report",
        trigger: morning("Every day at 8am"),
        source: "Yesterday's bookings, sales and new leads",
        writeForMe: "Write a short morning summary for the owner: how many bookings, how much was sold, how many new leads, and anything that needs attention today. Keep it under 10 lines.",
        approval: false, channel: "email", subject: "Your morning report",
        sendName: "Send the report to me",
        message: "Good morning. Here is yesterday in short: bookings, sales and new leads, plus anything that needs your attention today.",
        logNote: "Daily reports log",
      });
      const send = report.steps.find((s) => s.kind === "email");
      if (send) send.fields = { ...send.fields, toEmail: "{{my_email}}" };
      return report;
    }
    case "bookings":
    default:
      return easyChain({
        name: "Get more bookings",
        trigger: morning(),
        source: `People booked for tomorrow, with phone numbers${CONSENT}`,
        check: NO_DUPLICATE, channel: "whatsapp",
        message: "Hi {{customer_name}}, a quick reminder about your booking tomorrow. Reply here if you need to move it, and we will sort it out.",
        waitHours: 24,
        followUp: "Hi {{customer_name}}, just checking you are still good for tomorrow. A quick yes helps us plan. Thank you.",
      });
  }
}

export function draftFromExample(exampleId: string): BuilderDraft {
  switch (exampleId) {
    case "clinic":
      return easyChain({
        name: "Appointment reminder",
        trigger: morning(),
        source: `Customers with an appointment tomorrow, with phone numbers${CONSENT}`,
        check: NO_DUPLICATE, channel: "whatsapp",
        message: "Hello {{customer_name}}, a reminder about your appointment tomorrow. Reply here if you need to reschedule.",
        waitHours: 24,
        followUp: "Hello {{customer_name}}, just confirming you can still make tomorrow's appointment. A quick yes is perfect.",
      });
    case "invoice":
      return draftFromGoal("payment");
    case "plumbing":
      return easyChain({
        name: "Plumbing quote follow-up",
        trigger: morning(),
        source: `Quotes sent 2 days ago with no reply yet, with phone numbers${CONSENT}`,
        check: "Only if the customer has not replied and we have not followed up before",
        channel: "whatsapp",
        message: "Hi {{customer_name}}, checking you received our quote for the work we discussed. Happy to answer any questions or adjust it to fit your budget.",
        waitHours: 72,
        followUp: "Hi {{customer_name}}, no pressure at all. If you would like us to book the job in, just reply here and we will find a time that suits you.",
      });
    case "ecommerce":
      return easyChain({
        name: "Shop basket reminder",
        trigger: arrives("someone leaves a basket", "basket-left"),
        source: `The shopper's name, email address and what they left in the basket${CONSENT}`,
        check: "Only if they have not bought since leaving the basket",
        channel: "email", subject: "Still thinking it over?",
        message: "Hi {{customer_name}},\n\nYou left something in your basket. It is saved for you whenever you are ready. Any questions, just reply to this email.",
        waitHours: 48, followUpSubject: "Your basket is still saved",
        followUp: "Hi {{customer_name}},\n\nLast check from us: your basket is still saved if you would like to finish your order. No pressure either way.",
      });
    case "realestate":
      return easyChain({
        name: "Real estate lead reply",
        trigger: arrives("a new property enquiry arrives", "new-property-enquiry"),
        source: `The buyer's name, phone number and the property they asked about${CONSENT}`,
        check: NO_DUPLICATE, channel: "whatsapp",
        message: "Hi {{customer_name}}, thanks for asking about this property. We will confirm the viewing times and come back to you very soon.",
        waitHours: 24,
        followUp: "Hi {{customer_name}}, just checking you got our message. Would a viewing this week suit you?",
      });
    case "gym":
    default:
      return easyChain({
        name: "Gym trial reminder",
        trigger: morning(),
        source: `Tomorrow's free trial bookings, with phone numbers${CONSENT}`,
        check: NO_DUPLICATE, channel: "whatsapp",
        message: "Hi {{customer_name}}, reminder: your free trial is tomorrow. Bring workout clothes and a water bottle. Reply here if you need to move it.",
        waitHours: 24,
        followUp: "Hi {{customer_name}}, still good for your trial tomorrow? A quick yes helps us save your spot.",
      });
  }
}

/** Add the safety steps Easy Mode promises to a draft built from the
    user's own words: approval before the first customer message, a note
    of what happened, and an alert if sending fails. */
export function ensureEasySafety(draft: BuilderDraft): BuilderDraft {
  const steps = [...draft.steps];
  const firstSend = steps.findIndex((s) => s.kind === "whatsapp" || s.kind === "email");
  if (firstSend >= 0 && !steps.slice(0, firstSend).some((s) => s.kind === "approval"))
    steps.splice(firstSend, 0, mk("approval", "Ask my approval", { approverNote: "I approve before anything sends to a customer" }));
  if (!steps.some((s) => s.kind === "sheets" || s.kind === "set"))
    steps.push(mk("set", "Save a note of what happened", { fieldNote: "Sent messages log (saved in FlowCheck run history)" }));
  if (!steps.some((s) => /fail/i.test(s.name) && ["slack", "telegram", "email"].includes(s.kind)))
    steps.push(mk("slack", "Alert me if it fails", { channelId: "#my-alerts", text: "Something did not send. Please check and resend by hand if needed." }));
  return { ...draft, steps };
}

/** Plain-English name for a step kind, used as the subtitle in Easy Mode. */
export function plainStepLabel(step: BuilderStep): string {
  switch (step.kind) {
    case "manual": case "schedule": case "webhook": return "When this happens";
    case "fetch": return "Get customer list";
    case "if": return "Check if…";
    case "approval": return "Ask my approval";
    case "whatsapp": return /no reply|nudge/i.test(step.name) ? "If no reply" : "Send WhatsApp message";
    case "email": return /no reply|nudge/i.test(step.name) ? "If no reply" : "Send email";
    case "wait": return "Wait";
    case "slack": case "telegram": return /fail/i.test(step.name) ? "Alert me if it fails" : "Send a team message";
    case "sheets": return "Save a note of what happened";
    case "ai": return "Write it for me";
    case "calendar": return "Add to calendar";
    case "loop": return "Repeat for each person";
    case "set": return "Write down a value";
    case "merge": return "Combine two lists";
    default: return "Extra step (edit in Advanced mode)";
  }
}

export const stepIcon = (step: BuilderStep): string => {
  switch (step.kind) {
    case "manual": case "schedule": case "webhook": return "▶";
    case "fetch": return "☰";
    case "if": return "◆";
    case "approval": return "✋";
    case "whatsapp": case "email": case "slack": case "telegram": return "✉";
    case "wait": return "◷";
    case "sheets": return "▤";
    case "ai": return "✎";
    case "calendar": return "▦";
    default: return "•";
  }
};

/** Friendly field labels for Easy Mode. Technical steps (code, calling
    another app) are edited in Advanced mode, never here. */
export function friendlyFieldLabel(key: string, fallback: string): string {
  const map: Record<string, string> = {
    recipientPhoneNumber: "Customer phone number",
    textBody: "Message", text: "Message",
    fromEmail: "Your email address", toEmail: "Customer email address",
    subject: "Email subject line",
    scheduleNote: "When should it run?",
    path: "Name for this start link",
    sourceNote: "Which customers?",
    conditionNote: "What must be true before sending?",
    approverNote: "Who approves?",
    amount: "Wait how many hours?",
    channelId: "Where should the alert go?",
    chatId: "Chat number",
    sheetNote: "Where should notes be saved?",
    summary: "Event name", start: "When does it start?",
    mergeNote: "What are you combining?", fieldNote: "What value?",
    batchSize: "How many people at a time?",
  };
  return map[key] ?? fallback;
}

export type EasyProblem = {
  stepId: string | null; message: string;
  safeFix?: { stepId: string; key: string; value: string; label: string };
};
const SAFE_VALUES: Record<string, { value: string; label: string }> = {
  recipientPhoneNumber: { value: "{{customer_phone}}", label: "Use each customer's phone number" },
  toEmail: { value: "{{customer_email}}", label: "Use each customer's email address" },
  fromEmail: { value: "{{business_email}}", label: "Use my business email" },
  subject: { value: "Hello", label: "Use “Hello” for now" },
  textBody: { value: "Hi {{customer_name}}, thanks for getting in touch.", label: "Write a starter message for me" },
  text: { value: "Hi {{customer_name}}, thanks for getting in touch.", label: "Write a starter message for me" },
  scheduleNote: { value: "Every day at 9am", label: "Every day at 9am" },
  path: { value: "new-enquiry", label: "Name it for me" },
  sourceNote: { value: `Customers who gave permission to be messaged`, label: "Use my customer list" },
  conditionNote: { value: NO_DUPLICATE, label: "Only send once per person" },
  approverNote: { value: "I approve before anything sends to a customer", label: "I approve" },
  amount: { value: "24", label: "Wait 1 day" },
  channelId: { value: "#my-alerts", label: "Send alerts to me" },
  sheetNote: { value: "Sent messages log", label: "Save notes in my log" },
  summary: { value: "Appointment", label: "Call it “Appointment”" },
  start: { value: "Tomorrow at 10am", label: "Tomorrow at 10am" },
};

/** Plain validation for Easy Mode: short sentences, jump-to-fix, and a
    one-tap safe fix wherever a sensible default exists. */
export function easyProblems(draft: BuilderDraft): EasyProblem[] {
  const problems: EasyProblem[] = [];
  if (!draft.steps.length)
    return [{ stepId: null, message: "Pick a goal above and we will build the steps for you." }];
  if (!draft.name.trim()) problems.push({ stepId: null, message: "Give it a name, like “Trial reminders”." });
  const first = draft.steps[0];
  if (first && !paletteByKind(first.kind).isTrigger)
    problems.push({ stepId: first.id, message: "Choose when this should start. The first step should be the start." });
  draft.steps.forEach((s, i) => {
    const item = paletteByKind(s.kind);
    for (const f of item.fields) {
      if (!f.required || (s.fields[f.key] ?? "").trim()) continue;
      const label = friendlyFieldLabel(f.key, f.label);
      const verb = f.key === "scheduleNote" ? "Choose when to send" : `Add: ${label.toLowerCase()}`;
      const safe = SAFE_VALUES[f.key];
      problems.push({
        stepId: s.id,
        message: `${verb} (step ${i + 1}: ${s.name || plainStepLabel(s)})`,
        ...(safe ? { safeFix: { stepId: s.id, key: f.key, value: safe.value, label: safe.label } } : {}),
      });
    }
  });
  return problems;
}

export type SafetyItem = { id: string; label: string; done: boolean; hint: string };
export function safetyChecklist(draft: BuilderDraft, testDone: boolean): SafetyItem[] {
  const sends = draft.steps.filter((s) => s.kind === "whatsapp" || s.kind === "email");
  const firstSend = draft.steps.findIndex((s) => s.kind === "whatsapp" || s.kind === "email");
  const beforeSend = firstSend >= 0 ? draft.steps.slice(0, firstSend) : draft.steps;
  const fetch = draft.steps.find((s) => s.kind === "fetch");
  return [
    { id: "approval", label: "You approve before customers get a message",
      done: beforeSend.some((s) => s.kind === "approval"),
      hint: "Nothing sends until you say yes." },
    { id: "alert", label: "You get an alert if sending fails",
      done: draft.steps.some((s) => /fail/i.test(s.name) && ["slack", "telegram", "email"].includes(s.kind)),
      hint: "So a failed message never goes unnoticed." },
    { id: "consent", label: "Only people who gave permission get messaged",
      done: Boolean(fetch && /permission|consent/i.test(fetch.fields.sourceNote ?? "")),
      hint: "Messaging people who never agreed can get your number blocked." },
    { id: "duplicate", label: "Nobody gets the same message twice",
      done: beforeSend.some((s) => s.kind === "if" && /not already|no reply|unpaid|permission|consent|opted out|still/i.test(s.fields.conditionNote ?? "")),
      hint: "A check runs before sending." },
    { id: "message", label: "The message is written and ready",
      done: sends.length > 0 && sends.every((s) => (s.fields.textBody ?? s.fields.text ?? "").trim()),
      hint: "Read it once as if you were the customer." },
    { id: "test", label: "You tried it with a sample customer first",
      done: testDone, hint: "Test first, turn it on after." },
  ];
}
