import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { analyzeSession } from "../engine/analyzer";
import type { CaptureSession } from "../types/domain";
import type { SessionRepository } from "../storage";
import { BeforeAfterCompare } from "../components/BeforeAfterCompare";
import { TrendChart } from "../components/TrendChart";

interface WeeklyViewProps {
  sessionsRepository: SessionRepository;
  onInspect?: (session: CaptureSession) => void;
}

export function WeeklyView({ sessionsRepository, onInspect }: WeeklyViewProps) {
  const [sessions, setSessions] = useState<CaptureSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [beforeId, setBeforeId] = useState("");
  const [afterId, setAfterId] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const [inspectedId, setInspectedId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void sessionsRepository.listSessions().then((items) => {
      if (active) setSessions(items);
    }).catch(() => {
      if (active) setError("Sessions could not be loaded from local storage.");
    }).finally(() => { if (active) setLoading(false); });
    const unsubscribe = sessionsRepository.subscribe((items) => { if (active) setSessions(items); });
    return () => { active = false; unsubscribe(); };
  }, [sessionsRepository]);

  const sorted = useMemo(() => [...sessions].sort((a, b) => Date.parse(b.startedAtIso) - Date.parse(a.startedAtIso)), [sessions]);
  const before = sessions.find((session) => session.id === beforeId) ?? null;
  const after = sessions.find((session) => session.id === afterId) ?? null;
  const appliedHackTitle = after?.appliedHackIds[0] ?? before?.appliedHackIds[0];

  const deleteSession = async (id: string) => {
    const previous = sessions;
    setSessions((current) => current.filter((session) => session.id !== id));
    if (beforeId === id) setBeforeId("");
    if (afterId === id) setAfterId("");
    setDeleting(id);
    setError("");
    try {
      const removed = await sessionsRepository.deleteSession(id);
      if (!removed) throw new Error("Session was not found in storage.");
    } catch {
      setSessions(previous);
      setError("That session could not be deleted from storage. It has been restored in the list.");
    } finally { setDeleting(null); }
  };

  return (
    <main style={styles.page}>
      <header style={styles.pageHeader}><div><p style={styles.eyebrow}>YOUR PATTERNS, OVER TIME</p><h1 style={styles.heading}>Weekly view</h1><p style={styles.description}>Review sessions, spot changes, and see how applied hacks line up with your trends.</p></div><span style={styles.count}>{sessions.length} {sessions.length === 1 ? "session" : "sessions"}</span></header>
      {error && <p role="alert" style={styles.alert}>{error}</p>}
      <TrendChart sessions={sessions} />
      <BeforeAfterCompare before={before} after={after} hackTitle={appliedHackTitle ? `Applied hack: ${appliedHackTitle}` : undefined} />
      <section style={styles.history}>
        <div style={styles.historyHeader}><div><h2 style={styles.sectionTitle}>Session history</h2><p style={styles.muted}>Inspect a report or remove a session from this device.</p></div></div>
        {loading ? <p style={styles.empty}>Loading local sessions…</p> : sorted.length === 0 ? <p style={styles.empty}>No sessions yet. Start or import a session to build your history.</p> : <div style={styles.list}>
          {sorted.map((session) => {
            const report = analyzeSession(session);
            const date = new Date(session.startedAtIso);
            return <article key={session.id} style={styles.session}>
              <div style={styles.sessionInfo}><div style={styles.sessionTitleRow}><h3 style={styles.sessionTitle}>{session.title}</h3>{session.appliedHackIds.length > 0 && <span style={styles.milestone}>✦ Hack applied</span>}</div><p style={styles.sessionMeta}>{date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" })} · {session.source.replaceAll("_", " ")} · {Math.round(report.totalTrackedSec / 60)} min tracked</p><p style={styles.metrics}>Focus <b>{report.focusScore}</b><span>·</span> Deep work <b>{Math.round(report.appBreakdown.filter((app) => ["coding", "writing", "design"].includes(app.appCategory)).reduce((sum, app) => sum + app.totalSec, 0) / 60)} min</b><span>·</span> Switches <b>{report.switchesPerHour}/hr</b></p></div>
              <div style={styles.actions}><label style={styles.compareSelect}>Before<select aria-label={`Select ${session.title} as before session`} value={beforeId === session.id ? session.id : ""} onChange={(event) => setBeforeId(event.target.value)} style={styles.select}><option value="">—</option><option value={session.id}>{session.title}</option></select></label><label style={styles.compareSelect}>After<select aria-label={`Select ${session.title} as after session`} value={afterId === session.id ? session.id : ""} onChange={(event) => setAfterId(event.target.value)} style={styles.select}><option value="">—</option><option value={session.id}>{session.title}</option></select></label><button type="button" onClick={() => { if (onInspect) onInspect(session); else setInspectedId((current) => current === session.id ? null : session.id); }} style={styles.inspect} aria-expanded={!onInspect && inspectedId === session.id}>{onInspect ? "Inspect" : inspectedId === session.id ? "Close details" : "Inspect"}</button><button type="button" onClick={() => void deleteSession(session.id)} style={styles.delete} disabled={deleting === session.id} aria-label={`Delete ${session.title}`}>{deleting === session.id ? "Deleting…" : "Delete"}</button></div>
              {!onInspect && inspectedId === session.id && <div style={styles.details}><strong>Session details</strong><span>Started {date.toLocaleString()} · {session.platform} · {session.captureMode.replaceAll("_", " ")}</span><span>{session.samples.length} count-only activity samples · {session.appliedHackIds.length} applied hack milestone{session.appliedHackIds.length === 1 ? "" : "s"}</span><span>Apps: {report.appBreakdown.slice(0, 5).map((app) => `${app.appName} (${Math.round(app.totalSec / 60)} min)`).join(" · ") || "No active app time recorded"}</span></div>}
            </article>;
          })}
        </div>}
      </section>
    </main>
  );
}

const styles: Record<string, CSSProperties> = {
  page: { width: "min(1080px, 100%)", margin: "0 auto", padding: "30px 22px 56px", boxSizing: "border-box", display: "grid", gap: 20, color: "#24283b" }, pageHeader: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 15, flexWrap: "wrap" }, eyebrow: { margin: "0 0 7px", fontSize: 11, letterSpacing: "1.5px", color: "#727990", fontWeight: 700 }, heading: { margin: 0, fontSize: 32, letterSpacing: "-0.8px" }, description: { margin: "7px 0 0", color: "#70778b", maxWidth: 610 }, count: { padding: "9px 13px", background: "#eef0ff", color: "#505fce", borderRadius: 22, fontSize: 13, fontWeight: 650 },
  alert: { margin: 0, padding: "11px 14px", borderRadius: 10, background: "#fff0ed", color: "#a8402a", fontSize: 14 }, history: { background: "#fff", border: "1px solid #e8eaf0", borderRadius: 18, padding: 22 }, historyHeader: { display: "flex", justifyContent: "space-between", alignItems: "center" }, sectionTitle: { margin: 0, fontSize: 20 }, muted: { margin: "5px 0 0", color: "#747b8e", fontSize: 13 }, empty: { textAlign: "center", color: "#747b8e", padding: "28px 8px" }, list: { marginTop: 16, display: "grid", gap: 10 },
  session: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, padding: "16px 0", borderTop: "1px solid #eceef3", flexWrap: "wrap" }, sessionInfo: { minWidth: 230, flex: "1 1 270px" }, sessionTitleRow: { display: "flex", gap: 9, flexWrap: "wrap", alignItems: "center" }, sessionTitle: { margin: 0, fontSize: 16 }, sessionMeta: { margin: "6px 0", color: "#777e90", fontSize: 12, textTransform: "capitalize" }, metrics: { display: "flex", gap: 7, flexWrap: "wrap", alignItems: "center", fontSize: 12, color: "#747b8e", margin: 0 }, milestone: { color: "#906615", background: "#fff6dc", padding: "4px 8px", borderRadius: 20, fontSize: 11 },
  actions: { display: "flex", alignItems: "end", gap: 7, flexWrap: "wrap" }, compareSelect: { display: "grid", gap: 4, color: "#777e90", fontSize: 10 }, select: { maxWidth: 110, border: "1px solid #dfe2eb", borderRadius: 8, padding: "7px 5px", color: "#3e4559", background: "#fff", fontSize: 11 }, inspect: { border: 0, borderRadius: 9, padding: "9px 13px", background: "#535fce", color: "white", fontWeight: 600, cursor: "pointer" }, delete: { border: "1px solid #f0c9c3", borderRadius: 9, padding: "8px 12px", background: "white", color: "#a84838", fontWeight: 600, cursor: "pointer" }, details: { flex: "1 0 100%", display: "grid", gap: 6, color: "#646c80", background: "#f7f8fb", padding: 14, borderRadius: 11, fontSize: 12, overflowWrap: "anywhere" },
};
