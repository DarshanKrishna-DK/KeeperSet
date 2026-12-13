// Stripe client + hard sandbox safety + runtime resolution of the meter and price (no hardcoded IDs).
import Stripe from "stripe";
import { METER_EVENT_NAME } from "./ledger.ts";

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
