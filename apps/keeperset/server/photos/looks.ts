import type { EditPreset, ExportSettings, Intent, PhotoAdjust } from "../../shared/contract.ts";
import { clamp, num } from "./util.ts";

export const DEFAULT_PRESET: EditPreset = {
  name: "Original", autoCorrect: false, exposure: 0, warmth: 0, tint: 0, contrast: 0, highlights: 0, shadows: 0,
  saturation: 0, vibrance: 0, noiseReduction: 0, sharpening: 0, blackAndWhite: false, straighten: 0,
  clarity: 0, dehaze: 0, fade: 0, vignette: 0, gradeShadowsHue: 210, gradeShadows: 0, gradeHighlightsHue: 40, gradeHighlights: 0, gradeBalance: 0,
};

/** Every new event starts here: each photo corrected from its own statistics, light noise reduction and output sharpening. */
export const AUTO_LOOK: EditPreset = { ...DEFAULT_PRESET, name: "Auto (each photo)", autoCorrect: true, noiseReduction: 0.15, sharpening: 0.3 };

export const BUILTIN_LOOKS: EditPreset[] = [
  AUTO_LOOK,
  DEFAULT_PRESET,
  { ...DEFAULT_PRESET, name: "Clean & bright", autoCorrect: true, exposure: 0.25, contrast: 0.12, highlights: -0.2, shadows: 0.25, vibrance: 0.15, noiseReduction: 0.2, sharpening: 0.35 },
  { ...DEFAULT_PRESET, name: "Warm conference", autoCorrect: true, exposure: 0.15, warmth: 0.35, tint: 0.05, contrast: 0.1, shadows: 0.15, saturation: 0.08, vibrance: 0.2, sharpening: 0.3 },
  { ...DEFAULT_PRESET, name: "Mono documentary", autoCorrect: true, contrast: 0.35, highlights: -0.1, shadows: 0.1, sharpening: 0.4, blackAndWhite: true, clarity: 0.25, vignette: 0.2 },
  // Event-specific: dark venues lit by coloured stage LEDs and haze
  { ...DEFAULT_PRESET, name: "Stage light rescue", autoCorrect: true, exposure: 0.3, highlights: -0.45, shadows: 0.35, saturation: -0.15, noiseReduction: 0.35, sharpening: 0.3, clarity: 0.15, dehaze: 0.3 },
  { ...DEFAULT_PRESET, name: "Crisp corporate", autoCorrect: true, exposure: 0.15, contrast: 0.15, highlights: -0.25, shadows: 0.2, vibrance: 0.1, noiseReduction: 0.15, sharpening: 0.4, clarity: 0.3, dehaze: 0.15 },
  { ...DEFAULT_PRESET, name: "Cinematic teal and orange", autoCorrect: true, contrast: 0.2, highlights: -0.15, saturation: -0.05, vibrance: 0.15, sharpening: 0.3, clarity: 0.2, fade: 0.08, vignette: 0.25, gradeShadowsHue: 190, gradeShadows: 0.35, gradeHighlightsHue: 32, gradeHighlights: 0.3 },
  { ...DEFAULT_PRESET, name: "Film warm fade", autoCorrect: true, warmth: 0.2, contrast: -0.05, saturation: -0.1, sharpening: 0.2, fade: 0.35, vignette: 0.15, gradeShadowsHue: 28, gradeShadows: 0.15, gradeHighlightsHue: 45, gradeHighlights: 0.2 },
  { ...DEFAULT_PRESET, name: "Airy pastel wedding", autoCorrect: true, exposure: 0.35, warmth: 0.1, contrast: -0.15, highlights: -0.15, shadows: 0.35, saturation: -0.1, vibrance: 0.1, sharpening: 0.2, fade: 0.2, gradeHighlightsHue: 30, gradeHighlights: 0.1 },
  { ...DEFAULT_PRESET, name: "Moody low key", exposure: -0.2, contrast: 0.3, highlights: -0.3, shadows: -0.1, saturation: -0.2, sharpening: 0.3, clarity: 0.15, vignette: 0.4, gradeShadowsHue: 220, gradeShadows: 0.2 },
];

export function normalizePreset(x: unknown): EditPreset {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const d = DEFAULT_PRESET;
  return {
    name: typeof o.name === "string" && o.name.trim() ? o.name.trim().slice(0, 60) : d.name,
    autoCorrect: Boolean(o.autoCorrect ?? d.autoCorrect),
    exposure: clamp(num(o.exposure), -2, 2),
    warmth: clamp(num(o.warmth), -1, 1),
    tint: clamp(num(o.tint), -1, 1),
    contrast: clamp(num(o.contrast), -1, 1),
    highlights: clamp(num(o.highlights), -1, 1),
    shadows: clamp(num(o.shadows), -1, 1),
    saturation: clamp(num(o.saturation), -1, 1),
    vibrance: clamp(num(o.vibrance), -1, 1),
    noiseReduction: clamp(num(o.noiseReduction), 0, 1),
    sharpening: clamp(num(o.sharpening), 0, 1),
    blackAndWhite: Boolean(o.blackAndWhite),
    straighten: clamp(num(o.straighten), -5, 5),
    clarity: clamp(num(o.clarity), -1, 1),
    dehaze: clamp(num(o.dehaze), 0, 1),
    fade: clamp(num(o.fade), 0, 1),
    vignette: clamp(num(o.vignette), 0, 1),
    gradeShadowsHue: ((num(o.gradeShadowsHue, d.gradeShadowsHue) % 360) + 360) % 360,
    gradeShadows: clamp(num(o.gradeShadows), 0, 1),
    gradeHighlightsHue: ((num(o.gradeHighlightsHue, d.gradeHighlightsHue) % 360) + 360) % 360,
    gradeHighlights: clamp(num(o.gradeHighlights), 0, 1),
    gradeBalance: clamp(num(o.gradeBalance), -1, 1),
  };
}

/** An event's Look: the saved one, or the automatic Look when the photographer has not chosen yet. */
export function eventPreset(json: string | null | undefined): EditPreset {
  return json ? parsePreset(json) : { ...AUTO_LOOK };
}

export function parsePreset(json: string | null | undefined): EditPreset {
  if (!json) return { ...DEFAULT_PRESET };
  try {
    return normalizePreset(JSON.parse(json));
  } catch {
    return { ...DEFAULT_PRESET };
  }
}

export function normalizeAdjust(x: unknown): PhotoAdjust {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const out: PhotoAdjust = {};
  if (o.exposure !== undefined) out.exposure = clamp(num(o.exposure), -2, 2);
  // the rest are offsets on top of the automatic correction, so they may need to undo it fully
  for (const k of ["warmth", "tint", "contrast", "highlights", "shadows", "vibrance"] as const) {
    if (o[k] !== undefined) out[k] = clamp(num(o[k]), -1.5, 1.5);
  }
  if (o.blackAndWhite) out.blackAndWhite = true;
  if (o.cropScale !== undefined) out.cropScale = clamp(num(o.cropScale, 1), 0.7, 1);
  return out;
}

export const ALL_INTENTS: Intent[] = [
  "brighten", "darken", "warmer", "cooler", "more_contrast", "black_and_white", "crop_tighter", "straighten_check",
  "needs_retouch", "client_favorite", "ask_client", "hero_shot",
];
export const HOLD_INTENTS: Intent[] = ["straighten_check", "needs_retouch", "ask_client"];

// Actionable intents map to real per-photo edits.
export function adjustFromIntents(intents: Intent[]): PhotoAdjust {
  const a: PhotoAdjust = {};
  for (const i of intents) {
    if (i === "brighten") a.exposure = (a.exposure ?? 0) + 0.5;
    if (i === "darken") a.exposure = (a.exposure ?? 0) - 0.5;
    if (i === "warmer") a.warmth = (a.warmth ?? 0) + 0.3;
    if (i === "cooler") a.warmth = (a.warmth ?? 0) - 0.3;
    if (i === "more_contrast") a.contrast = (a.contrast ?? 0) + 0.25;
    if (i === "black_and_white") a.blackAndWhite = true;
    if (i === "crop_tighter") a.cropScale = 0.85;
  }
  return normalizeAdjust(a);
}

export function defaultExportSettings(studioName: string): ExportSettings {
  return {
    format: "jpeg", longEdge: 0, quality: 90, fileNameTemplate: "{event}_{seq}", artist: studioName,
    copyright: `© ${new Date().getFullYear()} ${studioName}`, stripLocation: true, colorSpace: "srgb", proofWatermark: "",
  };
}

export function normalizeExportSettings(x: unknown, studioName: string): ExportSettings {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const d = defaultExportSettings(studioName);
  const le = Number(o.longEdge);
  return {
    format: (["jpeg", "webp", "avif", "png", "tiff"] as const).includes(o.format as "jpeg") ? (o.format as ExportSettings["format"]) : d.format,
    longEdge: ([0, 4096, 3000, 2048, 1600] as const).includes(le as 0) ? (le as ExportSettings["longEdge"]) : d.longEdge,
    quality: Math.round(clamp(num(o.quality, d.quality), 60, 100)),
    fileNameTemplate: typeof o.fileNameTemplate === "string" && o.fileNameTemplate.trim() ? o.fileNameTemplate.slice(0, 80) : d.fileNameTemplate,
    artist: typeof o.artist === "string" ? o.artist.slice(0, 120) : d.artist,
    copyright: typeof o.copyright === "string" ? o.copyright.slice(0, 200) : d.copyright,
    stripLocation: o.stripLocation === undefined ? true : Boolean(o.stripLocation),
    colorSpace: "srgb",
    proofWatermark: typeof o.proofWatermark === "string" ? o.proofWatermark.slice(0, 60) : "",
  };
}
