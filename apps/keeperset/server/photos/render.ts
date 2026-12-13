// Real pixel pipeline: sharp for decode/resize/denoise/sharpen/encode, a JS LUT pass for tone/colour.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { EditPreset, PhotoAdjust } from "../../shared/contract.ts";
import { CACHE_DIR, clamp, fsyncWrite } from "./util.ts";

// Older analyses stored only exposure and warmth; the other per-photo fields default to 0.
export interface Auto { exposure: number; warmth: number; tint?: number; contrast?: number; vibrance?: number; shadows?: number; highlights?: number }
export interface Edit {
  stops: number; warmth: number; tint: number; contrast: number; highlights: number; shadows: number;
  saturation: number; vibrance: number; bw: boolean; nr: number; sharpen: number; straighten: number; cropScale: number;
  clarity: number; dehaze: number; fade: number; vignette: number;
  gradeSH: number; gradeS: number; gradeHH: number; gradeH: number; gradeBal: number;
}

export function effectiveEdit(preset: EditPreset, adjust: PhotoAdjust, auto: Auto | null): Edit {
  const a: Auto = preset.autoCorrect && auto ? auto : { exposure: 0, warmth: 0 };
  return {
    stops: clamp(preset.exposure + (adjust.exposure ?? 0) + a.exposure, -3, 3),
    warmth: clamp(preset.warmth + (adjust.warmth ?? 0) + a.warmth, -1.5, 1.5),
    tint: clamp(preset.tint + (adjust.tint ?? 0) + (a.tint ?? 0), -1, 1),
    contrast: clamp(preset.contrast + (adjust.contrast ?? 0) + (a.contrast ?? 0), -1, 1),
    highlights: clamp(preset.highlights + (adjust.highlights ?? 0) + (a.highlights ?? 0), -1, 1),
    shadows: clamp(preset.shadows + (adjust.shadows ?? 0) + (a.shadows ?? 0), -1, 1),
    saturation: preset.saturation,
    vibrance: clamp(preset.vibrance + (adjust.vibrance ?? 0) + (a.vibrance ?? 0), -1, 1),
    bw: preset.blackAndWhite || Boolean(adjust.blackAndWhite),
    nr: preset.noiseReduction, sharpen: preset.sharpening, straighten: preset.straighten,
    cropScale: clamp(adjust.cropScale ?? 1, 0.7, 1),
    clarity: preset.clarity ?? 0, dehaze: preset.dehaze ?? 0, fade: preset.fade ?? 0, vignette: preset.vignette ?? 0,
    gradeSH: preset.gradeShadowsHue ?? 210, gradeS: preset.gradeShadows ?? 0,
    gradeHH: preset.gradeHighlightsHue ?? 40, gradeH: preset.gradeHighlights ?? 0, gradeBal: preset.gradeBalance ?? 0,
  };
}

export const isIdentity = (e: Edit) =>
  e.stops === 0 && e.warmth === 0 && e.tint === 0 && e.contrast === 0 && e.highlights === 0 && e.shadows === 0 &&
  e.saturation === 0 && e.vibrance === 0 && !e.bw && e.nr === 0 && e.sharpen === 0 && e.straighten === 0 && e.cropScale === 1 &&
  e.clarity === 0 && e.dehaze === 0 && e.fade === 0 && e.vignette === 0 && e.gradeS === 0 && e.gradeH === 0;

const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

function buildLut(gain: number, e: Edit): Uint8Array {
  const lut = new Uint8Array(256);
  const a = 1 + (e.contrast + 0.25 * e.dehaze) * 0.7;
  for (let i = 0; i < 256; i++) {
    let v = (i / 255) * gain;
    v = (v - 0.5) * a + 0.5;
    v += e.shadows * 0.28 * (1 - smooth(0, 0.55, v)) * smooth(-0.05, 0.12, v);
    v += e.highlights * 0.28 * smooth(0.45, 1, v);
    if (e.dehaze > 0) { const bp = 0.07 * e.dehaze; v = (v - bp) / (1 - bp); } // pull the hazy black point down
    if (e.fade > 0) v = 0.13 * e.fade + v * (1 - 0.13 * e.fade); // matte: lifted blacks
    lut[i] = Math.round(clamp(v, 0, 1) * 255);
  }
  return lut;
}

/** Hue (degrees) to a zero-mean RGB offset direction, so grading shifts colour without shifting brightness much. */
function hueDir(h: number): [number, number, number] {
  const f = (n: number) => { const k = (n + h / 30) % 12; return 0.5 - 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  const r = f(0), g = f(8), b = f(4), m = (r + g + b) / 3;
  return [r - m, g - m, b - m];
}

/** Applies tone/colour in place on an interleaved 3-channel buffer. width/height enable the vignette. */
export function applyLook(buf: Buffer, e: Edit, width = 0, height = 0): void {
  const m = Math.pow(2, e.stops);
  const gr = m * (1 + 0.2 * e.warmth);
  const gg = m * (1 - 0.1 * e.tint);
  const gb = m * (1 - 0.2 * e.warmth);
  const lr = buildLut(gr, e), lg = buildLut(gg, e), lb = buildLut(gb, e);
  const sat = e.saturation + 0.2 * e.dehaze; // haze washes colour out too
  const colour = sat !== 0 || e.vibrance !== 0 || e.bw;
  const grading = !e.bw && (e.gradeS > 0 || e.gradeH > 0);
  const [sr, sg, sb] = hueDir(e.gradeSH), [hr, hg, hb] = hueDir(e.gradeHH);
  const split = 0.5 + 0.25 * e.gradeBal;
  const vig = e.vignette > 0 && width > 0 && height > 0;
  const cx = width / 2, cy = height / 2, inv = vig ? 1 / (cx * cx + cy * cy) : 0;
  for (let o = 0, px = 0; o < buf.length; o += 3, px++) {
    let r = lr[buf[o]], g = lg[buf[o + 1]], b = lb[buf[o + 2]];
    if (colour) {
      const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (e.bw) {
        r = g = b = y;
      } else {
        const chroma = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
        const k = (1 + sat) * (1 + e.vibrance * (1 - chroma));
        r = y + (r - y) * k; g = y + (g - y) * k; b = y + (b - y) * k;
      }
    }
    if (grading) { // split toning / colour grading: tint shadows and highlights separately
      const y = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      const ws = e.gradeS * 70 * (1 - smooth(0, split + 0.15, y));
      const wh = e.gradeH * 70 * smooth(split - 0.15, 1, y);
      r += sr * ws + hr * wh; g += sg * ws + hg * wh; b += sb * ws + hb * wh;
    }
    if (vig) {
      const x = px % width, yy = (px - x) / width;
      const d = ((x - cx) * (x - cx) + (yy - cy) * (yy - cy)) * inv;
      const f = 1 - 0.55 * e.vignette * smooth(0.25, 1, d);
      r *= f; g *= f; b *= f;
    }
    buf[o] = r < 0 ? 0 : r > 255 ? 255 : r;
    buf[o + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
    buf[o + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
  }
}

/**
 * Clarity: local midtone contrast. Adds back (pixel minus a wide blur) weighted toward midtones,
 * so texture and faces gain punch while skies and deep shadows are left alone. Negative values soften.
 */
async function applyClarity(data: Buffer, w: number, h: number, amount: number): Promise<Buffer> {
  const sigma = Math.max(3, Math.min(30, Math.max(w, h) / 120));
  const blur = await sharp(data, { raw: { width: w, height: h, channels: 3 } }).blur(sigma).raw().toBuffer();
  const k = amount * 0.9;
  for (let o = 0; o < data.length; o += 3) {
    const y = (0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2]) / 255;
    const yb = (0.2126 * blur[o] + 0.7152 * blur[o + 1] + 0.0722 * blur[o + 2]) / 255;
    const d = (y - yb) * k * 4 * y * (1 - y) * 255;
    for (let c = 0; c < 3; c++) { const v = data[o + c] + d; data[o + c] = v < 0 ? 0 : v > 255 ? 255 : v; }
  }
  return data;
}

/**
 * Decode (auto-orient), crop, resize, edit. Returns a sharp pipeline holding the edited pixels, ready to encode.
 * longEdge 0 = no resize.
 */
export async function renderEdited(source: string | Buffer, e: Edit, longEdge: number): Promise<sharp.Sharp> {
  const meta = await sharp(source, { failOn: "none" }).metadata();
  let w = meta.width ?? 0, h = meta.height ?? 0;
  if ((meta.orientation ?? 1) >= 5) [w, h] = [h, w];
  let p = sharp(source, { failOn: "none" }).rotate();
  if (e.cropScale < 1 && w && h) {
    const cw = Math.round(w * e.cropScale), ch = Math.round(h * e.cropScale);
    p = p.extract({ left: Math.floor((w - cw) / 2), top: Math.floor((h - ch) / 2), width: cw, height: ch });
    w = cw; h = ch;
  }
  if (longEdge > 0 && Math.max(w, h) > longEdge) {
    p = p.resize({ width: w >= h ? longEdge : undefined, height: h > w ? longEdge : undefined, fit: "inside", withoutEnlargement: true });
  }
  let { data, info } = await p.removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  if (!isIdentity({ ...e, nr: 0, sharpen: 0, straighten: 0, cropScale: 1, clarity: 0 })) applyLook(data, e, info.width, info.height);
  if (e.clarity !== 0 || e.dehaze > 0) data = await applyClarity(data, info.width, info.height, e.clarity + 0.3 * e.dehaze);
  let out = sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } });
  if (e.straighten !== 0) {
    const rotated = await out.rotate(e.straighten, { background: "#000" }).raw().toBuffer({ resolveWithObject: true });
    const m = Math.ceil(((rotated.info.width + rotated.info.height) / 2) * Math.abs(Math.sin((e.straighten * Math.PI) / 180)) * 1.05);
    const cw = Math.max(16, rotated.info.width - 2 * m), ch = Math.max(16, rotated.info.height - 2 * m);
    out = sharp(rotated.data, { raw: { width: rotated.info.width, height: rotated.info.height, channels: rotated.info.channels } })
      .extract({ left: Math.floor((rotated.info.width - cw) / 2), top: Math.floor((rotated.info.height - ch) / 2), width: cw, height: ch });
  }
  if (e.nr > 0) out = out.median(e.nr > 0.6 ? 5 : 3);
  if (e.sharpen > 0) out = out.sharpen({ sigma: 0.6 + e.sharpen * 0.8, m1: 0.6 + e.sharpen, m2: 1.5 });
  return out;
}

// ---------- cached preview variants ----------
const inflight = new Map<string, Promise<string>>();

async function cached(key: string, make: () => Promise<Buffer>): Promise<string> {
  const file = path.join(CACHE_DIR, `${key}.jpg`);
  if (fs.existsSync(file)) return file;
  let p = inflight.get(file);
  if (!p) {
    p = (async () => {
      fsyncWrite(file, await make());
      return file;
    })().finally(() => inflight.delete(file));
    inflight.set(file, p);
  }
  return p;
}

const h8 = (s: string) => crypto.createHash("sha1").update(s).digest("hex").slice(0, 12);

export interface PhotoForRender {
  id: string; source_key: string; original_path: string; adjust: PhotoAdjust; auto: Auto | null;
}

export async function previewFile(photo: PhotoForRender, variant: "thumb" | "original" | "edited", preset: EditPreset): Promise<string> {
  if (!fs.existsSync(photo.original_path)) throw Object.assign(new Error("original file missing"), { status: 410 });
  const base = `${photo.source_key.slice(0, 16)}-${photo.id}`;
  if (variant === "thumb") {
    return cached(`${base}-thumb`, async () =>
      sharp(photo.original_path, { failOn: "none" }).rotate().resize({ width: 480, height: 480, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer());
  }
  const orig = await cached(`${base}-p1600`, async () =>
    sharp(photo.original_path, { failOn: "none" }).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).toColourspace("srgb").jpeg({ quality: 85 }).toBuffer());
  if (variant === "original") return orig;
  const e = effectiveEdit(preset, photo.adjust, photo.auto);
  return cached(`${base}-edited-${h8(JSON.stringify(e))}`, async () => {
    const pipe = await renderEdited(orig, e, 1600);
    return pipe.jpeg({ quality: 85 }).toBuffer();
  });
}
