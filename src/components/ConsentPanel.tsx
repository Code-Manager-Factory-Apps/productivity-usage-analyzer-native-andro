import type { ConsentFlags } from "../types/domain";

const OPTIONS: { key: keyof ConsentFlags; title: string; detail: string }[] = [
  { key: "activeApp", title: "Active app & focus", detail: "App or activity name and switches between activities." },
  { key: "typingRate", title: "Typing rate", detail: "Counts typing events only. No characters or typed text." },
  { key: "pointerActivity", title: "Pointer activity", detail: "Counts mouse or touch events only. No coordinates or screenshots." },
  { key: "idleGaps", title: "Idle gaps", detail: "Marks time with no activity as idle." },
];

export function ConsentPanel({ value, onChange, disabled = false }: { value: ConsentFlags; onChange: (next: ConsentFlags) => void; disabled?: boolean }) {
  return <section className="card consent-card" aria-labelledby="consent-title">
    <div className="section-heading"><div><span className="eyebrow">YOUR CHOICE</span><h2 id="consent-title">Choose what to count</h2></div><span className="muted small">Each switch is optional</span></div>
    <div className="consent-list">{OPTIONS.map((item) => <label className="consent-row" key={item.key}>
      <span className="switch-copy"><strong>{item.title}</strong><small>{item.detail}</small></span>
      <input type="checkbox" role="switch" aria-label={item.title} checked={value[item.key]} disabled={disabled} onChange={(event) => onChange({ ...value, [item.key]: event.target.checked })} />
    </label>)}</div>
  </section>;
}
