/* Shared definitions: optional updates-list fields, metric events,
   growth gates, retention structure, email sequences (disabled until
   an email provider is connected). Monetization is advertising: the
   product is free with no login and no subscription, so gates measure
   usage, activation, indexing and ad readiness, never paid conversion.
   Legacy event names stay accepted so old stored rows remain readable.
   No fake users, reviews, results or counters. */

export const WILLINGNESS = ["yes_at_15", "yes_lifetime_150", "maybe_if_setup_easy", "free_only", "not_sure"] as const;
export const PREFERRED_PLANS = ["pro_monthly", "pro_annual", "agency", "lifetime_founding", "free_first", "undecided"] as const;
export const SUPPORT_CATEGORIES = ["setup_stuck", "error_message", "billing_refund", "account_login", "workflow_request", "other"] as const;

/* Analytics event schema. Props are short labels only (view, tier,
   industry, plan) - never message content, emails or credentials. */
export const METRIC_EVENTS = [
  "visitor_view", "describe_submitted", "library_search", "workflow_saved",
  "builder_exported", "activation_checklist_step", "activation_test_passed",
  "activation_confirmed", "founding_intent_submitted", "paid_intent_strong",
  "pricing_view", "free_view", "support_ticket_submitted", "help_view",
  "checkout_started", "paid_converted", "refund_requested", "churn_cancelled",
  "blueprint_viewed", "setup_started", "go_live_confirmed", "fix_tool_resolved",
] as const;
export type MetricEvent = (typeof METRIC_EVENTS)[number];

export const METRIC_DEFINITIONS: Record<string, string> = {
  visitor: "Unique anonymous browser ids with visitor_view in the period.",
  free_user: "Account or browser that searched, described a problem or exported a free draft.",
  activation: "activation_test_passed within 7 days of first save/export (test_passed is the activation event; activation_confirmed marks checklist completion). Target: 25% of free users who open a workflow reach a passed test within 7 days.",
  ad_readiness: "Real AdSense publisher + slot ids configured, ads.txt served, consent gate on, placements labelled and outside the builder. No fake publisher id ever.",
  ad_revenue: "AdSense earnings per 1,000 page views (RPM) from the AdSense console once live; never estimated or invented in product copy.",
  return_visits: "Anonymous browser ids with visitor_view on 2+ distinct days; the free product lives on repeat use and search traffic.",
};

export const KILL_GATES = [
  { gate: "Activation at least 25% to passed test", measure: "activation_test_passed / workflow_saved or builder_exported within 7 days.", pivot: "Under target: simplify first workflow, more sample data, stuck-help prompts." },
  { gate: "First 300 index batch at least 80% indexed", measure: "Search Console indexed / submitted for batch 300 (100 flagship + 200 premium), with impressions, after a fair crawl window.", pivot: "Under 80% or no impressions: stop scaling batches, fix quality, internal links and hub depth; do not open 1,000." },
  { gate: "AdSense approved with real publisher id", measure: "Owner AdSense account approved for the live domain, ADSENSE_PUBLISHER_ID + slot ids set, /ads.txt serving the real id, consent banner live.", pivot: "Not approved: keep placeholders, fix policy/content issues AdSense names, never use another publisher id." },
  { gate: "Repeat use grows month over month", measure: "Return anonymous browser ids and workflow_saved/builder_exported per week.", pivot: "Flat: improve Describe-to-Build quality, library search and monthly flagship drops before adding ad density." },
] as const;

/* Retention: monthly flagship drop structure. Relative months only -
   no invented calendar dates, no promised counts beyond the structure. */
export const MONTHLY_DROPS = [
  { slot: "Month 1 after launch", theme: "Lead follow-up pack", contents: "New flagship workflows for missed enquiries, quote follow-up and review requests, each with its own agent blueprint." },
  { slot: "Month 2 after launch", theme: "No-show and reminder pack", contents: "Appointment, class and booking reminder variants with waitlist filling and human approval points." },
  { slot: "Month 3 after launch", theme: "Money chase pack", contents: "Invoice, receipt and payment-reminder workflows with polite escalation ladders." },
  { slot: "Every month after", theme: "Demand-gap pack", contents: "Chosen from support requests and library searches, quality-gated like flagship templates." },
] as const;

export const SUCCESS_CHECKS = [
  { when: "Day 2 after activation", check: "Did the first real run fire? Read the outcome log together." },
  { when: "Day 7", check: "Replies, bookings or payments versus the manual week; fix the facts sheet gaps." },
  { when: "Day 30", check: "Minutes saved estimate, escalation rate, next workflow to add." },
] as const;

/* Email sequences: prepared templates, DISABLED until an email provider
   is connected and EMAIL_SEQUENCES_ENABLED=1. Sending code must check
   both; templates alone never claim an email was sent. */
export const EMAIL_SEQUENCES = [
  { id: "updates_welcome", trigger: "founding_intent_submitted", subject: "You are on the FlowCheck updates list", body: "Thanks for joining. FlowCheck is free with no login, so there is nothing to pay. Reply with the one workflow you want first and we will prioritise it in the monthly drops." },
  { id: "activation_nudge_day2", trigger: "workflow_saved without activation_test_passed in 2 days", subject: "Stuck setting up your first workflow?", body: "Run the sample-data test first, read every output, then connect real accounts. If an error stops you, paste it into the free error decoder or reply here." },
  { id: "success_check_day7", trigger: "activation_confirmed + 7 days", subject: "Your first week check", body: "Check replies and escalations in the outcome log. Same unanswered question twice? Add the answer to your facts sheet. Tell us what slipped and we will help." },
  { id: "monthly_drop", trigger: "monthly flagship drop published", subject: "New flagship workflows this month", body: "New flagship templates are in your library. Pick one job, prove it for two weeks, then add the next." },
  ] as const;

export const DOES_DOES_NOT = {
  does: [
    "Gives you original workflow blueprints and agent blueprints (prompt, tools, memory, decision rules, approval points, guardrails, demo).",
    "Guides setup step by step: connect your accounts, approve facts and wording, test with sample data, fix errors, activate.",
    "Checks blueprints, cleans secrets from files you share, decodes errors in plain English.",
  ],
  doesNot: [
    "Runner MVP is local/mock tested with sample data. Live sending needs your own accounts connected in production; secrets stay in the vault, never in a blueprint file.",
    "Is not a phone service. You connect your channels and numbers in production; sensitive replies wait for your approval.",
    "Does not invent your prices, availability or policies, and never promises revenue, ratings or results.",
  ],
} as const;
