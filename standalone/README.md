# FlowCheck standalone (local/test mode only, NOT production)

> **Monetization pivot (25 Dec 2026, owner decision):** FlowCheck is
> free for everyone, no login, no subscription, no checkout.
> Revenue is clearly labelled advertising (AdSense slots ready,
> placeholders until the owner connects a real domain and publisher/
> slot IDs; `/ads.txt` generated only from a real ID, 404 until then;
> ad cookies only after consent; no ads in the builder). Any older
> pricing/checkout/founding instructions below are superseded and
> legacy payment settings cannot re-enable checkout. Indexing stays
> off with the batch guard. Report: `docs/free-ads-dec25.md`.


Production is the Vercel + external database path in `../production/README.md`.
This standalone server uses local SQLite for local testing only; never deploy
it as production persistence, and never expose mock checkout publicly.

30,100 own workflows (20,000 normal, 10,000 premium, 100 flagship), each with
its own agent blueprint, 12 original AI agents, Describe-to-Build, free
builder, Fix Tools, Setup Assistant, login and the My Flows workspace
dashboard (tenant isolation, roles, encrypted integration credentials
when `FC_ENCRYPTION_KEY` is set, mock checkout plans incl. annual and
Agency). Invalid `PORT`/`CHECKOUT_MODE` values fail startup.

## Start (fresh copy)

Everything standalone needs is in this folder; install here for the
standalone server (the full-product root manifest is the production
deploy manifest, see `../production/README.md`).

1. `cd standalone`
2. `cp .env.example .env` (in this folder; the server reads `./.env`)
3. `bun install`
4. `bun run build` — builds the client into `public/` and a self-contained
   server bundle into `dist/server.js` (own dependencies, SDK shim,
   migrations copied to `dist/migrations/`).
5. `bun start` and open `http://localhost:3000`.
6. Check `GET /health`: flagship 100, premium 10,000, standard 20,000,
   generated 30,000, own workflows 30,100, agents 12, checkout disabled.

## Safe defaults

- **Checkout is disabled by default.** Mock checkout runs only on a private
  staging server with all three set in `.env`: `CHECKOUT_MODE=mock`,
  `MOCK_CHECKOUT_ACK=private-staging`, and `CHECKOUT_WEBHOOK_SECRET` set to a
  long random value (32+ characters, e.g. `openssl rand -hex 32`). The server
  refuses to start mock checkout with a weak or published default secret, and
  the webhook endpoint returns 503 while checkout is disabled.
- Webhook grants require a real user **and** a real matching order; forged
  events for invented users are refused and never take a founding place.
- Lifetime can never be downgraded to Pro, and a subscription cancellation
  never removes Lifetime.
- **Owner account:** the owner email cannot sign up through the public form.
  Create it by server command:
  `OWNER_EMAIL=you@example.com OWNER_PASSWORD='long password' bun run create-owner`
- **Password reset:** without `EMAIL_WEBHOOK_URL`, the reset endpoint honestly
  reports that reset email is not configured. It never claims a link was sent.
- Signups, logins, resets, checkout and submissions are rate-limited per
  connection, with a honeypot bot check on signup and founding forms.
- Every response carries security headers (CSP, frame denial, nosniff) and
  `X-Robots-Tag: noindex, nofollow`. Unknown addresses return a real 404;
  `/robots.txt` and sitemaps follow the noindex default.

## Pricing split enforced server-side

- Free: browse and search the 20,000 normal workflows, limited use.
- Pro $15/month: 10,000 premium, 100 flagship, full normal downloads,
  1 included AI agent (chosen by the user; the other 11 stay locked),
  Setup Assistant, Fix Tools.
- Lifetime Founding $150 for the first 500 completed payments, then $299:
  same Pro access forever.

There is no catalog to build and no refresh or audit job to schedule: the own
library is served from code. Stored rows are only accounts, sessions,
entitlements, orders, webhook events and founding waitlist submissions.

## Scripts

- `scripts/create-owner.ts`: create the owner account (see above).
- `scripts/backup.ts` / `scripts/restore.ts`: database backup and restore.
- `scripts/load-test.ts`: concurrent home and own-library search load test.
