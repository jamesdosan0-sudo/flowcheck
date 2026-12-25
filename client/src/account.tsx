import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { WorkspaceDashboard } from "./dashboard";

/* Optional account page (hidden from the public product: FlowCheck is
   free with no login). Kept for workspace sync/running features on the
   standalone/production server. There is no checkout, subscription or
   paywall anywhere in this UI. */

type Me = {
  email: string;
  displayName?: string | null;
  emailVerifiedAt?: number | null;
  plan: "free" | "pro" | "lifetime" | "agency";
  includedAgent: string | null;
  foundingNumber: number | null;
} | null;

async function call(path: string, body?: unknown): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  try {
    const res = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: {} };
  }
}

function useAccount() {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [me, setMe] = useState<Me>(null);
  const [mode, setMode] = useState("");
  const [foundingLeft, setFoundingLeft] = useState<number | null>(null);
  const [portalUrl, setPortalUrl] = useState<string | null>(null);
  const [emailConfigured, setEmailConfigured] = useState<boolean | null>(null);
  async function refresh() {
    const r = await call("/api/auth/me");
    if (!("available" in r.data)) { setAvailable(false); return; }
    setAvailable(true);
    setMe((r.data.user as Me) ?? null);
    setMode(String(r.data.checkoutMode ?? ""));
    setFoundingLeft(typeof r.data.foundingLeft === "number" ? r.data.foundingLeft : null);
    setPortalUrl(typeof r.data.customerPortalUrl === "string" ? r.data.customerPortalUrl : null);
    setEmailConfigured(typeof r.data.emailConfigured === "boolean" ? r.data.emailConfigured : null);
  }
  useEffect(() => {
    void refresh();
    const onChange = () => { void refresh(); };
    window.addEventListener("flowcheck-account-changed", onChange);
    return () => window.removeEventListener("flowcheck-account-changed", onChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { available, me, mode, foundingLeft, portalUrl, emailConfigured, refresh };
}

const inputCls = "mt-1.5 min-h-12 w-full rounded-xl border border-[var(--border)] bg-[var(--surface2)] px-3.5 py-3 text-base font-normal outline-none";
const primaryCls = "min-h-14 w-full rounded-xl bg-[var(--accent)] px-4 py-3.5 font-semibold text-[var(--on-accent)] disabled:opacity-50";
const ghostCls = "min-h-12 rounded-xl border border-[var(--border)] px-4 py-3 font-semibold disabled:opacity-50";

export function LoginPage({ goPricing }: { goPricing: () => void }) {
  const { available, me, emailConfigured, refresh } = useAccount();
  const queryClient = useQueryClient();
  const [website, setWebsite] = useState("");
  const [tab, setTab] = useState<"login" | "signup" | "forgot" | "reset">(() => new URLSearchParams(window.location.search).has("token") ? "reset" : "login");
  const [resetToken] = useState(() => new URLSearchParams(window.location.search).get("token") ?? "");
  /* Emailed links (v0.6.0 QA: ?verify=, ?changeEmail= and ?invite=
     were ignored). The token is held in state, stripped from the
     address, and applied as soon as the right account is signed
     in; before that the page says plainly to log in first. */
  const [pendingLink, setPendingLink] = useState<{ kind: "verify" | "changeEmail" | "changeEmailCurrent" | "invite"; token: string } | null>(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("verify")) return { kind: "verify", token: params.get("verify")! };
    if (params.get("changeEmailCurrent")) return { kind: "changeEmailCurrent", token: params.get("changeEmailCurrent")! };
    if (params.get("changeEmail")) return { kind: "changeEmail", token: params.get("changeEmail")! };
    if (params.get("invite")) return { kind: "invite", token: params.get("invite")! };
    return null;
  });
  const [invitePaste, setInvitePaste] = useState("");
  useEffect(() => {
    /* Remove tokens from the address immediately, so a reload
       or shared link never replays them. */
    if (/[?&](token|verify|changeEmail|changeEmailCurrent|invite)=/.test(window.location.search)) {
      const url = new URL(window.location.href);
      for (const key of ["token", "verify", "changeEmail", "changeEmailCurrent", "invite"]) url.searchParams.delete(key);
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash || "#/login"}`);
    }
  }, []);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  function validate(): string {
    if (tab !== "reset" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return "That doesn't look like an email address. Check it and try again.";
    if (tab !== "forgot" && password.length < 10) return "Password must be at least 10 characters.";
    if ((tab === "signup" || tab === "reset") && password.length > 128) return "Password must be at most 128 characters.";
    return "";
  }

  async function accountChanged() {
    await refresh();
    await queryClient.invalidateQueries();
    window.dispatchEvent(new Event("flowcheck-account-changed"));
  }

  useEffect(() => {
    /* Verify links work signed out (signup creates no session);
       change-email and invite links need the signed-in account. */
    if (!available || !pendingLink || busy) return;
    if (pendingLink.kind !== "verify" && !me) return;
    const link = pendingLink;
    setPendingLink(null);
    const path = link.kind === "verify" ? "/api/auth/verify"
      : link.kind === "changeEmail" ? "/api/auth/change-email"
      : link.kind === "changeEmailCurrent" ? "/api/auth/change-email-approve"
      : "/api/auth/invite-accept";
    void (async () => {
      setBusy(true);
      const r = await call(path, { token: link.token });
      setBusy(false);
      if (r.ok) {
        setError("");
        setNote(typeof r.data.message === "string" && r.data.message
          ? r.data.message
          : link.kind === "verify" ? "Email verified. Log in with your password to continue."
          : "Workspace invite accepted. Your dashboard now includes that workspace.");
        await accountChanged();
      } else {
        setError(String(r.data.message ?? "That link is invalid, expired or already used."));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [available, me, pendingLink]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = validate();
    setError(problem);
    setNote("");
    if (problem) return;
    setBusy(true);
    const path = tab === "login" ? "/api/auth/login" : tab === "signup" ? "/api/auth/signup" : tab === "reset" ? "/api/auth/reset" : "/api/auth/reset-request";
    const r = await call(path, tab === "forgot" ? { email: email.trim() } : tab === "reset" ? { token: resetToken, password } : { email: email.trim(), password, website });
    setBusy(false);
    if (!r.ok) {
      setError(String(r.data.message ?? "That didn't go through. Try again in a moment."));
      return;
    }
    setPassword("");
    const serverMessage = typeof r.data.message === "string" ? r.data.message : "";
    if (tab === "forgot") setNote(serverMessage || "If that email has an account, a password reset link is on its way. It works for 1 hour.");
    else if (tab === "reset") { setNote("Password changed. Log in with your new password."); setTab("login"); }
    else if (serverMessage) { setNote(serverMessage); setTab("login"); }
    else if (tab === "signup") {
      /* Neutral signup with no session: identical for new and
         existing emails. Verify by emailed link, then log in. */
      setNote("If that email is new, a verification link is on its way (or log in if email is not set up yet). If you already have an account, log in instead.");
      setTab("login");
    }
    else setNote("Signed in. Welcome back.");
    await accountChanged();
  }

  async function act(path: string, body: unknown, done: string) {
    setBusy(true);
    const r = await call(path, body);
    setBusy(false);
    if (r.ok && typeof r.data.url === "string" && r.data.url) {
      window.location.assign(r.data.url);
      return;
    }
    if (r.ok) { setNote(typeof r.data.message === "string" && path.includes("checkout") ? r.data.message : done); setError(""); await accountChanged(); }
    else setError(String(r.data.message ?? "That didn't go through. Try again."));
  }

  return (
    <section className={`mx-auto pb-16 pt-6 sm:pt-10 ${me ? "max-w-3xl" : "max-w-md"}`}>
      <h2 className="text-[28px] font-extrabold leading-tight tracking-tight sm:text-3xl">{me ? "Your dashboard" : tab === "signup" ? "Create your account" : tab === "forgot" || tab === "reset" ? "Reset your password" : "Log in"}</h2>
      <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
        Optional account for workspace sync and running features. FlowCheck itself is free
        with no login: every workflow, agent and tool works without an account.
      </p>

      <div className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
        {available === null ? (
          <p role="status" className="text-sm text-[var(--dim)]">Checking your account…</p>
        ) : !available ? (
          <div className="space-y-3 text-sm leading-relaxed">
            <p className="font-semibold">Private preview: login is not connected here.</p>
            <p className="text-[var(--dim)]">
              No account is needed here: the whole product is free without login, and no
              password is collected. Optional accounts run on the standalone FlowCheck
              server for workspace sync.
            </p>
            <button type="button" onClick={goPricing} className={primaryCls}>Why FlowCheck is free</button>
          </div>
        ) : me ? (
          <div className="space-y-4 text-sm">
            <div className="rounded-2xl bg-[var(--surface2)] p-4">
              <p>Signed in as <strong>{me.displayName ? `${me.displayName} (${me.email})` : me.email}</strong>
                {me.emailVerifiedAt ? " · email verified" : " · email not verified yet"}</p>
              <p className="mt-1 text-[var(--dim)]">Profile, password, email, sessions, data export, support and account deletion live in <strong>Account settings</strong> in your dashboard below.</p>
              <p className="mt-1">Plan: <strong>Free (ad-supported, no subscription)</strong>
                {me.foundingNumber ? <> · founding member #{me.foundingNumber}</> : null}</p>
              <p className="mt-1">AI agents: <strong>all 12 free in full</strong></p>
            </div>
            <div className="space-y-2 rounded-2xl border border-[var(--border)] p-4">
              <p className="font-bold">Have a workspace invite token?</p>
              <label className="block font-semibold">Invite token
                <input aria-label="Workspace invite token" value={invitePaste} onChange={(e) => setInvitePaste(e.target.value)} className={inputCls} autoComplete="off" />
              </label>
              <button type="button" disabled={busy || !invitePaste.trim()} className={`${ghostCls} w-full`}
                onClick={() => { setPendingLink({ kind: "invite", token: invitePaste.trim() }); setInvitePaste(""); }}>
                Accept invite
              </button>
            </div>
            <button type="button" disabled={busy} onClick={() => void act("/api/auth/logout", {}, "Signed out.")} className={`${ghostCls} w-full`}>Log out</button>
          </div>
        ) : (
          <>
            {pendingLink && (
              <p role="status" className="mb-4 rounded-xl bg-[var(--surface2)] p-3 text-sm font-medium">
                {pendingLink.kind === "verify"
                  ? "You opened an email verification link. Log in and your email will be verified right away."
                  : pendingLink.kind === "changeEmail"
                    ? "You opened the new-inbox confirmation link for an email change. Log in as the account that requested it; the change also needs approval from the current inbox."
                    : pendingLink.kind === "changeEmailCurrent"
                      ? "You opened the current-inbox approval link for an email change. Log in as that account; the change also needs confirmation from the new inbox."
                    : "You opened a workspace invite link. Log in (or create an account with the invited email) and the invite will be accepted right away."}
              </p>
            )}
            {tab !== "reset" && (<div className="mb-5 grid grid-cols-2 gap-2" role="tablist" aria-label="Login or sign up">
              <button type="button" role="tab" aria-selected={tab === "login"} onClick={() => { setTab("login"); setError(""); }} className={`min-h-12 rounded-xl px-4 py-3 font-semibold ${tab === "login" ? "bg-[var(--text)] text-[var(--bg)]" : "border border-[var(--border)]"}`}>Log in</button>
              <button type="button" role="tab" aria-selected={tab === "signup"} onClick={() => { setTab("signup"); setError(""); }} className={`min-h-12 rounded-xl px-4 py-3 font-semibold ${tab === "signup" ? "bg-[var(--text)] text-[var(--bg)]" : "border border-[var(--border)]"}`}>Create account</button>
            </div>)}
            <form className="space-y-4" onSubmit={(e) => void submit(e)} noValidate>
              <label className="hidden" aria-hidden="true">Website
                <input aria-label="Website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
              </label>
              {tab === "reset" && <p className="text-sm text-[var(--dim)]">Choose a new password. This link works once and expires after 1 hour.</p>}
              {tab !== "reset" && (<label className="block text-sm font-semibold">Email
                <input aria-label="Email" type="email" autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} enterKeyHint="next" placeholder="you@business.com" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} />
              </label>)}
              {tab !== "forgot" && (
                <label className="block text-sm font-semibold">{tab === "reset" ? "New password" : "Password"}
                  <span className="relative block">
                    <input aria-label="Password" type={showPassword ? "text" : "password"} autoComplete={tab === "signup" ? "new-password" : "current-password"} placeholder="At least 10 characters" value={password} onChange={(e) => setPassword(e.target.value)} className={`${inputCls} pr-24`} />
                    <button type="button" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((v) => !v)} className="absolute right-1 top-1/2 min-h-12 min-w-16 -translate-y-1/2 rounded-lg px-3 py-2 text-sm font-semibold text-[var(--dim)]">
                      {showPassword ? "Hide" : "Show"}
                    </button>
                  </span>
                </label>
              )}
              {error && <p role="alert" className="rounded-xl border border-[var(--accent)] p-3 text-sm font-medium">{error}</p>}
              <button type="submit" disabled={busy} className={primaryCls}>
                {busy ? "Working…" : tab === "login" ? "Log in" : tab === "signup" ? "Create account" : tab === "reset" ? "Set new password" : "Email me a reset link"}
              </button>
            </form>
            <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm">
              {tab !== "forgot" ? (
                <button type="button" onClick={() => { setTab("forgot"); setError(""); }} className="inline-flex min-h-12 items-center px-1 font-semibold text-[var(--accent)]">Forgot password?</button>
              ) : (
                <button type="button" onClick={() => { setTab("login"); setError(""); }} className="inline-flex min-h-12 items-center px-1 font-semibold text-[var(--accent)]">Back to log in</button>
              )}
              <span className="text-[var(--dim)]">Repeated wrong passwords pause login attempts for 15 minutes.</span>
              {emailConfigured === false && <span className="text-[var(--dim)]">Password reset email is not configured on this server yet.</span>}
            </div>
          </>
        )}
        {note && <p role="status" className="mt-4 rounded-xl bg-[var(--surface2)] p-3 text-sm font-medium">{note}</p>}
      </div>
      {available && me && <WorkspaceDashboard plan={me.plan} />}
    </section>
  );
}

export function AccountBox() {
  const { available, me } = useAccount();
  if (available === null) return null;
  return (
    <div className="mt-6 max-w-3xl rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
      <h3 className="text-lg font-extrabold">Your account</h3>
      <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
        {!available
          ? "No account needed: FlowCheck is free without login. Optional accounts run on the standalone server for workspace sync."
          : me
            ? `Signed in as ${me.email}. Everything is free; the account only syncs your workspace.`
            : "Optional account for workspace sync. The product itself is free with no login."}
      </p>
    </div>
  );
}
