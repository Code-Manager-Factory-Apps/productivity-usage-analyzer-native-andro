import { describe, expect, it } from "vitest";
import {
  SAMPLE_BUILDER_SESSION,
  SAMPLE_SESSIONS,
  SAMPLE_WRITER_SESSION,
  analyzeSession,
  filterHacksByCategory,
  generateProductivityHacks,
  importActivityLog,
} from "../index";
import type { CaptureSession } from "../../types/domain";

describe("CadenceLens on-device analysis & hack engine", () => {
  it("produces complete BehaviourReports and >= 5 multi-category hacks for both built-in sample workdays", () => {
    expect(SAMPLE_SESSIONS).toHaveLength(2);

    for (const session of SAMPLE_SESSIONS) {
      const report = analyzeSession(session, "2026-11-20T12:00:00.000Z");

      expect(report.sessionId).toBe(session.id);
      expect(report.totalTrackedSec).toBeGreaterThan(0);
      expect(report.totalActiveSec).toBeGreaterThan(0);
      expect(report.totalIdleSec).toBeGreaterThan(0);
      expect(report.totalFocusSwitches).toBeGreaterThan(0);
      expect(report.switchesPerHour).toBeGreaterThan(0);
      expect(report.focusScore).toBeGreaterThanOrEqual(0);
      expect(report.focusScore).toBeLessThanOrEqual(100);

      expect(report.appBreakdown.length).toBeGreaterThanOrEqual(4);
      expect(report.hourlySwitches.length).toBeGreaterThanOrEqual(5);
      expect(report.longestFocusBlocks.length).toBeGreaterThanOrEqual(1);
      expect(report.peakProductiveWindow).not.toBeNull();
      expect(report.mostFragmentedWindow).not.toBeNull();
      expect(report.mostFragmentedWindow?.topAppPairs.length).toBeGreaterThanOrEqual(1);
      expect(report.idlePatterns.idleGapCount).toBeGreaterThanOrEqual(1);
      expect(report.cadenceByApp.length).toBeGreaterThanOrEqual(4);

      const hacks = generateProductivityHacks(report, session);
      expect(hacks.length).toBeGreaterThanOrEqual(5);

      const categories = new Set(hacks.map((h) => h.category));
      expect(categories.has("shortcut")).toBe(true);
      expect(categories.has("automation")).toBe(true);
      expect(categories.has("habit")).toBe(true);

      const uniqueIds = new Set(hacks.map((h) => h.id));
      expect(uniqueIds.size).toBe(hacks.length);

      for (const hack of hacks) {
        expect(hack.observedPattern.length).toBeGreaterThan(15);
        expect(hack.suggestedFix.length).toBeGreaterThan(15);
        expect(hack.estimatedMinutesSavedPerWeek).toBeGreaterThan(0);
        expect(hack.applied).toBe(false);
      }

      // Deterministic descending ranking by estimatedMinutesSavedPerWeek
      for (let i = 1; i < hacks.length; i++) {
        expect(hacks[i - 1].estimatedMinutesSavedPerWeek).toBeGreaterThanOrEqual(
          hacks[i].estimatedMinutesSavedPerWeek
        );
      }
    }
  });

  it("distinguishes the two sample workdays with distinct metrics and evidence", () => {
    const builderReport = analyzeSession(SAMPLE_BUILDER_SESSION);
    const writerReport = analyzeSession(SAMPLE_WRITER_SESSION);

    expect(builderReport.appBreakdown[0].appName).toBe("CodeForge IDE");
    expect(writerReport.appBreakdown[0].appName).toBe("TypeDraft Docs");
    expect(builderReport.peakProductiveWindow?.windowLabel).not.toBe(
      writerReport.peakProductiveWindow?.windowLabel
    );
    expect(builderReport.totalTrackedSec).not.toBe(writerReport.totalTrackedSec);
  });

  it("imports a CSV log, strips extraneous text columns, and measurably changes metrics & hacks", () => {
    const csv = [
      "timestampIso,durationSec,appName,appCategory,keystrokeCount,pointerEventCount,focusSwitchCount,isIdle,typedText,windowTitle,notes",
      "2026-11-21T08:00:00.000Z,1800,NoteVault,writing,1800,450,0,false,secret draft words,Private Doc Title,personal note",
      "2026-11-21T08:30:00.000Z,300,OrbitBrowser,browser,60,150,4,false,search query,Confidential URL,ignored",
      "2026-11-21T08:35:00.000Z,300,NoteVault,writing,280,110,4,false,more typed text,Private Doc Title,ignored",
      "2026-11-21T08:40:00.000Z,300,OrbitBrowser,browser,70,160,4,false,another query,Confidential URL,ignored",
      "2026-11-21T08:45:00.000Z,300,NoteVault,writing,290,120,4,false,even more text,Private Doc Title,ignored",
      "2026-11-21T08:50:00.000Z,300,RelayChat,communication,320,90,4,false,chat message,Direct Message,ignored",
      "2026-11-21T08:55:00.000Z,1200,Idle,other,0,0,0,true,,,",
    ].join("\n");

    const imported = importActivityLog(csv, {
      title: "Custom CSV Sprint",
      sessionId: "csv-sprint-1",
    });

    expect(imported.ok).toBe(true);
    if (!imported.ok) return;

    expect(imported.format).toBe("csv");
    expect(imported.strippedColumns).toEqual([
      "typedText",
      "windowTitle",
      "notes",
    ]);
    expect(imported.session.samples).toHaveLength(7);

    const serialized = JSON.stringify(imported.session);
    expect(serialized).not.toContain("secret draft words");
    expect(serialized).not.toContain("Private Doc Title");
    expect(serialized).not.toContain("Confidential URL");
    expect(serialized).not.toContain("typedText");

    const importedReport = analyzeSession(imported.session);
    const builderReport = analyzeSession(SAMPLE_BUILDER_SESSION);

    expect(importedReport.totalTrackedSec).toBe(4500);
    expect(importedReport.totalActiveSec).toBe(3300);
    expect(importedReport.totalIdleSec).toBe(1200);
    expect(importedReport.totalTrackedSec).not.toBe(builderReport.totalTrackedSec);
    expect(importedReport.switchesPerHour).not.toBe(builderReport.switchesPerHour);
    expect(importedReport.appBreakdown[0].appName).toBe("NoteVault");

    const importedHacks = generateProductivityHacks(importedReport, imported.session);
    expect(importedHacks.length).toBeGreaterThanOrEqual(4);
    expect(importedHacks.some((h) => h.observedPattern.includes("NoteVault"))).toBe(
      true
    );
  });

  it("imports a JSON log, strips extraneous text keys, and updates metrics", () => {
    const jsonPayload = JSON.stringify({
      title: "Imported JSON Session",
      samples: [
        {
          timestampIso: "2026-11-22T10:00:00.000Z",
          durationSec: 2400,
          appName: "VectorStudio",
          appCategory: "design",
          keystrokeCount: 400,
          pointerEventCount: 1800,
          focusSwitchCount: 1,
          isIdle: false,
          typedText: "should be stripped",
          clipboard: "secret token",
        },
        {
          timestampIso: "2026-11-22T10:40:00.000Z",
          durationSec: 600,
          appName: "MailPulse",
          appCategory: "communication",
          keystrokeCount: 650,
          pointerEventCount: 180,
          focusSwitchCount: 5,
          isIdle: false,
          windowTitle: "Inbox - Secret",
        },
      ],
    });

    const imported = importActivityLog(jsonPayload);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;

    expect(imported.format).toBe("json");
    expect(imported.strippedColumns).toEqual([
      "typedText",
      "clipboard",
      "windowTitle",
    ]);

    const serialized = JSON.stringify(imported.session);
    expect(serialized).not.toContain("should be stripped");
    expect(serialized).not.toContain("secret token");
    expect(serialized).not.toContain("Inbox - Secret");

    const report = analyzeSession(imported.session);
    expect(report.totalTrackedSec).toBe(3000);
    expect(report.appBreakdown[0].appName).toBe("VectorStudio");
  });

  it("fails cleanly on malformed CSV and JSON payloads", () => {
    const emptyRes = importActivityLog("   \n  ");
    expect(emptyRes.ok).toBe(false);

    const badJsonRes = importActivityLog("{not valid json");
    expect(badJsonRes.ok).toBe(false);

    const wrongShapeJson = importActivityLog(JSON.stringify({ hello: "world" }));
    expect(wrongShapeJson.ok).toBe(false);

    const missingCsvCol = importActivityLog("timestampIso,durationSec\n2026-11-22T10:00:00Z,60");
    expect(missingCsvCol.ok).toBe(false);

    const negativeDuration = importActivityLog(
      "timestampIso,durationSec,appName\n2026-11-22T10:00:00Z,-10,CodeForge IDE"
    );
    expect(negativeDuration.ok).toBe(false);

    const badTimestamp = importActivityLog(
      "timestampIso,durationSec,appName\nnot-a-date,120,CodeForge IDE"
    );
    expect(badTimestamp.ok).toBe(false);

    const unterminatedQuote = importActivityLog(
      'timestampIso,durationSec,appName\n2026-11-22T10:00:00Z,120,"CodeForge'
    );
    expect(unterminatedQuote.ok).toBe(false);
  });

  it("handles empty sessions, appliedHackIds, and category filtering cleanly", () => {
    const emptySession: CaptureSession = {
      ...SAMPLE_BUILDER_SESSION,
      id: "empty-session",
      samples: [],
    };
    const emptyReport = analyzeSession(emptySession);
    expect(emptyReport.totalTrackedSec).toBe(0);
    expect(emptyReport.focusScore).toBe(0);
    expect(emptyReport.peakProductiveWindow).toBeNull();
    expect(generateProductivityHacks(emptyReport, emptySession)).toEqual([]);

    const report = analyzeSession(SAMPLE_BUILDER_SESSION);
    const baselineHacks = generateProductivityHacks(report, SAMPLE_BUILDER_SESSION);
    const firstId = baselineHacks[0].id;

    const appliedHacks = generateProductivityHacks(report, {
      appliedHackIds: [firstId],
    });
    expect(appliedHacks[0].applied).toBe(true);
    expect(appliedHacks.slice(1).every((h) => !h.applied)).toBe(true);

    const shortcutsOnly = filterHacksByCategory(appliedHacks, "shortcut");
    expect(shortcutsOnly.length).toBeGreaterThanOrEqual(1);
    expect(shortcutsOnly.every((h) => h.category === "shortcut")).toBe(true);
  });
});
