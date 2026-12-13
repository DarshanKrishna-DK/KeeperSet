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

export interface Features {
  dhash: string; sharpness: number; exposure: number; auto: { exposure: number; warmth: number }; capturedAt: number | null;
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
  const auto = {
    exposure: Math.round(clamp(Math.log2(0.45 / Math.max(exposure, 0.03)) * 0.8, -1.5, 1.5) * 100) / 100,
    warmth: Math.round(clamp(((mb - mr) / Math.max(mr + mb, 1)) * 4, -1, 1) * 0.8 * 100) / 100,
  };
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
