import type {
  ActivitySample,
  AppCategory,
  AppPairPingPong,
  AppUsageSummary,
  BehaviourReport,
  CadenceMetric,
  CaptureSession,
  FocusBlock,
  HourlySwitchMetric,
  IdlePatternSummary,
  TimeWindowSummary,
} from "../types/domain";

const PRODUCTIVE_CATEGORIES: ReadonlySet<AppCategory> = new Set([
  "coding",
  "writing",
  "design",
]);

const MAX_CONTIGUOUS_GAP_SEC = 120;
const MIN_FOCUS_BLOCK_SEC = 60;
const MAX_FOCUS_BLOCKS = 5;

function roundTo(value: number, decimals = 1): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function formatHourLabel(hourIndex: number): string {
  const normalized = ((hourIndex % 24) + 24) % 24;
  return `${String(normalized).padStart(2, "0")}:00`;
}

function formatWindowLabel(startHour: number, endHour: number): string {
  return `${formatHourLabel(startHour)}–${formatHourLabel(endHour)}`;
}

function makePairKey(appA: string, appB: string): [string, string, string] {
  const [first, second] = appA <= appB ? [appA, appB] : [appB, appA];
  return [first, second, `${first}\u0000${second}`];
}

function sortSamplesChronologically(
  samples: readonly ActivitySample[]
): ActivitySample[] {
  return [...samples].sort(
    (a, b) => Date.parse(a.timestampIso) - Date.parse(b.timestampIso)
  );
}

interface AppAccumulator {
  appName: string;
  appCategory: AppCategory;
  totalSec: number;
  activeSec: number;
  focusSwitchesIn: number;
  keystrokeCount: number;
  pointerEventCount: number;
}

interface HourAccumulator {
  hourIndex: number;
  switchCount: number;
  activeSec: number;
  productiveSec: number;
  pairCounts: Map<string, { appA: string; appB: string; switchCount: number }>;
}

function getOrCreateHour(
  map: Map<number, HourAccumulator>,
  hourIndex: number
): HourAccumulator {
  let entry = map.get(hourIndex);
  if (!entry) {
    entry = {
      hourIndex,
      switchCount: 0,
      activeSec: 0,
      productiveSec: 0,
      pairCounts: new Map(),
    };
    map.set(hourIndex, entry);
  }
  return entry;
}

function buildFocusBlocks(sortedSamples: readonly ActivitySample[]): FocusBlock[] {
  const blocks: FocusBlock[] = [];
  let current: {
    id: string;
    appName: string;
    appCategory: AppCategory;
    startMs: number;
    endMs: number;
    durationSec: number;
  } | null = null;

  for (const sample of sortedSamples) {
    if (sample.isIdle || sample.durationSec <= 0) {
      if (current && current.durationSec >= MIN_FOCUS_BLOCK_SEC) {
        blocks.push({
          id: current.id,
          appName: current.appName,
          appCategory: current.appCategory,
          startIso: new Date(current.startMs).toISOString(),
          endIso: new Date(current.endMs).toISOString(),
          durationSec: current.durationSec,
        });
      }
      current = null;
      continue;
    }

    const startMs = Date.parse(sample.timestampIso);
    const endMs = startMs + sample.durationSec * 1000;

    const canExtend =
      current !== null &&
      current.appName === sample.appName &&
      sample.focusSwitchCount === 0 &&
      startMs - current.endMs <= MAX_CONTIGUOUS_GAP_SEC * 1000;

    if (canExtend && current !== null) {
      current.endMs = Math.max(current.endMs, endMs);
      current.durationSec += sample.durationSec;
    } else {
      if (current && current.durationSec >= MIN_FOCUS_BLOCK_SEC) {
        blocks.push({
          id: current.id,
          appName: current.appName,
          appCategory: current.appCategory,
          startIso: new Date(current.startMs).toISOString(),
          endIso: new Date(current.endMs).toISOString(),
          durationSec: current.durationSec,
        });
      }
      current = {
        id: `block-${sample.id}`,
        appName: sample.appName,
        appCategory: sample.appCategory,
        startMs,
        endMs,
        durationSec: sample.durationSec,
      };
    }
  }

  if (current && current.durationSec >= MIN_FOCUS_BLOCK_SEC) {
    blocks.push({
      id: current.id,
      appName: current.appName,
      appCategory: current.appCategory,
      startIso: new Date(current.startMs).toISOString(),
      endIso: new Date(current.endMs).toISOString(),
      durationSec: current.durationSec,
    });
  }

  return blocks
    .sort((a, b) => b.durationSec - a.durationSec || a.startIso.localeCompare(b.startIso))
    .slice(0, MAX_FOCUS_BLOCKS);
}

function buildWindowSummaries(
  hourMap: Map<number, HourAccumulator>
): {
  peakProductiveWindow: TimeWindowSummary | null;
  mostFragmentedWindow: TimeWindowSummary | null;
} {
  const hours = [...hourMap.keys()].sort((a, b) => a - b);
  if (hours.length === 0) {
    return { peakProductiveWindow: null, mostFragmentedWindow: null };
  }

  const minHour = hours[0];
  const maxHour = hours[hours.length - 1];
  const candidates: Array<{
    summary: TimeWindowSummary;
    productiveScore: number;
    fragmentationScore: number;
  }> = [];

  // Evaluate 2-hour sliding windows across the active span (or 1-hour if span is single hour).
  const stepEnd = maxHour > minHour ? maxHour - 1 : minHour;
  for (let start = minHour; start <= stepEnd; start++) {
    const end = maxHour > minHour ? start + 2 : start + 1;
    let totalSwitches = 0;
    let totalActiveSec = 0;
    let totalProductiveSec = 0;
    const mergedPairs = new Map<string, AppPairPingPong>();

    for (let h = start; h < end; h++) {
      const acc = hourMap.get(h);
      if (!acc) continue;
      totalSwitches += acc.switchCount;
      totalActiveSec += acc.activeSec;
      totalProductiveSec += acc.productiveSec;
      for (const [key, pair] of acc.pairCounts.entries()) {
        const existing = mergedPairs.get(key);
        if (existing) {
          existing.switchCount += pair.switchCount;
        } else {
          mergedPairs.set(key, { ...pair });
        }
      }
    }

    if (totalActiveSec <= 0 && totalSwitches <= 0) {
      continue;
    }

    const spanHours = end - start;
    const switchesPerHour = roundTo(totalSwitches / spanHours, 1);
    const activeMinutes = roundTo(totalActiveSec / 60, 1);
    const topAppPairs = [...mergedPairs.values()]
      .sort((a, b) => b.switchCount - a.switchCount || a.appA.localeCompare(b.appA))
      .slice(0, 3);

    const summary: TimeWindowSummary = {
      windowLabel: formatWindowLabel(start, end),
      startHour: start,
      endHour: end,
      switchesPerHour,
      activeMinutes,
      topAppPairs,
    };

    // Peak productive window rewards productive active minutes while penalizing excessive switching.
    const productiveMinutes = totalProductiveSec / 60;
    const productiveScore =
      productiveMinutes * 1.5 + activeMinutes * 0.5 - switchesPerHour * 1.2;

    // Fragmented window rewards high switch rate and ping-pong pairs.
    const topPairBonus = topAppPairs[0] ? topAppPairs[0].switchCount * 1.5 : 0;
    const fragmentationScore = switchesPerHour * 2 + totalSwitches + topPairBonus;

    candidates.push({ summary, productiveScore, fragmentationScore });
  }

  if (candidates.length === 0) {
    return { peakProductiveWindow: null, mostFragmentedWindow: null };
  }

  const peak = [...candidates].sort(
    (a, b) =>
      b.productiveScore - a.productiveScore ||
      a.summary.startHour - b.summary.startHour
  )[0].summary;

  const fragmented = [...candidates].sort(
    (a, b) =>
      b.fragmentationScore - a.fragmentationScore ||
      a.summary.startHour - b.summary.startHour
  )[0].summary;

  return {
    peakProductiveWindow: peak,
    mostFragmentedWindow: fragmented,
  };
}

function computeFocusScore(params: {
  totalTrackedSec: number;
  totalActiveSec: number;
  switchesPerHour: number;
  longestBlockSec: number;
}): number {
  const { totalTrackedSec, totalActiveSec, switchesPerHour, longestBlockSec } = params;
  if (totalTrackedSec <= 0 || totalActiveSec <= 0) {
    return 0;
  }

  const activeRatio = Math.min(1, totalActiveSec / totalTrackedSec);
  const longestMinutes = longestBlockSec / 60;

  // Base 50 points from active engagement + up to 35 from deep focus block length - switch penalty.
  const engagementComponent = activeRatio * 45;
  const deepBlockComponent = Math.min(35, (longestMinutes / 60) * 28);
  const lowSwitchBonus = Math.max(0, 20 - Math.max(0, switchesPerHour - 4) * 0.85);
  const excessiveSwitchPenalty = Math.max(0, switchesPerHour - 25) * 0.6;

  const raw = engagementComponent + deepBlockComponent + lowSwitchBonus - excessiveSwitchPenalty;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

/**
 * Analyzes a CaptureSession completely offline and returns a BehaviourReport.
 */
export function analyzeSession(
  session: CaptureSession,
  generatedAtIso = new Date().toISOString()
): BehaviourReport {
  const sorted = sortSamplesChronologically(session.samples);

  if (sorted.length === 0) {
    return {
      sessionId: session.id,
      sessionTitle: session.title,
      generatedAtIso,
      totalTrackedSec: 0,
      totalActiveSec: 0,
      totalIdleSec: 0,
      totalFocusSwitches: 0,
      switchesPerHour: 0,
      focusScore: 0,
      appBreakdown: [],
      hourlySwitches: [],
      longestFocusBlocks: [],
      peakProductiveWindow: null,
      mostFragmentedWindow: null,
      idlePatterns: {
        totalIdleSec: 0,
        idleGapCount: 0,
        longestIdleSec: 0,
        averageIdleSec: 0,
      },
      cadenceByApp: [],
    };
  }

  let totalTrackedSec = 0;
  let totalActiveSec = 0;
  let totalIdleSec = 0;
  let totalFocusSwitches = 0;

  const idleGapDurations: number[] = [];
  let currentIdleRunSec = 0;

  const appMap = new Map<string, AppAccumulator>();
  const hourMap = new Map<number, HourAccumulator>();

  let prevActiveApp: string | null = null;

  for (const sample of sorted) {
    const duration = Math.max(0, sample.durationSec);
    totalTrackedSec += duration;

    const sampleDate = new Date(sample.timestampIso);
    const hourIndex = Number.isNaN(sampleDate.getTime())
      ? 0
      : sampleDate.getHours();
    const hourAcc = getOrCreateHour(hourMap, hourIndex);

    if (sample.isIdle) {
      totalIdleSec += duration;
      currentIdleRunSec += duration;
      continue;
    }

    if (currentIdleRunSec > 0) {
      idleGapDurations.push(currentIdleRunSec);
      currentIdleRunSec = 0;
    }

    totalActiveSec += duration;
    hourAcc.activeSec += duration;
    if (PRODUCTIVE_CATEGORIES.has(sample.appCategory)) {
      hourAcc.productiveSec += duration;
    }

    let appAcc = appMap.get(sample.appName);
    if (!appAcc) {
      appAcc = {
        appName: sample.appName,
        appCategory: sample.appCategory,
        totalSec: 0,
        activeSec: 0,
        focusSwitchesIn: 0,
        keystrokeCount: 0,
        pointerEventCount: 0,
      };
      appMap.set(sample.appName, appAcc);
    }

    appAcc.totalSec += duration;
    appAcc.activeSec += duration;
    appAcc.keystrokeCount += Math.max(0, sample.keystrokeCount);
    appAcc.pointerEventCount += Math.max(0, sample.pointerEventCount);

    const switchedFromPrev =
      prevActiveApp !== null && prevActiveApp !== sample.appName;
    const explicitSwitches = Math.max(0, sample.focusSwitchCount);
    const effectiveSwitches =
      explicitSwitches > 0 ? explicitSwitches : switchedFromPrev ? 1 : 0;

    if (effectiveSwitches > 0) {
      totalFocusSwitches += effectiveSwitches;
      hourAcc.switchCount += effectiveSwitches;
      appAcc.focusSwitchesIn += effectiveSwitches;

      if (prevActiveApp !== null && prevActiveApp !== sample.appName) {
        const [appA, appB, pairKey] = makePairKey(prevActiveApp, sample.appName);
        const existingPair = hourAcc.pairCounts.get(pairKey);
        if (existingPair) {
          existingPair.switchCount += effectiveSwitches;
        } else {
          hourAcc.pairCounts.set(pairKey, {
            appA,
            appB,
            switchCount: effectiveSwitches,
          });
        }
      }
    }

    prevActiveApp = sample.appName;
  }

  if (currentIdleRunSec > 0) {
    idleGapDurations.push(currentIdleRunSec);
  }

  const activeHours = totalActiveSec > 0 ? totalActiveSec / 3600 : 0;
  const switchesPerHour =
    activeHours > 0 ? roundTo(totalFocusSwitches / activeHours, 1) : 0;

  const appBreakdown: AppUsageSummary[] = [...appMap.values()]
    .map((acc) => ({
      appName: acc.appName,
      appCategory: acc.appCategory,
      totalSec: acc.totalSec,
      percentage:
        totalActiveSec > 0 ? roundTo((acc.totalSec / totalActiveSec) * 100, 1) : 0,
      focusSwitchesIn: acc.focusSwitchesIn,
    }))
    .sort((a, b) => b.totalSec - a.totalSec || a.appName.localeCompare(b.appName));

  const hourlySwitches: HourlySwitchMetric[] = [...hourMap.values()]
    .sort((a, b) => a.hourIndex - b.hourIndex)
    .map((acc) => ({
      hourLabel: formatHourLabel(acc.hourIndex),
      hourIndex: acc.hourIndex,
      switchCount: acc.switchCount,
      activeMinutes: roundTo(acc.activeSec / 60, 1),
    }));

  const longestFocusBlocks = buildFocusBlocks(sorted);
  const { peakProductiveWindow, mostFragmentedWindow } =
    buildWindowSummaries(hourMap);

  const idleGapCount = idleGapDurations.length;
  const longestIdleSec =
    idleGapCount > 0 ? Math.max(...idleGapDurations) : 0;
  const averageIdleSec =
    idleGapCount > 0 ? roundTo(totalIdleSec / idleGapCount, 1) : 0;

  const idlePatterns: IdlePatternSummary = {
    totalIdleSec,
    idleGapCount,
    longestIdleSec,
    averageIdleSec,
  };

  const cadenceByApp: CadenceMetric[] = [...appMap.values()]
    .filter((acc) => acc.activeSec > 0)
    .map((acc) => {
      const activeMinutes = acc.activeSec / 60;
      return {
        appName: acc.appName,
        appCategory: acc.appCategory,
        keysPerMinute: roundTo(acc.keystrokeCount / activeMinutes, 1),
        pointerEventsPerMinute: roundTo(acc.pointerEventCount / activeMinutes, 1),
        activeMinutes: roundTo(activeMinutes, 1),
      };
    })
    .sort(
      (a, b) =>
        b.activeMinutes - a.activeMinutes || a.appName.localeCompare(b.appName)
    );

  const longestBlockSec =
    longestFocusBlocks.length > 0 ? longestFocusBlocks[0].durationSec : 0;

  const focusScore = computeFocusScore({
    totalTrackedSec,
    totalActiveSec,
    switchesPerHour,
    longestBlockSec,
  });

  return {
    sessionId: session.id,
    sessionTitle: session.title,
    generatedAtIso,
    totalTrackedSec,
    totalActiveSec,
    totalIdleSec,
    totalFocusSwitches,
    switchesPerHour,
    focusScore,
    appBreakdown,
    hourlySwitches,
    longestFocusBlocks,
    peakProductiveWindow,
    mostFragmentedWindow,
    idlePatterns,
    cadenceByApp,
  };
}
