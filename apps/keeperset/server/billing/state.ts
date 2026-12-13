// Local mirror of Stripe state (subscription status, invoices). Always written FROM Stripe objects.
import type Stripe from "stripe";
import type { DB } from "../db.ts";
import { nowIso } from "../db.ts";
import type { PlanStatus } from "../../shared/contract.ts";

export interface StudioBillingRow {
  id: string;
  name: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  plan_status: PlanStatus;
  checkout_session_id: string | null;
}

export function studioRow(db: DB, studioId: string): StudioBillingRow | undefined {
  return db.prepare("SELECT id, name, stripe_customer_id, stripe_subscription_id, plan_status, checkout_session_id FROM studios WHERE id = ?").get(studioId) as
    | StudioBillingRow
    | undefined;
}

/** Customer -> studio via our DB only. Unknown customers return undefined (and are ignored). */
export function studioByCustomer(db: DB, customer: string | { id: string } | null | undefined): StudioBillingRow | undefined {
  const id = typeof customer === "string" ? customer : customer?.id;
  if (!id) return undefined;
  return db.prepare("SELECT id, name, stripe_customer_id, stripe_subscription_id, plan_status, checkout_session_id FROM studios WHERE stripe_customer_id = ?").get(id) as
    | StudioBillingRow
    | undefined;
}

export function planStatusFromSubscription(status: Stripe.Subscription.Status): PlanStatus {
  switch (status) {
    case "active":
    case "trialing":
      return "active";
    case "past_due":
    case "unpaid":
    case "paused":
      return "past_due";
    case "canceled":
    case "incomplete_expired":
      return "canceled";
    case "incomplete":
    default:
      return "checkout_pending";
  }
}

const idOf = (v: string | { id: string } | null | undefined) => (typeof v === "string" ? v : (v?.id ?? null));

/**
 * Apply a (freshly retrieved) subscription to its studio. Only if the subscription's customer is this studio's customer.
 * A different subscription replaces the stored one only if the stored one is not live anymore.
 */
export function applySubscription(db: DB, studio: StudioBillingRow, sub: Stripe.Subscription): boolean {
  if (!studio.stripe_customer_id || idOf(sub.customer) !== studio.stripe_customer_id) return false;
  const next = planStatusFromSubscription(sub.status);
  if (studio.stripe_subscription_id && studio.stripe_subscription_id !== sub.id) {
    const storedIsLive = studio.plan_status === "active" || studio.plan_status === "past_due";
    if (storedIsLive || next !== "active") return false;
  }
  db.prepare("UPDATE studios SET stripe_subscription_id = ?, plan_status = ? WHERE id = ?").run(sub.id, next, studio.id);
  return true;
}

export function subscriptionPeriod(sub: Stripe.Subscription): { start: number; end: number } | null {
  const item = sub.items?.data?.[0];
  if (!item) return null;
  return { start: item.current_period_start, end: item.current_period_end };
}

const iso = (sec: number | null | undefined) => (sec ? new Date(sec * 1000).toISOString() : null);

/** The $0 invoice Stripe creates when a usage-only subscription starts is noise for the studio; skip it. */
export function isNoiseInvoice(inv: Stripe.Invoice): boolean {
  return inv.billing_reason === "subscription_create" && (inv.amount_due ?? 0) === 0 && (inv.subtotal ?? 0) === 0;
}

const STATUS_RANK: Record<string, number> = { draft: 0, open: 1, uncollectible: 2, void: 3, paid: 4 };

/**
 * Upsert an invoice from a Stripe object. Never moves a paid invoice to another status and never moves backwards
 * (e.g. a late invoice.finalized after invoice.paid). `webhookType` is recorded when a webhook changed the row.
 */
export function upsertInvoice(db: DB, studioId: string, inv: Stripe.Invoice, webhookType: string | null): "inserted" | "updated" | "skipped" {
  if (!inv.id || isNoiseInvoice(inv)) return "skipped";
  const lines = inv.lines?.data ?? [];
  const quantity = lines.reduce((n, l) => n + (l.quantity ?? 0), 0);
  const linePeriod = lines[0]?.period;
  const periodStart = iso(linePeriod?.start ?? inv.period_start)!;
  const periodEnd = iso(linePeriod?.end ?? inv.period_end)!;
  const paidAt = iso(inv.status_transitions?.paid_at);
  const status = inv.status ?? "draft";

  const existing = db.prepare("SELECT studio_id, status FROM invoices WHERE id = ?").get(inv.id) as { studio_id: string; status: string } | undefined;
  if (existing && existing.studio_id !== studioId) return "skipped"; // never cross studios
  if (!existing) {
    db.prepare(
      `INSERT INTO invoices (id, studio_id, status, quantity, subtotal_cents, total_cents, amount_paid_cents, hosted_invoice_url,
         period_start, period_end, paid_at, stripe_created, updated_by_webhook, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(inv.id, studioId, status, quantity, inv.subtotal ?? 0, inv.total ?? 0, inv.amount_paid ?? 0, inv.hosted_invoice_url ?? null,
      periodStart, periodEnd, paidAt, inv.created, webhookType, nowIso());
    return "inserted";
  }
  if (existing.status === "paid" && status !== "paid") return "skipped";
  if ((STATUS_RANK[status] ?? 0) < (STATUS_RANK[existing.status] ?? 0)) return "skipped";
  db.prepare(
    `UPDATE invoices SET status = ?, quantity = ?, subtotal_cents = ?, total_cents = ?, amount_paid_cents = ?,
       hosted_invoice_url = COALESCE(?, hosted_invoice_url), period_start = ?, period_end = ?, paid_at = COALESCE(?, paid_at),
       updated_by_webhook = CASE WHEN ? = 'invoice.paid' OR status <> ? THEN COALESCE(?, updated_by_webhook) ELSE updated_by_webhook END,
       updated_at = ?
     WHERE id = ?`,
  ).run(status, quantity, inv.subtotal ?? 0, inv.total ?? 0, inv.amount_paid ?? 0, inv.hosted_invoice_url ?? null,
    periodStart, periodEnd, paidAt, webhookType ?? null, status, webhookType ?? null, nowIso(), inv.id);
  // Label the invoice with the webhook that set its current status (SET expressions read the old row).
  return "updated";
}
