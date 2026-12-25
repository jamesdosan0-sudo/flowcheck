import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";

/* Account settings (v0.6.3): profile, plan/billing, password,
   email (both inboxes verify), sessions (device/IP/time, revoke
   one/others/all), data export (JSON download, password re-auth),
   support, and account deletion (typed confirm, subscriptions
   canceled, credentials/sessions revoked, retention stated).
   Talks to /api/auth/* on the production/standalone server; in
   the Muse preview this never renders because login itself is
   not connected there. Checkout, indexing and live connectors
   stay off in private preview and the copy says so plainly. */

type PendingEmailChange = {
  newEmail: string; currentApproved: boolean; newConfirmed: boolean;
  expiresAt: number;
} | null;
type Account = {
  profile: {
    email: string; displayName: string | null;
    emailVerifiedAt: number | null; createdAt: number | null;
  };
  plan: string; status: string; includedAgent: string | null;
  foundingNumber: number | null;
  currentPeriodEnd: number | null; cancelAt: number | null;
  checkoutEnabled: boolean; checkoutMode: string;
  customerPortalUrl: string | null; emailConfigured: boolean;
  pendingEmailChange: PendingEmailChange;
  subscriptions: {
    plan: string; entitlementPlan: string; status: string;
    provider: string; currentPeriodEnd: number | null; cancelAt: number | null;
  }[];
  orders: {
    id: string; plan: string; amountCents: number; currency: string;
    status: string; provider: string; createdAt: number;
  }[];
  supportMailboxLive: boolean; retentionNote: string;
};
type SessionRow = {
  id: string; current: boolean; createdAt: number | null;
  expiresAt: number; userAgent: string | null;
  ipAddress: string | null; lastSeenAt: number | null;
};

async function call(path: string, body: unknown = {}): Promise<{
  ok: boolean; status: number; data: Record<string, unknown>;
}> {
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok && data.ok !== false, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { message: "That didn't go through. Check your connection and try again." } };
  }
}

const inputCls = "mt-1.5 min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3.5 py-3 text-base font-normal outline-none";
const primaryCls = "min-h-12 w-full rounded-xl bg-[var(--teal)] px-4 py-3 font-semibold text-[var(--on-teal)] disabled:opacity-50 sm:w-auto sm:min-w-48";
const ghostCls = "min-h-12 w-full rounded-xl border border-[var(--border)] px-4 py-3 font-semibold disabled:opacity-50 sm:w-auto";
const dangerCls = "min-h-12 w-full rounded-xl border-2 border-[var(--accent)] px-4 py-3 font-bold text-[var(--accent)] disabled:opacity-50 sm:w-auto sm:min-w-48";
const labelCls = "block text-sm font-semibold";
const hintCls = "mt-1.5 text-sm font-normal leading-relaxed text-[var(--dim)]";

const PLAN_LABEL: Record<string, string> = {
  free: "Free", pro: "Free", lifetime: "Free", agency: "Free",
};
const fmtDate = (ms: number | null | undefined): string =>
  ms ? new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "unknown";
const fmtDateTime = (ms: number | null | undefined): string =>
  ms ? new Date(ms).toLocaleString(undefined, {
    day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
  }) : "unknown";

/** Plain device label from the stored user agent. */
function deviceLabel(ua: string | null): string {
  if (!ua) return "Unknown device";
  const os = /iPhone/.test(ua) ? "iPhone"
    : /iPad/.test(ua) ? "iPad"
    : /Android/.test(ua) ? "Android"
    : /Macintosh|Mac OS/.test(ua) ? "Mac"
    : /Windows/.test(ua) ? "Windows"
    : /Linux/.test(ua) ? "Linux" : "Device";
  const browser = /Edg\//.test(ua) ? "Edge"
    : /OPR\/|Opera/.test(ua) ? "Opera"
    : /Firefox\//.test(ua) ? "Firefox"
    : /Chrome\/|Chromium\//.test(ua) ? "Chrome"
    : /Safari\//.test(ua) ? "Safari" : "browser";
  return `${browser} on ${os}`;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
      <h3 className="text-lg font-extrabold tracking-tight">{title}</h3>
      <div className="mt-4 space-y-4 text-sm leading-relaxed">{children}</div>
    </section>
  );
}

function Feedback({ error, note }: { error: string; note: string }) {
  return (
    <>
      {error && <p role="alert" className="rounded-xl border border-[var(--accent)] p-3 font-medium">{error}</p>}
      {note && <p role="status" className="rounded-xl bg-[var(--surface2)] p-3 font-medium">{note}</p>}
    </>
  );
}

function PasswordField({ label, value, onChange, autoComplete, hint }: {
  label: string; value: string; onChange: (v: string) => void;
  autoComplete: string; hint?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <label className={labelCls}>{label}
      <span className="relative block">
        <input aria-label={label} type={show ? "text" : "password"}
          autoComplete={autoComplete} value={value}
          onChange={(e) => onChange(e.target.value)}
          className={`${inputCls} pr-24`} />
        <button type="button" aria-label={show ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          onClick={() => setShow((v) => !v)}
          className="absolute right-1 top-1/2 min-h-12 min-w-16 -translate-y-1/2 rounded-lg px-3 py-2 text-sm font-semibold text-[var(--dim)]">
          {show ? "Hide" : "Show"}
        </button>
      </span>
      {hint && <span className={hintCls}>{hint}</span>}
    </label>
  );
}

export function AccountSettings({ onAccountChanged }: {
  onAccountChanged: () => void | Promise<void>;
}) {
  const [account, setAccount] = useState<Account | null>(null);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState("");

  const [displayName, setDisplayName] = useState("");
  const [profileMsg, setProfileMsg] = useState({ error: "", note: "" });

  const [pwCurrent, setPwCurrent] = useState("");
  const [pwNew, setPwNew] = useState("");
  const [pwConfirm, setPwConfirm] = useState("");
  const [pwMsg, setPwMsg] = useState({ error: "", note: "" });

  const [newEmail, setNewEmail] = useState("");
  const [emailPassword, setEmailPassword] = useState("");
  const [emailMsg, setEmailMsg] = useState({ error: "", note: "" });

  const [sessionMsg, setSessionMsg] = useState({ error: "", note: "" });
  const [confirmSignOutAll, setConfirmSignOutAll] = useState(false);

  const [exportPassword, setExportPassword] = useState("");
  const [exportMsg, setExportMsg] = useState({ error: "", note: "" });

  const [supportCategory, setSupportCategory] = useState("account");
  const [supportMessage, setSupportMessage] = useState("");
  const [supportMsg, setSupportMsg] = useState({ error: "", note: "" });

  const [deletePassword, setDeletePassword] = useState("");
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleteUnderstood, setDeleteUnderstood] = useState(false);
  const [deleteStep, setDeleteStep] = useState<1 | 2>(1);
  const [deleteMsg, setDeleteMsg] = useState({ error: "", note: "" });

  const load = useCallback(async () => {
    const [a, s] = await Promise.all([
      call("/api/auth/account"), call("/api/auth/sessions"),
    ]);
    if (a.ok && a.data.account) {
      const acct = a.data.account as Account;
      setAccount(acct);
      setDisplayName(acct.profile.displayName ?? "");
      setLoadError("");
    } else {
      setLoadError(String(a.data.message ?? "Account settings could not be loaded. Try again."));
    }
    if (s.ok) setSessions((s.data.sessions as SessionRow[]) ?? []);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function run(
    key: string, path: string, body: unknown,
    setMsg: (m: { error: string; note: string }) => void,
    done?: (data: Record<string, unknown>) => void | Promise<void>,
  ): Promise<boolean> {
    setBusy(key); setMsg({ error: "", note: "" });
    const r = await call(path, body);
    setBusy("");
    if (!r.ok) {
      setMsg({ error: String(r.data.message ?? "That didn't go through. Try again."), note: "" });
      return false;
    }
    setMsg({ error: "", note: String(r.data.message ?? "Done.") });
    if (done) await done(r.data);
    return true;
  }

  if (!account) {
    return (
      <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
        {loadError ? (
          <div className="space-y-3 text-sm">
            <p role="alert" className="font-medium">{loadError}</p>
            <button type="button" className={ghostCls} onClick={() => void load()}>
              Try again
            </button>
          </div>
        ) : (
          <p role="status" className="text-sm text-[var(--dim)]">Loading account settings…</p>
        )}
      </div>
    );
  }

  const { profile } = account;
  const pending = account.pendingEmailChange;
  const otherSessions = sessions.filter((s) => !s.current).length;

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    await run("profile", "/api/auth/update-profile", { displayName }, setProfileMsg,
      async () => { await load(); await onAccountChanged(); });
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    if (pwNew.length < 10) {
      setPwMsg({ error: "New password must be at least 10 characters.", note: "" }); return;
    }
    if (pwNew.length > 128) {
      setPwMsg({ error: "New password must be at most 128 characters.", note: "" }); return;
    }
    if (pwNew !== pwConfirm) {
      setPwMsg({ error: "The new passwords do not match. Type the same new password twice.", note: "" }); return;
    }
    if (pwNew === pwCurrent) {
      setPwMsg({ error: "The new password is the same as the current one. Choose a different password.", note: "" }); return;
    }
    const ok = await run("password", "/api/auth/change-password",
      { currentPassword: pwCurrent, newPassword: pwNew }, setPwMsg,
      async () => { await load(); });
    if (ok) { setPwCurrent(""); setPwNew(""); setPwConfirm(""); }
  }

  async function requestEmailChange(e: FormEvent) {
    e.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail.trim())) {
      setEmailMsg({ error: "That doesn't look like an email address. Check it and try again.", note: "" }); return;
    }
    const ok = await run("email", "/api/auth/change-email-request",
      { newEmail: newEmail.trim(), password: emailPassword }, setEmailMsg,
      async () => { await load(); });
    if (ok) { setNewEmail(""); setEmailPassword(""); }
  }

  async function exportData(e: FormEvent) {
    e.preventDefault();
    setBusy("export"); setExportMsg({ error: "", note: "" });
    const r = await call("/api/auth/export", { password: exportPassword });
    setBusy("");
    if (!r.ok || !r.data.export) {
      setExportMsg({ error: String(r.data.message ?? "Export failed. Try again."), note: "" });
      return;
    }
    const data = r.data.export as Record<string, unknown>;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `flowcheck-export-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setExportPassword("");
    const flowCount = Array.isArray(data.workflows) ? data.workflows.length : 0;
    setExportMsg({ error: "", note: `Export downloaded (JSON, ${flowCount} workflow${flowCount === 1 ? "" : "s"} included). It contains no passwords, API keys or credential secrets, so reconnect integrations after any import.` });
  }

  async function sendSupport(e: FormEvent) {
    e.preventDefault();
    if (supportMessage.trim().length < 10) {
      setSupportMsg({ error: "Describe the problem in a sentence or two so support can help.", note: "" }); return;
    }
    const ok = await run("support", "/api/auth/support",
      { category: supportCategory, message: supportMessage.trim() }, setSupportMsg);
    if (ok) setSupportMessage("");
  }

  async function deleteAccount() {
    const ok = await run("delete", "/api/auth/delete-account",
      { password: deletePassword, confirm: deleteConfirm }, setDeleteMsg);
    if (ok) {
      setDeleteMsg({ error: "", note: "Account deleted. Signing you out…" });
      window.setTimeout(() => window.location.reload(), 1200);
    } else {
      setDeleteStep(1);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-xl font-extrabold tracking-tight">Account settings</h3>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          FlowCheck is free with no login; indexing and live connectors are off, so nothing
          here can charge you or message real customers.
        </p>
      </div>

      <Section title="Profile">
        <form className="space-y-4" onSubmit={(e) => void saveProfile(e)} noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={labelCls}>Display name
              <input aria-label="Display name" autoComplete="name" maxLength={80}
                placeholder="Your name or business"
                value={displayName} onChange={(e) => setDisplayName(e.target.value)}
                className={inputCls} />
              <span className={hintCls}>Shown to workspace members. Leave empty to clear.</span>
            </label>
            <div>
              <p className="font-semibold">Email</p>
              <p className="mt-1.5 break-all rounded-xl bg-[var(--surface2)] px-3.5 py-3">{profile.email}</p>
              <p className={hintCls}>
                {profile.emailVerifiedAt
                  ? `Verified ${fmtDate(profile.emailVerifiedAt)}.`
                  : "Not verified yet. Use the verification link below."}
                {profile.createdAt ? ` Member since ${fmtDate(profile.createdAt)}.` : ""}
              </p>
            </div>
          </div>
          <Feedback {...profileMsg} />
          <button type="submit" disabled={busy === "profile"} className={primaryCls}>
            {busy === "profile" ? "Saving…" : "Save profile"}
          </button>
        </form>
      </Section>

      <Section title="Plan">
        <div className="rounded-2xl bg-[var(--surface2)] p-4">
          <p>Plan: <strong>Free</strong> · FlowCheck has no subscription, checkout or paywall.</p>
          <p className="mt-1">All workflows, all 12 AI agents, Fix Tools and LLM exports are free with no login. The site is supported by clearly labelled advertising. This optional account only syncs your workspace.</p>
          <p className="mt-1">AI agents: <strong>all 12 free in full</strong></p>
        </div>
      </Section>

      <Section title="Password">
        <form className="space-y-4" onSubmit={(e) => void changePassword(e)} noValidate>
          <PasswordField label="Current password" value={pwCurrent}
            onChange={setPwCurrent} autoComplete="current-password" />
          <div className="grid gap-4 sm:grid-cols-2">
            <PasswordField label="New password" value={pwNew}
              onChange={setPwNew} autoComplete="new-password"
              hint="At least 10 characters, at most 128." />
            <PasswordField label="Repeat new password" value={pwConfirm}
              onChange={setPwConfirm} autoComplete="new-password" />
          </div>
          <p className="text-[var(--dim)]">
            Changing your password signs out every other device and cancels old
            password-reset links. This device stays signed in.
          </p>
          <Feedback {...pwMsg} />
          <button type="submit" disabled={busy === "password" || !pwCurrent || !pwNew || !pwConfirm}
            className={primaryCls}>
            {busy === "password" ? "Changing…" : "Change password"}
          </button>
        </form>
      </Section>

      <Section title="Email">
        {pending && (
          <div role="status" className="space-y-3 rounded-2xl bg-[var(--surface2)] p-4">
            <p className="font-bold">Email change pending</p>
            <p>
              New email: <strong className="break-all">{pending.newEmail}</strong>.
              Links expire {fmtDateTime(pending.expiresAt)}.
            </p>
            <ul className="space-y-1">
              <li>{pending.currentApproved ? "Done" : "Waiting"}: approval from your current inbox ({profile.email})</li>
              <li>{pending.newConfirmed ? "Done" : "Waiting"}: confirmation from the new inbox</li>
            </ul>
            <p className="text-[var(--dim)]">
              Your email switches only after both links are opened while signed in.
              Other devices sign out when it switches.
            </p>
            <button type="button" disabled={busy === "email-cancel"} className={ghostCls}
              onClick={() => void run("email-cancel", "/api/auth/change-email-cancel", {},
                setEmailMsg, async () => { await load(); })}>
              Cancel pending email change
            </button>
          </div>
        )}
        {!profile.emailVerifiedAt && (
          <div className="space-y-2">
            <button type="button"
              disabled={busy === "verify" || !account.emailConfigured}
              className={ghostCls}
              onClick={() => void run("verify", "/api/auth/verify-request", {}, setEmailMsg)}>
              Send email verification link
            </button>
            {!account.emailConfigured && (
              <p className="text-[var(--dim)]">
                Email sending is not configured yet in this private preview
                (provider/domain held), so no verification link can be sent today.
              </p>
            )}
          </div>
        )}
        <form className="space-y-4" onSubmit={(e) => void requestEmailChange(e)} noValidate>
          <label className={labelCls}>New email
            <input aria-label="New email" type="email" inputMode="email"
              autoComplete="email" autoCapitalize="none" spellCheck={false}
              placeholder="you@business.com"
              value={newEmail} onChange={(e) => setNewEmail(e.target.value)}
              className={inputCls} />
          </label>
          <PasswordField label="Current password (to change email)" value={emailPassword}
            onChange={setEmailPassword} autoComplete="current-password"
            hint="Both inboxes must verify: an approval link goes to your current email and a confirmation link to the new one. Nothing changes until both are opened within 1 hour." />
          <Feedback {...emailMsg} />
          <button type="submit"
            disabled={busy === "email" || !newEmail.trim() || !emailPassword || !account.emailConfigured}
            className={primaryCls}>
            {busy === "email" ? "Sending both links…" : "Send both verification links"}
          </button>
          {!account.emailConfigured && (
            <p className="text-[var(--dim)]">
              Email change is held until email sending is configured; your email
              stays {profile.email} and no links are sent.
            </p>
          )}
        </form>
      </Section>

      <Section title="Sessions">
        <p className="text-[var(--dim)]">
          Every signed-in device. Revoke anything you do not recognise; that
          device signs out immediately.
        </p>
        {sessions.length === 0 ? (
          <p role="status" className="text-[var(--dim)]">No active sessions found. Refresh to check again.</p>
        ) : (
          <ul className="space-y-3">
            {sessions.map((s) => (
              <li key={s.id} className="rounded-2xl border border-[var(--border)] p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-bold">
                      {deviceLabel(s.userAgent)}
                      {s.current && <span className="ml-2 rounded-full bg-[var(--surface2)] px-2.5 py-1 text-xs font-semibold">This device</span>}
                    </p>
                    <p className="mt-1 break-all text-[var(--dim)]">
                      IP {s.ipAddress ?? "not recorded for this session"}
                    </p>
                    <p className="mt-1 text-[var(--dim)]">
                      Signed in {fmtDateTime(s.createdAt)} · last active {fmtDateTime(s.lastSeenAt ?? s.createdAt)} · expires {fmtDate(s.expiresAt)}
                    </p>
                  </div>
                  <button type="button" disabled={busy === `session-${s.id}`}
                    aria-label={`Revoke session on ${deviceLabel(s.userAgent)}${s.current ? " (this device)" : ""}`}
                    className={ghostCls}
                    onClick={() => void run(`session-${s.id}`, "/api/auth/session-revoke",
                      { sessionId: s.id }, setSessionMsg,
                      async (data) => {
                        if (data.signedOutCurrent) window.location.reload();
                        else await load();
                      })}>
                    {s.current ? "Sign out this device" : "Revoke"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <Feedback {...sessionMsg} />
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <button type="button" disabled={busy === "sessions-refresh"} className={ghostCls}
            onClick={() => void load()}>
            Refresh session list
          </button>
          <button type="button" disabled={busy === "revoke-others" || otherSessions === 0}
            className={ghostCls}
            onClick={() => void run("revoke-others", "/api/auth/revoke-other-sessions", {},
              setSessionMsg, async () => { await load(); })}>
            Sign out other devices{otherSessions ? ` (${otherSessions})` : ""}
          </button>
          {!confirmSignOutAll ? (
            <button type="button" className={ghostCls}
              onClick={() => setConfirmSignOutAll(true)}>
              Sign out everywhere
            </button>
          ) : (
            <>
              <button type="button" disabled={busy === "revoke-all"} className={dangerCls}
                onClick={() => void run("revoke-all", "/api/auth/revoke-sessions", {},
                  setSessionMsg, async () => { window.location.reload(); })}>
                Yes, sign out everywhere including here
              </button>
              <button type="button" className={ghostCls}
                onClick={() => setConfirmSignOutAll(false)}>
                Keep sessions
              </button>
            </>
          )}
        </div>
      </Section>

      <Section title="Export my data">
        <p>
          Download everything tied to your account as one JSON file: profile,
          plan, orders and subscriptions, workspaces, your workflows with
          definitions, saved flows, run history, triggers, AI settings and
          usage, opt-outs, support tickets and session history.
        </p>
        <p className="text-[var(--dim)]">
          Never included: passwords, session tokens, API keys, encrypted
          credential values or webhook secrets. Integration names are listed
          so you know what to reconnect.
        </p>
        <form className="space-y-4" onSubmit={(e) => void exportData(e)} noValidate>
          <PasswordField label="Current password (to export)" value={exportPassword}
            onChange={setExportPassword} autoComplete="current-password"
            hint="Re-entering your password protects the export if this device was left unlocked." />
          <Feedback {...exportMsg} />
          <button type="submit" disabled={busy === "export" || !exportPassword}
            className={primaryCls}>
            {busy === "export" ? "Preparing export…" : "Download my data (JSON)"}
          </button>
        </form>
      </Section>

      <Section title="Support">
        <p className="text-[var(--dim)]">
          {account.supportMailboxLive
            ? "Replies go to your account email, usually within 2 business days."
            : "Private preview: the support mailbox is not live yet, so tickets are stored and answered before launch."}
          {" "}Never send passwords, card numbers or API keys.
        </p>
        <form className="space-y-4" onSubmit={(e) => void sendSupport(e)} noValidate>
          <label className={labelCls}>Category
            <select aria-label="Support category" value={supportCategory}
              onChange={(e) => setSupportCategory(e.target.value)} className={inputCls}>
              <option value="account">Account or login</option>
              <option value="billing">Billing or refund</option>
              <option value="setup">Setup stuck</option>
              <option value="error">Error message</option>
              <option value="workflow_request">Workflow request</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label className={labelCls}>Message
            <textarea aria-label="Support message" rows={4} maxLength={2000}
              placeholder="What happened, the exact error, and what you already tried. No passwords or API keys."
              value={supportMessage} onChange={(e) => setSupportMessage(e.target.value)}
              className={inputCls} />
          </label>
          <Feedback {...supportMsg} />
          <button type="submit" disabled={busy === "support" || supportMessage.trim().length < 10}
            className={primaryCls}>
            {busy === "support" ? "Sending…" : "Send support ticket"}
          </button>
        </form>
      </Section>

      <Section title="Delete account">
        <div className="space-y-2">
          <p className="font-bold">This cannot be undone.</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>Every renewing subscription is canceled with the payment provider first; if cancellation cannot be confirmed, deletion stops and nothing is removed.</li>
            <li>Encrypted integration credentials are revoked and deleted, including any you added to shared workspaces. Rotate provider tokens too where a provider has no revoke call.</li>
            <li>All sessions and account tokens are revoked on every device.</li>
            <li>Your personal workspace, flows, runs, triggers and saved flows are deleted. Shared workspaces owned by others keep their flows and lose only your membership. If you own a shared workspace with other members, transfer ownership first.</li>
          </ul>
          <p className="text-[var(--dim)]">{account.retentionNote}</p>
          <p className="text-[var(--dim)]">
            Export your data above first if you want a copy.
          </p>
        </div>
        {deleteStep === 1 ? (
          <form className="space-y-4" noValidate
            onSubmit={(e) => { e.preventDefault(); setDeleteStep(2); }}>
            <PasswordField label="Current password (to delete account)" value={deletePassword}
              onChange={setDeletePassword} autoComplete="current-password" />
            <label className={labelCls}>Type DELETE to confirm
              <input aria-label="Type DELETE to confirm account deletion"
                autoComplete="off" autoCapitalize="characters" spellCheck={false}
                placeholder="DELETE"
                value={deleteConfirm} onChange={(e) => setDeleteConfirm(e.target.value)}
                className={inputCls} />
            </label>
            <label className="flex min-h-12 items-start gap-3 font-medium">
              <input type="checkbox" checked={deleteUnderstood}
                onChange={(e) => setDeleteUnderstood(e.target.checked)}
                aria-label="I understand subscriptions are canceled and credentials and sessions are revoked" />
              <span>
                I understand my subscriptions will be canceled, my credentials
                and sessions revoked, and my account data deleted as described above.
              </span>
            </label>
            <Feedback {...deleteMsg} />
            <button type="submit"
              disabled={!deletePassword || deleteConfirm !== "DELETE" || !deleteUnderstood}
              className={dangerCls}>
              Review account deletion
            </button>
          </form>
        ) : (
          <div className="space-y-4 rounded-2xl border-2 border-[var(--accent)] p-4">
            <p className="font-bold">Final check</p>
            <p>
              Delete <strong className="break-all">{profile.email}</strong> on the{" "}
              {PLAN_LABEL[account.plan] ?? account.plan} plan? Subscriptions cancel,
              credentials and sessions revoke, and this cannot be undone.
            </p>
            <Feedback {...deleteMsg} />
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <button type="button" disabled={busy === "delete"} className={dangerCls}
                onClick={() => void deleteAccount()}>
                {busy === "delete" ? "Deleting…" : "Yes, delete my account"}
              </button>
              <button type="button" disabled={busy === "delete"} className={ghostCls}
                onClick={() => setDeleteStep(1)}>
                Keep my account
              </button>
            </div>
          </div>
        )}
      </Section>
    </div>
  );
}
