/* Payment provider abstraction. Paddle is the selected first provider
   (sandbox until the account is approved); Creem and Polar are prepared
   backups behind the same interface. NOTHING here connects to a live or
   sandbox account until Abdul Wali Qureshi approves integration: checkout refuses
   while PAYMENTS_ENABLED is not 1 or keys/price ids are missing, and
   entitlements change only from signature-verified webhooks. */

import { createHmac, timingSafeEqual } from "node:crypto";
import { checkoutConfigured, config, legacyWebhookOrdersAllowed } from "./config.js";
import { foundingTaken, grantEntitlement, releaseFoundingReservation, reserveFounding, revokeEntitlement, findUserByProviderIds, findUserByTransactionId, findSubscription, listSubscriptions, syncEntitlementFromSubscriptions, upsertSubscription, getEntitlement, userExists } from "./accounts.js";
import { recordAudit, recordMilestone, sendAlert } from "./launch.js";
import { randomUUID } from "node:crypto";
import { nowMs, type Db } from "./db.js";

/** Checkout plans. pro/pro_annual grant Pro, agency/agency_annual
 *  grant Agency, lifetime grants Lifetime (founding price for the
 *  first 500, enforced app-side by the founding counter, then the
 *  $299 price id is used automatically). */
export type Plan = "pro" | "pro_annual" | "lifetime" | "agency" | "agency_annual";
export const CHECKOUT_PLANS: Plan[] = ["pro", "pro_annual", "lifetime", "agency", "agency_annual"];
export const entitlementPlanOf = (plan: Plan): "pro" | "lifetime" | "agency" =>
  plan === "lifetime" ? "lifetime" : plan.startsWith("agency") ? "agency" : "pro";
export const planAmountCents = (plan: Plan): number =>
  plan === "pro" ? config.prices.proMonthly * 100
  : plan === "pro_annual" ? config.prices.proAnnual * 100
  : plan === "agency" ? config.prices.agencyMonthly * 100
  : plan === "agency_annual" ? config.prices.agencyAnnual * 100
  : config.prices.lifetimeAfterFounding * 100;
export type CheckoutResult =
  | { ok: true; url: string; provider: string }
  | { ok: false; checkoutEnabled: false; message: string };

/** Every plan charges its own product on the backup providers
 *  (v0.6.0 QA: Agency/annual charged Pro monthly). A missing
 *  mapping returns "" and checkout refuses that plan plainly. */
export function providerProductId(
  provider: string, plan: Plan, reservedNumber: number | null = null,
): string {
  if (provider === "creem")
    return plan === "pro" ? config.creemProductPro
      : plan === "pro_annual" ? config.creemProductProAnnual
      : plan === "agency" ? config.creemProductAgency
      : plan === "agency_annual" ? config.creemProductAgencyAnnual
      : reservedNumber ? config.creemProductLifetimeFounding || config.creemProductLifetime
      : config.creemProductLifetime;
  if (provider === "polar")
    return plan === "pro" ? config.polarProductPro
      : plan === "pro_annual" ? config.polarProductProAnnual
      : plan === "agency" ? config.polarProductAgency
      : plan === "agency_annual" ? config.polarProductAgencyAnnual
      : reservedNumber ? config.polarProductLifetimeFounding || config.polarProductLifetime
      : config.polarProductLifetime;
  return "";
}

const paddleBase = (): string =>
  config.paddleEnv === "live" ? "https://api.paddle.com" : "https://sandbox-api.paddle.com";

/** Lifetime price id depends on the founding counter: $150 for the first
 *  500 completed payments, $299 after. The counter moves only on webhook. */
export async function lifetimePriceId(db: Db): Promise<string> {
  const taken = await foundingTaken(db);
  return taken < config.foundingCap ? config.paddlePriceLifetimeFounding : config.paddlePriceLifetime;
}

/** How long a founding reservation holds the $150 price while the buyer
 *  completes provider checkout. After this the place is released. */
export const FOUNDING_RESERVATION_MS = 2 * 3600_000;

/** Release founding reservations whose checkout window has passed.
 *  The status transition is atomic per order (a webhook paying at the
 *  same moment wins or loses exactly once), and the counter is
 *  decremented by exactly the number of orders transitioned. */
export async function expireStaleReservations(db: Db): Promise<number> {
  const stale = await db.query(
    `UPDATE orders SET status = 'expired', updated_at = ?
     WHERE status = 'pending' AND founding_number IS NOT NULL
       AND reserved_until IS NOT NULL AND reserved_until < ?
     RETURNING id`,
    [nowMs(), nowMs()],
  );
  if (stale.length)
    await db.query(
      "UPDATE founding_counter SET reserved = CASE WHEN reserved >= ? THEN reserved - ? ELSE 0 END WHERE id = 1",
      [stale.length, stale.length],
    );
  /* Abandoned non-founding pending orders also expire, so a stale
     $299 order cannot lock a buyer out of a freed founding place. */
  await db.query(
    "UPDATE orders SET status = 'expired', updated_at = ? WHERE status = 'pending' AND founding_number IS NULL AND created_at < ?",
    [nowMs(), nowMs() - FOUNDING_RESERVATION_MS],
  ).catch(() => []);
  return stale.length;
}

export async function startCheckout(db: Db, userId: string, email: string, plan: Plan): Promise<CheckoutResult> {
  const gate = checkoutConfigured();
  if (!gate.ready) return { ok: false, checkoutEnabled: false, message: gate.reason };
  const current = await getEntitlement(db, userId);
  if (current.plan === "lifetime" && current.status === "active")
    return { ok: false, checkoutEnabled: false, message: "You already have Lifetime. There is nothing to buy and Lifetime cannot be downgraded to Pro." };
  await expireStaleReservations(db).catch(() => 0);
  /* FC-35: the founding price is decided by an atomic reservation, not
     by reading the counter and hoping. Exactly cap buyers can hold or
     pay for a founding place; everyone after gets the $299 price, even
     under concurrent checkout starts. One pending order per user+plan
     (unique partial index) stops one account reserving many places. */
  let orderId: string = randomUUID();
  let reservedNumber: number | null = null;
  let createdOrder = false;
  let amountCents = planAmountCents(plan);
  const existing = await db.one(
    "SELECT id, amount_cents, founding_number FROM orders WHERE user_id = ? AND plan = ? AND status = 'pending'",
    [userId, plan],
  );
  if (existing) {
    orderId = String(existing.id);
    amountCents = Number(existing.amount_cents);
    reservedNumber = existing.founding_number == null ? null : Number(existing.founding_number);
    if (reservedNumber)
      await db.query("UPDATE orders SET reserved_until = ?, updated_at = ? WHERE id = ? AND status = 'pending'",
        [nowMs() + FOUNDING_RESERVATION_MS, nowMs(), orderId]);
  } else {
    try {
      await db.query(
        "INSERT INTO orders (id, user_id, tenant_id, plan, amount_cents, currency, status, provider, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'USD', 'pending', ?, ?, ?)",
        [orderId, userId, `ten_${userId}`, plan, amountCents, config.paymentProvider, nowMs(), nowMs()],
      );
      createdOrder = true;
    } catch {
      /* Concurrent start for the same account won the unique index:
         reuse its pending order instead of reserving a second place. */
      const raced = await db.one(
        "SELECT id, amount_cents, founding_number FROM orders WHERE user_id = ? AND plan = ? AND status = 'pending'",
        [userId, plan],
      );
      if (!raced) return { ok: false, checkoutEnabled: false, message: "Checkout could not be started. No payment was taken." };
      orderId = String(raced.id);
      amountCents = Number(raced.amount_cents);
      reservedNumber = raced.founding_number == null ? null : Number(raced.founding_number);
    }
    if (plan === "lifetime" && createdOrder) {
      /* Only the call that created the order reserves. (A reused order
         already carries its reservation and price.) */
      {
        reservedNumber = await reserveFounding(db);
        amountCents = reservedNumber
          ? config.prices.lifetimeFounding * 100
          : config.prices.lifetimeAfterFounding * 100;
        await db.query(
          "UPDATE orders SET amount_cents = ?, founding_number = ?, reserved_until = ?, updated_at = ? WHERE id = ?",
          [amountCents, reservedNumber, reservedNumber ? nowMs() + FOUNDING_RESERVATION_MS : null, nowMs(), orderId],
        );
      }
    }
  }
  const failStart = async (message: string): Promise<CheckoutResult> => {
    if (!createdOrder) {
      // Reused pending order: an earlier checkout URL may still be
      // payable. A failed re-start must not fail the order or release
      // its founding reservation.
      return { ok: false, checkoutEnabled: false, message };
    }
    /* Provider never took payment: release the founding reservation so
       the place returns to the pool immediately. */
    const released = await db.query(
      "UPDATE orders SET status = 'failed', updated_at = ? WHERE id = ? AND status = 'pending' AND founding_number IS NOT NULL RETURNING id",
      [nowMs(), orderId],
    );
    if (released.length) await releaseFoundingReservation(db);
    else await db.query("UPDATE orders SET status = 'failed', updated_at = ? WHERE id = ? AND status = 'pending'", [nowMs(), orderId]);
    return { ok: false, checkoutEnabled: false, message };
  };
  try {
    if (config.paymentProvider === "paddle") {
      const priceId = plan === "pro" ? config.paddlePricePro
        : plan === "pro_annual" ? config.paddlePriceProAnnual
        : plan === "agency" ? config.paddlePriceAgency
        : plan === "agency_annual" ? config.paddlePriceAgencyAnnual
        : reservedNumber ? config.paddlePriceLifetimeFounding : config.paddlePriceLifetime;
      if (!priceId) return failStart("Checkout is not configured yet. No payment was taken.");
      const res = await fetch(`${paddleBase()}/transactions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${config.paddleApiKey}` },
        body: JSON.stringify({
          items: [{ price_id: priceId, quantity: 1 }],
          customer: { email },
          custom_data: { user_id: userId, plan, order_id: orderId },
          checkout: { url: config.siteUrl ? `${config.siteUrl}/pricing?checkout=return` : undefined },
        }),
        signal: AbortSignal.timeout(15000),
      });
      const data = (await res.json().catch(() => ({}))) as { data?: { checkout?: { url?: string } } };
      const url = data.data?.checkout?.url;
      if (!res.ok || !url) return failStart("Checkout could not be started. No payment was taken.");
      return { ok: true, url, provider: "paddle" };
    }
    if (config.paymentProvider === "creem") {
      const productId = providerProductId("creem", plan, reservedNumber);
      if (!productId) return failStart("That plan is not sold through this payment provider yet. No payment was taken.");
      const res = await fetch("https://api.creem.io/v1/checkouts", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": config.creemApiKey },
        body: JSON.stringify({ product_id: productId, customer: { email }, metadata: { user_id: userId, plan, order_id: orderId } }),
        signal: AbortSignal.timeout(15000),
      });
      const data = (await res.json().catch(() => ({}))) as { checkout_url?: string };
      if (!res.ok || !data.checkout_url) return failStart("Checkout could not be started. No payment was taken.");
      return { ok: true, url: data.checkout_url, provider: "creem" };
    }
    if (config.paymentProvider === "polar") {
      const productId = providerProductId("polar", plan, reservedNumber);
      if (!productId) return failStart("That plan is not sold through this payment provider yet. No payment was taken.");
      const res = await fetch("https://api.polar.sh/v1/checkouts/", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${config.polarAccessToken}` },
        body: JSON.stringify({ products: [productId], customer_email: email, metadata: { user_id: userId, plan, order_id: orderId } }),
        signal: AbortSignal.timeout(15000),
      });
      const data = (await res.json().catch(() => ({}))) as { url?: string };
      if (!res.ok || !data.url) return failStart("Checkout could not be started. No payment was taken.");
      return { ok: true, url: data.url, provider: "polar" };
    }
  } catch {
    return failStart("Checkout could not be started. No payment was taken.");
  }
  return failStart("Checkout is not open yet. Join the founding list and we will email you before launch.");
}

function hmacHex(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}
function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Paddle signature: header `ts=<unix>;h1=<hmac>` over `${ts}:${rawBody}`.
 *  Rejects stale timestamps (5 minute tolerance) against replay. */
export function verifyPaddleSignature(raw: string, header: string, secret: string, nowSec = Math.floor(Date.now() / 1000)): boolean {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(header.split(";").map((p) => {
    const i = p.indexOf("=");
    return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
  }));
  const ts = Number(parts.ts ?? 0);
  if (!ts || Math.abs(nowSec - ts) > 300) return false;
  return safeEqual(parts.h1 ?? "", hmacHex(secret, `${parts.ts}:${raw}`));
}

export function verifyHmacSignature(raw: string, signature: string, secret: string): boolean {
  if (!secret || !signature) return false;
  return safeEqual(signature.replace(/^sha256=/, ""), hmacHex(secret, raw));
}

/** Polar Standard Webhooks verification (v0.6.1 QA: every genuine
    Polar webhook was rejected). Signature is base64 HMAC-SHA256 of
    `{webhook-id}.{webhook-timestamp}.{body}` in a `v1,<sig>` header.
    Two key formats exist in Polar's docs: current secrets are
    `whsec_<base64>` and the key is the decoded bytes; older secrets
    use the UTF-8 bytes of the full `whsec_...` string. Both are
    tried, plus a plain secret as UTF-8. Timestamp tolerance 5 min. */
export function verifyPolarSignature(
  raw: string, headers: Headers, secret: string,
  nowSec = Math.floor(Date.now() / 1000),
): boolean {
  if (!secret) return false;
  const id = headers.get("webhook-id") ?? "";
  const ts = headers.get("webhook-timestamp") ?? "";
  const signature = headers.get("webhook-signature") ?? "";
  if (!id || !ts || !signature) return false;
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > 300) return false;
  const signed = `${id}.${ts}.${raw}`;
  const keys: Buffer[] = [Buffer.from(secret, "utf8")];
  if (secret.startsWith("whsec_")) {
    try { keys.push(Buffer.from(secret.slice("whsec_".length), "base64")); } catch { /* keep utf8 key */ }
  }
  const candidates = signature.split(/\s+/).map((part) =>
    part.startsWith("v1,") ? part.slice(3) : part).filter(Boolean);
  return keys.some((key) => {
    const expected = createHmac("sha256", key).update(signed).digest("base64");
    return candidates.some((candidate) => safeEqual(candidate, expected));
  });
}

/* --- Payment amount verification (v0.6.1 QA) ---
   custom_data/metadata is buyer-influenced: a $15 price must never
   grant Lifetime or Agency because the payload says so. Before an
   order is marked paid, the price/product id, the amount and the
   currency in the signed payload must match the order row (or the
   plan's canonical price on the staging legacy path). */
export function paddlePriceIdFor(plan: Plan, amountCents: number | null): string {
  if (plan === "pro") return config.paddlePricePro;
  if (plan === "pro_annual") return config.paddlePriceProAnnual;
  if (plan === "agency") return config.paddlePriceAgency;
  if (plan === "agency_annual") return config.paddlePriceAgencyAnnual;
  return amountCents !== null && amountCents >= config.prices.lifetimeAfterFounding * 100
    ? config.paddlePriceLifetime : config.paddlePriceLifetimeFounding;
}
type OrderRow = { id: string; userId: string; plan: string; amountCents: number;
                  currency: string; status: string };
async function loadOrder(db: Db, orderId: string | null): Promise<OrderRow | null> {
  if (!orderId) return null;
  const row = await db.one(
    "SELECT id, user_id, plan, amount_cents, currency, status FROM orders WHERE id = ?",
    [orderId]).catch(() => null);
  return row ? { id: String(row.id), userId: String(row.user_id), plan: String(row.plan),
    amountCents: Number(row.amount_cents), currency: String(row.currency ?? "USD"),
    status: String(row.status) } : null;
}
const centsOf = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? Math.round(n) : null;
};
/** Returns a plain mismatch reason, or null when the Paddle payment
    really is the price, total and currency of the order. The amount
    compared is the subtotal (price before tax), so tax added by the
    merchant of record never breaks a genuine payment. */
export function paddlePaymentProblem(
  data: Record<string, unknown>, plan: Plan, order: OrderRow | null,
): string | null {
  const items = Array.isArray(data.items) ? data.items : [];
  const priceIds = items.map((item) => {
    const price = asRecord(asRecord(item).price);
    return asStr(price.id) ?? asStr(asRecord(item).price_id);
  }).filter(Boolean) as string[];
  if (!priceIds.length) return "Payment carries no price id to verify.";
  const expectedCents = order ? order.amountCents : null;
  const expectedPrice = paddlePriceIdFor(plan, expectedCents);
  const lifetimePrices = [config.paddlePriceLifetimeFounding, config.paddlePriceLifetime];
  const priceOk = plan === "lifetime" && !order
    ? priceIds.some((id) => lifetimePrices.includes(id))
    : priceIds.includes(expectedPrice);
  if (!priceOk)
    return `Price id ${priceIds.join(",")} does not match the ${plan} price on the order.`;
  const details = asRecord(data.details);
  const totals = asRecord(details.totals);
  let subtotal = centsOf(totals.subtotal);
  if (subtotal === null) {
    let sum = 0; let seen = false;
    for (const item of items) {
      const rec = asRecord(item);
      const itemTotals = asRecord(rec.totals);
      const unit = asRecord(asRecord(rec.price).unit_price);
      const qty = typeof rec.quantity === "number" ? rec.quantity : 1;
      const line = centsOf(itemTotals.subtotal) ??
        (centsOf(unit.amount) !== null ? centsOf(unit.amount)! * qty : null);
      if (line !== null) { sum += line; seen = true; }
    }
    subtotal = seen ? sum : centsOf(totals.total) ?? centsOf(totals.grand_total);
  }
  if (subtotal === null) return "Payment carries no total to verify.";
  const canonical = plan === "lifetime"
    ? (priceIds.includes(config.paddlePriceLifetime)
        ? config.prices.lifetimeAfterFounding * 100
        : config.prices.lifetimeFounding * 100)
    : planAmountCents(plan);
  const want = expectedCents ?? canonical;
  if (subtotal !== want)
    return `Payment subtotal ${subtotal} does not match the order amount ${want}.`;
  const currency = (asStr(data.currency_code) ?? asStr(totals.currency_code) ?? "")
    .toUpperCase();
  const wantCurrency = (order?.currency ?? "USD").toUpperCase();
  if (!currency || currency !== wantCurrency)
    return `Payment currency ${currency || "(missing)"} does not match ${wantCurrency}.`;
  return null;
}
/** Same check for Creem/Polar: product id, amount and currency must
    match the order. */
export function productPaymentProblem(
  provider: string, plan: Plan, productId: string | null,
  amountCents: number | null, currency: string | null, order: OrderRow | null,
): string | null {
  if (!productId) return "Payment carries no product id to verify.";
  const expected = providerProductId(provider, plan,
    order && plan === "lifetime" &&
      order.amountCents <= config.prices.lifetimeFounding * 100 ? 1 : null);
  const lifetimeProducts = [providerProductId(provider, "lifetime", 1),
    providerProductId(provider, "lifetime", null)].filter(Boolean);
  const productOk = plan === "lifetime" && !order
    ? lifetimeProducts.includes(productId) : productId === expected;
  if (!productOk)
    return `Product ${productId} does not match the ${plan} product on the order.`;
  if (amountCents === null) return "Payment carries no amount to verify.";
  const canonical = plan === "lifetime"
    ? (productId === providerProductId(provider, "lifetime", null) &&
       productId !== providerProductId(provider, "lifetime", 1)
        ? config.prices.lifetimeAfterFounding * 100
        : config.prices.lifetimeFounding * 100)
    : planAmountCents(plan);
  const want = order ? order.amountCents : canonical;
  if (amountCents !== want)
    return `Payment amount ${amountCents} does not match the order amount ${want}.`;
  const wantCurrency = (order?.currency ?? "USD").toUpperCase();
  if (!currency || currency.toUpperCase() !== wantCurrency)
    return `Payment currency ${currency ?? "(missing)"} does not match ${wantCurrency}.`;
  return null;
}

/** Record one refund adjustment in the ledger and revoke only when
    approved refunds for the transaction sum to the full order
    amount (v0.6.1 QA: two 50% refunds never removed access, and a
    manually approved refund arrived as adjustment.updated). The
    ledger is keyed by adjustment id, so pending -> approved and
    redeliveries count exactly once. */
export async function recordRefund(
  db: Db,
  input: { provider: string; adjustmentId: string; userId: string;
           orderId: string | null; transactionId: string | null;
           subscriptionId: string | null; amountCents: number;
           currency: string; approved: boolean },
): Promise<{ full: boolean; refundedCents: number; orderCents: number }> {
  /* Find the order this refund belongs to: by transaction first
     (refunds often carry no metadata), then order id, then the
     subscription's order, then the latest paid order. */
  let order = input.orderId ? await loadOrder(db, input.orderId) : null;
  if (!order && input.transactionId) {
    const row = await db.one(
      "SELECT id FROM orders WHERE provider = ? AND provider_transaction_id = ?",
      [input.provider, input.transactionId]).catch(() => null);
    if (row) order = await loadOrder(db, String(row.id));
  }
  if (!order && input.subscriptionId) {
    const record = await findSubscription(db, input.provider, input.subscriptionId);
    if (record?.orderId) order = await loadOrder(db, record.orderId);
  }
  if (!order) {
    const row = await db.one(
      "SELECT id FROM orders WHERE user_id = ? AND status = 'paid' ORDER BY created_at DESC LIMIT 1",
      [input.userId]).catch(() => null);
    if (row) order = await loadOrder(db, String(row.id));
  }
  const orderCents = order?.amountCents ?? 0;
  const amount = input.amountCents > 0 ? input.amountCents : orderCents;
  await db.query(
    `INSERT INTO refund_ledger
       (id, provider, adjustment_id, user_id, order_id, provider_transaction_id,
        provider_subscription_id, amount_cents, currency, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(provider, adjustment_id) DO UPDATE SET
       status = excluded.status, amount_cents = excluded.amount_cents,
       order_id = COALESCE(excluded.order_id, refund_ledger.order_id),
       provider_transaction_id = COALESCE(excluded.provider_transaction_id, refund_ledger.provider_transaction_id),
       provider_subscription_id = COALESCE(excluded.provider_subscription_id, refund_ledger.provider_subscription_id),
       updated_at = excluded.updated_at`,
    [randomUUID(), input.provider, input.adjustmentId, input.userId,
     order?.id ?? input.orderId, input.transactionId, input.subscriptionId,
     amount, input.currency, input.approved ? "approved" : "pending",
     nowMs(), nowMs()]).catch(() => []);
  if (!input.approved) return { full: false, refundedCents: 0, orderCents };
  const sumRow = input.transactionId
    ? await db.one(
        `SELECT COALESCE(SUM(amount_cents), 0) AS n FROM refund_ledger
         WHERE provider = ? AND provider_transaction_id = ? AND status = 'approved'`,
        [input.provider, input.transactionId]).catch(() => null)
    : await db.one(
        `SELECT COALESCE(SUM(amount_cents), 0) AS n FROM refund_ledger
         WHERE provider = ? AND order_id = ? AND status = 'approved'`,
        [input.provider, order?.id ?? ""]).catch(() => null);
  const refundedCents = Number(sumRow?.n ?? amount);
  const full = orderCents > 0 && refundedCents >= orderCents;
  if (full) {
    /* Revoke the matching record only: the subscription on the
       refund, else the Lifetime record keyed by transaction. */
    let target = input.subscriptionId;
    if (!target && input.transactionId) {
      const lifetime = await findSubscription(db, input.provider, `txn:${input.transactionId}`);
      if (lifetime) target = lifetime.subscriptionId;
    }
    await revokeEntitlement(db, input.userId, "refunded", null, target, input.provider);
  }
  return { full, refundedCents, orderCents };
}

type OrderVerdict =
  | { ok: true; reservedNumber: number | null; foundingNumber: number | null;
      alreadyPaid: boolean; granted: boolean }
  | { ok: false };

/** FC-36 + FC-37: a completed payment must match a real pending order
 *  for this user and plan. Missing order id is rejected unless the
 *  explicit staging legacy flag is on (never production, never live).
 *  The pending->paid transition is one atomic UPDATE, so concurrent
 *  deliveries of the same payment grant exactly once; a second
 *  delivery sees alreadyPaid and changes nothing. */
async function verifyOrder(db: Db, orderId: string | null, userId: string, plan: Plan): Promise<OrderVerdict> {
  if (!orderId) {
    if (!legacyWebhookOrdersAllowed()) return { ok: false };
    return { ok: true, reservedNumber: null, foundingNumber: null, alreadyPaid: false, granted: false };
  }
  await expireStaleReservations(db).catch(() => 0);
  const paid = await db.query(
    `UPDATE orders SET status = 'paid', updated_at = ?
     WHERE id = ? AND user_id = ? AND plan = ? AND status IN ('pending', 'expired')
     RETURNING founding_number, reserved_until`,
    [nowMs(), orderId, userId, plan],
  );
  if (paid[0]) {
    const founding = paid[0].founding_number == null ? null : Number(paid[0].founding_number);
    const held = founding !== null && paid[0].reserved_until != null && Number(paid[0].reserved_until) > nowMs();
    return { ok: true, reservedNumber: held ? founding : null, foundingNumber: founding,
      alreadyPaid: false, granted: false };
  }
  const existing = await db.one(
    "SELECT user_id, plan, status, founding_number, reserved_until, granted_at FROM orders WHERE id = ?",
    [orderId]).catch(async () =>
      db.one("SELECT user_id, plan, status, founding_number, reserved_until FROM orders WHERE id = ?", [orderId]));
  if (existing && String(existing.user_id) === userId && String(existing.plan) === plan && existing.status === "paid") {
    const founding = existing.founding_number == null ? null : Number(existing.founding_number);
    const held = founding !== null && existing.reserved_until != null && Number(existing.reserved_until) > nowMs();
    return { ok: true, reservedNumber: held ? founding : null, foundingNumber: founding,
      alreadyPaid: true, granted: Boolean(existing.granted_at) };
  }
  return { ok: false };
}

/** Grant access for a paid order, retry-safe (v0.6.0 QA: the order
 *  was marked paid, the grant failed once, and the provider retry
 *  answered "duplicate" while the buyer stayed free forever).
 *  The founding settlement is claimed atomically on the order row
 *  before the counter moves, so a retry after a partial failure
 *  keeps the same founding number and never double-counts. The
 *  caller marks the webhook retryable on any throw, and a retry
 *  for a paid-but-ungranted order grants again instead of
 *  answering duplicate. */
export async function grantPaidOrder(
  db: Db,
  input: { orderId: string | null; userId: string; plan: Plan; provider: string;
           customerId: string | null; subscriptionId: string | null;
           periodEnd: number | null; reservedNumber: number | null;
           foundingNumber: number | null; transactionId?: string | null;
           priceId?: string | null },
): Promise<void> {
  let founding: { reservedNumber: number | null; settledNumber?: number | null } =
    { reservedNumber: input.reservedNumber };
  if (input.orderId && input.foundingNumber) {
    const order = await db.one(
      "SELECT founding_settled FROM orders WHERE id = ?", [input.orderId]).catch(() => null);
    if (order && Number(order.founding_settled ?? 0) === 1) {
      founding = { reservedNumber: null, settledNumber: input.foundingNumber };
    } else if (input.reservedNumber) {
      const claimed = await db.query(
        `UPDATE orders SET founding_settled = 1
         WHERE id = ? AND founding_number IS NOT NULL AND founding_settled = 0
         RETURNING founding_number`,
        [input.orderId]).catch(() => []);
      if (!claimed.length)
        founding = { reservedNumber: null, settledNumber: input.foundingNumber };
    }
  }
  await grantEntitlement(db, input.userId, entitlementPlanOf(input.plan), input.provider,
    input.customerId, input.plan === "lifetime" ? null : input.subscriptionId,
    input.periodEnd, founding,
    { checkoutPlan: input.plan, orderId: input.orderId,
      transactionId: input.transactionId ?? null });
  if (input.orderId)
    await db.query(
      `UPDATE orders SET provider_transaction_id = COALESCE(?, provider_transaction_id),
         provider_customer_id = COALESCE(?, provider_customer_id),
         provider_subscription_id = COALESCE(?, provider_subscription_id),
         provider_price_id = COALESCE(?, provider_price_id)
       WHERE id = ?`,
      [input.transactionId ?? null, input.customerId, input.subscriptionId,
       input.priceId ?? null, input.orderId]).catch(() => []);
  if (input.orderId)
    await db.query(
      "UPDATE orders SET granted_at = ? WHERE id = ? AND granted_at IS NULL",
      [nowMs(), input.orderId]).catch(() => []);
}

type WebhookOutcome = { status: number; body: Record<string, unknown> };

type EventClaim = "claimed" | "duplicate" | "in-progress";

/** FC-37: claim a webhook event with one atomic insert on the
 *  (provider, event_id) primary key. Concurrent duplicate deliveries
 *  cannot both claim: one processes, the rest see duplicate (already
 *  processed) or in-progress (ask the provider to retry). A claim left
 *  in 'processing' by a crashed handler can be reclaimed after
 *  5 minutes, again with one conditional UPDATE. */
async function claimEvent(
  db: Db, provider: string, eventId: string, type: string, raw: string,
  occurredAt: number | null = null,
): Promise<EventClaim> {
  const inserted = await db.query(
    `INSERT INTO webhook_events
       (provider, event_id, type, payload_hash, processed_at, status, state,
        attempts, occurred_at, received_at, verified_at)
     VALUES (?, ?, ?, ?, ?, 'processing', 'processing', 1, ?, ?, ?)
     ON CONFLICT(provider, event_id) DO NOTHING RETURNING event_id`,
    [provider, eventId, type, hmacHex("flowcheck", raw), nowMs(), occurredAt, nowMs(), nowMs()],
  );
  if (inserted.length) return "claimed";
  const row = await db.one(
    "SELECT status, state, processed_at, next_retry_at FROM webhook_events WHERE provider = ? AND event_id = ?",
    [provider, eventId],
  );
  if (!row || row.status === "processed" || row.state === "applied") return "duplicate";
  const reclaimable =
    (row.state === "failed_retryable" && (!row.next_retry_at || num(row.next_retry_at) <= nowMs())) ||
    (row.status === "processing" && num(row.processed_at) < nowMs() - 5 * 60_000);
  if (!reclaimable) return "in-progress";
  const reclaimed = await db.query(
    `UPDATE webhook_events
     SET status = 'processing', state = 'processing', processed_at = ?,
         attempts = attempts + 1, next_retry_at = NULL
     WHERE provider = ? AND event_id = ?
       AND (state = 'failed_retryable' OR (status = 'processing' AND processed_at < ?))
     RETURNING event_id`,
    [nowMs(), provider, eventId, nowMs() - 5 * 60_000],
  );
  return reclaimed.length ? "claimed" : "in-progress";
}
const num = (v: unknown): number => (typeof v === "number" ? v : Number(v ?? 0));
/** Unknown account/plan/order stays durable and retryable. It is
    never deleted and never marked applied, so provider retries and
    reconciliation can converge it later. */
async function markEventRetryable(
  db: Db, provider: string, eventId: string, reason: string, delayMs = 60_000,
): Promise<void> {
  await db.query(
    `UPDATE webhook_events SET status = 'retryable', state = 'failed_retryable',
       last_error = ?, next_retry_at = ?, processed_at = ?
     WHERE provider = ? AND event_id = ?`,
    [reason.slice(0, 500), nowMs() + delayMs, nowMs(), provider, eventId]);
  await sendAlert("webhook_retryable", { provider, eventId, reason });
}
async function unclaimEvent(db: Db, provider: string, eventId: string): Promise<void> {
  await markEventRetryable(db, provider, eventId, "Unknown account, plan or order; awaiting retry/reconciliation.");
}
async function markEventProcessed(db: Db, provider: string, eventId: string): Promise<void> {
  await db.query(
    `UPDATE webhook_events SET status = 'processed', state = 'applied',
       applied_at = ?, processed_at = ?, last_error = NULL, next_retry_at = NULL
     WHERE provider = ? AND event_id = ?`,
    [nowMs(), nowMs(), provider, eventId]);
}
async function eventIsStale(db: Db, userId: string, occurredAt: number | null): Promise<boolean> {
  if (!occurredAt) return false;
  const row = await db.one("SELECT provider_event_at FROM entitlements WHERE user_id = ?", [userId])
    .catch(() => null);
  return Boolean(row?.provider_event_at && num(row.provider_event_at) > occurredAt);
}
async function stampProviderEvent(db: Db, userId: string, occurredAt: number | null): Promise<void> {
  if (!occurredAt) return;
  await db.query(
    `UPDATE entitlements SET provider_event_at = CASE
       WHEN provider_event_at IS NULL OR provider_event_at < ? THEN ? ELSE provider_event_at END
     WHERE user_id = ?`,
    [occurredAt, occurredAt, userId]).catch(() => []);
}

/** Reconciliation report: paid-but-locked, entitled-without-order and
    retryable webhook events. Operators alert on any non-zero count. */
export async function reconcileBilling(db: Db) {
  const count = async (sql: string): Promise<number> =>
    num((await db.one(sql).catch(() => null))?.n);
  const report = {
    paidOrdersWithoutEntitlement: await count(
      `SELECT COUNT(*) AS n FROM orders o LEFT JOIN entitlements e ON e.user_id = o.user_id
       WHERE o.status = 'paid' AND (e.user_id IS NULL OR e.plan = 'free')`),
    entitledWithoutPaidOrder: await count(
      `SELECT COUNT(*) AS n FROM entitlements e
       WHERE e.plan IN ('pro','agency') AND e.status = 'active'
         AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.user_id = e.user_id AND o.status = 'paid')`),
    retryableEvents: await count(
      "SELECT COUNT(*) AS n FROM webhook_events WHERE state = 'failed_retryable'"),
    processingEvents: await count(
      "SELECT COUNT(*) AS n FROM webhook_events WHERE state = 'processing'"),
  };
  if (report.paidOrdersWithoutEntitlement || report.retryableEvents)
    await sendAlert("billing_reconciliation", { ...report });
  return report;
}

const asRecord = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" ? (v as Record<string, unknown>) : {};
const asStr = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const asTime = (v: unknown): number | null => {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
};

/** Handle a provider webhook end to end: verify signature, dedupe by
 *  event id, grant/revoke entitlement, move the founding counter only on
 *  a completed lifetime payment. Unknown event types are acknowledged. */
export async function handleWebhook(db: Db, provider: string, raw: string, headers: Headers): Promise<WebhookOutcome> {
  let event: Record<string, unknown>;
  try { event = asRecord(JSON.parse(raw)); } catch { return { status: 400, body: { ok: false, message: "Bad JSON." } }; }
  /* Marking processed happens only after the outcome is decided; a
     handler crash leaves the claim in 'processing' for reclaim/retry
     instead of silently swallowing the payment. */
  const finish = async (providerName: string, eventId: string, outcome: WebhookOutcome): Promise<WebhookOutcome> => {
    await markEventProcessed(db, providerName, eventId);
    return outcome;
  };

  if (provider === "paddle") {
    if (!verifyPaddleSignature(raw, headers.get("paddle-signature") ?? "", config.paddleWebhookSecret))
      return { status: 401, body: { ok: false, message: "Bad signature." } };
    const eventId = asStr(event.event_id);
    const type = asStr(event.event_type) ?? "";
    if (!eventId) return { status: 400, body: { ok: false, message: "Missing event id." } };
    const occurredAt = asTime(event.occurred_at) ?? asTime(asRecord(event.data).updated_at);
    const claim = await claimEvent(db, "paddle", eventId, type, raw, occurredAt);
    if (claim === "duplicate") return { status: 200, body: { ok: true, duplicate: true } };
    if (claim === "in-progress") return { status: 503, body: { ok: false, message: "Event is being processed. Retry shortly." } };
    const data = asRecord(event.data);
    const custom = asRecord(data.custom_data);
    const customerId = asStr(data.customer_id);
    const subscriptionId = asStr(data.subscription_id);
    const period = asRecord(data.current_billing_period);
    const periodEnd = asTime(period.ends_at) ?? asTime(data.next_billed_at);
    const transactionId = asStr(data.transaction_id) ??
      (type.startsWith("transaction.") ? asStr(data.id) : null);
    const userId = asStr(custom.user_id) ??
      (await findUserByProviderIds(db, customerId, subscriptionId)) ??
      (await findUserByTransactionId(db, "paddle", transactionId));
    if (!userId || !(await userExists(db, userId))) {
      await unclaimEvent(db, "paddle", eventId);
      return { status: 503, body: { ok: false, message: "Account not found yet. Retry shortly." } };
    }
    if (type !== "transaction.completed" && await eventIsStale(db, userId, occurredAt))
      return finish("paddle", eventId, { status: 200, body: { ok: true, ignored: "out-of-order event" } });
    if (type === "transaction.completed") {
      if (!(CHECKOUT_PLANS as string[]).includes(String(custom.plan))) {
        await unclaimEvent(db, "paddle", eventId);
        return { status: 503, body: { ok: false, message: "Plan not recognised yet. Retry shortly." } };
      }
      const plan = custom.plan as Plan;
      /* Verify price id + total + currency against the order before
         anything is marked paid (v0.6.1 QA: custom_data alone
         granted Lifetime for a $15 payment). A mismatch leaves the
         order pending so the genuine payment can still grant. */
      const orderRow = await loadOrder(db, asStr(custom.order_id));
      const problem = paddlePaymentProblem(data, plan, orderRow);
      if (problem) {
        await markEventRetryable(db, "paddle", eventId, `Payment verification failed: ${problem}`);
        await sendAlert("payment_verification_failed",
          { provider: "paddle", eventId, userId, problem });
        return { status: 503, body: { ok: false, message: "Payment could not be verified against the order. No access was granted; support has been alerted." } };
      }
      const verdict = await verifyOrder(db, asStr(custom.order_id), userId, plan);
      if (!verdict.ok) {
        await markEventRetryable(db, "paddle", eventId, "No matching order yet.");
        return { status: 503, body: { ok: false, message: "Order not found yet. Retry shortly." } };
      }
      if (verdict.alreadyPaid && verdict.granted)
        return finish("paddle", eventId, { status: 200, body: { ok: true, duplicate: true } });
      /* Paid but not granted (an earlier grant failed): grant now.
         A grant failure marks the event retryable immediately, so
         the provider retry converges instead of stranding a buyer. */
      try {
        await grantPaidOrder(db, {
          orderId: asStr(custom.order_id), userId, plan, provider: "paddle",
          customerId, subscriptionId, periodEnd, transactionId,
          priceId: paddlePriceIdFor(plan, orderRow?.amountCents ?? null),
          reservedNumber: verdict.reservedNumber, foundingNumber: verdict.foundingNumber,
        });
      } catch {
        await markEventRetryable(db, "paddle", eventId,
          "Order is paid but the access grant failed; retry must grant again.", 0);
        return { status: 503, body: { ok: false, message: "Payment recorded. Access grant will retry automatically." } };
      }
    } else if (type === "subscription.canceled") {
      await revokeEntitlement(db, userId, "canceled", periodEnd, subscriptionId, "paddle");
    } else if (type === "subscription.past_due" || type === "transaction.payment_failed") {
      /* Failed renewal payment: access continues to the paid period
         end (hasAccess enforces it), never beyond. */
      await revokeEntitlement(db, userId, "past_due", periodEnd, subscriptionId, "paddle");
    } else if (type === "subscription.created" || type === "subscription.activated" ||
               type === "subscription.updated" || type === "subscription.resumed") {
      /* Renewal / reactivation: restore active status and move the
         period end. Plan comes from checkout custom_data when
         present; otherwise keep the recorded plan. */
      const status = asStr(data.status) ?? "";
      if (status === "past_due") {
        await revokeEntitlement(db, userId, "past_due", periodEnd, subscriptionId, "paddle");
      } else if (status === "canceled") {
        await revokeEntitlement(db, userId, "canceled", periodEnd, subscriptionId, "paddle");
      } else if (status === "active" || status === "trialing" || type !== "subscription.updated") {
        const current = await getEntitlement(db, userId);
        const record = subscriptionId
          ? await findSubscription(db, "paddle", subscriptionId) : null;
        /* A refunded/disputed subscription is never restored by a
           subscription event, however fresh (v0.6.0 QA). Only a
           new completed payment grants access again. The guard is
           per subscription record, so another paid plan still works. */
        if (record?.status === "refunded" || record?.status === "disputed" ||
            (!record && (current.status === "refunded" || current.status === "disputed"))) {
          await recordAudit(db, "billing.subscription_restore_blocked",
            { userId, resource: eventId, detail: { provider: "paddle", type, status: current.status } })
            .catch(() => undefined);
        } else {
          const plan = (CHECKOUT_PLANS as string[]).includes(String(custom.plan))
            ? entitlementPlanOf(custom.plan as Plan)
            : current.plan !== "free" ? current.plan : null;
          if (plan) await grantEntitlement(db, userId, plan, "paddle", customerId, subscriptionId, periodEnd,
            { reservedNumber: null },
            { checkoutPlan: (CHECKOUT_PLANS as string[]).includes(String(custom.plan))
                ? String(custom.plan) : record?.plan });
        }
      }
    } else if ((type === "adjustment.created" || type === "adjustment.updated") &&
               data.action === "refund") {
      /* Manually approved refunds arrive as pending_approval on
         adjustment.created and approved on adjustment.updated
         (v0.6.1 QA). The ledger sums approved refunds per
         transaction: partial refunds keep access, the sum reaching
         the full amount revokes the matching subscription only. */
      const adjustmentStatus = String(data.status ?? "approved").toLowerCase();
      const totals = asRecord(data.totals);
      const refundCents = centsOf(totals.total) ?? centsOf(data.amount) ?? 0;
      const approved = adjustmentStatus === "approved";
      const result = await recordRefund(db, {
        provider: "paddle",
        adjustmentId: asStr(data.id) ?? eventId,
        userId, orderId: asStr(custom.order_id),
        transactionId, subscriptionId,
        amountCents: refundCents,
        currency: (asStr(data.currency_code) ?? "USD").toUpperCase(),
        approved,
      });
      if (!approved) {
        await recordAudit(db, "billing.refund_pending_no_revoke",
          { userId, resource: eventId, detail: { provider: "paddle", adjustmentStatus } })
          .catch(() => undefined);
      } else if (!result.full) {
        await recordAudit(db, "billing.refund_partial_no_revoke",
          { userId, resource: eventId,
            detail: { provider: "paddle", refundedCents: result.refundedCents, orderCents: result.orderCents } })
          .catch(() => undefined);
        await sendAlert("partial_refund",
          { provider: "paddle", eventId, userId, refundedCents: result.refundedCents, orderCents: result.orderCents });
      }
    } else if (/dispute|chargeback/.test(type) ||
               (type === "adjustment.created" && /dispute|chargeback/.test(String(data.action ?? "")))) {
      await revokeEntitlement(db, userId, "disputed", null, subscriptionId, "paddle");
      await sendAlert("payment_dispute", { provider: "paddle", eventId, userId });
    }
    await stampProviderEvent(db, userId, occurredAt);
    await recordAudit(db, "billing.webhook_applied", { userId, resource: eventId, detail: { provider: "paddle", type } }).catch(() => undefined);
    if (type === "transaction.completed") await recordMilestone(db, "paid_conversion", userId).catch(() => false);
    if (type === "subscription.canceled") await recordMilestone(db, "churned", userId).catch(() => false);
    return finish("paddle", eventId, { status: 200, body: { ok: true } });
  }

  if (provider === "creem" || provider === "polar") {
    /* Signature schemes differ: Creem is hex HMAC of the raw body;
       Polar is Standard Webhooks (v1,base64 over id.timestamp.body,
       event id in the webhook-id header). */
    if (provider === "creem") {
      if (!verifyHmacSignature(raw, headers.get("creem-signature") ?? "", config.creemWebhookSecret))
        return { status: 401, body: { ok: false, message: "Bad signature." } };
    } else if (!verifyPolarSignature(raw, headers, config.polarWebhookSecret)) {
      return { status: 401, body: { ok: false, message: "Bad signature." } };
    }
    const type = provider === "creem"
      ? asStr(event.eventType) ?? "" : asStr(event.type) ?? "";
    const eventId = provider === "polar"
      ? headers.get("webhook-id") : asStr(event.id) ?? asStr(event.event_id);
    if (!eventId) return { status: 400, body: { ok: false, message: "Missing event id." } };
    const data = asRecord(event.object ?? event.data);
    const occurredAt = (typeof event.created_at === "number" ? event.created_at : null) ??
      asTime(event.created_at) ?? asTime(data.created_at) ?? asTime(data.modified_at);
    const claim = await claimEvent(db, provider, eventId, type, raw, occurredAt);
    if (claim === "duplicate") return { status: 200, body: { ok: true, duplicate: true } };
    if (claim === "in-progress") return { status: 503, body: { ok: false, message: "Event is being processed. Retry shortly." } };

    /* Parse each provider's documented payload shape (v0.6.1 QA:
       Creem nests customer/subscription/product/order objects;
       Polar uses flat ids plus nested product/subscription). */
    const idOf = (v: unknown): string | null =>
      typeof v === "string" && v ? v : asStr(asRecord(v).id);
    const orderObj = asRecord(data.order);
    const productObj = asRecord(data.product);
    const subscriptionObj = asRecord(data.subscription);
    const checkoutObj = asRecord(data.checkout);
    const transactionObj = asRecord(data.transaction ?? data.last_transaction);
    const metadata = { ...asRecord(subscriptionObj.metadata),
      ...asRecord(checkoutObj.metadata), ...asRecord(data.metadata) };
    const customerId = idOf(data.customer) ?? asStr(data.customer_id) ??
      idOf(orderObj.customer) ?? idOf(subscriptionObj.customer) ??
      idOf(transactionObj.customer);
    const subscriptionId = idOf(data.subscription) ?? asStr(data.subscription_id) ??
      (type.startsWith("subscription.") ? asStr(data.id) : null) ??
      idOf(transactionObj.subscription);
    const productId = idOf(data.product) ?? asStr(data.product_id) ??
      idOf(orderObj.product) ?? idOf(subscriptionObj.product) ??
      asStr(subscriptionObj.product_id) ?? idOf(checkoutObj.product);
    const amountCents = centsOf(orderObj.amount) ?? centsOf(data.amount) ??
      centsOf(transactionObj.amount) ?? centsOf(productObj.price);
    const currency = asStr(orderObj.currency) ?? asStr(data.currency) ??
      asStr(transactionObj.currency) ?? asStr(productObj.currency);
    const periodEnd = asTime(subscriptionObj.current_period_end_date) ??
      asTime(subscriptionObj.current_period_end) ??
      asTime(data.current_period_end_date) ?? asTime(data.current_period_end) ??
      asTime(data.next_transaction_date) ??
      (typeof transactionObj.period_end === "number" ? transactionObj.period_end : null);
    const transactionId = idOf(data.transaction) ?? asStr(data.last_transaction_id) ??
      asStr(orderObj.transaction) ??
      (provider === "polar" && type === "order.paid" ? asStr(data.id) : null) ??
      asStr(data.order_id);
    const userId = asStr(metadata.user_id) ??
      (await findUserByProviderIds(db, customerId, subscriptionId)) ??
      (await findUserByTransactionId(db, provider, transactionId));
    if (!userId || !(await userExists(db, userId))) {
      await unclaimEvent(db, provider, eventId);
      return { status: 503, body: { ok: false, message: "Account not found yet. Retry shortly." } };
    }
    const isPaidEvent = provider === "creem"
      ? type === "checkout.completed" : type === "order.paid";
    const isRenewal = provider === "creem" && type === "subscription.paid";

    if (isPaidEvent || (isRenewal && !(await findSubscription(db, provider, subscriptionId ?? "")))) {
      if (!(CHECKOUT_PLANS as string[]).includes(String(metadata.plan))) {
        await unclaimEvent(db, provider, eventId);
        return { status: 503, body: { ok: false, message: "Plan not recognised yet. Retry shortly." } };
      }
      const plan = metadata.plan as Plan;
      const orderRow = await loadOrder(db, asStr(metadata.order_id));
      const problem = productPaymentProblem(
        provider, plan, productId, amountCents, currency, orderRow);
      if (problem) {
        await markEventRetryable(db, provider, eventId, `Payment verification failed: ${problem}`);
        await sendAlert("payment_verification_failed", { provider, eventId, userId, problem });
        return { status: 503, body: { ok: false, message: "Payment could not be verified against the order. No access was granted; support has been alerted." } };
      }
      const verdict = await verifyOrder(db, asStr(metadata.order_id), userId, plan);
      if (!verdict.ok) {
        await markEventRetryable(db, provider, eventId, "No matching order yet.");
        return { status: 503, body: { ok: false, message: "Order not found yet. Retry shortly." } };
      }
      if (verdict.alreadyPaid && verdict.granted)
        return finish(provider, eventId, { status: 200, body: { ok: true, duplicate: true } });
      try {
        await grantPaidOrder(db, {
          orderId: asStr(metadata.order_id), userId, plan, provider,
          customerId, subscriptionId, periodEnd, transactionId,
          priceId: productId,
          reservedNumber: verdict.reservedNumber, foundingNumber: verdict.foundingNumber,
        });
      } catch {
        await markEventRetryable(db, provider, eventId,
          "Order is paid but the access grant failed; retry must grant again.", 0);
        return { status: 503, body: { ok: false, message: "Payment recorded. Access grant will retry automatically." } };
      }
    } else if (isRenewal) {
      /* Creem subscription.paid: first payment and every renewal.
         The record already exists (checkout granted it), so this
         extends the paid period and restores active status, unless
         that subscription was refunded. */
      const record = subscriptionId
        ? await findSubscription(db, provider, subscriptionId) : null;
      if (record && record.status !== "refunded" && record.status !== "disputed") {
        const problem = productId && record.plan &&
          (CHECKOUT_PLANS as string[]).includes(record.plan)
          ? productPaymentProblem(provider, record.plan as Plan, productId,
              amountCents, currency,
              { id: record.orderId ?? "", userId, plan: record.plan,
                amountCents: planAmountCents(record.plan as Plan),
                currency: "USD", status: "paid" })
          : null;
        if (problem) {
          await markEventRetryable(db, provider, eventId, `Renewal verification failed: ${problem}`);
          await sendAlert("payment_verification_failed", { provider, eventId, userId, problem });
          return { status: 503, body: { ok: false, message: "Renewal could not be verified. Access was not extended; support has been alerted." } };
        }
        await upsertSubscription(db, {
          userId, provider, customerId, subscriptionId: record.subscriptionId,
          plan: record.plan, entitlementPlan: record.entitlementPlan,
          status: "active", currentPeriodEnd: periodEnd,
          orderId: record.orderId, transactionId,
        });
        await syncEntitlementFromSubscriptions(db, userId);
      }
    } else if (/subscription\.(canceled|cancelled|scheduled_cancel|expired|revoked)/.test(type)) {
      /* Cancel keeps access until the paid period end (grace);
         revoked/expired end access now. Matching id only. */
      const immediate = /revoked|expired/.test(type);
      if (immediate && subscriptionId)
        await db.query(
          `UPDATE subscriptions SET current_period_end = ?
           WHERE provider = ? AND provider_subscription_id = ?`,
          [nowMs(), provider, subscriptionId]).catch(() => []);
      await revokeEntitlement(db, userId, "canceled",
        immediate ? nowMs() : periodEnd, subscriptionId, provider);
    } else if (/subscription\.(past_due|paused)/.test(type) ||
               type === "order.payment_failed") {
      await revokeEntitlement(db, userId, "past_due", periodEnd, subscriptionId, provider);
    } else if (/subscription\.(active|created|updated|update|uncanceled|trialing|resumed)/.test(type)) {
      const record = subscriptionId
        ? await findSubscription(db, provider, subscriptionId) : null;
      const status = String(data.status ?? "").toLowerCase();
      if (record && record.status !== "refunded" && record.status !== "disputed") {
        if (status === "canceled" || status === "cancelled")
          await revokeEntitlement(db, userId, "canceled", periodEnd, subscriptionId, provider);
        else if (status === "past_due")
          await revokeEntitlement(db, userId, "past_due", periodEnd, subscriptionId, provider);
        else {
          await upsertSubscription(db, {
            userId, provider, customerId, subscriptionId: record.subscriptionId,
            plan: record.plan, entitlementPlan: record.entitlementPlan,
            status: "active", currentPeriodEnd: periodEnd,
            orderId: record.orderId, transactionId: record.transactionId,
          });
          await syncEntitlementFromSubscriptions(db, userId);
        }
      }
    } else if (/refund/.test(type)) {
      const refundStatus = String(data.status ?? "succeeded").toLowerCase();
      const approved = ["succeeded", "approved", "completed", "paid"].includes(refundStatus);
      const refundCents = centsOf(data.refund_amount) ?? centsOf(data.amount) ?? 0;
      const result = await recordRefund(db, {
        provider,
        adjustmentId: asStr(data.id) ?? eventId,
        userId, orderId: asStr(metadata.order_id),
        transactionId, subscriptionId,
        amountCents: refundCents,
        currency: (asStr(data.refund_currency) ?? currency ?? "USD").toUpperCase(),
        approved,
      });
      if (approved && !result.full) {
        await recordAudit(db, "billing.refund_partial_no_revoke",
          { userId, resource: eventId,
            detail: { provider, refundedCents: result.refundedCents, orderCents: result.orderCents } })
          .catch(() => undefined);
        await sendAlert("partial_refund",
          { provider, eventId, userId, refundedCents: result.refundedCents, orderCents: result.orderCents });
      }
    } else if (/dispute|chargeback/.test(type)) {
      await revokeEntitlement(db, userId, "disputed", null, subscriptionId, provider);
      await sendAlert("payment_dispute", { provider, eventId, userId });
    }
    await stampProviderEvent(db, userId, occurredAt);
    await recordAudit(db, "billing.webhook_applied", { userId, resource: eventId, detail: { provider, type } }).catch(() => undefined);
    if (isPaidEvent) await recordMilestone(db, "paid_conversion", userId).catch(() => false);
    return finish(provider, eventId, { status: 200, body: { ok: true } });
  }

  return { status: 404, body: { ok: false, message: "Unknown payment provider." } };
}

/** Cancel a renewing subscription before account deletion
 *  (v0.6.0 QA: deletion succeeded with active Pro and no provider
 *  cancel call, so billing could continue). Returns ok only when
 *  there is nothing renewing or the provider confirmed the cancel;
 *  the caller blocks deletion otherwise. fetchFn is injectable so
 *  tests use a fake provider, never a real account. */
export async function cancelSubscriptionForDeletion(
  db: Db, userId: string, fetchFn: typeof fetch = fetch,
): Promise<{ ok: boolean; needed: boolean; message: string }> {
  /* Every renewing subscription record must cancel, not just the
     one on the entitlement row (v0.6.1 QA: Pro bought before a
     Lifetime upgrade kept billing after deletion). Legacy accounts
     without records fall back to the entitlement subscription. */
  const records = await listSubscriptions(db, userId);
  type Target = { provider: string; subscriptionId: string; periodEnd: number | null };
  let targets: Target[] = records
    .filter((s) => s.entitlementPlan !== "lifetime" &&
      !s.subscriptionId.startsWith("txn:") && !s.subscriptionId.startsWith("lifetime:") &&
      (s.status === "active" || s.status === "trialing" || s.status === "past_due" ||
       (s.status === "canceled" && s.currentPeriodEnd !== null && s.currentPeriodEnd > nowMs())))
    .map((s) => ({ provider: s.provider, subscriptionId: s.subscriptionId,
                   periodEnd: s.currentPeriodEnd }));
  if (!records.length) {
    const row = await db.one(
      `SELECT plan, status, provider, provider_subscription_id, current_period_end
       FROM entitlements WHERE user_id = ?`, [userId]).catch(() => null);
    const plan = String(row?.plan ?? "free");
    const subscriptionId = row?.provider_subscription_id
      ? String(row.provider_subscription_id) : "";
    const periodEnd = row?.current_period_end ? Number(row.current_period_end) : null;
    if (row && plan !== "free" && plan !== "lifetime" && subscriptionId &&
        !(String(row.status) === "canceled" && (!periodEnd || periodEnd <= nowMs())))
      targets = [{ provider: String(row.provider ?? config.paymentProvider),
                   subscriptionId, periodEnd }];
  }
  if (!targets.length) return { ok: true, needed: false, message: "" };
  const blocked = (message: string) => ({ ok: false, needed: true, message });
  const failures: string[] = [];
  for (const target of targets) {
    const { provider, subscriptionId } = target;
    try {
      let res: Response;
      if (provider === "paddle") {
        if (!config.paddleApiKey) { failures.push(provider); continue; }
        res = await fetchFn(`${paddleBase()}/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${config.paddleApiKey}` },
          body: JSON.stringify({ effective_from: "immediately" }),
          signal: AbortSignal.timeout(15000),
        });
      } else if (provider === "creem") {
        if (!config.creemApiKey) { failures.push(provider); continue; }
        res = await fetchFn(`https://api.creem.io/v1/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-api-key": config.creemApiKey },
          body: JSON.stringify({}),
          signal: AbortSignal.timeout(15000),
        });
      } else if (provider === "polar") {
        if (!config.polarAccessToken) { failures.push(provider); continue; }
        res = await fetchFn(`https://api.polar.sh/v1/subscriptions/${encodeURIComponent(subscriptionId)}`, {
          method: "DELETE",
          headers: { authorization: `Bearer ${config.polarAccessToken}` },
          signal: AbortSignal.timeout(15000),
        });
      } else { failures.push(provider); continue; }
      if (!res.ok) { failures.push(provider); continue; }
    } catch { failures.push(provider); continue; }
    await revokeEntitlement(db, userId, "canceled", target.periodEnd,
      subscriptionId, provider).catch(() => undefined);
    await recordAudit(db, "billing.subscription_canceled_for_deletion",
      { userId, detail: { provider } }).catch(() => undefined);
  }
  if (failures.length)
    return blocked(
      "A subscription is still active and its cancellation could not be confirmed " +
      "with the payment provider, so the account was not deleted and billing was not " +
      "changed for it. Cancel in the customer portal first, then delete.");
  return { ok: true, needed: true,
    message: targets.length > 1
      ? "All subscriptions canceled with the payment provider."
      : "Subscription canceled with the payment provider." };
}

export function customerPortalUrl(): string | null {
  if (config.paymentProvider === "paddle" && config.paddlePortalUrl) return config.paddlePortalUrl;
  return null;
}
