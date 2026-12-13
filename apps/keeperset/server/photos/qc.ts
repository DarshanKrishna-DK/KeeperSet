import type { QcReport } from "../../shared/contract.ts";
import type { DB } from "../db.ts";
import { effectiveEdit } from "./render.ts";
import { eventPreset } from "./looks.ts";
import { getExportSettings } from "./exporter.ts";
import type { Row } from "./util.ts";

export function buildQc(db: DB, studioId: string, event: Row, studioName: string): QcReport {
  const photos = db.prepare("SELECT * FROM photos WHERE event_id = ? ORDER BY filename, id").all(event.id) as Row[];
  const billed = new Set((db.prepare("SELECT source_key FROM billable_units WHERE studio_id = ? AND event_id = ?").all(studioId, event.id) as Row[]).map((r) => r.source_key));
  const latest = new Map<string, string>();
  for (const r of db.prepare("SELECT e.photo_id, e.status FROM exports e JOIN photos p ON p.id = e.photo_id WHERE p.event_id = ? ORDER BY e.rowid").all(event.id) as Row[]) latest.set(r.photo_id, r.status);
  const eff = (p: Row) => p.decision ?? p.ai_suggestion;
  const keeps = photos.filter((p) => eff(p) === "keep");
  const item = (id: string, label: string, ids: string[], pass: string, bad: string, level: "warn" | "fail") => ({
    id, label, status: ids.length ? level : ("pass" as const), detail: ids.length ? bad.replace("{n}", String(ids.length)) : pass, ...(ids.length ? { photoIds: ids } : {}),
  });
  const items: QcReport["items"] = [];
  const unanalyzed = photos.filter((p) => !p.analyzed_at).map((p) => p.id);
  items.push(item("analysis", "All photos analysed", unanalyzed, "Every photo has been analysed.", "{n} photo(s) not analysed yet.", "fail"));
  items.push(item("holds", "No photos on hold", photos.filter((p) => p.decision === "hold").map((p) => p.id), "Nothing is on hold.", "{n} photo(s) still on hold.", "fail"));
  const notExported = keeps.filter((p) => !billed.has(p.source_key) && latest.get(p.id) !== "succeeded").map((p) => p.id);
  items.push(item("exported", "All keeps exported", notExported, `All ${keeps.length} keeps are exported.`, "{n} approved photo(s) not exported yet.", "fail"));
  const failed = photos.filter((p) => latest.get(p.id) === "failed").map((p) => p.id);
  items.push(item("failed", "Failed exports retried", failed, "No failed exports.", "{n} export(s) failed; retry them.", "fail"));
  items.push(item("blur", "Blur-flagged keeps acknowledged", keeps.filter((p) => p.blur_flag).map((p) => p.id), "No blur-flagged photo is being kept.", "{n} kept photo(s) were flagged as blurred; check them.", "warn"));
  const dupPairs: string[] = [];
  const byGroup = new Map<string, Row[]>();
  for (const p of keeps) if (p.group_id) (byGroup.get(p.group_id) ?? byGroup.set(p.group_id, []).get(p.group_id)!).push(p);
  for (const g of byGroup.values()) if (g.length > 1) dupPairs.push(...g.map((p) => p.id));
  items.push(item("dupes", "No near-duplicates both kept", dupPairs, "No burst has more than one kept frame.", "{n} kept photos belong to bursts with several keepers.", "warn"));
  const preset = eventPreset(event.preset_json);
  const outliers = keeps.filter((p) => {
    if (p.exposure == null) return false;
    const e = effectiveEdit(preset, JSON.parse(p.adjust_json || "{}"), p.auto_json ? JSON.parse(p.auto_json) : null);
    const after = Math.min(1, Math.max(0, p.exposure * Math.pow(2, e.stops)));
    return after < 0.12 || after > 0.88;
  }).map((p) => p.id);
  items.push(item("exposure", "No exposure outliers after edit", outliers, "All kept photos land in a sensible exposure range.", "{n} kept photo(s) will be too dark or too bright after the Look.", "warn"));
  const s = getExportSettings(db, event, studioName);
  const problems = [!s.copyright.trim() && "copyright not set", !s.artist.trim() && "artist not set", !s.stripLocation && "GPS location will be included"].filter(Boolean);
  items.push({ id: "settings", label: "Export settings", status: problems.length ? "warn" : "pass", detail: problems.length ? `Check: ${problems.join(", ")}.` : `sRGB, Artist and Copyright set (${s.copyright}); location stripped.` });
  return { items, readyToDeliver: items.every((i) => i.status !== "fail") && keeps.length > 0 };
}
