// Runs the analysis on samples/ (no DB) and prints keep counts. Usage: node --import tsx scripts/check-samples.ts [dir]
import fs from "node:fs";
import path from "node:path";
import { computeFeatures, decide, loadModel, modelLabel, modelStatus, type AnalyzedPhoto } from "../server/photos/analysis.ts";
import { EMBED_DIR } from "../server/photos/util.ts";

const dir = path.resolve(process.argv[2] ?? "samples");
const t0 = Date.now();
await loadModel();
console.log("model:", modelLabel(), modelStatus().status, `loaded in ${Date.now() - t0}ms`);
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".jpg")).sort();
const photos: AnalyzedPhoto[] = [];
const emb = new Map<string, Float32Array>();
for (const f of files) {
  const key = f; // stable key for the check
  const ft = await computeFeatures(path.join(dir, f), `chk_${key}`);
  photos.push({ id: f, source_key: key, filename: f, ...ft });
  const b = fs.existsSync(path.join(EMBED_DIR, `chk_${key}.f32`)) ? fs.readFileSync(path.join(EMBED_DIR, `chk_${key}.f32`)) : null;
  if (b) emb.set(f, new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4).slice());
}
const v = decide("chk", photos, emb);
const keeps = v.filter((x) => x.suggestion === "keep").length;
console.log(`photos ${files.length}  keeps ${keeps}  rejects ${v.length - keeps}  blur ${v.filter((x) => x.blur).length}  groups ${new Set(v.map((x) => x.groupId).filter(Boolean)).size}  embeddings ${emb.size}`);
for (const x of v.sort((a, b) => (a.id < b.id ? -1 : 1))) if (x.suggestion === "reject" || x.groupId) console.log(x.id, x.suggestion, x.reasons.join(" | "));
console.log("rss MB", Math.round(process.memoryUsage().rss / 1048576), "ms", Date.now() - t0);
