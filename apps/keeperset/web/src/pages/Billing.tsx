import { useCallback, useEffect, useState } from "react";
import type { BillingSummary } from "../../../shared/contract.ts";
import { ApiError, api, errMsg, fmtDate, fmtDay, money } from "../api.ts";
import { BadgePill, Empty, ErrorBox, Mascot, Spinner, usePoll } from "../ui.tsx";

const INV: Record<string, string> = {
  draft: "bg-p-sand text-[#6b5a1f]", open: "bg-coral-soft text-coral-dark", paid: "bg-p-green text-[#1f6b2a]",
  uncollectible: "bg-[#fde0e0] text-[#a31616]", void: "bg-line text-muted",
};

export function BillingPage() {
  const [s, setS] = useState<BillingSummary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setS(await api.summary()); setErr(null); } catch (x) { setErr(errMsg(x)); }
  }, []);
  useEffect(() => { load(); }, [load]);
  usePoll(load, 3000, true);

  const enroll = async () => {
    setBusy("enroll"); setMsg(null);
    try { const { url } = await api.checkout(); window.location.href = url; }
    catch (x) { setMsg(x instanceof ApiError && x.status === 503 ? "Stripe is not configured on this server yet." : errMsg(x)); setBusy(null); }
  };
  const portal = async () => {
    setBusy("portal"); setMsg(null);
    try { const { url } = await api.portal(); window.location.href = url; }
    catch (x) { setMsg(x instanceof ApiError && x.status === 409 ? "Enroll with Stripe Checkout first." : errMsg(x)); setBusy(null); }
  };
  const close = async () => {
    setBusy("close"); setMsg(null);
    try { setS(await api.closeCycle()); setMsg("Billing cycle closed in the sandbox. Waiting for Stripe's webhook to confirm the invoice."); }
    catch (x) { setMsg(x instanceof ApiError && x.status === 409 ? `Usage is still syncing to Stripe. Try again in a moment. (${x.message})` : errMsg(x)); }
    finally { setBusy(null); }
  };

  const badge = s?.studio.badge;
  const syncing = !!s?.stripe.syncing;
  return (
    <div className="mx-auto max-w-6xl px-5 pb-10 pt-10">
      <p className="label-mono enter">Billing</p>
      <h1 className="font-display enter d1 mt-3 text-6xl sm:text-8xl">Usage, <em>itemised.</em></h1>
      <p className="mt-3 text-sm text-muted">Paid status changes only when Stripe's signed webhook arrives.</p>
      {err && !s && <div className="mt-6"><ErrorBox retry={load}>{err}</ErrorBox></div>}
      {!s && !err && <div className="mt-6"><Spinner label="Loading billing…" /></div>}
      {msg && <p role="status" className="mt-4 rounded-[16px] bg-p-sand px-4 py-3 text-sm">{msg}</p>}

      {s && (
        <>
          <section className={`card mt-8 flex flex-wrap items-center justify-between gap-6 p-6 ${badge === "paid" ? "!bg-p-green" : ""}`}>
            <div className="flex items-center gap-5">
              {badge === "paid" ? <Mascot size={96} action="celebrate" /> : <Mascot size={72} action="still" />}
              <div>
                <p className="label-mono">Plan · {s.studio.name}</p>
                <div className="mt-2 flex flex-wrap items-center gap-3"><BadgePill badge={s.studio.badge} /><span className="text-sm text-muted">US${(s.unitPriceCents / 100).toFixed(2)} per exported photo</span></div>
                {s.studio.stripeCustomerId && <p className="mt-2 font-mono text-xs text-muted">{s.studio.stripeCustomerId.slice(0, 8)}…{s.studio.stripeCustomerId.slice(-4)}</p>}
                {badge === "paid" && <p className="mt-2 text-sm text-[#1f6b2a]">Tofu says: invoice paid. Nice work!</p>}
                {badge === "payment_attention" && <p className="mt-2 text-sm text-coral-dark">Stripe reported a payment problem. Open the invoice below to update it.</p>}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {(badge === "not_enrolled") && <button className="btn btn-dark" disabled={busy === "enroll"} onClick={enroll}>{busy === "enroll" ? "Opening Stripe…" : "Enroll with Stripe Checkout"}</button>}
              <button className="btn btn-ghost" onClick={async () => { try { setS(await api.sync()); } catch (x) { setMsg(errMsg(x)); } }}>Refresh from Stripe</button>
              <button className="btn btn-coral" disabled={syncing || busy === "close" || badge === "not_enrolled"} onClick={close}>Close billing cycle now (sandbox)</button>
            </div>
          </section>
          {syncing && <p className="mt-3 flex items-center gap-2 text-sm text-coral-dark" role="status"><span className="pulse-dot h-2 w-2 rounded-full bg-coral" /> Syncing with Stripe… closing the cycle is disabled until usage is confirmed.</p>}

          {(() => {
            const enrolled = badge !== "not_enrolled";
            const rules = s.billingRules;
            const threshold = rules?.thresholdCents ?? 1000;
            const pct = Math.min(100, Math.round((s.ledger.estimatedCents / threshold) * 100));
            const cycleEnd = rules?.nextCycleAt ? fmtDay(rules.nextCycleAt) : null;
            const attention = badge === "payment_attention" || s.studio.planStatus === "past_due";
            const portalBtn = enrolled && <button className="btn btn-ghost" disabled={busy === "portal"} onClick={portal}>{busy === "portal" ? "Opening Stripe…" : "Manage card and invoices"}</button>;
            return (
              <>
                {attention && (
                  <div role="alert" className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-[16px] bg-coral-soft p-4 text-sm text-coral-dark">
                    <p>Payment failed. Stripe will retry automatically. New exports are paused until it is paid; downloads stay free.</p>
                    {portalBtn}
                  </div>
                )}
                <section className="card mt-5 p-6">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <p className="label-mono">How you are charged</p>
                      <h2 className="font-display mt-1 text-3xl">{money(s.unitPriceCents)} per delivered photo</h2>
                    </div>
                    {!attention && portalBtn}
                  </div>
                  <ul className="mt-3 space-y-1 text-sm text-muted">
                    <li>Next invoice: when usage reaches {money(threshold)} or {enrolled && cycleEnd ? `on ${cycleEnd}` : "at month end"}, whichever comes first.</li>
                    {rules?.autoDebit && <li>Charged automatically to your saved card.</li>}
                  </ul>
                  <div className="mt-4">
                    <div className="flex justify-between text-xs text-muted"><span>Estimated unbilled usage</span><span>{money(s.ledger.estimatedCents)} of {money(threshold)}</span></div>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Estimated unbilled usage toward the invoice threshold">
                      <div className="h-full rounded-full bg-coral" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                </section>
              </>
            );
          })()}

          <section className="mt-6 grid gap-5 md:grid-cols-2">
            <div className="card p-6">
              <p className="label-mono">KeeperSet ledger</p>
              <h2 className="font-display mt-1 text-3xl">Estimated this cycle</h2>
              <p className="mt-4 text-5xl font-display">{money(s.ledger.estimatedCents)}</p>
              <p className="mt-1 text-sm text-muted">{s.ledger.unitsThisCycle} units × {money(s.unitPriceCents)}</p>
              <p className="mt-4 text-xs text-muted">Usage events: {s.ledger.outboxSent} sent to Stripe · {s.ledger.outboxPending} pending</p>
            </div>
            <div className="card p-6">
              <p className="label-mono">Stripe</p>
              <h2 className="font-display mt-1 text-3xl">Confirmed</h2>
              {syncing ? <p className="mt-4 flex items-center gap-2 text-lg"><span className="pulse-dot h-2.5 w-2.5 rounded-full bg-coral" />Syncing with Stripe…</p> : (
                <p className="mt-4 text-5xl font-display">{s.stripe.meterUnits ?? "n/a"}<span className="ml-2 text-base text-muted font-sans">meter units</span></p>
              )}
              <p className="mt-2 text-sm text-muted">
                {s.stripe.upcomingInvoice ? `Upcoming invoice: ${s.stripe.upcomingInvoice.quantity} units · ${money(s.stripe.upcomingInvoice.subtotalCents)} subtotal` : "No upcoming invoice reported yet."}
              </p>
              {s.stripe.testClock && <p className="mt-2 font-mono text-xs text-muted">Test clock {s.stripe.testClock.status} · {fmtDate(s.stripe.testClock.frozenTime)}</p>}
            </div>
          </section>

          <section className="mt-10">
            <p className="label-mono mb-3">Invoice history</p>
            {s.invoices.length === 0 ? <Empty title="No invoices yet">Export some approved photos, then close the billing cycle in the sandbox to see Stripe produce an invoice.</Empty> : (
              <div className="card overflow-x-auto p-2">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead><tr className="label-mono"><th className="p-3 font-normal">Period</th><th className="p-3 font-normal">Qty</th><th className="p-3 font-normal">Subtotal</th><th className="p-3 font-normal">Status</th><th className="p-3 font-normal">Updated by</th><th className="p-3 font-normal" /></tr></thead>
                  <tbody>
                    {s.invoices.map((i) => (
                      <tr key={i.id} className="border-t border-line">
                        <td className="p-3">{fmtDay(i.periodStart)} to {fmtDay(i.periodEnd)}</td>
                        <td className="p-3">{i.quantity}</td>
                        <td className="p-3">{money(i.subtotalCents)}</td>
                        <td className="p-3"><span className={`pill ${INV[i.status] ?? ""}`}>{i.status}</span></td>
                        <td className="p-3 font-mono text-xs">{i.updatedByWebhook ? `updated by webhook: ${i.updatedByWebhook}` : "n/a"}</td>
                        <td className="p-3 text-right">{i.hostedInvoiceUrl && <a className="text-blue underline" href={i.hostedInvoiceUrl} target="_blank" rel="noreferrer">View Stripe invoice</a>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="mt-10">
            <p className="label-mono mb-3">Recent webhooks</p>
            {s.recentWebhooks.length === 0 ? <p className="text-sm text-muted">No webhooks received yet.</p> : (
              <ul className="card divide-y divide-line p-2 text-sm">
                {s.recentWebhooks.map((w) => <li key={w.id} className="flex justify-between gap-3 p-3"><span className="font-mono text-xs">{w.type}</span><span className="text-muted">{fmtDate(w.receivedAt)}</span></li>)}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
