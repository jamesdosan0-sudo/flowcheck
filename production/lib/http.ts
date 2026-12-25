/* Shared HTTP helpers for Vercel functions: JSON, security headers and
   the noindex default. Until Abdul Wali Qureshi approves domain + integration +
   indexing, every response carries X-Robots-Tag: noindex, nofollow. */

import { config } from "./config.js";

export function securityHeaders(): Record<string, string> {
  return {
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": "camera=(), microphone=(), geolocation=()",
    "content-security-policy": "default-src 'self'; script-src 'self' 'unsafe-inline' https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.doubleclick.net https://*.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self' https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.doubleclick.net https://*.google.com https://*.googleadservices.com; frame-src https://googleads.g.doubleclick.net https://tpc.googlesyndication.com https://*.googlesyndication.com https://*.doubleclick.net; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    "strict-transport-security": "max-age=31536000; includeSubDomains",
    ...(config.indexing ? {} : { "x-robots-tag": "noindex, nofollow" }),
  };
}

export function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...securityHeaders(), ...extra },
  });
}

export function html(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...securityHeaders() },
  });
}

/** FC-31: every public JSON endpoint enforces a byte limit BEFORE
 *  parsing, on both the declared content-length and the actual streamed
 *  body (a lying or absent header cannot smuggle an unbounded body).
 *  Limits are per endpoint: auth/checkout bodies are tiny; the actions
 *  endpoint is larger only because Fix Tools accepts a pasted blueprint
 *  (itself capped at 2,000,000 characters in dispatch). */
export const BODY_LIMITS = {
  auth: 16_384,
  checkout: 4_096,
  actions: 2_600_000,
  webhook: 1_000_000,
  /* Workspace: flow definitions (capped at 200,000 chars) + AI input. */
  workspace: 512_000,
} as const;

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export const tooLarge = (): HttpError =>
  new HttpError(413, "That request is too large. Send a smaller one and try again.");

export async function readBodyLimited(req: Request, maxBytes: number): Promise<string> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) throw tooLarge();
  if (!req.body) {
    const text = await req.text();
    if (new TextEncoder().encode(text).length > maxBytes) throw tooLarge();
    return text;
  }
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(merged);
}

export async function readJson(req: Request, maxBytes: number = BODY_LIMITS.auth): Promise<Record<string, unknown>> {
  const raw = await readBodyLimited(req, maxBytes);
  if (!raw.trim()) return {};
  let v: unknown;
  try { v = JSON.parse(raw); } catch {
    throw new HttpError(400, "That request could not be read. Check it and try again.");
  }
  /* null / array / string / number bodies are a plain 400, never a 500
     and never silently treated as an empty object (24 Dec deploy QA). */
  if (!v || typeof v !== "object" || Array.isArray(v))
    throw new HttpError(400, "That request could not be read. Check it and try again.");
  return v as Record<string, unknown>;
}

/** True only for a syntactically valid IPv4 or IPv6 address, so a
 *  spoofed header value can never become an arbitrary rate-limit key. */
export function isValidIp(value: string): boolean {
  const v = value.trim().toLowerCase();
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(v))
    return v.split(".").every((part) => Number(part) <= 255 && String(Number(part)) === part);
  /* IPv4-mapped IPv6 (::ffff:1.2.3.4) is a real client address on
     dual-stack proxies; overnight QA 25 Dec it fell into the shared
     unknown bucket with every other mapped client. */
  const mapped = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(v);
  if (mapped) return mapped[1]!.split(".").every((part) => Number(part) <= 255 && String(Number(part)) === part);
  // IPv6: hex groups and colons only, at least one colon, sane length.
  return v.length >= 2 && v.length <= 45 && /^[0-9a-f:]+$/.test(v) && v.includes(":") &&
    !v.includes(":::") && v.split(":").every((g) => g.length <= 4);
}

const firstValidIp = (header: string | null): string | null => {
  for (const part of (header ?? "").split(",")) {
    const candidate = part.trim();
    if (candidate && isValidIp(candidate)) return candidate.toLowerCase();
  }
  return null;
};
const lastValidIp = (header: string | null): string | null => {
  const parts = (header ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const candidate = parts[i]!;
    if (isValidIp(candidate)) return candidate.toLowerCase();
  }
  return null;
};

/** Client IP for rate limiting, spoof-resistant (24 Dec QA).
 *  Never trust the FIRST x-forwarded-for value: a client can send that
 *  header itself, and platforms append the real address after it.
 *  Order: Vercel's platform-set x-vercel-forwarded-for, then the
 *  platform-set x-real-ip, then the LAST valid x-forwarded-for entry
 *  (the one the nearest trusted proxy appended). Anything malformed
 *  falls back to one shared "unknown" bucket instead of a fresh
 *  attacker-chosen bucket per request. */
export function clientIp(req: Request): string {
  return firstValidIp(req.headers.get("x-vercel-forwarded-for"))
    ?? firstValidIp(req.headers.get("x-real-ip"))
    ?? lastValidIp(req.headers.get("x-forwarded-for"))
    ?? "unknown";
}

export function isSecureRequest(req: Request): boolean {
  return new URL(req.url).protocol === "https:" || config.isProductionDeploy;
}

export function fail(e: unknown): Response {
  if (e instanceof HttpError) return json({ ok: false, message: e.message }, e.status);
  const raw = e instanceof Error ? e.message : "";
  const known = /^(Unknown action\.|Describe the problem|Unknown submission kind\.)/.test(raw);
  const unavailable = /not configured|unavailable/.test(raw);
  const message = known ? raw
    : unavailable ? "That service is not configured yet. Please try again later."
    : "Server error. Please try again.";
  return json({ ok: false, message }, unavailable ? 503 : known ? 400 : 500);
}

/** S: CSRF/origin guard for cookie-authenticated mutations.
    SameSite=Lax is one layer; this rejects cross-site browser posts
    even if a cookie is somehow attached. Non-browser clients without
    Origin/Sec-Fetch-Site still need a valid session and rate limits. */
export function csrfProblem(req: Request): string | null {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method.toUpperCase())) return null;
  const fetchSite = (req.headers.get("sec-fetch-site") ?? "").toLowerCase();
  if (fetchSite === "cross-site") return "Cross-site requests are not allowed.";
  const origin = req.headers.get("origin");
  if (!origin) return null;
  let originUrl: URL;
  try { originUrl = new URL(origin); } catch { return "That request origin is not valid."; }
  const allowed = new Set<string>();
  if (config.siteUrl) allowed.add(new URL(config.siteUrl).origin);
  try { allowed.add(new URL(req.url).origin); } catch { /* ignore */ }
  return allowed.has(originUrl.origin) ? null : "Cross-site requests are not allowed.";
}
