// Anonymous studio identity (no login by product decision). A random id in an httpOnly cookie.
import express from "express";
import crypto from "node:crypto";
import type { DB } from "./db.ts";
import { nowIso } from "./db.ts";
import type { Studio, BillingBadge, PlanStatus } from "../shared/contract.ts";

const COOKIE = "ks_studio";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      studioId: string;
    }
  }
}

function readCookie(req: express.Request, name: string): string | null {
  const raw = req.headers.cookie ?? "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

export function studioMiddleware(db: DB): express.RequestHandler {
  return (req, res, next) => {
    let id = readCookie(req, COOKIE);
    const exists = id ? db.prepare("SELECT 1 FROM studios WHERE id = ?").get(id) : undefined;
    if (!id || !exists) {
      id = "st_" + crypto.randomBytes(12).toString("hex");
      db.prepare("INSERT INTO studios (id, name, created_at) VALUES (?, ?, ?)").run(id, "Northlight Events (London)", nowIso());
      res.cookie(COOKIE, id, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: 1000 * 60 * 60 * 24 * 90,
        path: "/",
      });
    }
    req.studioId = id;
    next();
  };
}

export function badgeFor(db: DB, studioId: string, planStatus: PlanStatus): BillingBadge {
  if (planStatus === "past_due") return "payment_attention";
  if (planStatus === "none" || planStatus === "checkout_pending" || planStatus === "canceled") {
    // A canceled plan may still have paid history; show latest invoice state if any.
    if (planStatus !== "canceled") return "not_enrolled";
  }
  const latest = db
    .prepare("SELECT status FROM invoices WHERE studio_id = ? ORDER BY stripe_created DESC LIMIT 1")
    .get(studioId) as { status: string } | undefined;
  if (!latest) return planStatus === "active" ? "active" : "not_enrolled";
  if (latest.status === "paid") return "paid";
  if (latest.status === "open" || latest.status === "draft") return "invoice_open";
  if (latest.status === "uncollectible") return "payment_attention";
  return "active";
}

export function getStudio(db: DB, studioId: string): Studio {
  const row = db.prepare("SELECT * FROM studios WHERE id = ?").get(studioId) as Record<string, string | null>;
  const planStatus = (row.plan_status ?? "none") as PlanStatus;
  return {
    id: row.id!,
    name: row.name!,
    planStatus,
    badge: badgeFor(db, studioId, planStatus),
    stripeCustomerId: row.stripe_customer_id ?? null,
    createdAt: row.created_at!,
  };
}

export function studioRouter(db: DB) {
  const r = express.Router();
  r.get("/studio", (req, res) => res.json(getStudio(db, req.studioId)));
  r.post("/studio", (req, res) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 80) : "";
    if (name) db.prepare("UPDATE studios SET name = ? WHERE id = ?").run(name, req.studioId);
    res.json(getStudio(db, req.studioId));
  });
  return r;
}
