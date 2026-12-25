import { randomBytes, randomUUID } from "node:crypto";
import {
  clearCookieFor, clearLoginFailures, cookieToken, createUser, getEntitlement,
  hasAccess, hashPassword, listSubscriptions, loginLockedForIp, PASSWORD_MAX, rateLimit,
  recordLoginFailure, sessionCookie, sessionUser, sha, startSession, verifyPassword,
  type User,
} from "../../production/lib/accounts.js";
import { adminMfaSecret, checkoutConfigured, config, emailConfigured, killSwitchOn, sessionSecretSafe } from "../../production/lib/config.js";
import { isAllowedAgentChoice } from "../../server/src/agentChoice.js";
import { getDb, nowMs, num, str, type Db } from "../../production/lib/db.js";
import { notifySupport, sendEmail, sendEmailWithRetry } from "../../production/lib/email.js";
import {
  acceptInvite, consumeAccountToken, consumeAccountTokenForUser, createAccountToken,
  invalidateAccountTokens, recordAudit, recordMilestone,
} from "../../production/lib/launch.js";
import { verifyTotp } from "../../server/src/launchSafety.js";
import { BODY_LIMITS, clientIp, csrfProblem, fail, isSecureRequest, json, readJson } from "../../production/lib/http.js";
import { cancelSubscriptionForDeletion, customerPortalUrl } from "../../production/lib/payments.js";
import { resolveCredential } from "../../production/lib/tenants.js";
import { PROVIDER_SPECS, revokeCredential } from "../../server/src/integrations.js";
import type { ConnectorKind } from "../../server/src/runner.js";
import { vaultKeysFromEnv } from "../../server/src/vault.js";

const emailOk = (v: string): boolean => v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

/* --- Account self-service (v0.6.3) ---
   Email change verifies BOTH inboxes: an approval link to the
   current address and a confirmation link to the new address,
   tied by one change id. The address switches only after both
   links are used within 1 hour; either side alone changes
   nothing. Retention copy is shared by the account summary,
   export and delete responses so the UI never invents it. */
export const RETENTION_NOTE =
  "Deleting removes your account, personal workspace, flows, runs, " +
  "encrypted credentials, sessions and tokens from FlowCheck. " +
  "Security audit events (event type and time, tied to a deleted " +
  "account id, no email or message content) and email opt-out " +
  "records are kept for fraud prevention and to honour opt-outs. " +
  "The payment provider keeps its own invoices and tax records " +
  "as the law requires. Backups are purged within 30 days.";

type PendingEmailChange = {
  newEmail: string; currentApproved: boolean; newConfirmed: boolean;
  expiresAt: number;
};
async function pendingEmailChange(db: Db, userId: string, includeCompleted = false): Promise<PendingEmailChange | null> {
  const rows = await db.query(
    `SELECT purpose, payload, used, expires_at, created_at FROM account_tokens
     WHERE user_id = ? AND purpose IN ('change_email_current', 'change_email_new')
       AND expires_at > ?
     ORDER BY created_at DESC`,
    [userId, nowMs()]).catch(() => []);
  let latest: { changeId: string; newEmail: string; expiresAt: number } | null = null;
  for (const r of rows) {
    try {
      const p = JSON.parse(str(r.payload || "{}")) as Record<string, unknown>;
      if (p.changeId && p.newEmail) {
        latest = { changeId: str(p.changeId), newEmail: str(p.newEmail), expiresAt: num(r.expires_at) };
        break;
      }
    } catch { /* ignore malformed payload */ }
  }
  if (!latest) return null;
  const side = (purpose: string): boolean => rows.some((r) => {
    if (str(r.purpose) !== purpose || num(r.used) !== 1) return false;
    try {
      const p = JSON.parse(str(r.payload || "{}")) as Record<string, unknown>;
      return str(p.changeId) === latest!.changeId;
    } catch { return false; }
  });
  const currentApproved = side("change_email_current");
  const newConfirmed = side("change_email_new");
  if (currentApproved && newConfirmed && !includeCompleted) return null; // already applied
  return {
    newEmail: latest.newEmail, currentApproved, newConfirmed,
    expiresAt: latest.expiresAt,
  };
}

/** After either email-change link is used: apply the switch only
    when both sides of the same change are done. */
async function applyEmailChangeIfBoth(
  db: Db, user: User, currentTokenHash: string | null,
): Promise<{ applied: boolean; pending: PendingEmailChange | null; conflict?: boolean }> {
  const pending = await pendingEmailChange(db, user.id, true);
  if (!pending || !pending.currentApproved || !pending.newConfirmed)
    return { applied: false, pending };
  if (await db.one("SELECT id FROM users WHERE email = ? AND id <> ?", [pending.newEmail, user.id]))
    return { applied: false, pending, conflict: true };
  const oldEmail = user.email;
  await db.query("UPDATE users SET email = ?, email_verified_at = ? WHERE id = ?",
    [pending.newEmail, nowMs(), user.id]);
  await db.query("UPDATE tenant_members SET email = ? WHERE user_id = ?", [pending.newEmail, user.id])
    .catch(() => []);
  await invalidateAccountTokens(db, user.id,
    ["change_email_current", "change_email_new", "change_email", "email_verify"]);
  await db.query("DELETE FROM password_reset_tokens WHERE user_id = ?", [user.id]).catch(() => []);
  /* Other sessions sign out on an email change; this one stays. */
  if (currentTokenHash)
    await db.query("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?",
      [user.id, currentTokenHash]).catch(() => []);
  await recordAudit(db, "account.email_changed", { userId: user.id }).catch(() => undefined);
  if (emailConfigured()) {
    await sendEmailWithRetry(db, oldEmail, "Your FlowCheck email was changed",
      `The email on your FlowCheck account was changed to ${pending.newEmail}. ` +
      "If this was not you, contact support immediately.").catch(() => undefined);
    await sendEmailWithRetry(db, pending.newEmail, "Your FlowCheck email is confirmed",
      "This address is now the email on your FlowCheck account.").catch(() => undefined);
  }
  return { applied: true, pending: null };
}

const parseJsonField = (v: unknown): unknown => {
  if (typeof v !== "string") return v ?? null;
  try { return JSON.parse(v) as unknown; } catch { return v; }
};

export async function GET(req: Request): Promise<Response> {
  try {
    const db = getDb();
    const user = await sessionUser(db, req).catch(() => null);
    const e = user ? await getEntitlement(db, user.id) : null;
    return json({
      available: true,
      checkoutMode: checkoutConfigured().ready ? config.paymentProvider : "disabled",
      checkoutEnabled: checkoutConfigured().ready,
      emailConfigured: emailConfigured(),
      foundingLeft: null, monetization: "free-ad-supported",
      customerPortalUrl: user && hasAccess(user, e) ? customerPortalUrl() : null,
      user: user && e ? {
        email: user.email,
        displayName: user.displayName ?? null,
        emailVerifiedAt: user.emailVerifiedAt ?? null,
        createdAt: user.createdAt ?? null,
        plan: "free",
        status: e.status, includedAgent: e.includedAgent, foundingNumber: e.foundingNumber,
        currentPeriodEnd: e.currentPeriodEnd, cancelAt: e.cancelAt,
      } : null,
    });
  } catch (err) { return fail(err); }
}

export async function POST(req: Request): Promise<Response> {
  const action = new URL(req.url).pathname.split("/").pop() ?? "";
  try {
    const csrf = csrfProblem(req);
    if (csrf) return json({ ok: false, message: csrf }, 403);
    if (!sessionSecretSafe())
      return json({ ok: false, message: "Accounts are not configured safely on this server yet." }, 503);
    const db = getDb();
    const body = await readJson(req, BODY_LIMITS.auth);
    const ip = clientIp(req);

    if (action === "signup") {
      if (killSwitchOn("signups"))
        return json({ ok: false, message: "Optional account signups are paused right now. FlowCheck itself is free with no login, so nothing is locked." }, 503);
      if (!(await rateLimit(db, `signup:${ip}`, 10, 3600_000)))
        return json({ ok: false, message: "Too many signups. Try again later." }, 429);
      if (String(body.website ?? "").trim()) return json({ ok: true, message: "Received. Thank you." }); // honeypot
      const email = String(body.email ?? "").trim().toLowerCase();
      const password = String(body.password ?? "");
      if (!emailOk(email)) return json({ ok: false, message: "That doesn't look like an email address." }, 400);
      if (password.length < 10) return json({ ok: false, message: "Password must be at least 10 characters." }, 400);
      if (password.length > PASSWORD_MAX) return json({ ok: false, message: `Password must be at most ${PASSWORD_MAX} characters.` }, 400);
      /* Neutral signup, no session (v0.6.1 QA: a new email got a
         real session, so /api/auth/me revealed registered emails).
         New, existing and owner-reserved emails all get the
         identical body and a random session-shaped cookie that
         matches no session. A new account verifies by emailed
         link, then logs in with its password; when email is not
         configured it can log in straight away. The password is
         hashed either way so timing matches too. */
      const neutralSignup = () => json(
        { ok: true,
          emailVerification: emailConfigured() && config.siteUrl ? "sent" : "not_configured",
          message: emailConfigured() && config.siteUrl
            ? "If that email is new, a verification link is on its way. Open it, then log in. If you already have an account, log in instead."
            : "If that email is new, your account is ready: log in with the password you just set. If you already have an account, log in instead." },
        /* Overnight QA 25 Dec: never clobber a real logged-in
           session with the decoy cookie; enumeration protection is
           for logged-out callers, who still get the decoy. */
        200, /(?:^|;\s*)fc_session=[^;]+/.test(req.headers.get("cookie") ?? "")
          ? {} : { "set-cookie": sessionCookie(randomBytes(32).toString("hex"), isSecureRequest(req)) });
      if (config.ownerEmail && email === config.ownerEmail) {
        hashPassword(password);
        return neutralSignup();
      }
      if (await db.one("SELECT id FROM users WHERE email = ?", [email])) {
        hashPassword(password);
        return neutralSignup();
      }
      let user;
      try { user = await createUser(db, email, password); }
      catch {
        if (await db.one("SELECT id FROM users WHERE email = ?", [email]).catch(() => null))
          return neutralSignup();
        throw new Error("signup failed");
      }
      await recordMilestone(db, "signup", user.id, `ten_${user.id}`).catch(() => false);
      await recordAudit(db, "account.signup", { tenantId: `ten_${user.id}`, userId: user.id }).catch(() => undefined);
      if (emailConfigured() && config.siteUrl) {
        const token = await createAccountToken(db, user.id, "email_verify", {}, 24 * 3600_000).catch(() => "");
        if (token) await sendEmailWithRetry(db, email, "Verify your FlowCheck email",
          `Verify your email within 24 hours: ${config.siteUrl}/login?verify=${token}`).catch(() => undefined);
      }
      return neutralSignup();
    }

    if (action === "login") {
      if (!(await rateLimit(db, `login:${ip}`, 30, 900_000)))
        return json({ ok: false, message: "Too many login attempts. Wait 15 minutes and try again." }, 429);
      const email = String(body.email ?? "").trim().toLowerCase();
      const password = String(body.password ?? "");
      const user = await db.one("SELECT id, email, password_hash, failed_logins, locked_until FROM users WHERE email = ?", [email]);
      const generic = () => json({ ok: false, message: "Email or password is wrong, or too many attempts. Wait a few minutes and try again." }, 401);
      /* Lockout is per IP + account (v0.6.0 QA): failures from
         other addresses can never lock the owner out. The old
         global users.locked_until is ignored and cleared. */
      if (await loginLockedForIp(db, ip, email)) return generic();
      const DUMMY_HASH = "00000000000000000000000000000000:" + "0".repeat(128);
      const passwordOk = verifyPassword(password, user ? str(user.password_hash) : DUMMY_HASH);
      if (!user || !passwordOk) {
        await recordLoginFailure(db, ip, email).catch(() => 0);
        return generic();
      }
      if (config.ownerEmail && email === config.ownerEmail && adminMfaSecret() &&
          !verifyTotp(adminMfaSecret(), String(body.mfaCode ?? "")))
        return json({ ok: false, message: "Owner account needs a valid 6-digit MFA code." }, 401);
      await db.query("UPDATE users SET failed_logins = 0, locked_until = 0 WHERE id = ?", [str(user.id)]);
      await clearLoginFailures(db, ip, email);
      await recordAudit(db, "account.login", { userId: str(user.id) }).catch(() => undefined);
      return json({ ok: true }, 200, { "set-cookie": sessionCookie(await startSession(db, str(user.id), { userAgent: req.headers.get("user-agent") ?? "", ip }), isSecureRequest(req)) });
    }

    if (action === "logout") {
      const token = cookieToken(req);
      if (token) await db.query("DELETE FROM sessions WHERE token_hash = ?", [sha(token)]);
      return json({ ok: true }, 200, { "set-cookie": clearCookieFor(isSecureRequest(req)) });
    }

    if (action === "reset-request") {
      if (!(await rateLimit(db, `reset:${ip}`, 5, 3600_000)))
        return json({ ok: false, message: "Too many reset requests. Try again later." }, 429);
      if (!emailConfigured() || !config.siteUrl)
        return json({ ok: false, message: "Password reset email is not configured on this server yet, so no link can be sent. Contact support once the mailbox is live." }, 503);
      const email = String(body.email ?? "").trim().toLowerCase();
      const user = emailOk(email) ? await db.one("SELECT id FROM users WHERE email = ?", [email]) : null;
      if (user) {
        const token = randomBytes(32).toString("hex");
        await db.query("INSERT INTO password_reset_tokens (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
          [sha(token), str(user.id), nowMs() + 3600_000, nowMs()]);
        const base = config.siteUrl;
        const result = await sendEmail(email, "Reset your FlowCheck password",
          `Reset your password within 1 hour: ${base}/login?token=${token}`);
        if (!result.sent) console.error("password reset email not sent:", result.reason);
      }
      /* Generic response either way: never reveal whether an account or
         an email provider exists. The truth is in the server log above. */
      return json({ ok: true, message: "If that email has an account, a password reset link is on its way. It works for 1 hour." });
    }

    if (action === "reset") {
      if (!(await rateLimit(db, `reset-use:${ip}`, 10, 3600_000)))
        return json({ ok: false, message: "Too many reset attempts. Try again later." }, 429);
      const token = String(body.token ?? "");
      const password = String(body.password ?? "");
      if (password.length < 10) return json({ ok: false, message: "Password must be at least 10 characters." }, 400);
      if (password.length > PASSWORD_MAX) return json({ ok: false, message: `Password must be at most ${PASSWORD_MAX} characters.` }, 400);
      const claimed = await db.query(
        "UPDATE password_reset_tokens SET used = 1 WHERE token_hash = ? AND expires_at > ? AND used = 0 RETURNING user_id",
        [sha(token), nowMs()]);
      const row = claimed[0];
      if (!row) return json({ ok: false, message: "That reset link is invalid or expired." }, 400);
      await db.query("UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = 0 WHERE id = ?",
        [hashPassword(password), str(row.user_id)]);
      await db.query("DELETE FROM sessions WHERE user_id = ?", [str(row.user_id)]);
      /* Every other outstanding reset link dies with the change. */
      await db.query("DELETE FROM password_reset_tokens WHERE user_id = ?", [str(row.user_id)])
        .catch(() => []);
      return json({ ok: true });
    }

    if (action === "revoke-sessions") {
      /* Sign out everywhere: every session for this account dies,
         including the current one. */
      const user = await sessionUser(db, req);
      if (!user) return json({ ok: false, message: "Log in first." }, 401);
      await db.query("DELETE FROM sessions WHERE user_id = ?", [user.id]);
      return json({ ok: true, message: "Signed out on every device." }, 200,
        { "set-cookie": clearCookieFor(isSecureRequest(req)) });
    }

    if (action === "change-password") {
      if (!(await rateLimit(db, `change-password:${ip}`, 10, 3600_000)))
        return json({ ok: false, message: "Too many attempts. Try again later." }, 429);
      const user = await sessionUser(db, req);
      if (!user) return json({ ok: false, message: "Log in first." }, 401);
      const current = String(body.currentPassword ?? "");
      const next = String(body.newPassword ?? "");
      if (next.length < 10) return json({ ok: false, message: "Password must be at least 10 characters." }, 400);
      if (next.length > PASSWORD_MAX) return json({ ok: false, message: `Password must be at most ${PASSWORD_MAX} characters.` }, 400);
      const row = await db.one("SELECT password_hash FROM users WHERE id = ?", [user.id]);
      if (!row || !verifyPassword(current, str(row.password_hash)))
        return json({ ok: false, message: "Current password is wrong." }, 401);
      if (next === current)
        return json({ ok: false, message: "The new password is the same as the current one. Choose a different password." }, 400);
      await db.query("UPDATE users SET password_hash = ? WHERE id = ?", [hashPassword(next), user.id]);
      /* Outstanding reset links die too (v0.6.0 QA: an old reset
         link still reset the password after a password change). */
      await db.query("DELETE FROM password_reset_tokens WHERE user_id = ?", [user.id])
        .catch(() => []);
      /* Other sessions are revoked; this one stays signed in. */
      const token = cookieToken(req);
      if (token) await db.query("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?", [user.id, sha(token)]);
      await recordAudit(db, "account.password_changed", { userId: user.id }).catch(() => undefined);
      return json({ ok: true, message: "Password changed. Other devices were signed out and old reset links no longer work." });
    }

    if (action === "verify") {
      /* Emailed verification link: the token proves mailbox control,
         so no session is needed (signup creates none). Verifying
         does not sign anyone in; log in with the password after. */
      if (!(await rateLimit(db, `verify:${ip}`, 20, 3600_000)))
        return json({ ok: false, message: "Too many verification attempts. Try again later." }, 429);
      const consumed = await consumeAccountToken(db, String(body.token ?? ""), "email_verify");
      if (!consumed)
        return json({ ok: false, message: "That verification link is invalid, expired or already used." }, 400);
      await db.query("UPDATE users SET email_verified_at = ? WHERE id = ?", [nowMs(), consumed.userId])
        .catch(() => []);
      await recordAudit(db, "account.email_verified", { userId: consumed.userId }).catch(() => undefined);
      return json({ ok: true, message: "Email verified. Log in with your password to continue." });
    }

    if (action === "account" || action === "update-profile" || action === "support" ||
        action === "verify-request" ||
        action === "change-email-request" || action === "change-email" ||
        action === "change-email-approve" || action === "change-email-cancel" ||
        action === "sessions" || action === "session-revoke" ||
        action === "revoke-other-sessions" ||
        action === "export" || action === "delete-account" || action === "invite-accept") {
      const user = await sessionUser(db, req);
      if (!user) return json({ ok: false, message: "Log in first." }, 401);
      if (!(await rateLimit(db, `account:${action}:${user.id}:${ip}`, 60, 3600_000)))
        return json({ ok: false, message: "Too many account requests. Try again later." }, 429);
      if (action === "account") {
        /* One honest summary for Account settings: profile, plan,
           billing state, pending email change, support/retention.
           Checkout and the portal report their real held state. */
        const e = await getEntitlement(db, user.id);
        const [subscriptions, orders, pending] = await Promise.all([
          listSubscriptions(db, user.id).catch(() => []),
          db.query(
            "SELECT id, plan, amount_cents, currency, status, provider, created_at FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50",
            [user.id]).catch(() => []),
          pendingEmailChange(db, user.id),
        ]);
        return json({ ok: true, account: {
          profile: {
            email: user.email, displayName: user.displayName ?? null,
            emailVerifiedAt: user.emailVerifiedAt ?? null,
            createdAt: user.createdAt ?? null,
          },
          plan: "free",
          status: e.status, includedAgent: e.includedAgent,
          foundingNumber: e.foundingNumber,
          currentPeriodEnd: e.currentPeriodEnd, cancelAt: e.cancelAt,
          checkoutEnabled: checkoutConfigured().ready,
          checkoutMode: checkoutConfigured().ready ? config.paymentProvider : "disabled",
          customerPortalUrl: hasAccess(user, e) ? customerPortalUrl() : null,
          emailConfigured: emailConfigured() && Boolean(config.siteUrl),
          pendingEmailChange: pending,
          subscriptions: subscriptions.map((s) => ({
            plan: s.plan, entitlementPlan: s.entitlementPlan, status: s.status,
            provider: s.provider, currentPeriodEnd: s.currentPeriodEnd,
            cancelAt: s.cancelAt,
          })),
          orders: orders.map((o) => ({
            id: str(o.id), plan: str(o.plan),
            amountCents: num(o.amount_cents), currency: str(o.currency || "USD"),
            status: str(o.status), provider: str(o.provider),
            createdAt: num(o.created_at),
          })),
          supportMailboxLive: Boolean(config.supportEmail),
          retentionNote: RETENTION_NOTE,
        } });
      }
      if (action === "update-profile") {
        const displayName = String(body.displayName ?? "").trim().replace(/\s+/g, " ");
        if (displayName.length > 80)
          return json({ ok: false, message: "Display name must be at most 80 characters." }, 400);
        if (/[\u0000-\u001f\u007f]/.test(displayName))
          return json({ ok: false, message: "Display name contains characters that are not allowed." }, 400);
        try {
          await db.query("UPDATE users SET display_name = ? WHERE id = ?",
            [displayName || null, user.id]);
        } catch {
          return json({ ok: false, message: "Profile saving is not available until migration 0010 is applied on this server." }, 503);
        }
        await recordAudit(db, "account.profile_updated", { userId: user.id }).catch(() => undefined);
        return json({ ok: true, displayName: displayName || null,
          message: displayName ? "Profile saved." : "Display name cleared." });
      }
      if (action === "support") {
        const category = String(body.category ?? "other");
        const message = String(body.message ?? "").trim();
        const categories = ["setup", "error", "billing", "account", "workflow_request", "other"];
        if (!categories.includes(category))
          return json({ ok: false, message: "Pick a support category." }, 400);
        if (message.length < 10)
          return json({ ok: false, message: "Describe the problem in a sentence or two so support can help." }, 400);
        if (message.length > 2000)
          return json({ ok: false, message: "Support message must be at most 2000 characters." }, 400);
        await db.query(
          `INSERT INTO submissions (id, kind, url, title, note, category, created_at)
           VALUES (?, 'support', ?, 'Support ticket', ?, ?, ?)`,
          [`sub_${randomUUID()}`, user.email, message, category, nowMs()])
          .catch(async () => db.query(
            `INSERT INTO submissions (id, kind, url, title, note, created_at)
             VALUES (?, 'support', ?, 'Support ticket', ?, ?)`,
            [`sub_${randomUUID()}`, user.email, message, nowMs()]));
        await notifySupport(`FlowCheck support (${category})`,
          `From ${user.email}\n\n${message}`).catch(() => undefined);
        await recordAudit(db, "account.support_ticket", { userId: user.id }).catch(() => undefined);
        return json({ ok: true, message: config.supportEmail
          ? "Support ticket sent. Replies go to your account email, usually within 2 business days. Never send passwords or API keys."
          : "Support ticket stored. The support mailbox is not live yet in this private preview, so replies start before launch; your ticket is saved and will be answered then. Never send passwords or API keys." });
      }
      if (action === "revoke-other-sessions") {
        const token = cookieToken(req);
        if (!token) return json({ ok: false, message: "Log in first." }, 401);
        const removed = await db.query(
          "DELETE FROM sessions WHERE user_id = ? AND token_hash <> ? RETURNING token_hash",
          [user.id, sha(token)]).catch(() => []);
        await recordAudit(db, "account.other_sessions_revoked", { userId: user.id }).catch(() => undefined);
        return json({ ok: true, revoked: removed.length,
          message: removed.length
            ? `Signed out ${removed.length} other session${removed.length === 1 ? "" : "s"}. This device stays signed in.`
            : "No other sessions. This is the only signed-in device." });
      }
      if (action === "verify-request") {
        if (!emailConfigured() || !config.siteUrl)
          return json({ ok: false, message: "Email verification sending is not configured yet (provider/domain held), so no link can be sent." }, 503);
        const token = await createAccountToken(db, user.id, "email_verify", {}, 24 * 3600_000);
        const result = await sendEmailWithRetry(db, user.email, "Verify your FlowCheck email",
          `Verify your email within 24 hours: ${config.siteUrl}/login?verify=${token}`);
        return json({ ok: result.sent, message: result.sent ? "Verification link sent. It works for 24 hours." : "Verification email could not be sent yet. Try again later." },
          result.sent ? 200 : 503);
      }
      if (action === "change-email-request") {
        /* Verify BOTH inboxes: approval link to the current
           address, confirmation link to the new address, one
           change id, 1 hour. Password re-auth first. */
        const newEmail = String(body.newEmail ?? "").trim().toLowerCase();
        const password = String(body.password ?? "");
        if (!emailOk(newEmail)) return json({ ok: false, message: "That doesn't look like an email address." }, 400);
        if (newEmail === user.email)
          return json({ ok: false, message: "That is already the email on this account." }, 400);
        const row = await db.one("SELECT password_hash FROM users WHERE id = ?", [user.id]);
        if (!row || !verifyPassword(password, str(row.password_hash)))
          return json({ ok: false, message: "Current password is wrong." }, 401);
        if (await db.one("SELECT id FROM users WHERE email = ?", [newEmail]))
          return json({ ok: false, message: "That email already has an account." }, 409);
        if (!emailConfigured() || !config.siteUrl)
          return json({ ok: false, message: "Email change is not configured yet (email provider/domain held in this private preview), so no links were sent and your email was not changed." }, 503);
        await invalidateAccountTokens(db, user.id,
          ["change_email_current", "change_email_new", "change_email"]);
        const changeId = randomUUID();
        const payload = { changeId, newEmail, oldEmail: user.email };
        const currentToken = await createAccountToken(
          db, user.id, "change_email_current", payload, 3600_000);
        const newToken = await createAccountToken(
          db, user.id, "change_email_new", payload, 3600_000);
        const [toCurrent, toNew] = await Promise.all([
          sendEmailWithRetry(db, user.email, "Approve your FlowCheck email change",
            `Someone asked to change your FlowCheck email to ${newEmail}. ` +
            `Approve from this (current) inbox within 1 hour: ${config.siteUrl}/login?changeEmailCurrent=${currentToken} ` +
            "The change also needs confirmation from the new inbox. If this was not you, ignore this email and change your password."),
          sendEmailWithRetry(db, newEmail, "Confirm your new FlowCheck email",
            `Confirm this address for FlowCheck within 1 hour: ${config.siteUrl}/login?changeEmail=${newToken} ` +
            "The change also needs approval from the current inbox."),
        ]);
        if (!toCurrent.sent || !toNew.sent) {
          await invalidateAccountTokens(db, user.id,
            ["change_email_current", "change_email_new"]);
          return json({ ok: false, message: "Both confirmation emails could not be sent, so the email change was cancelled. Try again later." }, 503);
        }
        await recordAudit(db, "account.email_change_requested", { userId: user.id }).catch(() => undefined);
        return json({ ok: true,
          pendingEmailChange: await pendingEmailChange(db, user.id),
          message: `Two links sent: approve from ${user.email} and confirm from ${newEmail}. Your email changes only after both are opened within 1 hour.` });
      }
      if (action === "change-email" || action === "change-email-approve") {
        /* change-email = new-inbox confirmation link;
           change-email-approve = current-inbox approval link.
           Both must be used (signed in as this account) before
           anything switches. */
        const purpose = action === "change-email" ? "change_email_new" : "change_email_current";
        const consumed = await consumeAccountTokenForUser(
          db, String(body.token ?? ""), purpose, user.id);
        const newEmail = String(consumed?.payload.newEmail ?? "").toLowerCase();
        if (!consumed || !emailOk(newEmail))
          return json({ ok: false, message: "That email-change link is invalid, expired, already used, or for a different account. Log in as the account that requested the change, then open the newest link." }, 400);
        const token = cookieToken(req);
        const result = await applyEmailChangeIfBoth(db, user, token ? sha(token) : null);
        if (result.conflict)
          return json({ ok: false, message: "That email now has an account, so the change was not applied. Start again with a different address." }, 409);
        if (result.applied)
          return json({ ok: true, emailChanged: true, newEmail,
            message: "Email changed and verified. Other devices were signed out; log in with the new email next time." });
        return json({ ok: true, emailChanged: false,
          pendingEmailChange: result.pending,
          message: action === "change-email"
            ? "New email confirmed. One step left: open the approval link sent to your current inbox within the hour."
            : "Current email approved. One step left: open the confirmation link sent to the new inbox within the hour." });
      }
      if (action === "change-email-cancel") {
        await invalidateAccountTokens(db, user.id,
          ["change_email_current", "change_email_new", "change_email"]);
        await recordAudit(db, "account.email_change_cancelled", { userId: user.id }).catch(() => undefined);
        return json({ ok: true, pendingEmailChange: null,
          message: "Pending email change cancelled. Your email stays as it is." });
      }
      if (action === "sessions") {
        const current = cookieToken(req);
        const rows = await db.query(
          `SELECT token_hash, expires_at, created_at, user_agent, ip_address, last_seen_at
           FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC`,
          [user.id, nowMs()])
          .catch(async () => db.query(
            `SELECT token_hash, expires_at, created_at, user_agent, last_seen_at
             FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC`,
            [user.id, nowMs()]))
          .catch(async () => db.query(
            "SELECT token_hash, expires_at, created_at FROM sessions WHERE user_id = ?", [user.id]));
        return json({ ok: true, sessions: rows.map((r) => ({
          id: str(r.token_hash).slice(0, 12),
          current: current ? sha(current) === str(r.token_hash) : false,
          createdAt: r.created_at ? num(r.created_at) : null,
          expiresAt: num(r.expires_at),
          userAgent: r.user_agent ? str(r.user_agent) : null,
          ipAddress: r.ip_address ? str(r.ip_address) : null,
          lastSeenAt: r.last_seen_at ? num(r.last_seen_at) : null,
        })) });
      }
      if (action === "session-revoke") {
        const prefix = String(body.sessionId ?? "").replace(/[^a-f0-9]/gi, "").slice(0, 12);
        if (prefix.length < 8) return json({ ok: false, message: "Pick a session to revoke." }, 400);
        const rows = await db.query("SELECT token_hash FROM sessions WHERE user_id = ?", [user.id]);
        const matches = rows.filter((r) => str(r.token_hash).startsWith(prefix));
        if (!matches.length) return json({ ok: false, message: "Session not found. Refresh the list and try again." }, 404);
        if (matches.length > 1)
          return json({ ok: false, message: "That session id is ambiguous. Refresh the list and try again." }, 409);
        const target = matches[0]!;
        const current = cookieToken(req);
        const isCurrent = current ? sha(current) === str(target.token_hash) : false;
        await db.query("DELETE FROM sessions WHERE user_id = ? AND token_hash = ?", [user.id, str(target.token_hash)]);
        await recordAudit(db, "account.session_revoked", { userId: user.id }).catch(() => undefined);
        return json({ ok: true, signedOutCurrent: isCurrent,
          message: isCurrent ? "This device was signed out." : "That session was signed out." },
          200, isCurrent ? { "set-cookie": clearCookieFor(isSecureRequest(req)) } : {});
      }
      if (action === "invite-accept") {
        const result = await acceptInvite(db, String(body.token ?? ""), user.id, user.email);
        if (!result.ok) return json({ ok: false, message: result.message }, 400);
        await recordAudit(db, "workspace.invite_accepted", { tenantId: result.tenantId, userId: user.id });
        return json({ ok: true, tenantId: result.tenantId, role: result.role, message: "Workspace invite accepted." });
      }
      if (action === "export") {
        /* Password re-auth: an export is the whole account in one
           file, so a borrowed unlocked session is not enough.
           Secrets are never exported: no password hash, session
           tokens, credential ciphertext, webhook secrets or
           provider customer ids. */
        const password = String(body.password ?? "");
        const row = await db.one("SELECT password_hash FROM users WHERE id = ?", [user.id]);
        if (!row || !verifyPassword(password, str(row.password_hash)))
          return json({ ok: false, message: "Enter your current password to export your data." }, 401);
        const tenantId = `ten_${user.id}`;
        const [entitlement, subscriptions, memberships, workflows, runs, triggers,
          credentials, orders, milestones, saved, aiSettings, aiUsage,
          suppressions, supportTickets, auditEvents, sessionRows] = await Promise.all([
          getEntitlement(db, user.id),
          listSubscriptions(db, user.id).catch(() => []),
          db.query(
            `SELECT m.tenant_id, m.role, t.name AS workspace_name, t.personal
             FROM tenant_members m LEFT JOIN tenants t ON t.id = m.tenant_id
             WHERE m.user_id = ?`, [user.id]).catch(() => []),
          /* Personal workspace flows plus flows this user created
             in shared workspaces. Teammates' flows stay theirs. */
          db.query(
            `SELECT id, tenant_id, name, definition, folder, tags, source,
                    archived, paused, created_at, updated_at
             FROM customer_workflows WHERE tenant_id = ? OR created_by = ?
             ORDER BY created_at ASC`, [tenantId, user.id]).catch(() => []),
          db.query(
            `SELECT id, tenant_id, workflow_id, status, detail, created_at, updated_at
             FROM workflow_runs WHERE tenant_id = ? ORDER BY created_at ASC LIMIT 5000`,
            [tenantId]).catch(() => []),
          db.query(
            `SELECT workflow_id, kind, enabled, schedule_time, schedule_days,
                    timezone, next_run_at, last_run_at, created_at, updated_at
             FROM workflow_triggers WHERE tenant_id = ?`, [tenantId]).catch(() => []),
          db.query(
            "SELECT provider, label, created_at, updated_at FROM integration_credentials WHERE tenant_id = ?",
            [tenantId]).catch(() => []),
          db.query(
            "SELECT id, plan, amount_cents, currency, status, provider, created_at FROM orders WHERE user_id = ? ORDER BY created_at ASC",
            [user.id]).catch(() => []),
          db.query("SELECT milestone, created_at FROM analytics_milestones WHERE user_id = ?",
            [user.id]).catch(() => []),
          db.query(
            `SELECT workflow_ref, title, progress, definition, source, created_at, updated_at
             FROM saved_workflows WHERE owner_key = ?`, [`user:${user.id}`]).catch(() => []),
          db.query(
            "SELECT enabled, free_tier_acknowledged, redact_pii, model, updated_at FROM ai_settings WHERE tenant_id = ?",
            [tenantId]).catch(() => []),
          db.query(
            `SELECT task, source, model, prompt_tokens, output_tokens, total_tokens, cached, created_at
             FROM ai_usage WHERE user_id = ? ORDER BY created_at ASC LIMIT 5000`,
            [user.id]).catch(() => []),
          db.query(
            "SELECT recipient, channel, reason, created_at FROM message_suppressions WHERE tenant_id = ?",
            [tenantId]).catch(() => []),
          db.query(
            `SELECT title, note, category, created_at FROM submissions
             WHERE kind = 'support' AND url = ? ORDER BY created_at ASC`,
            [user.email]).catch(() => []),
          db.query(
            "SELECT event, resource, created_at FROM audit_events WHERE user_id = ? ORDER BY created_at ASC LIMIT 5000",
            [user.id]).catch(() => []),
          db.query(
            `SELECT user_agent, ip_address, created_at, last_seen_at, expires_at
             FROM sessions WHERE user_id = ? ORDER BY created_at DESC`,
            [user.id]).catch(() => []),
        ]);
        await recordAudit(db, "account.exported", { tenantId, userId: user.id })
          .catch(() => undefined);
        return json({ ok: true, export: {
          format: "flowcheck-account-export",
          version: 2,
          exportedAt: new Date().toISOString(),
          profile: {
            id: user.id, email: user.email,
            displayName: user.displayName ?? null,
            emailVerifiedAt: user.emailVerifiedAt ?? null,
            createdAt: user.createdAt ?? null,
          },
          plan: {
            plan: "free",
            status: entitlement.status,
            includedAgent: entitlement.includedAgent,
            foundingNumber: entitlement.foundingNumber,
            currentPeriodEnd: entitlement.currentPeriodEnd,
            cancelAt: entitlement.cancelAt,
          },
          subscriptions: subscriptions.map((s) => ({
            plan: s.plan, entitlementPlan: s.entitlementPlan, status: s.status,
            provider: s.provider, currentPeriodEnd: s.currentPeriodEnd,
            cancelAt: s.cancelAt,
          })),
          orders,
          workspaces: memberships,
          workflows: workflows.map((w) => ({
            ...w, definition: parseJsonField(w.definition),
            tags: parseJsonField(w.tags),
          })),
          savedWorkflows: saved.map((w) => ({
            ...w, definition: parseJsonField(w.definition),
          })),
          runs: runs.map((r) => ({ ...r, detail: parseJsonField(r.detail) })),
          triggers,
          credentials: credentials.map((c) => ({
            provider: c.provider, label: c.label,
            createdAt: c.created_at, updatedAt: c.updated_at,
            note: "Secret values are never exported. Reconnect integrations after import.",
          })),
          aiSettings: aiSettings[0] ?? null,
          aiUsage,
          optOuts: suppressions,
          supportTickets,
          milestones,
          sessions: sessionRows,
          auditEvents,
          excluded: [
            "password hash and session tokens",
            "encrypted credential values and API keys",
            "webhook trigger secrets (rotate them after import)",
            "payment card details (held by the payment provider, never by FlowCheck)",
            "teammates' workflows in shared workspaces",
          ],
          retentionNote: RETENTION_NOTE,
        } });
      }
      if (action === "delete-account") {
        const password = String(body.password ?? "");
        if (String(body.confirm ?? "") !== "DELETE")
          return json({ ok: false, message: "Type DELETE to confirm account deletion." }, 400);
        const row = await db.one("SELECT password_hash FROM users WHERE id = ?", [user.id]);
        if (!row || !verifyPassword(password, str(row.password_hash)))
          return json({ ok: false, message: "Current password is wrong." }, 401);
        const ownedShared = await db.query(
          `SELECT t.id FROM tenants t JOIN tenant_members m ON m.tenant_id = t.id
           WHERE t.owner_user_id = ? AND t.personal = 0 GROUP BY t.id HAVING COUNT(m.user_id) > 1`,
          [user.id]).catch(() => []);
        if (ownedShared.length)
          return json({ ok: false, message: "You own a shared workspace with other members. Transfer ownership or remove members first, then delete your account." }, 409);
        /* Every renewing subscription is canceled with the
           provider first; if that cannot be confirmed, deletion
           is blocked so billing never continues for a deleted
           account. Lifetime (one-time) has nothing to cancel. */
        const cancel = await cancelSubscriptionForDeletion(db, user.id);
        if (!cancel.ok) return json({ ok: false, message: cancel.message }, 409);
        const tenantId = `ten_${user.id}`;
        /* Revoke credentials: in live mode attempt provider
           revocation (Google/Slack) before deleting the encrypted
           rows; in mock/private-preview mode no live account is
           connected, so local deletion is the whole story and the
           response says to rotate provider tokens too. Covers the
           personal workspace and credentials this user added to
           shared workspaces. */
        const credentialRows = await db.query(
          `SELECT tenant_id, provider FROM integration_credentials
           WHERE tenant_id = ? OR created_by = ?`,
          [tenantId, user.id]).catch(() => []);
        const revokeNotes: string[] = [];
        if (config.connectorMode === "live") {
          for (const c of credentialRows) {
            const provider = str(c.provider);
            if (!(provider in PROVIDER_SPECS)) continue;
            try {
              const fields = await resolveCredential(
                db, str(c.tenant_id), provider as ConnectorKind, vaultKeysFromEnv());
              if (fields) revokeNotes.push(
                `${provider}: ${(await revokeCredential(provider as ConnectorKind, fields)).detail}`);
            } catch {
              revokeNotes.push(`${provider}: revocation could not be confirmed; rotate the token in that provider.`);
            }
          }
        }
        /* Workspaces this account owns outright (personal + solo
           shared) are deleted with it; shared workspaces owned by
           others keep their flows and lose only this membership. */
        const ownedTenants = await db.query(
          "SELECT id FROM tenants WHERE owner_user_id = ?", [user.id]).catch(() => []);
        const tenantIds = [...new Set([tenantId, ...ownedTenants.map((t) => str(t.id))])];
        await recordAudit(db, "account.deleted", { tenantId, userId: user.id })
          .catch(() => undefined);
        for (const tid of tenantIds) {
          for (const sql of [
            "DELETE FROM workflow_triggers WHERE tenant_id = ?",
            "DELETE FROM dispatch_jobs WHERE tenant_id = ?",
            "DELETE FROM workflow_runs WHERE tenant_id = ?",
            "DELETE FROM customer_workflows WHERE tenant_id = ?",
            "DELETE FROM integration_credentials WHERE tenant_id = ?",
            "DELETE FROM ai_usage WHERE tenant_id = ?",
            "DELETE FROM ai_settings WHERE tenant_id = ?",
            "DELETE FROM workspace_invites WHERE tenant_id = ?",
            "DELETE FROM message_suppressions WHERE tenant_id = ?",
            "DELETE FROM connector_health WHERE tenant_id = ?",
            "DELETE FROM engine_outbox WHERE tenant_id = ?",
            "DELETE FROM engine_runs WHERE tenant_id = ?",
            "DELETE FROM tenant_members WHERE tenant_id = ?",
            "DELETE FROM tenants WHERE id = ?",
          ]) await db.query(sql, [tid]).catch(() => []);
        }
        await db.query(
          "DELETE FROM integration_credentials WHERE created_by = ?", [user.id]).catch(() => []);
        await db.query("DELETE FROM tenant_members WHERE user_id = ?", [user.id]).catch(() => []);
        await db.query("DELETE FROM sessions WHERE user_id = ?", [user.id]);
        await db.query("DELETE FROM account_tokens WHERE user_id = ?", [user.id]).catch(() => []);
        await db.query("DELETE FROM password_reset_tokens WHERE user_id = ?", [user.id]).catch(() => []);
        await db.query("DELETE FROM saved_workflows WHERE owner_key = ?", [`user:${user.id}`]).catch(() => []);
        await db.query("DELETE FROM analytics_milestones WHERE user_id = ?", [user.id]).catch(() => []);
        await db.query("DELETE FROM ai_usage WHERE user_id = ?", [user.id]).catch(() => []);
        await db.query(
          "DELETE FROM submissions WHERE url = ? AND kind IN ('support', 'waitlist', 'request', 'report')",
          [user.email]).catch(() => []);
        await db.query("DELETE FROM subscriptions WHERE user_id = ?", [user.id]).catch(() => []);
        await db.query("DELETE FROM entitlements WHERE user_id = ?", [user.id]).catch(() => []);
        await db.query("DELETE FROM orders WHERE user_id = ?", [user.id]).catch(() => []);
        await db.query("DELETE FROM users WHERE id = ?", [user.id]);
        return json({ ok: true,
          deleted: {
            subscriptionsCanceled: cancel.needed,
            credentialsRemoved: credentialRows.length,
            workspacesRemoved: tenantIds.length,
            revokeNotes,
          },
          retentionNote: RETENTION_NOTE,
          message: "Account deleted. Subscriptions were canceled, credentials and sessions revoked, and your personal workspace data removed. " +
            RETENTION_NOTE,
        }, 200, { "set-cookie": clearCookieFor(isSecureRequest(req)) });
      }
    }

    if (action === "choose-agent") {
      const user = await sessionUser(db, req);
      if (!user) return json({ ok: false, message: "Log in first." }, 401);
      const e = await getEntitlement(db, user.id);
      if (!hasAccess(user, e)) return json({ ok: false, message: "All 12 agents are free; no choice is needed." }, 403);
      const agent = String(body.agent ?? "").trim();
      if (!isAllowedAgentChoice(agent))
        return json({ ok: false, message: "Pick one of the 12 AI agents, or one workflow agent from the library, by its exact name." }, 400);
      await db.query("UPDATE entitlements SET included_agent = ?, updated_at = ? WHERE user_id = ?", [agent, nowMs(), user.id]);
      return json({ ok: true, includedAgent: agent });
    }

    return json({ ok: false, message: "Unknown auth action." }, 404);
  } catch (err) { return fail(err); }
}
