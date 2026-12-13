// Builds samples-event/ from the photographer's cleared shoot in Gallery/ (local only, never committed).
// Each frame is resized to a 2048 px long edge and re-encoded with ALL metadata removed except the
// capture time (no GPS, no device details), so burst grouping still works on the public demo.
// Usage: npm run samples:event [-- <source dir>]
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const src = path.resolve(process.argv[2] ?? path.join(import.meta.dirname, "../../../Gallery"));
const out = path.resolve(import.meta.dirname, "../samples-event");
fs.mkdirSync(out, { recursive: true });
const files = fs.readdirSync(src).filter((f) => /\.jpe?g$/i.test(f)).sort();
let i = 0;
for (const f of files) {
  const input = path.join(src, f);
  const { exif } = await sharp(input).metadata();
  const m = exif?.toString("latin1").match(/\d{4}:\d\d:\d\d \d\d:\d\d:\d\d/);
  const name = `event_${String(++i).padStart(2, "0")}.jpg`;
  // Pass 1 drops every input metadata block (including the embedded EXIF thumbnail); pass 2 adds only the capture time.
  const clean = await sharp(input, { failOn: "none" }).rotate().resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 82, mozjpeg: true }).toBuffer();
  let img = sharp(clean);
  if (m) img = img.withExif({ IFD0: { DateTime: m[0] }, IFD2: { DateTimeOriginal: m[0] } });
  await img.jpeg({ quality: 82, mozjpeg: true }).toFile(path.join(out, name));
}
console.log(`wrote ${files.length} frames to ${out}`);
