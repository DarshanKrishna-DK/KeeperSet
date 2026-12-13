import { useCallback, useEffect, useRef, useState } from "react";
import type { EventSummary, Studio } from "../../../shared/contract.ts";
import { api, errMsg, fmtDay } from "../api.ts";
import { Link, navigate } from "../router.tsx";
import { BadgePill, Empty, ErrorBox, Mascot, Spinner } from "../ui.tsx";

type FileState = { name: string; pct: number; error?: string; done?: boolean };

export function StudioPage() {
  const [studio, setStudio] = useState<Studio | null>(null);
  const [events, setEvents] = useState<EventSummary[] | null>(null);
  const [galleryEnabled, setGalleryEnabled] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [target, setTarget] = useState("");
  const [files, setFiles] = useState<FileState[]>([]);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const [s, e] = await Promise.all([api.studio(), api.events()]);
      setStudio(s); setName((n) => n || s.name); setEvents(e); setErr(null);
      if (e.length && !target) setTarget(e[0].id);
    } catch (x) { setErr(errMsg(x)); setEvents((p) => p ?? []); }
  }, [target]);
  useEffect(() => { load(); api.health().then((h) => setGalleryEnabled(!!h.galleryEnabled)).catch(() => {}); }, []); // eslint-disable-line

  const run = async (key: string, fn: () => Promise<EventSummary>) => {
    setBusy(key);
    try { const ev = await fn(); navigate(`/events/${ev.id}`); } catch (x) { setErr(errMsg(x)); } finally { setBusy(null); }
  };

  const upload = async (list: FileList | File[]) => {
    const arr = Array.from(list).filter((f) => f.type.startsWith("image/") || /\.(jpe?g|png|webp|tiff?|heic|heif|avif|cr2|cr3|nef|nrw|arw|srf|sr2|dng|raf|orf|rw2|pef|srw|3fr|iiq|erf|kdc|mrw|x3f)$/i.test(f.name));
    if (!arr.length) { setErr("No image files in that selection."); return; }
    setBusy("upload");
    try {
      let id = target;
      if (!id) { const ev = await api.createEvent(newName.trim() || "Untitled event"); id = ev.id; }
      setFiles(arr.map((f) => ({ name: f.name, pct: 0 })));
      for (let i = 0; i < arr.length; i++) {
        try {
          const r = await api.upload(id, arr[i], (pct) => setFiles((p) => p.map((x, j) => (j === i ? { ...x, pct } : x))));
          const bad = r.errors?.[0];
          setFiles((p) => p.map((x, j) => (j === i ? { ...x, pct: 100, done: true, error: bad ? bad.error : r.duplicates ? "Duplicate, skipped" : undefined } : x)));
        } catch (x) { setFiles((p) => p.map((f, j) => (j === i ? { ...f, error: errMsg(x) } : f))); }
      }
      await load();
    } catch (x) { setErr(errMsg(x)); } finally { setBusy(null); }
  };

  const rename = async () => {
    if (!studio || !name.trim() || name === studio.name) return;
    try { setStudio(await api.saveStudio(name.trim())); } catch (x) { setErr(errMsg(x)); }
  };

  return (
    <div className="mx-auto max-w-6xl px-5 pb-10 pt-10">
      <p className="label-mono enter">Studio</p>
      <div className="enter d1 mt-3 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 flex-1">
          <label htmlFor="studio-name" className="sr-only">Studio name</label>
          <textarea id="studio-name" rows={1} value={name} ref={(el) => { if (el) { el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; } }}
            onChange={(e) => setName(e.target.value.replace(/\n/g, " "))} onBlur={rename} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), (e.target as HTMLTextAreaElement).blur())}
            placeholder="Name your studio" className="font-display block w-full max-w-3xl resize-none overflow-hidden break-words border-b border-transparent bg-transparent text-[clamp(2rem,6vw,4.5rem)] leading-[1.05] hover:border-line2 focus:border-ink focus:outline-none" />
        </div>
        <div className="flex items-center gap-2">{studio && <BadgePill badge={studio.badge} />}<Link to="/billing" className="btn btn-ghost btn-sm">Billing</Link></div>
      </div>
      {err && <div className="mt-6"><ErrorBox retry={load}>{err}</ErrorBox></div>}

      <section className="mt-10 grid gap-5 lg:grid-cols-5">
        <div className="card p-6 lg:col-span-3">
          <p className="label-mono">01 · Import</p>
          <h2 className="font-display mt-2 text-4xl">Bring in a shoot</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label-mono mb-1 block" htmlFor="target">Add photos to</label>
              <select id="target" className="input" value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">A new event…</option>
                {events?.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            </div>
            {!target && (
              <div>
                <label className="label-mono mb-1 block" htmlFor="newname">New event name</label>
                <input id="newname" className="input" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Hartley wedding" />
              </div>
            )}
          </div>
          <div onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); upload(e.dataTransfer.files); }}
            className={`mt-4 flex flex-col items-center gap-2 rounded-[22px] border-2 border-dashed p-8 text-center transition-colors ${drag ? "border-coral bg-coral-soft" : "border-line2 bg-paper/60"}`}>
            <p className="text-sm">Drag photos here, or</p>
            <input ref={input} type="file" multiple accept="image/*,.cr2,.cr3,.nef,.nrw,.arw,.srf,.sr2,.dng,.raf,.orf,.rw2,.pef,.srw,.3fr,.iiq,.erf,.kdc,.mrw,.x3f,.heic,.heif,.avif,.tif,.tiff" className="sr-only" id="file-in" onChange={(e) => e.target.files && upload(e.target.files)} />
            <button className="btn btn-dark" disabled={busy === "upload"} onClick={() => input.current?.click()}>{busy === "upload" ? "Uploading…" : "Choose files"}</button>
            <p className="text-xs text-muted">JPEG, TIFF, PNG, WebP, AVIF or camera RAW (CR2, CR3, NEF, ARW, DNG and more). Importing is always free.</p>
          </div>
          {files.length > 0 && (
            <ul className="mt-4 max-h-48 space-y-1.5 overflow-auto text-sm" aria-live="polite">
              {files.map((f, i) => (
                <li key={i} className="flex items-center gap-3">
                  <span className="w-40 truncate font-mono text-xs sm:w-56">{f.name}</span>
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-line"><span className={`block h-full ${f.error && !f.done ? "bg-coral-dark" : "bg-coral"}`} style={{ width: `${f.pct}%` }} /></span>
                  <span className={`w-40 truncate text-xs ${f.error ? "text-coral-dark" : "text-muted"}`}>{f.error ?? (f.done ? "Imported" : `${f.pct}%`)}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-5 flex flex-wrap gap-2 border-t border-line pt-5">
            <button className="btn btn-coral" disabled={!!busy} onClick={() => run("e", () => api.eventSample())}>{busy === "e" ? "Loading…" : "Load real event shoot (48 photos)"}</button>
            <button className="btn btn-ghost" disabled={!!busy} onClick={() => run("s", () => api.sample())}>{busy === "s" ? "Loading…" : "Load sample shoot (32 synthetic frames)"}</button>
            <button className="btn btn-ghost" disabled={!!busy} onClick={() => run("l", () => api.sample(240))}>{busy === "l" ? "Loading…" : "Load large batch (240 synthetic)"}</button>
            {galleryEnabled && <button className="btn btn-ghost" disabled={!!busy} onClick={() => run("g", () => api.gallery())}>Import from local Gallery/</button>}
          </div>
        </div>

        <div className="lg:col-span-2">
          <p className="label-mono mb-3">02 · Events</p>
          {events === null ? <Spinner label="Loading events…" /> : events.length === 0 ? (
            <Empty title="No events yet">Load the real event shoot (or a synthetic one) to see culling, edits and billing end to end. Tofu will guide you.</Empty>
          ) : (
            <ul className="space-y-3">
              {events.map((e) => (
                <li key={e.id}>
                  <Link to={`/events/${e.id}`} className="card block p-5 transition-transform hover:-translate-y-0.5">
                    <div className="flex items-start justify-between gap-3">
                      <h3 className="font-display min-w-0 break-words text-3xl">{e.name}</h3>
                      <span className="pill bg-p-blue text-[#2a3f9e]">{e.source}</span>
                    </div>
                    <p className="mt-1 text-sm text-muted">{e.photoCount} {e.photoCount === 1 ? "photo" : "photos"} · {e.analyzedCount}/{e.photoCount} analysed · {fmtDay(e.createdAt)}</p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      <div className="mt-10 flex items-center gap-3 text-sm text-muted"><Mascot size={48} action="still" /> Sandbox demo: no login needed, your studio is tied to this browser.</div>
    </div>
  );
}
