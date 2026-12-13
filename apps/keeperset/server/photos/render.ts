// Real pixel pipeline: sharp for decode/resize/denoise/sharpen/encode, a JS LUT pass for tone/colour.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { EditPreset, PhotoAdjust } from "../../shared/contract.ts";
import { CACHE_DIR, clamp, fsyncWrite } from "./util.ts";

export interface Auto { exposure: number; warmth: number }
export interface Edit {
  stops: number; warmth: number; tint: number; contrast: number; highlights: number; shadows: number;
  saturation: number; vibrance: number; bw: boolean; nr: number; sharpen: number; straighten: number; cropScale: number;
}

export function effectiveEdit(preset: EditPreset, adjust: PhotoAdjust, auto: Auto | null): Edit {
  const a = preset.autoCorrect && auto ? auto : { exposure: 0, warmth: 0 };
  return {
    stops: clamp(preset.exposure + (adjust.exposure ?? 0) + a.exposure, -3, 3),
    warmth: clamp(preset.warmth + (adjust.warmth ?? 0) + a.warmth, -1.5, 1.5),
    tint: preset.tint,
    contrast: clamp(preset.contrast + (adjust.contrast ?? 0), -1, 1),
    highlights: preset.highlights, shadows: preset.shadows, saturation: preset.saturation, vibrance: preset.vibrance,
    bw: preset.blackAndWhite || Boolean(adjust.blackAndWhite),
    nr: preset.noiseReduction, sharpen: preset.sharpening, straighten: preset.straighten,
    cropScale: clamp(adjust.cropScale ?? 1, 0.7, 1),
  };
}

export const isIdentity = (e: Edit) =>
  e.stops === 0 && e.warmth === 0 && e.tint === 0 && e.contrast === 0 && e.highlights === 0 && e.shadows === 0 &&
  e.saturation === 0 && e.vibrance === 0 && !e.bw && e.nr === 0 && e.sharpen === 0 && e.straighten === 0 && e.cropScale === 1;

const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

function buildLut(gain: number, e: Edit): Uint8Array {
  const lut = new Uint8Array(256);
  const a = 1 + e.contrast * 0.7;
  for (let i = 0; i < 256; i++) {
    let v = (i / 255) * gain;
    v = (v - 0.5) * a + 0.5;
    v += e.shadows * 0.28 * (1 - smooth(0, 0.55, v)) * smooth(-0.05, 0.12, v);
    v += e.highlights * 0.28 * smooth(0.45, 1, v);
    lut[i] = Math.round(clamp(v, 0, 1) * 255);
  }
  return lut;
}

/** Applies tone/colour in place on an interleaved 3-channel buffer. */
export function applyLook(buf: Buffer, e: Edit): void {
  const m = Math.pow(2, e.stops);
  const gr = m * (1 + 0.2 * e.warmth);
  const gg = m * (1 - 0.1 * e.tint);
  const gb = m * (1 - 0.2 * e.warmth);
  const lr = buildLut(gr, e), lg = buildLut(gg, e), lb = buildLut(gb, e);
  const colour = e.saturation !== 0 || e.vibrance !== 0 || e.bw;
  for (let o = 0; o < buf.length; o += 3) {
    let r = lr[buf[o]], g = lg[buf[o + 1]], b = lb[buf[o + 2]];
    if (colour) {
      const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (e.bw) {
        r = g = b = y;
      } else {
        const chroma = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
        const k = (1 + e.saturation) * (1 + e.vibrance * (1 - chroma));
        r = y + (r - y) * k; g = y + (g - y) * k; b = y + (b - y) * k;
      }
    }
    buf[o] = r < 0 ? 0 : r > 255 ? 255 : r;
    buf[o + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
    buf[o + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
  }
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
  if (!isIdentity({ ...e, nr: 0, sharpen: 0, straighten: 0, cropScale: 1 })) applyLook(data, e);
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
