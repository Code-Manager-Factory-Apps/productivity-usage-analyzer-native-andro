import { useEffect, useMemo, useRef, useState } from "react";
import { ConsentPanel } from "../components/ConsentPanel";
import { LogImportCard } from "../components/LogImportCard";
import { PlatformNotice } from "../components/PlatformNotice";
import { importActivityLog, SAMPLE_SESSIONS } from "../engine";
import type { AppCategory, ActivitySample, CaptureSession, ConsentFlags, PlatformCapabilities, PlatformKind } from "../types/domain";
import type { SessionRepository } from "../storage/repositories";

const CATEGORIES: { id: AppCategory; label: string }[] = [
  { id: "coding", label: "Build" }, { id: "writing", label: "Write" }, { id: "communication", label: "Messages" },
  { id: "browser", label: "Research" }, { id: "design", label: "Design" }, { id: "other", label: "Other" },
];
function platformInfo(): PlatformCapabilities {
  const ua = navigator.userAgent.toLowerCase();
  const platform: PlatformKind = /iphone|ipad|ipod/.test(ua) ? "ios" : /android/.test(ua) ? "android" : /macintosh|mac os/.test(ua) ? "macos" : /windows/.test(ua) ? "windows" : "web";
  const mobile = platform === "ios" || platform === "android";
  return { platform, captureMode: "in_app_degraded", supportsSystemWideActiveApp: false, supportsSystemWideTypingCount: false, supportsSystemWidePointerCount: false, supportsSystemWideIdle: false, permissionGranted: false,
    degradationReason: mobile ? "Mobile apps cannot read activity in other apps. While CadenceLens is open, it can count typing and pointer events and track the activity category you select." : "This build has no system capture bridge enabled. It can count typing and pointer events only while CadenceLens is open, and track the activity category you select." };
}
const EMPTY_CONSENT: ConsentFlags = { activeApp: false, typingRate: false, pointerActivity: false, idleGaps: false };
const sampleTitle = (session: CaptureSession) => session.title;

export function CaptureView({ sessions, onOpenReport }: { sessions: SessionRepository; onOpenReport: (session: CaptureSession) => void }) {
  const capabilities = useMemo(platformInfo, []);
  const [consent, setConsent] = useState<ConsentFlags>(EMPTY_CONSENT);
  const [category, setCategory] = useState<AppCategory>("coding");
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [counts, setCounts] = useState({ keys: 0, pointer: 0, switches: 0, idleSeconds: 0 });
  const [savedNotice, setSavedNotice] = useState("");
  const [error, setError] = useState("");
  const countsRef = useRef(counts); const categoryRef = useRef(category); const sessionRef = useRef<CaptureSession | null>(null); const samplesRef = useRef<ActivitySample[]>([]); const startRef = useRef("");
  const lastActivityRef = useRef(Date.now()); const idleRef = useRef(false);
  useEffect(() => { countsRef.current = counts; }, [counts]);
  useEffect(() => { categoryRef.current = category; if (running && consent.activeApp) setCounts((c) => ({ ...c, switches: c.switches + 1 })); }, [category]);
  useEffect(() => {
    if (!running || paused) return;
    const timer = window.setInterval(() => {
      setSeconds((s) => s + 1);
      const idleNow = Boolean(sessionRef.current?.consent.idleGaps && Date.now() - lastActivityRef.current >= 60_000);
      idleRef.current = idleNow;
      if (idleNow) setCounts((c) => ({ ...c, idleSeconds: c.idleSeconds + 1 }));
      if (seconds % 15 === 14) {
        const c = countsRef.current; const opts = sessionRef.current?.consent;
        samplesRef.current.push({ id: `live-${samplesRef.current.length + 1}`, timestampIso: new Date().toISOString(), durationSec: 15, appName: idleNow ? "Idle" : categoryRef.current[0].toUpperCase() + categoryRef.current.slice(1), appCategory: idleNow ? "other" : categoryRef.current, keystrokeCount: !idleNow && opts?.typingRate ? c.keys : 0, pointerEventCount: !idleNow && opts?.pointerActivity ? c.pointer : 0, focusSwitchCount: !idleNow && opts?.activeApp ? c.switches : 0, isIdle: idleNow });
        setCounts((current) => ({ ...current, keys: 0, pointer: 0, switches: 0 }));
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running, paused, seconds]);
  useEffect(() => {
    if (!running || paused) return;
    const activity = () => { lastActivityRef.current = Date.now(); idleRef.current = false; };
    const key = () => { activity(); if (consent.typingRate) setCounts((c) => ({ ...c, keys: c.keys + 1 })); };
    const pointer = () => { activity(); if (consent.pointerActivity) setCounts((c) => ({ ...c, pointer: c.pointer + 1 })); };
    window.addEventListener("keydown", key); window.addEventListener("pointerdown", pointer); window.addEventListener("pointermove", activity);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("pointerdown", pointer); window.removeEventListener("pointermove", activity); };
  }, [running, paused, consent]);
  const start = () => {
    if (!Object.values(consent).some(Boolean)) { setError("Choose at least one count before starting."); return; }
    setError(""); setSavedNotice(""); startRef.current = new Date().toISOString(); samplesRef.current = [];
    sessionRef.current = { id: `live-${Date.now()}`, title: "In-app capture", source: "in_app", state: "running", startedAtIso: startRef.current, endedAtIso: null, platform: capabilities.platform, captureMode: "in_app_degraded", consent: { ...consent }, samples: [], appliedHackIds: [] };
    setCounts({ keys: 0, pointer: 0, switches: 0, idleSeconds: 0 }); lastActivityRef.current = Date.now(); idleRef.current = false; setSeconds(0); setPaused(false); setRunning(true);
  };
  const save = async (session: CaptureSession) => { await sessions.saveSession(session); onOpenReport(session); };
  const stop = async () => {
    setRunning(false); setPaused(false);
    const session = sessionRef.current;
    if (!session) return;
    const c = countsRef.current;
    if (seconds > 0) samplesRef.current.push({ id: `live-${samplesRef.current.length + 1}`, timestampIso: new Date(Date.now() - Math.min(seconds, 15) * 1000).toISOString(), durationSec: Math.min(seconds, 15), appName: idleRef.current ? "Idle" : categoryRef.current[0].toUpperCase() + categoryRef.current.slice(1), appCategory: idleRef.current ? "other" : categoryRef.current, keystrokeCount: !idleRef.current && consent.typingRate ? c.keys : 0, pointerEventCount: !idleRef.current && consent.pointerActivity ? c.pointer : 0, focusSwitchCount: !idleRef.current && consent.activeApp ? c.switches : 0, isIdle: idleRef.current });
    if (!samplesRef.current.length) samplesRef.current.push({ id: "live-1", timestampIso: startRef.current, durationSec: Math.max(seconds, 1), appName: categoryRef.current, appCategory: categoryRef.current, keystrokeCount: 0, pointerEventCount: 0, focusSwitchCount: 0, isIdle: false });
    const completed = { ...session, state: "stopped" as const, endedAtIso: new Date().toISOString(), samples: [...samplesRef.current] };
    try { await save(completed); } catch { setError("Could not save this session locally."); }
  };
  const loadSample = async (source: CaptureSession) => { try { const session = { ...source, id: `${source.id}-${Date.now()}`, title: sampleTitle(source) }; await save(session); } catch { setError("Could not save this sample locally."); } };
  const importFile = async (file: File) => {
    setError(""); const result = importActivityLog(await file.text(), { title: file.name.replace(/\.(csv|json)$/i, ""), platform: capabilities.platform });
    if (!result.ok) throw new Error(result.error);
    await save(result.session);
  };
  const elapsed = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;

  return <div className="capture-page">
    <header className="page-header"><div><span className="eyebrow">CAPTURE WORKSPACE</span><h1>Notice how your work flows.</h1><p>Choose what CadenceLens may count, then start a session. Your activity stays on this device.</p></div><span className="local-badge"><i /> ON DEVICE</span></header>
    <PlatformNotice capabilities={capabilities} />
    <div className="capture-grid"><div className="capture-main">
      <ConsentPanel value={consent} onChange={(v) => { setConsent(v); setError(""); }} disabled={running} />
      <section className={`card session-card ${running ? "session-active" : ""}`}>
        <div className="section-heading"><div><span className="eyebrow">LIVE SESSION</span><h2>{running ? paused ? "Session paused" : "Session recording" : "Ready when you are"}</h2></div><span className={`status-pill ${running ? paused ? "paused" : "recording" : "ready"}`}><i />{running ? paused ? "PAUSED" : "RECORDING" : "READY"}</span></div>
        <div className="session-toolbar"><div className="elapsed"><span>ELAPSED</span><strong>{elapsed}</strong></div><div className="session-actions">{!running ? <button className="button primary" onClick={start}>● &nbsp;Start recording</button> : <><button className="button secondary" onClick={() => setPaused(!paused)}>{paused ? "Resume" : "Pause"}</button><button className="button stop" onClick={() => void stop()}>Stop & view report</button></>}</div></div>
        <p className="session-caption">Only counts captured in this window are shown. CadenceLens never reads key labels, text, pointer positions, or screenshots.</p>
        <div className="telemetry-grid"><div className="telemetry"><span>Typing events</span><strong>{consent.typingRate ? counts.keys : "—"}</strong><small>count only</small></div><div className="telemetry"><span>Pointer events</span><strong>{consent.pointerActivity ? counts.pointer : "—"}</strong><small>count only</small></div><div className="telemetry"><span>Activity switches</span><strong>{consent.activeApp ? counts.switches : "—"}</strong><small>in-app selections</small></div><div className="telemetry"><span>Idle time</span><strong>{consent.idleGaps ? `${Math.floor(counts.idleSeconds / 60)}m` : "—"}</strong><small>after 1 min quiet</small></div></div>
        <div className="category-area"><div><strong>What are you doing?</strong><small>Choose an activity when your work changes. This is used in degraded mode.</small></div><div className="category-switcher" role="group" aria-label="Current activity">{CATEGORIES.map((item) => <button key={item.id} className={category === item.id ? "selected" : ""} aria-pressed={category === item.id} onClick={() => setCategory(item.id)}>{item.label}</button>)}</div></div>
        {error && <p className="form-message" role="alert">{error}</p>}{savedNotice && <p className="success-message">{savedNotice}</p>}
      </section>
    </div><aside className="capture-side"><LogImportCard onImport={importFile} />
      <section className="card samples-card"><div className="section-heading"><div><span className="eyebrow">TRY A SAMPLE</span><h2>Explore a workday</h2></div><span className="sample-count">2 logs</span></div><p className="muted">Original sample logs are saved locally and opened as a computed behaviour report.</p>{SAMPLE_SESSIONS.map((sample, index) => <button className="sample-button" key={sample.id} onClick={() => void loadSample(sample)}><span className="sample-number">0{index + 1}</span><span><strong>{sample.title.replace(" (Sample)", "")}</strong><small>{sample.samples.length} count-only activity intervals</small></span><b aria-hidden="true">↗</b></button>)}</section>
      <div className="privacy-note"><span aria-hidden="true">◈</span><p><strong>Counts, never content.</strong> No typed text, screenshots, or pointer coordinates are recorded.</p></div>
    </aside></div>
  </div>;
}
