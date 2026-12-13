import { useCallback, useEffect, useState } from "react";
import type { ExportSettings, QcReport } from "../../../shared/contract.ts";
import { EXPORT_FORMATS } from "../../../shared/contract.ts";
import { api, errMsg } from "../api.ts";
import { ErrorBox, Spinner } from "../ui.tsx";
import type { Ctx } from "./eventkit.tsx";

const ST = { pass: ["Pass", "bg-p-green text-[#1f6b2a]", "✓"], warn: ["Warning", "bg-p-sand text-[#6b5a1f]", "!"], fail: ["Fail", "bg-[#fde0e0] text-[#a31616]", "✕"] } as const;

export function exampleName(t: string, event: string, n = 7, original = "IMG_0042") {
  const slug = event.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "event";
  return (t || "{event}_{seq}").replace(/\{event\}/g, slug).replace(/\{seq\}/g, String(n).padStart(4, "0")).replace(/\{original\}/g, original) + ".jpg";
}

export function QcStep({ ctx }: { ctx: Ctx }) {
  const id = ctx.ev.id;
  const [qc, setQc] = useState<QcReport | null>(null);
  const [qcErr, setQcErr] = useState<string | null>(null);
  const [s, setS] = useState<ExportSettings | null>(null);
  const [sErr, setSErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const loadQc = useCallback(() => api.qc(id).then((r) => { setQc(r); setQcErr(null); }).catch((x) => setQcErr(errMsg(x))), [id]);
  useEffect(() => { loadQc(); api.exportSettings(id).then(setS).catch((x) => setSErr(errMsg(x))); }, [id, loadQc]);

  const upd = (p: Partial<ExportSettings>) => { setSaved(false); setS((c) => (c ? { ...c, ...p } : c)); };
  const save = async () => {
    if (!s) return;
    try { setS(await api.saveExportSettings(id, s)); setSaved(true); setSErr(null); loadQc(); } catch (x) { setSErr(errMsg(x)); }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section>
        <p className="label-mono mb-3">Pre-delivery checklist</p>
        {qcErr && <ErrorBox retry={loadQc}>{qcErr}</ErrorBox>}
        {!qc && !qcErr && <Spinner label="Running QC…" />}
        {qc && (
          <>
            <p className={`mb-3 rounded-full px-4 py-2 text-sm ${qc.readyToDeliver ? "bg-p-green text-[#1f6b2a]" : "bg-p-sand text-[#6b5a1f]"}`}>{qc.readyToDeliver ? "Ready to deliver." : "Not ready yet. Clear the failing items before sharing."}</p>
            <ul className="space-y-2">
              {qc.items.map((it) => {
                const [label, cls, icon] = ST[it.status];
                const clickable = !!it.photoIds?.length;
                const body = (
                  <>
                    <span aria-hidden className={`pill ${cls} h-7 w-7 justify-center !p-0`}>{icon}</span>
                    <span className="min-w-0 flex-1 text-left"><b className="block text-sm">{it.label}</b><span className="block text-xs text-muted">{it.detail}</span></span>
                    <span className={`pill ${cls}`}>{label}</span>
                    {clickable && <span className="text-xs text-blue">{it.photoIds!.length} {it.photoIds!.length === 1 ? "photo" : "photos"} →</span>}
                  </>
                );
                return <li key={it.id}>{clickable
                  ? <button className="card flex w-full items-center gap-3 !rounded-[16px] p-3 hover:bg-white" onClick={() => { ctx.setFocusIds(it.photoIds!, it.label); ctx.go(0); }}>{body}</button>
                  : <div className="card flex items-center gap-3 !rounded-[16px] p-3">{body}</div>}</li>;
              })}
            </ul>
            <button className="btn btn-ghost btn-sm mt-3" onClick={loadQc}>Re-run QC</button>
          </>
        )}
      </section>

      <section className="card p-6">
        <p className="label-mono">Export settings</p>
        {sErr && <div className="mt-3"><ErrorBox>{sErr}</ErrorBox></div>}
        {!s && !sErr && <div className="mt-3"><Spinner label="Loading settings…" /></div>}
        {s && (
          <form className="mt-3 space-y-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
            <div><label className="label-mono mb-1 block" htmlFor="fmt">Delivery format</label>
              <select id="fmt" className="input" value={s.format} onChange={(e) => upd({ format: e.target.value as ExportSettings["format"] })}>
                {EXPORT_FORMATS.map((f) => <option key={f.id} value={f.id}>{f.label}: {f.use}</option>)}</select>
              <p className="mt-1 text-xs text-muted">Every photo is rendered once with your Look and edits, then encoded to {EXPORT_FORMATS.find((f) => f.id === s.format)?.label}. Imports accept JPEG, TIFF, PNG, WebP, AVIF and camera RAW (CR2, CR3, NEF, ARW, DNG, RAF, ORF, RW2, PEF).</p></div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="label-mono mb-1 block" htmlFor="le">Long edge</label>
                <select id="le" className="input" value={s.longEdge} onChange={(e) => upd({ longEdge: +e.target.value as ExportSettings["longEdge"] })}>
                  <option value={0}>Full resolution</option><option value={4096}>4096 px</option><option value={3000}>3000 px</option><option value={2048}>2048 px</option><option value={1600}>1600 px (social)</option></select></div>
              {EXPORT_FORMATS.find((f) => f.id === s.format)?.lossy !== false
                ? <div><label className="label-mono mb-1 block" htmlFor="q">Quality · {s.quality}</label><input id="q" type="range" min={60} max={100} value={s.quality} onChange={(e) => upd({ quality: +e.target.value })} /></div>
                : <div><p className="label-mono mb-1">Quality</p><p className="text-sm text-muted">Lossless</p></div>}
            </div>
            <div><label className="label-mono mb-1 block" htmlFor="fn">File naming template</label><input id="fn" className="input font-mono" value={s.fileNameTemplate} onChange={(e) => upd({ fileNameTemplate: e.target.value })} />
              <p className="mt-1 text-xs text-muted">Tokens {"{event} {seq} {original}"} → <span className="font-mono text-ink">{exampleName(s.fileNameTemplate, ctx.ev.name)}</span></p></div>
            <div><label className="label-mono mb-1 block" htmlFor="ar">Artist (EXIF)</label><input id="ar" className="input" value={s.artist} onChange={(e) => upd({ artist: e.target.value })} /></div>
            <div><label className="label-mono mb-1 block" htmlFor="cp">Copyright (EXIF)</label><input id="cp" className="input" value={s.copyright} onChange={(e) => upd({ copyright: e.target.value })} placeholder="© 2026 Your Studio" /></div>
            <div><label className="label-mono mb-1 block" htmlFor="wm">Proof watermark (client gallery previews only)</label><input id="wm" className="input" value={s.proofWatermark} onChange={(e) => upd({ proofWatermark: e.target.value })} placeholder="e.g. PROOF" />
              <p className="mt-1 text-xs text-muted">Never applied to paid deliverables.</p></div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[#FF5A3C]" checked={s.stripLocation} onChange={(e) => upd({ stripLocation: e.target.checked })} /> Strip GPS location and camera serials</label>
            <p className="text-xs text-muted">Colour space: sRGB (always, for client delivery).</p>
            <div className="flex items-center gap-3"><button className="btn btn-dark" type="submit">Save settings</button>{saved && <span role="status" className="text-sm text-[#1f6b2a]">Saved</span>}</div>
          </form>
        )}
      </section>
    </div>
  );
}
