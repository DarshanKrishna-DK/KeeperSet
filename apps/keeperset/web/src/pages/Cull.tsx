import { useEffect, useMemo, useRef, useState } from "react";
import type { Intent, Photo } from "../../../shared/contract.ts";
import { api } from "../api.ts";
import { Empty } from "../ui.tsx";
import { Loupe } from "./Loupe.tsx";
import { type Ctx, DECISION_LABEL, DECISION_STYLE, IntentChips, Stars, countsOf, effective, imgUrl } from "./eventkit.tsx";

type Filter = "all" | "undecided" | "ai_reject" | "blur" | "bursts" | "hold" | "kept";
const FILTERS: [Filter, string][] = [["all", "All"], ["undecided", "Undecided"], ["ai_reject", "AI rejects"], ["blur", "Blur flagged"], ["bursts", "Bursts"], ["hold", "On hold"], ["kept", "Kept"]];
const test: Record<Filter, (p: Photo) => boolean> = {
  all: () => true,
  undecided: (p) => p.decision === null,
  ai_reject: (p) => p.aiSuggestion === "reject",
  blur: (p) => p.blurFlag,
  bursts: (p) => !!p.groupId,
  hold: (p) => effective(p) === "hold",
  kept: (p) => effective(p) === "keep",
};

type Item = { kind: "photo"; photo: Photo } | { kind: "cluster"; groupId: string; photos: Photo[] };

function Card({ p, ctx, selected, onToggle, onOpen }: { p: Photo; ctx: Ctx; selected: boolean; onToggle: (shift: boolean) => void; onOpen: () => void }) {
  const eff = effective(p);
  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === "TEXTAREA") return;
    const k = e.key.toLowerCase();
    if (k === "k") ctx.decide([p.id], "keep"); else if (k === "x") ctx.decide([p.id], "reject"); else if (k === "h") ctx.decide([p.id], "hold");
    else if (k === "enter") onOpen();
  };
  return (
    <div tabIndex={0} onKeyDown={onKey} aria-label={`${p.filename}, ${eff ?? "undecided"}. K keep, X reject, H hold, Enter open`}
      className={`group relative overflow-hidden rounded-[16px] border bg-white shadow-soft ${selected ? "border-coral ring-2 ring-coral" : "border-white"} ${eff === "reject" ? "opacity-70" : ""}`}>
      <button onClick={(e) => (e.shiftKey ? onToggle(true) : onOpen())} className="block aspect-[4/3] w-full bg-line" aria-label={`Open ${p.filename} in loupe`}>
        <img src={imgUrl(p.id, "thumb")} alt={p.filename} loading="lazy" decoding="async" className="h-full w-full object-cover" />
      </button>
      <label className="absolute left-2 top-2 flex h-6 w-6 cursor-pointer items-center justify-center rounded-md bg-white/90 shadow">
        <input type="checkbox" className="h-4 w-4 accent-[#FF5A3C]" checked={selected} onChange={() => {}} onClick={(e) => onToggle(e.shiftKey)} aria-label={`Select ${p.filename}`} />
      </label>
      <div className="absolute right-2 top-2 flex flex-col items-end gap-1">
        {eff && <span className={`pill ${DECISION_STYLE[eff]}`}>{DECISION_LABEL[eff]}{p.decision === null && " (AI)"}</span>}
        {p.blurFlag && <span className="pill bg-p-lilac text-[#6a2a7a]">Blur</span>}
        {p.billed && <span className="pill bg-ink text-white">billed</span>}
      </div>
      <div className="space-y-1.5 p-2.5">
        <div className="flex items-center justify-between gap-2">
          {p.aiSuggestion ? <span className={`pill ${DECISION_STYLE[p.aiSuggestion]} !text-[11px]`}>AI: {DECISION_LABEL[p.aiSuggestion]}</span> : <span className="text-[11px] text-muted">Pending analysis</span>}
          <Stars value={p.rating} size={13} />
        </div>
        <p className="line-clamp-2 min-h-[2.4em] text-[12px] leading-snug text-muted" title={p.aiReasons.join(" · ")}>{p.aiReasons[0] ?? p.filename}</p>
        {p.intents.length > 0 && <p className="truncate text-[11px] text-coral-dark">{p.intents.map((i) => i.replace(/_/g, " ")).join(", ")}</p>}
        <div className="grid grid-cols-[1fr_1fr_1fr_auto] gap-1">
          {(["keep", "reject", "hold"] as const).map((d) => (
            <button key={d} aria-pressed={p.decision === d} onClick={() => ctx.decide([p.id], d)}
              className={`btn btn-sm min-w-0 !px-1 ${p.decision === d ? (d === "keep" ? "bg-[#2e8b3a] text-white" : d === "reject" ? "bg-[#c93c3c] text-white" : "bg-[#b8942c] text-white") : "btn-ghost"}`}>{DECISION_LABEL[d]}</button>
          ))}
          <button title="Follow AI" aria-label="Follow AI" disabled={p.decision === null} onClick={() => ctx.decide([p.id], null)} className="btn btn-ghost btn-sm min-w-0 !px-2">AI</button>
        </div>
      </div>
    </div>
  );
}

export function CullStep({ ctx }: { ctx: Ctx }) {
  const { ev } = ctx;
  const [filter, setFilter] = useState<Filter>("all");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const last = useRef<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(48);
  const [loupe, setLoupe] = useState<{ ids: string[]; start: number } | null>(null);
  const [intentMenu, setIntentMenu] = useState(false);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState<string | null>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const c = countsOf(ev.photos);

  const list = useMemo(() => {
    if (ctx.focusIds) { // keep the focus order (search results come best match first)
      const byId = new Map(ev.photos.map((p) => [p.id, p]));
      return ctx.focusIds.map((id) => byId.get(id)).filter((p): p is (typeof ev.photos)[number] => Boolean(p));
    }
    return ev.photos.filter((p) => test[filter](p));
  }, [ev.photos, filter, ctx.focusIds]);

  const items: Item[] = useMemo(() => {
    if (ctx.focusIds || (filter !== "all" && filter !== "bursts")) return list.map((photo) => ({ kind: "photo", photo }));
    const out: Item[] = [];
    const seen = new Set<string>();
    for (const p of list) {
      if (!p.groupId) { out.push({ kind: "photo", photo: p }); continue; }
      if (seen.has(p.groupId)) continue;
      seen.add(p.groupId);
      const members = list.filter((q) => q.groupId === p.groupId).sort((a, b) => (a.groupRank ?? 99) - (b.groupRank ?? 99));
      out.push({ kind: "cluster", groupId: p.groupId, photos: members });
    }
    return out;
  }, [list, filter, ctx.focusIds]);

  useEffect(() => setLimit(48), [filter, ctx.focusIds]);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((e) => e[0].isIntersecting && setLimit((l) => l + 48), { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [items.length]);

  const order = useMemo(() => items.flatMap((i) => (i.kind === "photo" ? [i.photo.id] : open.has(i.groupId) ? i.photos.map((p) => p.id) : [i.photos[0].id])), [items, open]);
  const toggle = (id: string, shift: boolean) => {
    setSel((s) => {
      const n = new Set(s);
      if (shift && last.current) {
        const a = order.indexOf(last.current), b = order.indexOf(id);
        if (a >= 0 && b >= 0) for (let i = Math.min(a, b); i <= Math.max(a, b); i++) n.add(order[i]);
      } else if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
    last.current = id;
  };
  const openLoupe = (id: string) => {
    const ids = list.map((p) => p.id);
    setLoupe({ ids, start: Math.max(0, ids.indexOf(id)) });
  };
  const firstUndecided = () => { const p = list.find((x) => x.decision === null) ?? list[0]; if (p) openLoupe(p.id); };
  const selIds = [...sel];
  const bulkIntent = (i: Intent) => {
    const all = selIds.every((id) => ev.photos.find((p) => p.id === id)?.intents.includes(i));
    ctx.bulkIntent(selIds, all ? undefined : [i], all ? [i] : undefined);
  };

  if (ev.photoCount === 0) return <Empty title="No photos to cull">Import photos or load a sample shoot from the studio page.</Empty>;

  const card = (p: Photo) => <Card key={p.id} p={p} ctx={ctx} selected={sel.has(p.id)} onToggle={(s) => toggle(p.id, s)} onOpen={() => openLoupe(p.id)} />;
  let shown = 0;

  return (
    <div>
      <div className="card flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="min-w-[220px]">
          <p className="label-mono">Default job: review the exceptions</p>
          <p className="mt-1 text-sm text-muted">{c.undecided} undecided · AI suggests keeping {ev.photos.filter((p) => p.decision === null && p.aiSuggestion === "keep").length} and rejecting {ev.photos.filter((p) => p.decision === null && p.aiSuggestion === "reject").length}.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-coral px-6 py-3 text-[15px]" disabled={c.undecided === 0 || ev.analysis.status === "running"} onClick={() => ctx.acceptAi()}>Accept all AI suggestions</button>
          <button className="btn btn-dark px-6 py-3 text-[15px]" disabled={list.length === 0} onClick={firstUndecided}>Open loupe ⌨</button>
        </div>
      </div>

      <form className="mt-4 flex flex-wrap items-center gap-2" role="search" onSubmit={async (e) => {
        e.preventDefault();
        const q = query.trim();
        if (!q) return;
        setSearching(true); setSearchErr(null);
        try { const r = await api.search(ev.id, q); ctx.setFocusIds(r.matched, `matching "${r.query}"`); }
        catch (x) { setSearchErr((x as Error).message.includes("search_unavailable") ? "Search is warming up. Try again in a moment." : "Search failed. Try again."); }
        finally { setSearching(false); }
      }}>
        <label htmlFor="find" className="sr-only">Find photos by describing them</label>
        <input id="find" className="input max-w-md !rounded-full" value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder='Find photos: "speaker on stage", "group photo", "QR code"' />
        <button className="btn btn-dark btn-sm" type="submit" disabled={searching || !query.trim()}>{searching ? "Searching…" : "Find"}</button>
        <span className="text-xs text-muted">Runs on our server. Photos never leave it.</span>
        {searchErr && <span role="alert" className="text-xs text-[#c93c3c]">{searchErr}</span>}
      </form>

      <div className="mt-4 flex flex-wrap items-center gap-2" role="group" aria-label="Filters">
        {FILTERS.map(([f, label]) => {
          const n = ev.photos.filter(test[f]).length;
          return <button key={f} aria-pressed={filter === f && !ctx.focusIds} onClick={() => { ctx.setFocusIds(null); setFilter(f); }}
            className={`btn btn-sm ${filter === f && !ctx.focusIds ? "btn-dark" : "btn-ghost"}`}>{label} <span className="opacity-60">{n}</span></button>;
        })}
        {ctx.focusIds && <button className="btn btn-sm bg-coral-soft text-coral-dark" onClick={() => ctx.setFocusIds(null)}>Showing {ctx.focusIds.length} {ctx.focusIds.length === 1 ? "photo" : "photos"} {ctx.focusLabel?.startsWith("matching") ? ctx.focusLabel : "from QC"} · clear ✕</button>}
      </div>

      {sel.size > 0 && (
        <div className="sticky top-16 z-30 mt-3 flex flex-wrap items-center gap-2 rounded-[22px] border border-white bg-ink px-4 py-3 text-white shadow-big" role="toolbar" aria-label="Bulk actions">
          <span className="text-sm">{sel.size} selected</span>
          <button className="btn btn-sm bg-[#2e8b3a] text-white" onClick={() => ctx.decide(selIds, "keep")}>Keep</button>
          <button className="btn btn-sm bg-[#c93c3c] text-white" onClick={() => ctx.decide(selIds, "reject")}>Reject</button>
          <button className="btn btn-sm bg-[#b8942c] text-white" onClick={() => ctx.decide(selIds, "hold")}>Hold</button>
          <button className="btn btn-sm bg-white/15 text-white" onClick={() => ctx.decide(selIds, null)}>Follow AI</button>
          <button className="btn btn-sm bg-white/15 text-white" aria-expanded={intentMenu} onClick={() => setIntentMenu((v) => !v)}>Intent…</button>
          <button className="btn btn-sm ml-auto bg-white/15 text-white" onClick={() => { setSel(new Set()); setIntentMenu(false); }}>Clear</button>
          {intentMenu && <div className="w-full rounded-2xl bg-white/10 p-3"><IntentChips dark selected={[]} onToggle={bulkIntent} /></div>}
        </div>
      )}
      <p className="mt-2 text-xs text-muted">Tip: tick checkboxes, shift-click to select a range, or focus a photo and press K / X / H.</p>

      {list.length === 0 ? <div className="mt-6"><Empty title="Nothing here">No photos match this filter. That might be good news.</Empty></div> : (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
          {items.map((it) => {
            if (shown >= limit) return null;
            if (it.kind === "photo") { shown++; return card(it.photo); }
            const isOpen = open.has(it.groupId);
            const best = it.photos[0];
            shown += isOpen ? it.photos.length : 1;
            const toggleOpen = () => setOpen((s) => { const n = new Set(s); n.has(it.groupId) ? n.delete(it.groupId) : n.add(it.groupId); return n; });
            const g = ev.groups.find((x) => x.id === it.groupId);
            if (!isOpen) return (
              <div key={it.groupId} className="relative">
                <div aria-hidden className="absolute inset-0 translate-x-1.5 translate-y-1.5 rounded-[16px] bg-white/70 shadow-soft" />
                <div aria-hidden className="absolute inset-0 translate-x-0.5 translate-y-0.5 rounded-[16px] bg-white/80" />
                <div className="relative">{card(best)}
                  <div className="mt-1 grid grid-cols-2 gap-1.5">
                    <button className="btn btn-ghost btn-sm min-w-0 !px-1" title={`Expand ${it.photos.length} frames`} onClick={toggleOpen}>Expand {it.photos.length}</button>
                    <button className="btn btn-ghost btn-sm min-w-0 !px-1" onClick={() => ctx.keepBurst(it.groupId)}>Keep all</button>
                  </div>
                </div>
              </div>
            );
            return (
              <div key={it.groupId} className="col-span-full rounded-[22px] border border-line2 bg-white/50 p-3">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm"><span className="label-mono">Burst · {it.photos.length} frames</span> <span className="text-muted">{g?.reason}</span></p>
                  <div className="flex gap-1.5"><button className="btn btn-ghost btn-sm" onClick={() => ctx.keepBurst(it.groupId)}>Keep whole burst</button><button className="btn btn-ghost btn-sm" onClick={toggleOpen}>Collapse</button></div>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">{it.photos.map(card)}</div>
              </div>
            );
          })}
        </div>
      )}
      <div ref={sentinel} className="h-8" />
      {shown < items.length && <div className="text-center"><button className="btn btn-ghost" onClick={() => setLimit((l) => l + 48)}>Show more</button></div>}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-[22px] bg-white/80 p-4 text-sm">
        <span>{c.keep} kept · {c.hold} on hold (not exported or billed) · {c.reject} rejected</span>
        <button className="btn btn-dark" onClick={() => ctx.go(1)}>Continue to Look →</button>
      </div>
      {loupe && <Loupe ctx={ctx} ids={loupe.ids} start={loupe.start} onClose={() => setLoupe(null)} />}
    </div>
  );
}
