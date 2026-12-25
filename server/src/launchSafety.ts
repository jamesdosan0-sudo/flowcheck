/* A-Z launch safety primitives shared by the hosted engine and the
   production workspace. Pure and fake-input testable: no network,
   no provider account and no secret is needed to verify them. */

import { redactDeep, redactSecrets } from "./runner.js";

export const BLUEPRINT_SCHEMA_VERSION = 2;
export const ENGINE_PROTOCOL_VERSION = 1;
export const CONNECTOR_CONFIG_VERSION = 1;
export const API_VERSION = 1;

/* --- N: SSRF / egress --- */

export function parseIpv4(value: string): number[] | null {
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  const out: number[] = [];
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    out.push(n);
  }
  return out;
}

export function isPrivateOrReservedIpv4(parts: number[]): boolean {
  const [a = 0, b = 0, c = 0] = parts;
  return a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224;
}

export function parseIpv6(value: string): number[] | null {
  let v = value.trim().toLowerCase().replace(/^\[|\]$/g, "").split("%")[0] ?? "";
  if (!v.includes(":")) return null;
  const embedded = v.match(/(\d+\.\d+\.\d+\.\d+)$/);
  let tail: number[] = [];
  if (embedded) {
    const v4 = parseIpv4(embedded[1] ?? "");
    if (!v4) return null;
    tail = [((v4[0] ?? 0) << 8) | (v4[1] ?? 0), ((v4[2] ?? 0) << 8) | (v4[3] ?? 0)];
    v = v.slice(0, v.length - (embedded[1] ?? "").length).replace(/:$/, "");
  }
  const halves = v.split("::");
  if (halves.length > 2) return null;
  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const groups = side.split(":");
    const out: number[] = [];
    for (const g of groups) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };
  const left = parseSide(halves[0] ?? "");
  const right = halves.length === 2 ? parseSide(halves[1] ?? "") : [];
  if (!left || !right) return null;
  const total = left.length + right.length + tail.length;
  if (halves.length === 1 && total !== 8) return null;
  if (halves.length === 2 && total >= 8) return null;
  return [...left, ...Array(Math.max(0, 8 - total)).fill(0), ...right, ...tail];
}

export function isPrivateOrReservedIp(value: string): boolean {
  const v4 = parseIpv4(value.trim());
  if (v4) return isPrivateOrReservedIpv4(v4);
  const g = parseIpv6(value);
  if (!g) return true; // unparseable IP literal is never safe egress
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, h = 0, i = 0] = g;
  if (g.every((x) => x === 0)) return true; // ::
  if (g.slice(0, 7).every((x) => x === 0) && i === 1) return true; // ::1
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0xffff)
    return isPrivateOrReservedIpv4([h >> 8, h & 255, i >> 8, i & 255]);
  if ((a & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((a & 0xffc0) === 0xfe80) return true; // fe80::/10 link local
  if ((a & 0xff00) === 0xff00) return true; // multicast
  if (a === 0x0100 && b === 0 && c === 0 && d === 0) return true; // 100::/64 discard
  if (a === 0x2001 && b === 0x0db8) return true; // documentation
  if (a === 0x2001 && b === 0) return true; // Teredo / special
  if (a === 0x0064 && b === 0xff9b) return true; // NAT64 translation
  return false;
}

const alternateIpEncoding = (host: string): boolean =>
  /^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host) ||
  host.split(".").some((p) => /^0\d+$/.test(p) || /^0x[0-9a-f]+$/i.test(p));

export function egressUrlProblem(raw: string, allowlist: string[] = []): string | null {
  let url: URL;
  try { url = new URL(raw); } catch { return "That API address is not a valid URL."; }
  if (url.protocol !== "https:") return "API steps must use an https:// address.";
  if (url.username || url.password) return "Do not put a username or password in the API address. Use the encrypted credential fields.";
  if (url.port && url.port !== "443") return "API steps may only use the standard HTTPS port (443).";
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") ||
      host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".home"))
    return "That API address points at a local or internal host, so it is blocked.";
  if (alternateIpEncoding(host))
    return "That API address uses an alternate IP encoding, so it is blocked. Use a normal public hostname.";
  if ((parseIpv4(host) || host.includes(":")) && isPrivateOrReservedIp(host))
    return "That API address points at a private, loopback, link-local, metadata or reserved IP, so it is blocked.";
  if (allowlist.length && !allowlist.some((allowed) =>
    host === allowed || host.endsWith(`.${allowed.replace(/^\*\./, "")}`)))
    return "That API host is not on this server's egress allowlist.";
  return null;
}

export type DnsResolver = (hostname: string) => Promise<string[]>;

/** DNS-rebinding defence: every resolved address must be public.
    Call immediately before the request and again on every redirect.
    A production egress proxy/firewall should also block private
    ranges independently (documented in the launch checklist). */
export async function egressDnsProblem(
  raw: string, resolve: DnsResolver, allowlist: string[] = [],
): Promise<string | null> {
  const basic = egressUrlProblem(raw, allowlist);
  if (basic) return basic;
  const host = new URL(raw).hostname.toLowerCase().replace(/\.$/, "");
  if (parseIpv4(host) || host.includes(":")) return null;
  let addresses: string[];
  try { addresses = await resolve(host); }
  catch { return "That API host could not be resolved safely, so nothing was sent."; }
  if (!addresses.length) return "That API host resolved to no addresses, so nothing was sent.";
  if (addresses.some((address) => isPrivateOrReservedIp(address)))
    return "That API host resolves to a private, loopback, link-local, metadata or reserved IP, so it is blocked.";
  return null;
}

/* --- H/J: consent, opt-out, quiet hours, DST schedules --- */

/** One canonical form per recipient, so formatting can never bypass
    an opt-out (v0.6.0 QA: +923002222222 was suppressed while
    923002222222 still sent). Emails compare lowercased. Phones
    compare digits only, with the 00 international prefix folded to
    the country code, so +92 300-2222222, 00923002222222 and
    923002222222 are the same person. */
export const normalizeRecipient = (value: string): string => {
  const trimmed = value.trim().toLowerCase();
  if (trimmed.includes("@")) return trimmed.replace(/\s+/g, "");
  const digits = trimmed.replace(/\D/g, "");
  if (digits) return digits.startsWith("00") ? digits.slice(2) : digits;
  return trimmed.replace(/[\s()-]/g, "");
};

export function messagingSafetyProblem(opts: {
  channel: string;
  recipient: string;
  consentConfirmed?: boolean;
  suppressions?: Iterable<string>;
}): string | null {
  const recipient = normalizeRecipient(opts.recipient);
  if (!recipient) return "A recipient is required before sending.";
  /* Suppression entries may be bare recipients or channel:recipient.
     Normalize the recipient part only; normalizing the whole entry
     would mangle the channel prefix into the comparison. */
  const suppressed = new Set([...(opts.suppressions ?? [])].map((entry) => {
    const match = /^(whatsapp|email|sms|any):(.*)$/i.exec(entry.trim());
    return match
      ? `${match[1]!.toLowerCase()}:${normalizeRecipient(match[2]!)}`
      : normalizeRecipient(entry);
  }));
  if (suppressed.has(recipient) || suppressed.has(`${opts.channel}:${recipient}`) ||
      suppressed.has(`any:${recipient}`))
    return "That recipient has opted out, so nothing was sent.";
  if (["whatsapp", "email", "sms"].includes(opts.channel) && opts.consentConfirmed === false)
    return "Consent is not confirmed for that recipient, so nothing was sent.";
  return null;
}

function zonedParts(date: Date, timeZone: string): Record<string, number> {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const out: Record<string, number> = {};
  for (const p of parts) if (p.type !== "literal") out[p.type] = Number(p.value);
  return out;
}

export function isQuietTime(now: Date, timeZone: string, startHour: number, endHour: number): boolean {
  const hour = zonedParts(now, timeZone).hour ?? 0;
  if (startHour === endHour) return false;
  return startHour < endHour
    ? hour >= startHour && hour < endHour
    : hour >= startHour || hour < endHour;
}

/** Next instant outside quiet hours. Minute scan is deliberately
    simple and DST-safe: Intl supplies the local hour at each real
    instant, including spring-forward and fall-back transitions. */
export function nextAllowedSendTime(
  now: Date, timeZone: string, startHour = 21, endHour = 8,
): Date {
  if (!isQuietTime(now, timeZone, startHour, endHour)) return now;
  const candidate = new Date(now.getTime());
  candidate.setUTCSeconds(0, 0);
  for (let i = 0; i < 60 * 49; i++) {
    candidate.setUTCMinutes(candidate.getUTCMinutes() + 1);
    if (!isQuietTime(candidate, timeZone, startHour, endHour)) return candidate;
  }
  return candidate;
}

/** Next daily local HH:MM strictly after `after`, DST-safe. A local
    time skipped by spring-forward resolves to the first real instant
    after the gap on that local date. */
export function nextDailySchedule(after: Date, timeZone: string, hour: number, minute = 0): Date {
  const start = new Date(after.getTime());
  start.setUTCSeconds(0, 0);
  start.setUTCMinutes(start.getUTCMinutes() + 1);
  let previousLocalMinutes: number | null = null;
  for (let i = 0; i < 60 * 73; i++) {
    const candidate = new Date(start.getTime() + i * 60_000);
    const p = zonedParts(candidate, timeZone);
    const localMinutes = (p.hour ?? 0) * 60 + (p.minute ?? 0);
    const target = hour * 60 + minute;
    if (localMinutes === target) return candidate;
    if (previousLocalMinutes !== null && previousLocalMinutes < target &&
        localMinutes > target && localMinutes - previousLocalMinutes > 1)
      return candidate; // spring-forward gap
    previousLocalMinutes = localMinutes;
  }
  return new Date(after.getTime() + 24 * 3600_000);
}

/* --- H: approval policy --- */

export type ApprovalPolicy = {
  requireApprovalBeforeCustomerSend: boolean;
  approvalTimeoutHours: number;
  quietStartHour: number;
  quietEndHour: number;
  timeZone: string;
};
export const DEFAULT_APPROVAL_POLICY: ApprovalPolicy = {
  requireApprovalBeforeCustomerSend: true,
  approvalTimeoutHours: 72,
  quietStartHour: 21,
  quietEndHour: 8,
  timeZone: "UTC",
};
export function approvalExpired(requestedAt: number, now: number, policy = DEFAULT_APPROVAL_POLICY): boolean {
  return now - requestedAt > policy.approvalTimeoutHours * 3600_000;
}

/* --- L: structured logs --- */

export function structuredLog(event: string, fields: Record<string, unknown> = {}): string {
  const safe = redactDeep(fields) as Record<string, unknown>;
  return redactSecrets(JSON.stringify({
    ts: new Date().toISOString(), event, ...safe,
  }));
}

/* --- S: admin MFA (TOTP) hook --- */

function base32Decode(value: string): Uint8Array {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = value.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0, current = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) throw new Error("Invalid base32 secret.");
    current = (current << 5) | idx;
    bits += 5;
    if (bits >= 8) { out.push((current >>> (bits - 8)) & 255); bits -= 8; }
  }
  return new Uint8Array(out);
}

/* Pure SHA-1/HMAC so this module stays browser-bundle safe (the
   builder imports the compiler, which imports these primitives).
   TOTP only; not a general crypto library. */
function sha1(input: Uint8Array): Uint8Array {
  const ml = input.length;
  const padded = new Uint8Array((((ml + 9 + 63) >> 6) << 6));
  padded.set(input);
  padded[ml] = 0x80;
  const bitLen = ml * 8;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 4, bitLen >>> 0);
  view.setUint32(padded.length - 8, Math.floor(bitLen / 2 ** 32));
  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  const rol = (v: number, n: number) => ((v << n) | (v >>> (32 - n))) >>> 0;
  for (let chunk = 0; chunk < padded.length; chunk += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(chunk + i * 4);
    for (let i = 16; i < 80; i++)
      w[i] = rol((w[i - 3]! ^ w[i - 8]! ^ w[i - 14]! ^ w[i - 16]!) >>> 0, 1);
    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let i = 0; i < 80; i++) {
      let f: number, k: number;
      if (i < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
      else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
      else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
      else { f = b ^ c ^ d; k = 0xca62c1d6; }
      const temp = (rol(a, 5) + (f >>> 0) + e + k + w[i]!) >>> 0;
      e = d; d = c; c = rol(b, 30); b = a; a = temp;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
  }
  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  [h0, h1, h2, h3, h4].forEach((h, i) => outView.setUint32(i * 4, h));
  return out;
}

function hmacSha1(key: Uint8Array, message: Uint8Array): Uint8Array {
  const block = new Uint8Array(64);
  block.set(key.length > 64 ? sha1(key) : key);
  const inner = new Uint8Array(64 + message.length);
  const outerPad = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    inner[i] = block[i]! ^ 0x36;
    outerPad[i] = block[i]! ^ 0x5c;
  }
  inner.set(message, 64);
  const outer = new Uint8Array(64 + 20);
  outer.set(outerPad);
  outer.set(sha1(inner), 64);
  return sha1(outer);
}

export function totpCode(secretBase32: string, atMs = Date.now()): string {
  const counter = Math.floor(atMs / 30_000);
  const msg = new Uint8Array(8);
  new DataView(msg.buffer).setBigUint64(0, BigInt(counter));
  const digest = hmacSha1(base32Decode(secretBase32), msg);
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const binary = (((digest[offset] ?? 0) & 0x7f) << 24) |
    (((digest[offset + 1] ?? 0) & 0xff) << 16) |
    (((digest[offset + 2] ?? 0) & 0xff) << 8) |
    ((digest[offset + 3] ?? 0) & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

export function verifyTotp(secretBase32: string, code: string, atMs = Date.now()): boolean {
  if (!/^\d{6}$/.test(code)) return false;
  let ok = false;
  for (const drift of [-30_000, 0, 30_000]) {
    const expected = totpCode(secretBase32, atMs + drift);
    let diff = 0;
    for (let i = 0; i < 6; i++) diff |= expected.charCodeAt(i) ^ code.charCodeAt(i);
    if (diff === 0) ok = true;
  }
  return ok;
}

/* --- Y: backpressure --- */

export function queueAdmissionProblem(opts: {
  queued: number; running: number; maxQueued: number; maxConcurrent: number;
}): string | null {
  if (opts.queued >= opts.maxQueued)
    return "The automation queue is full right now. Nothing was queued; try again shortly.";
  if (opts.running > opts.maxConcurrent)
    return "Too many automations are running at once. This job stays queued.";
  return null;
}
