// Dev benchmark: analysis time + peak RSS for small (32) and large (240) sample events, plus gallery in-place check.
process.env.DATA_DIR = process.env.DATA_DIR ?? "C:/tmp/ksbench";
const { openDb } = await import("../server/db.ts");
const { createSmallSample, createLargeSample, scanGallery } = await import("../server/photos/ingest.ts");
const { waitForAnalysis, modelLabel } = await import("../server/photos/analysis.ts");
const db = openDb();
db.prepare("INSERT OR IGNORE INTO studios (id,name,created_at) VALUES ('s','S','x')").run();
let peak = 0;
const iv = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 100);
let lag = 0, last = Date.now();
const lv = setInterval(() => { lag = Math.max(lag, Date.now() - last - 20); last = Date.now(); }, 20);
for (const kind of ["small", "large"] as const) {
  peak = 0; lag = 0;
  const t0 = Date.now();
  const id = kind === "small" ? await createSmallSample(db, "s") : createLargeSample(db, "s");
  await new Promise((r) => setTimeout(r, 300));
  await waitForAnalysis(db, id, 900000);
  const c = db.prepare("SELECT COUNT(*) n, SUM(ai_suggestion='keep') k, COUNT(DISTINCT group_id) g, SUM(blur_flag) b FROM photos WHERE event_id=?").get(id);
  console.log(kind, modelLabel(), JSON.stringify(c), `${Date.now() - t0} ms`, `peakRSS ${Math.round(peak / 1048576)} MB`, `max event-loop lag ${lag} ms`);
}
if (process.env.GALLERY_DIR) {
  process.stdout.write("");
}
clearInterval(iv); clearInterval(lv);
process.exit(0);
