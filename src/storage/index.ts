/**
 * Multi-Stage StorageAdapter Factory & Domain Repositories for CadenceLens.
 * Default to Zero-Backend First (Tier 1 Local/TauriFile or Tier 2 P2P CRDT).
 */
import type { StorageAdapter } from "./types";
import { LocalShareAdapter } from "./tier1-local";
import { P2pCrdtAdapter, type P2pRoomConfig } from "./tier2-p2p-crdt";
import {
  TauriFileAdapter,
  type TauriInvokeFn,
} from "./tauri-file-adapter";
import {
  AppliedHackRepository,
  type AppliedHackRecord,
  type AppSettings,
  type CadenceRepositories,
  PairedDeviceRepository,
  SessionRepository,
  SettingsRepository,
} from "./repositories";
import type { CaptureSession, PairedDevice } from "../types/domain";

export type {
  ChangeListener,
  PortableBundle,
  StorageAdapter,
  StoredRecord,
  StorageTier,
} from "./types";
export { LocalShareAdapter } from "./tier1-local";
export { P2pCrdtAdapter, type P2pRoomConfig } from "./tier2-p2p-crdt";
export {
  TauriFileAdapter,
  type TauriFileAdapterOptions,
  type TauriInvokeFn,
  assertValidExportFilename,
  assertValidStorageFilename,
  writeSafeExportBytes,
  writeSafeExportFile,
} from "./tauri-file-adapter";
export {
  AppliedHackRepository,
  type AppliedHackRecord,
  type AppSettings,
  type CadenceRepositories,
  DEFAULT_APP_SETTINGS,
  PairedDeviceRepository,
  type PrivacyViolation,
  SessionRepository,
  SettingsRepository,
  type StoragePrivacyAuditResult,
  auditRepositories,
  auditSerializedStorage,
} from "./repositories";

export type AdapterOptions =
  | { tier: 1; appId: string; collection?: string; useTauriFile?: false }
  | {
      tier: 1;
      appId: string;
      collection: string;
      useTauriFile: true;
      invokeFn?: TauriInvokeFn;
    }
  | ({ tier: 2 } & P2pRoomConfig);

export function createStorageAdapter<T = Record<string, unknown>>(
  opts: AdapterOptions,
): StorageAdapter<T> {
  if (opts.tier === 1) {
    if (opts.useTauriFile) {
      return new TauriFileAdapter<T>({
        appId: opts.appId,
        collection: opts.collection,
        invokeFn: opts.invokeFn,
      });
    }
    return new LocalShareAdapter<T>(opts.appId, opts.collection ?? "default");
  }
  if (opts.tier === 2) {
    return new P2pCrdtAdapter<T>(opts);
  }
  throw new Error(
    "CadenceLens is 100% offline-first: only Tier 1 (Local/File) and Tier 2 (P2P CRDT) are permitted.",
  );
}

export type RepositoryFactoryConfig =
  | {
      tier: 1;
      appId?: string;
      useTauriFile?: boolean;
      invokeFn?: TauriInvokeFn;
    }
  | {
      tier: 2;
      appId?: string;
      roomCode: string;
      roomSecret?: string;
    };

export function createRepositories(
  config: RepositoryFactoryConfig = { tier: 1 },
): CadenceRepositories {
  const appId = config.appId ?? "cadencelens";

  const makeAdapter = <T>(collection: string): StorageAdapter<T> => {
    if (config.tier === 2) {
      return createStorageAdapter<T>({
        tier: 2,
        appId,
        roomCode: config.roomCode,
        roomSecret: config.roomSecret,
        collection,
      });
    }
    if (config.useTauriFile) {
      return createStorageAdapter<T>({
        tier: 1,
        appId,
        collection,
        useTauriFile: true,
        invokeFn: config.invokeFn,
      });
    }
    return createStorageAdapter<T>({
      tier: 1,
      appId,
      collection,
      useTauriFile: false,
    });
  };

  return {
    sessions: new SessionRepository(makeAdapter<CaptureSession>("sessions")),
    pairedDevices: new PairedDeviceRepository(
      makeAdapter<PairedDevice>("paired_devices"),
    ),
    appliedHacks: new AppliedHackRepository(
      makeAdapter<AppliedHackRecord>("applied_hacks"),
    ),
    settings: new SettingsRepository(makeAdapter<AppSettings>("settings")),
  };
}
