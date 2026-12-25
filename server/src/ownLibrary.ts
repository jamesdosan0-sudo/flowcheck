/* FlowCheck original starter library. Every template here was written for
   FlowCheck; nothing is copied from any third-party catalog. */
export type BuilderStep = { id: string; kind: string; name: string; fields: Record<string, string> };
export type Branch = "main" | "true" | "false" | "approved" | "rejected" | "error" | "loop";
export type BuilderConnection = { fromId: string; toId: string; branch: Branch };
export type BuilderDraft = { name: string; steps: BuilderStep[]; connections?: BuilderConnection[]; agent?: TemplateAgent };


export type TemplateAgent = {
  name: string; role: string; goal: string; prompt: string; tools: string[];
  memoryFields: string[]; decisionRules: string[]; approvalPoints: string[];
  guardrails: string[]; escalation: string; setupSteps: string[];
  demo: { from: "Customer" | "Agent"; text: string }[];
};

export type LibraryTemplate = {
  id: string; label: string; industry: string; plain: string; minutes: number;
  draft: BuilderDraft; agent: TemplateAgent;
};

const s = (kind: string, name: string, fields: Record<string, string> = {}): BuilderStep =>
  ({ id: `lib-${kind}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, kind, name, fields });

/* Fill the contact fields every send step needs with the same placeholders
   the generated blueprints use, so a flagship template opened in the builder
   starts clean instead of showing red "fill in" errors. The Setup Assistant
   checklist tells the user to replace them with real details. */
const PLACEHOLDERS: Record<string, Record<string, string>> = {
  whatsapp: { recipientPhoneNumber: "{{customer_phone}}" },
  email: { fromEmail: "{{business_email}}", toEmail: "{{customer_email}}" },
  slack: { channelId: "#team-alerts" },
  telegram: { chatId: "{{team_chat_id}}" },
};
const withPlaceholders = (steps: BuilderStep[]): BuilderStep[] =>
  steps.map((st) => ({ ...st, fields: { ...(PLACEHOLDERS[st.kind] ?? {}), ...st.fields } }));

/* Scheduled flagship templates that message customers get a recipient
   fetch step right after the schedule, and every flagship draft carries
   explicit branch connections plus its agent blueprint, so the builder
   and the downloaded file show the same logic the card describes. */
function withFetchAndConnections(label: string, steps: BuilderStep[]): { steps: BuilderStep[]; connections: BuilderConnection[] } {
  let out = withPlaceholders(steps);
  const sendsToCustomer = out.some((st) => ["whatsapp", "email"].includes(st.kind));
  if ((out[0]?.kind === "schedule" || out[0]?.kind === "manual") && sendsToCustomer && !out.some((st) => st.kind === "fetch")) {
    const fetchStep: BuilderStep = {
      id: `lib-fetch-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      kind: "fetch",
      name: "Get the records to act on",
      fields: { sourceNote: `Due records for ${label.toLowerCase()} from your booking, shop, sheet or CRM list, with contact details and consent` },
    };
    out = [out[0]!, fetchStep, ...out.slice(1)];
  }
  if (!out.some((st) => st.kind === "sheets")) {
    out = [...out, {
      id: `lib-sheets-log-outcome-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      kind: "sheets", name: "Log outcome",
      fields: { sheetNote: `${label} outcomes` },
    }];
  }
  const logStep = [...out].reverse().find((st) => st.kind === "sheets");
  const connections: BuilderConnection[] = [];
  out.forEach((st, i) => {
    const next = out[i + 1];
    if (st.kind === "if") {
      if (next) connections.push({ fromId: st.id, toId: next.id, branch: "true" });
      const skip = logStep && logStep.id !== st.id && logStep.id !== next?.id ? logStep : out[i + 2];
      if (skip) connections.push({ fromId: st.id, toId: skip.id, branch: "false" });
      return;
    }
    if (st.kind === "approval") {
      if (next) connections.push({ fromId: st.id, toId: next.id, branch: "approved" });
      const skip = logStep && logStep.id !== st.id && logStep.id !== next?.id ? logStep : out[i + 2];
      if (skip) connections.push({ fromId: st.id, toId: skip.id, branch: "rejected" });
      return;
    }
    if (next) connections.push({ fromId: st.id, toId: next.id, branch: "main" });
  });
  return { steps: out, connections };
}

const t = (id: string, label: string, industry: string, plain: string, minutes: number, steps: BuilderStep[]): LibraryTemplate => {
  const built = withFetchAndConnections(label, steps);
  const agent: TemplateAgent = {
    name: `${label} Agent`,
    role: `${industry} assistant for ${label.toLowerCase()}`,
    goal: plain,
    prompt: `You are the ${label} Agent. ${plain} Use only facts the business gave you. Never invent prices, availability or outcomes. Keep replies short and plain. If unsure, ask a human to confirm.`,
    tools: [...new Set(built.steps.map((st) => st.name))],
    memoryFields: ["Customer name", "Contact detail", "Last message time", "Outcome", "Do-not-contact flag"],
    decisionRules: ["Start only on the workflow trigger.", "Stop if already handled or the customer opted out.", "Ask one short question if information is missing."],
    approvalPoints: ["Owner approves wording and facts before launch.", "Human approves sensitive, refund or complaint replies."],
    guardrails: ["No invented prices or promises.", "No medical, legal or financial advice.", "Never ask for passwords, card numbers or API keys."],
    escalation: "Hand over to a named team member when angry, sensitive, refund-related or unsure twice.",
    setupSteps: ["Add real prices, hours and policies.", "Connect the accounts each step asks for.", "Approve wording and test with dummy data.", "Activate and monitor the first week."],
    demo: [
      { from: "Customer", text: "Hi, can you help me with this?" },
      { from: "Agent", text: "Hello, I can help. A team member will confirm anything I cannot verify." },
    ],
  };
  return {
    id, label, industry, plain, minutes,
    draft: { name: label, steps: built.steps, connections: built.connections, agent },
    agent,
  };
};

export const LIBRARY: LibraryTemplate[] = [
  t("gym-trial-reminder", "Gym trial reminder", "Gym & Fitness", "Every morning, remind tomorrow's trial members on WhatsApp and log it.", 20, [
    s("schedule", "Every morning", { scheduleNote: "Every day at 9am" }),
    s("whatsapp", "Remind trial member", { textBody: "Hi! Reminder: your free trial is tomorrow. Reply here if you need to move it." }),
    s("sheets", "Log reminder sent", { sheetNote: "Trial bookings sheet" }),
  ]),
  t("gym-winback", "Gym member win-back", "Gym & Fitness", "When a membership lapses, wait a week then send one friendly WhatsApp offer.", 25, [
    s("webhook", "Membership lapsed", { path: "membership-lapsed" }),
    s("wait", "Wait one week", { amount: "168" }),
    s("whatsapp", "Send win-back offer", { textBody: "We miss you at the gym. Come back this week and your first session is free." }),
  ]),
  t("clinic-reminder", "Clinic appointment reminder", "Healthcare", "New booking confirms by WhatsApp and lands in the calendar.", 30, [
    s("webhook", "New booking arrives", { path: "new-appointment" }),
    s("calendar", "Book into calendar", { summary: "Patient appointment", start: "Set from booking" }),
    s("whatsapp", "Confirm to patient", { textBody: "Hello, your appointment is confirmed. Reply here to reschedule." }),
  ]),
  t("clinic-noshow", "Clinic no-show follow-up", "Healthcare", "After a missed appointment, send a polite rebooking message and log it.", 20, [
    s("webhook", "Appointment missed", { path: "appointment-missed" }),
    s("whatsapp", "Offer to rebook", { textBody: "Sorry we missed you today. Reply with a day that suits you and we will rebook." }),
    s("sheets", "Log no-show", { sheetNote: "No-show log" }),
  ]),
  t("shop-cart", "Abandoned cart nudge", "E-commerce", "Wait a day after a cart is left, then send one helpful email.", 20, [
    s("webhook", "Cart left behind", { path: "abandoned-cart" }),
    s("wait", "Wait one day", { amount: "24" }),
    s("email", "Send one helpful email", { subject: "Still thinking it over?", text: "Hi, you left something in your basket. Your checkout link is ready when you are." }),
  ]),
  t("shop-review", "Post-delivery review ask", "E-commerce", "Three days after delivery, ask for a review by email.", 15, [
    s("webhook", "Order delivered", { path: "order-delivered" }),
    s("wait", "Wait three days", { amount: "72" }),
    s("email", "Ask for a review", { subject: "How did we do?", text: "Thanks for your order. A short review helps other shoppers and helps us improve." }),
  ]),
  t("agency-lead", "Agency new lead alert", "Agency", "New enquiry pings the team channel and gets logged in a sheet.", 15, [
    s("webhook", "New enquiry", { path: "new-enquiry" }),
    s("slack", "Alert the team", { text: "New enquiry just arrived. First reply wins, please pick it up." }),
    s("sheets", "Log the lead", { sheetNote: "Leads sheet" }),
  ]),
  t("agency-report", "Agency weekly client report", "Agency", "Every Monday, AI drafts a plain-English summary for the client email.", 35, [
    s("schedule", "Every Monday morning", { scheduleNote: "Mondays at 8am" }),
    s("ai", "Draft the summary", { text: "Write a short weekly summary from these numbers. Plain English, no jargon, end with next steps." }),
    s("email", "Send to client", { subject: "Your weekly update", text: "Here is this week's update." }),
  ]),
  t("books-invoice", "Invoice reminder ladder", "Bookkeeping", "Unpaid invoice gets a gentle email, then a firmer one a week later.", 25, [
    s("schedule", "Check every morning", { scheduleNote: "Every day at 9am" }),
    s("email", "Gentle reminder", { subject: "Friendly reminder: invoice due", text: "Hi, a quick reminder that this invoice is due. Thank you." }),
    s("wait", "Wait one week", { amount: "168" }),
    s("email", "Firmer reminder", { subject: "Invoice still outstanding", text: "Hi, this invoice is now overdue. Please arrange payment or reply if something is wrong." }),
  ]),
  t("books-receipts", "Receipt collector", "Bookkeeping", "Receipts sent to a webhook get logged row by row in a sheet.", 20, [
    s("webhook", "Receipt arrives", { path: "new-receipt" }),
    s("sheets", "Log the receipt", { sheetNote: "Receipts sheet" }),
    s("telegram", "Confirm logged", { text: "Receipt logged." }),
  ]),
  t("estate-viewing", "Viewing confirmation", "Real Estate", "Booked viewing confirms by WhatsApp and goes in the calendar.", 20, [
    s("webhook", "Viewing booked", { path: "viewing-booked" }),
    s("calendar", "Add to calendar", { summary: "Property viewing", start: "Set from booking" }),
    s("whatsapp", "Confirm viewing", { textBody: "Your viewing is confirmed. Reply here if you need directions or a new time." }),
  ]),
  t("estate-lead", "New property lead follow-up", "Real Estate", "New lead gets an instant WhatsApp reply and a sheet row.", 20, [
    s("webhook", "New lead", { path: "new-property-lead" }),
    s("whatsapp", "Instant reply", { textBody: "Thanks for your enquiry. An agent will reply shortly with viewing times." }),
    s("sheets", "Log the lead", { sheetNote: "Property leads" }),
  ]),
  t("restaurant-booking", "Restaurant booking confirmation", "Restaurant", "Table booking confirms by WhatsApp with a same-day reminder.", 20, [
    s("webhook", "Table booked", { path: "table-booked" }),
    s("whatsapp", "Confirm table", { textBody: "Your table is booked. Reply here if your party size changes." }),
    s("calendar", "Add to diary", { summary: "Table booking", start: "Set from booking" }),
  ]),
  t("salon-reminder", "Salon appointment reminder", "Salon & Beauty", "Day-before WhatsApp reminder cuts salon no-shows.", 15, [
    s("schedule", "Every afternoon", { scheduleNote: "Every day at 4pm" }),
    s("whatsapp", "Remind client", { textBody: "Reminder: your appointment is tomorrow. Reply to confirm or reschedule." }),
  ]),
  t("school-fees", "School fee reminder", "Education", "Monthly fee reminder email to parents, logged in a sheet.", 20, [
    s("schedule", "First of the month", { scheduleNote: "Monthly on the 1st at 9am" }),
    s("email", "Fee reminder", { subject: "Monthly fee reminder", text: "Hello, this month's fee is due. Thank you for paying on time." }),
    s("sheets", "Log reminders", { sheetNote: "Fee reminders" }),
  ]),
  t("support-ticket", "Support ticket triage", "Customer Support", "New ticket gets an AI summary in the team channel.", 30, [
    s("webhook", "New ticket", { path: "new-ticket" }),
    s("ai", "Summarize ticket", { text: "Summarize this support ticket in two lines and suggest urgency: low, normal or high." }),
    s("slack", "Post summary", { text: "New ticket summary ready." }),
  ]),
  t("hr-interview", "Interview scheduling", "HR & Recruiting", "Candidate books, calendar event and confirmation email follow.", 25, [
    s("webhook", "Candidate booked", { path: "interview-booked" }),
    s("calendar", "Book interview", { summary: "Interview", start: "Set from booking" }),
    s("email", "Confirm to candidate", { subject: "Your interview is booked", text: "Thanks for booking. We look forward to meeting you." }),
  ]),
  t("legal-intake", "Legal intake logger", "Legal", "New enquiry is logged and the team is alerted, nothing auto-advised.", 20, [
    s("webhook", "New enquiry", { path: "legal-enquiry" }),
    s("sheets", "Log enquiry", { sheetNote: "Intake log" }),
    s("slack", "Alert team", { text: "New intake enquiry logged for review." }),
  ]),
  t("logistics-delivery", "Delivery status update", "Logistics", "Status change sends the customer a WhatsApp update.", 20, [
    s("webhook", "Status changed", { path: "delivery-status" }),
    s("whatsapp", "Update customer", { textBody: "Your delivery status has changed. Reply here if you need help." }),
  ]),
  t("events-rsvp", "Event RSVP confirmation", "Events", "RSVP confirms by email and joins the attendee sheet.", 15, [
    s("webhook", "New RSVP", { path: "event-rsvp" }),
    s("email", "Confirm RSVP", { subject: "You are on the list", text: "Thanks for RSVPing. See you there." }),
    s("sheets", "Add attendee", { sheetNote: "Attendees" }),
  ]),
  t("content-post", "Content publish alert", "Content & SEO", "New post announcement goes to Telegram and the team channel.", 15, [
    s("webhook", "Post published", { path: "post-published" }),
    s("telegram", "Announce post", { text: "New post just published." }),
    s("slack", "Tell the team", { text: "New post is live." }),
  ]),
  t("finance-daily", "Daily numbers digest", "Banking & Finance", "Morning digest: AI turns yesterday's numbers into three bullet points.", 30, [
    s("schedule", "Every morning", { scheduleNote: "Every day at 8am" }),
    s("ai", "Summarize numbers", { text: "Turn these numbers into three short bullet points. No advice, just what changed." }),
    s("email", "Send digest", { subject: "Yesterday in numbers", text: "Here is yesterday in numbers." }),
  ]),
  t("home-maintenance", "Maintenance request logger", "Property Management", "Tenant request logs to a sheet and alerts the manager.", 15, [
    s("webhook", "Maintenance request", { path: "maintenance-request" }),
    s("sheets", "Log request", { sheetNote: "Maintenance log" }),
    s("telegram", "Alert manager", { text: "New maintenance request logged." }),
  ]),
  t("ai-reply-draft", "AI reply drafter", "AI Agents", "Incoming message gets an AI draft saved for human approval, never auto-sent.", 30, [
    s("webhook", "Message arrives", { path: "incoming-message" }),
    s("ai", "Draft reply", { text: "Draft a polite reply using only the facts I provide. Mark anything unsure for a human." }),
    s("sheets", "Save draft for approval", { sheetNote: "Reply drafts" }),
  ]),
];

export const INDUSTRIES = [...new Set(LIBRARY.map((x) => x.industry))];

export type Agent = {
  id: string; name: string; industry: string; problem: string; does: string[];
  channels: string; setup: string; guardrail: string;
};

export const AGENTS: Agent[] = [
  { id: "gym", name: "Gym WhatsApp Trial Agent", industry: "Gym & Fitness", problem: "Trial enquiries arrive at 9pm and get answered tomorrow, after they joined elsewhere.", does: ["Answers WhatsApp enquiries with your prices and hours", "Books a free trial into your calendar", "Reminds the evening before, nudges no-shows"], channels: "WhatsApp, web chat", setup: "About 2 hours with the guide", guardrail: "Only quotes your price sheet; health questions go to a human." },
  { id: "clinic", name: "Clinic Appointment Agent", industry: "Healthcare", problem: "Reception spends the morning on reminder calls while no-shows eat the diary.", does: ["Books, moves and cancels against real availability", "Sends 24-hour and 2-hour reminders", "Fills cancelled slots from the waitlist"], channels: "WhatsApp, email", setup: "About 3 hours, mostly template approval", guardrail: "No medical advice, ever. Clinical questions go to staff." },
  { id: "shop", name: "Shop Sales Assistant Agent", industry: "E-commerce", problem: "Shoppers ask sizing and delivery questions at midnight and buy elsewhere.", does: ["Answers product questions from your catalog", "Recovers abandoned carts with one helpful nudge", "Asks happy buyers for reviews"], channels: "Web chat, WhatsApp, email", setup: "About 2 hours with the guide", guardrail: "Never invents stock or delivery dates." },
  { id: "estate", name: "Real Estate Lead Agent", industry: "Real Estate", problem: "Portal leads go cold in minutes while agents are out on viewings.", does: ["Replies instantly with viewing times", "Qualifies budget and area politely", "Logs every lead for follow-up"], channels: "WhatsApp, email", setup: "About 2 hours with the guide", guardrail: "No price promises; offers go to a human agent." },
  { id: "agency", name: "Agency Client Report Agent", industry: "Agency", problem: "Weekly client reports eat Friday afternoons and still read like jargon.", does: ["Drafts plain-English weekly summaries", "Flags numbers that moved a lot", "Sends after your approval"], channels: "Email", setup: "About 90 minutes with the guide", guardrail: "Nothing sends without your approval." },
  { id: "books", name: "Bookkeeping Chase Agent", industry: "Bookkeeping", problem: "Chasing receipts and unpaid invoices is awkward and easy to forget.", does: ["Sends gentle invoice reminders on a ladder", "Collects receipts into one sheet", "Summarizes who still owes what"], channels: "Email, WhatsApp", setup: "About 90 minutes with the guide", guardrail: "No tax advice; figures come from your records only." },
  { id: "restaurant", name: "Restaurant Booking Agent", industry: "Restaurant", problem: "Phone bookings interrupt service and no-shows waste tables.", does: ["Takes table bookings in chat", "Confirms and reminds same day", "Offers waitlist slots when full"], channels: "WhatsApp, web chat", setup: "About 2 hours with the guide", guardrail: "Allergy questions go straight to staff." },
  { id: "salon", name: "Salon Reminder Agent", industry: "Salon & Beauty", problem: "Empty chairs from forgotten appointments cost real money.", does: ["Day-before reminders with confirm or reschedule", "Fills gaps from a cancellation list", "Rebooks regulars before they drift"], channels: "WhatsApp, SMS-style chat", setup: "About 1 hour with the guide", guardrail: "Only your services and prices, nothing invented." },
  { id: "support", name: "Support Triage Agent", industry: "Customer Support", problem: "Tickets pile up unread and urgent ones hide among password resets.", does: ["Summarizes and tags urgency", "Drafts replies for approval", "Escalates angry or urgent tickets"], channels: "Email, team chat", setup: "About 2 hours with the guide", guardrail: "Refunds and complaints always go to a human." },
  { id: "school", name: "School Office Agent", industry: "Education", problem: "Parents ask the same fee, timing and holiday questions all term.", does: ["Answers common parent questions", "Sends fee and event reminders", "Logs enquiries for the office"], channels: "WhatsApp, email", setup: "About 2 hours with the guide", guardrail: "Nothing about an individual child without staff review." },
  { id: "legal", name: "Legal Intake Agent", industry: "Legal", problem: "Enquiries arrive incomplete and conflict checks start late.", does: ["Collects intake basics in order", "Logs and alerts the team", "Books the first call"], channels: "Web chat, email", setup: "About 2 hours with the guide", guardrail: "No legal advice, ever. Intake only." },
  { id: "logistics", name: "Delivery Update Agent", industry: "Logistics", problem: "Customers chase delivery status by phone all day.", does: ["Sends status updates as they change", "Answers where-is-my-order from tracking data", "Flags failed deliveries for redelivery"], channels: "WhatsApp, email", setup: "About 2 hours with the guide", guardrail: "Only real tracking data, never guessed times." },
];

/* 76 more original templates: distinct jobs, triggers and outcomes.
   Together with the 24 above, FlowCheck owns exactly 100 starter templates. */
const extra: [string, string, string, string, BuilderStep[]][] = [
  ["gym-class-full", "Gym class full waitlist", "Gym & Fitness", "Class fills up, waitlisted members get a WhatsApp slot offer when someone cancels.", [s("webhook", "Spot opened", { path: "class-spot-open" }), s("whatsapp", "Offer the spot", { textBody: "A spot just opened in your class. Reply YES to take it." }), s("sheets", "Log offer", { sheetNote: "Waitlist offers" })]],
  ["gym-birthday", "Gym member birthday treat", "Gym & Fitness", "Birthday members get a friendly WhatsApp and a free guest pass note.", [s("schedule", "Every morning", { scheduleNote: "Every day at 9am" }), s("whatsapp", "Birthday message", { textBody: "Happy birthday from the team. Bring a friend free this week." })]],
  ["clinic-results", "Clinic results ready notice", "Healthcare", "Results ready triggers a careful notice with no clinical detail in chat.", [s("webhook", "Results ready", { path: "results-ready" }), s("whatsapp", "Notify patient", { textBody: "Your results are ready. Please contact the clinic to discuss them." }), s("sheets", "Log notice", { sheetNote: "Results notices" })]],
  ["clinic-recall", "Clinic six month recall", "Healthcare", "Patients due a checkup get a booking invitation by email.", [s("schedule", "Monthly recall run", { scheduleNote: "Monthly on the 1st" }), s("email", "Recall invitation", { subject: "Time for your checkup", text: "Hello, you are due a checkup. Reply to book a time that suits you." })]],
  ["shop-low-stock", "Low stock alert", "E-commerce", "Stock drops below your level and the team channel hears about it fast.", [s("webhook", "Stock changed", { path: "stock-changed" }), s("slack", "Alert team", { text: "Low stock alert: check the inventory sheet and reorder." }), s("sheets", "Log stock event", { sheetNote: "Stock log" })]],
  ["shop-vip", "VIP customer thank you", "E-commerce", "Repeat buyers get a personal thank you email after their fifth order.", [s("webhook", "Order completed", { path: "order-completed" }), s("if", "Only fifth order or more", { conditionNote: "Only if order count is 5 or more" }), s("email", "Thank VIP buyer", { subject: "Thank you for being a regular", text: "Thanks for shopping with us again. Here is a small thank you from the team." })]],
  ["agency-onboard", "Agency client onboarding", "Agency", "Signed client gets a welcome email, a kickoff calendar invite and a log row.", [s("webhook", "Client signed", { path: "client-signed" }), s("email", "Welcome email", { subject: "Welcome aboard", text: "Welcome. Here is what happens next and what we need from you." }), s("calendar", "Book kickoff", { summary: "Client kickoff", start: "Set from signup" }), s("sheets", "Log client", { sheetNote: "Clients" })]],
  ["agency-approval", "Agency approval chaser", "Agency", "Work waiting on client approval gets one polite nudge after two days.", [s("webhook", "Approval requested", { path: "approval-requested" }), s("wait", "Wait two days", { amount: "48" }), s("email", "Polite nudge", { subject: "Quick approval check", text: "Hi, just checking on the approval we sent. Happy to adjust anything." })]],
  ["books-vat", "VAT deadline reminder", "Bookkeeping", "Quarterly deadline reminder goes to the client before it is urgent.", [s("schedule", "Quarterly reminder", { scheduleNote: "Two weeks before each quarter end" }), s("email", "Deadline reminder", { subject: "Quarterly deadline coming up", text: "Hello, your quarterly deadline is coming up. Please send any missing receipts." })]],
  ["books-payroll", "Payroll day checklist alert", "Bookkeeping", "Payroll day pings the team channel with the checklist link note.", [s("schedule", "Payroll morning", { scheduleNote: "Last weekday monthly at 8am" }), s("slack", "Payroll alert", { text: "Payroll day: run the checklist, check hours, then process." })]],
  ["estate-followup", "Viewing follow-up next day", "Real Estate", "Day after a viewing, a WhatsApp asks what they thought.", [s("webhook", "Viewing done", { path: "viewing-done" }), s("wait", "Wait one day", { amount: "24" }), s("whatsapp", "Ask for feedback", { textBody: "Thanks for viewing yesterday. What did you think? Happy to arrange a second look." })]],
  ["estate-price-drop", "Price drop alert list", "Real Estate", "Price drop notifies interested buyers by email from your list.", [s("webhook", "Price dropped", { path: "price-drop" }), s("email", "Alert buyers", { subject: "Price drop on a home you liked", text: "Good news: a home you viewed has dropped in price. Reply to book another viewing." })]],
  ["restaurant-review", "Restaurant review rescue", "Restaurant", "Unhappy diner feedback alerts the manager before it becomes public.", [s("webhook", "Feedback received", { path: "diner-feedback" }), s("if", "Only low ratings", { conditionNote: "Only if rating is 2 or below" }), s("telegram", "Alert manager", { text: "Low rating feedback just arrived. Please call the guest today." })]],
  ["restaurant-catering", "Catering enquiry logger", "Restaurant", "Catering enquiries log to a sheet with an instant acknowledgement.", [s("webhook", "Catering enquiry", { path: "catering-enquiry" }), s("email", "Acknowledge enquiry", { subject: "Thanks for your catering enquiry", text: "Thanks for asking. We will reply with menus and prices shortly." }), s("sheets", "Log enquiry", { sheetNote: "Catering enquiries" })]],
  ["salon-rebook", "Salon rebook reminder", "Salon & Beauty", "Six weeks after a visit, clients get a rebook nudge.", [s("webhook", "Visit completed", { path: "visit-completed" }), s("wait", "Wait six weeks", { amount: "1008" }), s("whatsapp", "Rebook nudge", { textBody: "Time for a refresh? Reply here to book your next appointment." })]],
  ["salon-cancel-fill", "Salon cancellation filler", "Salon & Beauty", "Cancellation opens a slot and the waitlist hears first.", [s("webhook", "Appointment cancelled", { path: "salon-cancelled" }), s("whatsapp", "Offer slot", { textBody: "A slot just opened today. Reply YES if you want it." })]],
  ["school-absence", "School absence alert", "Education", "Marked absence sends parents a same-morning notice.", [s("webhook", "Absence marked", { path: "absence-marked" }), s("whatsapp", "Notify parent", { textBody: "Hello, your child was marked absent today. Please reply if this is expected." }), s("sheets", "Log absence", { sheetNote: "Absences" })]],
  ["school-event", "School event reminder", "Education", "Parents get event details the day before, with what to bring.", [s("schedule", "Day before event", { scheduleNote: "Set per event" }), s("email", "Event reminder", { subject: "Tomorrow: school event", text: "Reminder about tomorrow's event, timings and what to bring." })]],
  ["support-sla", "Support SLA breach warning", "Customer Support", "Ticket ageing past target warns the team channel before breach.", [s("schedule", "Hourly check", { scheduleNote: "Every hour in work hours" }), s("slack", "Warn team", { text: "A ticket is close to its response target. Please pick it up." })]],
  ["support-csat", "Support satisfaction ask", "Customer Support", "Closed ticket asks one satisfaction question by email.", [s("webhook", "Ticket closed", { path: "ticket-closed" }), s("wait", "Wait two hours", { amount: "2" }), s("email", "Ask satisfaction", { subject: "Did we solve it?", text: "Thanks for contacting us. Did we solve your issue? Reply with a score out of 5." })]],
  ["hr-onboard", "New starter day one pack", "HR & Recruiting", "Signed offer triggers welcome email, calendar invite and log row.", [s("webhook", "Offer signed", { path: "offer-signed" }), s("email", "Welcome pack", { subject: "Welcome to the team", text: "Welcome. Here is your first day plan and what to bring." }), s("calendar", "Book day one", { summary: "First day", start: "Set from start date" })]],
  ["hr-leave", "Leave request alert", "HR & Recruiting", "Leave request pings the manager channel for approval.", [s("webhook", "Leave requested", { path: "leave-requested" }), s("slack", "Alert manager", { text: "New leave request waiting for approval." }), s("sheets", "Log request", { sheetNote: "Leave log" })]],
  ["legal-deadline", "Legal deadline countdown", "Legal", "Filing deadline approaching sends escalating team reminders.", [s("schedule", "Daily deadline check", { scheduleNote: "Every weekday at 8am" }), s("slack", "Deadline reminder", { text: "Filing deadline approaching. Check the matter list today." })]],
  ["legal-doc-request", "Document request chaser", "Legal", "Missing client documents get a polite weekly chase.", [s("webhook", "Documents requested", { path: "documents-requested" }), s("wait", "Wait one week", { amount: "168" }), s("email", "Chase documents", { subject: "Documents still needed", text: "Hello, we still need the documents listed in our last email to move forward." })]],
  ["logistics-failed", "Failed delivery rescue", "Logistics", "Failed delivery messages the customer with redelivery options.", [s("webhook", "Delivery failed", { path: "delivery-failed" }), s("whatsapp", "Offer redelivery", { textBody: "We missed you today. Reply with a better day for redelivery." }), s("sheets", "Log failure", { sheetNote: "Failed deliveries" })]],
  ["logistics-eta", "Driver ETA update", "Logistics", "Driver nearby triggers a customer heads-up message.", [s("webhook", "Driver nearby", { path: "driver-nearby" }), s("whatsapp", "Heads up", { textBody: "Your driver is nearby. Please be ready to receive your delivery." })]],
  ["events-reminder", "Event day reminder", "Events", "Attendees get venue, timing and parking details on the day.", [s("schedule", "Event morning", { scheduleNote: "Set per event" }), s("email", "Day reminder", { subject: "See you today", text: "Here is the venue, start time and parking information for today." })]],
  ["events-feedback", "Event feedback collector", "Events", "Day after the event, attendees get a short feedback ask.", [s("webhook", "Event ended", { path: "event-ended" }), s("wait", "Wait one day", { amount: "24" }), s("email", "Ask feedback", { subject: "How was the event?", text: "Thanks for coming. Two minutes of feedback helps us improve." })]],
  ["content-idea", "Content idea inbox", "Content & SEO", "Ideas sent to a webhook land in a sheet with a team ping.", [s("webhook", "Idea submitted", { path: "content-idea" }), s("sheets", "Save idea", { sheetNote: "Content ideas" }), s("slack", "Ping team", { text: "New content idea saved." })]],
  ["content-repurpose", "Post repurpose reminder", "Content & SEO", "Published post schedules a repurpose reminder a week later.", [s("webhook", "Post live", { path: "post-live" }), s("wait", "Wait one week", { amount: "168" }), s("telegram", "Repurpose reminder", { text: "Repurpose last week's post into a short thread and a newsletter section." })]],
  ["finance-cashflow", "Weekly cashflow snapshot", "Banking & Finance", "Monday snapshot email: money in, money out, biggest change.", [s("schedule", "Monday snapshot", { scheduleNote: "Mondays at 8am" }), s("ai", "Summarize cashflow", { text: "Summarize money in, money out and the biggest change in three lines. No advice." }), s("email", "Send snapshot", { subject: "Weekly cashflow snapshot", text: "Here is this week's cashflow snapshot." })]],
  ["finance-expense", "Expense approval alert", "Banking & Finance", "Expense over your limit needs manager approval in chat.", [s("webhook", "Expense submitted", { path: "expense-submitted" }), s("if", "Only over limit", { conditionNote: "Only if amount is over the approval limit" }), s("slack", "Request approval", { text: "Expense over the limit needs approval." })]],
  ["property-rent", "Rent due reminder", "Property Management", "Tenants get a rent reminder three days before due date.", [s("schedule", "Monthly reminder", { scheduleNote: "Three days before rent day" }), s("whatsapp", "Rent reminder", { textBody: "Friendly reminder: rent is due in three days. Thank you." })]],
  ["property-inspection", "Inspection booking", "Property Management", "Inspection due books a calendar slot and notifies the tenant.", [s("schedule", "Inspection cycle", { scheduleNote: "Every six months" }), s("calendar", "Book inspection", { summary: "Property inspection", start: "Set with tenant" }), s("email", "Notify tenant", { subject: "Inspection booking", text: "Hello, your routine inspection is due. Here are proposed times." })]],
  ["ai-meeting-notes", "AI meeting notes to tasks", "AI Agents", "Meeting notes become a task list saved for human review.", [s("webhook", "Notes submitted", { path: "meeting-notes" }), s("ai", "Extract tasks", { text: "Extract action items with owners and dates. Mark anything unclear." }), s("sheets", "Save tasks", { sheetNote: "Meeting tasks" })]],
  ["ai-review-reply", "AI review reply drafter", "AI Agents", "New review gets a drafted reply saved for approval, never auto-posted.", [s("webhook", "Review posted", { path: "new-review" }), s("ai", "Draft reply", { text: "Draft a gracious reply. Never argue, never offer refunds without approval." }), s("sheets", "Save draft", { sheetNote: "Review drafts" })]],
  ["gym-pt-upsell", "Personal training intro offer", "Gym & Fitness", "New members get a free PT intro offer in week two.", [s("webhook", "Member joined", { path: "member-joined" }), s("wait", "Wait two weeks", { amount: "336" }), s("whatsapp", "PT intro offer", { textBody: "Settling in? Your free personal training intro session is ready to book." })]],
  ["clinic-vaccine", "Clinic vaccination reminder", "Healthcare", "Due vaccinations get a booking reminder by WhatsApp.", [s("schedule", "Monthly vaccine run", { scheduleNote: "Monthly on the 1st" }), s("whatsapp", "Vaccine reminder", { textBody: "Hello, a vaccination is due soon. Reply to book an appointment." })]],
  ["shop-back-in-stock", "Back in stock alert", "E-commerce", "Waitlisted shoppers hear first when stock returns.", [s("webhook", "Stock returned", { path: "back-in-stock" }), s("email", "Alert waitlist", { subject: "Back in stock", text: "Good news: the item you wanted is back. Stock is limited." })]],
  ["agency-testimonial", "Testimonial request", "Agency", "Project sign-off triggers a testimonial ask while goodwill is fresh.", [s("webhook", "Project signed off", { path: "project-signoff" }), s("wait", "Wait three days", { amount: "72" }), s("email", "Ask testimonial", { subject: "Could we quote you?", text: "Thanks for the project. Would you share two lines we can quote?" })]],
  ["books-late-fee", "Late payment final notice", "Bookkeeping", "Thirty days overdue sends a firm final notice and logs it.", [s("schedule", "Daily overdue check", { scheduleNote: "Every day at 9am" }), s("if", "Only 30 days overdue", { conditionNote: "Only if invoice is 30+ days overdue" }), s("email", "Final notice", { subject: "Final notice: payment overdue", text: "This invoice is now seriously overdue. Please pay today or contact us." }), s("sheets", "Log notice", { sheetNote: "Late payments" })]],
  ["estate-open-house", "Open house invitations", "Real Estate", "Open house invites go to the interested list with RSVP tracking.", [s("webhook", "Open house set", { path: "open-house" }), s("email", "Invite list", { subject: "Open house invitation", text: "You are invited to view this home at our open house. Reply to RSVP." }), s("sheets", "Track RSVPs", { sheetNote: "Open house RSVPs" })]],
  ["restaurant-loyalty", "Restaurant loyalty reward", "Restaurant", "Fifth visit earns a reward message automatically.", [s("webhook", "Visit recorded", { path: "diner-visit" }), s("if", "Only fifth visit", { conditionNote: "Only if visit count reaches 5" }), s("whatsapp", "Send reward", { textBody: "Thanks for being a regular. Your next dessert is on us." })]],
  ["salon-birthday", "Salon birthday offer", "Salon & Beauty", "Client birthdays get a treat offer valid that month.", [s("schedule", "Monthly birthday run", { scheduleNote: "Monthly on the 1st" }), s("whatsapp", "Birthday offer", { textBody: "Happy birthday month. Enjoy a treat on your next visit." })]],
  ["school-admissions", "Admissions enquiry reply", "Education", "Admissions enquiry gets instant acknowledgement and a log row.", [s("webhook", "Admissions enquiry", { path: "admissions-enquiry" }), s("email", "Acknowledge enquiry", { subject: "Thanks for your enquiry", text: "Thanks for asking about admissions. Here are next steps and tour dates." }), s("sheets", "Log enquiry", { sheetNote: "Admissions" })]],
  ["support-welcome", "New customer welcome sequence", "Customer Support", "Signup gets welcome email, then a tips email three days later.", [s("webhook", "Customer signed up", { path: "customer-signup" }), s("email", "Welcome email", { subject: "Welcome", text: "Welcome aboard. Here is how to get started in five minutes." }), s("wait", "Wait three days", { amount: "72" }), s("email", "Tips email", { subject: "Three tips to get more value", text: "Here are three things successful customers do first." })]],
  ["hr-birthday", "Team birthday shoutout", "HR & Recruiting", "Team birthdays post a shoutout in the channel that morning.", [s("schedule", "Every morning", { scheduleNote: "Weekdays at 9am" }), s("slack", "Birthday shoutout", { text: "Birthday in the team today. Wish them well." })]],
  ["legal-conflict", "Conflict check logger", "Legal", "New matter names log for conflict checking before work starts.", [s("webhook", "New matter", { path: "new-matter" }), s("sheets", "Log names", { sheetNote: "Conflict checks" }), s("slack", "Alert team", { text: "New matter logged. Conflict check needed before engagement." })]],
  ["logistics-warehouse", "Warehouse pick alert", "Logistics", "Paid order alerts the warehouse channel to pick and pack.", [s("webhook", "Order paid", { path: "order-paid" }), s("slack", "Pick alert", { text: "New paid order ready to pick and pack." }), s("sheets", "Log order", { sheetNote: "Dispatch log" })]],
  ["events-speaker", "Speaker briefing pack", "Events", "Confirmed speaker gets briefing email and calendar hold.", [s("webhook", "Speaker confirmed", { path: "speaker-confirmed" }), s("email", "Briefing pack", { subject: "Your speaker briefing", text: "Here is your slot, audience and tech check details." }), s("calendar", "Hold slot", { summary: "Speaker slot", start: "Set from agenda" })]],
  ["content-newsletter", "Newsletter draft reminder", "Content & SEO", "Weekly reminder with last post link note for the draft.", [s("schedule", "Weekly reminder", { scheduleNote: "Thursdays at 10am" }), s("telegram", "Draft reminder", { text: "Newsletter draft time. Start from this week's best post." })]],
  ["finance-budget", "Budget overspend warning", "Banking & Finance", "Category spend past budget warns before month end.", [s("schedule", "Weekly budget check", { scheduleNote: "Fridays at 9am" }), s("if", "Only if over budget", { conditionNote: "Only if a category is over budget" }), s("email", "Budget warning", { subject: "Budget warning", text: "One spending category is over budget this month. Details inside." })]],
  ["property-lease", "Lease renewal reminder", "Property Management", "Lease ending in 60 days starts the renewal conversation.", [s("schedule", "Monthly lease check", { scheduleNote: "Monthly on the 1st" }), s("email", "Renewal reminder", { subject: "Lease renewal coming up", text: "Hello, your lease ends in about 60 days. Let us discuss renewal." })]],
  ["ai-inbox-sort", "AI inbox sorter", "AI Agents", "Incoming email is categorized and logged, replies stay human.", [s("webhook", "Email arrives", { path: "inbox-email" }), s("ai", "Categorize email", { text: "Categorize as sales, support, billing or other. One line reason." }), s("sheets", "Log category", { sheetNote: "Inbox log" })]],
  ["gym-freeze", "Membership freeze follow-up", "Gym & Fitness", "Frozen members get a return check-in when the freeze ends.", [s("webhook", "Freeze ending", { path: "freeze-ending" }), s("whatsapp", "Return check-in", { textBody: "Your membership freeze ends soon. Ready to get back to it?" })]],
  ["clinic-forms", "Clinic intake form chase", "Healthcare", "Missing intake forms get chased before the appointment.", [s("webhook", "Appointment booked", { path: "clinic-booked" }), s("wait", "Wait one day", { amount: "24" }), s("whatsapp", "Chase form", { textBody: "Please complete your intake form before your visit. It takes two minutes." })]],
  ["shop-returns", "Returns acknowledgement", "E-commerce", "Return started gets instant acknowledgement with next steps.", [s("webhook", "Return started", { path: "return-started" }), s("email", "Acknowledge return", { subject: "Return received", text: "We have your return request. Here is the label and timeline." }), s("sheets", "Log return", { sheetNote: "Returns" })]],
  ["agency-invoice-paid", "Agency invoice paid thanks", "Agency", "Paid invoice triggers a thank you and next steps email.", [s("webhook", "Invoice paid", { path: "agency-invoice-paid" }), s("email", "Thank client", { subject: "Payment received, thank you", text: "Payment received. Here is what we are working on next." })]],
  ["books-tax-docs", "Tax document collector", "Bookkeeping", "Clients get a document checklist before tax season crunch.", [s("schedule", "Tax season start", { scheduleNote: "Set per tax calendar" }), s("email", "Document checklist", { subject: "Documents needed for tax filing", text: "Hello, here is the checklist of documents we need from you." })]],
  ["estate-valuation", "Valuation booking confirmation", "Real Estate", "Valuation visit confirms by WhatsApp with prep tips.", [s("webhook", "Valuation booked", { path: "valuation-booked" }), s("whatsapp", "Confirm valuation", { textBody: "Your valuation visit is confirmed. A quick tidy helps us value accurately." }), s("calendar", "Book visit", { summary: "Valuation visit", start: "Set from booking" })]],
  ["restaurant-large-party", "Large party enquiry alert", "Restaurant", "Big group enquiry alerts the manager instantly.", [s("webhook", "Large party enquiry", { path: "large-party" }), s("telegram", "Alert manager", { text: "Large party enquiry just arrived. Call them back fast." })]],
  ["salon-product", "Salon product reorder nudge", "Salon & Beauty", "Product buyers get a reorder reminder when it runs low.", [s("webhook", "Product sold", { path: "product-sold" }), s("wait", "Wait six weeks", { amount: "1008" }), s("whatsapp", "Reorder nudge", { textBody: "Running low? Reply to reorder your usual product for pickup." })]],
  ["school-trip", "School trip permission chase", "Education", "Missing permission slips get chased before the trip.", [s("schedule", "Before trip", { scheduleNote: "Three days before trip" }), s("email", "Chase permission", { subject: "Permission slip still needed", text: "Hello, we still need the signed permission slip for the trip." })]],
  ["support-churn", "Cancellation save attempt", "Customer Support", "Cancellation request alerts the team for a save conversation.", [s("webhook", "Cancellation requested", { path: "cancellation" }), s("slack", "Alert team", { text: "Cancellation requested. A save conversation is needed today." }), s("sheets", "Log cancellation", { sheetNote: "Cancellations" })]],
  ["hr-exit", "Exit interview scheduler", "HR & Recruiting", "Leaver triggers exit interview booking and checklist log.", [s("webhook", "Employee leaving", { path: "employee-leaving" }), s("calendar", "Book exit interview", { summary: "Exit interview", start: "Set with manager" }), s("sheets", "Log leaver", { sheetNote: "Leavers" })]],
  ["legal-billing", "Matter billing summary", "Legal", "Monthly matter summary email for client billing transparency.", [s("schedule", "Monthly summary", { scheduleNote: "Monthly on the 1st" }), s("email", "Billing summary", { subject: "Monthly matter summary", text: "Here is this month's work summary for your matter." })]],
  ["logistics-customs", "Customs hold alert", "Logistics", "Shipment held at customs alerts ops and the customer.", [s("webhook", "Customs hold", { path: "customs-hold" }), s("slack", "Alert ops", { text: "Shipment held at customs. Documents needed." }), s("email", "Notify customer", { subject: "Delivery update: customs hold", text: "Your shipment is held at customs. We are working on release." })]],
  ["events-sponsor", "Sponsor thank you pack", "Events", "Event end sends sponsors thanks and audience numbers.", [s("webhook", "Event finished", { path: "event-finished" }), s("email", "Thank sponsors", { subject: "Thank you for sponsoring", text: "Thank you for sponsoring. Here are attendance numbers and photos." })]],
  ["content-seo-audit", "Monthly content audit reminder", "Content & SEO", "Monthly reminder to refresh top pages and fix stale facts.", [s("schedule", "Monthly audit", { scheduleNote: "Monthly on the 1st" }), s("telegram", "Audit reminder", { text: "Content audit day: refresh top pages, check facts and links." })]],
  ["finance-fraud", "Unusual spend alert", "Banking & Finance", "Unusually large transaction alerts the owner immediately.", [s("webhook", "Transaction posted", { path: "transaction-posted" }), s("if", "Only unusually large", { conditionNote: "Only if amount is far above normal" }), s("telegram", "Alert owner", { text: "Unusually large transaction just posted. Please verify." })]],
  ["property-emergency", "Emergency repair escalation", "Property Management", "Urgent repair alerts manager and contractor channels together.", [s("webhook", "Emergency repair", { path: "emergency-repair" }), s("telegram", "Alert manager", { text: "Emergency repair reported. Tenant needs a call now." }), s("slack", "Alert contractors", { text: "Emergency job available. Reply if you can attend today." })]],
  ["ai-lead-qualify", "AI lead qualifier", "AI Agents", "New lead is scored and summarized before a human replies.", [s("webhook", "Lead arrives", { path: "lead-arrives" }), s("ai", "Score lead", { text: "Score this lead hot, warm or cold with one line reason. No invented facts." }), s("sheets", "Log score", { sheetNote: "Lead scores" })]],
  ["gym-referral", "Gym referral thank you", "Gym & Fitness", "Referral signup thanks the referring member automatically.", [s("webhook", "Referral joined", { path: "referral-joined" }), s("whatsapp", "Thank referrer", { textBody: "Your friend just joined. Thank you, your referral reward is applied." })]],
  ["clinic-waitlist", "Clinic waitlist filler", "Healthcare", "Cancelled slot offers to the waitlist in order.", [s("webhook", "Slot cancelled", { path: "clinic-cancelled" }), s("whatsapp", "Offer slot", { textBody: "An appointment slot opened. Reply YES to take it." })]],
  ["shop-gift-card", "Gift card delivery", "E-commerce", "Gift card purchase emails the recipient with the code note.", [s("webhook", "Gift card bought", { path: "gift-card" }), s("email", "Deliver gift card", { subject: "You received a gift card", text: "Someone sent you a gift card. Your code is in this email." })]],
  ["agency-retainer", "Retainer hours warning", "Agency", "Retainer hours near limit warn client and team early.", [s("schedule", "Weekly hours check", { scheduleNote: "Fridays at 9am" }), s("if", "Only near limit", { conditionNote: "Only if retainer hours are 80 percent used" }), s("email", "Hours warning", { subject: "Retainer hours update", text: "You have used most of this month's retainer hours. Here is the breakdown." })]],
];

for (const [id, label, industry, plain, steps] of extra) {
  LIBRARY.push(t(id, label, industry, plain, 20, steps));
}

/* Flagship search: whole-word tokens with plural and synonym expansion,
   so "invoices" and "dentist" find the right templates. */
const SEARCH_SYNONYMS: Record<string, string> = {
  dentist: "dental clinic", dentists: "dental clinic", invoices: "invoice",
  appointments: "appointment", bookings: "booking", quotes: "quote invoice",
  plumber: "repair", plumbing: "repair", customers: "customer",
  enquiries: "enquiry", leads: "lead", reminders: "reminder",
  app: "appointment approval whatsapp application", apps: "appointment approval whatsapp application",
};
const LIBRARY_HAY = LIBRARY.map((t) => new Set(
  `${t.label} ${t.industry} ${t.plain} ${t.agent.name}`.toLowerCase()
    .split(/[^a-z0-9-]+/).filter(Boolean)
    .flatMap((w) => [w, w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w])));

export function searchLibrary(query: string, industry: string): LibraryTemplate[] {
  /* Overnight QA 25 Dec: punctuation/emoji-only query matched all
     100 flagship templates; it has no searchable words. */
  if (query.trim() && !/[a-z0-9]/i.test(query)) return [];
  const terms = query.trim().toLowerCase().split(/[^a-z0-9-]+/).filter(Boolean)
    .flatMap((w) => [w, ...(SEARCH_SYNONYMS[w] ?? "").split(" ").filter(Boolean)]);
  const uniqueTerms = [...new Set(terms)];
  return LIBRARY.filter((t, ti) => {
    if (industry && t.industry !== industry) return false;
    if (!uniqueTerms.length) return true;
    const hay = LIBRARY_HAY[ti]!;
    // Every original query word must match directly or via a synonym.
    const original = query.trim().toLowerCase().split(/[^a-z0-9-]+/).filter(Boolean);
    return original.every((w) =>
      hay.has(w) || hay.has(w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w) ||
      (SEARCH_SYNONYMS[w] ?? "").split(" ").some((syn) => syn && hay.has(syn)) ||
      (w.length >= 3 && [...hay].some((tok) => tok.startsWith(w))));
  });
}
