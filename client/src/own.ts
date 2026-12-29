/* Client-side types and public constants only. Premium workflows, flagship
   templates, agent payloads and Fix Tools logic live on the server and are
   returned only to entitled Pro or Lifetime viewers. Free viewers receive
   teasers of Pro content and standard workflow summaries. */
import type { BuilderDraft } from "./builderLogic";

export const GENERATED_COUNT = 30000;
export const PREMIUM_GENERATED_COUNT = 10000;
export const STANDARD_GENERATED_COUNT = 20000;
export const FLAGSHIP_COUNT = 100;

export const INDUSTRIES = [
  "Gym & Fitness", "Healthcare", "E-commerce", "Agency", "Bookkeeping",
  "Real Estate", "Restaurant", "Salon & Beauty", "Education",
  "Customer Support", "HR & Recruiting", "Legal", "Logistics", "Events",
  "Content & SEO", "Banking & Finance", "Property Management", "AI Agents",
];

export type AgentProfile = {
  name: string; role: string; goal: string; prompt: string; tools: string[];
  memoryFields: string[]; decisionRules: string[]; approvalPoints: string[];
  guardrails: string[]; escalation: string; setupSteps: string[];
  demo: { from: "Customer" | "Agent"; text: string }[];
};

export type LibraryTemplate = {
  id: string; label: string; industry: string; plain: string; minutes: number;
  stepCount: number; agentName: string; agentRole: string;
  draft: BuilderDraft | null; agent: AgentProfile | null; locked?: boolean; priceUsd?: number; paymentNotice?: string;
};

export type GeneratedBlueprint = {
  id: string; index: number; tier: "premium" | "standard";
  title: string; industry: string; business: string;
  problem: string; plain: string; auditBadge: string; security: string;
  setupMinutes: number; costNote: string;
  agentName: string; agentRole: string; agentGoal: string; stepCount: number;
  draft: BuilderDraft | null; agent: AgentProfile | null; checklist: string[] | null; locked?: boolean; priceUsd?: number; paymentNotice?: string;
};

export type Agent = {
  id: string; name: string; industry: string; problem: string; does: string[];
  channels: string; setup: string; guardrail: string; locked?: boolean; priceUsd?: number; paymentNotice?: string;
};

export type Finding = { level: "error" | "warn" | "ok"; text: string; fix?: string };

/* Free error decoder: plain-English explanations, no Pro payload. */
export const ERRORS: { title: string; match: RegExp; plain: string; fix: string }[] = [
  { title: "401 Unauthorized", match: /\b401\b|unauthorized|invalid api key|authentication failed/i, plain: "The other app rejected your login or API key.", fix: "Reconnect the account, check the key belongs to the right workspace, and confirm it has not expired or been revoked." },
  { title: "403 Forbidden", match: /\b403\b|forbidden|permission denied|not allowed/i, plain: "You are logged in, but this account may not do that action.", fix: "Check the account role and scopes, and whether the feature needs a higher plan." },
  { title: "404 Not found", match: /\b404\b|not found/i, plain: "The address, record or file being asked for does not exist.", fix: "Check the URL or ID for typos, and confirm the record was not deleted or moved." },
  { title: "429 Too many requests", match: /\b429\b|rate limit|too many requests|quota/i, plain: "You hit the other app's speed or usage limit.", fix: "Slow down with a wait step, batch items, and check the plan quota before retrying." },
  { title: "500 Server error", match: /\b500\b|internal server error/i, plain: "The other app crashed handling your request. Usually not your fault.", fix: "Retry once after a few minutes. If it repeats, send the provider the time and request details." },
  { title: "502 / 503 Unavailable", match: /\b50[234]\b|bad gateway|service unavailable|gateway timeout/i, plain: "The other app or a middleman is temporarily down or overloaded.", fix: "Wait and retry with backoff. Check the provider status page before changing your workflow." },
  { title: "Timeout", match: /timeout|timed out|ETIMEDOUT|ECONNRESET/i, plain: "The other app took too long to answer.", fix: "Retry, reduce payload size, and check whether the endpoint is slow for everyone right now." },
  { title: "Invalid phone number", match: /invalid.*(phone|recipient|number)|not a valid whatsapp/i, plain: "The phone number format was rejected.", fix: "Use full international format with country code, digits only after the plus sign." },
  { title: "Template not approved", match: /template.*(not approved|rejected|paused)|24.?hour window/i, plain: "The message template is not approved, or the customer reply window closed.", fix: "Use an approved template outside the 24-hour window and check template status." },
];
