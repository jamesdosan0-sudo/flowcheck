/* FlowCheck real integration connectors: Gmail, Google Sheets,
   Google Calendar, WhatsApp, Slack, Telegram and a generic API step.

   Honest state: these are real HTTP implementations of each
   provider's documented send API, unit-tested against a fake fetch.
   They have NOT been run against a real customer account: no real
   OAuth app, WhatsApp number, Slack workspace or Telegram bot is
   connected in this build, and mock mode is the default everywhere.
   Live mode requires (a) FC_CONNECTOR_MODE=live, (b) a valid
   FC_ENCRYPTION_KEY (vault.ts), and (c) the tenant's own credential,
   decrypted from the vault at call time. Without all three the
   connector refuses instead of pretending to send.

   Timeout policy (runner.ts contract): a timeout, abort or network
   drop after the request may have reached the provider is outcome
   UNKNOWN, never "not sent", so the run stops for a person to
   reconcile instead of blindly resending. A provider 4xx refusal is
   not sent (safe to fix and retry). A 5xx is unknown. 429 is not
   sent (rate limited before processing). */

import {
  ConnectorNotSentError, ConnectorOutcomeUnknownError, MockConnector,
  redactSecrets, type Connector, type ConnectorKind,
} from "./runner.js";
import { egressDnsProblem, egressUrlProblem, type DnsResolver } from "./launchSafety.js";

export type CredentialFields = Record<string, string>;

export type ProviderSpec = {
  provider: ConnectorKind;
  label: string;
  /** How the customer connects: OAuth consent or a pasted token. */
  authKind: "oauth" | "token" | "api_key";
  /** Credential fields stored (encrypted) in the vault. */
  requiredFields: string[];
  optionalFields: string[];
  /** Plain-English setup note shown in integration settings. */
  setupNote: string;
};

export const PROVIDER_SPECS: Record<ConnectorKind, ProviderSpec> = {
  gmail: {
    provider: "gmail", label: "Gmail", authKind: "oauth",
    requiredFields: ["accessToken"], optionalFields: ["refreshToken", "fromEmail", "clientId", "clientSecret", "tokenExpiresAt"],
    setupNote: "Connect with Google OAuth (gmail.send scope). Tokens are encrypted in the vault; reconnect when Google expires them.",
  },
  sheets: {
    provider: "sheets", label: "Google Sheets", authKind: "oauth",
    requiredFields: ["accessToken", "spreadsheetId"], optionalFields: ["refreshToken", "range", "clientId", "clientSecret", "tokenExpiresAt"],
    setupNote: "Connect with Google OAuth (spreadsheets scope) and pick the spreadsheet rows are added to.",
  },
  whatsapp: {
    provider: "whatsapp", label: "WhatsApp", authKind: "token",
    requiredFields: ["accessToken", "phoneNumberId"], optionalFields: [],
    setupNote: "Use a WhatsApp Business Platform number: paste its access token and phone number ID from your Meta app.",
  },
  slack: {
    provider: "slack", label: "Slack", authKind: "token",
    requiredFields: ["botToken", "channel"], optionalFields: [],
    setupNote: "Install a Slack app with chat:write, paste the bot token (xoxb-…) and the channel to post in.",
  },
  telegram: {
    provider: "telegram", label: "Telegram", authKind: "token",
    requiredFields: ["botToken", "chatId"], optionalFields: [],
    setupNote: "Create a bot with BotFather, paste its token and the chat ID messages go to.",
  },
  calendar: {
    provider: "calendar", label: "Google Calendar", authKind: "oauth",
    requiredFields: ["accessToken"], optionalFields: ["refreshToken", "clientId", "clientSecret", "tokenExpiresAt", "calendarId", "timeZone"],
    setupNote: "Connect with Google OAuth (calendar.events scope). Calendar steps create events on your calendar; sample tests use a mock and create nothing.",
  },
  api: {
    provider: "api", label: "Any other app (API step)", authKind: "api_key",
    requiredFields: ["url"], optionalFields: ["method", "apiKey", "apiKeyHeader"],
    setupNote: "HTTPS endpoint only. The API key, if any, is encrypted in the vault and sent as a header.",
  },
};

export function validateCredential(provider: ConnectorKind, fields: CredentialFields): string[] {
  const spec = PROVIDER_SPECS[provider];
  const errors: string[] = [];
  for (const field of spec.requiredFields)
    if (!fields[field]?.trim()) errors.push(`${spec.label} needs ${field}.`);
  for (const [field, value] of Object.entries(fields)) {
    if (value.length > 4096) errors.push(`${field} is too long.`);
    if (![...spec.requiredFields, ...spec.optionalFields].includes(field))
      errors.push(`Unknown ${spec.label} field "${field}".`);
  }
  if (provider === "api" && fields.url) {
    const problem = genericApiUrlProblem(fields.url);
    if (problem) errors.push(problem);
  }
  if (provider === "slack" && fields.botToken && !fields.botToken.startsWith("xoxb-"))
    errors.push("Slack bot token should start with xoxb-.");
  return errors;
}

/** SSRF guard for the generic API step (A-Z N): HTTPS only, no
 *  credentials in URL, standard port only, no local/internal host,
 *  no alternate IP encodings, no private/loopback/link-local/
 *  metadata/reserved IP literals, optional egress allowlist.
 *  DNS answers and every redirect hop are revalidated at call time
 *  in createLiveConnector; a production egress proxy should also
 *  block private ranges independently. */
export function genericApiUrlProblem(raw: string, allowlist: string[] = []): string | null {
  return egressUrlProblem(raw, allowlist);
}

export type LiveConnectorOptions = {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  dnsResolver?: DnsResolver;
  egressAllowlist?: string[];
  maxResponseBytes?: number;
};

const defaultDnsResolver: DnsResolver = async (hostname) => {
  const dns = await import("node:dns/promises");
  const rows = await dns.lookup(hostname, { all: true, verbatim: true });
  return rows.map((r) => r.address);
};
const envAllowlist = (): string[] =>
  (process.env.FC_EGRESS_ALLOWLIST ?? "").split(",").map((v) => v.trim().toLowerCase()).filter(Boolean);

const str = (v: unknown): string => (typeof v === "string" ? v : v == null ? "" : String(v));

/** One provider HTTP call with the timeout/unknown policy above. */
async function providerCall(
  provider: ConnectorKind, fetchFn: typeof fetch, timeoutMs: number,
  url: string, init: RequestInit,
): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetchFn(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    /* Timeout/abort/network drop: the request may have arrived.
       Never claim "not sent". */
    throw new ConnectorOutcomeUnknownError(
      `${PROVIDER_SPECS[provider].label} did not reply in time, so we cannot tell whether the message was sent. ` +
      `Check ${PROVIDER_SPECS[provider].label} before retrying; FlowCheck will not resend it blindly. (${redactSecrets(e instanceof Error ? e.message : String(e))})`);
  }
  const text = await res.text().catch(() => "");
  if (text.length > 262_144)
    throw new ConnectorOutcomeUnknownError(
      `${PROVIDER_SPECS[provider].label} returned an oversized response, so the outcome needs checking before any retry.`);
  let data: Record<string, unknown> = {};
  try { data = JSON.parse(text) as Record<string, unknown>; } catch { data = {}; }
  if (res.status >= 300 && res.status < 400)
    throw new ConnectorNotSentError(
      `${PROVIDER_SPECS[provider].label} redirected the request, so nothing was sent through an unvalidated hop.`);
  if (res.ok) return data;
  const detail = redactSecrets(JSON.stringify(data).slice(0, 300));
  if (res.status === 429)
    throw new ConnectorNotSentError(`${PROVIDER_SPECS[provider].label} rate-limited the request, so nothing was sent. Wait and retry.`);
  if (res.status >= 400 && res.status < 500)
    throw new ConnectorNotSentError(
      `${PROVIDER_SPECS[provider].label} refused the request (${res.status}), so nothing was sent. Provider said: ${detail}`);
  throw new ConnectorOutcomeUnknownError(
    `${PROVIDER_SPECS[provider].label} returned ${res.status}, so we cannot tell whether the message was sent. Check before retrying.`);
}

function gmailRawMessage(to: string, subject: string, text: string, from?: string): string {
  const lines = [
    ...(from ? [`From: ${from}`] : []),
    `To: ${to}`,
    `Subject: ${subject.replace(/[\r\n]+/g, " ")}`,
    "Content-Type: text/plain; charset=utf-8",
    "",
    text,
  ];
  return Buffer.from(lines.join("\r\n"), "utf8").toString("base64url");
}

/** Build a live connector for one tenant credential. The credential
 *  fields are decrypted by the caller from the vault and live only
 *  in this closure; they are never logged or returned. */
export function createLiveConnector(
  provider: ConnectorKind, fields: CredentialFields, opts: LiveConnectorOptions = {},
): Connector {
  const errors = validateCredential(provider, fields);
  if (errors.length)
    throw new Error(`Cannot connect ${PROVIDER_SPECS[provider].label}: ${errors.join(" ")}`);
  const fetchFn = opts.fetchFn ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const jsonHeaders = (extra: Record<string, string> = {}): Record<string, string> => ({
    "content-type": "application/json", ...extra,
  });

  return {
    async execute(action: string, payload: Record<string, unknown>): Promise<{ detail: string }> {
      const message = str(payload.message ?? payload.text ?? payload.detail);
      const idempotencyKey = str(payload.idempotencyKey);
      switch (provider) {
        case "gmail": {
          const to = str(payload.to ?? payload.email ?? payload.customer_email ??
            payload.customerEmail ?? payload.contact_email ?? payload.recipient_email ??
            payload.recipientEmail ?? payload.toEmail ?? payload.recipient);
          if (!to) throw new ConnectorNotSentError("Gmail step has no recipient email address, so nothing was sent.");
          const data = await providerCall(provider, fetchFn, timeoutMs,
            "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
              method: "POST",
              headers: jsonHeaders({ authorization: `Bearer ${fields.accessToken}` }),
              body: JSON.stringify({
                raw: gmailRawMessage(to, str(payload.subject) || "Message from FlowCheck", message, fields.fromEmail),
              }),
            });
          return { detail: `Gmail sent message ${str(data.id) || "(id not returned)"} to ${to}.` };
        }
        case "sheets": {
          const range = encodeURIComponent(fields.range || "Sheet1!A1");
          const values = Array.isArray(payload.values)
            ? [payload.values.map((v) => str(v))]
            : [[message]];
          await providerCall(provider, fetchFn, timeoutMs,
            `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(fields.spreadsheetId!)}/values/${range}:append?valueInputOption=USER_ENTERED`, {
              method: "POST",
              headers: jsonHeaders({ authorization: `Bearer ${fields.accessToken}` }),
              body: JSON.stringify({ values }),
            });
          return { detail: "Google Sheets row added." };
        }
        case "whatsapp": {
          const to = str(payload.to ?? payload.phone ?? payload.customer_phone ??
            payload.customerPhone ?? payload.contact_phone ?? payload.recipient_phone ??
            payload.recipientPhone ?? payload.recipientPhoneNumber ?? payload.phoneNumber ??
            payload.phone_number ?? payload.whatsapp_number ?? payload.mobile_number ??
            payload.recipient).replace(/[^\d]/g, "");
          if (!to) throw new ConnectorNotSentError("WhatsApp step has no recipient phone number, so nothing was sent.");
          const data = await providerCall(provider, fetchFn, timeoutMs,
            `https://graph.facebook.com/v21.0/${encodeURIComponent(fields.phoneNumberId!)}/messages`, {
              method: "POST",
              headers: jsonHeaders({ authorization: `Bearer ${fields.accessToken}` }),
              body: JSON.stringify({
                messaging_product: "whatsapp", to, type: "text", text: { body: message },
              }),
            });
          const messages = data.messages as { id?: string }[] | undefined;
          return { detail: `WhatsApp sent message ${messages?.[0]?.id ?? "(id not returned)"}.` };
        }
        case "slack": {
          const data = await providerCall(provider, fetchFn, timeoutMs,
            "https://slack.com/api/chat.postMessage", {
              method: "POST",
              headers: jsonHeaders({ authorization: `Bearer ${fields.botToken}` }),
              body: JSON.stringify({ channel: str(payload.channel) || fields.channel, text: message }),
            });
          /* Slack returns HTTP 200 with ok:false for refusals. */
          if (data.ok !== true)
            throw new ConnectorNotSentError(
              `Slack refused the message (${str(data.error) || "unknown error"}), so nothing was sent.`);
          return { detail: `Slack message posted to ${str(data.channel) || fields.channel}.` };
        }
        case "telegram": {
          const data = await providerCall(provider, fetchFn, timeoutMs,
            `https://api.telegram.org/bot${fields.botToken}/sendMessage`, {
              method: "POST",
              headers: jsonHeaders(),
              body: JSON.stringify({ chat_id: str(payload.chatId) || fields.chatId, text: message }),
            });
          if (data.ok !== true)
            throw new ConnectorNotSentError("Telegram refused the message, so nothing was sent.");
          return { detail: "Telegram message sent." };
        }
        case "calendar": {
          /* Message is "Summary | start". An ISO start creates a
             timed event (1 hour); anything else is kept in the
             description of an all-day event today, never guessed. */
          const [summaryPart, ...rest] = message.split("|");
          const summary = (summaryPart ?? "").trim() || "FlowCheck event";
          const startText = rest.join("|").trim();
          const startDate = startText ? new Date(startText) : new Date(NaN);
          const timed = !Number.isNaN(startDate.getTime());
          const body = timed
            ? { summary, description: `Created by FlowCheck. ${startText}`,
                start: { dateTime: startDate.toISOString(), timeZone: fields.timeZone || undefined },
                end: { dateTime: new Date(startDate.getTime() + 3600_000).toISOString(),
                       timeZone: fields.timeZone || undefined } }
            : { summary, description: `Created by FlowCheck. Starts: ${startText || "not stated"}`,
                start: { date: new Date().toISOString().slice(0, 10) },
                end: { date: new Date(Date.now() + 86400_000).toISOString().slice(0, 10) } };
          const calendarId = encodeURIComponent(fields.calendarId || "primary");
          const data = await providerCall(provider, fetchFn, timeoutMs,
            `https://www.googleapis.com/calendar/v3/calendars/${calendarId}/events`, {
              method: "POST",
              headers: jsonHeaders({ authorization: `Bearer ${fields.accessToken}` }),
              body: JSON.stringify(body),
            });
          return { detail: `Google Calendar event created: ${summary}${data.id ? ` (${str(data.id)})` : ""}.` };
        }
        case "api": {
          const allowlist = opts.egressAllowlist ?? envAllowlist();
          const resolver = opts.dnsResolver ?? defaultDnsResolver;
          const method = (fields.method || "POST").toUpperCase();
          if (!["POST", "PUT", "PATCH"].includes(method))
            throw new ConnectorNotSentError(`API step method ${method} is not allowed for sending. Nothing was sent.`);
          const headerName = (fields.apiKeyHeader || "x-api-key").toLowerCase();
          if (!/^[a-z0-9-]{1,64}$/.test(headerName) ||
              ["host", "content-length", "cookie", "x-forwarded-for", "x-real-ip"].includes(headerName))
            throw new ConnectorNotSentError("That API key header name is not allowed. Nothing was sent.");
          let url = fields.url!;
          let sendKey = Boolean(fields.apiKey);
          for (let hop = 0; hop <= 3; hop++) {
            const problem = await egressDnsProblem(url, resolver, allowlist);
            if (problem) throw new ConnectorNotSentError(`${problem} Nothing was sent.`);
            let res: Response;
            try {
              res = await fetchFn(url, {
                method, redirect: "manual", signal: AbortSignal.timeout(timeoutMs),
                headers: jsonHeaders({
                  ...(sendKey && fields.apiKey ? { [headerName]: fields.apiKey } : {}),
                  ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
                }),
                body: JSON.stringify({ action, message, idempotencyKey: idempotencyKey || undefined }),
              });
            } catch (e) {
              throw new ConnectorOutcomeUnknownError(
                `The API did not reply in time, so we cannot tell whether it received the request. Check before retrying. (${redactSecrets(e instanceof Error ? e.message : String(e))})`);
            }
            const text = await res.text().catch(() => "");
            if (text.length > (opts.maxResponseBytes ?? 262_144))
              throw new ConnectorOutcomeUnknownError("The API returned an oversized response, so the outcome needs checking before any retry.");
            if (res.status >= 300 && res.status < 400) {
              const location = res.headers.get("location");
              if (!location || hop === 3)
                throw new ConnectorNotSentError("The API redirected too many times, so nothing further was sent.");
              const next = new URL(location, url).toString();
              if (new URL(next).hostname !== new URL(url).hostname) sendKey = false;
              url = next;
              continue;
            }
            if (res.ok) return { detail: `API step ${method} succeeded.` };
            if (res.status === 429)
              throw new ConnectorNotSentError("The API rate-limited the request, so nothing was sent. Wait and retry.");
            if (res.status >= 400 && res.status < 500)
              throw new ConnectorNotSentError(`The API refused the request (${res.status}), so nothing was sent.`);
            throw new ConnectorOutcomeUnknownError(`The API returned ${res.status}, so we cannot tell whether it processed the request. Check before retrying.`);
          }
          throw new ConnectorNotSentError("The API redirected too many times, so nothing further was sent.");
        }
      }
    },
  };
}

export type ConnectorMode = "mock" | "live";

/** Mock is the default. Live requires an explicit mode AND a tenant
 *  credential; live without a credential throws rather than
 *  pretending. */
export function connectorFor(
  provider: ConnectorKind, mode: ConnectorMode,
  fields: CredentialFields | null, opts: LiveConnectorOptions = {},
): Connector {
  if (mode === "mock") return new MockConnector(provider);
  if (!fields)
    throw new Error(
      `${PROVIDER_SPECS[provider].label} is not connected for this workspace, so live sending is refused. ` +
      "Connect it in integration settings first; mock mode stays available for sample tests.");
  return createLiveConnector(provider, fields, opts);
}

/* --- I: OAuth refresh/revoke + connector health diagnostics ---
   Fake-fetch tested. No provider app/account is live in this build;
   health results say mock/not-connected plainly instead of faking. */

export async function refreshGoogleCredential(
  fields: CredentialFields, opts: LiveConnectorOptions = {},
): Promise<CredentialFields> {
  if (!fields.refreshToken || !fields.clientId || !fields.clientSecret)
    throw new ConnectorNotSentError("Google token refresh needs a refresh token and OAuth client credentials in the vault. Reconnect the account.");
  const fetchFn = opts.fetchFn ?? fetch;
  const res = await fetchFn("https://oauth2.googleapis.com/token", {
    method: "POST", redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token", refresh_token: fields.refreshToken,
      client_id: fields.clientId, client_secret: fields.clientSecret,
    }).toString(),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof data.access_token !== "string")
    throw new ConnectorNotSentError("Google refused the token refresh, so the connection needs reconnecting. Nothing was sent.");
  return {
    ...fields,
    accessToken: data.access_token,
    tokenExpiresAt: String(Date.now() + Number(data.expires_in ?? 3600) * 1000),
  };
}

export async function revokeCredential(
  provider: ConnectorKind, fields: CredentialFields, opts: LiveConnectorOptions = {},
): Promise<{ revoked: boolean; detail: string }> {
  const fetchFn = opts.fetchFn ?? fetch;
  const timeout = opts.timeoutMs ?? 15_000;
  try {
    if (provider === "gmail" || provider === "sheets") {
      const token = fields.refreshToken || fields.accessToken;
      if (!token) return { revoked: false, detail: "No Google token was stored." };
      const res = await fetchFn("https://oauth2.googleapis.com/revoke", {
        method: "POST", redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token }).toString(),
        signal: AbortSignal.timeout(timeout),
      });
      return { revoked: res.ok, detail: res.ok ? "Google token revoked." : "Google did not confirm revocation; the local credential was still deleted." };
    }
    if (provider === "slack" && fields.botToken) {
      const res = await fetchFn("https://slack.com/api/auth.revoke", {
        method: "POST", redirect: "manual",
        headers: { authorization: `Bearer ${fields.botToken}` },
        signal: AbortSignal.timeout(timeout),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return { revoked: data.ok === true, detail: data.ok === true ? "Slack token revoked." : "Slack did not confirm revocation; the local credential was still deleted." };
    }
  } catch {
    return { revoked: false, detail: "Provider revocation could not be confirmed; the local credential was still deleted." };
  }
  return { revoked: false, detail: `${PROVIDER_SPECS[provider].label} has no token-revoke call here; delete/rotate the token in that provider too.` };
}

export type ConnectorHealth = {
  provider: ConnectorKind; status: "mock" | "not_connected" | "healthy" | "needs_reconnect" | "error";
  detail: string; checkedAt: number; expiresAt: number | null;
};

export async function connectorHealth(
  provider: ConnectorKind, fields: CredentialFields | null,
  mode: ConnectorMode = "mock", opts: LiveConnectorOptions = {},
): Promise<ConnectorHealth> {
  const checkedAt = Date.now();
  const expiresAt = fields?.tokenExpiresAt
    ? Number(fields.tokenExpiresAt) || Date.parse(fields.tokenExpiresAt) || null : null;
  if (mode === "mock")
    return { provider, status: "mock", checkedAt, expiresAt,
      detail: "Mock mode: pretend connection for sample tests. No real account is connected or checked." };
  if (!fields)
    return { provider, status: "not_connected", checkedAt, expiresAt: null,
      detail: `${PROVIDER_SPECS[provider].label} is not connected for this workspace.` };
  if (expiresAt && expiresAt < checkedAt && !fields.refreshToken)
    return { provider, status: "needs_reconnect", checkedAt, expiresAt,
      detail: `${PROVIDER_SPECS[provider].label} token has expired and no refresh token is stored. Reconnect it.` };
  const fetchFn = opts.fetchFn ?? fetch;
  const timeout = opts.timeoutMs ?? 10_000;
  const probe = async (url: string, headers: Record<string, string> = {}): Promise<boolean> => {
    const res = await fetchFn(url, { method: "GET", redirect: "manual", headers, signal: AbortSignal.timeout(timeout) });
    await res.text().catch(() => "");
    return res.ok;
  };
  try {
    let ok = false;
    if (provider === "gmail") ok = await probe("https://gmail.googleapis.com/gmail/v1/users/me/profile", { authorization: `Bearer ${fields.accessToken}` });
    else if (provider === "sheets") ok = await probe(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(fields.spreadsheetId ?? "")}`, { authorization: `Bearer ${fields.accessToken}` });
    else if (provider === "slack") ok = await probe("https://slack.com/api/auth.test", { authorization: `Bearer ${fields.botToken}` });
    else if (provider === "telegram") ok = await probe(`https://api.telegram.org/bot${fields.botToken}/getMe`);
    else if (provider === "whatsapp") ok = await probe(`https://graph.facebook.com/v21.0/${encodeURIComponent(fields.phoneNumberId ?? "")}`, { authorization: `Bearer ${fields.accessToken}` });
    else {
      const problem = await egressDnsProblem(fields.url ?? "", opts.dnsResolver ?? defaultDnsResolver, opts.egressAllowlist ?? envAllowlist());
      return { provider, status: problem ? "error" : "healthy", checkedAt, expiresAt,
        detail: problem ?? "API address passes SSRF/DNS checks. No test request was sent to your endpoint." };
    }
    return { provider, status: ok ? "healthy" : "needs_reconnect", checkedAt, expiresAt,
      detail: ok ? `${PROVIDER_SPECS[provider].label} answered the health check.` : `${PROVIDER_SPECS[provider].label} refused the health check. Reconnect it.` };
  } catch {
    return { provider, status: "error", checkedAt, expiresAt,
      detail: `${PROVIDER_SPECS[provider].label} health check could not complete. Check the connection and try again.` };
  }
}
