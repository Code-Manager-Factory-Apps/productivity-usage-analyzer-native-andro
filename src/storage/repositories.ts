/**
 * Domain repositories backed by the swappable 4-Tier StorageAdapter contract,
 * plus a deterministic Storage Privacy Audit that inspects serialized storage
 * to verify zero typed characters or screenshots are ever persisted.
 */
import type {
  ActivitySample,
  CaptureSession,
  ConsentFlags,
  PairedDevice,
} from "../types/domain";
import type {
  ChangeListener,
  PortableBundle,
  StorageAdapter,
  StoredRecord,
} from "./types";

export interface AppliedHackRecord {
  hackId: string;
  sessionId: string;
  appliedAtIso: string;
}

export interface AppSettings {
  id: "user-settings";
  consent: ConsentFlags;
  storageTier: 1 | 2;
  deviceDisplayName: string;
  p2pRoomCode: string | null;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  id: "user-settings",
  consent: {
    activeApp: true,
    typingRate: true,
    pointerActivity: true,
    idleGaps: true,
  },
  storageTier: 1,
  deviceDisplayName: "My Device",
  p2pRoomCode: null,
};

export class SessionRepository {
  constructor(private readonly adapter: StorageAdapter<CaptureSession>) {}

  async listSessions(): Promise<CaptureSession[]> {
    const records = await this.adapter.list();
    return records.map((r) => r.data);
  }

  async getSession(id: string): Promise<CaptureSession | null> {
    const rec = await this.adapter.get(id);
    return rec ? rec.data : null;
  }

  async saveSession(session: CaptureSession): Promise<StoredRecord<CaptureSession>> {
    return this.adapter.upsert(session.id, session);
  }

  /** One-tap removal of any session from local/group storage. */
  async deleteSession(id: string): Promise<boolean> {
    return this.adapter.remove(id);
  }

  subscribe(listener: (sessions: CaptureSession[]) => void): () => void {
    const wrapped: ChangeListener<CaptureSession> = (records) => {
      listener(records.map((r) => r.data));
    };
    return this.adapter.subscribe(wrapped);
  }

  async exportBundle(): Promise<PortableBundle<CaptureSession>> {
    return this.adapter.exportBundle();
  }

  async importBundle(
    bundle: PortableBundle<CaptureSession>,
    mode: "merge" | "replace" = "merge",
  ): Promise<number> {
    return this.adapter.importBundle(bundle, mode);
  }
}

export class PairedDeviceRepository {
  constructor(private readonly adapter: StorageAdapter<PairedDevice>) {}

  async listDevices(): Promise<PairedDevice[]> {
    const records = await this.adapter.list();
    return records.map((r) => r.data);
  }

  async getDevice(deviceId: string): Promise<PairedDevice | null> {
    const rec = await this.adapter.get(deviceId);
    return rec ? rec.data : null;
  }

  async pairDevice(device: PairedDevice): Promise<StoredRecord<PairedDevice>> {
    return this.adapter.upsert(device.deviceId, device);
  }

  async updateLastSync(
    deviceId: string,
    lastSyncIso: string,
  ): Promise<PairedDevice | null> {
    const existing = await this.getDevice(deviceId);
    if (!existing) return null;
    const updated: PairedDevice = { ...existing, lastSyncIso };
    await this.adapter.upsert(deviceId, updated);
    return updated;
  }

  async unpairDevice(deviceId: string): Promise<boolean> {
    return this.adapter.remove(deviceId);
  }

  subscribe(listener: (devices: PairedDevice[]) => void): () => void {
    return this.adapter.subscribe((records) =>
      listener(records.map((r) => r.data)),
    );
  }
}

export class AppliedHackRepository {
  constructor(private readonly adapter: StorageAdapter<AppliedHackRecord>) {}

  async listAppliedHacks(): Promise<AppliedHackRecord[]> {
    const records = await this.adapter.list();
    return records.map((r) => r.data);
  }

  async isHackApplied(hackId: string): Promise<boolean> {
    return (await this.adapter.get(hackId)) !== null;
  }

  async markHackApplied(
    hackId: string,
    sessionId: string,
  ): Promise<StoredRecord<AppliedHackRecord>> {
    return this.adapter.upsert(hackId, {
      hackId,
      sessionId,
      appliedAtIso: new Date().toISOString(),
    });
  }

  async unmarkHackApplied(hackId: string): Promise<boolean> {
    return this.adapter.remove(hackId);
  }

  subscribe(listener: (hacks: AppliedHackRecord[]) => void): () => void {
    return this.adapter.subscribe((records) =>
      listener(records.map((r) => r.data)),
    );
  }
}

export class SettingsRepository {
  private static readonly SETTINGS_ID = "user-settings";

  constructor(private readonly adapter: StorageAdapter<AppSettings>) {}

  async getSettings(): Promise<AppSettings> {
    const rec = await this.adapter.get(SettingsRepository.SETTINGS_ID);
    return rec ? rec.data : { ...DEFAULT_APP_SETTINGS };
  }

  async saveSettings(
    settings: AppSettings,
  ): Promise<StoredRecord<AppSettings>> {
    return this.adapter.upsert(SettingsRepository.SETTINGS_ID, settings);
  }

  async updateConsent(
    partial: Partial<ConsentFlags>,
  ): Promise<AppSettings> {
    const current = await this.getSettings();
    const next: AppSettings = {
      ...current,
      consent: { ...current.consent, ...partial },
    };
    await this.saveSettings(next);
    return next;
  }

  subscribe(listener: (settings: AppSettings) => void): () => void {
    return this.adapter.subscribe((records) => {
      const found = records.find(
        (r) => r.id === SettingsRepository.SETTINGS_ID,
      );
      listener(found ? found.data : { ...DEFAULT_APP_SETTINGS });
    });
  }
}

export interface CadenceRepositories {
  sessions: SessionRepository;
  pairedDevices: PairedDeviceRepository;
  appliedHacks: AppliedHackRepository;
  settings: SettingsRepository;
}

export interface PrivacyViolation {
  location: string;
  reason: string;
}

export interface StoragePrivacyAuditResult {
  passed: boolean;
  auditedAtIso: string;
  recordCount: number;
  serializedBytes: number;
  violations: PrivacyViolation[];
  summary: string;
}

const FORBIDDEN_KEY_PATTERNS: RegExp[] = [
  /^(typed_?text|key_?text|key_?char|key_?name|key_?code|char_?code)$/i,
  /^(raw_?keys?|keystroke_?text|keystroke_?buffer|input_?value)$/i,
  /^(screenshot|screenshot_?data|screenshot_?path|screen_?capture|screen_?image)$/i,
  /^(clipboard_?text|clipboard_?content|password|secret_?text)$/i,
];

const DATA_IMAGE_URI_RE = /data:image\/[a-zA-Z0-9.+-]+;base64,/i;

function isForbiddenKey(key: string): boolean {
  return FORBIDDEN_KEY_PATTERNS.some((re) => re.test(key));
}

function inspectSamplePrivacy(
  sample: Partial<ActivitySample>,
  location: string,
  violations: PrivacyViolation[],
): void {
  const numericFields: Array<keyof ActivitySample> = [
    "keystrokeCount",
    "pointerEventCount",
    "focusSwitchCount",
    "durationSec",
  ];
  for (const field of numericFields) {
    const val = sample[field];
    if (val !== undefined && typeof val !== "number") {
      violations.push({
        location: `${location}.${field}`,
        reason: `Expected numeric count for ${field}, found ${typeof val}`,
      });
    }
  }
}

function walkAndAudit(
  node: unknown,
  path: string,
  violations: PrivacyViolation[],
): void {
  if (node === null || node === undefined) return;

  if (typeof node === "string") {
    if (DATA_IMAGE_URI_RE.test(node)) {
      violations.push({
        location: path,
        reason: "Embedded screenshot data URI detected in persisted storage",
      });
    }
    return;
  }

  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      walkAndAudit(node[i], `${path}[${i}]`, violations);
    }
    return;
  }

  if (typeof node === "object") {
    const obj = node as Record<string, unknown>;
    if ("keystrokeCount" in obj && "appName" in obj) {
      inspectSamplePrivacy(obj as Partial<ActivitySample>, path, violations);
    }
    for (const [key, value] of Object.entries(obj)) {
      const childPath = `${path}.${key}`;
      if (isForbiddenKey(key)) {
        violations.push({
          location: childPath,
          reason: `Forbidden raw input or screenshot field "${key}" found in persisted storage`,
        });
      }
      walkAndAudit(value, childPath, violations);
    }
  }
}

/**
 * Deterministically audits serialized storage payloads to verify zero typed
 * characters, raw keystroke buffers, or screenshots exist in persisted data.
 */
export function auditSerializedStorage(
  payloads: Array<{ label: string; serialized: string }>,
): StoragePrivacyAuditResult {
  const violations: PrivacyViolation[] = [];
  let serializedBytes = 0;
  let recordCount = 0;

  for (const item of payloads) {
    serializedBytes += item.serialized.length;
    if (DATA_IMAGE_URI_RE.test(item.serialized)) {
      violations.push({
        location: item.label,
        reason: "Raw serialized payload contains an embedded image data URI",
      });
    }
    try {
      const parsed: unknown = JSON.parse(item.serialized);
      if (Array.isArray(parsed)) {
        recordCount += parsed.length;
      } else if (parsed && typeof parsed === "object") {
        const obj = parsed as Record<string, unknown>;
        if (Array.isArray(obj.records)) {
          recordCount += obj.records.length;
        } else {
          recordCount += Object.keys(obj).length;
        }
      }
      walkAndAudit(parsed, item.label, violations);
    } catch {
      violations.push({
        location: item.label,
        reason: "Serialized storage payload is not valid JSON",
      });
    }
  }

  const passed = violations.length === 0;
  return {
    passed,
    auditedAtIso: new Date().toISOString(),
    recordCount,
    serializedBytes,
    violations,
    summary: passed
      ? `Privacy audit passed across ${recordCount} persisted record(s) (${serializedBytes} bytes): zero typed text or screenshots found.`
      : `Privacy audit failed with ${violations.length} violation(s).`,
  };
}

/**
 * Exports all domain repositories as portable JSON bundles and runs the
 * deterministic Storage Privacy Audit over their serialized representation.
 */
export async function auditRepositories(
  repos: CadenceRepositories,
): Promise<StoragePrivacyAuditResult> {
  const [sessionsBundle, devices, hacks, settings] = await Promise.all([
    repos.sessions.exportBundle(),
    repos.pairedDevices.listDevices(),
    repos.appliedHacks.listAppliedHacks(),
    repos.settings.getSettings(),
  ]);

  return auditSerializedStorage([
    { label: "sessions", serialized: JSON.stringify(sessionsBundle) },
    { label: "pairedDevices", serialized: JSON.stringify(devices) },
    { label: "appliedHacks", serialized: JSON.stringify(hacks) },
    { label: "settings", serialized: JSON.stringify(settings) },
  ]);
}
