/* Engine SaaS audit tests: tenant API keys + roles, rate limits,
   credential vault, real integration connectors (fake fetch, no
   real account), strict env, backup/restore. Local only. */

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngineServer, parseEngineApiKeys, startEngineServerFromEnv } from "../../server/src/engineServer.js";
import { mockConnectors, type RunnerWorkflow } from "../../server/src/runner.js";
import {
  assertVaultReady, decryptSecret, encryptSecret, parseVaultKey, rotateSecret,
} from "../../server/src/vault.js";
import { connectorFor, createLiveConnector, validateCredential } from "../../server/src/integrations.js";
import { backupEngineStore } from "../../engine/scripts/backup.js";
import { restoreEngineStore } from "../../engine/scripts/restore.js";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}
const throwsWith = (fn: () => unknown, part: string): boolean => {
  try { fn(); return false; } catch (e) { return e instanceof Error && e.message.includes(part); }
};

/* --- Vault --- */
const key1 = Buffer.alloc(32, 7).toString("base64"); // low entropy on purpose? no: use varied bytes below
const varied = (seed: number): string =>
  Buffer.from(Array.from({ length: 32 }, (_, i) => (seed + i * 37) % 256)).toString("base64");
const keys = { current: varied(11), currentId: "k1" };
void key1;
const cipher = encryptSecret('{"accessToken":"secret-token-value"}', "ten_a:gmail", keys);
check("vault ciphertext does not contain plaintext", !cipher.includes("secret-token-value") && cipher.startsWith("fcv1.k1."));
check("vault decrypt roundtrip", decryptSecret(cipher, "ten_a:gmail", keys).includes("secret-token-value"));
check("vault wrong tenant AAD cannot decrypt (cross-tenant copy fails)",
  throwsWith(() => decryptSecret(cipher, "ten_b:gmail", keys), "could not be decrypted"));
check("vault wrong provider AAD cannot decrypt",
  throwsWith(() => decryptSecret(cipher, "ten_a:slack", keys), "could not be decrypted"));
const tampered = cipher.slice(0, -4) + (cipher.endsWith("AAAA") ? "BBBB" : "AAAA");
check("vault tampered ciphertext rejected",
  throwsWith(() => decryptSecret(tampered, "ten_a:gmail", keys), "could not be decrypted"));
check("vault missing key fails", throwsWith(() => parseVaultKey(""), "FC_ENCRYPTION_KEY is not set"));
check("vault weak placeholder key fails", throwsWith(() => parseVaultKey("changeme-please-123456"), "placeholder"));
check("vault short key fails", throwsWith(() => parseVaultKey(Buffer.alloc(16, 3).toString("base64")), "exactly 32"));
check("vault low-entropy key fails", throwsWith(() => parseVaultKey(Buffer.alloc(32, 7).toString("base64")), "too little randomness"));
check("vault hex key accepted", parseVaultKey(Buffer.from(Array.from({ length: 32 }, (_, i) => i * 3 % 256)).toString("hex")).length === 32);
check("assertVaultReady missing key fails startup", throwsWith(() => assertVaultReady({ current: "", currentId: "k1" }), "not set"));
const rotated = rotateSecret(cipher, "ten_a:gmail",
  { current: varied(99), currentId: "k2", previous: keys.current, previousId: "k1" });
check("vault rotation re-encrypts under new key id", rotated.startsWith("fcv1.k2."));
check("vault rotated ciphertext decrypts with new key only",
  decryptSecret(rotated, "ten_a:gmail", { current: varied(99), currentId: "k2" }).includes("secret-token-value"));
check("vault old ciphertext decrypts during rotation with previous key",
  decryptSecret(cipher, "ten_a:gmail", { current: varied(99), currentId: "k2", previous: keys.current, previousId: "k1" }).includes("secret-token-value"));

/* --- Integrations (fake fetch) --- */
type Call = { url: string; init: RequestInit };
function fakeFetch(response: { status?: number; body?: unknown }, calls: Call[]): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(response.body ?? { ok: true, id: "msg-1" }),
      { status: response.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}
{
  const calls: Call[] = [];
  const gmail = createLiveConnector("gmail", { accessToken: "tok", fromEmail: "me@biz.com" },
    { fetchFn: fakeFetch({ body: { id: "g1" } }, calls) });
  const r = await gmail.execute("send", { to: "a@b.com", subject: "Hi", message: "Hello there" });
  check("gmail live connector calls Gmail send API", calls[0]!.url.includes("gmail.googleapis.com/gmail/v1/users/me/messages/send") && r.detail.includes("g1"));
  check("gmail sends bearer token header only", (calls[0]!.init.headers as Record<string, string>).authorization === "Bearer tok");

  const slackCalls: Call[] = [];
  const slack = createLiveConnector("slack", { botToken: "xoxb-test", channel: "#sales" },
    { fetchFn: fakeFetch({ body: { ok: true, channel: "C1" } }, slackCalls) });
  await slack.execute("send", { message: "New lead" });
  check("slack live connector posts to chat.postMessage", slackCalls[0]!.url === "https://slack.com/api/chat.postMessage");

  const tgCalls: Call[] = [];
  const telegram = createLiveConnector("telegram", { botToken: "123:abc", chatId: "42" },
    { fetchFn: fakeFetch({ body: { ok: true } }, tgCalls) });
  await telegram.execute("send", { message: "Ping" });
  check("telegram live connector calls bot sendMessage", tgCalls[0]!.url.includes("api.telegram.org/bot123:abc/sendMessage"));

  const waCalls: Call[] = [];
  const whatsapp = createLiveConnector("whatsapp", { accessToken: "tok", phoneNumberId: "555" },
    { fetchFn: fakeFetch({ body: { messages: [{ id: "w1" }] } }, waCalls) });
  const wr = await whatsapp.execute("send", { to: "+92 300 1234567", message: "Hi" });
  check("whatsapp live connector calls Graph messages API", waCalls[0]!.url.includes("graph.facebook.com/v21.0/555/messages") && wr.detail.includes("w1"));

  const sheetsCalls: Call[] = [];
  const sheets = createLiveConnector("sheets", { accessToken: "tok", spreadsheetId: "sheet1" },
    { fetchFn: fakeFetch({ body: {} }, sheetsCalls) });
  await sheets.execute("insert_row", { values: ["Sam", "sam@example.com"] });
  check("sheets live connector appends a row", sheetsCalls[0]!.url.includes("sheets.googleapis.com/v4/spreadsheets/sheet1/values/"));

  const apiCalls: Call[] = [];
  const api = createLiveConnector("api", { url: "https://example.com/hook", apiKey: "k" },
    { fetchFn: fakeFetch({ body: {} }, apiCalls), dnsResolver: async () => ["93.184.216.34"] });
  await api.execute("send_request", { message: "x", idempotencyKey: "idem-1" });
  check("generic API connector sends idempotency key header",
    (apiCalls[0]!.init.headers as Record<string, string>)["idempotency-key"] === "idem-1");
  check("generic API SSRF private URL refused at validation",
    validateCredential("api", { url: "https://192.168.1.5/hook" }).length > 0);
  check("generic API http URL refused", validateCredential("api", { url: "http://example.com/hook" }).length > 0);

  const refused = createLiveConnector("slack", { botToken: "xoxb-test", channel: "#x" },
    { fetchFn: fakeFetch({ status: 403, body: { error: "not_in_channel" } }, []) });
  let notSent = false;
  try { await refused.execute("send", { message: "x" }); }
  catch (e) { notSent = (e as { outcome?: string }).outcome === "not_sent"; }
  check("provider 4xx is not_sent (safe retry)", notSent);

  const timingOut = createLiveConnector("gmail", { accessToken: "tok" }, {
    fetchFn: (async () => { throw new Error("The operation timed out"); }) as typeof fetch,
  });
  let unknown = false;
  try { await timingOut.execute("send", { to: "a@b.com", message: "x" }); }
  catch (e) { unknown = (e as { outcome?: string }).outcome === "unknown"; }
  check("provider timeout is outcome unknown (never blind resend)", unknown);

  const slackRefused = createLiveConnector("slack", { botToken: "xoxb-test", channel: "#x" },
    { fetchFn: fakeFetch({ body: { ok: false, error: "channel_not_found" } }, []) });
  let slackNotSent = false;
  try { await slackRefused.execute("send", { message: "x" }); }
  catch (e) { slackNotSent = (e as { outcome?: string }).outcome === "not_sent"; }
  check("slack ok:false refusal is not_sent", slackNotSent);

  check("mock is the default connector", connectorFor("gmail", "mock", null).constructor.name === "MockConnector");
  check("live without credential refuses, never pretends",
    throwsWith(() => connectorFor("gmail", "live", null), "not connected"));
}

/* --- Engine tenant isolation + roles + rate limits --- */
const workflow: RunnerWorkflow = {
  id: "lead-flow", name: "Lead flow", trigger: "form", triggerNote: "test",
  steps: [{ id: "s1", name: "Send reply", kind: "send", connector: "whatsapp", message: "Hi {{name}}" }],
  spendCapCents: 10000, paused: false,
};
const approvalWorkflow: RunnerWorkflow = {
  id: "approval-flow", name: "Approval flow", trigger: "form", triggerNote: "test",
  steps: [
    { id: "a1", name: "Approve", kind: "approval" },
    { id: "s1", name: "Send", kind: "send", connector: "whatsapp", message: "Hi {{name}}" },
  ],
  spendCapCents: 10000, paused: false,
};
{
  const dir = mkdtempSync(join(tmpdir(), "flowcheck-engine-saas-"));
  const connectors = mockConnectors();
  const app = createEngineServer({
    storePath: join(dir, "store.json"),
    token: "operator-service-token-0123456789abcdef",
    apiKeys: [
      { key: "tenant-a-owner-key-0123456789abcdef", tenantId: "ten_a", role: "owner" },
      { key: "tenant-a-member-key-0123456789abcdef", tenantId: "ten_a", role: "member" },
      { key: "tenant-a-viewer-key-0123456789abcdef", tenantId: "ten_a", role: "viewer" },
      { key: "tenant-b-owner-key-0123456789abcdef", tenantId: "ten_b", role: "owner" },
    ],
    connectors, sleep: async () => {}, workerIntervalMs: 60_000,
  });
  const port = await app.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${port}`;
  const call = async (path: string, key: string, body?: unknown) => {
    const res = await fetch(`${base}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
  };
  const A = "tenant-a-owner-key-0123456789abcdef";
  const AM = "tenant-a-member-key-0123456789abcdef";
  const AV = "tenant-a-viewer-key-0123456789abcdef";
  const B = "tenant-b-owner-key-0123456789abcdef";
  try {
    check("tenant A imports flow", (await call("/api/v1/flows/import", A, workflow)).status === 200);
    check("tenant B imports same flow id separately", (await call("/api/v1/flows/import", B, workflow)).status === 200);
    const trigA = await call("/api/v1/webhooks/lead-flow", A, { name: "Alice", phone: "+15551234567", idempotencyKey: "evt-1" });
    check("tenant A trigger runs", trigA.data.status === "done");
    const runB = await call("/api/v1/runs/lead-flow/evt-1", B);
    check("tenant B cannot read tenant A run by id tamper (404)", runB.status === 404);
    const runsB = await call("/api/v1/runs", B);
    check("tenant B history contains none of tenant A runs",
      JSON.stringify(runsB.data).includes("Alice") === false);
    const flowsB = await call("/api/v1/flows", B);
    check("tenant B flow list only own tenant",
      ((flowsB.data.flows as { tenantId: string }[]) ?? []).every((f) => f.tenantId === "ten_b"));
    check("viewer cannot import", (await call("/api/v1/flows/import", AV, workflow)).status === 403);
    check("viewer cannot trigger", (await call("/api/v1/webhooks/lead-flow", AV, { name: "X", idempotencyKey: "v1" })).status === 403);
    check("viewer can read own tenant run", (await call("/api/v1/runs/lead-flow/evt-1", AV)).status === 200);
    check("wrong key rejected", (await call("/api/v1/runs", "wrong-key-0123456789abcdef")).status === 401);

    await call("/api/v1/flows/import", A, approvalWorkflow);
    const waiting = await call("/api/v1/webhooks/approval-flow", AM, { name: "Bob", phone: "+15551234567", idempotencyKey: "ap-1" });
    check("member can trigger approval flow", waiting.data.status === "waiting_approval");
    check("member cannot approve", (await call("/api/v1/runs/approval-flow/ap-1/approve", AM, {})).status === 403);
    check("tenant B cannot approve tenant A run (404)", (await call("/api/v1/runs/approval-flow/ap-1/approve", B, {})).status === 404);
    const approved = await call("/api/v1/runs/approval-flow/ap-1/approve", A, {});
    check("owner can approve own tenant run",
      approved.status === 200 && (approved.data.run as { status: string }).status === "done");
    check("pause is tenant-scoped (B pausing own flow does not pause A)",
      (await call("/api/v1/flows/lead-flow/pause", B, {})).status === 200 &&
      (await call("/api/v1/webhooks/lead-flow", A, { name: "Carol", phone: "+15551234567", idempotencyKey: "evt-2" })).data.status === "done");
  } finally {
    await app.close();
  }

  /* Rate limit: tiny per-tenant budget. */
  const limited = createEngineServer({
    storePath: join(dir, "limited.json"),
    apiKeys: [{ key: "tenant-a-owner-key-0123456789abcdef", tenantId: "ten_a", role: "owner" }],
    connectors: mockConnectors(), sleep: async () => {}, workerIntervalMs: 60_000,
    rateLimitPerTenantPerMinute: 3, rateLimitPerClientPerMinute: 1000,
  });
  const lport = await limited.listen(0, "127.0.0.1");
  try {
    let last = 0;
    for (let i = 0; i < 5; i++) {
      const res = await fetch(`http://127.0.0.1:${lport}/api/v1/runs`,
        { headers: { authorization: "Bearer tenant-a-owner-key-0123456789abcdef" } });
      last = res.status;
    }
    check("per-tenant rate limit returns 429", last === 429);
  } finally {
    await limited.close();
  }
}

/* --- Strict env --- */
check("API keys bad JSON fails", throwsWith(() => parseEngineApiKeys("not json"), "JSON array"));
check("API keys parse valid", parseEngineApiKeys('[{"key":"k","tenantId":"ten_a","role":"member"}]').length === 1);
{
  const saved = { ...process.env };
  const attempt = async (env: Record<string, string>): Promise<string> => {
    for (const k of Object.keys(process.env)) if (k.startsWith("FC_")) delete process.env[k];
    Object.assign(process.env, env);
    try { await startEngineServerFromEnv(); return ""; }
    catch (e) { return e instanceof Error ? e.message : String(e); }
  };
  check("invalid FC_CONNECTOR_MODE fails startup",
    (await attempt({ FC_CONNECTOR_MODE: "banana" })).includes("not valid"));
  check("invalid FC_ENGINE_PORT fails startup",
    (await attempt({ FC_ENGINE_PORT: "abc" })).includes("FC_ENGINE_PORT"));
  check("live mode without vault key fails startup",
    (await attempt({ FC_CONNECTOR_MODE: "live" })).includes("FC_ENCRYPTION_KEY"));
  check("live mode with vault key still refused in engine-only package",
    (await attempt({ FC_CONNECTOR_MODE: "live", FC_ENCRYPTION_KEY: varied(5) })).includes("SaaS layer"));
  check("weak service token on non-loopback fails startup",
    (await attempt({ FC_ENGINE_HOST: "0.0.0.0", FC_ENGINE_TOKEN: "short" })).includes("too short"));
  for (const k of Object.keys(process.env)) if (k.startsWith("FC_")) delete process.env[k];
  Object.assign(process.env, saved);
}

/* --- Backup / restore --- */
{
  const dir = mkdtempSync(join(tmpdir(), "flowcheck-backup-"));
  const storePath = join(dir, "engine-store.json");
  writeFileSync(storePath, JSON.stringify({ version: 1, runs: {}, outbox: {}, workflows: {} }));
  writeFileSync(`${storePath}.log`, "");
  const backupDir = join(dir, "backup1");
  backupEngineStore(storePath, backupDir);
  check("backup writes manifest", readFileSync(join(backupDir, "manifest.json"), "utf8").includes("sha") === false ||
    readFileSync(join(backupDir, "manifest.json"), "utf8").includes("engine-store.json"));
  const restoredPath = join(dir, "restored", "engine-store.json");
  restoreEngineStore(backupDir, restoredPath);
  check("restore roundtrip", readFileSync(restoredPath, "utf8").includes('"version":1'));
  check("restore refuses overwrite without --force",
    throwsWith(() => restoreEngineStore(backupDir, restoredPath), "--force"));
  writeFileSync(join(backupDir, "engine-store.json"), "tampered");
  check("restore refuses tampered backup (hash mismatch)",
    throwsWith(() => restoreEngineStore(backupDir, join(dir, "other.json"), true), "SHA-256"));
}

console.log(`\nengine-saas: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
