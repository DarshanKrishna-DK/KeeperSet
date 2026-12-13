import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import type { DB } from "../db.ts";
import { ORIGINALS_DIR, nowIso } from "../db.ts";
import { newId, yieldLoop } from "./util.ts";
import { generating, queueAnalysis } from "./analysis.ts";
import { manifest, renderFrame } from "./synth.ts";

export const SAMPLES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../samples");
export const IMAGE_FORMATS = new Set(["jpeg", "png", "webp", "tiff", "heif"]);
/** Camera RAW containers. KeeperSet develops them from the full-size JPEG the camera embeds in every RAW file. */
export const RAW_EXT = /\.(cr2|cr3|nef|nrw|arw|srf|sr2|dng|raf|orf|rw2|pef|srw|3fr|iiq|erf|kdc|mrw|x3f)$/i;
export const IMAGE_EXT = /\.(jpe?g|png|webp|tiff?|heic|heif|avif|cr2|cr3|nef|nrw|arw|srf|sr2|dng|raf|orf|rw2|pef|srw|3fr|iiq|erf|kdc|mrw|x3f)$/i;

/**
 * Finds the largest decodable JPEG embedded in a camera RAW file (Canon, Nikon, Sony, Fujifilm, Olympus,
 * Panasonic, Pentax, DNG). Cameras store a full-size, camera-rendered preview there; it is what the back
 * of the camera shows. Returns null when the file holds no usable preview.
 */
export async function extractRawPreview(file: string): Promise<Buffer | null> {
  const buf = fs.readFileSync(file);
  const starts: number[] = [];
  for (let i = buf.indexOf(0xff); i >= 0 && i < buf.length - 3 && starts.length < 64; i = buf.indexOf(0xff, i + 1)) {
    if (buf[i + 1] === 0xd8 && buf[i + 2] === 0xff) { starts.push(i); i += 2; }
  }
  let best: { at: number; area: number } | null = null;
  for (const at of starts) {
    try {
      const m = await sharp(buf.subarray(at), { failOn: "none" }).metadata();
      const area = (m.width ?? 0) * (m.height ?? 0);
      if (m.format === "jpeg" && area > (best?.area ?? 0)) best = { at, area };
    } catch { /* not a full JPEG at this offset */ }
  }
  if (!best || best.area < 640 * 480) return null;
  // decode once and re-encode at high quality, so the stored master is a clean, self-contained JPEG
  return sharp(buf.subarray(best.at), { failOn: "none" }).rotate().jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer();
}

export function hashFile(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash("sha256");
    fs.createReadStream(file).on("data", (d) => h.update(d)).on("error", reject).on("end", () => resolve(h.digest("hex")));
  });
}

export type ImportResult = { status: "imported" | "duplicate"; photoId?: string };

/** Registers an existing file (never modified) as a photo of the event. Throws on unreadable/unsupported images. */
export async function importFile(db: DB, eventId: string, file: string, filename: string): Promise<ImportResult> {
  if (RAW_EXT.test(filename)) {
    const preview = await extractRawPreview(file);
    if (!preview) throw new Error("This RAW file has no full-size preview to develop from");
    const dev = `${file}.developed.jpg`;
    fs.writeFileSync(dev, preview);
    try {
      const r = await importDecoded(db, eventId, dev, filename, file);
      if (r.status === "duplicate") fs.rmSync(dev, { force: true });
      return r;
    } catch (e) { fs.rmSync(dev, { force: true }); throw e; }
  }
  return importDecoded(db, eventId, file, filename, file);
}

async function importDecoded(db: DB, eventId: string, file: string, filename: string, sourceFile: string): Promise<ImportResult> {
  let meta;
  try { meta = await sharp(file, { failOn: "none" }).metadata(); }
  catch { throw new Error(/\.(heic|heif)$/i.test(filename) ? "HEIC could not be decoded on this server; export it as JPEG or HEIF/AVIF" : "Unsupported or unreadable image"); }
  if (!meta.format || !IMAGE_FORMATS.has(meta.format)) throw new Error(`Unsupported image format${meta.format ? ` (${meta.format})` : ""}`);
  if (meta.format === "heif") {
    // HEIF holds AVIF (decodable here) or HEVC/HEIC (needs a patent-licensed decoder): prove we can decode pixels
    try { await sharp(file, { failOn: "none" }).resize(16).raw().toBuffer(); }
    catch { throw new Error("HEIC (HEVC) photos cannot be decoded on this server yet; export them as JPEG, TIFF or AVIF"); }
  }
  let w = meta.width ?? 0, h = meta.height ?? 0;
  if ((meta.orientation ?? 1) >= 5) [w, h] = [h, w];
  if (!w || !h) throw new Error("Could not read image dimensions");
  const key = await hashFile(sourceFile);
  const id = newId("ph");
  const r = db
    .prepare(
      "INSERT OR IGNORE INTO photos (id, event_id, source_key, filename, original_path, width, height, bytes, imported_at) VALUES (?,?,?,?,?,?,?,?,?)",
    )
    .run(id, eventId, key, filename, path.resolve(file), w, h, fs.statSync(sourceFile).size, nowIso());
  return r.changes ? { status: "imported", photoId: id } : { status: "duplicate" };
}

export function createEvent(db: DB, studioId: string, name: string, source: "upload" | "gallery" | "sample"): string {
  const id = newId("ev");
  db.prepare("INSERT INTO events (id, studio_id, name, source, created_at) VALUES (?,?,?,?,?)").run(id, studioId, name, source, nowIso());
  return id;
}

export const SAMPLE_EVENT_NAME = "Synthetic sample: Northlight Events, London conference";

export const EVENT_SAMPLES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../samples-event");
export const EVENT_SAMPLE_NAME = "Real event shoot: Make It Count buildathon (48 frames)";

export async function createSmallSample(db: DB, studioId: string, kind: "synthetic" | "event" = "synthetic"): Promise<string> {
  const srcDir = kind === "event" ? EVENT_SAMPLES_DIR : SAMPLES_DIR;
  const eventId = createEvent(db, studioId, kind === "event" ? EVENT_SAMPLE_NAME : SAMPLE_EVENT_NAME, "sample");
  const dir = path.join(ORIGINALS_DIR, eventId);
  fs.mkdirSync(dir, { recursive: true });
  const files = fs.existsSync(srcDir) ? fs.readdirSync(srcDir).filter((f) => /\.jpe?g$/i.test(f)).sort() : [];
  for (const f of files) {
    const dest = path.join(dir, f);
    fs.copyFileSync(path.join(srcDir, f), dest);
    await importFile(db, eventId, dest, f);
  }
  queueAnalysis(db, eventId);
  return eventId;
}

/** ~240 synthetic frames generated server-side in the background (2 at a time) so the UI never blocks. */
export function createLargeSample(db: DB, studioId: string): string {
  const eventId = createEvent(db, studioId, "Synthetic sample (large): Northlight Events, London conference", "sample");
  const dir = path.join(ORIGINALS_DIR, eventId);
  fs.mkdirSync(dir, { recursive: true });
  generating.add(eventId);
  db.prepare("UPDATE events SET analysis_status = 'running' WHERE id = ?").run(eventId);
  const frames = manifest("large");
  let next = 0;
  const worker = async () => {
    while (next < frames.length) {
      const f = frames[next++];
      try {
        const buf = await renderFrame(f.seed, { ...f.opts, w: 1000, h: 667, quality: 78, grain: 5 });
        const dest = path.join(dir, f.name);
        fs.writeFileSync(dest, buf);
        await importFile(db, eventId, dest, f.name);
      } catch (err) {
        console.error("[photos] large sample frame failed", f.name, err);
      }
      await yieldLoop();
    }
  };
  Promise.all([worker(), worker()]).finally(() => {
    generating.delete(eventId);
    queueAnalysis(db, eventId);
  });
  return eventId;
}

// ---------- local gallery (in place, read-only) ----------
export const galleryDir = () => (process.env.GALLERY_DIR ? path.resolve(process.env.GALLERY_DIR) : null);

export function listGalleryFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string, depth: number) => {
    let ents: fs.Dirent[];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory() && depth < 3 && !e.name.startsWith(".")) walk(p, depth + 1);
      else if (e.isFile() && IMAGE_EXT.test(e.name)) out.push(p);
    }
  };
  walk(dir, 0);
  return out.sort();
}

const scanning = new Set<string>();
export async function scanGallery(db: DB, eventId: string): Promise<number> {
  const dir = galleryDir();
  if (!dir || scanning.has(eventId)) return 0;
  scanning.add(eventId);
  try {
    const known = new Set((db.prepare("SELECT original_path FROM photos WHERE event_id = ?").all(eventId) as { original_path: string }[]).map((r) => r.original_path));
    let imported = 0;
    for (const f of listGalleryFiles(dir)) {
      const abs = path.resolve(f);
      if (known.has(abs)) continue;
      try {
        const st = fs.statSync(abs);
        if (Date.now() - st.mtimeMs < 1500 || st.size === 0) continue; // still being written; next scan
        const r = await importFile(db, eventId, abs, path.basename(abs));
        if (r.status === "imported") imported++;
        else known.add(abs);
      } catch (err) {
        console.error(`[photos] gallery: skipped ${abs}: ${(err as Error).message}`);
      }
      await yieldLoop();
    }
    if (imported) queueAnalysis(db, eventId);
    return imported;
  } finally {
    scanning.delete(eventId);
  }
}

export function startGalleryWatcher(db: DB): void {
  const dir = galleryDir();
  if (!dir) return;
  const scanAll = () => {
    const evs = db.prepare("SELECT id FROM events WHERE source = 'gallery'").all() as { id: string }[];
    for (const e of evs) void scanGallery(db, e.id).catch((err) => console.error("[photos] gallery scan", err));
  };
  let timer: NodeJS.Timeout | null = null;
  try {
    fs.watch(dir, { recursive: true }, () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(scanAll, 2000);
    }).on("error", () => {});
  } catch (err) {
    console.error("[photos] fs.watch unavailable, relying on 10s rescan:", (err as Error).message);
  }
  setInterval(scanAll, 10000).unref();
  console.log(`[photos] watching GALLERY_DIR ${dir} (read-only, in place)`);
}
