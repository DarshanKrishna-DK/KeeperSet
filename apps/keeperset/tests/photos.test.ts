import { afterAll, beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import { tempDataDir, boot } from "./photos-helpers.ts";

process.env.LOCAL_MODEL = "off";
tempDataDir();

let h: Awaited<ReturnType<typeof boot>>;
let eventId = "";
beforeAll(async () => {
  h = await boot();
  const r = await h.call("POST", "/api/events/sample", { size: "small" });
  eventId = r.json.id;
  const { waitForAnalysis } = await import("../server/photos/analysis.ts");
  await waitForAnalysis(h.db, eventId, 120000);
}, 180000);
afterAll(() => h?.close());

describe("analysis", () => {
  it("groups the synthetic bursts, flags blurred frames, suggests exactly 25 keeps", async () => {
    const d = (await h.call("GET", `/api/events/${eventId}`)).json;
    expect(d.photos).toHaveLength(32);
    expect(d.analysis.status).toBe("done");
    expect(d.analysis.model).toBe("dhash");
    expect(d.groups).toHaveLength(2);
    expect(d.groups.every((g: any) => g.photoIds.length === 3)).toBe(true);
    expect(d.counts.blurFlagged).toBe(3);
    const blur = d.photos.filter((p: any) => p.blurFlag);
    expect(blur.every((p: any) => p.aiSuggestion === "reject" && /missed focus: sharpness \d+ vs event median \d+/.test(p.aiReasons[0]))).toBe(true);
    expect(d.photos.filter((p: any) => p.aiSuggestion === "keep")).toHaveLength(25);
    const weak = d.photos.find((p: any) => p.groupRank === 2);
    expect(weak.aiReasons.join(" ")).toMatch(/Weaker frame in burst of 3/);
    expect(weak.aiReasons.join(" ")).toMatch(/Near-duplicate of IMG_\d+\.jpg/);
  });

  it("dedupes identical uploads within an event and rejects non-images", async () => {
    const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#c33" } }).png().toBuffer();
    const fd = new FormData();
    fd.append("files", new Blob([new Uint8Array(png)], { type: "image/png" }), "a.png");
    fd.append("files", new Blob([new Uint8Array(png)], { type: "image/png" }), "a-copy.png");
    fd.append("files", new Blob(["not an image"], { type: "text/plain" }), "x.txt");
    const ev = (await h.call("POST", "/api/events", { name: "Upload test" })).json;
    const res = await fetch(`${h.base}/api/events/${ev.id}/photos`, { method: "POST", body: fd, headers: { cookie: h.cookieHeader() } });
    const j = await res.json();
    expect(j.imported).toBe(1);
    expect(j.duplicates).toBe(1);
    expect(j.errors).toHaveLength(1);
  });
});

describe("edit", () => {
  it("applies the Look to real pixels (edited differs from original, and follows the preset)", async () => {
    const d = (await h.call("GET", `/api/events/${eventId}`)).json;
    const id = d.photos[0].id;
    const mean = async (variant: string) => {
      const r = await h.call("GET", `/api/photos/${id}/image?variant=${variant}`, undefined, true) as Response;
      expect(r.headers.get("content-type")).toBe("image/jpeg");
      const stats = await sharp(Buffer.from(await r.arrayBuffer())).stats();
      return stats.channels.map((c) => c.mean);
    };
    const before = await mean("original");
    await h.call("PUT", `/api/events/${eventId}/preset`, { name: "Test", exposure: 1, warmth: 0.8, contrast: 0.3 });
    const after = await mean("edited");
    expect(after[0]).toBeGreaterThan(before[0] + 8);
    expect(after[0] - before[0]).toBeGreaterThan(after[2] - before[2]); // warmth: red lifted more than blue
    const thumb = await mean("thumb");
    expect(thumb).toHaveLength(3);
    await h.call("PUT", `/api/events/${eventId}/preset`, { name: "Mono", blackAndWhite: true });
    const mono = await mean("edited");
    expect(Math.abs(mono[0] - mono[2])).toBeLessThan(1.5);
    await h.call("PUT", `/api/events/${eventId}/preset`, { name: "Original" });
  });

  it("intents map to real per-photo edits and advisory intents hold the photo", async () => {
    const d = (await h.call("GET", `/api/events/${eventId}`)).json;
    const id = d.photos[1].id;
    const p = (await h.call("PATCH", `/api/photos/${id}`, { intents: ["brighten", "warmer", "ask_client"], rating: 5 })).json;
    expect(p.adjust.exposure).toBe(0.5);
    expect(p.adjust.warmth).toBeCloseTo(0.3);
    expect(p.decision).toBe("hold");
    expect(p.effectiveDecision).toBe("hold");
    expect(p.rating).toBe(5);
    await h.call("PATCH", `/api/photos/${id}`, { decision: null, intents: [] });
  });
});

describe("export + billing", () => {
  it("exports 25 approved with 1 simulated failure: 24 succeed, retries never double-bill", async () => {
    // not enrolled yet -> 409
    const q0 = (await h.call("GET", `/api/events/${eventId}/export-quote`)).json;
    expect(q0).toMatchObject({ approvedCount: 25, alreadyExported: 0, maxCents: 125 });
    expect((await h.call("POST", `/api/events/${eventId}/export-batches`, { approvedMaxCents: 125 })).status).toBe(409);
    h.activate();
    // stale quote -> 422
    const stale = await h.call("POST", `/api/events/${eventId}/export-batches`, { approvedMaxCents: 120 });
    expect(stale.status).toBe(422);
    expect(stale.json.error).toBe("quote_changed");
    await h.call("PUT", `/api/events/${eventId}/export-settings`, { copyright: "© 2026 Northlight Test", artist: "Test Artist", quality: 85, longEdge: 2048, fileNameTemplate: "{event}_{seq}" });

    const created = await h.call("POST", `/api/events/${eventId}/export-batches`, { approvedMaxCents: 125, simulateFailures: 1 });
    expect(created.status).toBe(201);
    const { waitForBatch, getBatch } = await import("../server/photos/exporter.ts");
    const b = await waitForBatch(h.db, created.json.id);
    expect(b.succeeded).toBe(24);
    expect(b.failed).toBe(1);
    expect(b.billedUnits).toBe(24);
    const failed = b.items.find((i) => i.status === "failed")!;
    expect(failed.error).toBe("Simulated export failure (demo)");
    expect(failed.billed).toBe(false);
    const units = () => (h.db.prepare("SELECT COUNT(*) AS n FROM billable_units").get() as any).n;
    expect(units()).toBe(24);

    // retry of a succeeded item: re-render, no new unit
    const ok = b.items.find((i) => i.status === "succeeded")!;
    expect((await h.call("POST", `/api/exports/${ok.id}/retry`)).json.status).toBe("succeeded");
    expect(units()).toBe(24);
    // concurrent duplicate retries of the failed item bill exactly once
    await Promise.all([1, 2, 3].map(() => h.call("POST", `/api/exports/${failed.id}/retry`)));
    expect(units()).toBe(25);
    const done = getBatch(h.db, created.json.id)!;
    expect(done.succeeded).toBe(25);
    expect(done.billedUnits).toBe(25);
    // quote now: everything already exported, nothing to pay
    expect((await h.call("GET", `/api/events/${eventId}/export-quote`)).json).toMatchObject({ approvedCount: 0, alreadyExported: 25, maxCents: 0 });

    // output: sRGB JPEG, resized, EXIF copyright, no GPS
    const dl = (await h.call("GET", `/api/exports/${ok.id}/download`, undefined, true)) as Response;
    const meta = await sharp(Buffer.from(await dl.arrayBuffer())).metadata();
    expect(meta.format).toBe("jpeg");
    expect(Math.max(meta.width!, meta.height!)).toBeLessThanOrEqual(2048); // sources are 1600px: never upscaled
    expect(meta.exif).toBeTruthy();
    const ex = meta.exif!.toString("latin1");
    expect(ex).toContain("(C) 2026 Northlight Test"); // EXIF ASCII stores the copyright sign as (C)
    expect(ex).toContain("Test Artist");

    // free delivery zip + client gallery
    const zip = (await h.call("GET", `/api/events/${eventId}/delivery.zip`, undefined, true)) as Response;
    expect(zip.headers.get("content-type")).toBe("application/zip");
    const zb = Buffer.from(await zip.arrayBuffer());
    expect(zb.subarray(0, 2).toString()).toBe("PK");
    expect(units()).toBe(25);
    const link = (await h.call("POST", `/api/events/${eventId}/gallery-link`)).json;
    const link2 = (await h.call("POST", `/api/events/${eventId}/gallery-link`)).json;
    expect(link.token).toBe(link2.token);
    const g = await fetch(`${h.base}/api/g/${link.token}`).then((r) => r.json());
    expect(g.photos).toHaveLength(25);
    const web = await fetch(`${h.base}/api/g/${link.token}/photos/${g.photos[0].exportId}?size=web`);
    expect(web.headers.get("content-type")).toBe("image/jpeg");
    const qc = (await h.call("GET", `/api/events/${eventId}/qc`)).json;
    expect(qc.items.find((i: any) => i.id === "exported").status).toBe("pass");
    expect(qc.items.find((i: any) => i.id === "failed").status).toBe("pass");
  }, 180000);
});

describe("gallery", () => {
  it("404s when GALLERY_DIR is unset", async () => {
    delete process.env.GALLERY_DIR;
    expect((await h.call("POST", "/api/events/gallery")).status).toBe(404);
  });
});
