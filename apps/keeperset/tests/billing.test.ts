// Billing ledger / outbox / webhook tests. Stripe is mocked: no network.
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ks-billing-"));
process.env.DATA_DIR = tmp;
delete process.env.STRIPE_SECRET_KEY;

type DbMod = typeof import("../server/db.ts");
let dbMod: DbMod;
let ledger: typeof import("../server/billing/ledger.ts");
let outbox: typeof import("../server/billing/outbox.ts");
let webhooks: typeof import("../server/billing/webhooks.ts");
let stripeMod: typeof import("../server/billing/stripe.ts");
let db: import("../server/db.ts").DB;

const STUDIO = "st_test";
const OTHER = "st_other";
const EVENT = "ev_1";
const CUSTOMER = "cus_test123";

beforeAll(async () => {
  dbMod = await import("../server/db.ts");
  ledger = await import("../server/billing/ledger.ts");
  outbox = await import("../server/billing/outbox.ts");
  webhooks = await import("../server/billing/webhooks.ts");
  stripeMod = await import("../server/billing/stripe.ts");
});

function freshDb() {
  db = dbMod.openDb(path.join(tmp, `t_${Math.random().toString(36).slice(2)}.db`));
  const now = dbMod.nowIso();
  db.prepare("INSERT INTO studios (id, name, created_at, stripe_customer_id, stripe_subscription_id, plan_status) VALUES (?, ?, ?, ?, ?, 'active')").run(
    STUDIO, "Northlight Events (London)", now, CUSTOMER, "sub_test");
  db.prepare("INSERT INTO studios (id, name, created_at, stripe_customer_id) VALUES (?, ?, ?, ?)").run(OTHER, "Other", now, "cus_other");
  db.prepare("INSERT INTO studios (id, name, created_at) VALUES (?, ?, ?)").run("st_nocust", "No customer", now);
  db.prepare("INSERT INTO events (id, studio_id, name, source, created_at) VALUES (?, ?, ?, ?, ?)").run(EVENT, STUDIO, "Wedding", "sample", now);
  db.prepare("INSERT INTO events (id, studio_id, name, source, created_at) VALUES (?, ?, ?, ?, ?)").run("ev_nc", "st_nocust", "x", "sample", now);
}

const unitInput = (i: number, exportId = `ex_${i}`) => ({
  studioId: STUDIO,
  eventId: EVENT,
  sourceKey: `sha_${i}`,
  photoId: `ph_${i}`,
  exportId,
  batchId: "b_1",
});
// Mirrors the export worker: recordExportSuccess runs inside the caller's BEGIN IMMEDIATE transaction.
const exportOk = (i: number, exportId?: string) => dbMod.tx(db, () => ledger.recordExportSuccess(db, unitInput(i, exportId)));
const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;

describe("ledger: once per studio + event + source", () => {
  beforeEach(freshDb);

  it("25 approved, 24 succeed + 1 fails -> 24 units, 24 outbox rows, $2.40; retries/duplicates stay 24; late success -> 25 once", () => {
    // 25 approved; photo #25 fails, so recordExportSuccess is never called for it.
    for (let i = 1; i <= 24; i++) expect(exportOk(i).unitCreated).toBe(true);
    expect(count("SELECT COUNT(*) n FROM billable_units")).toBe(24);
    expect(count("SELECT COUNT(*) n FROM meter_outbox")).toBe(24);
    expect(ledger.ledgerSummary(db, STUDIO)).toEqual({ unitsThisCycle: 24, estimatedCents: 120, outboxPending: 24, outboxSent: 0 });

    // Retry of an already-billed export, a duplicate worker, and a re-export in a new batch: no new units.
    expect(exportOk(3).unitCreated).toBe(false);
    expect(exportOk(3, "ex_dup_worker").unitCreated).toBe(false);
    expect(exportOk(7, "ex_reexport_batch2").unitCreated).toBe(false);
    expect(count("SELECT COUNT(*) n FROM billable_units")).toBe(24);
    expect(count("SELECT COUNT(*) n FROM meter_outbox")).toBe(24);

    // The failed one later succeeds -> 25, exactly once.
    expect(exportOk(25).unitCreated).toBe(true);
    expect(exportOk(25, "ex_25_again").unitCreated).toBe(false);
    expect(count("SELECT COUNT(*) n FROM billable_units")).toBe(25);
    expect(count("SELECT COUNT(*) n FROM meter_outbox")).toBe(25);
    expect(ledger.ledgerSummary(db, STUDIO).estimatedCents).toBe(125);
    const ids = db.prepare("SELECT identifier FROM meter_outbox").all() as { identifier: string }[];
    expect(new Set(ids.map((r) => r.identifier)).size).toBe(25);
    expect(ids.every((r) => r.identifier.startsWith("ks_unit_bu_"))).toBe(true);
  });

  it("does not open its own transaction (works inside caller tx; rolls back with it)", () => {
    expect(() =>
      dbMod.tx(db, () => {
        ledger.recordExportSuccess(db, unitInput(1));
        throw new Error("export write failed after ledger insert");
      }),
    ).toThrow();
    expect(count("SELECT COUNT(*) n FROM billable_units")).toBe(0);
    expect(count("SELECT COUNT(*) n FROM meter_outbox")).toBe(0);
  });

  it("throws when the studio has no Stripe customer; isPlanActive reflects plan", () => {
    expect(() =>
      dbMod.tx(db, () => ledger.recordExportSuccess(db, { ...unitInput(1), studioId: "st_nocust", eventId: "ev_nc" })),
    ).toThrow(/Stripe customer/);
    expect(ledger.isPlanActive(db, STUDIO)).toBe(true);
    expect(ledger.isPlanActive(db, OTHER)).toBe(false);
    expect(ledger.isPlanActive(db, "st_nocust")).toBe(false);
  });
});

describe("outbox -> meter events", () => {
  beforeEach(freshDb);

  it("sends each unit once with a stable identifier + idempotency key; transient errors retry with the same identifier", async () => {
    for (let i = 1; i <= 3; i++) exportOk(i);
    let failOnce = true;
    const create = vi.fn(async (params: { identifier: string }, _opts: { idempotencyKey: string }) => {
      if (failOnce) {
        failOnce = false;
        throw Object.assign(new Error("connection reset"), { type: "StripeConnectionError" });
      }
      return { identifier: params.identifier };
    });
    const stripe = { billing: { meterEvents: { create } } } as never;
    await outbox.flushOutbox(db, stripe);
    expect(count("SELECT COUNT(*) n FROM meter_outbox WHERE status='sent'")).toBe(2);
    await outbox.flushOutbox(db, stripe, { ignoreBackoff: true });
    expect(count("SELECT COUNT(*) n FROM meter_outbox WHERE status='sent'")).toBe(3);
    await outbox.flushOutbox(db, stripe, { ignoreBackoff: true }); // nothing left
    expect(create).toHaveBeenCalledTimes(4);
    const first = create.mock.calls[0]!;
    const retry = create.mock.calls[3]!;
    expect(retry[0].identifier).toBe(first[0].identifier);
    for (const [p, o] of create.mock.calls) {
      expect(o.idempotencyKey).toBe(p.identifier);
      expect((p as unknown as { payload: Record<string, string> }).payload).toEqual({ stripe_customer_id: CUSTOMER, value: "1" });
      expect((p as unknown as { event_name: string }).event_name).toBe("keeperset_photo_exported");
    }
    expect(ledger.ledgerSummary(db, STUDIO)).toMatchObject({ outboxPending: 0, outboxSent: 3 });
  });

  it("marks permanent errors failed with last_error; requeueFailed makes them retryable", async () => {
    exportOk(1);
    const bad = { billing: { meterEvents: { create: vi.fn(async () => { throw Object.assign(new Error("No such customer"), { type: "StripeInvalidRequestError", statusCode: 400 }); }) } } } as never;
    await outbox.flushOutbox(db, bad);
    const row = db.prepare("SELECT status, last_error FROM meter_outbox").get() as { status: string; last_error: string };
    expect(row.status).toBe("failed");
    expect(row.last_error).toMatch(/No such customer/);
    expect(outbox.requeueFailed(db, STUDIO)).toBe(1);
    expect(count("SELECT COUNT(*) n FROM meter_outbox WHERE status='pending'")).toBe(1);
  });
});

describe("webhooks", () => {
  beforeEach(freshDb);

  const invoice = (status: string, extra: Record<string, unknown> = {}) => ({
    id: "in_1",
    object: "invoice",
    customer: CUSTOMER,
    status,
    billing_reason: "subscription_cycle",
    amount_due: 240,
    subtotal: 240,
    total: 240,
    amount_paid: status === "paid" ? 240 : 0,
    hosted_invoice_url: "https://invoice.stripe.com/i/test",
    created: 1765600000,
    period_start: 1765000000,
    period_end: 1765600000,
    status_transitions: { paid_at: status === "paid" ? 1765600100 : null },
    lines: { data: [{ quantity: 24, period: { start: 1765000000, end: 1765600000 } }] },
    parent: { subscription_details: { subscription: "sub_test" } },
    ...extra,
  });
  const evt = (id: string, type: string, obj: Record<string, unknown>) => ({ id, type, livemode: false, data: { object: obj } }) as never;

  function mockStripe(current: () => Record<string, unknown>) {
    return {
      invoices: { retrieve: vi.fn(async () => current()) },
      subscriptions: { retrieve: vi.fn(async () => ({ id: "sub_test", customer: CUSTOMER, status: "active", items: { data: [] } })) },
    };
  }

  it("dedupes by event id: same event delivered twice is processed once", async () => {
    const stripe = mockStripe(() => invoice("paid"));
    const e = evt("evt_paid_1", "invoice.paid", invoice("paid"));
    expect(await webhooks.handleVerifiedEvent(db, stripe as never, e)).toBe("processed");
    expect(await webhooks.handleVerifiedEvent(db, stripe as never, e)).toBe("duplicate");
    expect(stripe.invoices.retrieve).toHaveBeenCalledTimes(1);
    expect(count("SELECT COUNT(*) n FROM webhook_events")).toBe(1);
    const row = db.prepare("SELECT status, quantity, subtotal_cents, updated_by_webhook FROM invoices WHERE id='in_1'").get();
    expect(row).toEqual({ status: "paid", quantity: 24, subtotal_cents: 240, updated_by_webhook: "invoice.paid" });
  });

  it("a late invoice.finalized never flips a paid invoice back to open", async () => {
    // Stripe's latest object is paid, but even if a stale open object is read, paid must stick.
    let current = invoice("paid");
    const stripe = mockStripe(() => current);
    await webhooks.handleVerifiedEvent(db, stripe as never, evt("evt_a", "invoice.paid", invoice("paid")));
    current = invoice("open");
    await webhooks.handleVerifiedEvent(db, stripe as never, evt("evt_b", "invoice.finalized", invoice("open")));
    const row = db.prepare("SELECT status, updated_by_webhook FROM invoices WHERE id='in_1'").get() as { status: string; updated_by_webhook: string };
    expect(row.status).toBe("paid");
    expect(row.updated_by_webhook).toBe("invoice.paid");
  });

  it("ignores unknown customers and never writes cross-studio state", async () => {
    const stripe = mockStripe(() => invoice("paid", { customer: "cus_unknown" }));
    await webhooks.handleVerifiedEvent(db, stripe as never, evt("evt_x", "invoice.paid", invoice("paid", { customer: "cus_unknown" })));
    expect(count("SELECT COUNT(*) n FROM invoices")).toBe(0);
    expect(stripe.invoices.retrieve).not.toHaveBeenCalled();
  });

  it("payment_failed -> past_due (payment_attention badge); exports already recorded stay", async () => {
    exportOk(1);
    const stripe = mockStripe(() => invoice("open"));
    await webhooks.handleVerifiedEvent(db, stripe as never, evt("evt_f", "invoice.payment_failed", invoice("open")));
    const st = db.prepare("SELECT plan_status FROM studios WHERE id = ?").get(STUDIO) as { plan_status: string };
    expect(st.plan_status).toBe("past_due");
    const { getStudio } = await import("../server/studio.ts");
    expect(getStudio(db, STUDIO).badge).toBe("payment_attention");
    expect(count("SELECT COUNT(*) n FROM billable_units")).toBe(1);
  });

  it("checkout.session.completed for another studio's customer is ignored", async () => {
    const stripe = mockStripe(() => ({}));
    const session = { id: "cs_1", mode: "subscription", client_reference_id: OTHER, customer: CUSTOMER, subscription: "sub_test" };
    await webhooks.handleVerifiedEvent(db, stripe as never, evt("evt_cs", "checkout.session.completed", session));
    const other = db.prepare("SELECT plan_status, stripe_subscription_id FROM studios WHERE id = ?").get(OTHER);
    expect(other).toEqual({ plan_status: "none", stripe_subscription_id: null });
  });
});

describe("stripe safety", () => {
  it("refuses missing and live keys", () => {
    expect(stripeMod.keyProblem(undefined)).toMatch(/not set/);
    expect(stripeMod.keyProblem("sk_live_abc")).toMatch(/LIVE/);
    expect(stripeMod.keyProblem("rk_live_abc")).toMatch(/LIVE/);
    expect(stripeMod.keyProblem("sk_test_abc")).toBeNull();
  });
});

describe("invoice threshold bundling", () => {
  beforeEach(freshDb);

  const sub = (extra: Record<string, unknown> = {}) => ({
    id: "sub_test",
    customer: CUSTOMER,
    status: "active",
    collection_method: "charge_automatically",
    default_payment_method: "pm_card",
    billing_thresholds: null,
    items: { data: [{ current_period_start: 1765000000, current_period_end: 1767600000 }] },
    ...extra,
  });
  const evt = (id: string, type: string, obj: Record<string, unknown>) => ({ id, type, livemode: false, data: { object: obj } }) as never;
  const WITH_THRESHOLD = { billing_thresholds: { amount_gte: 1000, reset_billing_cycle_anchor: false } };

  it("needsInvoiceThreshold: only live subscriptions that lack the exact threshold", () => {
    expect(stripeMod.needsInvoiceThreshold(sub() as never)).toBe(true);
    expect(stripeMod.needsInvoiceThreshold(sub({ status: "past_due" }) as never)).toBe(true);
    expect(stripeMod.needsInvoiceThreshold(sub(WITH_THRESHOLD) as never)).toBe(false);
    expect(stripeMod.needsInvoiceThreshold(sub({ billing_thresholds: { amount_gte: 500, reset_billing_cycle_anchor: false } }) as never)).toBe(true);
    expect(stripeMod.needsInvoiceThreshold(sub({ status: "canceled" }) as never)).toBe(false);
    expect(stripeMod.needsInvoiceThreshold(sub({ status: "incomplete_expired" }) as never)).toBe(false);
    expect(stripeMod.invoiceThresholdParams()).toMatchObject({ billing_thresholds: { amount_gte: 1000, reset_billing_cycle_anchor: false } });
  });

  it("checkout.session.completed sets the threshold once; a subscription that already has it is not updated", async () => {
    let current = sub();
    const update = vi.fn(async (_id: string, params: { billing_thresholds: unknown }, _o: unknown) => {
      current = { ...current, billing_thresholds: params.billing_thresholds as null };
      return current;
    });
    const stripe = { subscriptions: { retrieve: vi.fn(async () => current), update } };
    const session = { id: "cs_1", mode: "subscription", client_reference_id: STUDIO, customer: CUSTOMER, subscription: "sub_test" };
    await webhooks.handleVerifiedEvent(db, stripe as never, evt("evt_cs1", "checkout.session.completed", session));
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0]![0]).toBe("sub_test");
    expect(update.mock.calls[0]![1]).toMatchObject({ billing_thresholds: { amount_gte: 1000, reset_billing_cycle_anchor: false } });
    expect((update.mock.calls[0]![2] as { idempotencyKey: string }).idempotencyKey).toBe("ks_threshold_sub_test_1000");
    // subscription.created arrives after: the threshold is already there, so no second update.
    await webhooks.handleVerifiedEvent(db, stripe as never, evt("evt_sc1", "customer.subscription.created", sub()));
    // subscription.updated never triggers the update path.
    current = sub();
    await webhooks.handleVerifiedEvent(db, stripe as never, evt("evt_su1", "customer.subscription.updated", sub()));
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("a failed threshold update does not fail the webhook or the subscription state", async () => {
    const stripe = {
      subscriptions: { retrieve: vi.fn(async () => sub()), update: vi.fn(async () => { throw new Error("boom"); }) },
    };
    db.prepare("UPDATE studios SET plan_status = 'checkout_pending', stripe_subscription_id = NULL WHERE id = ?").run(STUDIO);
    expect(await webhooks.handleVerifiedEvent(db, stripe as never, evt("evt_sc2", "customer.subscription.created", sub()))).toBe("processed");
    expect(db.prepare("SELECT plan_status, stripe_subscription_id FROM studios WHERE id = ?").get(STUDIO)).toEqual({ plan_status: "active", stripe_subscription_id: "sub_test" });
  });

  it("threshold invoices are stored like cycle invoices, open until a verified invoice.paid", async () => {
    const thresholdInvoice = (status: string) => ({
      id: "in_thr",
      object: "invoice",
      customer: CUSTOMER,
      status,
      billing_reason: "subscription_threshold",
      amount_due: 1000,
      subtotal: 1000,
      total: 1000,
      amount_paid: status === "paid" ? 1000 : 0,
      hosted_invoice_url: "https://invoice.stripe.com/i/thr",
      created: 1765700000,
      period_start: 1765000000,
      period_end: 1765700000,
      status_transitions: { paid_at: status === "paid" ? 1765700100 : null },
      lines: { data: [{ quantity: 200, period: { start: 1765000000, end: 1765700000 } }] },
      parent: { subscription_details: { subscription: "sub_test" } },
    });
    let current = thresholdInvoice("open");
    const stripe = { invoices: { retrieve: vi.fn(async () => current) }, subscriptions: { retrieve: vi.fn(async () => sub()) } };
    await webhooks.handleVerifiedEvent(db, stripe as never, evt("evt_t1", "invoice.finalized", current));
    expect(db.prepare("SELECT status, quantity, subtotal_cents FROM invoices WHERE id='in_thr'").get()).toEqual({ status: "open", quantity: 200, subtotal_cents: 1000 });
    const { buildSummary } = await import("../server/billing/summary.ts");
    expect((await buildSummary(db, null, STUDIO)).invoices.map((i) => [i.id, i.status])).toEqual([["in_thr", "open"]]);
    current = thresholdInvoice("paid");
    await webhooks.handleVerifiedEvent(db, stripe as never, evt("evt_t2", "invoice.paid", current));
    expect(db.prepare("SELECT status, updated_by_webhook FROM invoices WHERE id='in_thr'").get()).toEqual({ status: "paid", updated_by_webhook: "invoice.paid" });
  });

  it("billingRulesFrom reads threshold, period end and auto debit from the subscription", async () => {
    const { billingRulesFrom, defaultBillingRules } = await import("../server/billing/summary.ts");
    expect(billingRulesFrom(sub(WITH_THRESHOLD) as never, null)).toEqual({
      thresholdCents: 1000,
      thresholdActive: true,
      nextCycleAt: new Date(1767600000 * 1000).toISOString(),
      autoDebit: true,
    });
    expect(billingRulesFrom(sub() as never, null).thresholdActive).toBe(false);
    expect(billingRulesFrom(sub({ default_payment_method: null }) as never, null).autoDebit).toBe(false);
    expect(billingRulesFrom(sub({ default_payment_method: null }) as never, "pm_customer").autoDebit).toBe(true);
    expect(billingRulesFrom(sub({ collection_method: "send_invoice" }) as never, "pm_customer").autoDebit).toBe(false);
    expect(billingRulesFrom(sub({ items: { data: [] } }) as never, null).nextCycleAt).toBeNull();
    expect(billingRulesFrom(sub({ ...WITH_THRESHOLD, status: "canceled" }) as never, "pm")).toEqual(defaultBillingRules());
    expect(defaultBillingRules()).toEqual({ thresholdCents: 1000, thresholdActive: false, nextCycleAt: null, autoDebit: false });
  });

  it("summary for a studio that is not enrolled returns the threshold amount and nothing else", async () => {
    const { buildSummary } = await import("../server/billing/summary.ts");
    expect((await buildSummary(db, null, "st_nocust")).billingRules).toEqual({ thresholdCents: 1000, thresholdActive: false, nextCycleAt: null, autoDebit: false });
  });
});
