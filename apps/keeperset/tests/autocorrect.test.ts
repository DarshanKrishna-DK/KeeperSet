import { describe, expect, it } from "vitest";
import { autoCorrection } from "../server/photos/analysis.ts";
import { effectiveEdit } from "../server/photos/render.ts";
import { eventPreset, normalizeAdjust, parsePreset } from "../server/photos/looks.ts";

const img = (n: number, px: (i: number) => [number, number, number]) => {
  const d = new Uint8Array(n * 3);
  let sr = 0, sg = 0, sb = 0;
  for (let i = 0; i < n; i++) { const [r, g, b] = px(i); d[i * 3] = r; d[i * 3 + 1] = g; d[i * 3 + 2] = b; sr += r; sg += g; sb += b; }
  const exposure = (0.299 * sr + 0.587 * sg + 0.114 * sb) / n / 255;
  return autoCorrection(d, n, exposure, sr / n, sb / n);
};

describe("per-photo auto-correction", () => {
  it("adds contrast and vibrance to a flat, dull frame", () => {
    const a = img(1000, (i) => { const v = 110 + (i % 10); return [v, v, v - 4]; });
    expect(a.contrast).toBeGreaterThan(0.2);
    expect(a.vibrance).toBeGreaterThan(0.2);
  });
  it("reduces contrast a little on a harsh frame and recovers clipped highlights and crushed shadows", () => {
    const a = img(1000, (i) => (i % 2 ? [255, 255, 255] : [2, 2, 2]));
    expect(a.contrast).toBeLessThan(0);
    expect(a.highlights).toBeLessThan(0);
    expect(a.shadows).toBeGreaterThan(0);
  });
  it("cools an orange cast and lifts a dark frame", () => {
    const a = img(1000, (i) => [90 + (i % 40), 60 + (i % 30), 30 + (i % 20)]);
    expect(a.exposure).toBeGreaterThan(0);
    expect(a.warmth).toBeLessThan(0);
  });
  it("adds green to a magenta stage-light cast, and removes green from a fluorescent cast, only part way", () => {
    const magenta = img(1000, (i) => [150 + (i % 30), 90 + (i % 30), 150 + (i % 30)]);
    expect(magenta.tint).toBeLessThan(0); // negative tint adds green
    expect(magenta.tint).toBeGreaterThanOrEqual(-0.6);
    const green = img(1000, (i) => [100 + (i % 30), 140 + (i % 30), 100 + (i % 30)]);
    expect(green.tint).toBeGreaterThan(0);
    const neutral = img(1000, (i) => { const v = 60 + (i % 120); return [v, v, v]; });
    expect(neutral.tint).toBe(0);
  });
  it("is applied on top of the Look only when auto-correct is on, and old analyses still work", () => {
    const look = { ...parsePreset(null), contrast: 0.1, vibrance: 0.1 };
    const on = effectiveEdit({ ...look, autoCorrect: true }, {}, { exposure: 0.5, warmth: 0, contrast: 0.2, vibrance: 0.1, shadows: 0.1, highlights: -0.2 });
    expect(on.contrast).toBeCloseTo(0.3); expect(on.vibrance).toBeCloseTo(0.2); expect(on.highlights).toBeCloseTo(-0.2); expect(on.stops).toBeCloseTo(0.5);
    const off = effectiveEdit({ ...look, autoCorrect: false }, {}, { exposure: 0.5, warmth: 0, contrast: 0.2 });
    expect(off.contrast).toBeCloseTo(0.1); expect(off.stops).toBeCloseTo(0);
    const legacy = effectiveEdit({ ...look, autoCorrect: true }, {}, { exposure: 0.3, warmth: 0.1 });
    expect(legacy.contrast).toBeCloseTo(0.1); expect(legacy.stops).toBeCloseTo(0.3);
  });
  it("starts every new event on the automatic Look, and keeps a Look the photographer chose", () => {
    expect(eventPreset(null).autoCorrect).toBe(true);
    expect(eventPreset(JSON.stringify({ ...parsePreset(null), name: "Mine", autoCorrect: false })).autoCorrect).toBe(false);
  });
  it("adds the photographer's per-photo offsets on top of the automatic correction, and can undo it", () => {
    const auto = { exposure: 0.4, warmth: -0.3, tint: -0.2, contrast: 0.1, vibrance: 0.1, shadows: 0.2, highlights: -0.2 };
    const look = eventPreset(null);
    const e = effectiveEdit(look, normalizeAdjust({ exposure: 0.1, highlights: -0.1, tint: 0.2 }), auto);
    expect(e.stops).toBeCloseTo(0.5);
    expect(e.highlights).toBeCloseTo(-0.3);
    expect(e.tint).toBeCloseTo(0);
    const undo = effectiveEdit(look, normalizeAdjust({ warmth: 0.3, shadows: -0.2 }), auto);
    expect(undo.warmth).toBeCloseTo(0);
    expect(undo.shadows).toBeCloseTo(0);
  });
});
