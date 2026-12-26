import type {
  BehaviourReport,
  CaptureSession,
  HackCategory,
  HackConfidence,
  ProductivityHack,
} from "../types/domain";

const CONFIDENCE_RANK: Record<HackConfidence, number> = {
  high: 3,
  medium: 2,
  low: 1,
};

const WORKDAYS_PER_WEEK = 5;

function scaleWeeklyMinutes(sessionActiveSec: number, dailyMinutesSaved: number): number {
  // Scale modestly based on how much of a 6h workday the session represents,
  // capped so short logs still produce realistic weekly estimates.
  const sessionHours = Math.max(1, sessionActiveSec / 3600);
  const normalization = Math.min(1.5, Math.max(0.6, 6 / sessionHours));
  return Math.max(5, Math.round(dailyMinutesSaved * WORKDAYS_PER_WEEK * normalization));
}

function formatDurationMinutes(sec: number): string {
  const mins = Math.round(sec / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  }
  return `${mins}m`;
}

interface HackDetectorContext {
  report: BehaviourReport;
  appliedIds: ReadonlySet<string>;
}

type HackDetector = (ctx: HackDetectorContext) => ProductivityHack | null;

/**
 * 1. Shortcut: Split-screen / workspace pin for top ping-ponging app pair.
 */
const detectPingPongSplitScreen: HackDetector = ({ report, appliedIds }) => {
  const frag = report.mostFragmentedWindow;
  if (!frag || frag.topAppPairs.length === 0) return null;

  const topPair = frag.topAppPairs[0];
  if (topPair.switchCount < 4) return null;

  const id = "hack-shortcut-split-screen-pair";
  // ~14 seconds of re-orientation + window-switch overhead per ping-pong switch
  const dailySavedMin = (topPair.switchCount * 14) / 60;
  const estimatedMinutesSavedPerWeek = scaleWeeklyMinutes(
    report.totalActiveSec,
    dailySavedMin
  );

  return {
    id,
    category: "shortcut",
    title: `Tile ${topPair.appA} & ${topPair.appB} side-by-side`,
    observedPattern: `You switched ${topPair.switchCount}× between ${topPair.appA} and ${topPair.appB} during ${frag.windowLabel} (${frag.switchesPerHour} switches/hr overall in that window).`,
    suggestedFix: `Pin ${topPair.appA} and ${topPair.appB} in a 50/50 split-screen workspace and use a single window-snap shortcut instead of full-screen switching.`,
    estimatedMinutesSavedPerWeek,
    confidence: topPair.switchCount >= 8 ? "high" : "medium",
    relatedApps: [topPair.appA, topPair.appB],
    applied: appliedIds.has(id),
  };
};

/**
 * 2. Shortcut: Command palette / keyboard navigation for pointer-heavy keyboard apps.
 */
const detectPointerHeavyKeyboardApp: HackDetector = ({ report, appliedIds }) => {
  const candidates = report.cadenceByApp.filter(
    (c) =>
      (c.appCategory === "coding" || c.appCategory === "writing") &&
      c.activeMinutes >= 15 &&
      c.pointerEventsPerMinute >= 16 &&
      (c.keysPerMinute === 0 || c.pointerEventsPerMinute >= c.keysPerMinute * 0.35)
  );

  if (candidates.length === 0) return null;

  const target = [...candidates].sort(
    (a, b) =>
      b.pointerEventsPerMinute * b.activeMinutes -
      a.pointerEventsPerMinute * a.activeMinutes
  )[0];

  const id = "hack-shortcut-keyboard-nav";
  const dailySavedMin = Math.max(4, target.activeMinutes * 0.08);
  const estimatedMinutesSavedPerWeek = scaleWeeklyMinutes(
    report.totalActiveSec,
    dailySavedMin
  );

  return {
    id,
    category: "shortcut",
    title: `Replace pointer trips in ${target.appName} with command palette`,
    observedPattern: `In ${target.appName} (${target.activeMinutes}m active), you averaged ${target.pointerEventsPerMinute} pointer events/min alongside ${target.keysPerMinute} keys/min.`,
    suggestedFix: `Bind and use the in-app Command Palette (Ctrl/Cmd+Shift+P or Ctrl/Cmd+K) and file-jump shortcuts to keep hands on the home row.`,
    estimatedMinutesSavedPerWeek,
    confidence: target.pointerEventsPerMinute >= 24 ? "high" : "medium",
    relatedApps: [target.appName],
    applied: appliedIds.has(id),
  };
};

/**
 * 3. Shortcut: Browser tab & context-switch damping.
 */
const detectBrowserSwitchDamping: HackDetector = ({ report, appliedIds }) => {
  const browserApps = report.appBreakdown.filter(
    (a) => a.appCategory === "browser" && a.focusSwitchesIn >= 5
  );
  if (browserApps.length === 0) return null;

  const topBrowser = browserApps[0];
  const id = "hack-shortcut-browser-tabs";
  const dailySavedMin = (topBrowser.focusSwitchesIn * 12) / 60;
  const estimatedMinutesSavedPerWeek = scaleWeeklyMinutes(
    report.totalActiveSec,
    dailySavedMin
  );

  return {
    id,
    category: "shortcut",
    title: `Use tab search & pinned work profiles in ${topBrowser.appName}`,
    observedPattern: `${topBrowser.appName} accounted for ${topBrowser.focusSwitchesIn} focus switches (${topBrowser.percentage}% of active time, ${formatDurationMinutes(topBrowser.totalSec)} total).`,
    suggestedFix: `Separate reference tabs into a dedicated work window, pin top 3 docs, and jump via tab-search shortcut (Ctrl/Cmd+Shift+A) instead of cycling windows.`,
    estimatedMinutesSavedPerWeek,
    confidence: topBrowser.focusSwitchesIn >= 10 ? "high" : "medium",
    relatedApps: [topBrowser.appName],
    applied: appliedIds.has(id),
  };
};

/**
 * 4. Automation: One-click workspace launcher / macro for recurring multi-app stack.
 */
const detectWorkflowMacroAutomation: HackDetector = ({ report, appliedIds }) => {
  const activeApps = report.appBreakdown.filter((a) => a.totalSec >= 300);
  if (activeApps.length < 3 || report.totalFocusSwitches < 14) return null;

  const topThree = activeApps.slice(0, 3);
  const id = "hack-automation-workspace-macro";
  const dailySavedMin = Math.max(5, report.totalFocusSwitches * 0.18);
  const estimatedMinutesSavedPerWeek = scaleWeeklyMinutes(
    report.totalActiveSec,
    dailySavedMin
  );

  return {
    id,
    category: "automation",
    title: `Automate workspace layout for ${topThree[0].appName} + ${topThree[1].appName}`,
    observedPattern: `Your session spanned ${activeApps.length} primary apps with ${report.totalFocusSwitches} total context switches (${report.switchesPerHour}/hr), led by ${topThree.map((a) => a.appName).join(", ")}.`,
    suggestedFix: `Create an OS shortcut/launcher script that opens ${topThree.map((a) => a.appName).join(", ")} in pre-assigned window positions with a single hotkey.`,
    estimatedMinutesSavedPerWeek,
    confidence: report.totalFocusSwitches >= 25 ? "high" : "medium",
    relatedApps: topThree.map((a) => a.appName),
    applied: appliedIds.has(id),
  };
};

/**
 * 5. Automation: Auto-DND & notification silencing during peak productive hours.
 */
const detectPeakFocusAutoDnd: HackDetector = ({ report, appliedIds }) => {
  const commApps = report.appBreakdown.filter(
    (a) => a.appCategory === "communication" && a.focusSwitchesIn >= 3
  );
  if (commApps.length === 0 || !report.peakProductiveWindow) return null;

  const totalCommSwitches = commApps.reduce((sum, a) => sum + a.focusSwitchesIn, 0);
  const peak = report.peakProductiveWindow;
  const id = "hack-automation-peak-dnd";
  // Each unscheduled comms interruption costs ~45s of recovery overhead
  const dailySavedMin = (totalCommSwitches * 45) / 60;
  const estimatedMinutesSavedPerWeek = scaleWeeklyMinutes(
    report.totalActiveSec,
    dailySavedMin
  );

  return {
    id,
    category: "automation",
    title: `Schedule automatic Do Not Disturb for ${peak.windowLabel}`,
    observedPattern: `Your peak productive window was ${peak.windowLabel} (${peak.activeMinutes}m active), while ${commApps.map((a) => a.appName).join(" & ")} triggered ${totalCommSwitches} focus switches.`,
    suggestedFix: `Set an OS Focus/DND schedule from ${peak.windowLabel} that mutes badges and popups from ${commApps.map((a) => a.appName).join(", ")} automatically.`,
    estimatedMinutesSavedPerWeek,
    confidence: totalCommSwitches >= 6 ? "high" : "medium",
    relatedApps: commApps.map((a) => a.appName),
    applied: appliedIds.has(id),
  };
};

/**
 * 6. Automation: Text-expansion / template snippets for high-cadence writing & comms.
 */
const detectTextExpansionAutomation: HackDetector = ({ report, appliedIds }) => {
  const typingApps = report.cadenceByApp.filter(
    (c) =>
      (c.appCategory === "writing" || c.appCategory === "communication") &&
      c.keysPerMinute >= 35 &&
      c.activeMinutes >= 15
  );
  if (typingApps.length === 0) return null;

  const topTyping = [...typingApps].sort(
    (a, b) => b.keysPerMinute * b.activeMinutes - a.keysPerMinute * a.activeMinutes
  )[0];

  const id = "hack-automation-text-snippets";
  const dailySavedMin = Math.max(4, topTyping.activeMinutes * 0.1);
  const estimatedMinutesSavedPerWeek = scaleWeeklyMinutes(
    report.totalActiveSec,
    dailySavedMin
  );

  return {
    id,
    category: "automation",
    title: `Add text-expansion snippets for ${topTyping.appName}`,
    observedPattern: `You typed at ${topTyping.keysPerMinute} keys/min across ${topTyping.activeMinutes}m in ${topTyping.appName}.`,
    suggestedFix: `Automate recurring greetings, status templates, and links using an offline snippet expander or built-in OS text replacements.`,
    estimatedMinutesSavedPerWeek,
    confidence: topTyping.keysPerMinute >= 50 ? "high" : "medium",
    relatedApps: [topTyping.appName],
    applied: appliedIds.has(id),
  };
};

/**
 * 7. Habit: Reschedule shallow/async work into fragmented window & protect peak hours.
 */
const detectFragmentedWindowRescheduling: HackDetector = ({ report, appliedIds }) => {
  const frag = report.mostFragmentedWindow;
  const peak = report.peakProductiveWindow;
  if (!frag || !peak) return null;
  if (frag.switchesPerHour < 12) return null;
  if (frag.windowLabel === peak.windowLabel && frag.switchesPerHour < 18) return null;

  const id = "hack-habit-protect-peak-window";
  const dailySavedMin = Math.max(6, (frag.switchesPerHour - 8) * 0.6);
  const estimatedMinutesSavedPerWeek = scaleWeeklyMinutes(
    report.totalActiveSec,
    dailySavedMin
  );

  return {
    id,
    category: "habit",
    title: `Move admin & triage to ${frag.windowLabel}; protect ${peak.windowLabel}`,
    observedPattern: `Fragmentation peaked at ${frag.switchesPerHour} switches/hr during ${frag.windowLabel}, whereas ${peak.windowLabel} sustained ${peak.activeMinutes}m active work at ${peak.switchesPerHour} switches/hr.`,
    suggestedFix: `Block ${peak.windowLabel} on your calendar for single-app deep work and defer inbox/chat triage to ${frag.windowLabel}.`,
    estimatedMinutesSavedPerWeek,
    confidence: frag.switchesPerHour >= 18 ? "high" : "medium",
    relatedApps: frag.topAppPairs.flatMap((p) => [p.appA, p.appB]).slice(0, 3),
    applied: appliedIds.has(id),
  };
};

/**
 * 8. Habit: Batch reactive communication micro-checks into scheduled blocks.
 */
const detectCommunicationBatching: HackDetector = ({ report, appliedIds }) => {
  const commApps = report.appBreakdown.filter(
    (a) => a.appCategory === "communication" && a.focusSwitchesIn >= 4
  );
  if (commApps.length === 0) return null;

  const totalCommSec = commApps.reduce((sum, a) => sum + a.totalSec, 0);
  const totalCommSwitches = commApps.reduce((sum, a) => sum + a.focusSwitchesIn, 0);
  const avgVisitSec = totalCommSwitches > 0 ? totalCommSec / totalCommSwitches : 0;

  // Trigger if visits are frequent micro-checks (< 8 min average) or >= 6 switches
  if (avgVisitSec > 480 && totalCommSwitches < 6) return null;

  const id = "hack-habit-batch-comms";
  const dailySavedMin = Math.max(5, totalCommSwitches * 0.9);
  const estimatedMinutesSavedPerWeek = scaleWeeklyMinutes(
    report.totalActiveSec,
    dailySavedMin
  );

  return {
    id,
    category: "habit",
    title: `Batch ${commApps.map((a) => a.appName).join(" & ")} into 3 daily check-ins`,
    observedPattern: `You entered ${commApps.map((a) => a.appName).join(" / ")} ${totalCommSwitches} times with an average stay of ${formatDurationMinutes(avgVisitSec)} (${formatDurationMinutes(totalCommSec)} total).`,
    suggestedFix: `Close persistent chat/mail tabs between tasks and process all threads in three 15-minute batches (morning, midday, late afternoon).`,
    estimatedMinutesSavedPerWeek,
    confidence: totalCommSwitches >= 7 ? "high" : "medium",
    relatedApps: commApps.map((a) => a.appName),
    applied: appliedIds.has(id),
  };
};

/**
 * 9. Habit: Structured micro-breaks for long unbroken marathons or long idle drift.
 */
const detectRecoveryBreakCadence: HackDetector = ({ report, appliedIds }) => {
  const longestBlock = report.longestFocusBlocks[0];
  const { idleGapCount, longestIdleSec, totalIdleSec } = report.idlePatterns;
  const idleRatio =
    report.totalTrackedSec > 0 ? totalIdleSec / report.totalTrackedSec : 0;

  const hasMarathon = longestBlock && longestBlock.durationSec >= 3300 && idleGapCount <= 2;
  const hasLongDrift = longestIdleSec >= 1800 || idleRatio >= 0.22;

  if (!hasMarathon && !hasLongDrift) return null;

  const id = "hack-habit-recovery-breaks";
  const dailySavedMin = hasMarathon ? 8 : 10;
  const estimatedMinutesSavedPerWeek = scaleWeeklyMinutes(
    report.totalActiveSec,
    dailySavedMin
  );

  const observedPattern = hasMarathon
    ? `Your longest uninterrupted block in ${longestBlock.appName} ran ${formatDurationMinutes(longestBlock.durationSec)} with only ${idleGapCount} idle break(s) recorded.`
    : `Idle gaps totaled ${formatDurationMinutes(totalIdleSec)} across ${idleGapCount} gap(s), with a longest gap of ${formatDurationMinutes(longestIdleSec)}.`;

  return {
    id,
    category: "habit",
    title: hasMarathon
      ? `Add 8-minute recovery breaks after 50-minute sprints`
      : `Replace long unplanned idle drift with timed 10-minute resets`,
    observedPattern,
    suggestedFix: `Run a 50/10 cadence timer: step away from the screen for 8–10 minutes on schedule so focus stays sharp without fatigue drift.`,
    estimatedMinutesSavedPerWeek,
    confidence: "medium",
    relatedApps: longestBlock ? [longestBlock.appName] : [],
    applied: appliedIds.has(id),
  };
};

const ALL_DETECTORS: readonly HackDetector[] = [
  detectPingPongSplitScreen,
  detectPointerHeavyKeyboardApp,
  detectBrowserSwitchDamping,
  detectWorkflowMacroAutomation,
  detectPeakFocusAutoDnd,
  detectTextExpansionAutomation,
  detectFragmentedWindowRescheduling,
  detectCommunicationBatching,
  detectRecoveryBreakCadence,
];

function sortHacks(hacks: ProductivityHack[]): ProductivityHack[] {
  return [...hacks].sort(
    (a, b) =>
      b.estimatedMinutesSavedPerWeek - a.estimatedMinutesSavedPerWeek ||
      CONFIDENCE_RANK[b.confidence] - CONFIDENCE_RANK[a.confidence] ||
      a.id.localeCompare(b.id)
  );
}

/**
 * Generates a deterministic, ranked list of evidence-tied productivity hacks
 * spanning shortcut, automation, and habit categories.
 */
export function generateProductivityHacks(
  report: BehaviourReport,
  session?: Pick<CaptureSession, "appliedHackIds">
): ProductivityHack[] {
  if (report.totalActiveSec <= 0) {
    return [];
  }

  const appliedIds = new Set<string>(session?.appliedHackIds ?? []);
  const hacks: ProductivityHack[] = [];

  for (const detector of ALL_DETECTORS) {
    const hack = detector({ report, appliedIds });
    if (hack) {
      hacks.push(hack);
    }
  }

  return sortHacks(hacks);
}

/**
 * Filters hacks by category while preserving deterministic ranking.
 */
export function filterHacksByCategory(
  hacks: readonly ProductivityHack[],
  category: HackCategory | "all"
): ProductivityHack[] {
  if (category === "all") return [...hacks];
  return hacks.filter((h) => h.category === category);
}
