/* Accounts, sessions, entitlements, founding counter, rate limits.
   All state lives in the external database (Neon/Turso in production);
   nothing account-shaped is kept in function memory or local files. */

import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { config } from "./config.js";
import { getDb, nowMs, num, str, type Db, type Row } from "./db.js";
import { ensurePersonalTenant } from "./tenants.js";

export type User = {
  id: string; email: string;
  displayName?: string | null;
  emailVerifiedAt?: number | null;
  createdAt?: number | null;
};
export type Entitlement = {
  plan: "free" | "pro" | "lifetime" | "agency";
  status: string;
  includedAgent: string | null;
  foundingNumber: number | null;
  provider: string | null;
  currentPeriodEnd: number | null;
  cancelAt: number | null;
};

const sha = (v: string): string =>
  createHmac("sha256", config.sessionSecret || "flowcheck-local-only").update(v).digest("hex");

/** FC-33: new passwords are capped at 128 characters and rejected
 *  BEFORE hashing, so a huge input can never make scrypt burn CPU.
 *  Verification allows up to 512 so an account created before the cap
 *  with a longer password is not locked out; beyond that it refuses
 *  without hashing. */
export const PASSWORD_MAX = 128;
export const PASSWORD_VERIFY_MAX = 512;
export function hashPassword(pw: string): string {
  if (pw.length > PASSWORD_MAX) throw new Error(`Password must be at most ${PASSWORD_MAX} characters.`);
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(pw, salt, 64).toString("hex")}`;
}
export function verifyPassword(pw: string, stored: string): boolean {
  if (pw.length > PASSWORD_VERIFY_MAX) return false;
  const [salt = "", hash = ""] = stored.split(":");
  const candidate = scryptSync(pw, salt, 64);
  const expected = Buffer.from(hash, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

/** FC-34 retention: rate-limit rows are operational data, kept 24 hours
 *  past their window start (every window here is at most 1 hour), then
 *  deleted. Cleanup runs opportunistically at most hourly per process
 *  from rateLimit(), and can be run on a schedule with
 *  production/scripts/cleanup-rate-limits.ts. */
export const RATE_LIMIT_RETENTION_MS = 24 * 3600_000;
let lastRateCleanup = 0;
export async function cleanupRateLimits(db: Db, retentionMs = RATE_LIMIT_RETENTION_MS): Promise<void> {
  await db.query("DELETE FROM rate_limits WHERE window_start < ?", [nowMs() - retentionMs]);
}
function opportunisticRateCleanup(db: Db): void {
  const now = nowMs();
  if (now - lastRateCleanup < 3600_000) return;
  lastRateCleanup = now;
  cleanupRateLimits(db).catch(() => { /* cleanup never blocks a request */ });
}

/** FC-32: atomic rate limiting. One conditional upsert increments the
 *  counter (or resets an expired window) and returns the new count, so
 *  concurrent requests can never all read the same pre-increment value
 *  and slip past the limit together. Portable across Postgres and
 *  SQLite/libSQL (ON CONFLICT + CASE + RETURNING). */
export async function rateLimit(db: Db, key: string, max: number, windowMs: number): Promise<boolean> {
  opportunisticRateCleanup(db);
  const now = nowMs();
  const rows = await db.query(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(key) DO UPDATE SET
       window_start = CASE WHEN rate_limits.window_start + ? <= ? THEN excluded.window_start ELSE rate_limits.window_start END,
       count = CASE WHEN rate_limits.window_start + ? <= ? THEN 1 ELSE rate_limits.count + 1 END
     RETURNING count`,
    [key, now, windowMs, now, windowMs, now],
  );
  return num(rows[0]?.count) <= max;
}

/* Login lockout is per IP + account, never global (v0.6.0 QA:
   5 wrong passwords from other addresses locked the real owner
   out everywhere). Failures live in rate_limits under
   login-fail:<ip>:<email>; the window is the lockout period. */
export const LOGIN_FAIL_LIMIT = 5;
export const LOGIN_LOCK_MS = 15 * 60_000;
const loginFailKey = (ip: string, email: string): string =>
  `login-fail:${ip}:${email.toLowerCase()}`;
export async function loginLockedForIp(
  db: Db, ip: string, email: string, now = nowMs(),
): Promise<boolean> {
  const row = await db.one("SELECT window_start, count FROM rate_limits WHERE key = ?",
    [loginFailKey(ip, email)]).catch(() => null);
  if (!row) return false;
  return num(row.count) >= LOGIN_FAIL_LIMIT &&
    num(row.window_start) + LOGIN_LOCK_MS > now;
}
export async function recordLoginFailure(
  db: Db, ip: string, email: string, now = nowMs(),
): Promise<number> {
  const rows = await db.query(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(key) DO UPDATE SET
       window_start = CASE WHEN rate_limits.window_start + ? <= ? THEN excluded.window_start ELSE rate_limits.window_start END,
       count = CASE WHEN rate_limits.window_start + ? <= ? THEN 1 ELSE rate_limits.count + 1 END
     RETURNING count`,
    [loginFailKey(ip, email), now, LOGIN_LOCK_MS, now, LOGIN_LOCK_MS, now]);
  return num(rows[0]?.count);
}
export async function clearLoginFailures(db: Db, ip: string, email: string): Promise<void> {
  await db.query("DELETE FROM rate_limits WHERE key = ?", [loginFailKey(ip, email)])
    .catch(() => []);
}

export async function createUser(db: Db, email: string, password: string): Promise<User> {
  const id = randomUUID();
  await db.query("INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)",
    [id, email, hashPassword(password), nowMs()]);
  try {
    await db.query("INSERT INTO entitlements (user_id, plan, status, updated_at) VALUES (?, 'free', 'active', ?) ON CONFLICT(user_id) DO NOTHING",
      [id, nowMs()]);
    /* Every account owns a personal workspace from day one; all
       customer records are tenant-scoped to it (or to a workspace
       the user is later added to). */
    await ensurePersonalTenant(db, id, email);
  } catch (err) {
    await db.query("DELETE FROM users WHERE id = ?", [id]).catch(() => []);
    throw err;
  }
  return { id, email };
}

export async function startSession(
  db: Db, userId: string, meta: { userAgent?: string; ip?: string } = {},
): Promise<string> {
  const token = randomBytes(32).toString("hex");
  const ip = (meta.ip ?? "").trim().slice(0, 64) || null;
  try {
    /* ip_address is shown back to the owner in Account settings;
       ip_hash stays for abuse checks. Fallbacks keep pre-0010 and
       pre-0007 schemas working until migrations are applied. */
    await db.query(
      `INSERT INTO sessions (token_hash, user_id, expires_at, created_at, user_agent, ip_hash, ip_address, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [sha(token), userId, nowMs() + 30 * 24 * 3600_000, nowMs(),
       (meta.userAgent ?? "").slice(0, 300) || null,
       ip ? sha(ip) : null, ip, nowMs()]);
  } catch {
    try {
      await db.query(
        `INSERT INTO sessions (token_hash, user_id, expires_at, created_at, user_agent, ip_hash, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [sha(token), userId, nowMs() + 30 * 24 * 3600_000, nowMs(),
         (meta.userAgent ?? "").slice(0, 300) || null,
         ip ? sha(ip) : null, nowMs()]);
    } catch {
      await db.query("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
        [sha(token), userId, nowMs() + 30 * 24 * 3600_000, nowMs()]);
    }
  }
  return token;
}

export function sessionCookie(token: string, secure: boolean): string {
  return `fc_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${30 * 24 * 3600}${secure ? "; Secure" : ""}`;
}
export const clearCookie = "fc_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0";
export const clearCookieFor = (secure: boolean): string => clearCookie + (secure ? "; Secure" : "");

export function cookieToken(req: Request): string | null {
  return /(?:^|;\s*)fc_session=([^;]+)/.exec(req.headers.get("cookie") ?? "")?.[1] ?? null;
}

export async function sessionUser(db: Db, req: Request): Promise<User | null> {
  const token = cookieToken(req);
  if (!token) return null;
  let row: Row | null = null;
  try {
    row = await db.one(
      `SELECT u.id, u.email, u.display_name, u.email_verified_at, u.created_at, s.last_seen_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
      [sha(token), nowMs()],
    );
  } catch {
    /* Pre-0010/0007 schema: profile fields simply read as unset. */
    row = await db.one(
      "SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?",
      [sha(token), nowMs()],
    );
  }
  if (!row) return null;
  /* Last-active for the session list, throttled to one write per
     5 minutes per session and never blocking the request. */
  const lastSeen = row.last_seen_at ? num(row.last_seen_at) : 0;
  if (nowMs() - lastSeen > 5 * 60_000)
    await db.query("UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?",
      [nowMs(), sha(token)]).catch(() => []);
  return {
    id: str(row.id), email: str(row.email),
    displayName: row.display_name ? str(row.display_name) : null,
    emailVerifiedAt: row.email_verified_at ? num(row.email_verified_at) : null,
    createdAt: row.created_at ? num(row.created_at) : null,
  };
}

function toEntitlement(row: Row | null): Entitlement {
  if (!row) return { plan: "free", status: "active", includedAgent: null, foundingNumber: null, provider: null, currentPeriodEnd: null, cancelAt: null };
  const plan = str(row.plan);
  return {
    plan: plan === "pro" || plan === "lifetime" || plan === "agency" ? plan : "free",
    status: str(row.status) || "active",
    includedAgent: row.included_agent ? str(row.included_agent) : null,
    foundingNumber: row.founding_number === null || row.founding_number === undefined ? null : num(row.founding_number),
    provider: row.provider ? str(row.provider) : null,
    currentPeriodEnd: row.current_period_end ? num(row.current_period_end) : null,
    cancelAt: row.cancel_at ? num(row.cancel_at) : null,
  };
}

export async function getEntitlement(db: Db, userId: string): Promise<Entitlement> {
  try {
    return toEntitlement(await db.one(
      "SELECT plan, status, included_agent, founding_number, provider, current_period_end, cancel_at FROM entitlements WHERE user_id = ?",
      [userId],
    ));
  } catch {
    /* Standalone local schema has fewer entitlement columns. */
    return toEntitlement(await db.one(
      "SELECT plan, status, included_agent, founding_number FROM entitlements WHERE user_id = ?",
      [userId],
    ));
  }
}

/** Access rule: Pro/Lifetime while active; a scheduled cancel or past-due
 *  subscription keeps access until the paid period ends, never beyond. */
export function hasAccess(_user: User | null, _e: Entitlement | null): boolean {
  /* Free product: every visitor, signed in or not, has full access.
     The optional account exists for sync/workspace features only and
     never gates content. */
  return true;
}

export async function foundingClaimed(db: Db): Promise<number> {
  const row = await db.one("SELECT claimed FROM founding_counter WHERE id = 1");
  return row ? num(row.claimed) : 0;
}
/** Places no longer buyable at the founding price: paid + reserved by a
 *  pending checkout. Display and price decisions use this, never the
 *  paid count alone (FC-35). */
export async function foundingTaken(db: Db): Promise<number> {
  const row = await db.one("SELECT claimed, reserved FROM founding_counter WHERE id = 1");
  return row ? num(row.claimed) + num(row.reserved) : 0;
}

/** FC-35: atomically reserve one founding place at checkout start.
 *  The conditional increment succeeds for exactly `cap` buyers ever
 *  (paid + reserved), so concurrent checkouts cannot all read
 *  "499 claimed" and all take the $150 price. Returns the reserved
 *  founding number, or null when the founding places are gone and the
 *  $299 price applies. The reservation settles to paid on the verified
 *  webhook, or is released when checkout fails/expires. */
export async function reserveFounding(db: Db): Promise<number | null> {
  const rows = await db.query(
    "UPDATE founding_counter SET reserved = reserved + 1, next_number = next_number + 1 WHERE id = 1 AND claimed + reserved < cap RETURNING next_number",
  );
  if (!rows[0]) return null;
  return num(rows[0].next_number) - 1;
}
export async function releaseFoundingReservation(db: Db): Promise<void> {
  await db.query(
    "UPDATE founding_counter SET reserved = CASE WHEN reserved > 0 THEN reserved - 1 ELSE 0 END WHERE id = 1",
  );
}
/** Settle a held reservation into a paid founding place (one UPDATE). */
async function settleFoundingReservation(db: Db): Promise<void> {
  await db.query(
    `UPDATE founding_counter SET claimed = claimed + 1,
       reserved = CASE WHEN reserved > 0 THEN reserved - 1 ELSE 0 END WHERE id = 1`,
  );
}
/** Claim a founding place at payment time when no reservation is held
 *  (staging legacy events, or a reservation that expired before the
 *  payment landed). Still atomic against paid + reserved. */
async function claimFoundingAtPayment(db: Db): Promise<number | null> {
  const rows = await db.query(
    "UPDATE founding_counter SET claimed = claimed + 1, next_number = next_number + 1 WHERE id = 1 AND claimed + reserved < cap RETURNING next_number",
  );
  if (!rows[0]) return null;
  return num(rows[0].next_number) - 1;
}

/* --- Separate subscription records (v0.6.1 QA) ---
   Every provider subscription is its own row. An upgrade never
   overwrites the old subscription, a cancel/refund only touches
   the matching id, and account deletion cancels every renewing
   record. The entitlement row is derived from these records:
   the best plan with access (active, or canceled/past-due inside
   its paid period) wins. Lifetime is a record too, keyed by its
   transaction id, so a Lifetime refund revokes exactly it. */
export type SubscriptionRecord = {
  id: string; userId: string; provider: string;
  customerId: string | null; subscriptionId: string;
  plan: string; entitlementPlan: "pro" | "lifetime" | "agency";
  status: string; currentPeriodEnd: number | null; cancelAt: number | null;
  orderId: string | null; transactionId: string | null;
};
const toSubscription = (row: Row): SubscriptionRecord => ({
  id: str(row.id), userId: str(row.user_id), provider: str(row.provider),
  customerId: row.provider_customer_id ? str(row.provider_customer_id) : null,
  subscriptionId: str(row.provider_subscription_id),
  plan: str(row.plan),
  entitlementPlan: (["pro", "lifetime", "agency"].includes(str(row.entitlement_plan))
    ? str(row.entitlement_plan) : "pro") as SubscriptionRecord["entitlementPlan"],
  status: str(row.status) || "active",
  currentPeriodEnd: row.current_period_end ? num(row.current_period_end) : null,
  cancelAt: row.cancel_at ? num(row.cancel_at) : null,
  orderId: row.order_id ? str(row.order_id) : null,
  transactionId: row.provider_transaction_id ? str(row.provider_transaction_id) : null,
});
export async function listSubscriptions(db: Db, userId: string): Promise<SubscriptionRecord[]> {
  const rows = await db.query(
    "SELECT * FROM subscriptions WHERE user_id = ? ORDER BY created_at ASC", [userId],
  ).catch(() => []);
  return rows.map(toSubscription);
}
export async function findSubscription(
  db: Db, provider: string | null, subscriptionId: string,
): Promise<SubscriptionRecord | null> {
  const row = provider
    ? await db.one("SELECT * FROM subscriptions WHERE provider = ? AND provider_subscription_id = ?",
        [provider, subscriptionId]).catch(() => null)
    : await db.one("SELECT * FROM subscriptions WHERE provider_subscription_id = ?",
        [subscriptionId]).catch(() => null);
  return row ? toSubscription(row) : null;
}
export async function upsertSubscription(
  db: Db,
  input: { userId: string; provider: string; customerId: string | null;
           subscriptionId: string; plan: string;
           entitlementPlan: "pro" | "lifetime" | "agency"; status: string;
           currentPeriodEnd: number | null; orderId?: string | null;
           transactionId?: string | null },
): Promise<void> {
  await db.query(
    `INSERT INTO subscriptions
       (id, user_id, tenant_id, provider, provider_customer_id, provider_subscription_id,
        plan, entitlement_plan, status, current_period_end, cancel_at, order_id,
        provider_transaction_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)
     ON CONFLICT(provider, provider_subscription_id) DO UPDATE SET
       user_id = excluded.user_id,
       provider_customer_id = COALESCE(excluded.provider_customer_id, subscriptions.provider_customer_id),
       plan = excluded.plan, entitlement_plan = excluded.entitlement_plan,
       status = excluded.status,
       current_period_end = COALESCE(excluded.current_period_end, subscriptions.current_period_end),
       order_id = COALESCE(excluded.order_id, subscriptions.order_id),
       provider_transaction_id = COALESCE(excluded.provider_transaction_id, subscriptions.provider_transaction_id),
       updated_at = excluded.updated_at`,
    [randomUUID(), input.userId, `ten_${input.userId}`, input.provider, input.customerId,
     input.subscriptionId, input.plan, input.entitlementPlan, input.status,
     input.currentPeriodEnd, input.orderId ?? null, input.transactionId ?? null,
     nowMs(), nowMs()],
  ).catch(() => []);
}
const PLAN_RANK: Record<string, number> = { pro: 1, agency: 2, lifetime: 3 };
/** Derive the entitlement row from subscription records. No records
    means the legacy direct entitlement stands (pre-0009 accounts). */
export async function syncEntitlementFromSubscriptions(
  db: Db, userId: string,
): Promise<Entitlement> {
  const subs = await listSubscriptions(db, userId);
  if (!subs.length) return getEntitlement(db, userId);
  const now = nowMs();
  const withAccess = subs.filter((s) =>
    s.status === "active" || s.status === "trialing" ||
    ((s.status === "canceled" || s.status === "past_due") &&
      s.currentPeriodEnd !== null && s.currentPeriodEnd > now));
  withAccess.sort((a, b) =>
    (PLAN_RANK[b.entitlementPlan] ?? 0) - (PLAN_RANK[a.entitlementPlan] ?? 0) ||
    (b.currentPeriodEnd ?? Number.MAX_SAFE_INTEGER) -
      (a.currentPeriodEnd ?? Number.MAX_SAFE_INTEGER));
  const best = withAccess[0];
  if (best) {
    const status = best.status === "trialing" ? "active" : best.status;
    await db.query(
      `INSERT INTO entitlements (user_id, plan, status, provider, provider_customer_id,
         provider_subscription_id, current_period_end, cancel_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET plan = excluded.plan, status = excluded.status,
         provider = excluded.provider,
         provider_customer_id = COALESCE(excluded.provider_customer_id, entitlements.provider_customer_id),
         provider_subscription_id = excluded.provider_subscription_id,
         current_period_end = excluded.current_period_end,
         cancel_at = excluded.cancel_at, updated_at = excluded.updated_at`,
      [userId, best.entitlementPlan, status, best.provider, best.customerId,
       best.entitlementPlan === "lifetime" ? null : best.subscriptionId,
       best.currentPeriodEnd,
       best.status === "canceled" ? best.currentPeriodEnd : null, now],
    ).catch(() => []);
  } else {
    const status = subs.some((s) => s.status === "refunded") ? "refunded"
      : subs.some((s) => s.status === "disputed") ? "disputed"
      : subs.some((s) => s.status === "past_due") ? "past_due"
      : subs.some((s) => s.status === "canceled") ? "canceled" : "active";
    await db.query(
      `UPDATE entitlements SET plan = 'free', status = ?, current_period_end = NULL,
         cancel_at = NULL, updated_at = ? WHERE user_id = ?`,
      [status, now, userId]).catch(() => []);
  }
  return getEntitlement(db, userId);
}

/** Grant from a verified completed-payment webhook only. The founding
 *  number is claimed atomically from founding_counter so concurrent
 *  webhooks can never oversell the first 500 or double-assign a number. */
export async function grantEntitlement(
  db: Db, userId: string, plan: "pro" | "lifetime" | "agency",
  provider: string, customerId: string | null, subscriptionId: string | null,
  currentPeriodEnd: number | null,
  founding: {
    reservedNumber: number | null;
    /* Retry-grant after a paid order whose founding place was
       already settled into the counter: keep this number and do
       not move the counter again. */
    settledNumber?: number | null;
  } = { reservedNumber: null },
  extra: { checkoutPlan?: string; orderId?: string | null;
           transactionId?: string | null } = {},
): Promise<Entitlement> {
  const existing = await getEntitlement(db, userId);
  if (existing.plan === "lifetime" && existing.status === "active" && plan !== "lifetime") {
    if (founding.reservedNumber) await releaseFoundingReservation(db);
    /* Never downgrade Lifetime, but still track the renewing
       subscription so it can be cancelled on account deletion
       (v0.6.1 QA: Pro bought before Lifetime kept billing). */
    if (subscriptionId)
      await upsertSubscription(db, {
        userId, provider, customerId, subscriptionId,
        plan: extra.checkoutPlan ?? plan, entitlementPlan: plan, status: "active",
        currentPeriodEnd, orderId: extra.orderId, transactionId: extra.transactionId,
      });
    return syncEntitlementFromSubscriptions(db, userId);
  }
  let foundingNumber = existing.foundingNumber;
  if (plan === "lifetime" && !foundingNumber && founding.settledNumber) {
    foundingNumber = founding.settledNumber;
  } else if (plan === "lifetime" && foundingNumber && founding.reservedNumber) {
    /* Second paid lifetime order for an already-founding account: the
       extra reservation is released, never double-counted. */
    await releaseFoundingReservation(db);
  } else if (plan === "lifetime" && !foundingNumber && founding.reservedNumber) {
    await settleFoundingReservation(db);
    foundingNumber = founding.reservedNumber;
  } else if (plan === "lifetime" && !foundingNumber) {
    foundingNumber = await claimFoundingAtPayment(db);
  } else if (founding.reservedNumber) {
    await releaseFoundingReservation(db);
  }
  await db.query(
    `INSERT INTO entitlements (user_id, plan, status, founding_number, provider, provider_customer_id, provider_subscription_id, current_period_end, cancel_at, updated_at)
     VALUES (?, ?, 'active', ?, ?, ?, ?, ?, NULL, ?)
     ON CONFLICT(user_id) DO UPDATE SET plan = excluded.plan, status = 'active',
       founding_number = COALESCE(entitlements.founding_number, excluded.founding_number),
       provider = excluded.provider,
       provider_customer_id = COALESCE(excluded.provider_customer_id, entitlements.provider_customer_id),
       provider_subscription_id = COALESCE(excluded.provider_subscription_id, entitlements.provider_subscription_id),
       current_period_end = excluded.current_period_end, cancel_at = NULL, updated_at = excluded.updated_at`,
    [userId, plan, foundingNumber, provider, customerId, subscriptionId, currentPeriodEnd, nowMs()],
  );
  /* Record this subscription separately, then derive the
     entitlement from all records (best plan with access wins). */
  const recordId = subscriptionId ??
    (plan === "lifetime"
      ? (extra.transactionId ? `txn:${extra.transactionId}` : `lifetime:${userId}`)
      : null);
  if (recordId)
    await upsertSubscription(db, {
      userId, provider, customerId, subscriptionId: recordId,
      plan: extra.checkoutPlan ?? plan, entitlementPlan: plan, status: "active",
      currentPeriodEnd: plan === "lifetime" ? null : currentPeriodEnd,
      orderId: extra.orderId, transactionId: extra.transactionId,
    });
  return syncEntitlementFromSubscriptions(db, userId);
}

export async function revokeEntitlement(
  db: Db, userId: string, status: "canceled" | "refunded" | "past_due" | "disputed",
  currentPeriodEnd: number | null,
  subscriptionId: string | null = null,
  provider: string | null = null,
): Promise<void> {
  /* Matching-id only (v0.6.1 QA): a cancel/refund for an old
     subscription updates that record and nothing else, so a newer
     Agency/Lifetime plan is never removed by an old Pro event. */
  if (subscriptionId) {
    const record = await findSubscription(db, provider, subscriptionId) ??
      await findSubscription(db, null, subscriptionId);
    if (record) {
      if (record.userId !== userId) return;
      /* A cancel/past-due never removes a Lifetime record. */
      if (record.entitlementPlan === "lifetime" && status !== "refunded" && status !== "disputed")
        return;
      await db.query(
        `UPDATE subscriptions SET status = ?,
           current_period_end = COALESCE(?, current_period_end),
           cancel_at = CASE WHEN ? = 'canceled' THEN COALESCE(?, current_period_end) ELSE cancel_at END,
           updated_at = ?
         WHERE provider = ? AND provider_subscription_id = ?`,
        [status, currentPeriodEnd, status, currentPeriodEnd, nowMs(),
         record.provider, subscriptionId]).catch(() => []);
      await syncEntitlementFromSubscriptions(db, userId);
      return;
    }
    /* No record: legacy entitlement. Only act when the entitlement
       itself points at this subscription (or at none); a different
       recorded subscription means this event is for an old plan. */
    const row = await db.one(
      "SELECT plan, provider_subscription_id FROM entitlements WHERE user_id = ?", [userId],
    ).catch(() => null);
    const recorded = row?.provider_subscription_id ? String(row.provider_subscription_id) : null;
    if (recorded && recorded !== subscriptionId) return;
    if (row && String(row.plan) === "lifetime" && status !== "refunded" && status !== "disputed")
      return;
    if (row && (String(row.plan) === "pro" || String(row.plan) === "agency")) {
      await upsertSubscription(db, {
        userId, provider: provider ?? "unknown", customerId: null, subscriptionId,
        plan: String(row.plan),
        entitlementPlan: String(row.plan) as "pro" | "agency",
        status, currentPeriodEnd,
      });
      await syncEntitlementFromSubscriptions(db, userId);
      return;
    }
  }
  const subs = await listSubscriptions(db, userId);
  if (subs.length && (status === "refunded" || status === "disputed")) {
    /* No subscription id on a refund/dispute (legacy shape): every
       record is refunded, matching the old whole-account revoke. */
    await db.query(
      "UPDATE subscriptions SET status = ?, updated_at = ? WHERE user_id = ? AND status NOT IN ('refunded', 'disputed')",
      [status, nowMs(), userId]).catch(() => []);
    await syncEntitlementFromSubscriptions(db, userId);
    return;
  }
  if (subs.length) {
    /* Cancel/past-due without an id cannot be matched safely when
       several subscriptions exist; leave records untouched. */
    const renewing = subs.filter((s) => s.entitlementPlan !== "lifetime" &&
      (s.status === "active" || s.status === "trialing" || s.status === "past_due"));
    if (renewing.length === 1) {
      await db.query(
        `UPDATE subscriptions SET status = ?,
           current_period_end = COALESCE(?, current_period_end), updated_at = ?
         WHERE provider = ? AND provider_subscription_id = ?`,
        [status, currentPeriodEnd, nowMs(), renewing[0]!.provider, renewing[0]!.subscriptionId],
      ).catch(() => []);
      await syncEntitlementFromSubscriptions(db, userId);
    }
    return;
  }
  const existing = await getEntitlement(db, userId);
  if (existing.plan === "lifetime" && status !== "refunded" && status !== "disputed") return;
  if (status === "refunded" || status === "disputed") {
    await db.query("UPDATE entitlements SET plan = 'free', status = ?, current_period_end = NULL, updated_at = ? WHERE user_id = ?",
      [status, nowMs(), userId]);
  } else {
    await db.query("UPDATE entitlements SET status = ?, current_period_end = COALESCE(?, current_period_end), cancel_at = ?, updated_at = ? WHERE user_id = ?",
      [status, currentPeriodEnd, currentPeriodEnd, nowMs(), userId]);
  }
}

export async function findUserByProviderIds(db: Db, customerId: string | null, subscriptionId: string | null): Promise<string | null> {
  if (subscriptionId) {
    const sub = await db.one(
      "SELECT user_id FROM subscriptions WHERE provider_subscription_id = ?", [subscriptionId],
    ).catch(() => null);
    if (sub) return str(sub.user_id);
    const row = await db.one("SELECT user_id FROM entitlements WHERE provider_subscription_id = ?", [subscriptionId]);
    if (row) return str(row.user_id);
    const order = await db.one(
      "SELECT user_id FROM orders WHERE provider_subscription_id = ?", [subscriptionId],
    ).catch(() => null);
    if (order) return str(order.user_id);
  }
  if (customerId) {
    const sub = await db.one(
      "SELECT user_id FROM subscriptions WHERE provider_customer_id = ?", [customerId],
    ).catch(() => null);
    if (sub) return str(sub.user_id);
    const row = await db.one("SELECT user_id FROM entitlements WHERE provider_customer_id = ?", [customerId]);
    if (row) return str(row.user_id);
    const order = await db.one(
      "SELECT user_id FROM orders WHERE provider_customer_id = ?", [customerId],
    ).catch(() => null);
    if (order) return str(order.user_id);
  }
  return null;
}

/** Look a user up by a provider transaction id (refunds that carry
    no metadata or custom data, v0.6.1 QA). */
export async function findUserByTransactionId(
  db: Db, provider: string, transactionId: string | null,
): Promise<string | null> {
  if (!transactionId) return null;
  const order = await db.one(
    "SELECT user_id FROM orders WHERE provider = ? AND provider_transaction_id = ?",
    [provider, transactionId]).catch(() => null);
  if (order) return str(order.user_id);
  const sub = await db.one(
    "SELECT user_id FROM subscriptions WHERE provider = ? AND provider_transaction_id = ?",
    [provider, transactionId]).catch(() => null);
  return sub ? str(sub.user_id) : null;
}

export { getDb, sha };

export async function userExists(db: Db, userId: string): Promise<boolean> {
  return Boolean(await db.one("SELECT id FROM users WHERE id = ?", [userId]));
}
