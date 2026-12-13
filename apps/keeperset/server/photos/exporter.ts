import fs from "node:fs";
import path from "node:path";
import type { DB } from "../db.ts";
import { EXPORTS_DIR, nowIso, tx } from "../db.ts";
import { EXPORT_FORMATS, UNIT_PRICE_CENTS } from "../../shared/contract.ts";
import type { ExportBatch, ExportItem, ExportQuote, ExportSettings, ExportStatus, PhotoAdjust } from "../../shared/contract.ts";
import { recordExportSuccess } from "../billing/ledger.ts";
import { effectiveEdit, renderEdited } from "./render.ts";
import { defaultExportSettings, eventPreset, normalizeExportSettings } from "./looks.ts";
import { fsyncWrite, newId, type Row } from "./util.ts";

export const SIMULATED_FAILURE = "Simulated export failure (demo)";

export function getExportSettings(db: DB, event: Row, studioName: string): ExportSettings {
  if (!event.export_settings_json) return defaultExportSettings(studioName);
  try { return normalizeExportSettings(JSON.parse(event.export_settings_json), studioName); } catch { return defaultExportSettings(studioName); }
}

const parseJson = <T,>(s: string | null | undefined, d: T): T => { try { return s ? (JSON.parse(s) as T) : d; } catch { return d; } };

export function quote(db: DB, studioId: string, eventId: string): ExportQuote & { photoIds: string[] } {
  const rows = db.prepare("SELECT id, source_key, decision, ai_suggestion FROM photos WHERE event_id = ? ORDER BY filename, id").all(eventId) as Row[];
  const billed = new Set((db.prepare("SELECT source_key FROM billable_units WHERE studio_id = ? AND event_id = ?").all(studioId, eventId) as Row[]).map((r) => r.source_key));
  const photoIds: string[] = [];
  let already = 0;
  for (const r of rows) {
    if ((r.decision ?? r.ai_suggestion) !== "keep") continue;
    if (billed.has(r.source_key)) already++;
    else photoIds.push(r.id);
  }
  return { approvedCount: photoIds.length, alreadyExported: already, unitPriceCents: UNIT_PRICE_CENTS, maxCents: photoIds.length * UNIT_PRICE_CENTS, photoIds };
}

const slug = (s: string) => s.normalize("NFKD").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 40) || "event";

function outName(db: DB, event: Row, photo: Row, s: ExportSettings, used: Set<string>): string {
  const seq = (db.prepare("SELECT COUNT(*) AS n FROM photos WHERE event_id = ? AND (filename < ? OR (filename = ? AND id <= ?))").get(event.id, photo.filename, photo.filename, photo.id) as Row).n;
  const orig = path.parse(photo.filename).name;
  let base = s.fileNameTemplate.replace(/\{event\}/g, slug(event.name)).replace(/\{seq\}/g, String(seq).padStart(4, "0")).replace(/\{original\}/g, orig).replace(/[\\/:*?"<>|]+/g, "_");
  if (!base.trim()) base = `photo_${seq}`;
  const ext = (EXPORT_FORMATS.find((f) => f.id === s.format) ?? EXPORT_FORMATS[0]).ext;
  let name = `${base}.${ext}`;
  if (used.has(name.toLowerCase())) name = `${base}_${String(seq).padStart(4, "0")}.${ext}`;
  used.add(name.toLowerCase());
  return name;
}

async function renderExport(db: DB, studioId: string, exp: Row, photo: Row, event: Row, settings: ExportSettings, name: string): Promise<string> {
  if (!fs.existsSync(photo.original_path)) throw new Error("Original file is missing");
  const preset = eventPreset(event.preset_json);
  const e = effectiveEdit(preset, parseJson<PhotoAdjust>(photo.adjust_json, {}), parseJson(photo.auto_json, null));
  let pipe = await renderEdited(photo.original_path, e, settings.longEdge);
  const exif = { IFD0: { ...(settings.artist ? { Artist: settings.artist } : {}), ...(settings.copyright ? { Copyright: settings.copyright } : {}) } };
  pipe = settings.stripLocation ? pipe.withExif(exif) : pipe.keepExif().withExifMerge(exif);
  pipe = pipe.toColourspace("srgb").withIccProfile("srgb");
  const q = settings.quality;
  const buf = await (settings.format === "webp" ? pipe.webp({ quality: q, effort: 4, smartSubsample: true })
    : settings.format === "avif" ? pipe.avif({ quality: Math.max(30, q - 25), effort: 4 })
    : settings.format === "png" ? pipe.png({ compressionLevel: 8 })
    : settings.format === "tiff" ? pipe.tiff({ compression: "lzw", predictor: "horizontal" })
    : pipe.jpeg({ quality: q, mozjpeg: true, chromaSubsampling: q >= 95 ? "4:4:4" : "4:2:0" })).toBuffer();
  const out = path.join(EXPORTS_DIR, exp.batch_id, name);
  fsyncWrite(out, buf);
  return out;
}

const running = new Set<string>();

/** Runs one export item to completion (success or failure). Safe to call concurrently: duplicate runs are ignored. */
export async function runItem(db: DB, exportId: string): Promise<void> {
  if (running.has(exportId)) return;
  running.add(exportId);
  try {
    const exp = db.prepare("SELECT * FROM exports WHERE id = ?").get(exportId) as Row | undefined;
    if (!exp) return;
    const batch = db.prepare("SELECT * FROM export_batches WHERE id = ?").get(exp.batch_id) as Row;
    const photo = db.prepare("SELECT * FROM photos WHERE id = ?").get(exp.photo_id) as Row;
    const event = db.prepare("SELECT * FROM events WHERE id = ?").get(batch.event_id) as Row;
    const studio = db.prepare("SELECT name FROM studios WHERE id = ?").get(batch.studio_id) as Row;
    const attempt = exp.attempts + 1;
    db.prepare("UPDATE exports SET status = 'running', attempts = ?, error = NULL WHERE id = ?").run(attempt, exportId);
    try {
      // deterministic simulated failures: the first N items (by filename) fail their first attempt only
      if (attempt === 1 && batch.simulate_failures > 0) {
        const idx = (db.prepare("SELECT COUNT(*) AS n FROM exports e JOIN photos p ON p.id = e.photo_id WHERE e.batch_id = ? AND (p.filename < ? OR (p.filename = ? AND p.id < ?))").get(batch.id, photo.filename, photo.filename, photo.id) as Row).n;
        if (idx < batch.simulate_failures) throw new Error(SIMULATED_FAILURE);
      }
      const settings = getExportSettings(db, event, studio.name);
      const name = exp.output_path ? path.basename(exp.output_path) : outName(db, event, photo, settings, usedNames(db, batch.id));
      const out = await renderExport(db, batch.studio_id, exp, photo, event, settings, name);
      tx(db, () => {
        db.prepare("UPDATE exports SET status = 'succeeded', output_path = ?, error = NULL, finished_at = ? WHERE id = ?").run(out, nowIso(), exportId);
        recordExportSuccess(db, { studioId: batch.studio_id, eventId: batch.event_id, sourceKey: photo.source_key, photoId: photo.id, exportId, batchId: batch.id });
      });
    } catch (err) {
      db.prepare("UPDATE exports SET status = 'failed', error = ?, finished_at = ? WHERE id = ?").run(String((err as Error).message ?? err).slice(0, 300), nowIso(), exportId);
    }
    refreshBatch(db, batch.id);
  } finally {
    running.delete(exportId);
  }
}

function usedNames(db: DB, batchId: string): Set<string> {
  return new Set((db.prepare("SELECT output_path FROM exports WHERE batch_id = ? AND output_path IS NOT NULL").all(batchId) as Row[]).map((r) => path.basename(r.output_path).toLowerCase()));
}

export function refreshBatch(db: DB, batchId: string): void {
  const open = (db.prepare("SELECT COUNT(*) AS n FROM exports WHERE batch_id = ? AND status IN ('queued','running')").get(batchId) as Row).n;
  db.prepare("UPDATE export_batches SET status = ? WHERE id = ?").run(open ? "running" : "done", batchId);
}

export function startBatchWorker(db: DB, batchId: string, concurrency = 3): void {
  const ids = (db.prepare("SELECT e.id FROM exports e JOIN photos p ON p.id = e.photo_id WHERE e.batch_id = ? AND e.status = 'queued' ORDER BY p.filename, p.id").all(batchId) as Row[]).map((r) => r.id as string);
  let next = 0;
  const worker = async () => {
    while (next < ids.length) {
      await runItem(db, ids[next++]);
      await new Promise((r) => setImmediate(r));
    }
  };
  for (let i = 0; i < concurrency; i++) void worker();
}

export function createBatch(db: DB, studioId: string, eventId: string, maxCents: number, photoIds: string[], simulateFailures: number): string {
  const id = newId("bt");
  tx(db, () => {
    db.prepare("INSERT INTO export_batches (id, studio_id, event_id, approved_count, unit_price_cents, max_cents, simulate_failures, status, created_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(id, studioId, eventId, photoIds.length, UNIT_PRICE_CENTS, maxCents, simulateFailures, "running", nowIso());
    const ins = db.prepare("INSERT INTO exports (id, batch_id, photo_id) VALUES (?,?,?)");
    for (const p of photoIds) ins.run(newId("ex"), id, p);
  });
  return id;
}

export function toItem(row: Row, billed: boolean): ExportItem {
  return { id: row.id, photoId: row.photo_id, filename: row.filename, status: row.status as ExportStatus, attempts: row.attempts, error: row.error ?? null, billed };
}

export function getItem(db: DB, exportId: string): ExportItem | null {
  const r = db.prepare("SELECT e.*, p.filename, p.source_key, b.event_id, b.studio_id FROM exports e JOIN photos p ON p.id = e.photo_id JOIN export_batches b ON b.id = e.batch_id WHERE e.id = ?").get(exportId) as Row | undefined;
  if (!r) return null;
  const billed = Boolean(db.prepare("SELECT 1 FROM billable_units WHERE studio_id = ? AND event_id = ? AND source_key = ?").get(r.studio_id, r.event_id, r.source_key));
  return toItem(r, billed);
}

export function getBatch(db: DB, batchId: string): ExportBatch | null {
  const b = db.prepare("SELECT * FROM export_batches WHERE id = ?").get(batchId) as Row | undefined;
  if (!b) return null;
  const rows = db.prepare("SELECT e.*, p.filename, p.source_key FROM exports e JOIN photos p ON p.id = e.photo_id WHERE e.batch_id = ? ORDER BY p.filename, p.id").all(batchId) as Row[];
  const billed = new Set((db.prepare("SELECT source_key FROM billable_units WHERE studio_id = ? AND event_id = ?").all(b.studio_id, b.event_id) as Row[]).map((r) => r.source_key));
  const items = rows.map((r) => toItem(r, billed.has(r.source_key)));
  const units = (db.prepare("SELECT COUNT(*) AS n FROM billable_units WHERE batch_id = ?").get(batchId) as Row).n;
  const open = items.some((i) => i.status === "queued" || i.status === "running");
  return {
    id: b.id, eventId: b.event_id, approvedCount: b.approved_count, maxCents: b.max_cents, status: open ? "running" : "done",
    succeeded: items.filter((i) => i.status === "succeeded").length, failed: items.filter((i) => i.status === "failed").length,
    billedUnits: units, items, createdAt: b.created_at,
  };
}

export async function waitForBatch(db: DB, batchId: string, timeoutMs = 120000): Promise<ExportBatch> {
  const t0 = Date.now();
  for (;;) {
    const b = getBatch(db, batchId)!;
    if (b.status === "done") return b;
    if (Date.now() - t0 > timeoutMs) throw new Error("batch timeout");
    await new Promise((r) => setTimeout(r, 50));
  }
}
