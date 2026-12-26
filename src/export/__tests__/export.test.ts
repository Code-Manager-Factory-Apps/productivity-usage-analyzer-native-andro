import { describe, expect, it } from "vitest";
import { generateReportHtml } from "../reportExporter";
import { generateReportPdf } from "../pdfGenerator";
import type { BehaviourReport, ProductivityHack } from "../../types/domain";

const report: BehaviourReport = {
  sessionId: "s-1", sessionTitle: `Focus <day> & "review"`, generatedAtIso: "2026-12-26T10:00:00.000Z",
  totalTrackedSec: 7200, totalActiveSec: 6600, totalIdleSec: 600, totalFocusSwitches: 12, switchesPerHour: 6.5, focusScore: 82,
  appBreakdown: [{ appName: "Write <work>", appCategory: "writing", totalSec: 3600, percentage: 54.5, focusSwitchesIn: 4 }],
  hourlySwitches: [], longestFocusBlocks: [], peakProductiveWindow: null, mostFragmentedWindow: null,
  idlePatterns: { totalIdleSec: 600, idleGapCount: 1, longestIdleSec: 600, averageIdleSec: 600 }, cadenceByApp: [],
};
const hacks: ProductivityHack[] = [{ id: "h1", category: "shortcut", title: "Pin (draft) & editor", observedPattern: `Observed <pattern> & "detail"`, suggestedFix: "Use a split view", estimatedMinutesSavedPerWeek: 24, confidence: "high", relatedApps: [], applied: false }];

describe("offline report exporters", () => {
  it("escapes user content and includes session metrics and ranked hacks in HTML", () => {
    const html = generateReportHtml({ report, hacks });
    expect(html).toContain("Focus &lt;day&gt; &amp; &quot;review&quot;");
    expect(html).toContain("Write &lt;work&gt;");
    expect(html).toContain("Observed &lt;pattern&gt; &amp; &quot;detail&quot;");
    expect(html).toContain("Focus switches: 12");
    expect(html).toContain("24 min/week");
    expect(html).not.toContain("<day>");
  });

  it("creates a valid binary PDF 1.4 with session metrics and ranked hacks", () => {
    const bytes = generateReportPdf({ report, hacks });
    const pdf = new TextDecoder("latin1").decode(bytes);
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf).toContain("%%EOF");
    expect(pdf).toContain("Focus switches: 12");
    expect(pdf).toContain("Pin \\(draft\\) & editor");
    expect(pdf).toContain("24 min/week");
    const start = Number(pdf.match(/startxref\n(\d+)/)?.[1]);
    expect(pdf.slice(start)).toMatch(/^xref\n/);
  });
});
