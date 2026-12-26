import type { CSSProperties } from "react";
import { analyzeSession } from "../engine/analyzer";
import type { CaptureSession } from "../types/domain";

interface BeforeAfterCompareProps {
  before: CaptureSession | null;
  after: CaptureSession | null;
  hackTitle?: string;
}

function metrics(session: CaptureSession) {
  const report = analyzeSession(session);
  const deepWork = report.appBreakdown
    .filter((app) => ["coding", "writing", "design"].includes(app.appCategory))
    .reduce((sum, app) => sum + app.totalSec, 0);
  return [
    { label: "Focus score", before: report.focusScore, after: report.focusScore, unit: "pts", digits: 0 },
    { label: "Deep-work time", before: Math.round(deepWork / 60), after: Math.round(deepWork / 60), unit: "min", digits: 0 },
    { label: "Context switches / hr", before: report.switchesPerHour, after: report.switchesPerHour, unit: "/hr", digits: 1 },
  ];
}

/** Compares metrics calculated from two distinct stored sessions. */
export function BeforeAfterCompare({ before, after, hackTitle }: BeforeAfterCompareProps) {
  if (!before || !after) {
    return <section style={styles.card}><h2 style={styles.title}>Before &amp; after</h2><p style={styles.empty}>Choose two saved sessions to compare what changed after a hack.</p></section>;
  }
  const beforeMetrics = metrics(before);
  const afterMetrics = metrics(after);
  const rows = beforeMetrics.map((row, index) => ({ ...row, after: afterMetrics[index].after }));
  return (
    <section style={styles.card} aria-label="Before and after comparison">
      <header style={styles.header}><div><h2 style={styles.title}>Before &amp; after</h2><p style={styles.subtle}>{hackTitle ? `Impact of “${hackTitle}”` : "Compare two sessions to see what changed."}</p></div><span style={styles.deltaPill}>Session comparison</span></header>
      <div style={styles.sessionHeads}><div style={styles.sessionCard}><small>BEFORE</small><strong>{before.title}</strong><time>{new Date(before.startedAtIso).toLocaleDateString()}</time></div><div style={styles.sessionCard}><small>AFTER</small><strong>{after.title}</strong><time>{new Date(after.startedAtIso).toLocaleDateString()}</time></div></div>
      <div style={styles.rows}>{rows.map((row) => {
        const delta = row.after - row.before;
        const formatted = (value: number) => `${Number(value.toFixed(row.digits))} ${row.unit}`;
        const change = delta === 0 ? "No change" : `${delta > 0 ? "+" : "−"}${formatted(Math.abs(delta))}`;
        const favorable = delta === 0 ? "#737b8f" : (row.label === "Context switches / hr" ? (delta < 0 ? "#168268" : "#bd573b") : (delta > 0 ? "#168268" : "#bd573b"));
        return <div key={row.label} style={styles.row}><span style={styles.metricName}>{row.label}</span><strong>{formatted(row.before)}</strong><strong>{formatted(row.after)}</strong><span style={{ ...styles.change, color: favorable }}>{change}</span></div>;
      })}</div>
      <p style={styles.note}>A comparison shows a change between these sessions. It does not claim the hack alone caused it.</p>
    </section>
  );
}

const styles: Record<string, CSSProperties> = {
  card: { background: "#fff", border: "1px solid #e8eaf0", borderRadius: 18, padding: 22, boxShadow: "0 6px 24px #1720440a" },
  header: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }, title: { margin: 0, color: "#20243a", fontSize: 20 }, subtle: { margin: "5px 0 0", color: "#747b8e", fontSize: 13 },
  deltaPill: { borderRadius: 20, background: "#eef0ff", color: "#515fce", padding: "7px 11px", fontSize: 12, fontWeight: 600 }, empty: { color: "#747b8e", margin: "18px 0 0" },
  sessionHeads: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginTop: 22 }, sessionCard: { display: "grid", gap: 5, padding: 13, background: "#f7f8fb", borderRadius: 12, overflowWrap: "anywhere" },
  rows: { marginTop: 16, borderTop: "1px solid #eceef3" }, row: { display: "grid", gridTemplateColumns: "minmax(120px, 1.4fr) 1fr 1fr auto", alignItems: "center", gap: 12, borderBottom: "1px solid #eceef3", padding: "13px 0", fontSize: 14 }, metricName: { color: "#5e6578" }, change: { minWidth: 94, textAlign: "right", fontWeight: 650 }, note: { color: "#7b8191", fontSize: 12, margin: "14px 0 0" },
};
