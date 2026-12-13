import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import { unzipSync } from "fflate";
import { tempDataDir, boot } from "./photos-helpers.ts";

process.env.LOCAL_MODEL = "off";
const dir = tempDataDir();

let h: Awaited<ReturnType<typeof boot>>;
let token = "";
let otherToken = "";
let eventId = "";
const exportIds: string[] = [];

async function makeEvent(name: string, colors: string[]) {
  const ev = (await h.call("POST", "/api/events", { name })).json;
  const fd = new FormData();
  for (const [i, c] of colors.entries()) {
    const png = await sharp({ create: { width: 64 + i, height: 48, channels: 3, background: c } }).png().toBuffer();
    fd.append("files", new Blob([new Uint8Array(png)], { type: "image/png" }), `P${i}.png`);
  }
  await fetch(`${h.base}/api/events/${ev.id}/photos`, { method: "POST", body: fd, headers: { cookie: h.cookieHeader() } });
  // Insert succeeded exports directly (no billing involved): the favourites feature only reads them.
  const batch = `b-${ev.id}`;
  h.db.prepare("INSERT INTO export_batches (id, studio_id, event_id, approved_count, unit_price_cents, max_cents, status, created_at) VALUES (?,?,?,?,?,?,?,?)").run(batch, h.studioId, ev.id, colors.length, 5, 0, "done", new Date().toISOString());
  const ids: string[] = [];
  for (const p of h.db.prepare("SELECT id, filename FROM photos WHERE event_id = ? ORDER BY filename").all(ev.id) as { id: string; filename: string }[]) {
    const out = path.join(dir, `${ev.id}-${p.filename}.jpg`);
    fs.writeFileSync(out, await sharp({ create: { width: 32, height: 24, channels: 3, background: "#369" } }).jpeg().toBuffer());
    const eid = `x-${ev.id}-${p.filename}`;
    h.db.prepare("INSERT INTO exports (id, batch_id, photo_id, status, output_path) VALUES (?,?,?,?,?)").run(eid, batch, p.id, "succeeded", out);
    ids.push(eid);
  }
  const link = (await h.call("POST", `/api/events/${ev.id}/gallery-link`)).json;
  return { id: ev.id as string, token: link.token as string, ids };
}

beforeAll(async () => {
  h = await boot();
  const a = await makeEvent("Fav Wedding", ["#c33", "#3c3", "#33c"]);
  eventId = a.id; token = a.token; exportIds.push(...a.ids);
  const b = await makeEvent("Other Event", ["#999", "#777"]);
  otherToken = b.token;
  (globalThis as any).__otherIds = b.ids;
}, 60000);
afterAll(() => h?.close());

const gal = (t: string) => fetch(`${h.base}/api/g/${t}`).then((r) => r.json());
const put = (t: string, id: string) => fetch(`${h.base}/api/g/${t}/favorites/${id}`, { method: "PUT" });
const del = (t: string, id: string) => fetch(`${h.base}/api/g/${t}/favorites/${id}`, { method: "DELETE" });

describe("client favourites", () => {
  it("starts with no favourites", async () => {
    const g = await gal(token);
    expect(g.favoriteCount).toBe(0);
    expect(g.photos).toHaveLength(3);
    expect(g.photos.every((p: any) => p.favorite === false)).toBe(true);
  });

  it("sets and unsets idempotently and shows in the gallery GET", async () => {
    const id = exportIds[0];
    for (let i = 0; i < 2; i++) {
      const r = await put(token, id);
      expect(r.status).toBe(200);
      expect(await r.json()).toMatchObject({ exportId: id, favorite: true, favoriteCount: 1 });
    }
    const g = await gal(token);
    expect(g.favoriteCount).toBe(1);
    expect(g.photos.filter((p: any) => p.favorite).map((p: any) => p.exportId)).toEqual([id]);
    expect((h.db.prepare("SELECT COUNT(*) AS n FROM gallery_favorites").get() as any).n).toBe(1);

    for (let i = 0; i < 2; i++) {
      const r = await del(token, id);
      expect(r.status).toBe(200);
      expect(await r.json()).toMatchObject({ favorite: false, favoriteCount: 0 });
    }
    expect((await gal(token)).favoriteCount).toBe(0);
  });

  it("404s for an unknown token, an unknown export, and an export of another event", async () => {
    const other = (globalThis as any).__otherIds[0] as string;
    expect((await put("nope-token", exportIds[0])).status).toBe(404);
    expect((await put(token, "no-such-export")).status).toBe(404);
    expect((await put(token, other)).status).toBe(404);
    expect((await del(token, other)).status).toBe(404);
    expect((h.db.prepare("SELECT COUNT(*) AS n FROM gallery_favorites").get() as any).n).toBe(0);
    expect((await put(otherToken, other)).status).toBe(200); // but it works on its own gallery
    await del(otherToken, other);
  });

  it("lists picks for the photographer and filters the ZIP with ?favorites=1 (free, no billing rows)", async () => {
    await put(token, exportIds[0]);
    await put(token, exportIds[2]);
    const f = (await h.call("GET", `/api/events/${eventId}/favorites`)).json;
    expect(f.count).toBe(2);
    expect(f.photos.map((p: any) => p.filename)).toEqual(["P0.png", "P2.png"]);

    const unitsBefore = (h.db.prepare("SELECT COUNT(*) AS n FROM billable_units").get() as any).n;
    const all = (await h.call("GET", `/api/events/${eventId}/delivery.zip`, undefined, true)) as Response;
    expect(Object.keys(unzipSync(new Uint8Array(await all.arrayBuffer())))).toHaveLength(3);
    const favZip = (await h.call("GET", `/api/events/${eventId}/delivery.zip?favorites=1`, undefined, true)) as Response;
    expect(favZip.headers.get("content-type")).toBe("application/zip");
    expect(Object.keys(unzipSync(new Uint8Array(await favZip.arrayBuffer()))).sort()).toEqual([`${eventId}-P0.png.jpg`, `${eventId}-P2.png.jpg`]);
    expect((h.db.prepare("SELECT COUNT(*) AS n FROM billable_units").get() as any).n).toBe(unitsBefore);
  });
});
