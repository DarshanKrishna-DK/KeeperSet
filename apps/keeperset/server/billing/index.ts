// Billing module: Checkout enrolment, summary, sandbox cycle close, sync, webhooks, meter outbox worker.
import express from "express";
import type Stripe from "stripe";
import type { DB } from "../db.ts";
import { getStripe, ensureSandbox, resolveCatalog, keyProblem, ensureInvoiceThreshold, resolvePortalConfiguration } from "./stripe.ts";
import { isPlanActive } from "./ledger.ts";
import { flushOutbox, requeueFailed } from "./outbox.ts";
import { applySubscription, studioRow, upsertInvoice } from "./state.ts";
import { buildSummary, invalidateSummaryCache } from "./summary.ts";

export { stripeWebhookHandler } from "./webhooks.ts";
export { recordExportSuccess, isPlanActive, ledgerSummary } from "./ledger.ts";

function baseUrl(req: express.Request): string {
  const env = (process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL)?.replace(/\/+$/, "");
  return env || `${req.protocol}://${req.get("host")}`;
}

const idOf = (v: string | { id: string } | null | undefined) => (typeof v === "string" ? v : (v?.id ?? null));

/** Resolves a sandbox-verified client or answers 503 stripe_not_configured. */
async function stripeOr503(res: express.Response): Promise<Stripe | null> {
  const stripe = getStripe();
  if (!stripe) {
    res.status(503).json({ error: "stripe_not_configured" });
    return null;
  }
  try {
    await ensureSandbox();
  } catch (err) {
    console.error("[billing] sandbox verification failed:", (err as Error).message);
    res.status(503).json({ error: "stripe_not_configured" });
    return null;
  }
  return stripe;
}

const closing = new Set<string>();

export function billingRouter(db: DB): express.Router {
  const r = express.Router();

  r.post("/billing/checkout", async (req, res) => {
    const stripe = await stripeOr503(res);
    if (!stripe) return;
    const studioId = req.studioId;
    const studio = studioRow(db, studioId)!;
    if (isPlanActive(db, studioId)) {
      res.status(409).json({ error: "already_active" });
      return;
    }
    const { priceId } = await resolveCatalog(stripe);
    let customerId = studio.stripe_customer_id;
    if (!customerId) {
      // Metadata carries only our opaque studio id: no photo names, URLs or personal data.
      const customer = await stripe.customers.create(
        { name: studio.name, metadata: { studio_id: studioId } },
        { idempotencyKey: `ks_customer_${studioId}` },
      );
      customerId = customer.id;
      db.prepare("UPDATE studios SET stripe_customer_id = ? WHERE id = ? AND stripe_customer_id IS NULL").run(customerId, studioId);
      customerId = studioRow(db, studioId)!.stripe_customer_id!;
    }
    const base = baseUrl(req);
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer: customerId,
      client_reference_id: studioId,
      line_items: [{ price: priceId }], // metered price: no quantity
      subscription_data: { metadata: { studio_id: studioId } },
      metadata: { studio_id: studioId },
      success_url: `${base}/api/billing/checkout/return?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${base}/billing?checkout=cancelled`,
    });
    db.prepare("UPDATE studios SET plan_status = 'checkout_pending', checkout_session_id = ? WHERE id = ? AND plan_status IN ('none','checkout_pending','canceled')").run(
      session.id,
      studioId,
    );
    invalidateSummaryCache(studioId);
    res.json({ url: session.url });
  });

  r.get("/billing/checkout/return", async (req, res) => {
    const stripe = await stripeOr503(res);
    if (!stripe) return;
    const sessionId = typeof req.query.session_id === "string" ? req.query.session_id : "";
    const studio = studioRow(db, req.studioId)!;
    if (!sessionId.startsWith("cs_")) {
      res.redirect(302, "/billing?checkout=invalid");
      return;
    }
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const ours = session.client_reference_id === studio.id && studio.stripe_customer_id != null && idOf(session.customer) === studio.stripe_customer_id;
    if (!ours) {
      res.redirect(302, "/billing?checkout=unverified");
      return;
    }
    const subId = idOf(session.subscription);
    if (session.status === "complete" && subId) {
      const sub = await stripe.subscriptions.retrieve(subId);
      if (applySubscription(db, studio, sub)) await ensureInvoiceThreshold(stripe, sub);
      invalidateSummaryCache(studio.id);
    }
    res.redirect(302, "/billing");
  });

  // Stripe Customer Portal: update the saved card and see invoice history. Stripe hosts it; we only mint the session.
  r.post("/billing/portal", async (req, res) => {
    const stripe = await stripeOr503(res);
    if (!stripe) return;
    const customer = studioRow(db, req.studioId)!.stripe_customer_id;
    if (!customer) {
      res.status(409).json({ error: "not_enrolled" });
      return;
    }
    try {
      const configuration = await resolvePortalConfiguration(stripe);
      const session = await stripe.billingPortal.sessions.create({
        customer,
        return_url: `${baseUrl(req)}/billing`,
        ...(configuration ? { configuration } : {}),
      });
      res.json({ url: session.url });
    } catch (err) {
      console.error("[billing] portal session failed:", (err as Error).message);
      res.status(502).json({ error: "portal_unavailable" });
    }
  });

  r.get("/billing/summary", async (req, res) => {
    res.json(await buildSummary(db, keyProblem() ? null : getStripe(), req.studioId));
  });

  r.post("/billing/sync", async (req, res) => {
    const stripe = await stripeOr503(res);
    if (!stripe) return;
    const studioId = req.studioId;
    requeueFailed(db, studioId);
    await flushOutbox(db, stripe, { studioId, ignoreBackoff: true });
    await syncFromStripe(db, stripe, studioId);
    invalidateSummaryCache(studioId);
    res.json(await buildSummary(db, stripe, studioId, { fresh: true }));
  });

  // Sandbox demo of "end of month": reset the billing cycle anchor to now so Stripe invoices the accrued
  // metered usage immediately, then finalize + pay that invoice with the Checkout-collected test card.
  // The app does NOT mark anything paid: only the verified invoice.paid webhook (or /billing/sync) updates invoices.
  r.post("/billing/close-cycle", async (req, res) => {
    const stripe = await stripeOr503(res);
    if (!stripe) return;
    const studioId = req.studioId;
    if (!isPlanActive(db, studioId)) {
      res.status(409).json({ error: "plan_not_active" });
      return;
    }
    if (closing.has(studioId)) {
      res.status(409).json({ error: "close_in_progress" });
      return;
    }
    closing.add(studioId);
    try {
      const before = await buildSummary(db, stripe, studioId, { fresh: true });
      if (before.stripe.syncing) {
        res.status(409).json({ error: "usage_syncing" });
        return;
      }
      const subId = studioRow(db, studioId)!.stripe_subscription_id!;
      const prior = await stripe.subscriptions.retrieve(subId);
      const priorInvoice = idOf(prior.latest_invoice);
      const sub = await stripe.subscriptions.update(subId, {
        billing_cycle_anchor: "now",
        // always_invoice: invoices immediately in both classic and flexible billing modes (metered usage has no proration).
        proration_behavior: "always_invoice",
      });
      const invoiceId = idOf(sub.latest_invoice);
      if (invoiceId && invoiceId !== priorInvoice) {
        let inv = await stripe.invoices.retrieve(invoiceId);
        if (inv.status === "draft") inv = await stripe.invoices.finalizeInvoice(invoiceId);
        if (inv.status === "open" && inv.amount_remaining > 0) {
          try {
            await stripe.invoices.pay(invoiceId);
          } catch (err) {
            // Declines surface through invoice.payment_failed -> payment_attention.
            console.warn(`[billing] invoice ${invoiceId} payment attempt failed:`, (err as Error).message);
          }
        }
      } else {
        console.warn(`[billing] close-cycle: no new invoice was generated for ${subId}`);
      }
      invalidateSummaryCache(studioId);
      res.json(await buildSummary(db, stripe, studioId, { fresh: true }));
    } finally {
      closing.delete(studioId);
    }
  });

  return r;
}

/** Pull subscription + recent invoices for the studio's customer and upsert (never downgrades paid). */
export async function syncFromStripe(db: DB, stripe: Stripe, studioId: string) {
  const studio = studioRow(db, studioId);
  if (!studio?.stripe_customer_id) return;
  let subId: string | null = studio.stripe_subscription_id;
  if (!subId && studio.checkout_session_id) {
    const session = await stripe.checkout.sessions.retrieve(studio.checkout_session_id);
    if (session.status === "complete" && session.client_reference_id === studioId) subId = idOf(session.subscription);
  }
  if (subId) {
    const sub = await stripe.subscriptions.retrieve(subId);
    // Explicit sync also backfills the invoice threshold if the webhook path missed it (no-op when present).
    if (applySubscription(db, studio, sub)) await ensureInvoiceThreshold(stripe, sub);
  }
  const invoices = await stripe.invoices.list({ customer: studio.stripe_customer_id, limit: 10 });
  for (const inv of invoices.data) upsertInvoice(db, studioId, inv, null);
}

let workerStarted = false;
export function startOutboxWorker(db: DB, intervalMs = 2000): void {
  if (workerStarted) return;
  const problem = keyProblem();
  if (problem) {
    console.log(`[billing] outbox worker not started: ${problem}`);
    return;
  }
  workerStarted = true;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const stripe = getStripe();
      if (!stripe) return;
      await ensureSandbox();
      const { sent } = await flushOutbox(db, stripe);
      if (sent > 0) console.log(`[billing] sent ${sent} meter event(s)`);
    } catch (err) {
      console.warn("[billing] outbox tick failed:", (err as Error).message);
    } finally {
      running = false;
    }
  };
  setInterval(tick, intervalMs).unref?.();
  console.log("[billing] outbox worker started");
}
