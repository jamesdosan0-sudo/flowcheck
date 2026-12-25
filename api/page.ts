import { agentPage, agentsHub, appPairHub, demoPage, fixToolsPage, helpPage, industryHub, legalPage, notFoundPage, pricingPage, robotsTxt, sitemap, statusPage, workflowPage, workflowsHub } from "../production/lib/pages.js";
import { html, securityHeaders } from "../production/lib/http.js";
import { config } from "../production/lib/config.js";
import { adsTxtBody } from "../server/src/monetization.js";

/* Server-rendered trust/free/hub/workflow pages and SEO files.
   Rewrites in vercel.json map clean URLs here. Noindex by default. */
export function GET(req: Request): Response {
  const url = new URL(req.url);
  const path = url.searchParams.get("path") ?? url.pathname;
  const text = (body: string, type: string): Response =>
    new Response(body, { headers: { "content-type": type, ...securityHeaders() } });

  if (path === "/robots.txt") return text(robotsTxt(), "text/plain; charset=utf-8");
  if (path === "/sitemap.xml") return text(sitemap("index"), "application/xml; charset=utf-8");
  if (path === "/sitemap-pages.xml") return text(sitemap("pages"), "application/xml; charset=utf-8");
  const chunk = /^\/sitemap-(templates-\d+)\.xml$/.exec(path);
  if (chunk) return text(sitemap(chunk[1]!), "application/xml; charset=utf-8");
  if (path === "/ads.txt") {
    /* Generated only from a real configured publisher ID. Unconfigured
       means 404, never a placeholder or someone else's ID. */
    const body = adsTxtBody(config.ads);
    return body
      ? text(body, "text/plain; charset=utf-8")
      : new Response("ads.txt is not configured yet. FlowCheck is free and ad-supported; the owner adds a real AdSense publisher ID after domain approval.\n", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", ...securityHeaders() } });
  }
  if (path === "/pricing" || path === "/free") return html(pricingPage());
  if (path === "/help") return html(helpPage());
  if (path === "/status") return html(statusPage());
  if (path === "/demo") return html(demoPage());
  if (path === "/terms" || path === "/privacy" || path === "/refund" || path === "/acceptable-use" || path === "/support")
    return html(legalPage(path.slice(1) as "terms" | "privacy" | "refund" | "acceptable-use" | "support"));
  if (path === "/workflows") return html(workflowsHub());
  if (path === "/tools") return html(fixToolsPage());
  const pair = /^\/apps\/([a-z0-9-]+)$/.exec(path);
  if (pair) { const p = appPairHub(pair[1]!); if (p) return html(p); }
  if (path === "/agents") return html(agentsHub());
  const industry = /^\/industries\/([a-z0-9-]+)$/.exec(path);
  if (industry) { const p = industryHub(industry[1]!); if (p) return html(p); }
  const agent = /^\/agents\/([a-z0-9-]+)$/.exec(path);
  if (agent) { const p = agentPage(agent[1]!); if (p) return html(p); }
  const workflow = /^\/workflows\/([a-z0-9-]+)$/.exec(path);
  if (workflow) { const p = workflowPage(workflow[1]!); if (p) return html(p); }
  return html(notFoundPage(), 404);
}
