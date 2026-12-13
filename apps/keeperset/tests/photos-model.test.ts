import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tempDataDir, boot } from "./photos-helpers.ts";

delete process.env.LOCAL_MODEL;
tempDataDir();

let h: Awaited<ReturnType<typeof boot>>;
beforeAll(async () => { h = await boot(); }, 60000);
afterAll(() => h?.close());

describe("local CLIP model", () => {
  it("loads, embeds locally, and still yields exactly 25 keeps", async () => {
    const ev = (await h.call("POST", "/api/events/sample", { size: "small" })).json;
    const { waitForAnalysis, modelStatus } = await import("../server/photos/analysis.ts");
    await waitForAnalysis(h.db, ev.id, 300000);
    expect(modelStatus().status).toBe("ready");
    const d = (await h.call("GET", `/api/events/${ev.id}`)).json;
    expect(d.analysis.model).toBe("clip-vit-b32-q8 + dhash");
    expect(d.photos.filter((p: any) => p.aiSuggestion === "keep")).toHaveLength(25);
    expect(d.groups).toHaveLength(2);
    expect(JSON.stringify(d.photos.map((p: any) => p.aiReasons))).toMatch(/CLIP similarity 0\.\d\d/);
  }, 400000);
});
