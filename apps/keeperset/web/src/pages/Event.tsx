import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Decision, EditPreset, EventDetail, Intent, Photo } from "../../../shared/contract.ts";
import { ApiError, api, errMsg } from "../api.ts";
import { Link } from "../router.tsx";
import { ErrorBox, Mascot, Spinner, usePoll } from "../ui.tsx";
import { type Ctx, countsOf } from "./eventkit.tsx";
import { CullStep } from "./Cull.tsx";
import { LookStep, ReviewStep } from "./Look.tsx";
import { QcStep } from "./Qc.tsx";
import { DeliverStep, ExportStep } from "./Export.tsx";

const STEPS = ["Cull", "Look", "Review edits", "QC", "Export & bill", "Deliver"];
const GUIDE: string[] = [
  "Accept my suggestions, then just fix the exceptions. K keep, X reject, H hold.",
  "Every photo is already auto-corrected on its own. Pick a Look for the style; everything re-renders live.",
  "Every photo is already corrected. Use the arrow keys to check them and adjust only the ones that need it.",
  "Clear the checklist so nothing awkward reaches the client.",
  "You will see the maximum cost first. Failed exports are never billed.",
  "Share a gallery link. Re-downloads are always free.",
];

export function EventPage({ id }: { id: string }) {
  const [ev, setEv] = useState<EventDetail | null>(null);
  const [err, setErr] = useState<{ status: number; msg: string } | null>(null);
  const [step, setStep] = useState(0);
  const [rev, setRev] = useState(0);
  const [focus, setFocus] = useState<{ ids: string[]; label?: string } | null>(null);
  const analyzeTried = useRef(false);
  const evRef = useRef<EventDetail | null>(null);
  evRef.current = ev;

  const load = useCallback(async () => {
    try { const e = await api.event(id); setEv(e); setErr(null); }
    catch (x) { setErr({ status: x instanceof ApiError ? x.status : 0, msg: errMsg(x) }); }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!ev || analyzeTried.current) return;
    if (ev.analysis.status === "idle" && ev.photoCount > 0 && ev.analyzedCount < ev.photoCount) {
      analyzeTried.current = true;
      api.analyze(id).then(setEv).catch((x) => setErr({ status: 0, msg: errMsg(x) }));
    }
  }, [ev, id]);

  usePoll(load, 1500, ev?.analysis.status === "running");

  const mutate = (fn: (e: EventDetail) => EventDetail) => setEv((e) => (e ? fn(e) : e));
  const mapPhotos = (ids: string[], f: (p: Photo) => Photo) => {
    const s = new Set(ids);
    mutate((e) => ({ ...e, photos: e.photos.map((p) => (s.has(p.id) ? f(p) : p)) }));
  };
  const fail = (x: unknown) => { setErr({ status: 0, msg: errMsg(x) }); load(); };

  const ctx: Ctx | null = useMemo(() => {
    if (!ev) return null;
    return {
      ev, rev,
      bumpRev: () => setRev((r) => r + 1),
      setPreset: (preset: EditPreset) => mutate((e) => ({ ...e, preset })),
      decide: (ids: string[], d: Decision | null) => {
        mapPhotos(ids, (p) => ({ ...p, decision: d, effectiveDecision: d ?? p.aiSuggestion }));
        if (ids.length === 1) api.patchPhoto(ids[0], { decision: d }).then((p) => mapPhotos([p.id], () => p)).catch(fail);
        else api.bulk(id, { photoIds: ids, decision: d }).then(setEv).catch(fail);
      },
      patch: (pid: string, patch) => {
        mapPhotos([pid], (p) => ({ ...p, ...(patch.rating !== undefined ? { rating: patch.rating } : {}), ...(patch.intents ? { intents: patch.intents } : {}), ...(patch.note !== undefined ? { note: patch.note } : {}), ...(patch.adjust ? { adjust: patch.adjust } : {}) }));
        api.patchPhoto(pid, patch).then((p) => { mapPhotos([p.id], () => p); if (patch.intents || patch.adjust) setRev((r) => r + 1); }).catch(fail);
      },
      bulkIntent: (ids: string[], add?: Intent[], remove?: Intent[]) => {
        mapPhotos(ids, (p) => ({ ...p, intents: [...new Set([...p.intents.filter((i) => !remove?.includes(i)), ...(add ?? [])])] }));
        api.bulk(id, { photoIds: ids, addIntents: add, removeIntents: remove }).then((e) => { setEv(e); setRev((r) => r + 1); }).catch(fail);
      },
      keepBurst: (gid: string) => {
        const g = evRef.current?.groups.find((x) => x.id === gid);
        if (g) mapPhotos(g.photoIds, (p) => ({ ...p, decision: "keep", effectiveDecision: "keep" }));
        api.keepAll(gid).then(setEv).catch(fail);
      },
      acceptAi: async () => { try { setEv(await api.acceptAi(id)); } catch (x) { fail(x); } },
      reload: load,
      go: (s: number) => { setStep(s); window.scrollTo(0, 0); },
      focusIds: focus?.ids ?? null,
      focusLabel: focus?.label ?? null,
      setFocusIds: (ids: string[] | null, label?: string) => setFocus(ids ? { ids, label } : null),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ev, rev, focus, id, load]);

  if (err && !ev) {
    return <div className="mx-auto max-w-3xl px-5 py-16"><ErrorBox retry={load}>{err.status === 404 ? "This event wasn't found for your studio." : err.msg}</ErrorBox><Link to="/studio" className="btn btn-ghost mt-4">Back to studio</Link></div>;
  }
  if (!ev || !ctx) return <div className="mx-auto max-w-6xl px-5 py-16"><Spinner label="Loading event…" /></div>;

  const c = countsOf(ev.photos);
  const running = ev.analysis.status === "running";
  const pct = ev.analysis.total ? Math.round((ev.analysis.done / ev.analysis.total) * 100) : 0;

  return (
    <div className="mx-auto max-w-[1400px] px-4 pb-24 pt-6 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link to="/studio" className="label-mono hover:text-ink">← Studio</Link>
          <h1 className="font-display mt-1 break-words text-4xl sm:text-6xl">{ev.name}</h1>
        </div>
        <dl className="flex flex-wrap gap-2 text-sm" aria-label="Counts">
          {[["Keep", c.keep, "bg-p-green"], ["Reject", c.reject, "bg-[#fde0e0]"], ["Hold", c.hold, "bg-p-sand"], ["Undecided", c.undecided, "bg-p-blue"], ["Blur-flagged", c.blur, "bg-p-lilac"], ["Grouped", c.grouped, "bg-p-sky"]].map(([l, n, b]) => (
            <div key={l as string} className={`rounded-full px-3 py-1 ${b}`}><dd className="inline font-semibold">{n as number}</dd> <dt className="inline text-muted">{l as string}</dt></div>
          ))}
        </dl>
      </div>

      <ol className="mt-5 flex gap-1 overflow-x-auto rounded-full border border-white bg-white/90 p-1 shadow-soft" aria-label="Pipeline steps">
        {STEPS.map((s, i) => (
          <li key={s} className="flex-1">
            <button onClick={() => setStep(i)} aria-current={i === step ? "step" : undefined}
              className={`w-full whitespace-nowrap rounded-full px-3 py-2 text-sm transition-colors ${i === step ? "bg-ink text-white" : "text-muted hover:bg-paper hover:text-ink"}`}>
              <span className="font-mono text-[11px] opacity-60">{i + 1}</span> {s}
            </button>
          </li>
        ))}
      </ol>

      <div className="mt-4 flex items-center gap-3 text-sm text-muted">
        <Mascot size={44} action={running ? "think" : "still"} />
        {running ? <span role="status" className="text-ink">Tofu is sorting {ev.analysis.total} frames… {ev.analysis.done}/{ev.analysis.total}</span> : <span>{ev.photoCount === 0 ? "This event has no photos yet. Go back to the studio to import some." : GUIDE[step]}</span>}
      </div>
      {running && <div className="mt-2 h-2 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div className="h-full bg-coral transition-all" style={{ width: `${pct}%` }} /></div>}
      {err && <div className="mt-3"><ErrorBox retry={load}>{err.msg}</ErrorBox></div>}

      <div className="mt-6">
        {step === 0 && <CullStep ctx={ctx} />}
        {step === 1 && <LookStep ctx={ctx} />}
        {step === 2 && <ReviewStep ctx={ctx} />}
        {step === 3 && <QcStep ctx={ctx} />}
        {step === 4 && <ExportStep ctx={ctx} />}
        {step === 5 && <DeliverStep ctx={ctx} />}
      </div>

      <div className="mt-8 flex justify-between">
        <button className="btn btn-ghost" disabled={step === 0} onClick={() => ctx.go(step - 1)}>← {STEPS[step - 1] ?? ""}</button>
        <button className="btn btn-dark" disabled={step === STEPS.length - 1} onClick={() => ctx.go(step + 1)}>{STEPS[step + 1] ?? ""} →</button>
      </div>
    </div>
  );
}
