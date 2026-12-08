import type { DictCache } from "../g2p";

export interface RecordingChunkStore {
  readonly isPersistent: boolean;
  readonly unavailableReason: string | null;
  clearActiveRecording(): Promise<void>;
  writeClausePcm16(clauseId: number, pcm16Bytes: Uint8Array): Promise<void>;
  getOrderedClauseParts(clauseIds: number[]): Promise<{ parts: BlobPart[]; totalBytes: number }>;
  cachedClauseIds(): number[];
}

interface SyncAccessHandleLike {
  truncate(newSize: number): void;
  write(buffer: ArrayBufferView, options?: { at?: number }): number;
  flush(): void;
  close(): void;
}

type OpfsFileHandleWithSync = Omit<FileSystemFileHandle, "createSyncAccessHandle"> & {
  createSyncAccessHandle?: () => Promise<SyncAccessHandleLike>;
};

/**
 * Safari-safe and Chromium-safe OPFS workspace isolating permanent model/voice/G2P
 * cache (`/cache/`) from the single active-recording slot (`/active-recording/`).
 *
 * Writes use worker-only `createSyncAccessHandle()` whenever exposed (closing the
 * handle immediately so Safari/WebKit `getFile()` WAV Blob assembly works cleanly).
 */
export class OpfsWorkspace implements DictCache, RecordingChunkStore {
  private cacheDir: FileSystemDirectoryHandle | null = null;
  private recordingDir: FileSystemDirectoryHandle | null = null;
  private readonly writtenClauses = new Map<number, number>();
  private _isPersistent = false;
  private _unavailableReason: string | null = null;

  get isPersistent(): boolean {
    return this._isPersistent;
  }

  get unavailableReason(): string | null {
    return this._unavailableReason;
  }

  async init(
    getDirectoryFn?: () => Promise<FileSystemDirectoryHandle>
  ): Promise<void> {
    try {
      const opener =
        getDirectoryFn ??
        (typeof navigator !== "undefined" && navigator.storage?.getDirectory
          ? () => navigator.storage.getDirectory()
          : null);

      if (!opener) {
        this._isPersistent = false;
        this._unavailableReason = "Browser storage (OPFS) is unavailable in this session.";
        return;
      }

      const root = await opener();
      this.cacheDir = await root.getDirectoryHandle("cache", { create: true });
      this.recordingDir = await root.getDirectoryHandle("active-recording", { create: true });
      this._isPersistent = true;
      this._unavailableReason = null;

      await this.clearActiveRecording();
    } catch (err) {
      this._isPersistent = false;
      const msg = err instanceof Error ? err.message : String(err);
      this._unavailableReason = `Local disk storage restricted (${msg}); live streaming remains active without full-file download.`;
      this.cacheDir = null;
      this.recordingDir = null;
    }
  }

  private async writeBytesToHandle(handle: OpfsFileHandleWithSync, data: Uint8Array): Promise<void> {
    if (typeof handle.createSyncAccessHandle === "function") {
      const access = await handle.createSyncAccessHandle();
      try {
        access.truncate(0);
        const written = access.write(data, { at: 0 });
        if (written !== data.byteLength) {
          throw new Error(`Short OPFS write (${written}/${data.byteLength} bytes)`);
        }
        access.flush();
      } finally {
        access.close();
      }
      return;
    }
    const writable = await handle.createWritable();
    try {
      await writable.write(data as unknown as FileSystemWriteChunkType);
      await writable.close();
    } catch (err) {
      await writable.abort().catch(() => {});
      throw err;
    }
  }

  async get(key: string): Promise<Uint8Array | null> {
    if (!this.cacheDir) return null;
    try {
      const fh = await this.cacheDir.getFileHandle(sanitizeFilename(key));
      const file = await fh.getFile();
      return new Uint8Array(await file.arrayBuffer());
    } catch {
      return null;
    }
  }

  async deleteCacheEntry(key: string): Promise<void> {
    if (!this.cacheDir) return;
    await this.cacheDir.removeEntry(sanitizeFilename(key)).catch(() => {});
  }

  async set(key: string, data: Uint8Array): Promise<void> {
    if (!this.cacheDir) return;
    const safeName = sanitizeFilename(key);
    try {
      const fh = (await this.cacheDir.getFileHandle(safeName, {
        create: true,
      })) as OpfsFileHandleWithSync;
      await this.writeBytesToHandle(fh, data);
    } catch (err) {
      await this.cacheDir.removeEntry(safeName).catch(() => {});
      this.handleStorageFailure(err);
    }
  }

  async hasCacheEntry(key: string, minBytes = 1): Promise<boolean> {
    if (!this.cacheDir) return false;
    try {
      const fh = await this.cacheDir.getFileHandle(sanitizeFilename(key));
      const file = await fh.getFile();
      return file.size >= minBytes;
    } catch {
      return false;
    }
  }

  async clearActiveRecording(): Promise<void> {
    this.writtenClauses.clear();
    if (!this.recordingDir) return;
    try {
      const dir = this.recordingDir as FileSystemDirectoryHandle & {
        keys?: () => AsyncIterable<string>;
      };
      if (typeof dir.keys === "function") {
        const names: string[] = [];
        for await (const name of dir.keys()) {
          names.push(name);
        }
        await Promise.all(names.map((name) => this.recordingDir!.removeEntry(name).catch(() => {})));
      }
    } catch {
      // Ignore cleanup errors on restricted storage handles.
    }
  }

  async writeClausePcm16(clauseId: number, pcm16Bytes: Uint8Array): Promise<void> {
    if (!this.recordingDir || !this._isPersistent) return;
    try {
      const fh = (await this.recordingDir.getFileHandle(`clause_${clauseId}.pcm`, {
        create: true,
      })) as OpfsFileHandleWithSync;
      await this.writeBytesToHandle(fh, pcm16Bytes);
      this.writtenClauses.set(clauseId, pcm16Bytes.byteLength);
    } catch (err) {
      this.handleStorageFailure(err);
    }
  }

  cachedClauseIds(): number[] {
    return Array.from(this.writtenClauses.keys()).sort((a, b) => a - b);
  }

  async getOrderedClauseParts(clauseIds: number[]): Promise<{ parts: BlobPart[]; totalBytes: number }> {
    if (!this.recordingDir || !this._isPersistent) {
      throw new Error(this._unavailableReason ?? "OPFS recording storage unavailable");
    }
    const dir = this.recordingDir;
    const files = await Promise.all(
      clauseIds.map(async (id) => {
        const fh = await dir.getFileHandle(`clause_${id}.pcm`);
        return fh.getFile();
      })
    );
    let totalBytes = 0;
    for (const file of files) {
      totalBytes += file.size;
    }
    return { parts: files, totalBytes };
  }

  private handleStorageFailure(err: unknown): void {
    const msg = err instanceof Error ? err.message : String(err);
    this._isPersistent = false;
    this._unavailableReason = `Browser storage quota or permission error (${msg}); live streaming continues without full-file download.`;
    this.recordingDir = null;
  }
}

export class MemoryRecordingStore implements RecordingChunkStore {
  private readonly chunks = new Map<number, Uint8Array>();
  readonly isPersistent = true;
  readonly unavailableReason: string | null = null;

  async clearActiveRecording(): Promise<void> {
    this.chunks.clear();
  }

  async writeClausePcm16(clauseId: number, pcm16Bytes: Uint8Array): Promise<void> {
    this.chunks.set(clauseId, pcm16Bytes.slice());
  }

  cachedClauseIds(): number[] {
    return Array.from(this.chunks.keys()).sort((a, b) => a - b);
  }

  async getOrderedClauseParts(clauseIds: number[]): Promise<{ parts: BlobPart[]; totalBytes: number }> {
    const parts: BlobPart[] = [];
    let totalBytes = 0;
    for (const id of clauseIds) {
      const chunk = this.chunks.get(id);
      if (!chunk) throw new Error(`Missing synthesized clause ${id}`);
      parts.push(chunk as unknown as BlobPart);
      totalBytes += chunk.byteLength;
    }
    return { parts, totalBytes };
  }
}

function sanitizeFilename(key: string): string {
  return key.replace(/[^a-zA-Z0-9._-]/g, "_");
}
