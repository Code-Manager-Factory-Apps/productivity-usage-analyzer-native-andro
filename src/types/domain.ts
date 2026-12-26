/**
 * Canonical shared domain types for CadenceLens.
 *
 * Privacy invariant: Activity samples store ONLY numeric counts
 * (keystrokeCount, pointerEventCount, focusSwitchCount, durationSec).
 * Typed text, key characters, and screenshots are never represented or stored.
 */

export type PlatformKind =
  | "macos"
  | "windows"
  | "linux"
  | "android"
  | "ios"
  | "web";

export type CaptureMode = "system_wide" | "in_app_degraded" | "import_only";

export type AppCategory =
  | "coding"
  | "writing"
  | "communication"
  | "browser"
  | "design"
  | "media"
  | "system"
  | "other";

export type SessionState = "running" | "paused" | "stopped";

export type SessionSource =
  | "live"
  | "in_app"
  | "imported_csv"
  | "imported_json"
  | "sample";

export interface ConsentFlags {
  activeApp: boolean;
  /** Numeric typing cadence count only; never captures characters or text. */
  typingRate: boolean;
  /** Numeric pointer/touch event count only; never captures coordinates or screen content. */
  pointerActivity: boolean;
  idleGaps: boolean;
}

export interface PlatformCapabilities {
  platform: PlatformKind;
  captureMode: CaptureMode;
  supportsSystemWideActiveApp: boolean;
  supportsSystemWideTypingCount: boolean;
  supportsSystemWidePointerCount: boolean;
  supportsSystemWideIdle: boolean;
  permissionGranted: boolean;
  /** Plain-language explanation when OS sandboxing restricts system-wide capture. */
  degradationReason: string | null;
}

export interface ActivitySample {
  id: string;
  timestampIso: string;
  durationSec: number;
  appName: string;
  appCategory: AppCategory;
  /** Count-only aggregate of typing events; never stores characters or text. */
  keystrokeCount: number;
  /** Count-only aggregate of pointer/touch events. */
  pointerEventCount: number;
  focusSwitchCount: number;
  isIdle: boolean;
}

export interface CaptureSession {
  id: string;
  title: string;
  source: SessionSource;
  state: SessionState;
  startedAtIso: string;
  endedAtIso: string | null;
  platform: PlatformKind;
  captureMode: CaptureMode;
  consent: ConsentFlags;
  samples: ActivitySample[];
  appliedHackIds: string[];
}

export interface AppUsageSummary {
  appName: string;
  appCategory: AppCategory;
  totalSec: number;
  percentage: number;
  focusSwitchesIn: number;
}

export interface HourlySwitchMetric {
  hourLabel: string;
  hourIndex: number;
  switchCount: number;
  activeMinutes: number;
}

export interface FocusBlock {
  id: string;
  appName: string;
  appCategory: AppCategory;
  startIso: string;
  endIso: string;
  durationSec: number;
}

export interface AppPairPingPong {
  appA: string;
  appB: string;
  switchCount: number;
}

export interface TimeWindowSummary {
  windowLabel: string;
  startHour: number;
  endHour: number;
  switchesPerHour: number;
  activeMinutes: number;
  topAppPairs: AppPairPingPong[];
}

export interface IdlePatternSummary {
  totalIdleSec: number;
  idleGapCount: number;
  longestIdleSec: number;
  averageIdleSec: number;
}

export interface CadenceMetric {
  appName: string;
  appCategory: AppCategory;
  keysPerMinute: number;
  pointerEventsPerMinute: number;
  activeMinutes: number;
}

export interface BehaviourReport {
  sessionId: string;
  sessionTitle: string;
  generatedAtIso: string;
  totalTrackedSec: number;
  totalActiveSec: number;
  totalIdleSec: number;
  totalFocusSwitches: number;
  switchesPerHour: number;
  focusScore: number;
  appBreakdown: AppUsageSummary[];
  hourlySwitches: HourlySwitchMetric[];
  longestFocusBlocks: FocusBlock[];
  peakProductiveWindow: TimeWindowSummary | null;
  mostFragmentedWindow: TimeWindowSummary | null;
  idlePatterns: IdlePatternSummary;
  cadenceByApp: CadenceMetric[];
}

export type HackCategory = "shortcut" | "automation" | "habit";

export type HackConfidence = "high" | "medium" | "low";

export interface ProductivityHack {
  id: string;
  category: HackCategory;
  title: string;
  observedPattern: string;
  suggestedFix: string;
  estimatedMinutesSavedPerWeek: number;
  confidence: HackConfidence;
  relatedApps: string[];
  applied: boolean;
}

export type P2pSyncStatus =
  | "idle"
  | "advertising"
  | "connecting"
  | "synced"
  | "error";

export interface PairedDevice {
  deviceId: string;
  displayName: string;
  roomCode: string;
  pairedAtIso: string;
  lastSyncIso: string | null;
  platform: PlatformKind;
}

export interface PairingInvite {
  roomCode: string;
  saltHex: string;
  hostDeviceId: string;
  hostDisplayName: string;
  qrUri: string;
  expiresAtIso: string;
}

export interface SharedReportPacket {
  packetId: string;
  senderDeviceId: string;
  senderName: string;
  sharedAtIso: string;
  report: BehaviourReport;
  hacks: ProductivityHack[];
}
