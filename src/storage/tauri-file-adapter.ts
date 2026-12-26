/**
 * Tier 1 Native File Adapter: Atomic app_data_dir JSON persistence via Tauri v2 commands
 * plus safe native export file write helpers.
 */
import type {
  ChangeListener,
  PortableBundle,
  StorageAdapter,
  StoredRecord,
} from "./types";

export type TauriInvokeFn = <R = unknown>(
  cmd: string,
  args?: Record<string, unknown>,
) => Promise<R>;

const STORAGE_FILENAME_RE = /^[a-zA-Z0-9_-]{1,64}\.json$/;
const EXPORT_FILENAME_RE = /^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,127}\.(json|html|pdf)$/;

export function assertValidStorageFilename(filename: string): string {
  if (
    !STORAGE_FILENAME_RE.test(filename) ||
    filename.includes("..") ||
    filename.startsWith(".")
  ) {
    throw new Error(`Invalid storage filename: ${filename}`);
  }
  return filename;
}

export function assertValidExportFilename(filename: string): string {
  if (
    !EXPORT_FILENAME_RE.test(filename) ||
    filename.includes("..") ||
    filename.includes("/") ||
    filename.includes("\\")
  ) {
    throw new Error(`Invalid export filename: ${filename}`);
  }
  return filename;
}

async function defaultInvoke<R = unknown>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<R> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<R>(cmd, args);
}

export interface TauriFileAdapterOptions {
  appId: string;
  collection: string;
  invokeFn?: TauriInvokeFn;
}

export class TauriFileAdapter<T = Record<string, unknown>>
  implements StorageAdapter<T>
{
  readonly tier = 1 as const;
  readonly filename: string;
  private readonly appId: string;
  private readonly invokeFn: TauriInvokeFn;
  private readonly listeners = new Set<ChangeListener<T>>();
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(opts: TauriFileAdapterOptions) {
    this.appId = opts.appId;
    const safeApp = opts.appId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const safeCol = opts.collection.replace(/[^a-zA-Z0-9_-]/g, "_");
    this.filename = assertValidStorageFilename(`${safeApp}-${safeCol}.json`);
    this.invokeFn = opts.invokeFn ?? defaultInvoke;
  }

  private enqueue<R>(task: () => Promise<R>): Promise<R> {
    const run = this.writeQueue.then(task, task);
    this.writeQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async readMap(): Promise<Record<string, StoredRecord<T>>> {
    const raw = await this.invokeFn<string | null>("read_storage_file", {
      filename: this.filename,
    });
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as Record<string, StoredRecord<T>>;
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  private async writeMap(map: Record<string, StoredRecord<T>>): Promise<void> {
    const serialized = JSON.stringify(map);
    await this.invokeFn<void>("write_storage_file", {
      filename: this.filename,
      contents: serialized,
    });
    const sorted = this.sortRecords(map);
    for (const fn of this.listeners) fn(sorted);
  }

  private sortRecords(map: Record<string, StoredRecord<T>>): StoredRecord<T>[] {
    return Object.values(map).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
  }

  async list(): Promise<StoredRecord<T>[]> {
    return this.sortRecords(await this.readMap());
  }

  async get(id: string): Promise<StoredRecord<T> | null> {
    const map = await this.readMap();
    return map[id] ?? null;
  }

  async upsert(id: string, data: T): Promise<StoredRecord<T>> {
    return this.enqueue(async () => {
      const map = await this.readMap();
      const rec: StoredRecord<T> = {
        id,
        updatedAt: new Date().toISOString(),
        data,
      };
      map[id] = rec;
      await this.writeMap(map);
      return rec;
    });
  }

  async remove(id: string): Promise<boolean> {
    return this.enqueue(async () => {
      const map = await this.readMap();
      if (!(id in map)) return false;
      delete map[id];
      await this.writeMap(map);
      return true;
    });
  }

  async clearAll(): Promise<boolean> {
    return this.enqueue(async () => {
      const deleted = await this.invokeFn<boolean>("delete_storage_file", {
        filename: this.filename,
      });
      for (const fn of this.listeners) fn([]);
      return deleted;
    });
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
      appId: this.appId,
      exportedAt: new Date().toISOString(),
      records: await this.list(),
    };
  }

  async importBundle(
    bundle: PortableBundle<T>,
    mode: "merge" | "replace" = "merge",
  ): Promise<number> {
    if (!bundle || bundle.schemaVersion !== 1 || !Array.isArray(bundle.records)) {
      throw new Error("Invalid portable bundle");
    }
    return this.enqueue(async () => {
      const map: Record<string, StoredRecord<T>> =
        mode === "replace" ? {} : await this.readMap();
      let count = 0;
      for (const rec of bundle.records) {
        if (!rec || typeof rec.id !== "string" || typeof rec.updatedAt !== "string") {
          continue;
        }
        const prev = map[rec.id];
        if (!prev || rec.updatedAt >= prev.updatedAt) {
          map[rec.id] = rec;
          count += 1;
        }
      }
      await this.writeMap(map);
      return count;
    });
  }
}

/**
 * Safely writes a UTF-8 export artifact (.json or .html) to the canonicalized
 * app_data_dir/exports directory via the Rust storage_cmd boundary.
 */
export async function writeSafeExportFile(
  filename: string,
  contents: string,
  invokeFn: TauriInvokeFn = defaultInvoke,
): Promise<string> {
  const safeName = assertValidExportFilename(filename);
  return invokeFn<string>("write_export_file", {
    filename: safeName,
    contents,
  });
}

/**
 * Safely writes binary export bytes (.pdf) to the canonicalized
 * app_data_dir/exports directory via the Rust storage_cmd boundary.
 */
export async function writeSafeExportBytes(
  filename: string,
  bytes: Uint8Array,
  invokeFn: TauriInvokeFn = defaultInvoke,
): Promise<string> {
  const safeName = assertValidExportFilename(filename);
  return invokeFn<string>("write_export_bytes", {
    filename: safeName,
    bytes: Array.from(bytes),
  });
}
