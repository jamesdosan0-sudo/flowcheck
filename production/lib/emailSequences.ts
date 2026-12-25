/* Retention email sequences: prepared templates, DISABLED until an
   email provider is connected AND EMAIL_SEQUENCES_ENABLED=1. This module
   never claims a send happened while either switch is off. */

import { EMAIL_SEQUENCES } from "../../server/src/flopFix.js";
import { emailConfigured } from "./config.js";
import { sendEmail, type EmailResult } from "./email.js";

export { EMAIL_SEQUENCES };

export function sequencesEnabled(): boolean {
  return process.env.EMAIL_SEQUENCES_ENABLED === "1" && emailConfigured();
}

export async function sendSequence(id: string, to: string): Promise<EmailResult> {
  const tpl = EMAIL_SEQUENCES.find((s) => s.id === id);
  if (!tpl) return { sent: false, reason: `Unknown email sequence: ${id}` };
  if (!sequencesEnabled())
    return { sent: false, reason: "Email sequences are disabled until an email provider is connected and EMAIL_SEQUENCES_ENABLED=1." };
  return sendEmail(to, tpl.subject, tpl.body);
}
