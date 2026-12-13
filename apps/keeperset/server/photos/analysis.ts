// Local analysis: dHash, Laplacian sharpness, exposure, auto-correction, optional local CLIP embeddings.
// No photo data leaves the machine: the CLIP model is downloaded once (weights only) and runs in-process.
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { DB } from "../db.ts";
import { tx } from "../db.ts";
import { EMBED_DIR, MODELS_DIR, clamp, yieldLoop, type Row } from "./util.ts";
import { adjustFromIntents } from "./looks.ts";

const MODEL_ID = "Xenova/clip-vit-base-patch32";
export const CLIP_SIM_THRESHOLD = Number(process.env.CLIP_SIM_THRESHOLD ?? 0.97);
export const DHASH_MAX_DISTANCE = 10;
// Handheld bursts: frames shot seconds apart with a slight pan score about 0.89 to 0.93, distinct scenes below 0.85.
export const BURST_MAX_SECONDS = Number(process.env.BURST_MAX_SECONDS ?? 10);
export const BURST_SIM_THRESHOLD = Number(process.env.BURST_SIM_THRESHOLD ?? 0.86);

// ---------- CLIP (Transformers.js) ----------
type ModelState = { status: "idle" | "loading" | "ready" | "failed"; promise?: Promise<void>; model?: any; processor?: any; RawImage?: any; error?: string };
const ms: ModelState = { status: "idle" };
let embedChain: Promise<unknown> = Promise.resolve();

export const modelEnabled = () => (process.env.LOCAL_MODEL ?? "clip").toLowerCase() !== "off";

export function modelLabel(): string {
  if (!modelEnabled() || ms.status === "failed") return "dhash";
  return "clip-vit-b32-q8 + dhash";
}
export const modelStatus = () => ({ ...ms, model: undefined, processor: undefined, RawImage: undefined, promise: undefined });

export function loadModel(): Promise<void> {
  if (!modelEnabled()) return Promise.resolve();
  if (ms.promise) return ms.promise;
  ms.status = "loading";
  ms.promise = (async () => {
    try {
      const tf: any = await import("@huggingface/transformers");
      tf.env.cacheDir = MODELS_DIR;
      ms.processor = await tf.AutoProcessor.from_pretrained(MODEL_ID);
      ms.model = await tf.CLIPVisionModelWithProjection.from_pretrained(MODEL_ID, { dtype: "q8" });
      ms.RawImage = tf.RawImage;
      ms.status = "ready";
    } catch (err) {
      ms.status = "failed";
      ms.error = String((err as Error)?.message ?? err);
      console.error("[photos] local CLIP model failed to load; falling back to dHash only:", ms.error);
    }
  })();
  return ms.promise;
}

async function embed(rgb: Buffer, w: number, h: number): Promise<Float32Array | null> {
  if (ms.status !== "ready") return null;
  const run = async () => {
    try {
      const image = new ms.RawImage(new Uint8ClampedArray(rgb), w, h, 3);
      const inputs = await ms.processor(image);
      const { image_embeds } = await ms.model(inputs);
      const v = Float32Array.from(image_embeds.data as ArrayLike<number>);
      let n = 0;
      for (const x of v) n += x * x;
      n = Math.sqrt(n) || 1;
      for (let i = 0; i < v.length; i++) v[i] /= n;
      return v;
    } catch (err) {
      console.error("[photos] embedding failed for one photo:", (err as Error).message);
      return null;
    }
  };
  const p = embedChain.then(run, run);
  embedChain = p;
  return p;
}

// ---------- describe-to-find search (CLIP text encoder, same model, runs on our server) ----------
type TextState = { promise?: Promise<void>; tokenizer?: any; model?: any; status: "idle" | "loading" | "ready" | "failed" };
const ts: TextState = { status: "idle" };
export const searchModelStatus = () => ts.status;

function loadTextModel(): Promise<void> {
  if (ts.promise) return ts.promise;
  ts.status = "loading";
  ts.promise = (async () => {
    try {
      const tf: any = await import("@huggingface/transformers");
      tf.env.cacheDir = MODELS_DIR;
      ts.tokenizer = await tf.AutoTokenizer.from_pretrained(MODEL_ID);
      ts.model = await tf.CLIPTextModelWithProjection.from_pretrained(MODEL_ID, { dtype: "q8" });
      ts.status = "ready";
    } catch (err) {
      ts.status = "failed";
      ts.promise = undefined; // allow a retry on the next search
      console.error("[photos] CLIP text model failed to load:", (err as Error).message);
    }
  })();
  return ts.promise;
}

async function embedText(q: string): Promise<Float32Array | null> {
  await loadTextModel();
  if (ts.status !== "ready") return null;
  const inputs = ts.tokenizer([`a photo of ${q}`], { padding: true, truncation: true });
  const { text_embeds } = await ts.model(inputs);
  const v = Float32Array.from(text_embeds.data as ArrayLike<number>);
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}

export type SearchHit = { photoId: string; score: number };
/**
 * Ranks an event's photos by how well they match a plain-language description.
 * Returns null when search is unavailable (model off or no photo embeddings yet).
 * "matched" keeps the clear winners: within 0.035 of the best score and above the event median, at most 40.
 */
export async function searchPhotos(db: DB, eventId: string, query: string): Promise<{ hits: SearchHit[]; matched: string[] } | null> {
  if (!modelEnabled()) return null;
  const rows = db.prepare("SELECT id, source_key FROM photos WHERE event_id = ?").all(eventId) as Row[];
  const embs = rows.map((r) => [r.id as string, readEmbedding(r.source_key as string)] as const).filter((x): x is readonly [string, Float32Array] => x[1] !== null);
  if (!embs.length) return null;
  const t = await embedText(query);
  if (!t) return null;
  const hits = embs.map(([id, e]) => {
    let s = 0;
    for (let i = 0; i < e.length; i++) s += e[i] * t[i];
    return { photoId: id, score: Math.round(s * 10000) / 10000 };
  }).sort((a, b) => b.score - a.score);
  const best = hits[0].score, med = hits[hits.length >> 1].score;
  const matched = hits.filter((h) => h.score >= best - 0.035 && h.score > med + 0.01).slice(0, 40).map((h) => h.photoId);
  return { hits, matched: matched.length ? matched : hits.slice(0, 1).map((h) => h.photoId) };
}

const embedFile = (sourceKey: string) => path.join(EMBED_DIR, `${sourceKey}.f32`);
function readEmbedding(sourceKey: string): Float32Array | null {
  try {
    const b = fs.readFileSync(embedFile(sourceKey));
    return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4).slice();
  } catch {
    return null;
  }
}

// ---------- per-photo features ----------
/** EXIF capture time as seconds (camera-local clock; only differences are used). Null when absent. */
export async function captureTime(file: string): Promise<number | null> {
  try {
    const { exif } = await sharp(file, { failOn: "none" }).metadata();
    if (!exif) return null;
    const m = exif.toString("latin1").match(/(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/);
    if (!m) return null;
    const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000;
    return Number.isFinite(t) && +m[1] > 1990 ? t : null;
  } catch {
    return null;
  }
}

export type AutoCorrection = { v?: number; exposure: number; warmth: number; tint: number; contrast: number; vibrance: number; shadows: number; highlights: number };

const r2 = (x: number) => Math.round(x * 100) / 100;

/**
 * Per-photo correction from the photo's own statistics, applied before the studio's Look:
 * - exposure: lift or lower mean brightness toward a balanced 0.45 (in stops)
 * - warmth: grey-world white balance, cancels orange or blue casts
 * - contrast: flat or hazy frames (low tonal spread) get more contrast, harsh frames get a little less
 * - vibrance: dull, low-chroma frames get muted colours lifted (vibrance protects skin and already saturated colours)
 * - highlights / shadows: recover clipped skies and windows, open up crushed shadows
 * Contrast is estimated after the exposure fix, so a dark photo is not double corrected; clipping uses the original pixels.
 */
export function autoCorrection(data: Buffer | Uint8Array, n: number, exposure: number, mr: number, mb: number): AutoCorrection {
  const stops = clamp(Math.log2(0.45 / Math.max(exposure, 0.03)) * 0.8, -1.5, 1.5);
  const gain = Math.pow(2, stops);
  let s = 0, s2 = 0, chroma = 0, hi = 0, lo = 0, sr = 0, sg = 0, sb = 0, nn = 0;
  for (let i = 0, o = 0; i < n; i++, o += 3) {
    const r = data[o], g = data[o + 1], b = data[o + 2];
    const y0 = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const c = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
    // colour cast is measured on near-neutral midtones only (walls, shirts, ceilings): LED screens, stage lights and clipped areas would fool it
    if (c < 0.3 && y0 > 0.08 && y0 < 0.92) { sr += r; sg += g; sb += b; nn++; }
    const y = Math.min(1, y0 * gain); // tonal spread is judged after the exposure fix
    s += y; s2 += y * y;
    chroma += (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
    if (y0 > 0.97) hi++; // clipping is judged on the original pixels: lowering exposure does not bring detail back
    if (y0 < 0.04) lo++;
  }
  const mean = s / n, sd = Math.sqrt(Math.max(0, s2 / n - mean * mean));
  const mc = chroma / n, hiF = hi / n, loF = lo / n;
  // Green/magenta cast (stage LEDs, fluorescent tubes): grey-world on the green channel, corrected only part way so skin never turns green
  const useN = nn >= n * 0.05; // too few neutral pixels: fall back to the whole frame
  const [cr, cg, cb] = useN ? [sr / nn, sg / nn, sb / nn] : [mr, (exposure * 255 - 0.299 * mr - 0.114 * mb) / 0.587, mb];
  const cast = (cg - (cr + cb) / 2) / Math.max((cr + cg + cb) / 3, 1);
  return {
    v: 2, // bump when the method changes so older photos are re-measured
    exposure: r2(stops),
    warmth: r2(clamp(((cb - cr) / Math.max(cr + cb, 1)) * 4, -1, 1) * 0.8),
    tint: r2(clamp(cast * 6, -0.6, 0.6)),
    contrast: r2(clamp(((0.21 - sd) / 0.21) * 0.6, -0.25, 0.4)),
    vibrance: r2(clamp(((0.2 - mc) / 0.2) * 0.5, -0.2, 0.35)),
    highlights: r2(-clamp((hiF - 0.01) * 10, 0, 0.6)),
    shadows: r2(clamp((loF - 0.02) * 8, 0, 0.5)),
  };
}

export interface Features {
  dhash: string; sharpness: number; exposure: number; auto: AutoCorrection; capturedAt: number | null;
}

export async function computeFeatures(file: string, sourceKey: string): Promise<Features> {
  const { data, info } = await sharp(file, { failOn: "none" })
    .rotate().resize({ width: 512, withoutEnlargement: false }).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const n = w * h;
  const gray = new Float32Array(n);
  let sr = 0, sg = 0, sb = 0;
  for (let i = 0, o = 0; i < n; i++, o += 3) {
    sr += data[o]; sg += data[o + 1]; sb += data[o + 2];
    gray[i] = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
  }
  // variance of Laplacian
  let sum = 0, sum2 = 0, cnt = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const l = gray[i - 1] + gray[i + 1] + gray[i - w] + gray[i + w] - 4 * gray[i];
      sum += l; sum2 += l * l; cnt++;
    }
  }
  const mean = sum / cnt;
  const sharpness = Math.round((sum2 / cnt - mean * mean) * 100) / 100;
  const exposure = Math.round((sg === 0 && sr === 0 && sb === 0 ? 0 : (0.299 * sr + 0.587 * sg + 0.114 * sb) / n / 255) * 1e4) / 1e4;
  // dHash 9x8 by area averaging
  const cell = new Float64Array(72);
  const cnts = new Float64Array(72);
  for (let y = 0; y < h; y++) {
    const cy = Math.min(7, Math.floor((y * 8) / h));
    for (let x = 0; x < w; x++) {
      const c = cy * 9 + Math.min(8, Math.floor((x * 9) / w));
      cell[c] += gray[y * w + x]; cnts[c]++;
    }
  }
  let bits = 0n;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    bits = (bits << 1n) | (cell[y * 9 + x] / cnts[y * 9 + x] > cell[y * 9 + x + 1] / cnts[y * 9 + x + 1] ? 1n : 0n);
  }
  const dhash = bits.toString(16).padStart(16, "0");
  const mr = sr / n, mb = sb / n;
  const auto = autoCorrection(data, n, exposure, mr, mb);
  // CLIP embedding
  if (ms.status === "ready" && !fs.existsSync(embedFile(sourceKey))) {
    const v = await embed(data, w, h);
    if (v) fs.writeFileSync(embedFile(sourceKey), Buffer.from(v.buffer, v.byteOffset, v.byteLength));
  }
  return { dhash, sharpness, exposure, auto, capturedAt: await captureTime(file) };
}

// ---------- grouping + suggestions ----------
const popcnt = (x: number) => {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};
export function hamming(a: string, b: string): number {
  return popcnt(parseInt(a.slice(0, 8), 16) ^ parseInt(b.slice(0, 8), 16)) + popcnt(parseInt(a.slice(8), 16) ^ parseInt(b.slice(8), 16));
}
const dot = (a: Float32Array, b: Float32Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

export interface AnalyzedPhoto {
  id: string; source_key: string; filename: string; dhash: string; sharpness: number; exposure: number; captured_at?: number | null;
}
export interface Verdict {
  id: string; blur: boolean; groupId: string | null; groupRank: number | null; suggestion: "keep" | "reject"; reasons: string[]; rating: number;
}

export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function decide(eventId: string, photos: AnalyzedPhoto[], embeddings: Map<string, Float32Array>): Verdict[] {
  const sorted = [...photos].sort((a, b) => (a.filename < b.filename ? -1 : a.filename > b.filename ? 1 : a.id < b.id ? -1 : 1));
  const n = sorted.length;
  const parent = sorted.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (a: number, b: number) => { parent[find(a)] = find(b); };
  const window = n > 600 ? 40 : n;
  const sim = (i: number, j: number) => {
    const a = embeddings.get(sorted[i].id), b = embeddings.get(sorted[j].id);
    return a && b ? dot(a, b) : null;
  };
  const gap = (i: number, j: number) => {
    const a = sorted[i].captured_at, b = sorted[j].captured_at;
    return a != null && b != null ? Math.abs(a - b) : null;
  };
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < Math.min(n, i + 1 + window); j++) {
      const hd = hamming(sorted[i].dhash, sorted[j].dhash);
      const s = sim(i, j);
      const dt = gap(i, j);
      const burst = s !== null && dt !== null && dt <= BURST_MAX_SECONDS && s >= BURST_SIM_THRESHOLD;
      if (hd <= DHASH_MAX_DISTANCE || (s !== null && s >= CLIP_SIM_THRESHOLD) || burst) union(i, j);
    }
  }
  const members = new Map<number, number[]>();
  sorted.forEach((_, i) => {
    const r = find(i);
    (members.get(r) ?? members.set(r, []).get(r)!).push(i);
  });
  const med = median(sorted.map((p) => p.sharpness));
  const blurThreshold = 0.35 * med;
  const isBlur = (p: AnalyzedPhoto) => med >= 8 && p.sharpness < blurThreshold;
  const out: Verdict[] = [];
  for (const idxs of members.values()) {
    const grp = idxs
      .map((i) => sorted[i])
      .sort((a, b) => b.sharpness - a.sharpness || Math.abs(a.exposure - 0.5) - Math.abs(b.exposure - 0.5) || (a.filename < b.filename ? -1 : 1));
    const minKey = grp.map((p) => p.source_key).sort()[0];
    const gid = grp.length > 1 ? `${eventId}_g_${minKey.slice(0, 8)}` : null;
    const best = grp[0];
    grp.forEach((p, k) => {
      const reasons: string[] = [];
      const blur = isBlur(p);
      let suggestion: "keep" | "reject" = "keep";
      if (blur) {
        suggestion = "reject";
        reasons.push(`Likely missed focus: sharpness ${Math.round(p.sharpness)} vs event median ${Math.round(med)}`);
      }
      if (grp.length > 1) {
        if (k === 0) {
          if (!blur) reasons.push(`Best frame in burst of ${grp.length} (sharpness ${Math.round(p.sharpness)})`);
        } else {
          suggestion = "reject";
          const bi = idxs.find((i) => sorted[i].id === best.id)!;
          const pi = idxs.find((i) => sorted[i].id === p.id)!;
          const s = sim(bi, pi);
          const hd = hamming(best.dhash, p.dhash);
          const dt = gap(bi, pi);
          const when = dt !== null && dt <= 60 ? `, ${dt} s apart` : "";
          const evidence = s !== null ? `CLIP similarity ${s.toFixed(2)}, perceptual distance ${hd}/64${when}` : `perceptual distance ${hd}/64${when}`;
          reasons.push(`Weaker frame in burst of ${grp.length}`);
          reasons.push(`Near-duplicate of ${best.filename} (${evidence})`);
        }
      } else if (!blur) {
        reasons.push("Unique frame, no near-duplicates");
      }
      const rating = suggestion === "reject" ? 1 : grp.length > 1 ? 4 : 3;
      out.push({ id: p.id, blur, groupId: gid, groupRank: gid ? k + 1 : null, suggestion, reasons, rating });
    });
  }
  return out;
}

// ---------- runner ----------
const active = new Map<string, { again: boolean }>();
export const generating = new Set<string>(); // events whose synthetic frames are still being generated
export const isAnalyzing = (eventId: string) => active.has(eventId) || generating.has(eventId);

export function queueAnalysis(db: DB, eventId: string): void {
  const a = active.get(eventId);
  if (a) { a.again = true; return; }
  const st = { again: false };
  active.set(eventId, st);
  db.prepare("UPDATE events SET analysis_status = 'running' WHERE id = ?").run(eventId);
  (async () => {
    try {
      await loadModel();
      do {
        st.again = false;
        await runOnce(db, eventId);
      } while (st.again);
    } catch (err) {
      console.error("[photos] analysis failed", err);
    } finally {
      active.delete(eventId);
      db.prepare("UPDATE events SET analysis_status = 'done' WHERE id = ?").run(eventId);
    }
  })();
}

async function runOnce(db: DB, eventId: string): Promise<void> {
  const todo = db.prepare("SELECT id, source_key, original_path FROM photos WHERE event_id = ? AND analyzed_at IS NULL ORDER BY filename, id").all(eventId) as Row[];
  let next = 0;
  const upd = db.prepare("UPDATE photos SET analyzed_at = ?, dhash = ?, sharpness = ?, exposure = ?, auto_json = ?, captured_at = ? WHERE id = ?");
  const worker = async () => {
    while (next < todo.length) {
      const p = todo[next++];
      try {
        const f = await computeFeatures(p.original_path, p.source_key);
        upd.run(new Date().toISOString(), f.dhash, f.sharpness, f.exposure, JSON.stringify(f.auto), f.capturedAt, p.id);
      } catch (err) {
        console.error(`[photos] cannot analyze ${p.original_path}:`, (err as Error).message);
        upd.run(new Date().toISOString(), "0000000000000000", 0, 0.5, null, null, p.id); // unreadable: still marked so the event completes
      }
      await yieldLoop();
    }
  };
  await Promise.all([worker(), worker()]);
  finalizeEvent(db, eventId);
}

export function finalizeEvent(db: DB, eventId: string): void {
  const rows = db.prepare("SELECT id, source_key, filename, dhash, sharpness, exposure, captured_at FROM photos WHERE event_id = ? AND analyzed_at IS NOT NULL").all(eventId) as unknown as AnalyzedPhoto[];
  const emb = new Map<string, Float32Array>();
  if (modelEnabled() && ms.status === "ready") {
    for (const r of rows) {
      const v = readEmbedding(r.source_key);
      if (v) emb.set(r.id, v);
    }
  }
  const verdicts = decide(eventId, rows, emb);
  const upd = db.prepare(
    "UPDATE photos SET blur_flag = ?, group_id = ?, group_rank = ?, ai_suggestion = ?, ai_reasons_json = ?, rating = CASE WHEN rating = 0 THEN ? ELSE rating END WHERE id = ?",
  );
  tx(db, () => {
    for (const v of verdicts) upd.run(v.blur ? 1 : 0, v.groupId, v.groupRank, v.suggestion, JSON.stringify(v.reasons), v.rating, v.id);
  });
}

export async function waitForAnalysis(db: DB, eventId: string, timeoutMs = 120000): Promise<void> {
  const t0 = Date.now();
  while (active.has(eventId) || generating.has(eventId)) {
    if (Date.now() - t0 > timeoutMs) throw new Error("analysis timeout");
    await new Promise((r) => setTimeout(r, 50));
  }
}

export { adjustFromIntents };

/** Photos analysed before per-photo contrast/colour/clipping existed get those values filled in, in the background. */
export async function backfillAutoCorrection(db: DB): Promise<number> {
  const rows = db.prepare(`SELECT id, original_path FROM photos WHERE auto_json IS NOT NULL AND auto_json NOT LIKE '%"v":2%'`).all() as Row[];
  const upd = db.prepare("UPDATE photos SET auto_json = ? WHERE id = ?");
  let done = 0;
  for (const r of rows) {
    try {
      if (!fs.existsSync(r.original_path as string)) continue;
      const { data, info } = await sharp(r.original_path as string, { failOn: "none" })
        .rotate().resize({ width: 512 }).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
      const n = info.width * info.height;
      let sr = 0, sg = 0, sb = 0;
      for (let o = 0; o < n * 3; o += 3) { sr += data[o]; sg += data[o + 1]; sb += data[o + 2]; }
      const exposure = (0.299 * sr + 0.587 * sg + 0.114 * sb) / n / 255;
      upd.run(JSON.stringify(autoCorrection(data, n, exposure, sr / n, sb / n)), r.id as string);
      done++;
    } catch { /* unreadable original: keep the old correction */ }
    await yieldLoop();
  }
  return done;
}
