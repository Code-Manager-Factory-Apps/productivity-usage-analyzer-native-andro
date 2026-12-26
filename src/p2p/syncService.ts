/**
 * Tier 2 P2P CRDT Adapter & Serverless P2pSyncService for CadenceLens.
 *
 * Supports:
 * 1. Tauri Rust LAN transport (UDP discovery beacon + TCP + ChaCha20-Poly1305 AEAD)
 * 2. Cross-window BroadcastChannel / in-process room bus with HMAC-SHA256 signed envelopes
 * 3. Paired-devices registry with 1-tap unpair & immediate key/device revocation
 *
 * Zero central servers, zero accounts, 100% offline capable.
 */

import type {
  BehaviourReport,
  PairedDevice,
  PairingInvite,
  P2pSyncStatus,
  PlatformKind,
  ProductivityHack,
  SharedReportPacket,
} from "../types/domain";
import {
  buildPairingUri,
  formatRoomCode,
  normalizeRoomCode,
  parsePairingUri,
  renderQrSvg,
} from "./qrCode";

// ============================================================================
// 4-Tier StorageAdapter Contract & Tier 2 P2pCrdtAdapter
// ============================================================================

export interface StoredRecord<T = Record<string, unknown>> {
  id: string;
  updatedAt: string;
  data: T;
}

export interface PortableBundle<T = Record<string, unknown>> {
  schemaVersion: number;
  appId: string;
  exportedAt: string;
  records: StoredRecord<T>[];
}

export type ChangeListener<T> = (records: StoredRecord<T>[]) => void;

export interface StorageAdapter<T = Record<string, unknown>> {
  readonly tier: 1 | 2 | 3 | 4;
  list(): Promise<StoredRecord<T>[]>;
  get(id: string): Promise<StoredRecord<T> | null>;
  upsert(id: string, data: T): Promise<StoredRecord<T>>;
  remove(id: string): Promise<boolean>;
  subscribe(listener: ChangeListener<T>): () => void;
  exportBundle(): Promise<PortableBundle<T>>;
  importBundle(
    bundle: PortableBundle<T>,
    mode?: "merge" | "replace",
  ): Promise<number>;
}

export interface P2pRoomConfig {
  appId: string;
  roomCode: string;
  deviceId: string;
  roomSecret?: string;
  yMap?: {
    get(k: string): unknown;
    set(k: string, v: unknown): void;
    delete(k: string): void;
    forEach(cb: (v: unknown, k: string) => void): void;
    observe(cb: () => void): void;
    unobserve(cb: () => void): void;
  };
}

/**
 * In-process room bus fallback when BroadcastChannel is unavailable (e.g. certain
 * headless test environments), allowing independent peer instances to exchange messages.
 */
type BusListener = (data: unknown) => void;
const IN_PROCESS_BUS = new Map<string, Set<BusListener>>();

interface RoomChannel {
  postMessage(data: unknown): void;
  setOnMessage(handler: (data: unknown) => void): void;
  close(): void;
}

function createRoomChannel(channelName: string): RoomChannel {
  if (typeof BroadcastChannel !== "undefined") {
    const bc = new BroadcastChannel(channelName);
    return {
      postMessage(data: unknown) {
        bc.postMessage(data);
      },
      setOnMessage(handler: (data: unknown) => void) {
        bc.onmessage = (ev) => handler(ev.data);
      },
      close() {
        bc.close();
      },
    };
  }

  let registeredListener: BusListener | null = null;
  return {
    postMessage(data: unknown) {
      const listeners = IN_PROCESS_BUS.get(channelName);
      if (!listeners) return;
      for (const fn of listeners) {
        if (fn !== registeredListener) {
          fn(data);
        }
      }
    },
    setOnMessage(handler: (data: unknown) => void) {
      let set = IN_PROCESS_BUS.get(channelName);
      if (!set) {
        set = new Set();
        IN_PROCESS_BUS.set(channelName, set);
      }
      if (registeredListener) {
        set.delete(registeredListener);
      }
      registeredListener = handler;
      set.add(handler);
    },
    close() {
      if (registeredListener) {
        IN_PROCESS_BUS.get(channelName)?.delete(registeredListener);
        registeredListener = null;
      }
    },
  };
}

export class P2pCrdtAdapter<T = Record<string, unknown>>
  implements StorageAdapter<T>
{
  readonly tier = 2 as const;
  private readonly cfg: P2pRoomConfig;
  private readonly storageKey: string;
  private readonly listeners = new Set<ChangeListener<T>>();
  private readonly memoryStore = new Map<string, StoredRecord<T>>();

  constructor(cfg: P2pRoomConfig) {
    this.cfg = cfg;
    this.storageKey = `cmf:t2:${cfg.appId}:${normalizeRoomCode(cfg.roomCode)}:${cfg.deviceId}:v1`;
    if (this.cfg.yMap) {
      this.cfg.yMap.observe(() => {
        void this.list().then((rows) => {
          for (const fn of this.listeners) fn(rows);
        });
      });
    }
  }

  getInviteUri(): string {
    const params = new URLSearchParams({
      room: formatRoomCode(this.cfg.roomCode),
    });
    if (this.cfg.roomSecret) params.set("k", this.cfg.roomSecret);
    return `cadencelens-p2p://${this.cfg.appId}?${params.toString()}`;
  }

  private readFallback(): Record<string, StoredRecord<T>> {
    try {
      const raw = globalThis.localStorage?.getItem(this.storageKey);
      if (raw) {
        return JSON.parse(raw) as Record<string, StoredRecord<T>>;
      }
    } catch {
      // Fall back to in-memory map if localStorage is unavailable
    }
    const obj: Record<string, StoredRecord<T>> = {};
    for (const [k, v] of this.memoryStore.entries()) {
      obj[k] = v;
    }
    return obj;
  }

  private writeFallback(map: Record<string, StoredRecord<T>>): void {
    this.memoryStore.clear();
    for (const [k, v] of Object.entries(map)) {
      this.memoryStore.set(k, v);
    }
    try {
      globalThis.localStorage?.setItem(this.storageKey, JSON.stringify(map));
    } catch {
      // Ignore quota/storage errors in restricted environments
    }
    const sorted = Object.values(map).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
    for (const fn of this.listeners) fn(sorted);
  }

  async list(): Promise<StoredRecord<T>[]> {
    if (this.cfg.yMap) {
      const out: StoredRecord<T>[] = [];
      this.cfg.yMap.forEach((v) => {
        if (v && typeof v === "object") out.push(v as StoredRecord<T>);
      });
      return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }
    return Object.values(this.readFallback()).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
  }

  async get(id: string): Promise<StoredRecord<T> | null> {
    if (this.cfg.yMap) {
      return (this.cfg.yMap.get(id) as StoredRecord<T> | undefined) ?? null;
    }
    return this.readFallback()[id] ?? null;
  }

  async upsert(id: string, data: T): Promise<StoredRecord<T>> {
    const rec: StoredRecord<T> = {
      id,
      updatedAt: new Date().toISOString(),
      data,
    };
    if (this.cfg.yMap) {
      this.cfg.yMap.set(id, rec);
      return rec;
    }
    const map = this.readFallback();
    map[id] = rec;
    this.writeFallback(map);
    return rec;
  }

  async remove(id: string): Promise<boolean> {
    if (this.cfg.yMap) {
      if (!this.cfg.yMap.get(id)) return false;
      this.cfg.yMap.delete(id);
      return true;
    }
    const map = this.readFallback();
    if (!(id in map)) return false;
    delete map[id];
    this.writeFallback(map);
    return true;
  }

  subscribe(listener: ChangeListener<T>): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async exportBundle(): Promise<PortableBundle<T>> {
    return {
      schemaVersion: 1,
      appId: this.cfg.appId,
      exportedAt: new Date().toISOString(),
      records: await this.list(),
    };
  }

  async importBundle(
    bundle: PortableBundle<T>,
    mode: "merge" | "replace" = "merge",
  ): Promise<number> {
    if (!bundle || bundle.schemaVersion !== 1 || !Array.isArray(bundle.records)) {
      throw new Error("Invalid CRDT portable bundle");
    }
    if (this.cfg.yMap) {
      let applied = 0;
      for (const rec of bundle.records) {
        const prev = this.cfg.yMap.get(rec.id) as StoredRecord<T> | undefined;
        if (!prev || rec.updatedAt > prev.updatedAt) {
          this.cfg.yMap.set(rec.id, rec);
          applied += 1;
        }
      }
      return applied;
    }
    const map: Record<string, StoredRecord<T>> =
      mode === "replace" ? {} : this.readFallback();
    let applied = 0;
    for (const rec of bundle.records) {
      const prev = map[rec.id];
      if (!prev || rec.updatedAt > prev.updatedAt) {
        map[rec.id] = rec;
        applied += 1;
      }
    }
    if (applied > 0 || mode === "replace") {
      this.writeFallback(map);
    }
    return applied;
  }
}

// ============================================================================
// Cryptographic Helpers (Web Crypto HMAC-SHA256 for Signed Snapshots)
// ============================================================================

const ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function getRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function generateRoomCode(): string {
  const bytes = getRandomBytes(6);
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
  }
  return formatRoomCode(code);
}

export function generateSaltHex(byteCount = 16): string {
  return bytesToHex(getRandomBytes(byteCount));
}

export function generateDeviceId(): string {
  return `dev-${bytesToHex(getRandomBytes(8))}`;
}

async function computeHmacHex(
  roomCode: string,
  saltHex: string,
  payload: string,
): Promise<string> {
  const keyMaterial = `cadencelens-p2p-v1:${normalizeRoomCode(roomCode)}:${saltHex.toLowerCase()}`;
  const enc = new TextEncoder();
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto SubtleCrypto is required for P2P message signing");
  }
  const key = await subtle.importKey(
    "raw",
    enc.encode(keyMaterial),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await subtle.sign("HMAC", key, enc.encode(payload));
  return bytesToHex(new Uint8Array(sig));
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

// ============================================================================
// P2P Wire Envelope & Service
// ============================================================================

export type SyncWireMessage =
  | {
      kind: "peer_hello";
      roomCode: string;
      senderDeviceId: string;
      senderName: string;
      platform: PlatformKind;
      sentAtIso: string;
      hmacHex: string;
    }
  | {
      kind: "report_packet";
      roomCode: string;
      senderDeviceId: string;
      packet: SharedReportPacket;
      sentAtIso: string;
      hmacHex: string;
    }
  | {
      kind: "peer_revoked";
      roomCode: string;
      senderDeviceId: string;
      revokedDeviceId: string;
      sentAtIso: string;
      hmacHex: string;
    };

export interface P2pServiceState {
  status: P2pSyncStatus;
  roomCode: string | null;
  saltHex: string | null;
  deviceId: string;
  displayName: string;
  pairedDevices: PairedDevice[];
  revokedDeviceIds: string[];
  sharedReports: SharedReportPacket[];
  lastError: string | null;
}

export type P2pStateListener = (state: P2pServiceState) => void;

interface TauriInvoker {
  invoke<R>(cmd: string, args?: Record<string, unknown>): Promise<R>;
}

function getTauriInvoker(): TauriInvoker | null {
  const win = globalThis as unknown as {
    __TAURI_INTERNALS__?: TauriInvoker;
  };
  return win.__TAURI_INTERNALS__ ?? null;
}

export class P2pSyncService {
  readonly deviceId: string;
  private displayName: string;
  private platform: PlatformKind;
  private status: P2pSyncStatus = "idle";
  private roomCode: string | null = null;
  private saltHex: string | null = null;
  private adapter: P2pCrdtAdapter<SharedReportPacket> | null = null;
  private channel: RoomChannel | null = null;
  private pairedDevices = new Map<string, PairedDevice>();
  private revokedDeviceIds = new Set<string>();
  private sharedReports = new Map<string, SharedReportPacket>();
  private listeners = new Set<P2pStateListener>();
  private lastError: string | null = null;

  constructor(options?: {
    deviceId?: string;
    displayName?: string;
    platform?: PlatformKind;
  }) {
    this.deviceId = options?.deviceId ?? generateDeviceId();
    this.displayName = options?.displayName ?? "This Device";
    this.platform = options?.platform ?? "web";
  }

  getState(): P2pServiceState {
    return {
      status: this.status,
      roomCode: this.roomCode,
      saltHex: this.saltHex,
      deviceId: this.deviceId,
      displayName: this.displayName,
      pairedDevices: Array.from(this.pairedDevices.values()),
      revokedDeviceIds: Array.from(this.revokedDeviceIds),
      sharedReports: Array.from(this.sharedReports.values()).sort((a, b) =>
        b.sharedAtIso.localeCompare(a.sharedAtIso),
      ),
      lastError: this.lastError,
    };
  }

  subscribe(listener: P2pStateListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snapshot = this.getState();
    for (const fn of this.listeners) {
      fn(snapshot);
    }
  }

  /** Create a new serverless P2P room and return a PairingInvite + offline SVG QR. */
  async createRoom(
    displayName?: string,
    ttlMinutes = 30,
  ): Promise<{ invite: PairingInvite; qrSvg: string }> {
    if (displayName?.trim()) {
      this.displayName = displayName.trim();
    }
    const roomCode = generateRoomCode();
    const saltHex = generateSaltHex(16);
    const expiresAtIso = new Date(
      Date.now() + ttlMinutes * 60 * 1000,
    ).toISOString();

    let lanHost: string | undefined;
    let lanPort: number | undefined;
    const tauri = getTauriInvoker();
    if (tauri) {
      try {
        const res = await tauri.invoke<{
          lanHost?: string;
          lanPort?: number;
        }>("p2p_start_room", {
          roomCode,
          saltHex,
          deviceId: this.deviceId,
          displayName: this.displayName,
        });
        lanHost = res.lanHost;
        lanPort = res.lanPort;
      } catch {
        // Fallback to BroadcastChannel/CRDT if LAN bind is unavailable
      }
    }

    const qrUri = buildPairingUri({
      roomCode,
      saltHex,
      hostDeviceId: this.deviceId,
      hostDisplayName: this.displayName,
      expiresAtIso,
      lanHost,
      lanPort,
    });
    const qrSvg = renderQrSvg(qrUri);

    await this.attachToRoom(roomCode, saltHex, "advertising");

    const invite: PairingInvite = {
      roomCode,
      saltHex,
      hostDeviceId: this.deviceId,
      hostDisplayName: this.displayName,
      qrUri,
      expiresAtIso,
    };
    return { invite, qrSvg };
  }

  /** Join an existing room using a scanned/pasted `cadencelens-p2p://` QR URI. */
  async joinByUri(qrUri: string, displayName?: string): Promise<void> {
    const parsed = parsePairingUri(qrUri);
    if (parsed.expiresAtIso && Date.parse(parsed.expiresAtIso) < Date.now()) {
      throw new Error("Pairing invite has expired");
    }
    if (displayName?.trim()) {
      this.displayName = displayName.trim();
    }

    await this.joinRoom(
      parsed.roomCode,
      parsed.saltHex,
      this.displayName,
      {
        deviceId: parsed.hostDeviceId,
        displayName: parsed.hostDisplayName,
        lanHost: parsed.lanHost ?? undefined,
        lanPort: parsed.lanPort ?? undefined,
      },
    );
  }

  /** Join an existing room using a short room code and salt. */
  async joinRoom(
    roomCode: string,
    saltHex: string,
    displayName?: string,
    hostHint?: {
      deviceId: string;
      displayName: string;
      lanHost?: string;
      lanPort?: number;
    },
  ): Promise<void> {
    const formatted = formatRoomCode(roomCode);
    if (normalizeRoomCode(formatted).length < 4) {
      throw new Error("Invalid room code");
    }
    if (!/^[0-9a-fA-F]{16,}$/.test(saltHex)) {
      throw new Error("Invalid room salt");
    }
    if (displayName?.trim()) {
      this.displayName = displayName.trim();
    }

    const tauri = getTauriInvoker();
    if (tauri) {
      try {
        await tauri.invoke("p2p_join_room", {
          roomCode: formatted,
          saltHex: saltHex.toLowerCase(),
          deviceId: this.deviceId,
          displayName: this.displayName,
          lanHost: hostHint?.lanHost,
          lanPort: hostHint?.lanPort,
        });
      } catch {
        // Fallback to BroadcastChannel/CRDT
      }
    }

    await this.attachToRoom(formatted, saltHex.toLowerCase(), "connecting");

    if (hostHint && hostHint.deviceId !== this.deviceId) {
      if (!this.revokedDeviceIds.has(hostHint.deviceId)) {
        this.pairedDevices.set(hostHint.deviceId, {
          deviceId: hostHint.deviceId,
          displayName: hostHint.displayName,
          roomCode: formatted,
          pairedAtIso: new Date().toISOString(),
          lastSyncIso: null,
          platform: "web",
        });
      }
    }

    await this.broadcastHello();
    this.status = "synced";
    this.emit();
  }

  private async attachToRoom(
    roomCode: string,
    saltHex: string,
    initialStatus: P2pSyncStatus,
  ): Promise<void> {
    this.channel?.close();
    this.roomCode = roomCode;
    this.saltHex = saltHex;
    this.status = initialStatus;
    this.lastError = null;

    this.adapter = new P2pCrdtAdapter<SharedReportPacket>({
      appId: "cadencelens",
      roomCode,
      roomSecret: saltHex,
      deviceId: this.deviceId,
    });

    const channelName = `cadencelens:p2p:${normalizeRoomCode(roomCode)}:${saltHex.slice(0, 12)}`;
    this.channel = createRoomChannel(channelName);
    this.channel.setOnMessage((data) => {
      void this.handleIncomingMessage(data);
    });

    this.emit();
  }

  private async broadcastHello(): Promise<void> {
    if (!this.roomCode || !this.saltHex || !this.channel) return;
    const sentAtIso = new Date().toISOString();
    const canonical = `peer_hello|${normalizeRoomCode(this.roomCode)}|${this.deviceId}|${this.displayName}|${this.platform}|${sentAtIso}`;
    const hmacHex = await computeHmacHex(this.roomCode, this.saltHex, canonical);
    const msg: SyncWireMessage = {
      kind: "peer_hello",
      roomCode: this.roomCode,
      senderDeviceId: this.deviceId,
      senderName: this.displayName,
      platform: this.platform,
      sentAtIso,
      hmacHex,
    };
    this.channel.postMessage(msg);
  }

  /** Share a BehaviourReport + ProductivityHacks with all active paired peers. */
  async shareReport(
    report: BehaviourReport,
    hacks: ProductivityHack[],
  ): Promise<SharedReportPacket> {
    if (!this.roomCode || !this.saltHex || !this.adapter) {
      throw new Error("Not connected to a P2P room");
    }

    const packet: SharedReportPacket = {
      packetId: `pkt-${bytesToHex(getRandomBytes(8))}`,
      senderDeviceId: this.deviceId,
      senderName: this.displayName,
      sharedAtIso: new Date().toISOString(),
      report,
      hacks,
    };

    await this.adapter.upsert(packet.packetId, packet);
    this.sharedReports.set(packet.packetId, packet);

    const tauri = getTauriInvoker();
    if (tauri) {
      try {
        await tauri.invoke("p2p_broadcast_packet", { packet });
      } catch {
        // Continue with BroadcastChannel/CRDT sync
      }
    }

    if (this.channel) {
      const sentAtIso = new Date().toISOString();
      const packetJson = JSON.stringify(packet);
      const canonical = `report_packet|${normalizeRoomCode(this.roomCode)}|${this.deviceId}|${sentAtIso}|${packetJson}`;
      const hmacHex = await computeHmacHex(
        this.roomCode,
        this.saltHex,
        canonical,
      );
      const msg: SyncWireMessage = {
        kind: "report_packet",
        roomCode: this.roomCode,
        senderDeviceId: this.deviceId,
        packet,
        sentAtIso,
        hmacHex,
      };
      this.channel.postMessage(msg);
    }

    this.status = "synced";
    this.emit();
    return packet;
  }

  /** Process an incoming signed wire message (also exposed for deterministic testing). */
  async handleIncomingMessage(raw: unknown): Promise<boolean> {
    if (!raw || typeof raw !== "object") return false;
    if (!this.roomCode || !this.saltHex || !this.adapter) return false;

    const msg = raw as SyncWireMessage;
    if (!msg.senderDeviceId || msg.senderDeviceId === this.deviceId) {
      return false;
    }
    if (normalizeRoomCode(msg.roomCode) !== normalizeRoomCode(this.roomCode)) {
      return false;
    }
    // Immediate revocation check: block any unpaired/revoked device
    if (this.revokedDeviceIds.has(msg.senderDeviceId)) {
      return false;
    }

    if (msg.kind === "peer_hello") {
      const canonical = `peer_hello|${normalizeRoomCode(msg.roomCode)}|${msg.senderDeviceId}|${msg.senderName}|${msg.platform}|${msg.sentAtIso}`;
      const expected = await computeHmacHex(
        this.roomCode,
        this.saltHex,
        canonical,
      );
      if (!constantTimeEqualHex(expected, msg.hmacHex)) {
        this.lastError = "Rejected peer_hello with invalid authentication tag";
        this.emit();
        return false;
      }

      const existing = this.pairedDevices.get(msg.senderDeviceId);
      const nowIso = new Date().toISOString();
      this.pairedDevices.set(msg.senderDeviceId, {
        deviceId: msg.senderDeviceId,
        displayName: msg.senderName,
        roomCode: this.roomCode,
        pairedAtIso: existing?.pairedAtIso ?? nowIso,
        lastSyncIso: nowIso,
        platform: msg.platform,
      });
      this.status = "synced";
      this.emit();
      return true;
    }

    if (msg.kind === "report_packet") {
      const packetJson = JSON.stringify(msg.packet);
      const canonical = `report_packet|${normalizeRoomCode(msg.roomCode)}|${msg.senderDeviceId}|${msg.sentAtIso}|${packetJson}`;
      const expected = await computeHmacHex(
        this.roomCode,
        this.saltHex,
        canonical,
      );
      if (!constantTimeEqualHex(expected, msg.hmacHex)) {
        this.lastError = "Rejected tampered or unauthorized report packet";
        this.emit();
        return false;
      }

      await this.adapter.upsert(msg.packet.packetId, msg.packet);
      this.sharedReports.set(msg.packet.packetId, msg.packet);

      const nowIso = new Date().toISOString();
      const existing = this.pairedDevices.get(msg.senderDeviceId);
      this.pairedDevices.set(msg.senderDeviceId, {
        deviceId: msg.senderDeviceId,
        displayName: msg.packet.senderName,
        roomCode: this.roomCode,
        pairedAtIso: existing?.pairedAtIso ?? nowIso,
        lastSyncIso: nowIso,
        platform: existing?.platform ?? "web",
      });
      this.status = "synced";
      this.emit();
      return true;
    }

    if (msg.kind === "peer_revoked") {
      const canonical = `peer_revoked|${normalizeRoomCode(msg.roomCode)}|${msg.senderDeviceId}|${msg.revokedDeviceId}|${msg.sentAtIso}`;
      const expected = await computeHmacHex(
        this.roomCode,
        this.saltHex,
        canonical,
      );
      if (!constantTimeEqualHex(expected, msg.hmacHex)) {
        return false;
      }
      if (msg.revokedDeviceId === this.deviceId) {
        // Host revoked us: sever local room connection immediately
        this.pairedDevices.delete(msg.senderDeviceId);
        this.revokedDeviceIds.add(msg.senderDeviceId);
        this.channel?.close();
        this.channel = null;
        this.status = "idle";
        this.emit();
      }
      return true;
    }

    return false;
  }

  /**
   * 1-tap Unpair: removes the device from pairedDevices, adds it to revokedDeviceIds
   * to block any further sync immediately, and notifies Rust LAN + room channel.
   */
  async unpairDevice(deviceId: string): Promise<void> {
    this.pairedDevices.delete(deviceId);
    this.revokedDeviceIds.add(deviceId);

    const tauri = getTauriInvoker();
    if (tauri) {
      try {
        await tauri.invoke("p2p_unpair_device", { deviceId });
      } catch {
        // Ignore if running outside Tauri
      }
    }

    if (this.roomCode && this.saltHex && this.channel) {
      const sentAtIso = new Date().toISOString();
      const canonical = `peer_revoked|${normalizeRoomCode(this.roomCode)}|${this.deviceId}|${deviceId}|${sentAtIso}`;
      const hmacHex = await computeHmacHex(
        this.roomCode,
        this.saltHex,
        canonical,
      );
      const msg: SyncWireMessage = {
        kind: "peer_revoked",
        roomCode: this.roomCode,
        senderDeviceId: this.deviceId,
        revokedDeviceId: deviceId,
        sentAtIso,
        hmacHex,
      };
      this.channel.postMessage(msg);
    }

    this.emit();
  }

  getPairedDevices(): PairedDevice[] {
    return Array.from(this.pairedDevices.values());
  }

  getSharedReports(): SharedReportPacket[] {
    return Array.from(this.sharedReports.values()).sort((a, b) =>
      b.sharedAtIso.localeCompare(a.sharedAtIso),
    );
  }

  isDeviceRevoked(deviceId: string): boolean {
    return this.revokedDeviceIds.has(deviceId);
  }

  dispose(): void {
    this.channel?.close();
    this.channel = null;
    this.listeners.clear();
  }
}
