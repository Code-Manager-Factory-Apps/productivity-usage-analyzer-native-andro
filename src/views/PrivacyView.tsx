import { useState, type CSSProperties } from "react";
import { auditRepositories, type CadenceRepositories, type StoragePrivacyAuditResult } from "../storage";

interface PrivacyViewProps {
  repositories: CadenceRepositories;
}

export function PrivacyView({ repositories }: PrivacyViewProps) {
  const [audit, setAudit] = useState<StoragePrivacyAuditResult | null>(null);
  const [auditing, setAuditing] = useState(false);
  const [wiping, setWiping] = useState(false);
  const [wipeMessage, setWipeMessage] = useState("");

  const runAudit = async () => {
    setAuditing(true);
    try { setAudit(await auditRepositories(repositories)); }
    catch { setAudit({ passed: false, auditedAtIso: new Date().toISOString(), recordCount: 0, serializedBytes: 0, violations: [{ location: "storage", reason: "Local storage could not be inspected." }], summary: "Privacy audit could not complete." }); }
    finally { setAuditing(false); }
  };

  const wipeSessions = async () => {
    setWiping(true);
    setWipeMessage("");
    try {
      const sessions = await repositories.sessions.listSessions();
      const results = await Promise.all(sessions.map((session) => repositories.sessions.deleteSession(session.id)));
      if (results.some((removed) => !removed)) throw new Error("Some sessions could not be removed.");
      setWipeMessage(`${sessions.length} ${sessions.length === 1 ? "session was" : "sessions were"} removed from this device.`);
    } catch {
      setWipeMessage("Some sessions could not be removed. Check your storage and try again.");
    } finally { setWiping(false); }
  };

  return (
    <main style={styles.page}>
      <header><p style={styles.eyebrow}>PRIVATE BY DESIGN</p><h1 style={styles.heading}>Privacy center</h1><p style={styles.intro}>Your activity stays on this device. CadenceLens has no account and does not upload your activity.</p></header>
      <section style={styles.card}>
        <h2 style={styles.sectionTitle}>What is recorded</h2>
        <p style={styles.body}>When you allow tracking, a session can keep the active app name and category, time and idle duration, and aggregate counts of typing, pointer or touch activity, and app switches. Counts help describe your work rhythm.</p>
        <ul style={styles.list}><li>Session start and end times, plus the session source and consent settings.</li><li>Numeric activity totals only, such as “42 typing events” or “18 pointer actions.”</li><li>App names and categories when the operating system permits that tracking.</li></ul>
      </section>
      <section style={styles.card}>
        <h2 style={styles.sectionTitle}>What is never recorded</h2>
        <div style={styles.neverGrid}><div style={styles.never}><span aria-hidden="true">×</span><strong>No keystroke text</strong><p>We count activity events. We never read or save the letters, words, or characters you type.</p></div><div style={styles.never}><span aria-hidden="true">×</span><strong>No screenshots</strong><p>CadenceLens does not capture screen images or save what is displayed on your screen.</p></div><div style={styles.never}><span aria-hidden="true">×</span><strong>No cloud or account</strong><p>Your session data is processed and stored locally. There is no CadenceLens account or cloud upload.</p></div></div>
      </section>
      <section style={styles.card}>
        <div style={styles.auditHead}><div><h2 style={styles.sectionTitle}>Storage privacy audit</h2><p style={styles.body}>Inspect the data currently stored by this app for raw typed text, screenshot fields, and invalid activity count values.</p></div><button type="button" onClick={() => void runAudit()} disabled={auditing} style={styles.primary}>{auditing ? "Checking storage…" : "Run live audit"}</button></div>
        {audit && <div role="status" aria-live="polite" style={{ ...styles.auditResult, ...(audit.passed ? styles.auditPass : styles.auditFail) }}><strong>{audit.passed ? "Audit passed" : "Audit found an issue"}</strong><p style={{ margin: "5px 0" }}>{audit.summary}</p><small>Checked {audit.recordCount} stored records · {audit.serializedBytes.toLocaleString()} bytes · {new Date(audit.auditedAtIso).toLocaleString()}</small>{audit.violations.length > 0 && <ul style={{ marginBottom: 0 }}>{audit.violations.map((violation, index) => <li key={`${violation.location}-${index}`}>{violation.location}: {violation.reason}</li>)}</ul>}</div>}
      </section>
      <section style={styles.wipeCard}>
        <div><h2 style={styles.sectionTitle}>Delete your sessions</h2><p style={styles.body}>Remove every saved session from this device in one tap. This does not remove preferences or paired-device records.</p>{wipeMessage && <p role="status" style={styles.wipeMessage}>{wipeMessage}</p>}</div>
        <button type="button" onClick={() => void wipeSessions()} disabled={wiping} style={styles.danger}>{wiping ? "Removing sessions…" : "Wipe all sessions"}</button>
      </section>
    </main>
  );
}

const styles: Record<string, CSSProperties> = {
  page: { width: "min(900px, 100%)", boxSizing: "border-box", margin: "0 auto", padding: "32px 22px 56px", display: "grid", gap: 16, color: "#24283b" }, eyebrow: { margin: "0 0 7px", color: "#727990", fontSize: 11, letterSpacing: "1.5px", fontWeight: 700 }, heading: { margin: 0, fontSize: 32, letterSpacing: "-0.8px" }, intro: { margin: "8px 0 0", color: "#6e7589", lineHeight: 1.55, maxWidth: 650 },
  card: { padding: 22, background: "white", border: "1px solid #e8eaf0", borderRadius: 18, boxShadow: "0 6px 24px #1720440a" }, sectionTitle: { margin: 0, fontSize: 19, color: "#252a3d" }, body: { color: "#646c80", lineHeight: 1.6, margin: "8px 0 0", fontSize: 14 }, list: { color: "#50586d", lineHeight: 1.8, paddingLeft: 21, margin: "12px 0 0", fontSize: 14 },
  neverGrid: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 11, marginTop: 16 }, never: { background: "#f7f8fb", borderRadius: 13, padding: 14 },
  auditHead: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap" }, primary: { border: 0, borderRadius: 10, background: "#535fce", color: "white", padding: "11px 15px", fontWeight: 650, cursor: "pointer" }, auditResult: { padding: 14, marginTop: 16, borderRadius: 12, fontSize: 13, lineHeight: 1.5 }, auditPass: { background: "#eaf7f1", color: "#17664f" }, auditFail: { background: "#fff0ed", color: "#9e402e" },
  wipeCard: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 18, flexWrap: "wrap", padding: 22, background: "#fffafa", border: "1px solid #f0d7d2", borderRadius: 18 }, danger: { border: "1px solid #bd4d3c", borderRadius: 10, color: "#a63e30", background: "white", padding: "11px 15px", fontWeight: 650, cursor: "pointer", whiteSpace: "nowrap" }, wipeMessage: { color: "#556078", fontSize: 13, margin: "9px 0 0" },
};
