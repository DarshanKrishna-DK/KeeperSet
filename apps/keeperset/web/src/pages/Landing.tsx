import { Link } from "../router.tsx";
import { Mascot, Reveal, SectionLabel } from "../ui.tsx";

function Float({ cls, children }: { cls: string; children: React.ReactNode }) {
  return (
    <div className={`absolute hidden rounded-[16px] border border-white bg-white/90 px-4 py-3 text-sm shadow-soft md:block ${cls}`}>{children}</div>
  );
}

const STEPS = [
  { t: "Import", d: "Drop in a day of frames, or load a sample shoot. Nothing is billed for importing.", c: "bg-p-blue" },
  { t: "Cull", d: "KeeperSet groups near-duplicates and flags blur. You keep the final say on every frame.", c: "bg-p-green" },
  { t: "Edit", d: "One preset for the whole event: exposure, warmth, contrast. Live before/after.", c: "bg-p-sand" },
  { t: "Export & pay", d: "See the maximum cost first. Only photos that export successfully become billable.", c: "bg-p-lilac" },
];

export function Landing() {
  return (
    <div>
      <section className="relative mx-auto max-w-6xl px-5 pb-10 pt-14 text-center sm:pt-20">
        <p className="label-mono enter">AI culling · batch editing · delivery</p>
        <h1 className="font-display enter d1 mt-5 text-[clamp(56px,11vw,112px)]">
          Keep the keepers.<br /><em>Pay for what you deliver.</em>
        </h1>
        <p className="enter d2 mx-auto mt-6 max-w-xl text-lg text-muted">
          Built for event photographers. Cull a wedding in minutes, edit the set in one pass, and pay US$0.05 only for approved photos that export successfully.
        </p>
        <div className="enter d3 mt-8 flex flex-wrap items-center justify-center gap-3">
          <Link to="/studio" className="btn btn-dark px-6 py-3 text-[15px]">Open the studio →</Link>
          <a href="#pricing" className="btn btn-ghost px-6 py-3 text-[15px]">See pricing</a>
        </div>
        <div className="enter d3 relative mx-auto mt-14 flex h-[300px] max-w-3xl items-center justify-center">
          <div aria-hidden className="absolute h-72 w-72 rounded-full bg-coral-soft blur-2xl" />
          <Mascot size={260} action="wave" className="relative" />
          <Float cls="left-0 top-6 -rotate-6"><b className="block">Near-duplicates grouped</b><span className="text-muted">One best frame per burst</span></Float>
          <Float cls="right-0 top-14 rotate-3"><b className="block">Blur flagged, you decide</b><span className="text-muted">Never auto-deleted</span></Float>
          <Float cls="bottom-2 left-12 rotate-2 bg-coral-soft"><b className="block text-coral-dark">$0.05 per exported photo</b><span className="text-muted">Failures are free</span></Float>
        </div>
        <ul className="mx-auto mt-6 flex max-w-md flex-col gap-2 md:hidden">
          {["Near-duplicates grouped", "Blur flagged, you decide", "$0.05 per exported photo"].map((x) => <li key={x} className="rounded-[16px] border border-white bg-white/90 px-4 py-2 text-sm shadow-soft">{x}</li>)}
        </ul>
      </section>

      <section className="mx-auto mt-20 max-w-6xl px-5" id="how">
        <Reveal><SectionLabel n="01">How it works</SectionLabel>
          <h2 className="font-display text-5xl sm:text-7xl">From card to client,<br /><em>in four steps.</em></h2></Reveal>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <Reveal key={s.t} delay={i * 90}>
              <div className="card h-full p-6">
                <span className={`pill ${s.c} font-mono text-[11px]`}>0{i + 1}</span>
                <h3 className="font-display mt-6 text-4xl">{s.t}</h3>
                <p className="mt-3 text-sm text-muted">{s.d}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      <section className="mx-auto mt-24 max-w-6xl px-5" id="pricing">
        <Reveal><SectionLabel n="02">Pricing</SectionLabel></Reveal>
        <Reveal>
          <div className="card grid gap-8 p-8 shadow-big md:grid-cols-2 md:p-12">
            <div>
              <p className="font-display text-[clamp(72px,12vw,128px)]">$0.05</p>
              <p className="text-xl">per approved photo that exports successfully.</p>
              <p className="mt-4 text-sm text-muted">No subscription fee, no minimum, no cap. Your saved card is charged automatically through Stripe: at US$10 of usage or at month end, whichever comes first. Sandbox pricing. Tax, where applicable, is added by Stripe.</p>
              <Link to="/studio" className="btn btn-dark mt-6">Open the studio</Link>
            </div>
            <div className="space-y-5">
              <div className="rounded-[22px] bg-paper p-5">
                <p className="label-mono">Worked example</p>
                <p className="mt-2 text-lg">25 approved → <b>max $1.25</b></p>
                <p className="text-lg">24 exported → <b>$1.20</b> <span className="text-sm text-muted">before tax</span></p>
                <p className="mt-1 text-sm text-muted">One export failed, so that one frame is never billed.</p>
              </div>
              <div>
                <p className="label-mono mb-2">Always free</p>
                <ul className="flex flex-wrap gap-2">
                  {["Previews", "Rejects", "Failed exports", "Re-exports", "Downloads", "Importing"].map((x, i) => (
                    <li key={x} className={`pill ${["bg-p-blue", "bg-p-green", "bg-p-sand", "bg-p-lilac", "bg-p-sky", "bg-coral-soft"][i]}`}>{x}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </Reveal>
        <Reveal>
          <dl className="mt-5 grid gap-4 md:grid-cols-2">
            {[
              ["What if I barely use it?", "You pay only for delivered photos. A quiet month with no exports costs nothing, and small amounts are charged at month end."],
              ["When am I charged?", "Automatically, to the card you saved at checkout: at US$10 of usage or at month end, whichever comes first."],
              ["What if a payment fails?", "Stripe retries automatically. New exports pause until it is paid, downloads stay free, and you can update your card any time."],
              ["What is never charged?", "Previews, rejects, failed exports, re-exports and downloads."],
            ].map(([q, a]) => (
              <div key={q} className="card p-5">
                <dt className="font-medium">{q}</dt>
                <dd className="mt-1 text-sm text-muted">{a}</dd>
              </div>
            ))}
          </dl>
        </Reveal>
      </section>

      <section className="mx-auto mt-24 max-w-6xl px-5">
        <Reveal><SectionLabel n="03">Why studios switch</SectionLabel>
          <h2 className="font-display text-5xl sm:text-7xl">Billing you can <em>check line by line.</em></h2></Reveal>
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {[
            ["Cost shown before export", "You see the maximum and must confirm it. If the quote moves, the export stops."],
            ["Never billed for failures", "A failed export creates no billable unit. Retries and re-downloads stay free."],
            ["Ledger matches the invoice", "An itemised ledger sits next to Stripe's confirmed usage, so nothing is a surprise."],
          ].map(([t, d], i) => (
            <Reveal key={t} delay={i * 90}><div className="card h-full p-6"><h3 className="font-display text-3xl">{t}</h3><p className="mt-3 text-sm text-muted">{d}</p></div></Reveal>
          ))}
        </div>
        <Reveal className="mt-12 text-center"><Link to="/studio" className="btn btn-coral px-7 py-3 text-[15px]">Open the studio →</Link></Reveal>
      </section>
    </div>
  );
}
