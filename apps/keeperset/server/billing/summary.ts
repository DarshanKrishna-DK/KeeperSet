// BillingSummary: local ledger (Estimated) + Stripe-confirmed usage / upcoming invoice, shown separately.
import type Stripe from "stripe";
import type { DB } from "../db.ts";
import { getStudio } from "../studio.ts";
import { INVOICE_THRESHOLD_CENTS, UNIT_PRICE_CENTS, type BillingSummary, type InvoiceView } from "../../shared/contract.ts";
import { ledgerSummary } from "./ledger.ts";
import { resolveCatalog, hasInvoiceThreshold } from "./stripe.ts";
import { studioRow, subscriptionPeriod } from "./state.ts";

interface StripeView {
  periodStart: number | null;
  meterUnits: number | null;
  upcomingInvoice: { quantity: number; subtotalCents: number } | null;
  testClock: BillingSummary["stripe"]["testClock"];
  billingRules: BillingRules;
  at: number;
}

type BillingRules = BillingSummary["billingRules"];

/** Not enrolled (or Stripe unreadable): the threshold amount is still shown, nothing else is claimed. */
export const defaultBillingRules = (): BillingRules => ({ thresholdCents: INVOICE_THRESHOLD_CENTS, thresholdActive: false, nextCycleAt: null, autoDebit: false });

const idOf = (v: string | { id: string } | null | undefined) => (typeof v === "string" ? v : (v?.id ?? null));

/**
 * Pure: billing rules as Stripe has them on the subscription. `customerDefaultPm` is the customer's
 * invoice_settings.default_payment_method, used only when the subscription has no default of its own.
 */
export function billingRulesFrom(
  sub: Pick<Stripe.Subscription, "status" | "billing_thresholds" | "collection_method" | "default_payment_method" | "items">,
  customerDefaultPm: string | null,
): BillingRules {
  if (sub.status === "canceled" || sub.status === "incomplete_expired") return defaultBillingRules();
  const end = subscriptionPeriod(sub as Stripe.Subscription)?.end;
  return {
    thresholdCents: INVOICE_THRESHOLD_CENTS,
    thresholdActive: hasInvoiceThreshold(sub),
    nextCycleAt: end ? new Date(end * 1000).toISOString() : null,
    autoDebit: sub.collection_method === "charge_automatically" && Boolean(idOf(sub.default_payment_method) || customerDefaultPm),
  };
}

async function readBillingRules(stripe: Stripe, customerId: string, sub: Stripe.Subscription): Promise<BillingRules> {
  try {
    let customerPm: string | null = null;
    if (!idOf(sub.default_payment_method) && sub.collection_method === "charge_automatically") {
      const customer = await stripe.customers.retrieve(customerId);
      if (!customer.deleted) customerPm = idOf(customer.invoice_settings?.default_payment_method);
    }
    return billingRulesFrom(sub, customerPm);
  } catch (err) {
    console.warn("[billing] billing rules read failed:", (err as Error).message);
    return { ...billingRulesFrom(sub, null), autoDebit: false };
  }
}

const CACHE_MS = 3000;
const cache = new Map<string, StripeView>();
export function invalidateSummaryCache(studioId: string) {
  cache.delete(studioId);
}

async function readStripe(stripe: Stripe, customerId: string, subscriptionId: string | null): Promise<StripeView> {
  const view: StripeView = { periodStart: null, meterUnits: null, upcomingInvoice: null, testClock: null, billingRules: defaultBillingRules(), at: Date.now() };
  if (!subscriptionId) return view;
  const { meterId } = await resolveCatalog(stripe);
  const sub = await stripe.subscriptions.retrieve(subscriptionId);
  view.billingRules = await readBillingRules(stripe, customerId, sub);
  const period = subscriptionPeriod(sub);
  if (!period) return view;
  view.periodStart = period.start;

  // Stripe-side aggregated usage for this customer over the current period (minute-aligned window).
  const start = Math.ceil(period.start / 60) * 60;
  const end = Math.ceil(Date.now() / 1000 / 60) * 60 + 60;
  let units = 0;
  if (end > start) {
    for await (const s of stripe.billing.meters.listEventSummaries(meterId, { customer: customerId, start_time: start, end_time: end })) {
      units += s.aggregated_value;
    }
  }
  view.meterUnits = units;

  if (sub.status !== "canceled" && sub.status !== "incomplete_expired") {
    try {
      const preview = await stripe.invoices.createPreview({ customer: customerId, subscription: subscriptionId });
      const quantity = (preview.lines?.data ?? []).reduce((n, l) => n + (l.quantity ?? 0), 0);
      view.upcomingInvoice = { quantity, subtotalCents: preview.subtotal };
    } catch (err) {
      console.warn("[billing] invoice preview failed:", (err as Error).message);
    }
  }
  const clockId = typeof sub.test_clock === "string" ? sub.test_clock : sub.test_clock?.id;
  if (clockId) {
    const clock = await stripe.testHelpers.testClocks.retrieve(clockId);
    view.testClock = { id: clock.id, frozenTime: new Date(clock.frozen_time * 1000).toISOString(), status: clock.status };
  }
  return view;
}

export async function buildSummary(db: DB, stripe: Stripe | null, studioId: string, opts: { fresh?: boolean } = {}): Promise<BillingSummary> {
  const row = studioRow(db, studioId)!;
  let view: StripeView | null = null;
  if (stripe && row.stripe_customer_id) {
    const cached = cache.get(studioId);
    if (!opts.fresh && cached && Date.now() - cached.at < CACHE_MS) view = cached;
    else {
      try {
        view = await readStripe(stripe, row.stripe_customer_id, row.stripe_subscription_id);
        cache.set(studioId, view);
      } catch (err) {
        console.warn("[billing] Stripe read failed:", (err as Error).message);
        view = cached ?? null;
      }
    }
  }
  const sinceIso = view?.periodStart ? new Date(view.periodStart * 1000).toISOString() : undefined;
  const ledger = ledgerSummary(db, studioId, sinceIso);
  const meterUnits = view?.meterUnits ?? null;
  const invoices = (
    db.prepare("SELECT * FROM invoices WHERE studio_id = ? ORDER BY stripe_created DESC LIMIT 20").all(studioId) as Record<string, unknown>[]
  ).map(
    (r): InvoiceView => ({
      id: r.id as string,
      status: r.status as InvoiceView["status"],
      quantity: Number(r.quantity),
      subtotalCents: Number(r.subtotal_cents),
      totalCents: Number(r.total_cents),
      amountPaidCents: Number(r.amount_paid_cents),
      hostedInvoiceUrl: (r.hosted_invoice_url as string | null) ?? null,
      periodStart: (r.period_start as string) ?? "",
      periodEnd: (r.period_end as string) ?? "",
      paidAt: (r.paid_at as string | null) ?? null,
      updatedByWebhook: (r.updated_by_webhook as string | null) ?? null,
    }),
  );
  const recentWebhooks = (
    db.prepare("SELECT id, type, received_at FROM webhook_events WHERE studio_id = ? ORDER BY received_at DESC LIMIT 10").all(studioId) as {
      id: string;
      type: string;
      received_at: string;
    }[]
  ).map((w) => ({ id: w.id, type: w.type, receivedAt: w.received_at }));

  return {
    studio: getStudio(db, studioId),
    unitPriceCents: UNIT_PRICE_CENTS,
    ledger,
    stripe: {
      meterUnits,
      syncing: row.stripe_subscription_id != null && (meterUnits === null || meterUnits !== ledger.unitsThisCycle || ledger.outboxPending > 0),
      upcomingInvoice: view?.upcomingInvoice ?? null,
      testClock: view?.testClock ?? null,
    },
    invoices,
    recentWebhooks,
    billingRules: view?.billingRules ?? defaultBillingRules(),
  };
}
