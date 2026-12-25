/* FlowCheck credential vault: AES-256-GCM encryption at rest for
   customer integration credentials (Gmail/Sheets OAuth tokens,
   WhatsApp/Slack/Telegram/API keys).

   Rules:
   - The key comes from FC_ENCRYPTION_KEY in the server environment
     only: 32 random bytes, base64 (44 chars) or hex (64 chars).
     Generate one with: openssl rand -base64 32
   - Missing or weak keys fail startup wherever live credentials are
     handled (assertVaultReady). There is no default key and no
     plaintext fallback: without a valid key, storing a credential
     is refused, never silently stored in the clear.
   - Ciphertext format: fcv1.<keyId>.<iv>.<tag>.<ciphertext>, all
     base64url. The tenant id + provider are bound as GCM additional
     authenticated data, so a ciphertext copied into another
     tenant's row (or another provider's row) will not decrypt.
   - Rotation: set FC_ENCRYPTION_KEY to the new key with a new
     FC_ENCRYPTION_KEY_ID, and FC_ENCRYPTION_KEY_PREVIOUS to the old
     key. Old ciphertexts still decrypt; rotateSecret() re-encrypts
     them under the current key. Remove the previous key only after
     every row has been rotated.
   - Plaintext exists only in memory for the outbound provider call.
     It is never logged, returned to the UI, or put in a workflow. */

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export type VaultKeys = {
  /** Current key material, base64 or hex, exactly 32 bytes. */
  current: string;
  /** Label stored in the ciphertext so rotation can find old rows. */
  currentId: string;
  /** Previous key material during rotation (decrypt-only). */
  previous?: string;
  previousId?: string;
};

const WEAK = /change-?me|^(secret|password|changeme|test|example)/i;

/** Parse and validate key material. Throws a plain, actionable error
 *  for missing, malformed, wrong-length or obviously weak keys. */
export function parseVaultKey(raw: string | undefined, name = "FC_ENCRYPTION_KEY"): Buffer {
  const value = (raw ?? "").trim();
  if (!value)
    throw new Error(
      `${name} is not set. Live integration credentials cannot be stored or read without it. ` +
      "Generate one with: openssl rand -base64 32");
  if (WEAK.test(value))
    throw new Error(`${name} looks like a placeholder, not a random key. Generate one with: openssl rand -base64 32`);
  let key: Buffer | null = null;
  if (/^[0-9a-fA-F]{64}$/.test(value)) key = Buffer.from(value, "hex");
  else if (/^[A-Za-z0-9+/=_-]{40,48}$/.test(value)) {
    try { key = Buffer.from(value, "base64"); } catch { key = null; }
  }
  if (!key || key.length !== 32)
    throw new Error(
      `${name} must be exactly 32 random bytes encoded as base64 (44 characters) or hex (64 characters). ` +
      "Generate one with: openssl rand -base64 32");
  /* All-same-byte and low-entropy keys are refused even at full length. */
  if (new Set(key).size < 8)
    throw new Error(`${name} has too little randomness. Generate one with: openssl rand -base64 32`);
  return key;
}

export function vaultKeysFromEnv(env: Record<string, string | undefined> = process.env): VaultKeys {
  return {
    current: env.FC_ENCRYPTION_KEY ?? "",
    currentId: (env.FC_ENCRYPTION_KEY_ID ?? "k1").trim() || "k1",
    previous: env.FC_ENCRYPTION_KEY_PREVIOUS || undefined,
    previousId: (env.FC_ENCRYPTION_KEY_PREVIOUS_ID ?? "k0").trim() || "k0",
  };
}

/** Fail-fast gate: call at startup wherever live mode, payments with
 *  stored credentials, or credential storage is enabled. In mock/dev
 *  mode with no credentials stored, callers may skip this, but the
 *  moment a real secret is saved the key must exist (encryptSecret
 *  enforces it again). */
export function assertVaultReady(keys: VaultKeys = vaultKeysFromEnv()): void {
  parseVaultKey(keys.current);
  if (keys.previous) parseVaultKey(keys.previous, "FC_ENCRYPTION_KEY_PREVIOUS");
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(keys.currentId))
    throw new Error("FC_ENCRYPTION_KEY_ID must be 1-32 letters, digits, hyphens or underscores.");
}

export function vaultConfigured(keys: VaultKeys = vaultKeysFromEnv()): boolean {
  try { assertVaultReady(keys); return true; } catch { return false; }
}

const b64url = (b: Buffer): string => b.toString("base64url");

/** Encrypt one credential payload. `aad` binds the ciphertext to its
 *  tenant + provider (for example "tenantId:gmail"). */
export function encryptSecret(plaintext: string, aad: string, keys: VaultKeys = vaultKeysFromEnv()): string {
  if (!plaintext) throw new Error("Refusing to encrypt an empty credential.");
  const key = parseVaultKey(keys.current);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `fcv1.${keys.currentId}.${b64url(iv)}.${b64url(tag)}.${b64url(ct)}`;
}

export function decryptSecret(ciphertext: string, aad: string, keys: VaultKeys = vaultKeysFromEnv()): string {
  const parts = ciphertext.split(".");
  if (parts.length !== 5 || parts[0] !== "fcv1")
    throw new Error("Stored credential has an unknown format. It was not decrypted.");
  const [, keyId, ivPart, tagPart, ctPart] = parts as [string, string, string, string, string];
  let key: Buffer;
  if (keyId === keys.currentId) key = parseVaultKey(keys.current);
  else if (keys.previous && keyId === (keys.previousId ?? "k0"))
    key = parseVaultKey(keys.previous, "FC_ENCRYPTION_KEY_PREVIOUS");
  else
    throw new Error(
      `Stored credential was encrypted with key "${keyId}", which is not configured. ` +
      "Set FC_ENCRYPTION_KEY_PREVIOUS to that key during rotation; refusing to guess.");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivPart, "base64url"));
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(ctPart, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    /* Tampered ciphertext, wrong tenant/provider binding, or wrong
       key: one plain error, no oracle detail. */
    throw new Error("Stored credential could not be decrypted. It may be damaged or belong to another workspace; reconnect the integration.");
  }
}

/** Re-encrypt a ciphertext under the current key (rotation sweep).
 *  Returns the input unchanged when it already uses the current key. */
export function rotateSecret(ciphertext: string, aad: string, keys: VaultKeys = vaultKeysFromEnv()): string {
  const keyId = ciphertext.split(".")[1];
  if (keyId === keys.currentId) return ciphertext;
  return encryptSecret(decryptSecret(ciphertext, aad, keys), aad, keys);
}

export function credentialAad(tenantId: string, provider: string): string {
  return `${tenantId}:${provider}`;
}
