// Photo pipeline routes. Mounted at /api. Every query is scoped to req.studioId.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import multer from "multer";
import sharp from "sharp";
import { Zip, ZipPassThrough } from "fflate";
import type { DB } from "../db.ts";
import { ORIGINALS_DIR, nowIso, tx } from "../db.ts";
import type {
  ClientGallery, Decision, EditPreset, EventDetail, EventSummary, Intent, Photo, PhotoAdjust, PhotoGroup,
} from "../../shared/contract.ts";
import { EXPORT_FORMATS } from "../../shared/contract.ts";
import { isPlanActive } from "../billing/ledger.ts";
import { backfillAutoCorrection, isAnalyzing, modelLabel, queueAnalysis, searchPhotos } from "./analysis.ts";
import {
  createBatch, getBatch, getExportSettings, getItem, quote, runItem, startBatchWorker,
} from "./exporter.ts";
import {
  createEvent, createLargeSample, createSmallSample, galleryDir, importFile, scanGallery, startGalleryWatcher, IMAGE_FORMATS,
} from "./ingest.ts";
import {
  ALL_INTENTS, BUILTIN_LOOKS, HOLD_INTENTS, adjustFromIntents, normalizeAdjust, normalizeExportSettings, normalizePreset, parsePreset,
} from "./looks.ts";
import { buildQc } from "./qc.ts";
import { previewFile } from "./render.ts";
import { CACHE_DIR, fsyncWrite, newId, ownedEvent, ownedPhoto, pipeFile, type Row } from "./util.ts";

const mimeFor = (f: string) => EXPORT_FORMATS.find((x) => x.ext === path.extname(f).slice(1).toLowerCase())?.mime ?? "image/jpeg";

export { startGalleryWatcher };

const DECISIONS = new Set(["keep", "reject", "hold"]);
const parseJson = <T,>(s: unknown, d: T): T => { try { return typeof s === "string" ? (JSON.parse(s) as T) : d; } catch { return d; } };

function summary(db: DB, e: Row): EventSummary {
  const c = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(analyzed_at IS NOT NULL),0) AS a FROM photos WHERE event_id = ?").get(e.id) as Row;
  return { id: e.id, name: e.name, source: e.source, photoCount: c.n, analyzedCount: c.a, createdAt: e.created_at };
}

function mapPhoto(r: Row, billed: Set<string>, status: Map<string, string>): Photo {
  const adjust = parseJson<PhotoAdjust>(r.adjust_json, {});
  const decision = (r.decision ?? null) as Decision | null;
  const ai = (r.ai_suggestion ?? null) as Decision | null;
  return {
    id: r.id, eventId: r.event_id, filename: r.filename, width: r.width, height: r.height, bytes: r.bytes,
    analyzed: r.analyzed_at != null, sharpness: r.sharpness ?? null, blurFlag: Boolean(r.blur_flag), exposure: r.exposure ?? null,
    groupId: r.group_id ?? null, groupRank: r.group_rank ?? null, aiSuggestion: ai, aiReasons: parseJson<string[]>(r.ai_reasons_json, []),
    decision, effectiveDecision: decision ?? ai, rating: r.rating ?? 0, intents: parseJson<Intent[]>(r.intents_json, []),
    note: r.note ?? "", adjust, autoCorrection: parseJson(r.auto_json, null),
    exportStatus: (status.get(r.id) ?? null) as Photo["exportStatus"], billed: billed.has(r.source_key),
  };
}

function eventPhotos(db: DB, studioId: string, eventId: string): Photo[] {
  const rows = db.prepare("SELECT * FROM photos WHERE event_id = ? ORDER BY filename, id").all(eventId) as Row[];
  const billed = new Set((db.prepare("SELECT source_key FROM billable_units WHERE studio_id = ? AND event_id = ?").all(studioId, eventId) as Row[]).map((r) => r.source_key));
  const status = new Map<string, string>();
  for (const r of db.prepare("SELECT e.photo_id, e.status FROM exports e JOIN photos p ON p.id = e.photo_id WHERE p.event_id = ? ORDER BY e.rowid").all(eventId) as Row[]) status.set(r.photo_id, r.status);
  return rows.map((r) => mapPhoto(r, billed, status));
}

function detail(db: DB, studioId: string, e: Row): EventDetail {
  const photos = eventPhotos(db, studioId, e.id);
  const byGroup = new Map<string, Photo[]>();
  for (const p of photos) if (p.groupId) (byGroup.get(p.groupId) ?? byGroup.set(p.groupId, []).get(p.groupId)!).push(p);
  const groups: PhotoGroup[] = [...byGroup.entries()].map(([id, ps]) => {
    ps.sort((a, b) => (a.groupRank ?? 99) - (b.groupRank ?? 99));
    return { id, photoIds: ps.map((p) => p.id), bestPhotoId: ps[0].id, reason: `${ps.length} near-duplicate frames grouped by perceptual hash${modelLabel().includes("clip") ? " and local CLIP embedding" : ""}` };
  });
  const s = summary(db, e);
  const eff = photos.map((p) => p.effectiveDecision);
  const generating = isAnalyzing(e.id);
  return {
    ...s, photos, groups, preset: parsePreset(e.preset_json),
    analysis: { status: generating || e.analysis_status === "running" ? "running" : s.photoCount && s.analyzedCount === s.photoCount ? "done" : s.photoCount ? "idle" : "idle", done: s.analyzedCount, total: s.photoCount, model: modelLabel() },
    counts: {
      keep: eff.filter((d) => d === "keep").length, reject: eff.filter((d) => d === "reject").length,
      undecided: eff.filter((d) => d === null || d === "hold").length, blurFlagged: photos.filter((p) => p.blurFlag).length, grouped: photos.filter((p) => p.groupId).length,
    },
  };
}

function studioName(db: DB, studioId: string): string {
  return (db.prepare("SELECT name FROM studios WHERE id = ?").get(studioId) as Row).name;
}

const wrap = (fn: (req: express.Request, res: express.Response) => unknown | Promise<unknown>): express.RequestHandler => (req, res, next) => {
  Promise.resolve(fn(req, res)).catch((err) => {
    if (err?.status) return res.status(err.status).json({ error: err.message });
    next(err);
  });
};

/** Public client gallery routes. Mount BEFORE studioMiddleware so anonymous clients do not create studios. */
export function publicGalleryRouter(db: DB): express.Router {
  const r = express.Router();
  const find = (token: string) => db.prepare("SELECT e.*, s.name AS studio_name FROM events e JOIN studios s ON s.id = e.studio_id WHERE e.gallery_token = ?").get(token) as Row | undefined;
  const exportsOf = (eventId: string): Row[] =>
    db.prepare(
      `SELECT e.id AS export_id, e.output_path, p.id AS photo_id, p.filename, p.width, p.height FROM exports e JOIN photos p ON p.id = e.photo_id
       WHERE p.event_id = ? AND e.status = 'succeeded' AND e.rowid = (SELECT MAX(e2.rowid) FROM exports e2 WHERE e2.photo_id = e.photo_id AND e2.status = 'succeeded') ORDER BY p.filename`,
    ).all(eventId) as Row[];
  const favPhotos = (eventId: string) => new Set((db.prepare("SELECT photo_id FROM gallery_favorites WHERE event_id = ?").all(eventId) as Row[]).map((x) => x.photo_id as string));
  r.get("/g/:token", wrap((req, res) => {
    const ev = find(String(req.params.token));
    if (!ev) return res.status(404).json({ error: "not_found" });
    const favs = favPhotos(ev.id);
    const photos = exportsOf(ev.id).map((x) => ({ exportId: x.export_id, filename: x.filename, width: x.width, height: x.height, favorite: favs.has(x.photo_id) }));
    res.json({ eventName: ev.name, studioName: ev.studio_name, photos, favoriteCount: photos.filter((p) => p.favorite).length });
  }));
  // Client favourites: idempotent set/unset. The token is the capability; the export must belong to that gallery's event.
  const favHits = new Map<string, { n: number; reset: number }>();
  const favAllowed = (token: string) => { // 120 writes per minute per gallery link
    const now = Date.now();
    const h = favHits.get(token);
    if (!h || h.reset < now) { favHits.set(token, { n: 1, reset: now + 60_000 }); if (favHits.size > 5000) for (const [k, v] of favHits) if (v.reset < now) favHits.delete(k); return true; }
    return ++h.n <= 120;
  };
  const setFavorite = (on: boolean): express.RequestHandler => wrap((req, res) => {
    const token = String(req.params.token);
    const ev = find(token);
    if (!ev) return res.status(404).json({ error: "not_found" });
    if (!favAllowed(token)) return res.status(429).json({ error: "too_many_requests" });
    const x = exportsOf(ev.id).find((e) => e.export_id === req.params.exportId);
    if (!x) return res.status(404).json({ error: "not_found" });
    if (on) db.prepare("INSERT OR IGNORE INTO gallery_favorites (event_id, photo_id, export_id, created_at) VALUES (?, ?, ?, ?)").run(ev.id, x.photo_id, x.export_id, nowIso());
    else db.prepare("DELETE FROM gallery_favorites WHERE event_id = ? AND photo_id = ?").run(ev.id, x.photo_id);
    const count = (db.prepare("SELECT COUNT(*) AS n FROM gallery_favorites WHERE event_id = ?").get(ev.id) as Row).n as number;
    res.json({ exportId: x.export_id, favorite: on, favoriteCount: count });
  });
  r.put("/g/:token/favorites/:exportId", setFavorite(true));
  r.delete("/g/:token/favorites/:exportId", setFavorite(false));
  r.get("/g/:token/photos/:exportId", wrap(async (req, res) => {
    const ev = find(String(req.params.token));
    if (!ev) return res.status(404).json({ error: "not_found" });
    const x = exportsOf(ev.id).find((e) => e.export_id === req.params.exportId);
    if (!x || !x.output_path || !fs.existsSync(x.output_path)) return res.status(404).json({ error: "not_found" });
    if (req.query.size !== "web") return pipeFile(res, x.output_path, mimeFor(x.output_path), { "Cache-Control": "private, max-age=300" });
    const wm = getExportSettings(db, ev, ev.studio_name).proofWatermark;
    const key = crypto.createHash("sha1").update(`${x.export_id}|${wm}|${fs.statSync(x.output_path).mtimeMs}`).digest("hex").slice(0, 16);
    const file = path.join(CACHE_DIR, `gal-${key}.jpg`);
    if (!fs.existsSync(file)) {
      let img = sharp(x.output_path).resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true });
      let buf = await img.jpeg({ quality: 80 }).toBuffer();
      if (wm) {
        const m = await sharp(buf).metadata();
        const w = m.width ?? 1200, h = m.height ?? 800;
        const fs_ = Math.max(18, Math.round(w / 22));
        const esc = wm.replace(/[<>&"]/g, "");
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><g transform="rotate(-24 ${w / 2} ${h / 2})" font-family="sans-serif" font-size="${fs_}" font-weight="700" fill="#fff" fill-opacity="0.42" stroke="#000" stroke-opacity="0.25" text-anchor="middle">` +
          [0.2, 0.5, 0.8].map((f) => `<text x="${w / 2}" y="${h * f}">${esc}</text>`).join("") + `</g></svg>`;
        img = sharp(buf).composite([{ input: Buffer.from(svg) }]);
        buf = await img.jpeg({ quality: 80 }).toBuffer();
      }
      fsyncWrite(file, buf);
    }
    pipeFile(res, file, "image/jpeg", { "Cache-Control": "private, max-age=300" });
  }));
  return r;
}

export function photosRouter(db: DB): express.Router {
  const r = express.Router();
  // Crash recovery: work that was mid-flight when the process died is shown as failed and can be retried (free until it succeeds).
  db.prepare("UPDATE exports SET status = 'failed', error = 'Interrupted by a server restart; retry' WHERE status IN ('queued','running')").run();
  db.prepare("UPDATE events SET analysis_status = 'idle' WHERE analysis_status = 'running'").run();
  setTimeout(() => { backfillAutoCorrection(db).then((n) => n && console.log(`auto-correction backfilled for ${n} photos`)).catch(() => {}); }, 5000);
  r.use(publicGalleryRouter(db));

  const upload = multer({
    storage: multer.diskStorage({
      destination: (req, _f, cb) => {
        const dir = path.join(ORIGINALS_DIR, String(req.params.id));
        fs.mkdirSync(dir, { recursive: true });
        cb(null, dir);
      },
      filename: (_req, file, cb) => cb(null, `${crypto.randomBytes(6).toString("hex")}-${path.basename(file.originalname).replace(/[^\w.\- ]+/g, "_")}`),
    }),
    limits: { fileSize: 150 * 1024 * 1024, files: 500 }, // camera RAW files run 25 to 120 MB
  });

  // ----- events -----
  r.get("/events", wrap((req, res) => {
    const rows = db.prepare("SELECT * FROM events WHERE studio_id = ? ORDER BY created_at DESC").all(req.studioId) as Row[];
    res.json(rows.map((e) => summary(db, e)));
  }));
  r.post("/events", wrap((req, res) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 120) : "";
    if (!name) return res.status(400).json({ error: "name_required" });
    const id = createEvent(db, req.studioId, name, "upload");
    res.status(201).json(summary(db, ownedEvent(db, req.studioId, id)!));
  }));
  r.post("/events/sample", wrap(async (req, res) => {
    const size = req.body?.size === "large" || Number(req.body?.count) > 100 ? "large" : req.body?.size === "event" ? "event" : "small";
    const id = size === "large" ? createLargeSample(db, req.studioId) : await createSmallSample(db, req.studioId, size === "event" ? "event" : "synthetic");
    res.status(201).json(summary(db, ownedEvent(db, req.studioId, id)!));
  }));
  r.post("/events/gallery", wrap(async (req, res) => {
    if (!galleryDir()) return res.status(404).json({ error: "gallery_not_enabled" });
    let ev = db.prepare("SELECT * FROM events WHERE studio_id = ? AND source = 'gallery' ORDER BY created_at LIMIT 1").get(req.studioId) as Row | undefined;
    if (!ev) {
      const id = createEvent(db, req.studioId, "Gallery", "gallery");
      ev = ownedEvent(db, req.studioId, id)!;
    }
    void scanGallery(db, ev.id).then(() => queueAnalysis(db, ev!.id)).catch((e) => console.error("[photos] gallery import", e));
    res.status(ev.created_at ? 200 : 201).json(summary(db, ev));
  }));
  r.get("/events/:id", wrap((req, res) => {
    const ev = ownedEvent(db, req.studioId, String(req.params.id));
    if (!ev) return res.status(404).json({ error: "not_found" });
    res.json(detail(db, req.studioId, ev));
  }));
  r.post("/events/:id/photos", wrap((req, res, next?: unknown) => {
    void next;
    return new Promise<void>((resolve) => {
      const ev = ownedEvent(db, req.studioId, String(req.params.id));
      if (!ev) { res.status(404).json({ error: "not_found" }); return resolve(); }
      upload.array("files", 500)(req, res, async (err: unknown) => {
        if (err) {
          const code = (err as { code?: string }).code;
          res.status(code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ error: code === "LIMIT_FILE_SIZE" ? "file_too_large" : String((err as Error).message) });
          return resolve();
        }
        const files = (req.files ?? []) as Express.Multer.File[];
        let imported = 0, duplicates = 0;
        const errors: { filename: string; error: string }[] = [];
        for (const f of files) {
          try {
            const r2 = await importFile(db, ev.id, f.path, f.originalname);
            if (r2.status === "imported") imported++;
            else { duplicates++; fs.unlinkSync(f.path); }
          } catch (e) {
            errors.push({ filename: f.originalname, error: (e as Error).message });
            try { fs.unlinkSync(f.path); } catch { /* ignore */ }
          }
        }
        if (imported) queueAnalysis(db, ev.id);
        res.json({ imported, duplicates, errors });
        resolve();
      });
    });
  }));
  r.post("/events/:id/analyze", wrap((req, res) => {
    const ev = ownedEvent(db, req.studioId, String(req.params.id));
    if (!ev) return res.status(404).json({ error: "not_found" });
    queueAnalysis(db, ev.id);
    res.json(detail(db, req.studioId, ownedEvent(db, req.studioId, ev.id)!));
  }));

  // ----- review -----
  const applyPatch = (photo: Row, body: Row): { sets: string[]; vals: unknown[] } => {
    const sets: string[] = [], vals: unknown[] = [];
    const push = (c: string, v: unknown) => { sets.push(`${c} = ?`); vals.push(v); };
    if ("decision" in body) {
      if (body.decision !== null && !DECISIONS.has(body.decision)) throw Object.assign(new Error("invalid_decision"), { status: 400 });
      push("decision", body.decision);
    }
    if (body.rating !== undefined) {
      const n = Number(body.rating);
      if (!Number.isInteger(n) || n < 0 || n > 5) throw Object.assign(new Error("invalid_rating"), { status: 400 });
      push("rating", n);
    }
    if (typeof body.note === "string") push("note", body.note.slice(0, 500));
    let intents: Intent[] | null = null;
    if (Array.isArray(body.intents)) {
      intents = [...new Set(body.intents as string[])].filter((i): i is Intent => (ALL_INTENTS as string[]).includes(i));
      push("intents_json", JSON.stringify(intents));
      push("adjust_json", JSON.stringify(adjustFromIntents(intents)));
      const prev = parseJson<Intent[]>(photo.intents_json, []);
      const added = intents.filter((i) => !prev.includes(i) && HOLD_INTENTS.includes(i));
      if (added.length && !("decision" in body)) push("decision", "hold"); // advisory intents park the photo on hold
    }
    if (body.adjust && typeof body.adjust === "object") push("adjust_json", JSON.stringify(normalizeAdjust(body.adjust)));
    return { sets, vals };
  };
  const photoOut = (studioId: string, id: string) => eventPhotos(db, studioId, (db.prepare("SELECT event_id FROM photos WHERE id = ?").get(id) as Row).event_id).find((p) => p.id === id)!;

  r.patch("/photos/:id", wrap((req, res) => {
    const p = ownedPhoto(db, req.studioId, String(req.params.id));
    if (!p) return res.status(404).json({ error: "not_found" });
    const { sets, vals } = applyPatch(p, req.body ?? {});
    if (sets.length) db.prepare(`UPDATE photos SET ${[...new Set(sets)].join(", ")} WHERE id = ?`).run(...(dedupe(sets, vals) as import("node:sqlite").SQLInputValue[]), p.id as string);
    res.json(photoOut(req.studioId, p.id));
  }));
  // Last assignment per column wins (adjust_json can appear twice when both intents and adjust are given).
  function dedupe(sets: string[], vals: unknown[]): unknown[] {
    const last = new Map<string, unknown>();
    sets.forEach((s, i) => last.set(s, vals[i]));
    return [...new Set(sets)].map((s) => last.get(s));
  }
  r.post("/events/:id/bulk", wrap((req, res) => {
    const ev = ownedEvent(db, req.studioId, String(req.params.id));
    if (!ev) return res.status(404).json({ error: "not_found" });
    const b = req.body ?? {};
    const ids: string[] = Array.isArray(b.photoIds) ? b.photoIds.map(String) : [];
    if (b.decision !== undefined && b.decision !== null && !DECISIONS.has(b.decision)) return res.status(400).json({ error: "invalid_decision" });
    if (b.rating !== undefined && !(Number.isInteger(b.rating) && b.rating >= 0 && b.rating <= 5)) return res.status(400).json({ error: "invalid_rating" });
    const add: Intent[] = (Array.isArray(b.addIntents) ? b.addIntents : []).filter((i: string) => (ALL_INTENTS as string[]).includes(i));
    const rem: Intent[] = Array.isArray(b.removeIntents) ? b.removeIntents : [];
    tx(db, () => {
      for (const id of ids) {
        const p = db.prepare("SELECT * FROM photos WHERE id = ? AND event_id = ?").get(id, ev.id) as Row | undefined;
        if (!p) continue;
        if (b.decision !== undefined) db.prepare("UPDATE photos SET decision = ? WHERE id = ?").run(b.decision, id);
        if (b.rating !== undefined) db.prepare("UPDATE photos SET rating = ? WHERE id = ?").run(b.rating, id);
        if (add.length || rem.length) {
          const prev = parseJson<Intent[]>(p.intents_json, []);
          const next = [...new Set([...prev.filter((i) => !rem.includes(i)), ...add])];
          db.prepare("UPDATE photos SET intents_json = ?, adjust_json = ? WHERE id = ?").run(JSON.stringify(next), JSON.stringify(adjustFromIntents(next)), id);
          if (b.decision === undefined && add.some((i) => HOLD_INTENTS.includes(i) && !prev.includes(i))) db.prepare("UPDATE photos SET decision = 'hold' WHERE id = ?").run(id);
        }
      }
    });
    res.json(detail(db, req.studioId, ev));
  }));
  r.get("/events/:id/search", wrap(async (req, res) => {
    const ev = ownedEvent(db, req.studioId, String(req.params.id));
    if (!ev) return res.status(404).json({ error: "not_found" });
    const q = String(req.query.q ?? "").trim().slice(0, 120);
    if (!q) return res.status(400).json({ error: "empty_query" });
    const r2 = await searchPhotos(db, ev.id as string, q);
    if (!r2) return res.status(503).json({ error: "search_unavailable" });
    res.json({ query: q, matched: r2.matched, hits: r2.hits.slice(0, 100) });
  }));
  r.post("/events/:id/accept-ai", wrap((req, res) => {
    const ev = ownedEvent(db, req.studioId, String(req.params.id));
    if (!ev) return res.status(404).json({ error: "not_found" });
    db.prepare("UPDATE photos SET decision = ai_suggestion WHERE event_id = ? AND decision IS NULL AND ai_suggestion IS NOT NULL").run(ev.id);
    res.json(detail(db, req.studioId, ev));
  }));
  r.post("/groups/:id/keep-all", wrap((req, res) => {
    const row = db.prepare("SELECT p.event_id FROM photos p JOIN events e ON e.id = p.event_id WHERE p.group_id = ? AND e.studio_id = ? LIMIT 1").get(String(req.params.id), req.studioId) as Row | undefined;
    if (!row) return res.status(404).json({ error: "not_found" });
    db.prepare("UPDATE photos SET decision = 'keep' WHERE group_id = ? AND event_id = ?").run(String(req.params.id), row.event_id);
    res.json(detail(db, req.studioId, ownedEvent(db, req.studioId, row.event_id)!));
  }));

  // ----- images, looks, settings -----
  r.get("/photos/:id/image", wrap(async (req, res) => {
    const p = ownedPhoto(db, req.studioId, String(req.params.id));
    if (!p) return res.status(404).json({ error: "not_found" });
    const variant = (["thumb", "original", "edited"] as const).find((v) => v === req.query.variant) ?? "thumb";
    const ev = ownedEvent(db, req.studioId, p.event_id)!;
    const file = await previewFile(
      { id: p.id, source_key: p.source_key, original_path: p.original_path, adjust: parseJson(p.adjust_json, {}), auto: parseJson(p.auto_json, null) },
      variant, parsePreset(ev.preset_json),
    );
    pipeFile(res, file, "image/jpeg", { "Cache-Control": "private, max-age=60" });
  }));
  r.put("/events/:id/preset", wrap((req, res) => {
    const ev = ownedEvent(db, req.studioId, String(req.params.id));
    if (!ev) return res.status(404).json({ error: "not_found" });
    const preset = normalizePreset(req.body);
    db.prepare("UPDATE events SET preset_json = ? WHERE id = ?").run(JSON.stringify(preset), ev.id);
    res.json(preset);
  }));
  const looksFor = (studioId: string): EditPreset[] => [
    ...BUILTIN_LOOKS,
    ...(db.prepare("SELECT preset_json FROM looks WHERE studio_id = ? ORDER BY created_at").all(studioId) as Row[]).map((l) => normalizePreset(JSON.parse(l.preset_json))),
  ];
  r.get("/looks", wrap((req, res) => res.json(looksFor(req.studioId))));
  r.post("/looks", wrap((req, res) => {
    const p = normalizePreset(req.body);
    if (!req.body?.name || BUILTIN_LOOKS.some((b) => b.name === p.name)) return res.status(400).json({ error: "choose_a_unique_look_name" });
    db.prepare(
      "INSERT INTO looks (id, studio_id, name, preset_json, created_at) VALUES (?,?,?,?,?) ON CONFLICT(studio_id, name) DO UPDATE SET preset_json = excluded.preset_json",
    ).run(newId("lk"), req.studioId, p.name, JSON.stringify(p), nowIso());
    res.json(looksFor(req.studioId));
  }));
  r.get("/events/:id/export-settings", wrap((req, res) => {
    const ev = ownedEvent(db, req.studioId, String(req.params.id));
    if (!ev) return res.status(404).json({ error: "not_found" });
    res.json(getExportSettings(db, ev, studioName(db, req.studioId)));
  }));
  r.put("/events/:id/export-settings", wrap((req, res) => {
    const ev = ownedEvent(db, req.studioId, String(req.params.id));
    if (!ev) return res.status(404).json({ error: "not_found" });
    const s = normalizeExportSettings(req.body, studioName(db, req.studioId));
    db.prepare("UPDATE events SET export_settings_json = ? WHERE id = ?").run(JSON.stringify(s), ev.id);
    res.json(s);
  }));
  r.get("/events/:id/qc", wrap((req, res) => {
    const ev = ownedEvent(db, req.studioId, String(req.params.id));
    if (!ev) return res.status(404).json({ error: "not_found" });
    res.json(buildQc(db, req.studioId, ev, studioName(db, req.studioId)));
  }));
  r.get("/events/:id/favorites", wrap((req, res) => {
    const ev = ownedEvent(db, req.studioId, String(req.params.id));
    if (!ev) return res.status(404).json({ error: "not_found" });
    const rows = db.prepare(
      `SELECT p.id AS photo_id, p.filename FROM gallery_favorites f JOIN photos p ON p.id = f.photo_id
       WHERE f.event_id = ? AND EXISTS (SELECT 1 FROM exports e WHERE e.photo_id = p.id AND e.status = 'succeeded') ORDER BY p.filename`,
    ).all(ev.id) as Row[];
    res.json({ count: rows.length, photos: rows.map((x) => ({ photoId: x.photo_id, filename: x.filename })) });
  }));
  r.post("/events/:id/gallery-link", wrap((req, res) => {
    const ev = ownedEvent(db, req.studioId, String(req.params.id));
    if (!ev) return res.status(404).json({ error: "not_found" });
    let token = ev.gallery_token as string | null;
    if (!token) {
      token = crypto.randomBytes(18).toString("base64url");
      db.prepare("UPDATE events SET gallery_token = ? WHERE id = ? AND gallery_token IS NULL").run(token, ev.id);
      token = (ownedEvent(db, req.studioId, ev.id) as Row).gallery_token;
    }
    const favoriteCount = (db.prepare("SELECT COUNT(*) AS n FROM gallery_favorites WHERE event_id = ?").get(ev.id) as Row).n as number;
    const out: ClientGallery = { token: token!, url: `/g/${token}`, eventId: ev.id, createdAt: nowIso(), favoriteCount };
    res.json(out);
  }));

  // ----- export -----
  r.get("/events/:id/export-quote", wrap((req, res) => {
    const ev = ownedEvent(db, req.studioId, String(req.params.id));
    if (!ev) return res.status(404).json({ error: "not_found" });
    const { photoIds: _ids, ...q } = quote(db, req.studioId, ev.id);
    void _ids;
    res.json(q);
  }));
  r.post("/events/:id/export-batches", wrap((req, res) => {
    const ev = ownedEvent(db, req.studioId, String(req.params.id));
    if (!ev) return res.status(404).json({ error: "not_found" });
    if (!isPlanActive(db, req.studioId)) return res.status(409).json({ error: "plan_not_active" });
    const q = quote(db, req.studioId, ev.id);
    if (req.body?.approvedMaxCents !== q.maxCents) {
      const { photoIds: _ids, ...qq } = q;
      void _ids;
      return res.status(422).json({ error: "quote_changed", quote: qq });
    }
    if (!q.photoIds.length) return res.status(400).json({ error: "nothing_to_export" });
    const sim = Math.max(0, Math.min(q.photoIds.length, Math.floor(Number(req.body?.simulateFailures) || 0)));
    const id = createBatch(db, req.studioId, ev.id, q.maxCents, q.photoIds, sim);
    startBatchWorker(db, id, 3);
    res.status(201).json(getBatch(db, id));
  }));
  r.get("/export-batches/:id", wrap((req, res) => {
    const b = db.prepare("SELECT 1 FROM export_batches WHERE id = ? AND studio_id = ?").get(String(req.params.id), req.studioId);
    if (!b) return res.status(404).json({ error: "not_found" });
    res.json(getBatch(db, String(req.params.id)));
  }));
  const ownedExport = (studioId: string, id: string) =>
    db.prepare("SELECT e.* FROM exports e JOIN export_batches b ON b.id = e.batch_id WHERE e.id = ? AND b.studio_id = ?").get(id, studioId) as Row | undefined;
  r.post("/exports/:id/retry", wrap(async (req, res) => {
    const x = ownedExport(req.studioId, String(req.params.id));
    if (!x) return res.status(404).json({ error: "not_found" });
    if (x.status !== "running" && x.status !== "queued") await runItem(db, x.id);
    res.json(getItem(db, x.id));
  }));
  r.get("/exports/:id/download", wrap((req, res) => {
    const x = ownedExport(req.studioId, String(req.params.id));
    if (!x || x.status !== "succeeded" || !x.output_path || !fs.existsSync(x.output_path)) return res.status(404).json({ error: "not_found" });
    pipeFile(res, x.output_path, mimeFor(x.output_path), { "Content-Disposition": `attachment; filename="${path.basename(x.output_path)}"` });
  }));
  r.get("/events/:id/delivery.zip", wrap((req, res) => {
    const ev = ownedEvent(db, req.studioId, String(req.params.id));
    if (!ev) return res.status(404).json({ error: "not_found" });
    const onlyFavs = req.query.favorites === "1";
    const files = (db.prepare(
      `SELECT e.output_path FROM exports e JOIN photos p ON p.id = e.photo_id WHERE p.event_id = ? AND e.status = 'succeeded'
       ${onlyFavs ? "AND p.id IN (SELECT photo_id FROM gallery_favorites WHERE event_id = p.event_id)" : ""}
       AND e.rowid = (SELECT MAX(e2.rowid) FROM exports e2 WHERE e2.photo_id = e.photo_id AND e2.status = 'succeeded') ORDER BY p.filename`,
    ).all(ev.id) as Row[]).map((x) => x.output_path as string).filter((f) => f && fs.existsSync(f));
    res.setHeader("Content-Type", "application/zip");
    const zipBase = path.basename(ev.name).replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-") || "delivery";
    res.setHeader("Content-Disposition", `attachment; filename="${zipBase}${onlyFavs ? "-favourites" : ""}.zip"`);
    const zip = new Zip((err, chunk, final) => {
      if (err) return res.destroy(err);
      res.write(chunk);
      if (final) res.end();
    });
    for (const f of files) {
      const entry = new ZipPassThrough(path.basename(f));
      zip.add(entry);
      entry.push(fs.readFileSync(f), true);
    }
    zip.end();
  }));
  return r;
}
