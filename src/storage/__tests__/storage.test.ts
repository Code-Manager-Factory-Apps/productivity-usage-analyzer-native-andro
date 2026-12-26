import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureSession, PairedDevice } from "../../types/domain";
import {
  LocalShareAdapter,
  P2pCrdtAdapter,
  TauriFileAdapter,
  assertValidExportFilename,
  assertValidStorageFilename,
  auditRepositories,
  auditSerializedStorage,
  createRepositories,
  createStorageAdapter,
  writeSafeExportBytes,
  writeSafeExportFile,
  type TauriInvokeFn,
} from "../index";

function makeSampleSession(id: string, title = "Morning Deep Work"): CaptureSession {
  return {
    id,
    title,
    source: "live",
    state: "stopped",
    startedAtIso: "2026-12-26T09:00:00.000Z",
    endedAtIso: "2026-12-26T10:30:00.000Z",
    platform: "macos",
    captureMode: "system_wide",
    consent: {
      activeApp: true,
      typingRate: true,
      pointerActivity: true,
      idleGaps: true,
    },
    samples: [
      {
        id: `${id}-s1`,
        timestampIso: "2026-12-26T09:05:00.000Z",
        durationSec: 300,
        appName: "CodeStudio",
        appCategory: "coding",
        keystrokeCount: 412,
        pointerEventCount: 64,
        focusSwitchCount: 2,
        isIdle: false,
      },
    ],
    appliedHackIds: [],
  };
}

function createMockTauriInvoke(): {
  invoke: TauriInvokeFn;
  files: Map<string, string>;
  exports: Map<string, string | number[]>;
} {
  const files = new Map<string, string>();
  const exports = new Map<string, string | number[]>();

  const invoke: TauriInvokeFn = async <R = unknown>(
    cmd: string,
    args: Record<string, unknown> = {},
  ): Promise<R> => {
    if (cmd === "read_storage_file") {
      const filename = assertValidStorageFilename(String(args.filename));
      return (files.get(filename) ?? null) as R;
    }
    if (cmd === "write_storage_file") {
      const filename = assertValidStorageFilename(String(args.filename));
      files.set(filename, String(args.contents));
      return undefined as R;
    }
    if (cmd === "delete_storage_file") {
      const filename = assertValidStorageFilename(String(args.filename));
      return files.delete(filename) as R;
    }
    if (cmd === "write_export_file") {
      const filename = assertValidExportFilename(String(args.filename));
      exports.set(filename, String(args.contents));
      return `/app_data/exports/${filename}` as R;
    }
    if (cmd === "write_export_bytes") {
      const filename = assertValidExportFilename(String(args.filename));
      exports.set(filename, args.bytes as number[]);
      return `/app_data/exports/${filename}` as R;
    }
    throw new Error(`Unexpected command: ${cmd}`);
  };

  return { invoke, files, exports };
}

describe("4-Tier StorageAdapter & Repositories", () => {
  beforeEach(() => {
    globalThis.localStorage?.clear();
  });

  it("supports full CRUD, subscription, and one-tap session removal on Tier 1", async () => {
    const repos = createRepositories({ tier: 1, appId: "cadencelens-test" });
    const listener = vi.fn();
    const unsubscribe = repos.sessions.subscribe(listener);

    const s1 = makeSampleSession("sess-1", "Session One");
    const s2 = makeSampleSession("sess-2", "Session Two");

    await repos.sessions.saveSession(s1);
    await repos.sessions.saveSession(s2);

    const listed = await repos.sessions.listSessions();
    expect(listed).toHaveLength(2);
    expect(await repos.sessions.getSession("sess-1")).toEqual(s1);
    expect(listener).toHaveBeenCalledTimes(2);

    // One-tap delete removes session immediately
    const removed = await repos.sessions.deleteSession("sess-1");
    expect(removed).toBe(true);
    expect(await repos.sessions.getSession("sess-1")).toBeNull();
    expect(await repos.sessions.listSessions()).toHaveLength(1);
    expect(await repos.sessions.deleteSession("sess-1")).toBe(false);

    unsubscribe();
  });

  it("manages paired devices, applied hacks, and settings repositories", async () => {
    const repos = createRepositories({ tier: 1, appId: "cadencelens-repo" });

    const device: PairedDevice = {
      deviceId: "dev-peer-1",
      displayName: "Alex Laptop",
      roomCode: "K7M-4PX",
      pairedAtIso: "2026-12-26T08:00:00.000Z",
      lastSyncIso: null,
      platform: "macos",
    };
    await repos.pairedDevices.pairDevice(device);
    const updated = await repos.pairedDevices.updateLastSync(
      "dev-peer-1",
      "2026-12-26T09:15:00.000Z",
    );
    expect(updated?.lastSyncIso).toBe("2026-12-26T09:15:00.000Z");
    expect(await repos.pairedDevices.unpairDevice("dev-peer-1")).toBe(true);
    expect(await repos.pairedDevices.listDevices()).toHaveLength(0);

    await repos.appliedHacks.markHackApplied("hack-split-screen", "sess-1");
    expect(await repos.appliedHacks.isHackApplied("hack-split-screen")).toBe(true);
    expect(await repos.appliedHacks.unmarkHackApplied("hack-split-screen")).toBe(true);

    const nextSettings = await repos.settings.updateConsent({ typingRate: false });
    expect(nextSettings.consent.typingRate).toBe(false);
    expect(nextSettings.consent.activeApp).toBe(true);
  });

  it("exports and imports portable JSON bundles with merge and replace modes", async () => {
    const source = new LocalShareAdapter<CaptureSession>("cadencelens", "sessions");
    const target = new LocalShareAdapter<CaptureSession>("cadencelens-copy", "sessions");

    await source.upsert("s-old", makeSampleSession("s-old", "Old Title"));
    await source.upsert("s-new", makeSampleSession("s-new", "New Title"));

    const bundle = await source.exportBundle();
    expect(bundle.schemaVersion).toBe(1);
    expect(bundle.records).toHaveLength(2);

    const importedCount = await target.importBundle(bundle, "merge");
    expect(importedCount).toBe(2);
    expect(await target.list()).toHaveLength(2);

    // Replace mode clears unrelated records
    await target.upsert("s-extra", makeSampleSession("s-extra", "Extra"));
    expect(await target.list()).toHaveLength(3);
    await target.importBundle(bundle, "replace");
    expect(await target.list()).toHaveLength(2);
    expect(await target.get("s-extra")).toBeNull();
  });

  it("swaps seamlessly between Tier 1 LocalShare, Tier 1 TauriFile, and Tier 2 P2pCrdt", async () => {
    const mock = createMockTauriInvoke();

    const tier1Local = createStorageAdapter<CaptureSession>({
      tier: 1,
      appId: "cadencelens",
      collection: "sessions",
    });
    const tier1File = createStorageAdapter<CaptureSession>({
      tier: 1,
      appId: "cadencelens",
      collection: "sessions",
      useTauriFile: true,
      invokeFn: mock.invoke,
    });
    const tier2P2p = createStorageAdapter<CaptureSession>({
      tier: 2,
      appId: "cadencelens",
      roomCode: "K7M-4PX",
      roomSecret: "abc123",
      collection: "sessions",
    });

    expect(tier1Local.tier).toBe(1);
    expect(tier1File.tier).toBe(1);
    expect(tier2P2p.tier).toBe(2);
    expect((tier2P2p as P2pCrdtAdapter<CaptureSession>).getInviteUri()).toBe(
      "cadencelens-p2p://cadencelens?room=K7M-4PX&k=abc123",
    );

    const session = makeSampleSession("swap-1", "Swappable Session");
    await tier1Local.upsert(session.id, session);
    const bundle = await tier1Local.exportBundle();

    await tier1File.importBundle(bundle);
    await tier2P2p.importBundle(bundle);

    expect((await tier1File.get("swap-1"))?.data.title).toBe("Swappable Session");
    expect((await tier2P2p.get("swap-1"))?.data.title).toBe("Swappable Session");
    expect(mock.files.has("cadencelens-sessions.json")).toBe(true);

    (tier2P2p as P2pCrdtAdapter<CaptureSession>).close();
  });

  it("validates TauriFileAdapter filenames and safe export writes", async () => {
    const mock = createMockTauriInvoke();
    const adapter = new TauriFileAdapter<CaptureSession>({
      appId: "cadencelens",
      collection: "sessions",
      invokeFn: mock.invoke,
    });

    await adapter.upsert("s1", makeSampleSession("s1"));
    expect(await adapter.list()).toHaveLength(1);
    expect(await adapter.clearAll()).toBe(true);
    expect(await adapter.list()).toHaveLength(0);

    const htmlPath = await writeSafeExportFile(
      "cadencelens-report.html",
      "<html><body>Report</body></html>",
      mock.invoke,
    );
    expect(htmlPath).toBe("/app_data/exports/cadencelens-report.html");

    const pdfPath = await writeSafeExportBytes(
      "cadencelens-report.pdf",
      new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      mock.invoke,
    );
    expect(pdfPath).toBe("/app_data/exports/cadencelens-report.pdf");

    expect(() => assertValidStorageFilename("../escape.json")).toThrow();
    expect(() => assertValidStorageFilename("sub/dir.json")).toThrow();
    expect(() => assertValidStorageFilename(".hidden.json")).toThrow();
    expect(() => assertValidExportFilename("../escape.pdf")).toThrow();
    expect(() => assertValidExportFilename("payload.exe")).toThrow();
  });

  it("passes Storage Privacy Audit on valid count-only data and flags typed text or screenshots", async () => {
    const repos = createRepositories({ tier: 1, appId: "cadencelens-audit" });
    await repos.sessions.saveSession(makeSampleSession("audit-1"));

    const cleanAudit = await auditRepositories(repos);
    expect(cleanAudit.passed).toBe(true);
    expect(cleanAudit.violations).toEqual([]);
    expect(cleanAudit.recordCount).toBeGreaterThan(0);

    const dirtyAudit = auditSerializedStorage([
      {
        label: "sessions",
        serialized: JSON.stringify({
          records: [
            {
              id: "bad-1",
              typedText: "secret password",
              screenshotData: "data:image/png;base64,AAAA",
            },
          ],
        }),
      },
    ]);

    expect(dirtyAudit.passed).toBe(false);
    expect(dirtyAudit.violations.length).toBeGreaterThanOrEqual(2);
  });
});
