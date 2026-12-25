# FlowCheck deploy QA fixes (24 Dec 2026)

Verdict addressed: "not ready to deploy" — Vercel build deps, /actions
routing, ESM import extensions, Turso silent errors, README migration
order, null/prototype action names, payments type errors and typecheck
coverage. No deploy, domain, checkout or indexing was enabled.

## Fixes

1. **Root dependencies.** `bun-plugin-tailwind` and `@vercel/functions`
   are declared in the root `package.json` (deploy zip root manifest
   `production/package.deploy.json`: registry versions
   `bun-plugin-tailwind@0.1.2`, `@vercel/functions@2.2.13`; no
   builder-machine `file:` paths anywhere in the zip). Fresh extraction
   clean install + production build + typecheck verified.
2. **/actions rewrite.** `vercel.json` rewrites `/actions` to
   `/api/actions` (the browser POSTs `/actions`). Library search,
   agents, Fix Tools lock and save verified through the actions handler
   in `production/tests/deploy-qa-dec24.ts`; existing rewrites unchanged.
3. **ESM `.js` extensions.** Every relative import in `api/`,
   `production/lib`, `production/scripts`, `production/tests`,
   `server/src` and `standalone/src` carries an explicit `.js`
   extension. Compiled with `tsc --module nodenext` and loaded with
   plain Node 24: `api/health` (live 200, ready 503 unconfigured),
   `api/actions` (null 400, toString 400, getHome 200) and middleware
   (`x-middleware-next: 1`, noindex) all load and answer.
4. **Turso errors throw.** `parseTursoPipeline` in
   `production/lib/db.ts` throws on `results[0].type === "error"`
   (and on empty/missing results) instead of returning empty rows, so
   failed writes are never silent and `/health/ready` returns 503 on a
   missing table. Neon path unchanged. Simulated Turso error, ok-result
   parsing, broken-DB ready 503 and migrated-DB ready 200 are tested.
5. **README migrations together.** `production/README.md` lists all
   migrations in exact order in the main setup steps for both Neon and
   Turso: `0001_init.sql`, `0002_flop_fix.sql`,
   `0003_security_fc31_38.sql`, `0004_deep_qa_dec24.sql`.
6. **Null / prototype actions.** Non-object JSON bodies (null, array,
   string, number) and action names `toString`, `constructor`,
   `__proto__`, `hasOwnProperty`, unknown or missing, plus null/array
   args, return a plain 400 with no internal error text, in both the
   production actions handler (explicit allowlist) and standalone
   (own-property lookup). Tested.
7. **Payments types + typecheck coverage.** `orderId` in
   `production/lib/payments.ts` is typed `string` (the two
   `randomUUID()` template-type errors). `bun run typecheck` now covers
   `api/` + `production/` + `middleware.ts`
   (`production/tsconfig.json`), client + server
   (`client/tsconfig.deploy.json`) and standalone. The real
   `@hatch/space-sdk` is builder-only and not published to npm — that is
   the one external limitation; outside the builder, client/server
   typecheck against the typed shims in `standalone/src/shims/`
   (identity `defineAction`, typed action client). Standalone
   typecheck is clean.

## Evidence

- Deploy QA suite: 30 PASS / 0 FAIL (`production/tests/deploy-qa-dec24.ts`)
- Production: 74 PASS / 0 FAIL; QA regression: 60 PASS / 0 FAIL;
  Security FC-31..38: 46 PASS / 0 FAIL; Deep QA: 44 PASS / 0 FAIL;
  Quality gate: PASS (30,100 pages, premium leaks 0)
- Typecheck: production, client-deploy and standalone configs clean
- Plain Node ESM load of compiled health/actions/middleware: pass
- Fresh zip extraction: clean `bun install`, `bun run typecheck`,
  `bun run build` (production client), `bun run test`, standalone
  install/build/start, routes and mobile width checked

## Still blocked / not verified (honest)

- No real Vercel deploy was performed; preview deploy still required
  before launch.
- Live Neon/Turso databases, payment providers (sandbox or live),
  email delivery/password recovery: not connected, not tested.
- Firefox, Safari, Edge and real phones: untested.
- Real third-party workflow execution and real-user testing: open.
- Noindex, checkout disabled and domain held, exactly as before.
