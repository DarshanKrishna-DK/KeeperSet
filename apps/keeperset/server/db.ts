// Shared SQLite schema (node:sqlite). Owners: photos/* tables = photo pipeline; billing/* tables = billing.
// The ONLY cross-module write is billing/ledger.ts#recordExportSuccess, called by the export worker
// inside the same transaction that marks an export succeeded.
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

export const DATA_DIR = path.resolve(process.env.DATA_DIR ?? path.join(process.cwd(), ".data"));
fs.mkdirSync(DATA_DIR, { recursive: true });
export const ORIGINALS_DIR = path.join(DATA_DIR, "originals"); // copies of uploads; Gallery/ files are referenced, never modified
export const EXPORTS_DIR = path.join(DATA_DIR, "exports");
fs.mkdirSync(ORIGINALS_DIR, { recursive: true });
fs.mkdirSync(EXPORTS_DIR, { recursive: true });

export type DB = DatabaseSync;

export function openDb(file = path.join(DATA_DIR, "keeperset.db")): DB {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  // Additive migrations for databases created by earlier builds.
  const photoCols = (db.prepare("PRAGMA table_info(photos)").all() as { name: string }[]).map((c) => c.name);
  if (!photoCols.includes("captured_at")) db.exec("ALTER TABLE photos ADD COLUMN captured_at INTEGER");
  return db;
}

export function tx<T>(db: DB, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export const nowIso = () => new Date().toISOString();

const SCHEMA = /* sql */ `
CREATE TABLE IF NOT EXISTS studios (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  stripe_customer_id TEXT UNIQUE,
  stripe_subscription_id TEXT UNIQUE,
  stripe_test_clock_id TEXT,
  plan_status TEXT NOT NULL DEFAULT 'none',
  checkout_session_id TEXT
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL REFERENCES studios(id),
  name TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at TEXT NOT NULL,
  preset_json TEXT,                    -- EditPreset JSON; NULL = default Look
  analysis_status TEXT NOT NULL DEFAULT 'idle',
  export_settings_json TEXT,
  gallery_token TEXT UNIQUE
);

CREATE TABLE IF NOT EXISTS looks (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL REFERENCES studios(id),
  name TEXT NOT NULL,
  preset_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (studio_id, name)
);

CREATE TABLE IF NOT EXISTS photos (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id),
  source_key TEXT NOT NULL,            -- sha256 of original bytes: stable identity for billing dedupe
  filename TEXT NOT NULL,
  original_path TEXT NOT NULL,         -- absolute path; never written to after import
  width INTEGER NOT NULL DEFAULT 0,
  height INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  imported_at TEXT NOT NULL,
  analyzed_at TEXT,
  dhash TEXT,
  sharpness REAL,
  blur_flag INTEGER NOT NULL DEFAULT 0,
  exposure REAL,
  group_id TEXT,
  group_rank INTEGER,
  ai_suggestion TEXT,
  ai_reasons_json TEXT NOT NULL DEFAULT '[]',
  decision TEXT,
  rating INTEGER NOT NULL DEFAULT 0,
  intents_json TEXT NOT NULL DEFAULT '[]',
  note TEXT NOT NULL DEFAULT '',
  adjust_json TEXT NOT NULL DEFAULT '{}',
  auto_json TEXT,
  UNIQUE (event_id, source_key)
);
CREATE INDEX IF NOT EXISTS photos_event ON photos(event_id);

CREATE TABLE IF NOT EXISTS export_batches (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL REFERENCES studios(id),
  event_id TEXT NOT NULL REFERENCES events(id),
  approved_count INTEGER NOT NULL,
  unit_price_cents INTEGER NOT NULL,
  max_cents INTEGER NOT NULL,
  simulate_failures INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'running',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS exports (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES export_batches(id),
  photo_id TEXT NOT NULL REFERENCES photos(id),
  status TEXT NOT NULL DEFAULT 'queued',
  output_path TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  finished_at TEXT,
  UNIQUE (batch_id, photo_id)
);

-- One row per billable unit. UNIQUE enforces "once per studio + event + source" forever.
CREATE TABLE IF NOT EXISTS billable_units (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL REFERENCES studios(id),
  event_id TEXT NOT NULL REFERENCES events(id),
  source_key TEXT NOT NULL,
  photo_id TEXT NOT NULL,
  export_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (studio_id, event_id, source_key)
);

-- Transactional outbox for Stripe meter events (1 row per billable unit).
CREATE TABLE IF NOT EXISTS meter_outbox (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL UNIQUE REFERENCES billable_units(id),
  identifier TEXT NOT NULL UNIQUE,     -- Stripe meter event identifier (dedupe key)
  stripe_customer_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | sent | failed
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT
);

CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,                 -- Stripe invoice id
  studio_id TEXT NOT NULL REFERENCES studios(id),
  status TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  subtotal_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL DEFAULT 0,
  amount_paid_cents INTEGER NOT NULL DEFAULT 0,
  hosted_invoice_url TEXT,
  period_start TEXT,
  period_end TEXT,
  paid_at TEXT,
  stripe_created INTEGER NOT NULL,
  updated_by_webhook TEXT,
  updated_at TEXT NOT NULL
);

-- Client favourites (proofing picks), set from the public gallery. The gallery token is the capability.
-- Keyed by photo so a pick survives a re-export; export_id is the export the client tapped.
CREATE TABLE IF NOT EXISTS gallery_favorites (
  event_id TEXT NOT NULL REFERENCES events(id),
  photo_id TEXT NOT NULL REFERENCES photos(id),
  export_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (event_id, photo_id)
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,                 -- Stripe event id (dedupe)
  type TEXT NOT NULL,
  studio_id TEXT,
  received_at TEXT NOT NULL
);
`;
