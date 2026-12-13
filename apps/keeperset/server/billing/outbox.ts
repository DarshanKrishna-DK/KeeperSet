// Transactional outbox -> Stripe meter events. One meter event per billable unit, value "1",
// stable identifier `ks_unit_<unitId>` used as BOTH the meter event identifier and the request idempotency key.
import type Stripe from "stripe";
import type { DB } from "../db.ts";
import { nowIso } from "../db.ts";
import { METER_EVENT_NAME } from "./ledger.ts";

export const MAX_ATTEMPTS = 8;
const BATCH = 25;
const nextAttemptAt = new Map<string, number>(); // in-memory backoff; rows stay 'pending' until sent or failed

interface OutboxRow {
  id: string;
  identifier: string;
  stripe_customer_id: string;
  attempts: number;
  created_at: string;
}

function isTransient(err: unknown): boolean {
  const e = err as { type?: string; statusCode?: number };
  if (!e || typeof e !== "object") return true;
  if (e.type === "StripeConnectionError" || e.type === "StripeAPIError" || e.type === "StripeRateLimitError" || e.type === "StripeIdempotencyError") return true;
  if (typeof e.statusCode === "number") return e.statusCode >= 500 || e.statusCode === 429 || e.statusCode === 409;
  return true;
}

function isAlreadyRecorded(err: unknown): boolean {
  const msg = String((err as { message?: string })?.message ?? "").toLowerCase();
  return msg.includes("identifier") && (msg.includes("already") || msg.includes("duplicate"));
}

/** Send due pending rows. Returns counts. `studioId` limits to one studio (used by /billing/sync). */
export async function flushOutbox(db: DB, stripe: Stripe, opts: { studioId?: string; ignoreBackoff?: boolean } = {}) {
  const rows = (
    opts.studioId
      ? db
          .prepare(
            `SELECT o.id, o.identifier, o.stripe_customer_id, o.attempts, u.created_at FROM meter_outbox o
             JOIN billable_units u ON u.id = o.unit_id WHERE o.status = 'pending' AND u.studio_id = ? ORDER BY o.created_at LIMIT ?`,
          )
          .all(opts.studioId, BATCH * 4)
      : db
          .prepare(
            `SELECT o.id, o.identifier, o.stripe_customer_id, o.attempts, u.created_at FROM meter_outbox o
             JOIN billable_units u ON u.id = o.unit_id WHERE o.status = 'pending' ORDER BY o.created_at LIMIT ?`,
          )
          .all(BATCH)
  ) as unknown as OutboxRow[];
  let sent = 0;
  let failed = 0;
  const now = Date.now();
  for (const row of rows) {
    if (!opts.ignoreBackoff && (nextAttemptAt.get(row.id) ?? 0) > now) continue;
    try {
      const ts = Math.floor(new Date(row.created_at).getTime() / 1000);
      await stripe.billing.meterEvents.create(
        {
          event_name: METER_EVENT_NAME,
          payload: { stripe_customer_id: row.stripe_customer_id, value: "1" },
          identifier: row.identifier,
          // Unit's own time (Stripe accepts up to 35 days back), so a late retry lands in the right period.
          ...(Number.isFinite(ts) && ts <= Math.floor(now / 1000) ? { timestamp: ts } : {}),
        },
        { idempotencyKey: row.identifier },
      );
      db.prepare("UPDATE meter_outbox SET status = 'sent', attempts = attempts + 1, sent_at = ?, last_error = NULL WHERE id = ?").run(nowIso(), row.id);
      nextAttemptAt.delete(row.id);
      sent++;
    } catch (err) {
      if (isAlreadyRecorded(err)) {
        db.prepare("UPDATE meter_outbox SET status = 'sent', attempts = attempts + 1, sent_at = ?, last_error = NULL WHERE id = ?").run(nowIso(), row.id);
        sent++;
        continue;
      }
      const attempts = row.attempts + 1;
      const message = String((err as Error)?.message ?? err).slice(0, 500);
      const give_up = attempts >= MAX_ATTEMPTS || !isTransient(err);
      db.prepare("UPDATE meter_outbox SET status = ?, attempts = ?, last_error = ? WHERE id = ?").run(give_up ? "failed" : "pending", attempts, message, row.id);
      if (give_up) {
        nextAttemptAt.delete(row.id);
        failed++;
        console.warn(`[billing] meter event ${row.identifier} failed permanently after ${attempts} attempts: ${message}`);
      } else {
        nextAttemptAt.set(row.id, now + Math.min(60_000, 1000 * 2 ** attempts));
      }
    }
  }
  return { sent, failed };
}

/** Make failed rows retryable again (same identifiers, so Stripe still dedupes). */
export function requeueFailed(db: DB, studioId: string): number {
  const res = db
    .prepare(
      `UPDATE meter_outbox SET status = 'pending', attempts = 0 WHERE status = 'failed'
       AND unit_id IN (SELECT id FROM billable_units WHERE studio_id = ?)`,
    )
    .run(studioId);
  return Number(res.changes);
}
