// Stripe client + hard sandbox safety + runtime resolution of the meter and price (no hardcoded IDs).
import Stripe from "stripe";
import { METER_EVENT_NAME } from "./ledger.ts";
import { INVOICE_THRESHOLD_CENTS } from "../../shared/contract.ts";

export const PRICE_LOOKUP_KEY = "keeperset_export_usd_005";
/** Earlier sandbox price; subscriptions on it are moved to PRICE_LOOKUP_KEY by the setup script. */
export const LEGACY_PRICE_LOOKUP_KEYS = ["keeperset_export_usd_010"];
export const METER_DISPLAY_NAME = "KeeperSet exported photos";
export const PRODUCT_NAME = "KeeperSet: approved photo export";
export const WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.created",
  "invoice.finalized",
  "invoice.updated",
  "invoice.paid",
  "invoice.payment_failed",
] as const;

let client: Stripe | null = null;
let injected = false;
let refusedLogged = false;

/** Only sandbox/test keys are accepted. Live keys are refused outright. */
export function keyProblem(key = process.env.STRIPE_SECRET_KEY): string | null {
  if (!key) return "STRIPE_SECRET_KEY is not set";
  if (key.startsWith("sk_live_") || key.startsWith("rk_live_")) return "STRIPE_SECRET_KEY is a LIVE key; KeeperSet only runs against a Stripe sandbox";
  if (!key.startsWith("sk_test_") && !key.startsWith("rk_test_")) return "STRIPE_SECRET_KEY is not a recognised test-mode key";
  return null;
}

export function getStripe(): Stripe | null {
  if (client) return client;
  const problem = keyProblem();
  if (problem) {
    if (!refusedLogged) console.warn(`[billing] Stripe disabled: ${problem}`);
    refusedLogged = true;
    return null;
  }
  // SDK's pinned default API version (no apiVersion override).
  client = new Stripe(process.env.STRIPE_SECRET_KEY!, { maxNetworkRetries: 2, appInfo: { name: "KeeperSet" } });
  return client;
}

/** Tests only: inject a mocked client (skips key checks and the sandbox assertion). */
export function __setStripeForTests(mock: unknown) {
  client = mock as Stripe | null;
  injected = mock != null;
  sandboxCheck = null;
  resolved = null;
  portalConfig = null;
}

let sandboxCheck: Promise<void> | null = null;
/** On first use: prove the key is NOT live mode, and log the account so the operator can confirm it is the event sandbox. */
export function ensureSandbox(): Promise<void> {
  if (injected) return Promise.resolve();
  const stripe = getStripe();
  if (!stripe) return Promise.reject(new Error("stripe_not_configured"));
  if (!sandboxCheck) {
    sandboxCheck = (async () => {
      const balance = await stripe.balance.retrieve();
      if (balance.livemode !== false) throw new Error("Refusing to run billing: Stripe reports livemode=true");
      let name: string | null = null;
      let acctId = "unknown";
      try {
        const acct = await stripe.accounts.retrieve();
        acctId = acct.id;
        name = acct.settings?.dashboard?.display_name ?? null;
      } catch {
        /* restricted keys may not read the account; livemode check above is the hard gate */
      }
      console.log(`[billing] Stripe sandbox verified: account=${acctId} name=${JSON.stringify(name)} livemode=false`);
    })().catch((err) => {
      sandboxCheck = null;
      throw err;
    });
  }
  return sandboxCheck;
}

let resolved: { meterId: string; priceId: string } | null = null;
/** Find the meter (by event_name, active) and the price (by lookup_key). Created by scripts/stripe-setup.ts. */
export async function resolveCatalog(stripe: Stripe): Promise<{ meterId: string; priceId: string }> {
  if (resolved) return resolved;
  const meterId = await findMeterId(stripe);
  if (!meterId) throw new Error(`Stripe meter for event_name=${METER_EVENT_NAME} not found; run npm run stripe:setup`);
  const priceId = await findPriceId(stripe);
  if (!priceId) throw new Error(`Stripe price lookup_key=${PRICE_LOOKUP_KEY} not found; run npm run stripe:setup`);
  resolved = { meterId, priceId };
  return resolved;
}

export async function findMeterId(stripe: Stripe): Promise<string | null> {
  for await (const m of stripe.billing.meters.list({ status: "active", limit: 100 })) {
    if (m.event_name === METER_EVENT_NAME) return m.id;
  }
  return null;
}

export async function findPriceId(stripe: Stripe): Promise<string | null> {
  const prices = await stripe.prices.list({ lookup_keys: [PRICE_LOOKUP_KEY], active: true, limit: 1 });
  return prices.data[0]?.id ?? null;
}

// ---- Usage threshold bundling ----
// Checkout cannot set billing_thresholds, so it is applied once the subscription exists. With
// reset_billing_cycle_anchor=false Stripe issues a "subscription_threshold" invoice whenever unbilled usage
// reaches INVOICE_THRESHOLD_CENTS and the monthly cycle stays where it is.

/** Subscriptions that can still be invoiced. Canceled / expired ones are left alone. */
const LIVE_SUB_STATUSES = new Set<string>(["active", "trialing", "past_due"]);

export function hasInvoiceThreshold(sub: Pick<Stripe.Subscription, "billing_thresholds">): boolean {
  return sub.billing_thresholds?.amount_gte === INVOICE_THRESHOLD_CENTS;
}

/** Pure: should the app add the invoice threshold to this subscription? */
export function needsInvoiceThreshold(sub: Pick<Stripe.Subscription, "status" | "billing_thresholds">): boolean {
  return LIVE_SUB_STATUSES.has(sub.status) && !hasInvoiceThreshold(sub);
}

export const invoiceThresholdParams = (): Stripe.SubscriptionUpdateParams => ({
  billing_thresholds: { amount_gte: INVOICE_THRESHOLD_CENTS, reset_billing_cycle_anchor: false },
  proration_behavior: "none",
});

/**
 * Idempotent: adds the threshold only if the (freshly retrieved) subscription lacks it. Never throws; returns the
 * subscription as Stripe now has it (updated or unchanged) so callers can keep using one object.
 */
export async function ensureInvoiceThreshold(stripe: Stripe, sub: Stripe.Subscription): Promise<Stripe.Subscription> {
  if (!needsInvoiceThreshold(sub)) return sub;
  try {
    const updated = await stripe.subscriptions.update(sub.id, invoiceThresholdParams(), {
      idempotencyKey: `ks_threshold_${sub.id}_${INVOICE_THRESHOLD_CENTS}`,
    });
    console.log(`[billing] invoice threshold ${INVOICE_THRESHOLD_CENTS} cents set on ${sub.id}`);
    return updated;
  } catch (err) {
    console.warn(`[billing] could not set invoice threshold on ${sub.id}:`, (err as Error).message);
    return sub;
  }
}

// ---- Customer Portal ----
export const PORTAL_METADATA = { keeperset: "portal" } as const;
export const PORTAL_HEADLINE = "KeeperSet billing";

let portalConfig: { id: string | null } | null = null;
/**
 * Portal configuration to use for sessions: undefined when the account has an active default (Stripe uses it),
 * else the active KeeperSet configuration created by scripts/stripe-setup.ts. Cached once found.
 */
export async function resolvePortalConfiguration(stripe: Stripe): Promise<string | undefined> {
  if (portalConfig) return portalConfig.id ?? undefined;
  let ours: string | null = null;
  for await (const c of stripe.billingPortal.configurations.list({ active: true, limit: 100 })) {
    if (c.is_default) {
      portalConfig = { id: null };
      return undefined;
    }
    if (!ours && c.metadata?.keeperset === PORTAL_METADATA.keeperset) ours = c.id;
  }
  if (ours) portalConfig = { id: ours };
  return ours ?? undefined;
}
