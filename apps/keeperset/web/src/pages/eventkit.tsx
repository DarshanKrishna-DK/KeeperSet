import type { Decision, EditPreset, EventDetail, Intent, Photo, PhotoAdjust } from "../../../shared/contract.ts";
import { ACTIONABLE_INTENTS } from "../../../shared/contract.ts";

export const INTENTS: { id: Intent; label: string; icon: string; hint: string }[] = [
  { id: "brighten", label: "Brighten", icon: "☀", hint: "Applies +exposure to this photo" },
  { id: "darken", label: "Darken", icon: "☾", hint: "Applies −exposure" },
  { id: "warmer", label: "Warmer", icon: "♨", hint: "Shifts white balance warmer" },
  { id: "cooler", label: "Cooler", icon: "❄", hint: "Shifts white balance cooler" },
  { id: "more_contrast", label: "More contrast", icon: "◐", hint: "Adds contrast" },
  { id: "black_and_white", label: "Black & white", icon: "▤", hint: "Converts this photo to mono" },
  { id: "crop_tighter", label: "Crop tighter", icon: "⛶", hint: "Applies a centred tighter crop" },
  { id: "straighten_check", label: "Check straighten", icon: "∠", hint: "Advisory: keeps the photo on Hold" },
  { id: "needs_retouch", label: "Needs retouch", icon: "✎", hint: "Advisory: keeps the photo on Hold" },
  { id: "client_favorite", label: "Client favourite", icon: "♥", hint: "Advisory: keeps the photo on Hold" },
  { id: "ask_client", label: "Ask client", icon: "?", hint: "Advisory: keeps the photo on Hold" },
  { id: "hero_shot", label: "Hero shot", icon: "★", hint: "Advisory: keeps the photo on Hold" },
];
export const isActionable = (i: Intent) => ACTIONABLE_INTENTS.includes(i);

export const imgUrl = (id: string, variant: "thumb" | "original" | "edited", v?: number | string) =>
  `/api/photos/${id}/image?variant=${variant}${v !== undefined ? `&v=${v}` : ""}`;

export const effective = (p: Photo): Decision | null => p.decision ?? p.aiSuggestion;

export function countsOf(photos: Photo[]) {
  let keep = 0, reject = 0, hold = 0, undecided = 0, blur = 0, grouped = 0;
  for (const p of photos) {
    const d = effective(p);
    if (d === "keep") keep++; else if (d === "reject") reject++; else if (d === "hold") hold++;
    if (p.decision === null) undecided++;
    if (p.blurFlag) blur++;
    if (p.groupId) grouped++;
  }
  return { keep, reject, hold, undecided, blur, grouped };
}

export interface Ctx {
  ev: EventDetail;
  rev: number;
  bumpRev: () => void;
  setPreset: (p: EditPreset) => void;
  decide: (ids: string[], d: Decision | null) => void;
  patch: (id: string, patch: { rating?: number; intents?: Intent[]; note?: string; adjust?: PhotoAdjust }) => void;
  bulkIntent: (ids: string[], add?: Intent[], remove?: Intent[]) => void;
  keepBurst: (groupId: string) => void;
  acceptAi: () => Promise<void>;
  reload: () => Promise<void>;
  go: (step: number) => void;
  focusIds: string[] | null;
  focusLabel: string | null;
  setFocusIds: (ids: string[] | null, label?: string) => void;
}

export const DECISION_STYLE: Record<Decision, string> = {
  keep: "bg-p-green text-[#1f6b2a]",
  reject: "bg-[#fde0e0] text-[#a31616]",
  hold: "bg-p-sand text-[#6b5a1f]",
};
export const DECISION_LABEL: Record<Decision, string> = { keep: "Keep", reject: "Reject", hold: "Hold" };

export function Stars({ value, onChange, size = 18 }: { value: number; onChange?: (n: number) => void; size?: number }) {
  return (
    <span className="inline-flex" role={onChange ? "radiogroup" : undefined} aria-label="Star rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" disabled={!onChange} aria-label={`${n} star${n > 1 ? "s" : ""}`}
          onClick={() => onChange?.(value === n ? 0 : n)} style={{ fontSize: size }}
          className={`leading-none ${n <= value ? "text-coral" : "text-line2"} ${onChange ? "hover:text-coral-dark" : "cursor-default"}`}>★</button>
      ))}
    </span>
  );
}

export function IntentChips({ selected, onToggle, dark = false }: { selected: Intent[]; onToggle: (i: Intent) => void; dark?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {INTENTS.map((i) => {
        const on = selected.includes(i.id);
        return (
          <button key={i.id} type="button" onClick={() => onToggle(i.id)} aria-pressed={on} title={i.hint}
            className={`pill cursor-pointer border px-2.5 py-1 text-[12.5px] transition-colors ${on ? "border-coral bg-coral text-white" : dark ? "border-white/20 bg-white/10 text-white hover:bg-white/20" : "border-line2 bg-white hover:bg-paper"}`}>
            <span aria-hidden>{i.icon}</span> {i.label}
            {!isActionable(i.id) && <span className="ml-0.5 text-[9px] opacity-60">hold</span>}
          </button>
        );
      })}
    </div>
  );
}

export function DecisionButtons({ photo, onDecide, size = "sm" }: { photo: Photo; onDecide: (d: Decision | null) => void; size?: "sm" | "lg" }) {
  const cls = size === "lg" ? "btn px-5 py-2.5" : "btn btn-sm";
  const b = (d: Decision, label: string, active: string) => (
    <button type="button" aria-pressed={photo.decision === d} onClick={() => onDecide(d)}
      className={`${cls} ${photo.decision === d ? active : "btn-ghost"}`}>{label}</button>
  );
  return (
    <div className="flex flex-wrap gap-1.5">
      {b("keep", "Keep", "bg-[#2e8b3a] text-white")}
      {b("reject", "Reject", "bg-[#c93c3c] text-white")}
      {b("hold", "Hold", "bg-[#b8942c] text-white")}
      <button type="button" disabled={photo.decision === null} onClick={() => onDecide(null)} className={`${cls} btn-ghost`}>Follow AI</button>
    </div>
  );
}
