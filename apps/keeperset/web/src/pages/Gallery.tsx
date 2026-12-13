import { useEffect, useState } from "react";
import { ApiError, api } from "../api.ts";
import { Logo, Mascot } from "../ui.tsx";

type G = Awaited<ReturnType<typeof api.publicGallery>>;

function Heart({ on, name, onClick, className = "", dark = false }: { on: boolean; name: string; onClick: () => void; className?: string; dark?: boolean }) {
  return (
    <button type="button" aria-pressed={on} aria-label="Add to favourites" data-photo={name} title={on ? "Remove from favourites" : "Add to favourites"} onClick={onClick}
      className={`flex h-9 w-9 items-center justify-center rounded-full shadow-soft transition-transform active:scale-90 ${dark ? "bg-white/10" : "bg-white/90"} ${className}`}>
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill={on ? "#FF5A3C" : "none"} stroke={on ? "#FF5A3C" : dark ? "#fff" : "#1b1b1a"} strokeWidth="2" strokeLinejoin="round">
        <path d="M12 21s-7.5-4.6-9.5-9.2C1.2 8.6 3 5.5 6.2 5.5c2 0 3.2 1.1 3.8 2 .6-.9 1.8-2 3.8-2 3.2 0 5 3.1 3.7 6.3C19.5 16.4 12 21 12 21z" />
      </svg>
    </button>
  );
}

export function GalleryPage({ token }: { token: string }) {
  const [g, setG] = useState<G | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [onlyFavs, setOnlyFavs] = useState(false);
  const [favErr, setFavErr] = useState<string | null>(null);
  useEffect(() => { api.publicGallery(token).then(setG).catch((x) => setErr(x instanceof ApiError && x.status === 404 ? "This gallery link is not valid or has been removed." : "Could not load this gallery right now.")); }, [token]);
  useEffect(() => {
    if (open === null || !g) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(null);
      else if (e.key === "ArrowRight") setOpen((i) => (i === null ? i : Math.min(g.photos.length - 1, i + 1)));
      else if (e.key === "ArrowLeft") setOpen((i) => (i === null ? i : Math.max(0, i - 1)));
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, g]);
  const src = (id: string, size: "web" | "full") => `/api/g/${token}/photos/${id}?size=${size}`;
  const setFav = (exportId: string, favorite: boolean) => setG((cur) => cur && { ...cur, photos: cur.photos.map((p) => (p.exportId === exportId ? { ...p, favorite } : p)) });
  // Optimistic: flip now, send the request, roll back and show a message if it fails.
  const toggle = (exportId: string) => {
    const was = g?.photos.find((p) => p.exportId === exportId)?.favorite ?? false;
    setFav(exportId, !was);
    setFavErr(null);
    api.setFavorite(token, exportId, !was).catch((x) => {
      setFav(exportId, was);
      setFavErr(x instanceof ApiError && x.status === 429 ? "You are tapping very fast. Please wait a moment." : "Could not save that favourite. Please try again.");
    });
  };

  if (err) return <div className="mx-auto flex max-w-md flex-col items-center gap-4 px-5 py-24 text-center"><Mascot size={110} action="idle" /><p className="font-display text-4xl">{err}</p></div>;
  if (!g) return <p className="p-10 text-center text-sm text-muted" role="status">Loading gallery…</p>;
  const cur = open !== null ? g.photos[open] : null;
  const favCount = g.photos.filter((p) => p.favorite).length;
  const shown = g.photos.map((p, i) => ({ p, i })).filter(({ p }) => !onlyFavs || p.favorite);
  return (
    <div className="px-4 pb-16 pt-12 sm:px-8">
      <header className="mx-auto max-w-3xl text-center">
        <p className="label-mono">{g.studioName}</p>
        <h1 className="font-display mt-3 text-[clamp(48px,9vw,96px)]">{g.eventName}</h1>
        <p className="mt-3 text-sm text-muted">{g.photos.length} {g.photos.length === 1 ? "photo" : "photos"} · tap a photo to view and download the original.</p>
      </header>
      <div className="mx-auto mt-6 flex max-w-[1400px] flex-wrap items-center justify-center gap-3">
        <span className="text-sm font-semibold" role="status" aria-live="polite">{favCount} {favCount === 1 ? "favourite" : "favourites"}</span>
        <button type="button" aria-pressed={onlyFavs} onClick={() => setOnlyFavs((v) => !v)} className={`btn btn-sm ${onlyFavs ? "btn-coral" : "btn-ghost"}`}>Show favourites</button>
        {favErr && <span className="text-sm text-[#b3261e]" role="alert">{favErr}</span>}
      </div>
      {onlyFavs && shown.length === 0 && <p className="mt-8 text-center text-sm text-muted">No favourites yet. Tap the heart on a photo to add it.</p>}
      <div className="mx-auto mt-6 max-w-[1400px] columns-2 gap-3 sm:columns-3 lg:columns-4">
        {shown.map(({ p, i }) => (
          <div key={p.exportId} className="reveal in relative mb-3 overflow-hidden rounded-[16px] bg-line shadow-soft">
            <button onClick={() => setOpen(i)} className="block w-full" aria-label={`View ${p.filename}`}>
              <img src={src(p.exportId, "web")} alt={p.filename} width={p.width} height={p.height} loading="lazy" className="block h-auto w-full transition-transform duration-500 hover:scale-[1.03]" />
            </button>
            <Heart on={p.favorite} name={p.filename} onClick={() => toggle(p.exportId)} className="absolute right-2 top-2" />
          </div>
        ))}
      </div>
      <footer className="mt-12 flex justify-center text-sm text-muted"><span className="flex items-center gap-2">Delivered with <Logo /></span></footer>
      {cur && (
        <div role="dialog" aria-modal="true" aria-label="Photo viewer" className="fixed inset-0 z-50 flex flex-col bg-[#0e0e0d] text-white">
          <div className="flex items-center justify-between p-3 text-sm"><span className="font-mono text-xs">{cur.filename} · {open! + 1}/{g.photos.length}</span>
            <span className="flex gap-2"><Heart on={cur.favorite} name={cur.filename} onClick={() => toggle(cur.exportId)} dark /><a className="btn btn-coral btn-sm" href={src(cur.exportId, "full")} download={cur.filename}>Download original</a><button className="btn btn-sm bg-white/10 text-white" onClick={() => setOpen(null)}>Close ✕</button></span></div>
          <div className="flex min-h-0 flex-1 items-center justify-center p-2"><img src={src(cur.exportId, "web")} alt={cur.filename} className="max-h-full max-w-full object-contain" /></div>
          <div className="flex justify-between p-3"><button className="btn btn-sm bg-white/10 text-white" disabled={open === 0} onClick={() => setOpen(open! - 1)}>← Prev</button><button className="btn btn-sm bg-white/10 text-white" disabled={open === g.photos.length - 1} onClick={() => setOpen(open! + 1)}>Next →</button></div>
        </div>
      )}
    </div>
  );
}
