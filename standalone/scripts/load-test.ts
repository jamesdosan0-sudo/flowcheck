// Concurrent action load against a running staging server.
// usage: BASE=http://localhost:3000 bun run scripts/load-test.ts
const base = process.env.BASE ?? "http://localhost:3000";
for (const n of [10, 100, 500]) {
  const times: number[] = []; let failures = 0;
  const t0 = performance.now();
  await Promise.all(Array.from({ length: n }, async (_, i) => {
    const start = performance.now();
    try {
      const res = await fetch(`${base}/actions`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(i % 2 ? { action: "ownLibrary", args: { tab: "standard", query: "invoice", industry: "", page: 1 } } : { action: "getHome", args: {} }),
      });
      if (!res.ok) failures++; else await res.json();
    } catch { failures++; }
    times.push(performance.now() - start);
  }));
  times.sort((a, b) => a - b);
  const health = await (await fetch(`${base}/health`)).json() as { memory: { rss: number } };
  console.log(JSON.stringify({
    concurrent: n, failures, wallMs: Math.round(performance.now() - t0),
    p50Ms: Math.round(times[Math.floor(n * 0.5)] ?? 0), p95Ms: Math.round(times[Math.floor(n * 0.95)] ?? 0),
    maxMs: Math.round(times[n - 1] ?? 0), serverRssMB: Math.round(health.memory.rss / 1048576),
  }));
}
export {};
