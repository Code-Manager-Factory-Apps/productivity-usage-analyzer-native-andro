/**
 * Tier 2: Small Groups (2-30 people, $0 server DB)
 * Serverless P2P CRDT state using LWW map + BroadcastChannel / optional Y.Map room sync
 * with short room code & QR payload. Works 100% offline and auto-merges edits on reconnect.
 */
import type {
  ChangeListener,
  PortableBundle,
  StorageAdapter,
  StoredRecord,
} from "./types";

export interface P2pRoomConfig {
  appId: string;
  roomCode: string;
  roomSecret?: string;
  collection?: string;
  signalingUrls?: string[];
  /** Optional live Y.Map<StoredRecord<T>> from `yjs` + `y-webrtc` + `y-indexeddb` */
  yMap?: {
    get(k: string): unknown;
    set(k: string, v: unknown): void;
    delete(k: string): void;
    forEach(cb: (v: unknown, k: string) => void): void;
    observe(cb: () => void): void;
    unobserve(cb: () => void): void;
  };
}

export class P2pCrdtAdapter<T = Record<string, unknown>>
  implements StorageAdapter<T>
{
  readonly tier = 2 as const;
  private readonly cfg: P2pRoomConfig;
  private readonly storageKey: string;
  private readonly listeners = new Set<ChangeListener<T>>();
  private readonly channel: BroadcastChannel | null;
  private memoryFallback: Record<string, StoredRecord<T>> = {};

  constructor(cfg: P2pRoomConfig) {
    this.cfg = cfg;
    const collection = cfg.collection ?? "default";
    this.storageKey = `cadencelens:t2:${cfg.appId}:${cfg.roomCode}:${collection}:v1`;
    this.channel =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel(this.storageKey)
        : null;
    if (this.channel) {
      this.channel.onmessage = (ev) => {
        if (ev.data && typeof ev.data === "object") {
          void this.importBundle(ev.data as PortableBundle<T>, "merge");
        }
      };
    }
    if (this.cfg.yMap) {
      this.cfg.yMap.observe(() => {
        void this.list().then((rows) => {
          for (const fn of this.listeners) fn(rows);
        });
      });
    }
  }

  /** Generate a shareable QR / invite URI containing room code + optional passphrase */
  getInviteUri(): string {
    const params = new URLSearchParams({ room: this.cfg.roomCode });
    if (this.cfg.roomSecret) params.set("k", this.cfg.roomSecret);
    return `cadencelens-p2p://${this.cfg.appId}?${params.toString()}`;
  }

  private hasLocalStorage(): boolean {
    try {
      return typeof globalThis.localStorage !== "undefined";
    } catch {
      return false;
    }
  }

  private readFallback(): Record<string, StoredRecord<T>> {
    if (!this.hasLocalStorage()) {
      return { ...this.memoryFallback };
    }
    try {
      const raw = globalThis.localStorage.getItem(this.storageKey);
      return raw ? (JSON.parse(raw) as Record<string, StoredRecord<T>>) : {};
    } catch {
      return {};
    }
  }

  private writeFallback(
    map: Record<string, StoredRecord<T>>,
    broadcast = true,
  ): void {
    if (this.hasLocalStorage()) {
      globalThis.localStorage.setItem(this.storageKey, JSON.stringify(map));
    } else {
      this.memoryFallback = { ...map };
    }
    const sorted = Object.values(map).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
    for (const fn of this.listeners) fn(sorted);
    if (broadcast && this.channel) {
      this.channel.postMessage({
        schemaVersion: 1,
        appId: this.cfg.appId,
        exportedAt: new Date().toISOString(),
        records: sorted,
      });
    }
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
    return () => {
      this.listeners.delete(listener);
    };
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
        if (!rec || typeof rec.id !== "string" || typeof rec.updatedAt !== "string") {
          continue;
        }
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
      if (!rec || typeof rec.id !== "string" || typeof rec.updatedAt !== "string") {
        continue;
      }
      const prev = map[rec.id];
      if (!prev || rec.updatedAt > prev.updatedAt) {
        map[rec.id] = rec;
        applied += 1;
      }
    }
    if (applied > 0 || mode === "replace") {
      this.writeFallback(map, false);
    }
    return applied;
  }

  close(): void {
    this.channel?.close();
  }
}
