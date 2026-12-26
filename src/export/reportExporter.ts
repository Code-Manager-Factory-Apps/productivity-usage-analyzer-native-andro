/**
 * Offline HTML & PDF 1.4 Report Exporter for CadenceLens.
 *
 * - Zero external dependencies, zero network requests.
 * - Strict HTML entity escaping on all dynamic strings.
 * - Pure TypeScript binary PDF 1.4 builder with valid xref table.
 */

import type { BehaviourReport, ProductivityHack } from "../types/domain";
import {
  type TauriInvokeFn,
  writeSafeExportBytes,
  writeSafeExportFile,
} from "../storage/tauri-file-adapter";

export function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function sanitizePdfText(input: string): string {
  return input
    .replace(/[^\x20-\x7E]/g, " ")
    .replaceAll("\\", "\\\\")
    .replaceAll("(", "\\(")
    .replaceAll(")", "\\)");
}

function wrapLine(text: string, maxChars: number): string[] {
  const words = text.trim().split(/\s+/);
  if (words.length === 0 || (words.length === 1 && words[0] === "")) {
    return [""];
  }
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += " " + word;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function buildReportHtml(
  report: BehaviourReport,
  hacks: ProductivityHack[],
): string {
  const title = escapeHtml(report.sessionTitle);
  const generatedAt = escapeHtml(report.generatedAtIso);
  const totalMin = Math.round(report.totalTrackedSec / 60);
  const idleMin = Math.round(report.totalIdleSec / 60);
  const longestMin = Math.round(
    (report.longestFocusBlocks[0]?.durationSec ?? 0) / 60,
  );
  const peakWindow = escapeHtml(
    report.peakProductiveWindow?.windowLabel ?? "Not enough data",
  );
  const fragWindow = escapeHtml(
    report.mostFragmentedWindow?.windowLabel ?? "Not enough data",
  );

  const appRows = report.appBreakdown
    .slice(0, 10)
    .map(
      (app) => `<tr>
        <td>${escapeHtml(app.appName)}</td>
        <td>${escapeHtml(app.appCategory)}</td>
        <td>${Math.round(app.totalSec / 60)} min</td>
        <td>${app.percentage.toFixed(1)}%</td>
      </tr>`,
    )
    .join("\n");

  const hackItems = hacks
    .map(
      (h, idx) => `<article class="hack">
        <div class="hack-head">
          <span class="badge">${idx + 1}. ${escapeHtml(h.category.toUpperCase())}</span>
          <span class="saving">~${Math.round(h.estimatedMinutesSavedPerWeek)} min/wk saved</span>
        </div>
        <h3>${escapeHtml(h.title)}</h3>
        <p><strong>Observed:</strong> ${escapeHtml(h.observedPattern)}</p>
        <p><strong>Try:</strong> ${escapeHtml(h.suggestedFix)}</p>
      </article>`,
    )
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>CadenceLens Report — ${title}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #172a35; background: #f5f8f6; margin: 0; padding: 32px; }
    main { max-width: 820px; margin: 0 auto; background: #ffffff; border: 1px solid #e2eae6; border-radius: 16px; padding: 32px; }
    h1 { margin: 0 0 6px; font-size: 24px; }
    .meta { color: #48606b; font-size: 13px; margin-bottom: 24px; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 24px; }
    .kpi { background: #fbfdfc; border: 1px solid #e2eae6; border-radius: 10px; padding: 12px; }
    .kpi span { display: block; font-size: 11px; color: #71838b; text-transform: uppercase; }
    .kpi strong { font-size: 20px; color: #105e50; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 24px; font-size: 14px; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #e2eae6; }
    .hack { border: 1px solid #e2eae6; border-radius: 12px; padding: 14px 16px; margin-bottom: 12px; background: #fbfdfc; }
    .hack-head { display: flex; justify-content: space-between; font-size: 12px; color: #167864; font-weight: 600; margin-bottom: 6px; }
    .hack h3 { margin: 0 0 6px; font-size: 16px; }
    .hack p { margin: 4px 0; font-size: 14px; color: #48606b; }
  </style>
</head>
<body>
  <main>
    <h1>CadenceLens Behaviour Report: ${title}</h1>
    <p class="meta">Generated on device at ${generatedAt} · Peak: ${peakWindow} · Fragmented: ${fragWindow}</p>
    <section class="kpis">
      <div class="kpi"><span>Tracked Time</span><strong>${totalMin} min</strong></div>
      <div class="kpi"><span>Focus Score</span><strong>${report.focusScore} / 100</strong></div>
      <div class="kpi"><span>Switch Rate</span><strong>${report.switchesPerHour} / hr</strong></div>
      <div class="kpi"><span>Longest Block</span><strong>${longestMin} min (Idle: ${idleMin}m)</strong></div>
    </section>
    <h2>Time by Activity</h2>
    <table>
      <thead><tr><th>App</th><th>Category</th><th>Time</th><th>Share</th></tr></thead>
      <tbody>${appRows}</tbody>
    </table>
    <h2>Evidence-Tied Productivity Hacks (${hacks.length})</h2>
    ${hackItems}
  </main>
</body>
</html>`;
}

export function buildReportPdf(
  report: BehaviourReport,
  hacks: ProductivityHack[],
): Uint8Array {
  const lines: Array<{ text: string; bold?: boolean; size?: number }> = [
    { text: `CadenceLens Behaviour Report: ${report.sessionTitle}`, bold: true, size: 15 },
    { text: `Generated on device: ${report.generatedAtIso}`, size: 9 },
    {
      text: `Tracked: ${Math.round(report.totalTrackedSec / 60)} min | Focus Score: ${report.focusScore}/100 | Switches: ${report.switchesPerHour}/hr | Idle: ${Math.round(report.totalIdleSec / 60)} min`,
      size: 10,
    },
    { text: "Top Activities:", bold: true, size: 12 },
  ];

  for (const app of report.appBreakdown.slice(0, 6)) {
    lines.push({
      text: `- ${app.appName} (${app.appCategory}): ${Math.round(app.totalSec / 60)} min (${app.percentage.toFixed(1)}%)`,
      size: 10,
    });
  }

  lines.push({
    text: `Evidence-Tied Productivity Hacks (${hacks.length}):`,
    bold: true,
    size: 12,
  });

  hacks.slice(0, 8).forEach((h, idx) => {
    lines.push({
      text: `${idx + 1}. [${h.category.toUpperCase()}] ${h.title} (~${Math.round(h.estimatedMinutesSavedPerWeek)} min/wk)`,
      bold: true,
      size: 10,
    });
    for (const wrapped of wrapLine(`Observed: ${h.observedPattern}`, 86)) {
      lines.push({ text: `   ${wrapped}`, size: 9 });
    }
    for (const wrapped of wrapLine(`Try: ${h.suggestedFix}`, 86)) {
      lines.push({ text: `   ${wrapped}`, size: 9 });
    }
  });

  // Build PDF content stream on US Letter (612 x 792 pt)
  const commands: string[] = ["BT"];
  let y = 748;
  for (const line of lines) {
    if (y < 48) break;
    const font = line.bold ? "/F2" : "/F1";
    const size = line.size ?? 10;
    commands.push(`${font} ${size} Tf`);
    commands.push(`1 0 0 1 48 ${y} Tm`);
    commands.push(`(${sanitizePdfText(line.text)}) Tj`);
    y -= size + 5;
  }
  commands.push("ET");
  const contentStream = commands.join("\n");

  const objects: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n",
    `6 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }

  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  return new TextEncoder().encode(pdf);
}

export async function exportReportToTauri(
  format: "html" | "pdf",
  report: BehaviourReport,
  hacks: ProductivityHack[],
  invokeFn?: TauriInvokeFn,
): Promise<{ filename: string; path: string }> {
  const safeStem = report.sessionId
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 64) || "cadencelens-report";

  if (format === "html") {
    const filename = `${safeStem}.html`;
    const html = buildReportHtml(report, hacks);
    const path = await writeSafeExportFile(filename, html, invokeFn);
    return { filename, path };
  }

  const filename = `${safeStem}.pdf`;
  const bytes = buildReportPdf(report, hacks);
  const path = await writeSafeExportBytes(filename, bytes, invokeFn);
  return { filename, path };
}
