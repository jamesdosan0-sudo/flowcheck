import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

/* Ad-supported, free for everyone. Ad slots are clearly labelled
   "Advertisement", reserve their space (no layout shift), load lazily
   only when scrolled near, and never appear inside the builder canvas
   or next to download buttons. Until the owner configures a real
   AdSense publisher/slot in the environment, slots render as honest
   placeholders and no ad script or ad cookie loads. When configured,
   the AdSense script loads only after the visitor accepts ad cookies
   in the consent banner (or immediately if the operator turned the
   consent gate off for a non-EEA deployment). */

export type AdPlacement = "home" | "library" | "workflow" | "agents" | "help" | "blog";
const CONSENT_KEY = "flowcheck-ad-consent";
const CONSENT_EVENT = "flowcheck-ad-consent-changed";

export type AdConsent = "accepted" | "rejected" | null;
export function readAdConsent(): AdConsent {
  try {
    const v = localStorage.getItem(CONSENT_KEY);
    return v === "accepted" || v === "rejected" ? v : null;
  } catch { return null; }
}
export function setAdConsent(value: AdConsent): void {
  try {
    if (value) localStorage.setItem(CONSENT_KEY, value);
    else localStorage.removeItem(CONSENT_KEY);
  } catch { /* private mode */ }
  window.dispatchEvent(new Event(CONSENT_EVENT));
}
function useAdConsent(): AdConsent {
  const [consent, setConsent] = useState<AdConsent>(readAdConsent);
  useEffect(() => {
    const update = () => setConsent(readAdConsent());
    window.addEventListener(CONSENT_EVENT, update);
    window.addEventListener("storage", update);
    return () => { window.removeEventListener(CONSENT_EVENT, update); window.removeEventListener("storage", update); };
  }, []);
  return consent;
}

function useAdsConfig() {
  const home = useQuery({ queryKey: ["home"], queryFn: () => api.getHome({}) });
  return home.data?.ads ?? null;
}

let scriptPromise: Promise<void> | null = null;
function loadAdSenseScript(publisherId: string): Promise<void> {
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>("script[data-flowcheck-adsense]");
    if (existing) { resolve(); return; }
    const script = document.createElement("script");
    script.async = true;
    script.crossOrigin = "anonymous";
    script.dataset.flowcheckAdsense = "1";
    script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(publisherId)}`;
    script.onload = () => resolve();
    script.onerror = () => resolve(); // placeholder stays; never break the page for an ad
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export function AdSlot({ placement, className }: { placement: AdPlacement; className?: string }) {
  const ads = useAdsConfig();
  const consent = useAdConsent();
  const boxRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [pushed, setPushed] = useState(false);

  const slot = ads?.slots[placement] ?? "";
  const live = Boolean(ads?.configured && ads.enabled && ads.publisherId && slot);
  const consentOk = !ads?.requireConsent || consent === "accepted";

  useEffect(() => {
    const el = boxRef.current;
    if (!el || near) return;
    if (typeof IntersectionObserver === "undefined") { setNear(true); return; }
    const observer = new IntersectionObserver(
      (entries) => { if (entries.some((e) => e.isIntersecting)) { setNear(true); observer.disconnect(); } },
      { rootMargin: "400px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [near]);

  useEffect(() => {
    if (!live || !consentOk || !near || pushed || !ads) return;
    let cancelled = false;
    void loadAdSenseScript(ads.publisherId).then(() => {
      if (cancelled) return;
      try {
        const w = window as unknown as { adsbygoogle?: unknown[] };
        w.adsbygoogle = w.adsbygoogle ?? [];
        w.adsbygoogle.push({});
        setPushed(true);
      } catch { /* ad blocked: placeholder remains, page unaffected */ }
    });
    return () => { cancelled = true; };
  }, [live, consentOk, near, pushed, ads]);

  if (ads && !ads.enabled) return null;
  return (
    <aside aria-label="Advertisement" ref={boxRef}
      className={`mx-auto my-8 w-full max-w-3xl rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface2)] px-4 py-3 text-center ${className ?? ""}`}>
      <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-[var(--dim)]">Advertisement</p>
      <div className="flex min-h-24 items-center justify-center py-2">
        {live && consentOk && near ? (
          <ins className="adsbygoogle block w-full"
            style={{ display: "block" }}
            data-ad-client={ads!.publisherId}
            data-ad-slot={slot}
            data-ad-format="auto"
            data-full-width-responsive="true" />
        ) : (
          <p className="max-w-md text-sm text-[var(--dim)]">
            {live && !consentOk
              ? "Ads help keep FlowCheck free. They load only if you accept ad cookies below."
              : "Ad space. FlowCheck is free for everyone and supported by clearly labelled ads like this one."}
          </p>
        )}
      </div>
    </aside>
  );
}

/** Consent banner: shown only when real ads are configured and the
 *  visitor has not chosen yet. Rejecting keeps every feature free and
 *  loads no ad script. Choice can be changed any time from Privacy /
 *  the footer "Ad choices" button. */
export function AdConsentBanner({ goPrivacy }: { goPrivacy: () => void }) {
  const ads = useAdsConfig();
  const consent = useAdConsent();
  if (!ads?.configured || !ads.enabled || !ads.requireConsent || consent !== null) return null;
  return (
    <div role="dialog" aria-label="Ad cookie choice"
      className="fixed inset-x-0 bottom-0 z-50 border-t border-[var(--border)] bg-[var(--surface)] p-4 pb-safe shadow-2xl">
      <div className="mx-auto max-w-3xl">
        <p className="font-extrabold">Ads keep FlowCheck free</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          FlowCheck has no login and no subscription. If you accept, Google AdSense may set
          cookies to show and measure ads. If you reject, no ad script loads and everything
          stays free either way.{" "}
          <button type="button" onClick={goPrivacy} className="inline-flex min-h-12 items-center font-semibold text-[var(--accent)] underline underline-offset-2">
            Privacy policy
          </button>
        </p>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:flex">
          <button type="button" onClick={() => setAdConsent("accepted")}
            className="min-h-12 rounded-xl bg-[var(--teal)] px-5 py-3 font-semibold text-[var(--on-teal)]">
            Accept ad cookies
          </button>
          <button type="button" onClick={() => setAdConsent("rejected")}
            className="min-h-12 rounded-xl border border-[var(--border)] px-5 py-3 font-semibold">
            Reject
          </button>
        </div>
      </div>
    </div>
  );
}

export function AdChoicesButton() {
  const ads = useAdsConfig();
  if (!ads?.configured) return null;
  return (
    <button type="button" onClick={() => setAdConsent(null)}
      className="inline-flex min-h-12 items-center px-2 font-semibold underline underline-offset-2">
      Ad choices
    </button>
  );
}
