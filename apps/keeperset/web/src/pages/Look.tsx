import { useEffect, useMemo, useRef, useState } from "react";
import type { EditPreset, Photo, PhotoAdjust } from "../../../shared/contract.ts";
import { api, errMsg } from "../api.ts";
import { Empty, ErrorBox, useDebounced } from "../ui.tsx";
import { type Ctx, effective, imgUrl, isActionable } from "./eventkit.tsx";

export function CompareSlider({ id, rev, className = "" }: { id: string; rev: number; className?: string }) {
  const [pos, setPos] = useState(50);
  return (
    <div className={className}>
      <div className="relative overflow-hidden rounded-[22px] bg-line shadow-soft">
        <img src={imgUrl(id, "edited", rev)} alt="After: edited" className="block w-full" />
        <img src={imgUrl(id, "original")} alt="Before: original" className="absolute inset-0 h-full w-full" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }} />
        <div aria-hidden className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow" style={{ left: `${pos}%` }} />
        <span className="absolute left-3 top-3 rounded-full bg-black/60 px-2 py-0.5 font-mono text-[11px] text-white">Before</span>
        <span className="absolute right-3 top-3 rounded-full bg-black/60 px-2 py-0.5 font-mono text-[11px] text-white">After</span>
      </div>
      <label className="sr-only" htmlFor={`cmp-${id}`}>Before and after position</label>
      <input id={`cmp-${id}`} type="range" min={0} max={100} value={pos} onChange={(e) => setPos(+e.target.value)} className="mt-2" />
    </div>
  );
}

type Field = [keyof EditPreset, string, number, number, number];
const GROUPS: { title: string; fields: Field[] }[] = [
  { title: "Light", fields: [["exposure", "Exposure (stops)", -2, 2, 0.05], ["highlights", "Highlights", -1, 1, 0.02], ["shadows", "Shadows", -1, 1, 0.02], ["contrast", "Contrast", -1, 1, 0.02]] },
  { title: "Colour", fields: [["warmth", "Warmth", -1, 1, 0.02], ["tint", "Tint", -1, 1, 0.02], ["saturation", "Saturation", -1, 1, 0.02], ["vibrance", "Vibrance", -1, 1, 0.02]] },
  { title: "Presence", fields: [["clarity", "Clarity", -1, 1, 0.02], ["dehaze", "Dehaze (stage smoke, haze)", 0, 1, 0.02], ["fade", "Fade (matte blacks)", 0, 1, 0.02], ["vignette", "Vignette", 0, 1, 0.02]] },
  { title: "Colour grading", fields: [["gradeShadowsHue", "Shadows hue (°)", 0, 360, 1], ["gradeShadows", "Shadows tint", 0, 1, 0.02], ["gradeHighlightsHue", "Highlights hue (°)", 0, 360, 1], ["gradeHighlights", "Highlights tint", 0, 1, 0.02], ["gradeBalance", "Balance", -1, 1, 0.02]] },
  { title: "Detail", fields: [["noiseReduction", "Noise reduction", 0, 1, 0.02], ["sharpening", "Sharpening", 0, 1, 0.02], ["straighten", "Straighten (°)", -5, 5, 0.1]] },
];

function keepsOf(photos: Photo[]) {
  return photos.filter((p) => effective(p) === "keep");
}

export function LookStep({ ctx }: { ctx: Ctx }) {
  const { ev } = ctx;
  const [draft, setDraft] = useState<EditPreset>(ev.preset);
  const [looks, setLooks] = useState<EditPreset[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saveName, setSaveName] = useState("");
  const keeps = useMemo(() => keepsOf(ev.photos), [ev.photos]);
  const strip = keeps.filter((p) => !p.groupId || p.groupRank === 1).concat(keeps).filter((p, i, a) => a.indexOf(p) === i).slice(0, 6);
  const [repId, setRepId] = useState<string | null>(null);
  const rep = strip.find((p) => p.id === repId) ?? strip[0];
  const dirty = useRef(false);
  const deb = useDebounced(draft, 450);
  const [saved, setSaved] = useState(0);

  useEffect(() => { api.looks().then(setLooks).catch((x) => setErr(errMsg(x))); }, []);
  useEffect(() => {
    if (!dirty.current) return;
    dirty.current = false;
    api.setPreset(ev.id, deb).then((p) => { ctx.setPreset(p); ctx.bumpRev(); setSaved(Date.now()); setErr(null); }).catch((x) => setErr(errMsg(x)));
  }, [deb]); // eslint-disable-line

  const set = (patch: Partial<EditPreset>) => { dirty.current = true; setDraft((d) => ({ ...d, ...patch })); };
  const saveLook = async () => {
    const name = saveName.trim();
    if (!name) return;
    try { setLooks(await api.saveLook({ ...draft, name })); set({ name }); setSaveName(""); } catch (x) { setErr(errMsg(x)); }
  };

  if (keeps.length === 0) return <Empty title="No kept photos yet">Keep some photos in the Cull step (or accept the AI suggestions) and your Look will render on them here.</Empty>;

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <div className="lg:col-span-3">
        {rep && <CompareSlider key={rep.id} id={rep.id} rev={ctx.rev} />}
        <p className="mt-1 text-xs text-muted">{rep?.filename} · drag the slider for before / after. {saved ? "Look saved to this event." : ""}</p>
        <div className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-6" aria-label="Preview strip">
          {strip.map((p) => (
            <button key={p.id} onClick={() => setRepId(p.id)} aria-pressed={p.id === rep?.id} className={`overflow-hidden rounded-xl border-2 ${p.id === rep?.id ? "border-coral" : "border-white"}`}>
              <img src={imgUrl(p.id, "edited", ctx.rev)} alt={`${p.filename} with Look`} loading="lazy" className="aspect-[4/3] w-full object-cover" />
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-5 lg:col-span-2">
        {err && <ErrorBox>{err}</ErrorBox>}
        <div className="card p-5">
          <p className="label-mono">Look</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {looks === null ? <span className="text-sm text-muted">Loading looks…</span> : looks.length === 0 ? <span className="text-sm text-muted">No presets available. Adjust the sliders by hand.</span> :
              looks.map((l) => <button key={l.name} aria-pressed={draft.name === l.name} onClick={() => { dirty.current = true; setDraft({ ...l }); }} className={`btn btn-sm ${draft.name === l.name ? "btn-dark" : "btn-ghost"}`}>{l.name}</button>)}
          </div>
          <div className="mt-4 flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-[#FF5A3C]" checked={draft.autoCorrect} onChange={(e) => set({ autoCorrect: e.target.checked })} /> Auto-correct each photo: exposure, white balance, contrast, colour, highlights and shadows</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-[#FF5A3C]" checked={draft.blackAndWhite} onChange={(e) => set({ blackAndWhite: e.target.checked })} /> Black &amp; white</label>
          </div>
        </div>
        {GROUPS.map((g) => (
          <div key={g.title} className="card p-5">
            <p className="label-mono">{g.title}</p>
            <div className="mt-3 space-y-3">
              {g.fields.map(([k, label, min, max, step]) => (
                <div key={k}>
                  <div className="flex justify-between text-sm"><label htmlFor={`f-${k}`}>{label}</label><span className="font-mono text-xs text-muted">{Number(draft[k]).toFixed(2)}</span></div>
                  <input id={`f-${k}`} type="range" min={min} max={max} step={step} value={Number(draft[k])} onChange={(e) => set({ [k]: +e.target.value } as Partial<EditPreset>)} onDoubleClick={() => set({ [k]: 0 } as Partial<EditPreset>)} />
                </div>
              ))}
            </div>
          </div>
        ))}
        <div className="card p-5">
          <label htmlFor="look-name" className="label-mono">Save as my Look</label>
          <div className="mt-2 flex gap-2"><input id="look-name" className="input" placeholder="Name this Look" value={saveName} onChange={(e) => setSaveName(e.target.value)} /><button className="btn btn-dark" disabled={!saveName.trim()} onClick={saveLook}>Save</button></div>
          <p className="mt-2 text-xs text-muted">Double-click a slider to reset it. Saved Looks appear in your picker for every event.</p>
        </div>
      </div>
    </div>
  );
}

const vkey = (x: unknown) => { const t = JSON.stringify(x); let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
const r2 = (x: number) => Math.round(x * 100) / 100;
type AdjKey = "exposure" | "warmth" | "tint" | "contrast" | "highlights" | "shadows" | "vibrance";
const PHOTO_FIELDS: [AdjKey, string, number, number, number][] = [
  ["exposure", "Exposure (stops)", -3, 3, 0.05], ["highlights", "Highlights", -1, 1, 0.02], ["shadows", "Shadows", -1, 1, 0.02],
  ["contrast", "Contrast", -1, 1, 0.02], ["warmth", "Warmth", -1.5, 1.5, 0.02], ["tint", "Tint (green to magenta)", -1, 1, 0.02], ["vibrance", "Vibrance", -1, 1, 0.02],
];

export function ReviewStep({ ctx }: { ctx: Ctx }) {
  const { ev } = ctx;
  const keeps = useMemo(() => keepsOf(ev.photos), [ev.photos]);
  const [selId, setSelId] = useState<string | null>(null);
  const [limit, setLimit] = useState(24);
  const idx = Math.max(0, keeps.findIndex((p) => p.id === selId));
  const sel = keeps[idx];
  const [adj, setAdj] = useState<PhotoAdjust>({});
  const dirty = useRef(false);
  const deb = useDebounced(adj, 450);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { setAdj(sel?.adjust ?? {}); dirty.current = false; setNote(null); }, [sel?.id]); // eslint-disable-line
  useEffect(() => { if (dirty.current && sel) { dirty.current = false; ctx.patch(sel.id, { adjust: deb }); } }, [deb]); // eslint-disable-line
  const setA = (p: PhotoAdjust) => { dirty.current = true; setAdj((a) => ({ ...a, ...p })); };
  const go = (d: number) => { const n = keeps[Math.min(keeps.length - 1, Math.max(0, idx + d))]; if (n) { setSelId(n.id); if (idx + d >= limit) setLimit((l) => l + 24); } };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
      if (e.key === "ArrowRight") { e.preventDefault(); go(1); }
      if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (keeps.length === 0) return <Empty title="Nothing to review">Kept photos appear here with their edits applied.</Empty>;
  const autoOn = ev.preset.autoCorrect;
  const auto = (autoOn && sel?.autoCorrection) || null;
  const autoOf = (k: AdjKey) => (auto ? Number((auto as Record<string, number | undefined>)[k] ?? 0) : 0);
  const touched = (p: Photo) => p.intents.some(isActionable) || Object.keys(p.adjust ?? {}).length > 0;
  const burst = sel?.groupId ? keeps.filter((p) => p.groupId === sel.groupId && p.id !== sel.id) : [];
  const applyToBurst = () => {
    for (const p of burst) ctx.patch(p.id, { adjust: adj });
    setNote(`Copied to ${burst.length} similar ${burst.length === 1 ? "photo" : "photos"} in this burst.`);
  };
  const fmt = (x: number) => (x > 0 ? "+" : "") + x.toFixed(2);

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <div className="lg:col-span-3">
        {!autoOn && <p className="mb-3 text-sm text-muted">Auto-correct is off for this Look. Turn it on in the Look step to have every photo corrected for you.</p>}
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 xl:grid-cols-5">
          {keeps.slice(0, limit).map((p) => (
            <button key={p.id} onClick={() => setSelId(p.id)} aria-pressed={p.id === sel?.id} className={`relative overflow-hidden rounded-xl border-2 ${p.id === sel?.id ? "border-coral" : "border-white"}`}>
              <img src={imgUrl(p.id, "edited", vkey([ev.preset, p.adjust]))} alt={`${p.filename}, edited`} loading="lazy" className="aspect-[4/3] w-full object-cover" />
              {touched(p) && <span className="absolute left-1 top-1 rounded-full bg-coral px-1.5 text-[10px] text-white">adjusted</span>}
            </button>
          ))}
        </div>
        {limit < keeps.length && <button className="btn btn-ghost mt-3" onClick={() => setLimit((l) => l + 24)}>Show more ({keeps.length - limit})</button>}
      </div>
      {sel && (
        <div className="space-y-4 lg:col-span-2">
          <CompareSlider key={sel.id} id={sel.id} rev={ctx.rev} />
          <div className="flex items-center justify-between gap-2">
            <button className="btn btn-ghost btn-sm" disabled={idx === 0} onClick={() => go(-1)}>← Previous</button>
            <span className="min-w-0 truncate font-mono text-xs text-muted">{idx + 1} of {keeps.length} · {sel.filename}</span>
            <button className="btn btn-dark btn-sm" disabled={idx === keeps.length - 1} onClick={() => go(1)}>Next →</button>
          </div>
          <p className="text-xs text-muted">Use the ← and → keys to move between photos.</p>
          {sel.intents.length > 0 && <p className="text-sm">Intents applied: <b>{sel.intents.map((i) => i.replace(/_/g, " ")).join(", ")}</b>{sel.note && <> · “{sel.note}”</>}</p>}
          <div className="card space-y-3 p-5">
            <p className="label-mono">This photo</p>
            {PHOTO_FIELDS.map(([k, l, mn, mx, st]) => {
              const a = autoOf(k), mine = adj[k] ?? 0, total = r2(a + mine);
              return (
                <div key={k}>
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <label htmlFor={`a-${k}`}>{l}</label>
                    <span className="font-mono text-xs text-muted">{fmt(total)}{auto && <> <span className="opacity-70">(auto {fmt(a)}{mine ? `, you ${fmt(mine)}` : ""})</span></>}</span>
                  </div>
                  <input id={`a-${k}`} type="range" min={mn} max={mx} step={st} value={total}
                    onChange={(e) => { const d = r2(+e.target.value - a); setA({ [k]: Math.abs(d) < 0.005 ? undefined : d } as PhotoAdjust); }}
                    onDoubleClick={() => setA({ [k]: undefined } as PhotoAdjust)} />
                </div>
              );
            })}
            <div>
              <div className="flex justify-between text-sm"><label htmlFor="a-crop">Crop (1 = none)</label><span className="font-mono text-xs text-muted">{(adj.cropScale ?? 1).toFixed(2)}</span></div>
              <input id="a-crop" type="range" min={0.7} max={1} step={0.01} value={adj.cropScale ?? 1} onChange={(e) => setA({ cropScale: +e.target.value })} />
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[#FF5A3C]" checked={!!adj.blackAndWhite} onChange={(e) => setA({ blackAndWhite: e.target.checked })} /> Black &amp; white</label>
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-ghost btn-sm" onClick={() => { setAdj({}); ctx.patch(sel.id, { adjust: {} }); }}>{auto ? "Back to automatic" : "Reset this photo"}</button>
              {burst.length > 0 && <button className="btn btn-ghost btn-sm" onClick={applyToBurst}>Apply to {burst.length} similar in this burst</button>}
            </div>
            {note && <p role="status" className="text-xs text-muted">{note}</p>}
            <p className="text-xs text-muted">Double-click a slider to return it to the automatic value.</p>
          </div>
        </div>
      )}
    </div>
  );
}
