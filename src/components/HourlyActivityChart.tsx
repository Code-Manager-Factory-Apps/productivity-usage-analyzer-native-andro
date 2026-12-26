import type { HourlySwitchMetric } from "../types/domain";

export function HourlyActivityChart({ data }: { data: HourlySwitchMetric[] }) {
  const max = Math.max(...data.map((item) => item.switchCount), 1);
  const width = Math.max(420, data.length * 52);
  const chartHeight = 150;
  return <section className="panel chart-panel hourly-panel" aria-labelledby="hourly-title">
    <div className="panel-heading"><div><span className="eyebrow">INTERRUPTION RHYTHM</span><h2 id="hourly-title">Context switches by hour</h2></div><span className="total-pill">{data.reduce((sum, item) => sum + item.switchCount, 0)} switches</span></div>
    {data.length === 0 ? <p className="empty-chart">No hourly activity to chart.</p> : <div className="hourly-scroll"><svg role="img" aria-label="Bar chart of context switches per hour" viewBox={`0 0 ${width} 205`} width="100%" height="205" preserveAspectRatio="none">
      {[0, 1, 2, 3].map((line) => <g key={line}><line x1="30" x2={width - 10} y1={chartHeight - line * 42} y2={chartHeight - line * 42} stroke="#26313a" strokeDasharray="3 5"/><text x="4" y={chartHeight - line * 42 + 4} fill="#788792" fontSize="10">{Math.round(max * line / 3)}</text></g>)}
      {data.map((item, index) => { const x = 42 + index * 52; const barHeight = item.switchCount / max * 118; return <g key={item.hourIndex}><rect x={x} y={chartHeight - barHeight} width="26" height={Math.max(2, barHeight)} rx="5" fill={barHeight / 118 > .7 ? "#f2a65a" : "#57c6a5"} opacity=".9"><title>{item.hourLabel}: {item.switchCount} switches, {item.activeMinutes} active minutes</title></rect><text x={x + 13} y="177" textAnchor="middle" fill="#87949e" fontSize="10">{item.hourLabel.slice(0, 2)}</text></g>; })}
    </svg></div>}
  </section>;
}
