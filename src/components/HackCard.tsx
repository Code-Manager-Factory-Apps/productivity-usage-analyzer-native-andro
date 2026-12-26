import type { ProductivityHack } from "../types/domain";

export function HackCard({ hack, rank, onToggle }: { hack: ProductivityHack; rank: number; onToggle: (id: string) => void }) {
  return <article className={`hack-card ${hack.applied ? "is-applied" : ""}`}>
    <div className="hack-rank">{String(rank).padStart(2, "0")}</div>
    <div className="hack-body"><div className="hack-heading"><div><span className={`hack-category category-${hack.category}`}>{hack.category}</span><h3>{hack.title}</h3></div><span className="confidence">{hack.confidence} confidence</span></div>
      <div className="hack-details"><div><span>OBSERVED PATTERN</span><p>{hack.observedPattern}</p></div><div><span>CONCRETE FIX</span><p>{hack.suggestedFix}</p></div></div>
      <div className="hack-footer"><strong className="saving">↗ {hack.estimatedMinutesSavedPerWeek} <small>min saved / week</small></strong><button className={`apply-toggle ${hack.applied ? "applied" : ""}`} type="button" aria-pressed={hack.applied} onClick={() => onToggle(hack.id)}><span className="toggle-dot" />{hack.applied ? "Applied" : "Mark as applied"}</button></div>
    </div>
  </article>;
}
