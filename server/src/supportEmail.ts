/* Configured support mailbox, shown publicly only when SUPPORT_EMAIL
   is set to a valid address. Never invented: without it the UI points
   at the support ticket form instead. */
export function configuredSupportEmail(): string {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } })
    .process?.env ?? {};
  const value = (env.SUPPORT_EMAIL ?? "").trim();
  return /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(value) ? value : "";
}
