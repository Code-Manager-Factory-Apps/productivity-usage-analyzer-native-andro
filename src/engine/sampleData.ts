import type { ActivitySample, CaptureSession } from "../types/domain";

function localIso(year: number, monthIndex: number, day: number, hour: number, minute: number): string {
  return new Date(year, monthIndex, day, hour, minute, 0, 0).toISOString();
}

function makeSample(
  id: string,
  hour: number,
  minute: number,
  durationSec: number,
  appName: string,
  appCategory: ActivitySample["appCategory"],
  keystrokeCount: number,
  pointerEventCount: number,
  focusSwitchCount: number,
  isIdle = false,
  day = 18
): ActivitySample {
  return {
    id,
    timestampIso: localIso(2026, 10, day, hour, minute),
    durationSec,
    appName,
    appCategory,
    keystrokeCount,
    pointerEventCount,
    focusSwitchCount,
    isIdle,
  };
}

/**
 * Sample Workday 1: Systems Builder Workday
 * Deep morning coding in CodeForge IDE + TermGrid, followed by a heavily
 * fragmented 14:00-16:00 window ping-ponging with OrbitBrowser & RelayChat.
 */
export const SAMPLE_BUILDER_SESSION: CaptureSession = {
  id: "sample-builder-workday",
  title: "Systems Builder Workday (Sample)",
  source: "sample",
  state: "stopped",
  startedAtIso: localIso(2026, 10, 18, 9, 0),
  endedAtIso: localIso(2026, 10, 18, 17, 15),
  platform: "macos",
  captureMode: "system_wide",
  consent: {
    activeApp: true,
    typingRate: true,
    pointerActivity: true,
    idleGaps: true,
  },
  appliedHackIds: [],
  samples: [
    // 09:00 - 10:10: 70m uninterrupted deep coding block
    makeSample("b-01", 9, 0, 2100, "CodeForge IDE", "coding", 2450, 920, 0),
    makeSample("b-02", 9, 35, 2100, "CodeForge IDE", "coding", 2600, 980, 0),
    // 10:10 - 10:55: TermGrid + CodeForge IDE
    makeSample("b-03", 10, 10, 900, "TermGrid", "system", 780, 120, 1),
    makeSample("b-04", 10, 25, 1800, "CodeForge IDE", "coding", 2100, 740, 1),
    // 10:55 - 11:45: Design review & MailPulse check
    makeSample("b-05", 10, 55, 1500, "VectorStudio", "design", 320, 1100, 2),
    makeSample("b-06", 11, 20, 600, "MailPulse", "communication", 420, 190, 2),
    makeSample("b-07", 11, 30, 900, "CodeForge IDE", "coding", 980, 390, 1),
    // 11:45 - 12:30: Lunch idle gap (45m)
    makeSample("b-08", 11, 45, 2700, "Idle", "other", 0, 0, 0, true),
    // 12:30 - 13:55: Steady build + docs lookup
    makeSample("b-09", 12, 30, 2400, "CodeForge IDE", "coding", 2700, 990, 1),
    makeSample("b-10", 13, 10, 1200, "OrbitBrowser", "browser", 240, 480, 2),
    makeSample("b-11", 13, 30, 1500, "CodeForge IDE", "coding", 1620, 620, 1),
    // 14:00 - 16:00: Fragmented afternoon ping-pong (CodeForge IDE <-> OrbitBrowser + RelayChat)
    makeSample("b-12", 14, 0, 360, "CodeForge IDE", "coding", 380, 160, 2),
    makeSample("b-13", 14, 6, 300, "OrbitBrowser", "browser", 90, 170, 3),
    makeSample("b-14", 14, 11, 240, "CodeForge IDE", "coding", 250, 110, 3),
    makeSample("b-15", 14, 15, 240, "RelayChat", "communication", 260, 80, 3),
    makeSample("b-16", 14, 19, 300, "OrbitBrowser", "browser", 80, 160, 3),
    makeSample("b-17", 14, 24, 360, "CodeForge IDE", "coding", 390, 170, 3),
    makeSample("b-18", 14, 30, 240, "OrbitBrowser", "browser", 60, 140, 3),
    makeSample("b-19", 14, 34, 300, "RelayChat", "communication", 310, 95, 2),
    makeSample("b-20", 14, 39, 420, "CodeForge IDE", "coding", 440, 195, 3),
    makeSample("b-21", 14, 46, 300, "OrbitBrowser", "browser", 75, 150, 3),
    makeSample("b-22", 14, 51, 360, "CodeForge IDE", "coding", 360, 155, 2),
    makeSample("b-23", 15, 0, 300, "OrbitBrowser", "browser", 85, 145, 3),
    makeSample("b-24", 15, 5, 360, "CodeForge IDE", "coding", 370, 165, 3),
    makeSample("b-25", 15, 11, 240, "RelayChat", "communication", 290, 90, 2),
    makeSample("b-26", 15, 15, 360, "OrbitBrowser", "browser", 95, 160, 3),
    makeSample("b-27", 15, 21, 420, "CodeForge IDE", "coding", 450, 185, 3),
    makeSample("b-28", 15, 28, 300, "MailPulse", "communication", 260, 110, 2),
    makeSample("b-29", 15, 33, 600, "TermGrid", "system", 540, 95, 2),
    // 16:00 - 17:15: Wrap-up
    makeSample("b-30", 16, 0, 1800, "CodeForge IDE", "coding", 1900, 680, 1),
    makeSample("b-31", 16, 30, 900, "RelayChat", "communication", 720, 210, 1),
    makeSample("b-32", 16, 45, 900, "MailPulse", "communication", 680, 220, 1),
  ],
};

/**
 * Sample Workday 2: Research & Spec Writing Sprint
 * Distinct app mix (TypeDraft Docs, NoteVault, OrbitBrowser, BoardCanvas),
 * peak writing window at 10:00-12:00, and fragmented comms/research at 15:00-17:00.
 */
export const SAMPLE_WRITER_SESSION: CaptureSession = {
  id: "sample-writer-sprint",
  title: "Research & Spec Writing Sprint (Sample)",
  source: "sample",
  state: "stopped",
  startedAtIso: localIso(2026, 10, 19, 9, 30),
  endedAtIso: localIso(2026, 10, 19, 17, 10),
  platform: "windows",
  captureMode: "system_wide",
  consent: {
    activeApp: true,
    typingRate: true,
    pointerActivity: true,
    idleGaps: true,
  },
  appliedHackIds: [],
  samples: [
    // 09:30 - 10:00: Morning inbox & planning
    makeSample("w-01", 9, 30, 900, "MailPulse", "communication", 820, 240, 1, false, 19),
    makeSample("w-02", 9, 45, 900, "NoteVault", "writing", 760, 260, 1, false, 19),
    // 10:00 - 12:00: Peak deep writing window
    makeSample("w-03", 10, 0, 2400, "TypeDraft Docs", "writing", 2680, 820, 0, false, 19),
    makeSample("w-04", 10, 40, 1800, "TypeDraft Docs", "writing", 2040, 620, 0, false, 19),
    makeSample("w-05", 11, 10, 1200, "NoteVault", "writing", 1180, 390, 1, false, 19),
    makeSample("w-06", 11, 30, 1500, "TypeDraft Docs", "writing", 1650, 510, 1, false, 19),
    // 12:00 - 12:35: Midday idle break (35m)
    makeSample("w-07", 12, 0, 2100, "Idle", "other", 0, 0, 0, true, 19),
    // 12:35 - 14:30: Diagramming & structured research
    makeSample("w-08", 12, 35, 1800, "BoardCanvas", "design", 290, 1340, 1, false, 19),
    makeSample("w-09", 13, 5, 1500, "OrbitBrowser", "browser", 310, 580, 2, false, 19),
    makeSample("w-10", 13, 30, 1800, "TypeDraft Docs", "writing", 1920, 590, 1, false, 19),
    // 15:00 - 16:45: Fragmented review & citation loop
    makeSample("w-11", 15, 0, 300, "TypeDraft Docs", "writing", 310, 120, 2, false, 19),
    makeSample("w-12", 15, 5, 240, "OrbitBrowser", "browser", 75, 140, 3, false, 19),
    makeSample("w-13", 15, 9, 300, "TypeDraft Docs", "writing", 330, 135, 3, false, 19),
    makeSample("w-14", 15, 14, 240, "RelayChat", "communication", 280, 85, 3, false, 19),
    makeSample("w-15", 15, 18, 240, "OrbitBrowser", "browser", 70, 135, 3, false, 19),
    makeSample("w-16", 15, 22, 300, "TypeDraft Docs", "writing", 320, 125, 3, false, 19),
    makeSample("w-17", 15, 27, 240, "MailPulse", "communication", 250, 95, 2, false, 19),
    makeSample("w-18", 15, 31, 300, "OrbitBrowser", "browser", 80, 145, 3, false, 19),
    makeSample("w-19", 15, 36, 360, "TypeDraft Docs", "writing", 390, 150, 3, false, 19),
    makeSample("w-20", 15, 42, 240, "RelayChat", "communication", 260, 90, 2, false, 19),
    makeSample("w-21", 16, 0, 300, "OrbitBrowser", "browser", 90, 155, 3, false, 19),
    makeSample("w-22", 16, 5, 360, "TypeDraft Docs", "writing", 370, 140, 3, false, 19),
    makeSample("w-23", 16, 11, 240, "MailPulse", "communication", 240, 90, 2, false, 19),
    makeSample("w-24", 16, 15, 900, "NoteVault", "writing", 840, 280, 1, false, 19),
    makeSample("w-25", 16, 30, 1200, "RelayChat", "communication", 1050, 310, 2, false, 19),
  ],
};

export const SAMPLE_SESSIONS: readonly CaptureSession[] = [
  SAMPLE_BUILDER_SESSION,
  SAMPLE_WRITER_SESSION,
];
