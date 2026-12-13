// Generates the bundled synthetic sample set into apps/keeperset/samples/. Run: npm run samples
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { manifest, renderFrame } from "../server/photos/synth.ts";

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../samples");
fs.mkdirSync(out, { recursive: true });
for (const f of fs.readdirSync(out)) if (f.endsWith(".jpg")) fs.unlinkSync(path.join(out, f));
let total = 0;
for (const f of manifest("small")) {
  const buf = await renderFrame(f.seed, { ...f.opts, quality: 78 });
  fs.writeFileSync(path.join(out, f.name), buf);
  total += buf.length;
  console.log(f.name, f.role, `seed ${f.seed}`, `${(buf.length / 1024).toFixed(0)} KB`);
}
console.log(`total ${(total / 1048576).toFixed(2)} MB`);
