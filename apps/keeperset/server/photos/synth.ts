// Procedural, clearly synthetic "event" frames (no real people): stage gradients, silhouettes, bokeh.
import sharp from "sharp";

function rng(seed: number) {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hsl = (h: number, s: number, l: number) => `hsl(${Math.round(h) % 360},${Math.round(s)}%,${Math.round(l)}%)`;

const W = 1600, H = 1067;

function person(x: number, y: number, s: number, fill: string): string {
  return `<g fill="${fill}"><circle cx="${x}" cy="${y - 62 * s}" r="${22 * s}"/><rect x="${x - 30 * s}" y="${y - 36 * s}" width="${60 * s}" height="${110 * s}" rx="${24 * s}"/></g>`;
}

export function sceneSvg(seed: number): string {
  const r = rng(seed);
  const kind = seed % 6;
  const hue = (seed * 47 + r() * 30) % 360;
  const bgTop = hsl(hue, 55 + r() * 25, 10 + r() * 14);
  const bgBot = hsl((hue + 40 + r() * 50) % 360, 45 + r() * 30, 22 + r() * 22);
  const accent = hsl((hue + 150 + r() * 60) % 360, 80, 60);
  const dark = hsl(hue, 30, 5);
  let body = "";
  // bokeh
  const nb = 12 + Math.floor(r() * 18);
  for (let i = 0; i < nb; i++) {
    const bx = r() * W, by = r() * H * 0.7, br = 18 + r() * 60;
    body += `<circle cx="${bx.toFixed(0)}" cy="${by.toFixed(0)}" r="${br.toFixed(0)}" fill="${hsl((hue + r() * 80) % 360, 90, 70)}" opacity="${(0.1 + r() * 0.25).toFixed(2)}"/>`;
  }
  if (kind === 0) {
    // stage with presenter + spotlight cone
    const px = 500 + r() * 600;
    body += `<polygon points="${px - 40},0 ${px + 40},0 ${px + 260},${H} ${px - 260},${H}" fill="${accent}" opacity="0.18"/>`;
    body += `<rect x="0" y="${H * 0.78}" width="${W}" height="${H * 0.22}" fill="${dark}"/>`;
    body += `<rect x="${px + 120}" y="${H * 0.55}" width="120" height="${H * 0.25}" fill="${hsl(hue, 20, 18)}"/>`;
    body += person(px, H * 0.74, 3.2 + r(), dark);
    body += `<rect x="${W * 0.1}" y="${H * 0.12}" width="${W * 0.8}" height="70" rx="10" fill="${accent}" opacity="0.8"/>`;
  } else if (kind === 1) {
    // audience rows seen from behind, bright screen
    body += `<rect x="${W * 0.2}" y="${H * 0.08}" width="${W * 0.6}" height="${H * 0.38}" fill="${hsl(hue + 20, 70, 70)}" opacity="0.85"/>`;
    for (let row = 0; row < 4; row++) {
      const y = H * (0.62 + row * 0.1), s = 1.3 + row * 0.35;
      for (let x = -40 + r() * 60; x < W; x += 95 * s * 0.8) body += person(x, y, s * (0.9 + r() * 0.2), dark);
    }
  } else if (kind === 2) {
    // networking cluster
    const cx = 300 + r() * 1000, cy = H * 0.62;
    const k = 4 + Math.floor(r() * 5);
    for (let i = 0; i < k; i++) body += person(cx + (r() - 0.5) * 520, cy + (r() - 0.5) * 120, 2.2 + r() * 1.2, hsl(hue + i * 25, 25, 10 + r() * 12));
    body += `<rect x="0" y="${H * 0.86}" width="${W}" height="${H * 0.14}" fill="${dark}" opacity="0.8"/>`;
  } else if (kind === 3) {
    // booth + banner
    const bx = 150 + r() * 500;
    body += `<rect x="${bx}" y="${H * 0.15}" width="${500 + r() * 400}" height="${H * 0.55}" fill="${accent}" opacity="0.9"/>`;
    body += `<text x="${bx + 40}" y="${H * 0.35}" font-family="sans-serif" font-size="90" font-weight="700" fill="${dark}">NORTHLIGHT</text>`;
    body += `<text x="${bx + 40}" y="${H * 0.45}" font-family="sans-serif" font-size="46" fill="${dark}">SYNTHETIC EXPO ${seed}</text>`;
    body += `<rect x="0" y="${H * 0.8}" width="${W}" height="${H * 0.2}" fill="${dark}"/>`;
    body += person(bx + 700 + r() * 200, H * 0.76, 3 + r(), dark);
  } else if (kind === 4) {
    // panel of 3-4 on stage
    const k = 3 + Math.floor(r() * 2);
    body += `<rect x="0" y="${H * 0.1}" width="${W}" height="${H * 0.35}" fill="${hsl(hue, 60, 30)}" opacity="0.7"/>`;
    for (let i = 0; i < k; i++) {
      const x = W * (0.2 + (0.6 * i) / (k - 1));
      body += `<rect x="${x - 70}" y="${H * 0.66}" width="140" height="${H * 0.14}" rx="20" fill="${hsl(hue + 10, 30, 16)}"/>`;
      body += person(x, H * 0.66, 2.4 + r() * 0.5, dark);
    }
    body += `<rect x="0" y="${H * 0.82}" width="${W}" height="${H * 0.18}" fill="${dark}"/>`;
  } else {
    // round tables
    for (let i = 0; i < 4; i++) {
      const tx = 200 + i * 380 + r() * 80, ty = H * (0.55 + r() * 0.25), tr = 90 + r() * 60;
      body += `<ellipse cx="${tx}" cy="${ty}" rx="${tr * 1.5}" ry="${tr * 0.5}" fill="${hsl(hue + 20, 30, 24)}"/>`;
      body += person(tx - tr, ty - 20, 1.8, dark) + person(tx + tr, ty - 20, 1.8, dark);
      body += `<circle cx="${tx}" cy="${ty - 14}" r="14" fill="${accent}"/>`;
    }
  }
  // extra unique marks so every seed is its own frame
  for (let i = 0; i < 6; i++) body += `<rect x="${(r() * W).toFixed(0)}" y="${(r() * H).toFixed(0)}" width="${(40 + r() * 160).toFixed(0)}" height="${(10 + r() * 40).toFixed(0)}" fill="${hsl(hue + r() * 120, 70, 50)}" opacity="0.25"/>`;
  return `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${bgTop}"/><stop offset="1" stop-color="${bgBot}"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#g)"/><g>${body}</g>`;
}

export interface FrameOpts {
  w?: number; h?: number; dx?: number; dy?: number; zoom?: number; gain?: number; soften?: number; blur?: number; grain?: number; quality?: number; frame?: number;
}

export async function renderFrame(seed: number, o: FrameOpts = {}): Promise<Buffer> {
  const w = o.w ?? W, h = o.h ?? H;
  const z = o.zoom ?? 1;
  const inner = sceneSvg(seed);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${W} ${H}"><g transform="translate(${(W / 2) * (1 - z) + (o.dx ?? 0)} ${(H / 2) * (1 - z) + (o.dy ?? 0)}) scale(${z})">${inner}</g>` +
    `<text x="24" y="${H - 22}" font-family="sans-serif" font-size="26" fill="#fff" opacity="0.55">SYNTHETIC SAMPLE - NO REAL PEOPLE</text></svg>`;
  let img = sharp(Buffer.from(svg)).removeAlpha();
  let buf = await img.png().toBuffer();
  const grain = o.grain ?? 7;
  const frame = o.frame ?? 0;
  if (grain > 0) {
    const noise = await sharp({ create: { width: w, height: h, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: grain * 3 } } }).png().toBuffer();
    buf = await sharp(buf).composite([{ input: noise, blend: "overlay" }]).png().toBuffer();
  }
  img = sharp(buf);
  if (o.gain && o.gain !== 1) img = img.linear(o.gain, 0);
  const sigma = (o.blur ?? 0) + (o.soften ?? 0);
  if (sigma > 0.2) img = img.blur(sigma);
  void frame;
  return img.jpeg({ quality: o.quality ?? 78, mozjpeg: true }).toBuffer();
}

export interface Frame { name: string; seed: number; opts: FrameOpts; role: "single" | "burst" | "blurred" }

/** Deterministic manifest. small = 32 frames designed so the AI keeps exactly 25 (2 bursts of 3, 3 blurred, 23 singles). */
export function manifest(kind: "small" | "large"): Frame[] {
  const frames: Frame[] = [];
  const add = (f: Omit<Frame, "name">) => frames.push({ ...f, name: "" });
  const single = (seed: number) => add({ seed, opts: {}, role: "single" });
  const burst = (seed: number, size: number) => {
    for (let k = 0; k < size; k++)
      add({ seed, role: "burst", opts: { dx: k * 5 - 5, dy: k * 3 - 3, zoom: 1 + k * 0.006, gain: [1, 0.95, 1.05, 0.98][k % 4], soften: [0, 0.7, 1.3, 1.9][k % 4] } });
  };
  const blurred = (seed: number) => add({ seed, role: "blurred", opts: { blur: 9 } });
  if (kind === "small") {
    let s = 1;
    const order: (() => void)[] = [];
    for (let i = 0; i < 23; i++) { const sd = s++; order.push(() => single(sd)); }
    const b1 = s++, b2 = s++, bl = [s++, s++, s++];
    // spread bursts and blurred frames through the sequence
    const out: (() => void)[] = [];
    order.forEach((f, i) => {
      out.push(f);
      if (i === 5) out.push(() => burst(b1, 3));
      if (i === 9) out.push(() => blurred(bl[0]));
      if (i === 14) out.push(() => burst(b2, 3));
      if (i === 17) out.push(() => blurred(bl[1]));
      if (i === 21) out.push(() => blurred(bl[2]));
    });
    out.forEach((f) => f());
  } else {
    let s = 1000;
    for (let i = 0; i < 24; i++) {
      for (let j = 0; j < 4; j++) single(s++);
      burst(s++, 3 + (i % 2));
      if (i % 2 === 0) blurred(s++);
    }
    frames.length = Math.min(frames.length, 240);
    while (frames.length < 240) single(s++);
  }
  frames.forEach((f, i) => (f.name = `IMG_${String(i + 1).padStart(4, "0")}.jpg`));
  return frames;
}
