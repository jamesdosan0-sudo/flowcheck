/* FlowCheck Fix Tools: generic blueprint checking, secret scrubbing,
   silent-failure checks, plain-English API error decoding.
   Everything runs in the browser; nothing pasted here is uploaded. */

export type Finding = { level: "error" | "warn" | "ok"; text: string; fix?: string };
export type BlueprintAnalysis = { findings: Finding[]; workflow: unknown | null; stepCount: number };

const SECRET_PATTERNS: { label: string; re: RegExp }[] = [
  { label: "API key shaped value", re: /\b(sk-[A-Za-z0-9_-]{16,}|sk_(live|test)_[A-Za-z0-9]{16,}|rk_(live|test)_[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[A-Z0-9]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[A-Za-z0-9_-]{35}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|shpat_[A-Za-z0-9]{16,}|npm_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{16,}|hf_[A-Za-z0-9]{20,}|dop_v1_[a-f0-9]{32,})\b/ },
  { label: "Telegram bot token", re: /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/ },
  { label: "Bearer token", re: /Bearer\s+[A-Za-z0-9._-]{16,}/ },
  { label: "JWT", re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  { label: "private key block", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/ },
  { label: "secret-named field with a value", re: /["']?(access[_-]?token|refresh[_-]?token|client[_-]?secret|api[_-]?key|x-api-key|apiToken|auth[_-]?token|secret[_-]?key|private[_-]?key|session[_-]?token|password|passwd|authorization|aws[_-]?secret[_-]?access[_-]?key|access[_-]?key|dsn|connection[_-]?string|database[_-]?url)["']?\s*[:=]\s*["'][^"']{4,}["']/i },
  { label: "password value", re: /(password|passwd|pwd)\s*[:=]\s*["'][^"';]{4,}["']/i },
  { label: "connection-string password", re: /\b(password|pwd)\s*=\s*[^;\s"']{4,}/i },
  { label: "credentials in a web address", re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i },
  { label: "secret in a web address", re: /[?&](api[_-]?key|access_token|refresh_token|client_secret|x-api-key|token|secret|password|auth)=[^&\s"']+/i },
  { label: "generic secret assignment", re: /\b(api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|secret|token)\s*[:=]\s*["'][A-Za-z0-9._~+\/-]{12,}["']/i },
  /* Overnight QA 25 Dec: payment/identity shapes survived the
     cleaner (card, IBAN, SSN, "password is ..."). A shared
     blueprint must not carry them either. */
  { label: "payment card number", re: /\b(?:\d{4}[ -]){3}\d{4}\b|\b[3456]\d{14,15}\b/ },
  { label: "IBAN", re: /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,3})?\b/ },
  { label: "national ID number", re: /\b\d{3}-\d{2}-\d{4}\b/ },
  { label: "password written in words", re: /\b(password|passwd|pwd)\s+(is|:)\s+\S{4,}/i },
];

const SECRET_KEY = /(token|secret|password|passwd|pwd|apikey|accesskey|privatekey|authorization|bearer|credential|cookie|dsn|connectionstring|databaseurl|clientsecret|cardnumber|creditcard|debitcard|iban|ssn|socialsecurity|nationalid|cvv|cvc)/;
function isSecretKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  return normalized === "pindata" || normalized === "auth" || SECRET_KEY.test(normalized);
}

function scrubString(value: string): string {
  let text = value;
  // Full private-key block first, including the base64 body, even when it
  // is embedded in a note rather than a secret-named field.
  text = text.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "REMOVED");
  // URL credentials: keep scheme/host shape, remove the password.
  text = text.replace(/\b([a-z][a-z0-9+.-]*:\/\/[^\s/:@]+):[^\s/@]+@/gi, "$1:REMOVED@");
  text = text.replace(/\b(password|pwd)\s*=\s*[^;\s"']+/gi, "$1=REMOVED");
  for (const { re } of SECRET_PATTERNS) text = text.replace(new RegExp(re.source, "gi"), "REMOVED");
  return text;
}

/* Adversarial caps: a deeply nested or huge pasted file must not blow up
   memory when pretty-printed back. Beyond the caps the cleaned copy
   carries an explicit marker instead of the nested payload. */
export const SCRUB_MAX_DEPTH = 40;
export const SCRUB_MAX_NODES = 20000;
function scrub(value: unknown, depth = 0, budget = { nodes: SCRUB_MAX_NODES }): unknown {
  if (budget.nodes-- <= 0) return "REMOVED (cleaned copy truncated: file too large)";
  if (depth > SCRUB_MAX_DEPTH) return "REMOVED (cleaned copy truncated: nested too deeply)";
  if (Array.isArray(value)) return value.slice(0, 5000).map((v) => scrub(v, depth + 1, budget));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 5000)) {
      if (isSecretKey(k)) continue;
      out[k] = scrub(v, depth + 1, budget);
    }
    return out;
  }
  if (typeof value === "string") return scrubString(value.slice(0, 200000));
  return value;
}

export function cleanedWorkflow(workflow: unknown): string {
  return JSON.stringify(scrub(workflow), null, 2);
}

export const BLUEPRINT_MAX_CHARS = 2_000_000;
export function analyzeImport(raw: string): BlueprintAnalysis {
  if (raw.length > BLUEPRINT_MAX_CHARS)
    return { findings: [{ level: "error", text: "That blueprint is too large to check here (over 2,000,000 characters).", fix: "Split it or remove embedded data, then paste it again." }], workflow: null, stepCount: 0 };
  const findings: Finding[] = [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch {
    return { findings: [{ level: "error", text: "This is not valid JSON.", fix: "Copy the whole file again, including the first { and last }." }], workflow: null, stepCount: 0 };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    return { findings: [{ level: "error", text: "The file is JSON, but not a workflow blueprint object.", fix: "Export again from the builder and paste the whole file." }], workflow: null, stepCount: 0 };
  const w = parsed as { format?: unknown; name?: unknown; steps?: unknown; connections?: unknown };
  const rawSteps = Array.isArray(w.steps) ? w.steps : [];
  const steps: Record<string, unknown>[] = [];
  rawSteps.forEach((entry, i) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      findings.push({ level: "error", text: `Step ${i + 1} is not a valid step object and was skipped.`, fix: "Re-export from the builder so every step is a proper object." });
      return;
    }
    steps.push(entry as Record<string, unknown>);
  });
  if (w.format !== "flowcheck-blueprint")
    findings.push({ level: "warn", text: "No FlowCheck blueprint marker found.", fix: "Check every step by hand before setup." });
  if (typeof w.name !== "string" || !w.name.trim())
    findings.push({ level: "error", text: "The blueprint has no name.", fix: "Give it a clear name so you recognise it later." });
  if (!steps.length)
    findings.push({ level: "error", text: "No steps found.", fix: "A blueprint needs at least a start step and one action step." });
  const names = steps.map((s) => String(s.name ?? "")).filter(Boolean);
  if (new Set(names.map((n) => n.toLowerCase())).size !== names.length)
    findings.push({ level: "warn", text: "Two steps share a name.", fix: "Rename copies so setup notes stay unambiguous." });
  steps.forEach((s, i) => {
    if (!s.kind) findings.push({ level: "error", text: `Step ${i + 1} has no kind.`, fix: "Rebuild this step in the builder." });
    const fields = (s.fields && typeof s.fields === "object" && !Array.isArray(s.fields) ? s.fields : {}) as Record<string, unknown>;
    const empty = Object.entries(fields).filter(([, v]) => v === "" || v === null).map(([k]) => k);
    if (empty.length) findings.push({ level: "warn", text: `Step ${i + 1} (${String(s.name ?? "unnamed")}) has empty fields: ${empty.join(", ")}.`, fix: "Fill them during setup before activating." });
    if (s.kind === "code") findings.push({ level: "warn", text: `Step ${i + 1} contains custom code.`, fix: "Read it fully. Only run code you understand, with no secrets inside." });
  });
  const connections = (Array.isArray(w.connections) ? w.connections : [])
    .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === "object" && !Array.isArray(c));
  const nameSet = new Set(names);
  const stepByName = new Map(steps.map((st) => [String(st.name ?? ""), st]));
  let brokenConnections = 0;
  for (const c of connections) {
    if (!nameSet.has(String(c.from ?? "")) || !nameSet.has(String(c.to ?? ""))) brokenConnections++;
    const to = stepByName.get(String(c.to ?? ""));
    if (to && /if sending fails/i.test(String(to.name ?? "")) && c.branch !== "error")
      findings.push({ level: "error", text: "A failure alert is wired to run even when sending succeeds.", fix: "Connect it only on the error branch of the send step." });
  }
  if (brokenConnections)
    findings.push({ level: "error", text: `${brokenConnections} connection(s) point at a step that does not exist.`, fix: "Re-export from the builder so connections match step names." });
  for (const st of steps.filter((x) => x.kind === "if")) {
    const branches = connections.filter((c) => String(c.from ?? "") === String(st.name ?? "")).map((c) => String(c.branch ?? ""));
    if (connections.length && (!branches.includes("true") || !branches.includes("false")))
      findings.push({ level: "warn", text: `Condition "${String(st.name ?? "")}" does not have both true and false paths.`, fix: "Wire true to the send step and false to the log step so a no skips the message." });
  }
  for (const st of steps.filter((x) => x.kind === "approval")) {
    const branches = connections.filter((c) => String(c.from ?? "") === String(st.name ?? "")).map((c) => String(c.branch ?? ""));
    if (connections.length && (!branches.includes("approved") || !branches.includes("rejected")))
      findings.push({ level: "warn", text: `Approval step "${String(st.name ?? "")}" does not have both approved and rejected paths.`, fix: "Wire approved to the send step and rejected to the log step." });
  }
  const kinds = steps.map((st) => String(st.kind ?? ""));
  const sendIdx = kinds.findIndex((k) => k === "whatsapp" || k === "email");
  if (kinds[0] === "schedule" && sendIdx > 0 && !kinds.slice(0, sendIdx).includes("fetch"))
    findings.push({ level: "warn", text: "Scheduled workflow messages customers but no step fetches the recipient records.", fix: "Add a Get the records step after the schedule." });
  for (const { label, re } of SECRET_PATTERNS)
    if (re.test(raw)) findings.push({ level: "error", text: `Possible secret found: ${label}.`, fix: "Use the cleaned copy, then rotate that secret where it was issued." });
  if (findings.length > 100) {
    const extra = findings.length - 100;
    findings.length = 100;
    findings.push({ level: "warn", text: `${extra} more finding(s) were not listed.`, fix: "Fix the listed problems first, then check again." });
  }
  if (!findings.some((f) => f.level !== "ok"))
    findings.push({ level: "ok", text: `Blueprint looks sound: ${steps.length} steps, connections intact, and no secret-shaped values spotted by these checks. That is not a guarantee the file is secret-free; review it yourself before sharing, and test with dummy data first.` });
  return { findings, workflow: parsed, stepCount: steps.length };
}

export function analyzeSilent(raw: string): Finding[] {
  const findings = analyzeImport(raw).findings.filter((f) => f.level !== "ok");
  let steps: Record<string, unknown>[] = [];
  try {
    const w = JSON.parse(raw) as { steps?: unknown };
    if (Array.isArray(w.steps))
      steps = w.steps.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object" && !Array.isArray(x));
  } catch { /* already reported */ }
  const kinds = steps.map((s) => String(s.kind ?? ""));
  if (steps.length && !kinds.some((k) => ["manual", "schedule", "webhook"].includes(k)))
    findings.push({ level: "warn", text: "No start step: nothing triggers this workflow, so it can look successful while never running.", fix: "Add a schedule, webhook or manual start step." });
  if (steps.length && !kinds.some((k) => ["whatsapp", "email", "slack", "telegram", "sheets", "calendar", "http"].includes(k)))
    findings.push({ level: "warn", text: "No step sends or saves anything: a run can succeed with zero visible output.", fix: "Add a message, sheet, calendar or API step, or confirm that is intended." });
  if (!findings.length)
    findings.push({ level: "ok", text: "No silent-failure pattern spotted. Still send yourself one test run and check the output arrived." });
  return findings;
}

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
