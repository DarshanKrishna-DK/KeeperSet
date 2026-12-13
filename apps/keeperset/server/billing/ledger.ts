// Billing ledger. Pure SQLite, no Stripe calls. The photo pipeline's export worker calls
// recordExportSuccess INSIDE its own tx() (BEGIN IMMEDIATE), so nothing here opens a transaction.
import crypto from "node:crypto";
import type { DB } from "../db.ts";
import { nowIso } from "../db.ts";
import { UNIT_PRICE_CENTS } from "../../shared/contract.ts";

export const METER_EVENT_NAME = "keeperset_photo_exported";

export interface ExportSuccessInput {
  studioId: string;
  eventId: string;
  sourceKey: string;
  photoId: string;
  exportId: string;
  batchId: string;
}

const newId = (prefix: string) => `${prefix}_${crypto.randomBytes(10).toString("hex")}`;

/**
 * Record one successfully exported, photographer-approved photo.
 * Creates at most one billable unit per (studio, event, source) forever, plus one meter outbox row.
 * Re-exports, retries and duplicate workers return {unitCreated:false} and change nothing.
 * Throws if the studio has no Stripe customer (exports are gated on an active plan).
 */
export function recordExportSuccess(db: DB, input: ExportSuccessInput): { unitCreated: boolean } {
  const studio = db.prepare("SELECT stripe_customer_id FROM studios WHERE id = ?").get(input.studioId) as
    | { stripe_customer_id: string | null }
    | undefined;
  if (!studio) throw new Error(`billing: unknown studio ${input.studioId}`);
  if (!studio.stripe_customer_id) throw new Error("billing: studio has no Stripe customer; plan must be active before export");

  const unitId = newId("bu");
  const now = nowIso();
  const res = db
    .prepare(
      `INSERT OR IGNORE INTO billable_units (id, studio_id, event_id, source_key, photo_id, export_id, batch_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(unitId, input.studioId, input.eventId, input.sourceKey, input.photoId, input.exportId, input.batchId, now);
  if (Number(res.changes) === 0) return { unitCreated: false };

  db.prepare(
    `INSERT INTO meter_outbox (id, unit_id, identifier, stripe_customer_id, status, attempts, created_at)
     VALUES (?, ?, ?, ?, 'pending', 0, ?)`,
  ).run(newId("mo"), unitId, `ks_unit_${unitId}`, studio.stripe_customer_id, now);
  return { unitCreated: true };
}

/** Billable exports are allowed only while Stripe says the subscription is active (or trialing). */
export function isPlanActive(db: DB, studioId: string): boolean {
  const row = db.prepare("SELECT plan_status, stripe_customer_id, stripe_subscription_id FROM studios WHERE id = ?").get(studioId) as
    | { plan_status: string; stripe_customer_id: string | null; stripe_subscription_id: string | null }
    | undefined;
  return Boolean(row && row.plan_status === "active" && row.stripe_customer_id && row.stripe_subscription_id);
}

export function ledgerSummary(
  db: DB,
  studioId: string,
  sinceIso?: string,
): { unitsThisCycle: number; estimatedCents: number; outboxPending: number; outboxSent: number } {
  const since = sinceIso ?? "0000";
  const units = (
    db.prepare("SELECT COUNT(*) AS n FROM billable_units WHERE studio_id = ? AND created_at >= ?").get(studioId, since) as { n: number }
  ).n;
  const ob = db
    .prepare(
      `SELECT SUM(CASE WHEN o.status = 'sent' THEN 0 ELSE 1 END) AS pending,
              SUM(CASE WHEN o.status = 'sent' THEN 1 ELSE 0 END) AS sent
       FROM meter_outbox o JOIN billable_units u ON u.id = o.unit_id
       WHERE u.studio_id = ? AND u.created_at >= ?`,
    )
    .get(studioId, since) as { pending: number | null; sent: number | null };
  return {
    unitsThisCycle: Number(units),
    estimatedCents: Number(units) * UNIT_PRICE_CENTS,
    outboxPending: Number(ob.pending ?? 0),
    outboxSent: Number(ob.sent ?? 0),
  };
}

/** Is this photo's source already billed in its event? (helper for the photo pipeline's `billed` flag) */
export function isSourceBilled(db: DB, studioId: string, eventId: string, sourceKey: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM billable_units WHERE studio_id = ? AND event_id = ? AND source_key = ?").get(studioId, eventId, sourceKey),
  );
}
