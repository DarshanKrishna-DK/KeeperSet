import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import { tempDataDir, boot } from "./photos-helpers.ts";

process.env.LOCAL_MODEL = "off";
tempDataDir();
const gal = fs.mkdtempSync(path.join(os.tmpdir(), "ks-gallery-"));
process.env.GALLERY_DIR = gal;

const sha = (f: string) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
let h: Awaited<ReturnType<typeof boot>>;
beforeAll(async () => { h = await boot(); });
afterAll(() => h?.close());

async function drop(name: string, color: string) {
  const f = path.join(gal, name);
  await sharp({ create: { width: 320, height: 200, channels: 3, background: color } }).jpeg().toFile(f);
  fs.utimesSync(f, new Date(Date.now() - 5000), new Date(Date.now() - 5000));
  return f;
}

describe("local gallery", () => {
  it("references files in place (read-only), reuses the event, and imports newly arrived files", async () => {
    const f1 = await drop("one.jpg", "#a33");
    const before = sha(f1);
    const r1 = await h.call("POST", "/api/events/gallery");
    const r2 = await h.call("POST", "/api/events/gallery");
    expect(r2.json.id).toBe(r1.json.id);
    const { scanGallery } = await import("../server/photos/ingest.ts");
    const { waitForAnalysis } = await import("../server/photos/analysis.ts");
    const count = () => (h.db.prepare("SELECT COUNT(*) AS n FROM photos WHERE event_id = ?").get(r1.json.id) as any).n;
    for (let i = 0; i < 100 && count() < 1; i++) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 300)); // let the route's background scan finish
    const f2 = await drop("two.jpg", "#3a3");
    expect(await scanGallery(h.db, r1.json.id)).toBe(1); // newly arrived file picked up
    await waitForAnalysis(h.db, r1.json.id);
    const d = (await h.call("GET", `/api/events/${r1.json.id}`)).json;
    expect(d.source).toBe("gallery");
    expect(d.photos).toHaveLength(2);
    const paths = h.db.prepare("SELECT original_path FROM photos WHERE event_id = ?").all(r1.json.id).map((r: any) => r.original_path).sort();
    expect(paths).toEqual([path.resolve(f1), path.resolve(f2)].sort());
    expect(sha(f1)).toBe(before); // never modified
    expect(fs.readdirSync(gal).sort()).toEqual(["one.jpg", "two.jpg"]); // nothing added or moved
  }, 60000);
});
