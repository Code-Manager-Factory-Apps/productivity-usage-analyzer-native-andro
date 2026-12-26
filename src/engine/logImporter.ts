import type {
  ActivitySample,
  AppCategory,
  CaptureSession,
  PlatformKind,
} from "../types/domain";

const VALID_CATEGORIES: ReadonlySet<AppCategory> = new Set([
  "coding",
  "writing",
  "communication",
  "browser",
  "design",
  "media",
  "system",
  "other",
]);

const ALLOWLISTED_FIELDS: ReadonlySet<string> = new Set([
  "id",
  "timestampIso",
  "durationSec",
  "appName",
  "appCategory",
  "keystrokeCount",
  "pointerEventCount",
  "focusSwitchCount",
  "isIdle",
]);

const REQUIRED_FIELDS = ["timestampIso", "durationSec", "appName"] as const;
const MAX_INPUT_BYTES = 10 * 1024 * 1024;
const MAX_SAMPLES = 50_000;

export type ImportFormat = "auto" | "csv" | "json";

export interface ImportOptions {
  format?: ImportFormat;
  title?: string;
  sessionId?: string;
  platform?: PlatformKind;
}

export type ImportResult =
  | {
      ok: true;
      format: "csv" | "json";
      session: CaptureSession;
      strippedColumns: string[];
    }
  | {
      ok: false;
      error: string;
    };

function sanitizeAppName(raw: unknown, isIdle: boolean): string | null {
  if (typeof raw !== "string") {
    return isIdle ? "Idle" : null;
  }
  // Strip control characters and clamp length.
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 120);
  if (cleaned.length === 0) {
    return isIdle ? "Idle" : null;
  }
  return cleaned;
}

function parseCategory(raw: unknown): AppCategory {
  if (typeof raw === "string") {
    const normalized = raw.trim().toLowerCase() as AppCategory;
    if (VALID_CATEGORIES.has(normalized)) {
      return normalized;
    }
  }
  return "other";
}

function parseIsoTimestamp(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function parseNonNegativeNumber(raw: unknown, fallback?: number): number | null {
  if (raw === undefined || raw === null || raw === "") {
    return fallback !== undefined ? fallback : null;
  }
  const num = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isFinite(num) || num < 0) {
    return null;
  }
  return num;
}

function parseNonNegativeInt(raw: unknown, fallback = 0): number | null {
  const num = parseNonNegativeNumber(raw, fallback);
  if (num === null) return null;
  return Math.round(num);
}

function parseBoolean(raw: unknown, fallback = false): boolean | null {
  if (raw === undefined || raw === null || raw === "") return fallback;
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") {
    if (raw === 1) return true;
    if (raw === 0) return false;
    return null;
  }
  if (typeof raw === "string") {
    const lower = raw.trim().toLowerCase();
    if (lower === "true" || lower === "1" || lower === "yes") return true;
    if (lower === "false" || lower === "0" || lower === "no") return false;
  }
  return null;
}

function normalizeSampleRecord(
  record: Record<string, unknown>,
  rowIndex: number
): { sample: ActivitySample } | { error: string } {
  const rowLabel = `Row ${rowIndex + 1}`;

  const isIdle = parseBoolean(record.isIdle, false);
  if (isIdle === null) {
    return { error: `${rowLabel}: invalid boolean value for isIdle.` };
  }

  const timestampIso = parseIsoTimestamp(record.timestampIso);
  if (!timestampIso) {
    return { error: `${rowLabel}: invalid or missing timestampIso.` };
  }

  const durationSec = parseNonNegativeNumber(record.durationSec);
  if (durationSec === null || durationSec > 86_400) {
    return { error: `${rowLabel}: invalid durationSec (must be 0..86400).` };
  }

  const appName = sanitizeAppName(record.appName, isIdle);
  if (!appName) {
    return { error: `${rowLabel}: missing appName.` };
  }

  const keystrokeCount = parseNonNegativeInt(record.keystrokeCount, 0);
  if (keystrokeCount === null) {
    return { error: `${rowLabel}: invalid keystrokeCount.` };
  }

  const pointerEventCount = parseNonNegativeInt(record.pointerEventCount, 0);
  if (pointerEventCount === null) {
    return { error: `${rowLabel}: invalid pointerEventCount.` };
  }

  const focusSwitchCount = parseNonNegativeInt(record.focusSwitchCount, 0);
  if (focusSwitchCount === null) {
    return { error: `${rowLabel}: invalid focusSwitchCount.` };
  }

  const rawId =
    typeof record.id === "string" && record.id.trim().length > 0
      ? record.id.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 80)
      : `imp-${rowIndex + 1}`;

  // Construct strictly allowlisted ActivitySample — extraneous keys are never copied.
  const sample: ActivitySample = {
    id: rawId,
    timestampIso,
    durationSec: Math.round(durationSec),
    appName,
    appCategory: parseCategory(record.appCategory),
    keystrokeCount: isIdle ? 0 : keystrokeCount,
    pointerEventCount: isIdle ? 0 : pointerEventCount,
    focusSwitchCount: isIdle ? 0 : focusSwitchCount,
    isIdle,
  };

  return { sample };
}

function parseCsvRows(text: string): { rows: string[][] } | { error: string } {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (currentField.length > 0) {
        return { error: "Malformed CSV: unexpected quote inside unquoted field." };
      }
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentField);
      currentField = "";
    } else if (ch === "\r" && next === "\n") {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
      i++;
    } else if (ch === "\n" || ch === "\r") {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
    } else {
      currentField += ch;
    }
  }

  if (inQuotes) {
    return { error: "Malformed CSV: unterminated quoted field." };
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  const nonEmptyRows = rows.filter(
    (r) => !(r.length === 1 && r[0].trim() === "")
  );

  return { rows: nonEmptyRows };
}

function parseCsvPayload(
  raw: string
):
  | { ok: true; samples: ActivitySample[]; strippedColumns: string[] }
  | { ok: false; error: string } {
  const parsed = parseCsvRows(raw);
  if ("error" in parsed) {
    return { ok: false, error: parsed.error };
  }

  const { rows } = parsed;
  if (rows.length < 2) {
    return {
      ok: false,
      error: "CSV log must include a header row and at least one data row.",
    };
  }

  const headers = rows[0].map((h) => h.trim());
  for (const req of REQUIRED_FIELDS) {
    if (!headers.includes(req)) {
      return {
        ok: false,
        error: `CSV is missing required column "${req}".`,
      };
    }
  }

  const strippedSet = new Set<string>();
  for (const h of headers) {
    if (h.length > 0 && !ALLOWLISTED_FIELDS.has(h)) {
      strippedSet.add(h);
    }
  }

  const dataRows = rows.slice(1);
  if (dataRows.length > MAX_SAMPLES) {
    return {
      ok: false,
      error: `CSV exceeds maximum allowed sample count (${MAX_SAMPLES}).`,
    };
  }

  const samples: ActivitySample[] = [];
  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i];
    if (row.length !== headers.length) {
      return {
        ok: false,
        error: `Row ${i + 1}: column count (${row.length}) does not match header (${headers.length}).`,
      };
    }

    const record: Record<string, unknown> = {};
    for (let col = 0; col < headers.length; col++) {
      const header = headers[col];
      if (ALLOWLISTED_FIELDS.has(header)) {
        record[header] = row[col];
      }
    }

    const normalized = normalizeSampleRecord(record, i);
    if ("error" in normalized) {
      return { ok: false, error: normalized.error };
    }
    samples.push(normalized.sample);
  }

  return {
    ok: true,
    samples,
    strippedColumns: [...strippedSet],
  };
}

function parseJsonPayload(
  raw: string
):
  | {
      ok: true;
      samples: ActivitySample[];
      strippedColumns: string[];
      titleFromPayload?: string;
    }
  | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown JSON parse error";
    return { ok: false, error: `Invalid JSON syntax: ${msg}` };
  }

  let rawSamples: unknown;
  let titleFromPayload: string | undefined;

  if (Array.isArray(parsed)) {
    rawSamples = parsed;
  } else if (
    parsed !== null &&
    typeof parsed === "object" &&
    Array.isArray((parsed as { samples?: unknown }).samples)
  ) {
    const obj = parsed as { samples: unknown[]; title?: unknown };
    rawSamples = obj.samples;
    if (typeof obj.title === "string" && obj.title.trim().length > 0) {
      titleFromPayload = obj.title.trim().slice(0, 120);
    }
  } else {
    return {
      ok: false,
      error:
        "JSON log must be an array of activity samples or an object with a 'samples' array.",
    };
  }

  const list = rawSamples as unknown[];
  if (list.length === 0) {
    return { ok: false, error: "No activity samples found in JSON log." };
  }
  if (list.length > MAX_SAMPLES) {
    return {
      ok: false,
      error: `JSON log exceeds maximum allowed sample count (${MAX_SAMPLES}).`,
    };
  }

  const strippedSet = new Set<string>();
  const samples: ActivitySample[] = [];

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, error: `Row ${i + 1}: expected a sample object.` };
    }

    const record: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(item as Record<string, unknown>)) {
      if (ALLOWLISTED_FIELDS.has(key)) {
        record[key] = value;
      } else {
        strippedSet.add(key);
      }
    }

    const normalized = normalizeSampleRecord(record, i);
    if ("error" in normalized) {
      return { ok: false, error: normalized.error };
    }
    samples.push(normalized.sample);
  }

  return {
    ok: true,
    samples,
    strippedColumns: [...strippedSet],
    titleFromPayload,
  };
}

function detectFormat(raw: string, requested: ImportFormat): "csv" | "json" {
  if (requested === "csv" || requested === "json") {
    return requested;
  }
  const trimmed = raw.trimStart();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    return "json";
  }
  return "csv";
}

/**
 * Imports a CSV or JSON activity log using a strict field allowlist.
 * Extraneous text columns (e.g. typedText, windowTitle, notes) are stripped.
 * Malformed payloads fail cleanly with `{ ok: false, error }`.
 */
export function importActivityLog(
  raw: string,
  options: ImportOptions = {}
): ImportResult {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return { ok: false, error: "Activity log is empty." };
  }

  if (raw.length > MAX_INPUT_BYTES) {
    return {
      ok: false,
      error: "Activity log exceeds the 10 MB size limit.",
    };
  }

  const format = detectFormat(raw, options.format ?? "auto");

  if (format === "json") {
    const res = parseJsonPayload(raw);
    if (!res.ok) return res;

    const sorted = [...res.samples].sort(
      (a, b) => Date.parse(a.timestampIso) - Date.parse(b.timestampIso)
    );
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const endedAtIso = new Date(
      Date.parse(last.timestampIso) + last.durationSec * 1000
    ).toISOString();

    const session: CaptureSession = {
      id: options.sessionId ?? `imported-json-${Date.now()}`,
      title: options.title ?? res.titleFromPayload ?? "Imported JSON Session",
      source: "imported_json",
      state: "stopped",
      startedAtIso: first.timestampIso,
      endedAtIso,
      platform: options.platform ?? "web",
      captureMode: "import_only",
      consent: {
        activeApp: true,
        typingRate: true,
        pointerActivity: true,
        idleGaps: true,
      },
      samples: sorted,
      appliedHackIds: [],
    };

    return {
      ok: true,
      format: "json",
      session,
      strippedColumns: res.strippedColumns,
    };
  }

  const res = parseCsvPayload(raw);
  if (!res.ok) return res;

  const sorted = [...res.samples].sort(
    (a, b) => Date.parse(a.timestampIso) - Date.parse(b.timestampIso)
  );
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const endedAtIso = new Date(
    Date.parse(last.timestampIso) + last.durationSec * 1000
  ).toISOString();

  const session: CaptureSession = {
    id: options.sessionId ?? `imported-csv-${Date.now()}`,
    title: options.title ?? "Imported CSV Session",
    source: "imported_csv",
    state: "stopped",
    startedAtIso: first.timestampIso,
    endedAtIso,
    platform: options.platform ?? "web",
    captureMode: "import_only",
    consent: {
      activeApp: true,
      typingRate: true,
      pointerActivity: true,
      idleGaps: true,
    },
    samples: sorted,
    appliedHackIds: [],
  };

  return {
    ok: true,
    format: "csv",
    session,
    strippedColumns: res.strippedColumns,
  };
}
