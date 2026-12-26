import type { BehaviourReport, ProductivityHack } from "../types/domain";

export interface ReportExportData {
  report: BehaviourReport;
  hacks: ProductivityHack[];
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]!);
}

const minutes = (seconds: number) => `${Math.floor(seconds / 60)} min`;

/** Build a self-contained printable report. All user-controlled text is escaped. */
export function generateReportHtml({ report, hacks }: ReportExportData): string {
  const rows = report.appBreakdown.map((app) => `<tr><td>${escapeHtml(app.appName)}</td><td>${minutes(app.totalSec)}</td><td>${app.percentage.toFixed(1)}%</td></tr>`).join("");
  const rankedHacks = [...hacks].sort((a, b) => b.estimatedMinutesSavedPerWeek - a.estimatedMinutesSavedPerWeek);
  const hackItems = rankedHacks.map((hack, index) => `<li><h3>${index + 1}. ${escapeHtml(hack.title)}</h3><p><strong>Observed:</strong> ${escapeHtml(hack.observedPattern)}</p><p><strong>Try:</strong> ${escapeHtml(hack.suggestedFix)}</p><p><strong>Estimated time saved:</strong> ${hack.estimatedMinutesSavedPerWeek} min/week</p></li>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(report.sessionTitle)} — CadenceLens report</title><style>body{font:16px/1.55 system-ui,sans-serif;max-width:820px;margin:40px auto;padding:0 22px;color:#18312a}h1,h2{color:#174c3e}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:9px;border-bottom:1px solid #dce7e1}li{margin:0 0 20px}.metrics{display:flex;gap:12px;flex-wrap:wrap}.metric{padding:12px 16px;background:#eff6f1;border-radius:10px}</style></head><body><header><p>CADENCELENS · PRIVATE WORKDAY REPORT</p><h1>${escapeHtml(report.sessionTitle)}</h1><p>Generated ${escapeHtml(new Date(report.generatedAtIso).toLocaleString())}</p></header><section><h2>Session metrics</h2><div class="metrics"><div class="metric">Tracked: ${minutes(report.totalTrackedSec)}</div><div class="metric">Active: ${minutes(report.totalActiveSec)}</div><div class="metric">Focus switches: ${report.totalFocusSwitches}</div><div class="metric">Switches/hour: ${report.switchesPerHour.toFixed(1)}</div><div class="metric">Focus score: ${report.focusScore}/100</div></div></section><section><h2>Time by app</h2><table><thead><tr><th>App</th><th>Time</th><th>Share</th></tr></thead><tbody>${rows}</tbody></table></section><section><h2>Ranked productivity ideas</h2><ol>${hackItems}</ol></section><footer><p>Created on this device. Typed text and screenshots are never included.</p></footer></body></html>`;
}

export function reportPlainText({ report, hacks }: ReportExportData): string[] {
  const lines = [report.sessionTitle, `Tracked ${minutes(report.totalTrackedSec)} | Active ${minutes(report.totalActiveSec)} | Focus switches: ${report.totalFocusSwitches} | Switches/hour: ${report.switchesPerHour.toFixed(1)} | Focus score ${report.focusScore}/100`, "Time by app:"];
  for (const app of report.appBreakdown) lines.push(`- ${app.appName}: ${minutes(app.totalSec)} (${app.percentage.toFixed(1)}%)`);
  lines.push("Ranked productivity ideas:");
  [...hacks].sort((a, b) => b.estimatedMinutesSavedPerWeek - a.estimatedMinutesSavedPerWeek).forEach((hack, i) => {
    lines.push(`${i + 1}. ${hack.title}`, `Observed: ${hack.observedPattern}`, `Try: ${hack.suggestedFix}`, `Estimated time saved: ${hack.estimatedMinutesSavedPerWeek} min/week`);
  });
  return lines;
}
