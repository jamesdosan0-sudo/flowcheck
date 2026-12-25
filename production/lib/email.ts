/* Email provider abstraction: Resend, Postmark, or a generic webhook,
   selected by EMAIL_PROVIDER. When no provider is configured this returns
   sent:false with the reason — it never fakes a successful send. Callers
   keep user-facing responses generic (anti-enumeration) but log the truth. */

import { config, emailConfigured } from "./config.js";
import type { Db } from "./db.js";
import { emailSuppressed, recordAudit } from "./launch.js";

export type EmailResult = { sent: boolean; reason: string };

export async function sendEmail(
  to: string, subject: string, text: string,
  opts: { db?: Db; fetchFn?: typeof fetch; retries?: number } = {},
): Promise<EmailResult> {
  if (opts.db && await emailSuppressed(opts.db, to))
    return { sent: false, reason: "Recipient is on the suppression list (bounce/complaint/opt-out), so no email was sent." };
  if (!emailConfigured())
    return { sent: false, reason: "No email provider configured (EMAIL_PROVIDER / EMAIL_API_KEY / EMAIL_FROM)." };
  try {
    if (config.emailProvider === "resend") {
      const res = await (opts.fetchFn ?? fetch)("https://api.resend.com/emails", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${config.emailApiKey}` },
        body: JSON.stringify({ from: config.emailFrom, to: [to], subject, text }),
        signal: AbortSignal.timeout(10000),
      });
      return res.ok ? { sent: true, reason: "" } : { sent: false, reason: `Email provider returned ${res.status}.` };
    }
    if (config.emailProvider === "postmark") {
      const res = await (opts.fetchFn ?? fetch)("https://api.postmarkapp.com/email", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json", "x-postmark-server-token": config.emailApiKey },
        body: JSON.stringify({ From: config.emailFrom, To: to, Subject: subject, TextBody: text }),
        signal: AbortSignal.timeout(10000),
      });
      return res.ok ? { sent: true, reason: "" } : { sent: false, reason: `Email provider returned ${res.status}.` };
    }
    const res = await (opts.fetchFn ?? fetch)(config.emailWebhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json", ...(config.emailApiKey ? { authorization: `Bearer ${config.emailApiKey}` } : {}) },
      body: JSON.stringify({ from: config.emailFrom, to, subject, text }),
      signal: AbortSignal.timeout(10000),
    });
    return res.ok ? { sent: true, reason: "" } : { sent: false, reason: `Email webhook returned ${res.status}.` };
  } catch {
    return { sent: false, reason: "Email provider could not be reached." };
  }
}

/** Support notification to the configured support mailbox. No mailbox is
 *  invented: without SUPPORT_EMAIL this is a no-op that says so. */
export async function notifySupport(subject: string, text: string): Promise<EmailResult> {
  if (!config.supportEmail) return { sent: false, reason: "SUPPORT_EMAIL is not configured." };
  return sendEmail(config.supportEmail, subject, text);
}

/** Retry transient provider failures with backoff. Suppressed or
    unconfigured mail is not retried. Delivery outcome is audited
    without subject/body content. */
export async function sendEmailWithRetry(
  db: Db, to: string, subject: string, text: string,
  opts: { fetchFn?: typeof fetch; retries?: number; sleepMs?: number } = {},
): Promise<EmailResult> {
  let result = await sendEmail(to, subject, text, { db, fetchFn: opts.fetchFn });
  const retries = opts.retries ?? 2;
  for (let i = 0; i < retries && !result.sent &&
       !/suppression|No email provider/.test(result.reason); i++) {
    await new Promise((resolve) => setTimeout(resolve, (opts.sleepMs ?? 500) * (i + 1)));
    result = await sendEmail(to, subject, text, { db, fetchFn: opts.fetchFn });
  }
  await recordAudit(db, result.sent ? "email.sent" : "email.failed", {
    detail: { toDomain: to.split("@")[1] ?? "", reason: result.reason },
  }).catch(() => undefined);
  return result;
}
