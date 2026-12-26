import { useMemo, useState, type CSSProperties } from "react";
import type { CaptureSession } from "../types/domain";
import { analyzeSession } from "../engine/analyzer";

export type TrendMetric = "focus" | "deep-work" | "switches";

interface TrendChartProps {
  sessions: CaptureSession[];
  metric?: TrendMetric;
  onMetricChange?: (metric: TrendMetric) => void;
}

const metricInfo: Record<TrendMetric, { label: string; unit: string; color: string }> = {
  focus: { label: "Focus score", unit: "pts", color: "#5c6cf2" },
  "deep-work": { label: "Deep-work minutes", unit: "min", color: "#1c9a7a" },
  switches: { label: "Context switches / hr", unit: "/hr", color: "#d87838" },
};

function valueFor(session: CaptureSession, metric: TrendMetric): number {
  const report = analyzeSession(session);
  if (metric === "focus") return report.focusScore;
  if (metric === "deep-work") {
    return Math.round(report.appBreakdown.filter((app) => ["coding", "writing", "design"].includes(app.appCategory)).reduce((sum, app) => sum + app.totalSec, 0) / 60);
  }
  return report.switchesPerHour;
}

/** Pure SVG trend plot; each point is calculated from one saved session. */
export function TrendChart({ sessions, metric: controlledMetric, onMetricChange }: TrendChartProps) {
  const [localMetric, setLocalMetric] = useState<TrendMetric>("focus");
  const metric = controlledMetric ?? localMetric;
  const setMetric = (next: TrendMetric) => {
    setLocalMetric(next);
    onMetricChange?.(next);
  };
  const sorted = useMemo(() => [...sessions].sort((a, b) => Date.parse(a.startedAtIso) - Date.parse(b.startedAtIso)), [sessions]);
  const info = metricInfo[metric];
  const values = sorted.map((session) => valueFor(session, metric));
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const range = Math.max(1, max - min);
  const points = values.map((value, index) => ({
    x: sorted.length < 2 ? 400 : 36 + (index * 728) / (sorted.length - 1),
    y: 198 - ((value - min) / range) * 166,
    value,
  }));
  const path = points.map((point, index) => `${index ? "L" : "M"}${point.x},${point.y}`).join(" ");

  return (
    <section aria-label="Session trends" style={styles.card}>
      <header style={styles.header}>
        <div><h2 style={styles.title}>Your weekly trend</h2><p style={styles.subtle}>Each point is one recorded session.</p></div>
        <label style={styles.selectLabel}>Measure
          <select aria-label="Trend measure" value={metric} onChange={(event) => setMetric(event.target.value as TrendMetric)} style={styles.select}>
            <option value="focus">Focus score</option><option value="deep-work">Deep-work minutes</option><option value="switches">Context switches / hr</option>
          </select>
        </label>
      </header>
      {sorted.length === 0 ? <p style={styles.empty}>Save a session to start seeing your trends.</p> : (
        <>
          <div style={{ overflowX: "auto" }}>
            <svg role="img" aria-label={`${info.label} across ${sorted.length} sessions`} viewBox="0 0 800 240" width="100%" height="240" style={{ minWidth: sorted.length > 7 ? 560 : undefined }}>
              {[32, 87, 142, 198].map((y) => <line key={y} x1="30" x2="770" y1={y} y2={y} stroke="#e9ebf2" strokeWidth="1" />)}
              {points.length > 1 && <path d={path} fill="none" stroke={info.color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />}
              {points.map((point, index) => {
                const session = sorted[index];
                const milestone = session.appliedHackIds.length > 0;
                return <g key={session.id}>
                  {milestone && <line x1={point.x} x2={point.x} y1="24" y2="208" stroke="#bd8a29" strokeDasharray="4 5" strokeWidth="1.5" />}
                  <circle cx={point.x} cy={point.y} r="5" fill={info.color} stroke="white" strokeWidth="2" />
                  <text x={point.x} y="226" textAnchor="middle" fontSize="11" fill="#687083">{new Date(session.startedAtIso).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</text>
                  <title>{`${session.title}: ${point.value} ${info.unit}${milestone ? " · applied hack" : ""}`}</title>
                  {milestone && <text x={point.x} y="19" textAnchor="middle" fontSize="13" fill="#a27417" aria-label="Applied hack milestone">✦</text>}
                </g>;
              })}
            </svg>
          </div>
          <div style={styles.legend}><span><i style={{ ...styles.dot, background: info.color }} />{info.label}</span><span><i style={{ ...styles.star }}>✦</i>Hack applied</span></div>
        </>
      )}
    </section>
  );
}

const styles: Record<string, CSSProperties> = {
  card: { background: "#fff", border: "1px solid #e8eaf0", borderRadius: 18, padding: 22, boxShadow: "0 6px 24px #1720440a" },
  header: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap" },
  title: { margin: 0, fontSize: 20, color: "#20243a" }, subtle: { margin: "5px 0 0", color: "#747b8e", fontSize: 13 },
  selectLabel: { display: "grid", gap: 5, color: "#6e7485", fontSize: 12 }, select: { border: "1px solid #dfe2eb", borderRadius: 9, padding: "8px 10px", background: "white", color: "#30364a" },
  empty: { padding: "38px 12px", textAlign: "center", color: "#777e8f" },
  legend: { display: "flex", gap: 20, color: "#747b8e", fontSize: 12, marginTop: 4 }, dot: { display: "inline-block", width: 8, height: 8, borderRadius: 8, marginRight: 7 }, star: { color: "#a27417", fontStyle: "normal", marginRight: 7 },
};
