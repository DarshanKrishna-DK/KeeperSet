import { useEffect, useState } from "react";
import { ApiError, api } from "../api.ts";
import { Logo, Mascot } from "../ui.tsx";

type G = Awaited<ReturnType<typeof api.publicGallery>>;

export function GalleryPage({ token }: { token: string }) {
  const [g, setG] = useState<G | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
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

  if (err) return <div className="mx-auto flex max-w-md flex-col items-center gap-4 px-5 py-24 text-center"><Mascot size={110} action="idle" /><p className="font-display text-4xl">{err}</p></div>;
  if (!g) return <p className="p-10 text-center text-sm text-muted" role="status">Loading gallery…</p>;
  const cur = open !== null ? g.photos[open] : null;
  return (
    <div className="px-4 pb-16 pt-12 sm:px-8">
      <header className="mx-auto max-w-3xl text-center">
        <p className="label-mono">{g.studioName}</p>
        <h1 className="font-display mt-3 text-[clamp(48px,9vw,96px)]">{g.eventName}</h1>
        <p className="mt-3 text-sm text-muted">{g.photos.length} {g.photos.length === 1 ? "photo" : "photos"} · tap a photo to view and download the original.</p>
      </header>
      <div className="mx-auto mt-10 max-w-[1400px] columns-2 gap-3 sm:columns-3 lg:columns-4">
        {g.photos.map((p, i) => (
          <button key={p.exportId} onClick={() => setOpen(i)} className="reveal in mb-3 block w-full overflow-hidden rounded-[16px] bg-line shadow-soft" aria-label={`View ${p.filename}`}>
            <img src={src(p.exportId, "web")} alt={p.filename} width={p.width} height={p.height} loading="lazy" className="block h-auto w-full transition-transform duration-500 hover:scale-[1.03]" />
          </button>
        ))}
      </div>
      <footer className="mt-12 flex justify-center text-sm text-muted"><span className="flex items-center gap-2">Delivered with <Logo /></span></footer>
      {cur && (
        <div role="dialog" aria-modal="true" aria-label="Photo viewer" className="fixed inset-0 z-50 flex flex-col bg-[#0e0e0d] text-white">
          <div className="flex items-center justify-between p-3 text-sm"><span className="font-mono text-xs">{cur.filename} · {open! + 1}/{g.photos.length}</span>
            <span className="flex gap-2"><a className="btn btn-coral btn-sm" href={src(cur.exportId, "full")} download={cur.filename}>Download original</a><button className="btn btn-sm bg-white/10 text-white" onClick={() => setOpen(null)}>Close ✕</button></span></div>
          <div className="flex min-h-0 flex-1 items-center justify-center p-2"><img src={src(cur.exportId, "web")} alt={cur.filename} className="max-h-full max-w-full object-contain" /></div>
          <div className="flex justify-between p-3"><button className="btn btn-sm bg-white/10 text-white" disabled={open === 0} onClick={() => setOpen(open! - 1)}>← Prev</button><button className="btn btn-sm bg-white/10 text-white" disabled={open === g.photos.length - 1} onClick={() => setOpen(open! + 1)}>Next →</button></div>
        </div>
      )}
    </div>
  );
}
