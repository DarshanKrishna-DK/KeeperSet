import { useCallback, useEffect, useRef, useState } from "react";
import type { ClientGallery, EventFavorites, ExportBatch, ExportQuote } from "../../../shared/contract.ts";
import { ApiError, api, errMsg, money } from "../api.ts";
import { Link } from "../router.tsx";
import { Empty, ErrorBox, Mascot, Spinner, usePoll } from "../ui.tsx";
import { type Ctx, effective } from "./eventkit.tsx";

const ST: Record<string, string> = { queued: "bg-line text-muted", running: "bg-p-blue text-[#2a3f9e]", succeeded: "bg-p-green text-[#1f6b2a]", failed: "bg-[#fde0e0] text-[#a31616]" };

export function ExportStep({ ctx }: { ctx: Ctx }) {
  const id = ctx.ev.id;
  const key = `ks-batch-${id}`;
  const [quote, setQuote] = useState<ExportQuote | null>(null);
  const [qErr, setQErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [sim, setSim] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "billing" | "quote" | "err"; text: string } | null>(null);
  const [batch, setBatch] = useState<ExportBatch | null>(null);
  const hold = ctx.ev.photos.filter((p) => effective(p) === "hold").length;
  const sig = ctx.ev.photos.map((p) => (effective(p) === "keep" ? 1 : 0) + (p.billed ? "b" : "")).join("");
  const dlg = useRef<HTMLButtonElement>(null);

  const loadQuote = useCallback(() => api.quote(id).then((q) => { setQuote(q); setQErr(null); return q; }).catch((x) => { setQErr(errMsg(x)); return null; }), [id]);
  useEffect(() => { loadQuote(); }, [loadQuote, sig]);
  const loadBatch = useCallback(async () => {
    const b = localStorage.getItem(key);
    if (!b) return;
    try { const x = await api.batch(b); setBatch(x); if (x.status === "done") { ctx.reload(); loadQuote(); } } catch { /* ignore */ }
  }, [key]); // eslint-disable-line
  useEffect(() => { loadBatch(); }, [loadBatch]);
  usePoll(loadBatch, 1200, batch?.status === "running");
  useEffect(() => { if (confirm) dlg.current?.focus(); }, [confirm]);

  const go = async () => {
    if (!quote) return;
    setBusy(true); setMsg(null);
    try {
      const b = await api.exportBatch(id, quote.maxCents, sim ? 1 : undefined);
      localStorage.setItem(key, b.id); setBatch(b); setConfirm(false);
    } catch (x) {
      setConfirm(false);
      if (x instanceof ApiError && x.status === 409) setMsg({ kind: "billing", text: "Your plan is not active yet. Enroll in sandbox billing first." });
      else if (x instanceof ApiError && x.status === 422) { await loadQuote(); setMsg({ kind: "quote", text: "The quote changed while you were deciding. Check the refreshed total and confirm again." }); }
      else setMsg({ kind: "err", text: errMsg(x) });
    } finally { setBusy(false); }
  };
  const retry = async (itemId: string) => { try { await api.retry(itemId); await loadBatch(); ctx.reload(); } catch (x) { setMsg({ kind: "err", text: errMsg(x) }); } };

  if (ctx.ev.photoCount === 0) return <Empty title="Nothing to export" />;
  const total = quote ? quote.approvedCount : 0;
  return (
    <div className="space-y-6">
      <div className="card p-6 md:p-8">
        <p className="label-mono">Cost before you commit</p>
        {qErr ? <div className="mt-3"><ErrorBox retry={loadQuote}>{qErr}</ErrorBox></div> : !quote ? <div className="mt-3"><Spinner label="Getting quote…" /></div> : (
          <>
            <p className="font-display mt-2 text-5xl sm:text-6xl">{quote.approvedCount} approved × {money(quote.unitPriceCents)} = <em>max {money(quote.maxCents)}</em></p>
            <p className="mt-2 text-sm text-muted">before tax · {quote.alreadyExported} already exported (free to re-export) · failed exports are never billed{hold > 0 && ` · ${hold} on hold are excluded`}</p>
            <p className="mt-1 text-sm text-muted">Charged automatically: at US$10 of usage or month end, whichever comes first.</p>
            <div className="mt-5 flex flex-wrap items-center gap-4">
              <button className="btn btn-coral px-6 py-3 text-[15px]" disabled={quote.approvedCount === 0 || batch?.status === "running"} onClick={() => setConfirm(true)}>Export {total} {total === 1 ? "photo" : "photos"}</button>
              <label className="flex items-center gap-2 rounded-full border border-dashed border-line2 px-3 py-1.5 text-xs text-muted"><input type="checkbox" className="h-4 w-4 accent-[#FF5A3C]" checked={sim} onChange={(e) => setSim(e.target.checked)} /> Demo: simulate 1 failed export</label>
              <a className="text-sm text-blue underline" href={`/api/events/${id}/delivery.zip`}>Download all (ZIP), free</a>
            </div>
          </>
        )}
        {msg && (
          <div role="alert" className="mt-4 rounded-[16px] bg-coral-soft p-4 text-sm text-coral-dark">
            {msg.text} {msg.kind === "billing" && <Link to="/billing" className="font-medium underline">Enroll on the billing page →</Link>}
          </div>
        )}
      </div>

      {batch && (
        <div className="card p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-3"><Mascot key={`${batch.status}-${batch.failed}`} size={56} action={batch.status === "running" ? "think" : batch.failed > 0 ? "shake" : batch.succeeded > 0 ? "celebrate" : "still"} /><p className="label-mono">Export batch</p></div>
              <p className="mt-1 text-sm">{batch.status === "running" ? <span role="status" className="flex items-center gap-2"><span className="pulse-dot h-2 w-2 rounded-full bg-coral" />Exporting… {batch.succeeded + batch.failed}/{batch.items.length}</span> : `${batch.succeeded} succeeded · ${batch.failed} failed · ${batch.billedUnits} billed (${money(batch.billedUnits * (quote?.unitPriceCents ?? 5))})`}</p>
            </div>
            <a className="btn btn-dark" href={`/api/events/${id}/delivery.zip`}>Download all (ZIP), free</a>
          </div>
          <ul className="mt-4 max-h-[420px] divide-y divide-line overflow-auto text-sm">
            {batch.items.map((it) => (
              <li key={it.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="min-w-0 flex-1 truncate font-mono text-xs">{it.filename}</span>
                <span className={`pill ${ST[it.status]}`}>{it.status}</span>
                {it.billed && <span className="pill bg-ink text-white">billed</span>}
                {it.error && <span className="text-xs text-coral-dark">{it.error}</span>}
                {it.status === "failed" && <><button className="btn btn-ghost btn-sm" onClick={() => retry(it.id)}>Retry export</button><span className="text-xs text-muted">billed {money(quote?.unitPriceCents ?? 5)} only if it succeeds</span></>}
                {it.status === "succeeded" && <button className="btn btn-ghost btn-sm" onClick={() => retry(it.id)}>Re-export (free)</button>}
                {it.status === "succeeded" && <a className="text-xs text-blue underline" href={`/api/exports/${it.id}/download`}>Download</a>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {confirm && quote && (
        <div role="dialog" aria-modal="true" aria-labelledby="cf-t" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onKeyDown={(e) => e.key === "Escape" && setConfirm(false)}>
          <div className="card w-full max-w-md p-7 shadow-big !bg-white">
            <h2 id="cf-t" className="font-display text-4xl">Confirm export</h2>
            <p className="mt-3 text-sm">You are approving the export of <b>{quote.approvedCount}</b> photos. The most you can be billed is <b>{money(quote.maxCents)}</b> before tax ({money(quote.unitPriceCents)} each). You are only billed for photos that export successfully.</p>
            {sim && <p className="mt-2 rounded-xl bg-p-sand p-2 text-xs">Demo mode: one export will be made to fail on purpose, so it will not be billed.</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button className="btn btn-ghost" onClick={() => setConfirm(false)}>Cancel</button>
              <button ref={dlg} className="btn btn-coral" disabled={busy} onClick={go}>{busy ? "Starting…" : `Export, max ${money(quote.maxCents)}`}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function DeliverStep({ ctx }: { ctx: Ctx }) {
  const id = ctx.ev.id;
  const done = ctx.ev.photos.filter((p) => p.exportStatus === "succeeded").length;
  const [g, setG] = useState<ClientGallery | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [ready, setReady] = useState<boolean | null>(null);
  useEffect(() => { api.qc(id).then((q) => setReady(q.readyToDeliver)).catch(() => setReady(null)); }, [id]);
  const [favs, setFavs] = useState<EventFavorites | null>(null);
  const [onlyPicks, setOnlyPicks] = useState(false);
  const refreshFavs = () => { api.favorites(id).then(setFavs).catch(() => setFavs(null)); };
  useEffect(() => { refreshFavs(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const make = async () => { try { setG(await api.galleryLink(id)); setErr(null); } catch (x) { setErr(errMsg(x)); } };
  const full = g ? new URL(g.url, location.origin).toString() : "";
  const copy = async () => { try { await navigator.clipboard.writeText(full); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { setErr("Copy failed. Select the link and copy it manually."); } };

  if (done === 0) return <Empty title="Nothing delivered yet">Export your approved photos first. The client gallery shows only successfully exported photos.</Empty>;
  return (
    <div className="card mx-auto max-w-2xl p-8 text-center">
      <Mascot size={96} action="hop" />
      <h2 className="font-display mt-2 text-5xl">{done} {done === 1 ? "photo" : "photos"} ready to deliver</h2>
      {ready === false && <p className="mt-2 rounded-xl bg-p-sand p-2 text-sm">QC still has open items. <button className="underline" onClick={() => ctx.go(3)}>Review the checklist</button></p>}
      {err && <div className="mt-3"><ErrorBox>{err}</ErrorBox></div>}
      {!g ? <button className="btn btn-dark mt-5 px-6 py-3" onClick={make}>Create client gallery link</button> : (
        <div className="mt-5 text-left">
          <label className="label-mono" htmlFor="gl">Client gallery link</label>
          <div className="mt-1 flex gap-2"><input id="gl" readOnly value={full} className="input font-mono text-xs" onFocus={(e) => e.target.select()} /><button className="btn btn-dark" onClick={copy}>{copied ? "Copied" : "Copy"}</button></div>
          <a className="mt-2 inline-block text-sm text-blue underline" href={g.url} target="_blank" rel="noreferrer">Open gallery in a new tab</a>
        </div>
      )}
      <p className="mt-5 text-sm text-muted">Downloads and re-downloads are free and never billed. <a className="text-blue underline" href={`/api/events/${id}/delivery.zip`}>Download all (ZIP)</a></p>
      <div className="mt-5 rounded-2xl border border-line p-4 text-left">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold" role="status">Client favourites: {favs ? favs.count : 0}</p>
          <button type="button" className="btn btn-ghost btn-sm" onClick={refreshFavs}>Refresh</button>
        </div>
        {favs && favs.count > 0 ? (
          <>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" checked={onlyPicks} onChange={(e) => setOnlyPicks(e.target.checked)} /> Show only picks</label>
              <a className="text-blue underline" href={`/api/events/${id}/delivery.zip?favorites=1`}>Download favourites (ZIP)</a>
            </div>
            {onlyPicks && (
              <ul className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5">
                {favs.photos.map((p) => (
                  <li key={p.photoId}><img src={`/api/photos/${p.photoId}/image?variant=thumb`} alt={p.filename} loading="lazy" className="aspect-square w-full rounded-xl object-cover" /></li>
                ))}
              </ul>
            )}
          </>
        ) : <p className="mt-1 text-sm text-muted">When your client taps the heart on photos in the gallery, their picks show up here.</p>}
      </div>
    </div>
  );
}
