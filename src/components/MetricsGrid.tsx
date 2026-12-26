import type { BehaviourReport } from "../types/domain";

function duration(seconds: number) { const mins = Math.round(seconds / 60); return mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`; }

export function MetricsGrid({ report }: { report: BehaviourReport }) {
  const longest = report.longestFocusBlocks[0];
  const peak = report.peakProductiveWindow;
  const fragmented = report.mostFragmentedWindow;
  const cadence = report.cadenceByApp[0];
  const cards = [
    { label: "Switches / hour", value: `${report.switchesPerHour}`, unit: "per active hour", note: `${report.totalFocusSwitches} total context switches`, icon: "↗", tone: "mint" },
    { label: "Longest focus block", value: longest ? duration(longest.durationSec) : "—", unit: longest?.appName ?? "No focus block found", note: longest ? `${new Date(longest.startIso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} start · uninterrupted` : "Keep collecting activity", icon: "◷", tone: "blue" },
    { label: "Peak productive hours", value: peak?.windowLabel ?? "—", unit: peak ? `${peak.activeMinutes} active min` : "Not enough activity", note: peak ? `${peak.switchesPerHour} switches/hr in this window` : "A longer session helps identify this", icon: "✳", tone: "gold" },
    { label: "Most fragmented", value: fragmented?.windowLabel ?? "—", unit: fragmented ? `${fragmented.switchesPerHour} switches/hr` : "No fragmented window", note: fragmented?.topAppPairs[0] ? `${fragmented.topAppPairs[0].appA} ↔ ${fragmented.topAppPairs[0].appB}` : "Fewer interruptions is a good sign", icon: "⌁", tone: "rose" },
    { label: "Idle pattern", value: duration(report.idlePatterns.totalIdleSec), unit: `${report.idlePatterns.idleGapCount} idle gaps`, note: `Longest ${duration(report.idlePatterns.longestIdleSec)} · avg ${duration(report.idlePatterns.averageIdleSec)}`, icon: "◌", tone: "lavender" },
    { label: "Typing cadence", value: cadence ? `${cadence.keysPerMinute}` : "0", unit: `keys/min · ${cadence?.appName ?? "no activity"}`, note: cadence ? `${cadence.activeMinutes} active min observed` : "Counts only; no text is collected", icon: "⌨", tone: "blue" },
    { label: "Pointer cadence", value: cadence ? `${cadence.pointerEventsPerMinute}` : "0", unit: `events/min · ${cadence?.appName ?? "no activity"}`, note: "Counts only; no coordinates are collected", icon: "⊹", tone: "mint" },
  ];
  const hourlyMax = Math.max(...report.hourlySwitches.map((item) => item.switchCount), 1);
  const focusMax = Math.max(...report.longestFocusBlocks.map((item) => item.durationSec), 1);
  const cadenceMax = Math.max(...report.cadenceByApp.slice(0, 4).flatMap((item) => [item.keysPerMinute, item.pointerEventsPerMinute]), 1);
  const miniChart = (index: number) => {
    if (index === 0) return <svg className="metric-chart" viewBox="0 0 120 22" role="img" aria-label="Hourly switch activity"><polyline points={report.hourlySwitches.map((item, i) => `${i * 120 / Math.max(1, report.hourlySwitches.length - 1)},${20 - item.switchCount / hourlyMax * 17}`).join(" ")} fill="none" stroke="var(--accent)" strokeWidth="1.7" strokeLinejoin="round" />{report.hourlySwitches.map((item, i) => <circle key={item.hourIndex} cx={i * 120 / Math.max(1, report.hourlySwitches.length - 1)} cy={20 - item.switchCount / hourlyMax * 17} r="1.7" fill="var(--accent)" />)}</svg>;
    if (index === 1) return <svg className="metric-chart" viewBox="0 0 120 22" role="img" aria-label="Five longest focus blocks"><line x1="0" x2="120" y1="20" y2="20" stroke="#344047" />{report.longestFocusBlocks.map((item, i) => <rect key={item.id} x={i * 23} y={20 - item.durationSec / focusMax * 17} width="15" height={Math.max(2, item.durationSec / focusMax * 17)} rx="2" fill="var(--accent)" opacity={1 - i * .12}><title>{item.appName}: {duration(item.durationSec)}</title></rect>)}</svg>;
    if (index === 2 || index === 3) return <svg className="metric-chart" viewBox="0 0 120 22" role="img" aria-label={index === 2 ? "Peak productive window" : "Most fragmented window"}><rect x="1" y="7" width="118" height="8" rx="4" fill="#2b3539" /><rect x={index === 2 ? 18 : 66} y="7" width={index === 2 ? 49 : 42} height="8" rx="4" fill="var(--accent)"/><circle cx={index === 2 ? 67 : 108} cy="11" r="5" fill="var(--accent)" opacity=".32" /></svg>;
    if (index === 4) return <svg className="metric-chart" viewBox="0 0 120 22" role="img" aria-label="Idle time pattern"><line x1="1" x2="119" y1="11" y2="11" stroke="#2b3539" strokeWidth="5" strokeLinecap="round" />{Array.from({ length: Math.min(10, Math.max(report.idlePatterns.idleGapCount, 1)) }, (_, i) => <circle key={i} cx={5 + i * 11} cy="11" r={report.idlePatterns.idleGapCount > 0 ? 2 + Math.min(3, report.idlePatterns.longestIdleSec / 3600) : 1.5} fill="var(--accent)" opacity={report.idlePatterns.idleGapCount > 0 ? .8 : .3} />)}</svg>;
    return <svg className="metric-chart" viewBox="0 0 120 22" role="img" aria-label={index === 5 ? "Typing cadence by app" : "Pointer cadence by app"}>{report.cadenceByApp.slice(0, 4).map((item, i) => { const val = index === 5 ? item.keysPerMinute : item.pointerEventsPerMinute; return <g key={item.appName}><rect x={i * 29} y="3" width="20" height="15" rx="3" fill="#2a3438"/><rect x={i * 29} y={18 - val / cadenceMax * 14} width="20" height={Math.max(1, val / cadenceMax * 14)} rx="3" fill="var(--accent)" opacity=".85"><title>{item.appName}: {val} events/min</title></rect></g>; })}</svg>;
  };
  return <section className="metrics-grid" aria-label="Seven behaviour patterns">{cards.map((card, index) => <article className={`metric-card tone-${card.tone}`} key={card.label}><div className="metric-top"><span>{card.label}</span><span className="metric-icon">{card.icon}</span></div><div className="metric-value">{card.value}</div><div className="metric-unit">{card.unit}</div>{miniChart(index)}<div className="metric-note">{card.note}</div></article>)}</section>;
}
