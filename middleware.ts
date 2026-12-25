/* Noindex everywhere by default: preview deploys, production before the
   domain, everything. The single switch is SEO_INDEXING=on together with
   SITE_URL set to the canonical production domain, flipped only after
   Abdul Wali Qureshi approves integration + domain + indexing. API functions set the
   same headers themselves; this covers pages, SEO rewrites and assets.

   CRITICAL (24 Dec QA): this must return Vercel's next() continuing
   response with the headers attached. Returning a plain empty Response
   would terminate every matched request with an empty body and the
   site would never load. next() sets x-middleware-next: 1, which tells
   Vercel to continue to the real route (page, asset, rewrite or 404). */

import { next } from "@vercel/functions";

/* Match everything except API functions (they set their own headers).
   With next() this is safe for static assets too: the request simply
   continues with the security/noindex headers attached. Clean URLs
   that rewrite to /api/page (pricing, robots.txt, sitemaps, workflow
   pages) and /health still pass through here first and continue. */
export const config = { matcher: ["/((?!api/).*)"] };

export default function middleware(): Response {
  const indexing = process.env.SEO_INDEXING === "on" && Boolean(process.env.SITE_URL);
  const headers = new Headers();
  if (!indexing) headers.set("x-robots-tag", "noindex, nofollow");
  headers.set("content-security-policy", "default-src 'self'; script-src 'self' 'unsafe-inline' https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.doubleclick.net https://*.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self' https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.doubleclick.net https://*.google.com https://*.googleadservices.com; frame-src https://googleads.g.doubleclick.net https://tpc.googlesyndication.com https://*.googlesyndication.com https://*.doubleclick.net; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  headers.set("x-frame-options", "DENY");
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "strict-origin-when-cross-origin");
  headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  return next({ headers });
}
