// Signed Stripe webhooks. Dedupe by event id; map customer -> studio via our DB only; re-retrieve the latest
// object from Stripe so out-of-order delivery cannot regress state.
import type express from "express";
import type Stripe from "stripe";
import type { DB } from "../db.ts";
import { nowIso } from "../db.ts";
import { getStripe, ensureSandbox, ensureInvoiceThreshold } from "./stripe.ts";
import { applySubscription, studioByCustomer, studioRow, upsertInvoice } from "./state.ts";
import { invalidateSummaryCache } from "./summary.ts";

const idOf = (v: string | { id: string } | null | undefined) => (typeof v === "string" ? v : (v?.id ?? null));

/** Returns the studio id the event applied to (or null if ignored). Idempotent. */
export async function processEvent(db: DB, stripe: Stripe, event: Stripe.Event): Promise<string | null> {
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.mode !== "subscription" || !session.client_reference_id) return null;
      const studio = studioRow(db, session.client_reference_id);
      if (!studio || !studio.stripe_customer_id || idOf(session.customer) !== studio.stripe_customer_id) return null;
      const subId = idOf(session.subscription);
      if (!subId) return studio.id;
      const sub = await stripe.subscriptions.retrieve(subId);
      // First moment the app learns of the subscription: add the invoice threshold (no-op if already there).
      if (applySubscription(db, studio, sub)) await ensureInvoiceThreshold(stripe, sub);
      return studio.id;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const obj = event.data.object as Stripe.Subscription;
      const studio = studioByCustomer(db, obj.customer);
      if (!studio) return null;
      const sub = await stripe.subscriptions.retrieve(obj.id);
      if (applySubscription(db, studio, sub) && event.type === "customer.subscription.created") await ensureInvoiceThreshold(stripe, sub);
      return studio.id;
    }
    case "invoice.created":
    case "invoice.finalized":
    case "invoice.updated":
    case "invoice.paid":
    case "invoice.payment_failed": {
      const obj = event.data.object as Stripe.Invoice;
      const studio = studioByCustomer(db, obj.customer);
      if (!studio || !obj.id) return null;
      const inv = await stripe.invoices.retrieve(obj.id);
      upsertInvoice(db, studio.id, inv, event.type);
      const subId = idOf(inv.parent?.subscription_details?.subscription ?? null);
      if (event.type === "invoice.payment_failed" && inv.status !== "paid") {
        // Payment needs attention. Galleries and exports already delivered are untouched.
        db.prepare("UPDATE studios SET plan_status = 'past_due' WHERE id = ? AND plan_status = 'active'").run(studio.id);
      } else if (event.type === "invoice.paid" && subId && studio.plan_status === "past_due") {
        applySubscription(db, studio, await stripe.subscriptions.retrieve(subId));
      }
      return studio.id;
    }
    default:
      return null;
  }
}

/** Dedupe + process. Returns "duplicate" if this event id was already handled. */
export async function handleVerifiedEvent(db: DB, stripe: Stripe, event: Stripe.Event): Promise<"processed" | "duplicate"> {
  if (db.prepare("SELECT 1 FROM webhook_events WHERE id = ?").get(event.id)) return "duplicate";
  const studioId = await processEvent(db, stripe, event);
  const res = db.prepare("INSERT OR IGNORE INTO webhook_events (id, type, studio_id, received_at) VALUES (?, ?, ?, ?)").run(event.id, event.type, studioId, nowIso());
  if (studioId) invalidateSummaryCache(studioId);
  return Number(res.changes) === 0 ? "duplicate" : "processed";
}

export function stripeWebhookHandler(db: DB): express.RequestHandler {
  return async (req, res) => {
    const stripe = getStripe();
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!stripe || !secret) {
      res.status(503).json({ error: "stripe_not_configured" });
      return;
    }
    let event: Stripe.Event;
    try {
      const sig = req.headers["stripe-signature"];
      event = stripe.webhooks.constructEvent(req.body as Buffer, Array.isArray(sig) ? sig[0]! : (sig ?? ""), secret);
    } catch {
      res.status(400).json({ error: "invalid_signature" });
      return;
    }
    if (event.livemode) {
      res.status(400).json({ error: "livemode_event_rejected" });
      return;
    }
    try {
      await ensureSandbox();
      const outcome = await handleVerifiedEvent(db, stripe, event);
      res.json({ received: true, outcome });
    } catch (err) {
      console.error(`[billing] webhook ${event.id} (${event.type}) failed:`, (err as Error).message);
      res.status(500).json({ error: "webhook_processing_failed" }); // Stripe will retry
    }
  };
}
