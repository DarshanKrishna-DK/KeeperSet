import { useEffect, useRef, useState, type ReactNode } from "react";
import type { BillingBadge } from "../../shared/contract.ts";
import { Link, usePath } from "./router.tsx";

export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <img src="/brand/keeperset-mark.svg" alt="" aria-hidden width={30} height={30} className="h-[30px] w-[30px]" draggable={false} />
      <span className="font-display text-[26px] leading-none">KeeperSet</span>
    </span>
  );
}

export const MASCOT_NAME = "Tofu";
export type MascotAction = "idle" | "wave" | "hop" | "shake" | "think" | "celebrate" | "still";
const LOOPING: MascotAction[] = ["idle", "think", "still"];

/** One-shot actions play once, then settle back to a gentle idle. Change the React key to replay one. */
export function Mascot({ size = 120, action = "idle", className = "" }: { size?: number; action?: MascotAction; className?: string }) {
  const [settled, setSettled] = useState(false);
  useEffect(() => { setSettled(false); }, [action]);
  const shown: MascotAction = !LOOPING.includes(action) && settled ? "idle" : action;
  return (
    <span className={`relative inline-block ${className}`} style={{ width: size, height: size }}>
      <img src="/brand/tofu.webp" alt={`${MASCOT_NAME}, the KeeperSet mascot`} width={size} height={size}
        onAnimationEnd={() => { if (!LOOPING.includes(action)) setSettled(true); }}
        className={`mascot mascot-${shown} h-full w-full object-contain`} draggable={false} />
    </span>
  );
}

export function SandboxPill() {
  return (
    <span className="pill border border-line2 bg-white font-mono text-[11px] uppercase tracking-wider text-muted">
      <span className="h-1.5 w-1.5 rounded-full bg-coral" /> Sandbox · test mode
    </span>
  );
}

export function Header() {
  const path = usePath();
  const link = (to: string, label: string) => {
    const on = path === to || (to !== "/" && path.startsWith(to));
    return (
      <Link to={to} aria-current={on ? "page" : undefined}
        className={`rounded-full px-3.5 py-1.5 text-sm transition-colors ${on ? "bg-paper text-ink" : "text-muted hover:text-ink"}`}>
        {label}
      </Link>
    );
  };
  return (
    <header className="sticky top-0 z-40 px-3 pt-3">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-2">
        <Link to="/" aria-label="KeeperSet home" className="rounded-full bg-white/80 px-4 py-2 shadow-soft backdrop-blur"><Logo /></Link>
        <nav aria-label="Main" className="flex items-center gap-1 rounded-full border border-white bg-white/90 p-1 shadow-soft backdrop-blur">
          {link("/", "Home")}{link("/studio", "Studio")}{link("/billing", "Billing")}
        </nav>
        <div className="hidden sm:block"><SandboxPill /></div>
      </div>
      <div className="mt-2 flex justify-center sm:hidden"><SandboxPill /></div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="mx-auto mt-24 max-w-6xl px-5 pb-12">
      <div className="flex flex-col items-start justify-between gap-3 border-t border-line2 pt-6 text-sm text-muted sm:flex-row">
        <Logo />
        <p>Built for the Stripe × The Product Folks Make It Count buildathon · Sandbox demo</p>
      </div>
    </footer>
  );
}

export function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") { el.classList.add("in"); return; }
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.disconnect(); } }), { threshold: 0.12 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return ref;
}

export function Reveal({ children, className = "", delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  const ref = useReveal<HTMLDivElement>();
  return <div ref={ref} className={`reveal ${className}`} style={{ transitionDelay: `${delay}ms` }}>{children}</div>;
}

export function SectionLabel({ n, children }: { n: string; children: ReactNode }) {
  return <p className="label-mono mb-4">{n} · {children}</p>;
}

export const BADGES: Record<BillingBadge, { label: string; cls: string }> = {
  not_enrolled: { label: "Not enrolled", cls: "bg-p-sand text-[#6b5a1f]" },
  active: { label: "Active", cls: "bg-p-blue text-[#2a3f9e]" },
  invoice_open: { label: "Invoice open", cls: "bg-coral-soft text-coral-dark" },
  paid: { label: "Paid", cls: "bg-p-green text-[#1f6b2a]" },
  payment_attention: { label: "Payment needs attention", cls: "bg-[#fde0e0] text-[#a31616]" },
};

export function BadgePill({ badge }: { badge: BillingBadge }) {
  const b = BADGES[badge] ?? BADGES.not_enrolled;
  return <span className={`pill ${b.cls}`}>{b.label}</span>;
}

export function ErrorBox({ children, retry }: { children: ReactNode; retry?: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-4 rounded-[22px] border border-[#f1c4bb] bg-coral-soft p-4 text-sm text-coral-dark">
      <Mascot size={44} action="shake" />
      <div className="flex-1"><p>{children}</p>{retry && <button onClick={retry} className="btn btn-ghost btn-sm mt-2">Try again</button>}</div>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center gap-3 px-6 py-10 text-center fade-in">
      <Mascot size={96} />
      <h3 className="font-display text-3xl">{title}</h3>
      <div className="max-w-md text-sm text-muted">{children}</div>
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return <p className="flex items-center gap-2 text-sm text-muted" role="status"><span className="pulse-dot h-2 w-2 rounded-full bg-coral" />{label}</p>;
}

export function usePoll(fn: () => Promise<unknown>, ms: number, active: boolean) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => { ref.current().catch(() => {}); }, ms);
    return () => clearInterval(t);
  }, [ms, active]);
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}
