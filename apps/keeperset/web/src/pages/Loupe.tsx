import { useEffect, useMemo, useRef, useState } from "react";
import type { Intent, Photo } from "../../../shared/contract.ts";
import { type Ctx, DECISION_LABEL, DECISION_STYLE, DecisionButtons, IntentChips, Stars, effective, imgUrl } from "./eventkit.tsx";

export function Loupe({ ctx, ids, start, onClose }: { ctx: Ctx; ids: string[]; start: number; onClose: () => void }) {
  const [idx, setIdx] = useState(start);
  const [edited, setEdited] = useState(true);
  const [compare, setCompare] = useState(false);
  const [panel, setPanel] = useState(true);
  const [cmpId, setCmpId] = useState<string | null>(null);
  const byId = useMemo(() => new Map(ctx.ev.photos.map((p) => [p.id, p])), [ctx.ev.photos]);
  const photo = byId.get(ids[idx]);
  const ref = useRef({ ctx, idx, ids, byId });
  ref.current = { ctx, idx, ids, byId };
  const strip = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState("");
  useEffect(() => { setNote(photo?.note ?? ""); setCmpId(null); }, [photo?.id]); // eslint-disable-line

  const group = photo?.groupId ? ctx.ev.groups.find((g) => g.id === photo.groupId) : undefined;
  const siblings = group ? group.photoIds.map((i) => byId.get(i)).filter((p): p is Photo => !!p) : [];
  const other = compare && group ? byId.get(cmpId ?? (group.bestPhotoId !== photo?.id ? group.bestPhotoId : group.photoIds.find((i) => i !== photo?.id) ?? "")) : undefined;

  const advance = () => {
    const { idx: i, ids: list, byId: m } = ref.current;
    for (let j = i + 1; j < list.length; j++) if (m.get(list[j])?.decision === null) { setIdx(j); return; }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === "TEXTAREA" || t.tagName === "INPUT") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const { ctx: c, idx: i, ids: list, byId: m } = ref.current;
      const p = m.get(list[i]);
      const k = e.key.toLowerCase();
      if (k === "escape" || k === "g") { onClose(); return; }
      if (k === "arrowright") { setIdx(Math.min(list.length - 1, i + 1)); e.preventDefault(); }
      else if (k === "arrowleft") { setIdx(Math.max(0, i - 1)); e.preventDefault(); }
      else if (k === " ") { setEdited((v) => !v); e.preventDefault(); }
      else if (k === "i") setPanel((v) => !v);
      else if (k === "c") setCompare((v) => !v);
      else if (!p) return;
      else if (k === "k") { c.decide([p.id], "keep"); advance(); }
      else if (k === "x") { c.decide([p.id], "reject"); advance(); }
      else if (k === "h") { c.decide([p.id], "hold"); advance(); }
      else if (k === "u") c.decide([p.id], null);
      else if (/^[0-5]$/.test(k)) c.patch(p.id, { rating: p.rating === +k ? 0 : +k });
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  }, [onClose]);

  useEffect(() => {
    strip.current?.querySelector<HTMLElement>(`[data-i="${idx}"]`)?.scrollIntoView({ inline: "center", block: "nearest" });
    for (const j of [idx + 1, idx + 2]) { const id = ids[j]; if (id) new Image().src = imgUrl(id, edited ? "edited" : "original", ctx.rev); }
  }, [idx, edited]); // eslint-disable-line

  if (!photo) return null;
  const eff = effective(photo);
  const toggleIntent = (i: Intent) => ctx.patch(photo.id, { intents: photo.intents.includes(i) ? photo.intents.filter((x) => x !== i) : [...photo.intents, i] });

  const pane = (p: Photo) => (
    <figure key={p.id} className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center">
      <img src={imgUrl(p.id, edited ? "edited" : "original", ctx.rev)} alt={p.filename} className="max-h-full max-w-full object-contain" />
      <figcaption className="absolute left-2 top-2 flex gap-1.5 text-xs">
        <span className="rounded-full bg-black/60 px-2 py-0.5 font-mono">{p.filename}</span>
        {effective(p) && <span className={`pill ${DECISION_STYLE[effective(p)!]}`}>{DECISION_LABEL[effective(p)!]}</span>}
      </figcaption>
    </figure>
  );

  return (
    <div role="dialog" aria-modal="true" aria-label="Loupe" className="fixed inset-0 z-50 flex flex-col bg-[#0e0e0d] text-white">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
        <div className="flex items-center gap-3">
          <button className="btn btn-sm bg-white/10 text-white hover:bg-white/20" onClick={onClose}>✕ Grid (G)</button>
          <span className="font-mono text-xs text-white/60">{idx + 1} / {ids.length} · {photo.filename}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button aria-pressed={edited} className="btn btn-sm bg-white/10 text-white hover:bg-white/20" onClick={() => setEdited((v) => !v)}>{edited ? "After (edited)" : "Before (original)"} · Space</button>
          {group && <button aria-pressed={compare} className={`btn btn-sm ${compare ? "bg-coral text-white" : "bg-white/10 text-white hover:bg-white/20"}`} onClick={() => setCompare((v) => !v)}>Compare burst (C)</button>}
          <button className="btn btn-sm bg-white/10 text-white hover:bg-white/20 lg:hidden" onClick={() => setPanel((v) => !v)}>Details (I)</button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="relative flex min-h-0 flex-1 items-center justify-center gap-2 p-2">
          <button aria-label="Previous photo" className="absolute left-2 z-10 rounded-full bg-black/50 px-3 py-2 hover:bg-black/70 disabled:opacity-30" disabled={idx === 0} onClick={() => setIdx(idx - 1)}>←</button>
          {pane(photo)}
          {other && pane(other)}
          <button aria-label="Next photo" className="absolute right-2 z-10 rounded-full bg-black/50 px-3 py-2 hover:bg-black/70 disabled:opacity-30" disabled={idx === ids.length - 1} onClick={() => setIdx(idx + 1)}>→</button>
        </div>

        {panel && (
          <aside className="max-h-[45vh] w-full shrink-0 space-y-4 overflow-y-auto border-t border-white/10 p-4 lg:max-h-none lg:w-[340px] lg:border-l lg:border-t-0">
            <div>
              <p className="label-mono !text-white/50">AI suggestion</p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                {photo.aiSuggestion ? <span className={`pill ${DECISION_STYLE[photo.aiSuggestion]}`}>AI: {DECISION_LABEL[photo.aiSuggestion]}</span> : <span className="text-sm text-white/60">Not analysed yet</span>}
                {photo.blurFlag && <span className="pill bg-p-lilac text-[#6a2a7a]">Blur flagged</span>}
                {eff && <span className="text-xs text-white/60">Effective: {DECISION_LABEL[eff]}</span>}
              </div>
              <ul className="mt-2 space-y-1 text-sm text-white/85">{photo.aiReasons.map((r, i) => <li key={i}>• {r}</li>)}</ul>
              {group && <p className="mt-2 text-xs text-white/60">{group.reason}</p>}
            </div>
            <div>
              <p className="label-mono mb-2 !text-white/50">Your call</p>
              <DecisionButtons photo={photo} size="lg" onDecide={(d) => { ctx.decide([photo.id], d); if (d) advance(); }} />
              <p className="mt-1 text-xs text-white/50">K keep · X reject · H hold · U follow AI. Moves on to the next undecided.</p>
            </div>
            <div><p className="label-mono mb-1 !text-white/50">Rating (1 to 5)</p><Stars value={photo.rating} size={26} onChange={(n) => ctx.patch(photo.id, { rating: n })} /></div>
            <div>
              <p className="label-mono mb-2 !text-white/50">Intent (I)</p>
              <IntentChips dark selected={photo.intents} onToggle={toggleIntent} />
              <p className="mt-2 text-xs text-white/50">Actionable intents apply real edits. Advisory ones keep the photo on Hold, so it is not exported or billed until you keep it.</p>
              <label className="label-mono mb-1 mt-3 block !text-white/50" htmlFor="note">Note</label>
              <textarea id="note" value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== photo.note && ctx.patch(photo.id, { note })}
                placeholder="e.g. crop out the exit sign" rows={2} className="w-full rounded-xl border border-white/20 bg-white/10 p-2 text-sm text-white placeholder:text-white/40" />
            </div>
            {group && (
              <div>
                <p className="label-mono mb-2 !text-white/50">Burst ({siblings.length})</p>
                <div className="flex flex-wrap gap-1.5">
                  {siblings.map((s) => (
                    <button key={s.id} onClick={() => { const j = ids.indexOf(s.id); if (j >= 0) setIdx(j); else setCmpId(s.id); setCompare(true); setCmpId(s.id); }}
                      className={`overflow-hidden rounded-lg border-2 ${s.id === photo.id ? "border-coral" : s.id === group.bestPhotoId ? "border-[#7bd88a]" : "border-transparent"}`} aria-label={`Compare with ${s.filename}`}>
                      <img src={imgUrl(s.id, "thumb")} alt="" className="h-14 w-14 object-cover" />
                    </button>
                  ))}
                </div>
                <button className="btn btn-sm mt-2 bg-white/10 text-white hover:bg-white/20" onClick={() => { ctx.decide([photo.id], "keep"); ctx.decide(siblings.filter((s) => s.id !== photo.id).map((s) => s.id), "reject"); }}>Keep this, reject rest of burst</button>
                <button className="btn btn-sm ml-1 mt-2 bg-white/10 text-white hover:bg-white/20" onClick={() => ctx.keepBurst(group.id)}>Keep whole burst</button>
              </div>
            )}
          </aside>
        )}
      </div>

      <div ref={strip} className="flex gap-1.5 overflow-x-auto border-t border-white/10 bg-black/40 p-2" aria-label="Filmstrip">
        {ids.map((id, i) => {
          const p = byId.get(id);
          const d = p ? effective(p) : null;
          return (
            <button key={id} data-i={i} onClick={() => setIdx(i)} aria-label={`Photo ${i + 1}`} aria-current={i === idx}
              className={`relative h-16 w-16 shrink-0 overflow-hidden rounded-lg border-2 ${i === idx ? "border-coral" : d === "keep" ? "border-[#4caf5a]" : d === "reject" ? "border-[#c93c3c] opacity-50" : d === "hold" ? "border-[#d3a933]" : "border-transparent"}`}>
              <img src={imgUrl(id, "thumb")} alt="" loading="lazy" className="h-full w-full object-cover" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
