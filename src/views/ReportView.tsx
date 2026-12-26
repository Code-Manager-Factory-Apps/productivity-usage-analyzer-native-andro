import { useMemo, useRef, useState } from "react";
import { AppBreakdownChart } from "../components/AppBreakdownChart";
import { HackCard } from "../components/HackCard";
import { HourlyActivityChart } from "../components/HourlyActivityChart";
import { MetricsGrid } from "../components/MetricsGrid";
import { analyzeSession, filterHacksByCategory, generateProductivityHacks, SAMPLE_SESSIONS, importActivityLog } from "../engine";
import type { CaptureSession, HackCategory, ProductivityHack } from "../types/domain";
import "./report.css";

type HackFilter = HackCategory | "all";
const FILTERS: Array<{ value: HackFilter; label: string }> = [
  { value: "all", label: "All ideas" }, { value: "shortcut", label: "Shortcuts" },
  { value: "automation", label: "Automations" }, { value: "habit", label: "Habits" },
];

function evidenceFallbacks(report: ReturnType<typeof analyzeSession>, applied: ReadonlySet<string>): ProductivityHack[] {
  const top = report.appBreakdown[0];
  const peak = report.peakProductiveWindow;
  const fragmented = report.mostFragmentedWindow;
  const idle = report.idlePatterns;
  const focus = report.longestFocusBlocks[0];
  const patterns: Array<Omit<ProductivityHack, "applied">> = [
    { id: "report-evidence-app-batch", category: "shortcut", title: `Keep ${top?.appName ?? "your main app"} one keystroke away`, observedPattern: top ? `${top.appName} held ${top.percentage}% of active time (${Math.round(top.totalSec / 60)} min) and received ${top.focusSwitchesIn} focus switches.` : "This session has no app time to summarize yet.", suggestedFix: `Pin ${top?.appName ?? "your most-used app"} to a stable workspace and assign a direct keyboard shortcut so returning to it takes one action.`, estimatedMinutesSavedPerWeek: Math.max(5, Math.round(top?.focusSwitchesIn ?? 5)), confidence: "medium", relatedApps: top ? [top.appName] : [] },
    { id: "report-evidence-peak-protect", category: "habit", title: `Protect ${peak?.windowLabel ?? "your clearest work window"} for focused work`, observedPattern: peak ? `${peak.windowLabel} had ${peak.activeMinutes} active minutes and ${peak.switchesPerHour} switches per hour, your strongest productive window.` : `The session recorded ${report.totalFocusSwitches} switches across ${Math.round(report.totalActiveSec / 60)} active minutes.`, suggestedFix: `Reserve this window for one project; move inbox checks and small admin tasks into a separate scheduled block.`, estimatedMinutesSavedPerWeek: Math.max(5, Math.round((peak?.activeMinutes ?? 30) * 0.12)), confidence: "medium", relatedApps: [] },
    { id: "report-evidence-switch-batch", category: "automation", title: "Open a ready-to-work workspace", observedPattern: fragmented ? `${fragmented.windowLabel} was the most fragmented window at ${fragmented.switchesPerHour} switches per hour.` : `The session averaged ${report.switchesPerHour} context switches per active hour.`, suggestedFix: `Create a local workspace launcher that opens the apps used in this session in their usual positions with one action.`, estimatedMinutesSavedPerWeek: Math.max(5, Math.round(report.totalFocusSwitches * 0.8)), confidence: "low", relatedApps: fragmented?.topAppPairs.flatMap((pair) => [pair.appA, pair.appB]).slice(0, 2) ?? [] },
    { id: "report-evidence-idle-reset", category: "habit", title: "Give long gaps a planned return point", observedPattern: `${idle.idleGapCount} idle gaps totaled ${Math.round(idle.totalIdleSec / 60)} minutes; the longest lasted ${Math.round(idle.longestIdleSec / 60)} minutes.`, suggestedFix: "Set a gentle return timer when stepping away, then reopen the last active task instead of restarting from the inbox.", estimatedMinutesSavedPerWeek: Math.max(5, Math.round(idle.idleGapCount * 2)), confidence: "low", relatedApps: [] },
    { id: "report-evidence-focus-block", category: "shortcut", title: "Resume your longest task without re-orienting", observedPattern: focus ? `Your longest uninterrupted block was ${Math.round(focus.durationSec / 60)} minutes in ${focus.appName}.` : "No uninterrupted focus block reached one minute in this session.", suggestedFix: `Save a small task checkpoint before switching away, then use the app's recent-file or command search shortcut to resume.`, estimatedMinutesSavedPerWeek: Math.max(5, Math.round((focus?.durationSec ?? 300) / 600)), confidence: "low", relatedApps: focus ? [focus.appName] : [] },
  ];
  return patterns.map((hack) => ({ ...hack, applied: applied.has(hack.id) }));
}

export function ReportView() {
  const [sessions, setSessions] = useState<CaptureSession[]>([...SAMPLE_SESSIONS]);
  const [sessionId, setSessionId] = useState(SAMPLE_SESSIONS[0].id);
  const [filter, setFilter] = useState<HackFilter>("all");
  const [importError, setImportError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const session = sessions.find((item) => item.id === sessionId) ?? sessions[0];
  const report = useMemo(() => analyzeSession(session), [session]);
  const allHacks = useMemo(() => {
    const applied = new Set(session.appliedHackIds);
    const generated = generateProductivityHacks(report, session);
    const combined = [...generated, ...evidenceFallbacks(report, applied).filter((fallback) => !generated.some((hack) => hack.id === fallback.id))];
    return combined.map((hack) => ({ ...hack, applied: applied.has(hack.id) }));
  }, [report, session]);
  const visibleHacks = filterHacksByCategory(allHacks, filter);

  async function importFile(file?: File) {
    if (!file) return;
    const result = importActivityLog(await file.text(), { format: "auto", title: file.name.replace(/\.(csv|json)$/i, "") });
    if (!result.ok) { setImportError(result.error); return; }
    setImportError("");
    setSessions((current) => [...current.filter((item) => item.id !== result.session.id), result.session]);
    setSessionId(result.session.id);
    setFilter("all");
  }

  function toggleApplied(id: string) {
    setSessions((current) => current.map((item) => item.id !== session.id ? item : {
      ...item,
      appliedHackIds: item.appliedHackIds.includes(id) ? item.appliedHackIds.filter((value) => value !== id) : [...item.appliedHackIds, id],
    }));
  }

  return <main className="report-shell">
    <header className="report-topbar"><a className="brand-mark" href="#report" aria-label="CadenceLens home"><span className="brand-glyph">c</span><span>cadence<span className="brand-light">lens</span></span></a><div className="local-badge"><span /> ON-DEVICE REPORT</div><button className="import-button" type="button" onClick={() => inputRef.current?.click()}><span>↥</span> Import activity log</button><input ref={inputRef} className="file-input" type="file" accept=".csv,.json,text/csv,application/json" onChange={(event) => void importFile(event.target.files?.[0])} /></header>
    <section className="report-intro" id="report"><div><div className="breadcrumb">YOUR WORKDAY <span>/</span> BEHAVIOUR REPORT</div><h1>Make your workday <em>work better.</em></h1><p>A clear read on your focus, interruptions, and the small changes that can give time back.</p></div><div className="session-controls"><label htmlFor="session-select">SESSION</label><select id="session-select" value={session.id} onChange={(event) => setSessionId(event.target.value)}>{sessions.map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}</select><small>{session.source === "sample" ? "Sample workday · local preview" : `${session.source.replace("imported_", "Imported ")} · ${session.samples.length} activity records`}</small></div></section>
    {importError && <div className="import-error" role="alert">{importError}</div>}
    <section className="score-band"><div className="score-ring" aria-label={`Focus score ${report.focusScore}`}><svg viewBox="0 0 90 90"><circle cx="45" cy="45" r="37"/><circle className="score-progress" cx="45" cy="45" r="37" strokeDasharray={`${report.focusScore * 2.324} 232.4`}/></svg><strong>{report.focusScore}</strong></div><div className="score-copy"><span className="eyebrow">TODAY'S FOCUS SCORE</span><h2>{report.focusScore >= 75 ? "A steady, focused rhythm." : report.focusScore >= 50 ? "Good focus, with room to flow." : "A few patterns are pulling focus."}</h2><p>Based on active time, uninterrupted blocks, and context switching. Your data stays on this device.</p></div><div className="score-stat"><strong>{Math.round(report.totalActiveSec / 3600 * 10) / 10}<small>h</small></strong><span>active time</span></div><div className="score-stat"><strong>{report.totalFocusSwitches}</strong><span>context switches</span></div></section>
    <div className="section-title"><div><span className="eyebrow">THE PATTERNS</span><h2>Your workday, in seven signals</h2></div><span className="section-caption">Observed from this session</span></div>
    <MetricsGrid report={report} />
    <div className="charts-grid"><AppBreakdownChart data={report.appBreakdown} /><HourlyActivityChart data={report.hourlySwitches} /></div>
    <section className="hacks-section"><div className="hacks-title-row"><div><span className="eyebrow">SMALL CHANGES, REAL EVIDENCE</span><h2>Productivity ideas for you</h2><p>Ranked by estimated weekly time saved, using patterns from this session.</p></div><span className="idea-count">{allHacks.length} <small>ideas</small></span></div><div className="hack-filters" role="tablist" aria-label="Filter productivity ideas">{FILTERS.map((item) => <button key={item.value} role="tab" aria-selected={filter === item.value} className={filter === item.value ? "selected" : ""} onClick={() => setFilter(item.value)} type="button">{item.label}{item.value === "all" && <span>{allHacks.length}</span>}</button>)}</div><div className="hack-list">{visibleHacks.map((hack, index) => <HackCard key={hack.id} hack={hack} rank={index + 1} onToggle={toggleApplied} />)}</div>{visibleHacks.length === 0 && <div className="empty-hacks">No ideas in this category for the current session.</div>}</section>
    <footer className="report-footer"><span className="footer-lock">⌑</span><span>Private by design. Activity is analyzed on this device. Typed text and screenshots are never collected.</span><span className="generated">REPORT UPDATED {new Date(report.generatedAtIso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span></footer>
  </main>;
}
