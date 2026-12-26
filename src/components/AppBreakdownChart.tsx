import type { AppUsageSummary } from "../types/domain";

const COLORS: Record<string, string> = {
  coding: "#7b8cff", writing: "#39c6a4", communication: "#f2a65a",
  browser: "#5ba9eb", design: "#cc8ef5", media: "#ed7e92", system: "#8a9ba8", other: "#a0a9b5",
};

export function AppBreakdownChart({ data }: { data: AppUsageSummary[] }) {
  const max = Math.max(...data.map((item) => item.totalSec), 1);
  const categoryTotals = new Map<string, number>();
  data.forEach((item) => categoryTotals.set(item.appCategory, (categoryTotals.get(item.appCategory) ?? 0) + item.totalSec));
  const categories = [...categoryTotals.entries()].sort((a, b) => b[1] - a[1]);
  const hours = (seconds: number) => `${(seconds / 3600).toFixed(seconds >= 3600 ? 1 : 2)}h`;
  return <section className="panel chart-panel" aria-labelledby="usage-title">
    <div className="panel-heading"><div><span className="eyebrow">TIME DISTRIBUTION</span><h2 id="usage-title">Where your time went</h2></div><span className="total-pill">{hours(data.reduce((sum, item) => sum + item.totalSec, 0))} tracked</span></div>
    {data.length === 0 ? <p className="empty-chart">No app activity in this session.</p> : <>
      <div className="category-strip" aria-label="Time by category">{categories.map(([category, seconds]) => <div key={category} className="category-segment" style={{ width: `${Math.max(1, seconds / Math.max(1, categories.reduce((sum, item) => sum + item[1], 0)) * 100)}%`, background: COLORS[category] ?? COLORS.other }} title={`${category}: ${hours(seconds)}`} />)}</div>
      <ul className="app-usage-list">{data.slice(0, 6).map((item) => <li key={item.appName}><span className="legend-dot" style={{ background: COLORS[item.appCategory] ?? COLORS.other }} /><span className="app-label"><b>{item.appName}</b><small>{item.appCategory}</small></span><div className="usage-track"><span style={{ width: `${Math.max(2, item.totalSec / max * 100)}%`, background: COLORS[item.appCategory] ?? COLORS.other }} /></div><strong>{hours(item.totalSec)}</strong><small className="usage-percent">{item.percentage}%</small></li>)}</ul>
    </>}
  </section>;
}
