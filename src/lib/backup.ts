import type { BulkInfo, GooglePhotos, LibraryItem } from "./gphotos";
import {
  dateFolder,
  extFromMime,
  fileNameFromDisposition,
  sanitizeFileName,
  splitExt,
  withSuffix,
} from "./paths";

export interface BackupOptions {
  concurrency: number;
  includeArchived: boolean;
  livePhotoVideos: boolean;
}

export type Phase = "idle" | "scanning" | "downloading" | "done" | "stopped" | "error";

export interface Progress {
  phase: Phase;
  /** Items seen in the library so far. */
  scanned: number;
  /** Items that need downloading this run. */
  total: number;
  done: number;
  failed: number;
  bytes: number;
}

export interface IndexEntry {
  path: string;
  livePath?: string;
  size: number;
  timestamp: number;
  timezoneOffset: number;
  dedupKey: string;
  description?: string;
  savedAt: number;
}

interface BackupIndex {
  version: 1;
  items: Record<string, IndexEntry>;
}

const META_DIR = ".gphotos-backup";
const INDEX_FILE = "index.json";
const INFO_CHUNK = 100;
const MAX_FAIL_STREAK = 10;

export interface BackupCallbacks {
  onProgress(p: Progress): void;
  onLog(level: "info" | "warn" | "error", msg: string): void;
}

/**
 * Mirrors the Google Photos library into a local folder as `YYYY/MM/<file>`.
 *
 * `.gphotos-backup/index.json` maps mediaKey -> local path, so re-runs only
 * download new items. Files are written via createWritable(), which stages to
 * a temp file and only commits on close, so interrupted downloads leave no
 * half-written files behind.
 */
export class BackupRun {
  private abort = new AbortController();
  private index: BackupIndex = { version: 1, items: {} };
  /** Lower-cased relative paths already used, to avoid collisions on case-insensitive FSes. */
  private reserved = new Set<string>();
  private dirCache = new Map<string, Promise<FileSystemDirectoryHandle>>();
  private infoCache = new Map<number, Promise<Map<string, BulkInfo>>>();
  private indexLoaded = false;
  private dirtyCount = 0;
  private flushing: Promise<void> = Promise.resolve();
  private progress: Progress = {
    phase: "idle",
    scanned: 0,
    total: 0,
    done: 0,
    failed: 0,
    bytes: 0,
  };

  constructor(
    private root: FileSystemDirectoryHandle,
    private gp: GooglePhotos,
    private opts: BackupOptions,
    private cb: BackupCallbacks,
  ) {}

  stop() {
    this.abort.abort();
  }

  async run(): Promise<void> {
    try {
      await this.loadIndex();
      const known = Object.keys(this.index.items).length;
      if (known) this.cb.onLog("info", `Index has ${known} items already backed up.`);

      const pending = await this.scan();
      this.update({ phase: "downloading", total: pending.length });
      this.cb.onLog("info", `${pending.length} new items to download.`);

      await this.download(pending);
      await this.flushIndex();
      this.update({ phase: this.abort.signal.aborted ? "stopped" : "done" });
      this.cb.onLog("info", this.abort.signal.aborted ? "Stopped." : "Backup complete.");
    } catch (err) {
      // Never write an index we didn't manage to load: that would wipe it.
      if (this.indexLoaded) await this.flushIndex().catch(() => {});
      if (this.abort.signal.aborted) {
        this.update({ phase: "stopped" });
        this.cb.onLog("info", "Stopped.");
      } else {
        this.update({ phase: "error" });
        this.cb.onLog("error", String(err));
      }
    }
  }

  private lastEmit = 0;

  /** Apply a progress change; `throttle` limits high-frequency (byte count) updates. */
  private update(patch: Partial<Progress>, throttle = false) {
    Object.assign(this.progress, patch);
    const now = Date.now();
    if (throttle && now - this.lastEmit < 250) return;
    this.lastEmit = now;
    this.cb.onProgress({ ...this.progress });
  }

  // ---- index -------------------------------------------------------------

  private async loadIndex() {
    let text = "";
    try {
      const meta = await this.root.getDirectoryHandle(META_DIR);
      text = await (await (await meta.getFileHandle(INDEX_FILE)).getFile()).text();
    } catch (err) {
      if ((err as DOMException).name !== "NotFoundError") throw err;
    }
    // An empty file is left behind when the page is closed mid-save (the file
    // handle is created before the write commits); treat it as "no index".
    if (text.trim()) {
      try {
        const parsed = JSON.parse(text) as BackupIndex;
        if (parsed.version !== 1 || !parsed.items) throw new Error("unknown index format");
        this.index = parsed;
      } catch (err) {
        // Keep the damaged file instead of overwriting it, then start fresh.
        // Files already on disk are re-adopted by name + size, not re-downloaded.
        const backupName = `index.corrupt-${Date.now()}.json`;
        const meta = await this.root.getDirectoryHandle(META_DIR);
        const w = await (await meta.getFileHandle(backupName, { create: true })).createWritable();
        await w.write(text);
        await w.close();
        this.cb.onLog("warn", `Index was unreadable (${String(err)}); saved as ${backupName}.`);
      }
    }
    this.indexLoaded = true;
    for (const e of Object.values(this.index.items)) {
      this.reserved.add(e.path.toLowerCase());
      if (e.livePath) this.reserved.add(e.livePath.toLowerCase());
    }
  }

  private flushIndex(): Promise<void> {
    this.dirtyCount = 0;
    const json = JSON.stringify(this.index);
    // Serialize writes so concurrent flushes never interleave.
    this.flushing = this.flushing.then(async () => {
      const meta = await this.root.getDirectoryHandle(META_DIR, { create: true });
      const w = await (await meta.getFileHandle(INDEX_FILE, { create: true })).createWritable();
      await w.write(json);
      await w.close();
    });
    return this.flushing;
  }

  private record(mediaKey: string, entry: IndexEntry) {
    this.index.items[mediaKey] = entry;
    if (++this.dirtyCount >= 50) void this.flushIndex();
  }

  // ---- scan --------------------------------------------------------------

  private async scan(): Promise<LibraryItem[]> {
    this.update({ phase: "scanning", scanned: 0 });
    const pending: LibraryItem[] = [];
    const seen = new Set<string>();
    let pageId: string | undefined;
    do {
      this.abort.signal.throwIfAborted();
      const page = await this.gp.timelinePage(pageId, this.opts.includeArchived);
      for (const item of page.items) {
        if (!item.mediaKey || seen.has(item.mediaKey)) continue;
        seen.add(item.mediaKey);
        if (!this.index.items[item.mediaKey]) pending.push(item);
      }
      this.update({ scanned: seen.size });
      pageId = page.nextPageId;
    } while (pageId);
    return pending;
  }

  // ---- download ----------------------------------------------------------

  private async download(items: LibraryItem[]) {
    let next = 0;
    let failStreak = 0;
    const worker = async () => {
      while (next < items.length && !this.abort.signal.aborted) {
        const i = next++;
        const item = items[i];
        if (!item) break;
        try {
          const info = (await this.bulkInfo(items, i)).get(item.mediaKey);
          await this.withRetry(() => this.backupItem(item, info));
          failStreak = 0;
          this.update({ done: this.progress.done + 1 });
        } catch (err) {
          if (this.abort.signal.aborted) return;
          this.update({ failed: this.progress.failed + 1 });
          this.cb.onLog("error", `${item.mediaKey}: ${String(err)}`);
          // Something systematic is wrong (permissions, session); don't grind through the library.
          if (++failStreak >= MAX_FAIL_STREAK) {
            this.cb.onLog("error", `${MAX_FAIL_STREAK} downloads failed in a row, stopping.`);
            this.abort.abort();
          }
        }
      }
    };
    await Promise.all(Array.from({ length: this.opts.concurrency }, worker));
  }

  private async withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
    for (let a = 1; ; a++) {
      try {
        return await fn();
      } catch (err) {
        if (a >= attempts || this.abort.signal.aborted) throw err;
        await new Promise((r) => setTimeout(r, 2000 * a));
      }
    }
  }

  /** File names/sizes for the chunk containing items[i], fetched once per chunk. */
  private bulkInfo(items: LibraryItem[], i: number): Promise<Map<string, BulkInfo>> {
    const chunk = Math.floor(i / INFO_CHUNK);
    let p = this.infoCache.get(chunk);
    if (!p) {
      const keys = items
        .slice(chunk * INFO_CHUNK, (chunk + 1) * INFO_CHUNK)
        .map((it) => it.mediaKey);
      p = this.gp.bulkInfo(keys).then(
        (infos) => new Map(infos.map((x) => [x.mediaKey, x])),
        (err: unknown) => {
          this.cb.onLog("warn", `Could not fetch file names (${String(err)}); using fallbacks.`);
          return new Map<string, BulkInfo>();
        },
      );
      this.infoCache.set(chunk, p);
      this.infoCache.delete(chunk - 2); // keep memory bounded
    }
    return p;
  }

  private async backupItem(item: LibraryItem, info: BulkInfo | undefined) {
    const [year, month] = dateFolder(item.timestamp, item.timezoneOffset);
    const dir = await this.dir(year, month);
    const folder = `${year}/${month}`;

    // If a previous run wrote this file but the index was lost, adopt it.
    if (info?.fileName && info.size) {
      const name = sanitizeFileName(info.fileName);
      const existing = await this.fileSize(dir, name);
      if (existing === info.size && !this.reserved.has(`${folder}/${name}`.toLowerCase())) {
        this.reserved.add(`${folder}/${name}`.toLowerCase());
        this.record(item.mediaKey, this.entry(item, info, `${folder}/${name}`, existing));
        return;
      }
    }

    const details = await this.gp.itemDetails(item.mediaKey);
    const isVideo = item.duration !== undefined;
    const url = details.downloadUrl ?? `${item.thumb}=${isVideo ? "dv" : "d"}`;
    const res = await this.fetchOk(url);

    const fallbackName = `${item.mediaKey}.${extFromMime(res.headers.get("content-type")) ?? "bin"}`;
    const rawName =
      info?.fileName ??
      fileNameFromDisposition(res.headers.get("content-disposition")) ??
      fallbackName;
    const name = await this.claimName(dir, folder, sanitizeFileName(rawName), item.mediaKey);
    const size = await this.writeResponse(dir, name, res);
    const entry = this.entry(item, info, `${folder}/${name}`, size);

    if (this.opts.livePhotoVideos && item.isLivePhoto && details.livePhotoVideoUrl) {
      try {
        const liveRes = await this.fetchOk(details.livePhotoVideoUrl);
        const ext = extFromMime(liveRes.headers.get("content-type")) ?? "mp4";
        const liveName = await this.claimName(
          dir,
          folder,
          `${splitExt(name)[0]}.${ext}`,
          item.mediaKey,
        );
        await this.writeResponse(dir, liveName, liveRes);
        entry.livePath = `${folder}/${liveName}`;
      } catch (err) {
        this.cb.onLog("warn", `${name}: live photo video failed: ${String(err)}`);
      }
    }
    this.record(item.mediaKey, entry);
  }

  private entry(
    item: LibraryItem,
    info: BulkInfo | undefined,
    path: string,
    size: number,
  ): IndexEntry {
    return {
      path,
      size,
      timestamp: item.timestamp,
      timezoneOffset: item.timezoneOffset,
      dedupKey: item.dedupKey,
      description: info?.description,
      savedAt: Date.now(),
    };
  }

  private async fetchOk(url: string): Promise<Response> {
    const host = new URL(url).host;
    let res: Response;
    try {
      res = await fetch(url, { credentials: "include", signal: this.abort.signal });
    } catch (err) {
      // A bare "Failed to fetch" is usually a missing host_permissions entry (CORS).
      if (err instanceof TypeError) throw new Error(`${err.message} (${host})`);
      throw err;
    }
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} from ${new URL(res.url).host}`);
    return res;
  }

  /** Pick a free file name in `dir`, appending a mediaKey suffix on collision. */
  private async claimName(
    dir: FileSystemDirectoryHandle,
    folder: string,
    name: string,
    mediaKey: string,
  ) {
    const taken = async (n: string) =>
      this.reserved.has(`${folder}/${n}`.toLowerCase()) ||
      (await this.fileSize(dir, n)) !== undefined;
    let candidate = name;
    if (await taken(candidate)) candidate = withSuffix(name, mediaKey.slice(-10));
    for (let i = 2; await taken(candidate); i++)
      candidate = withSuffix(name, `${mediaKey.slice(-10)}-${i}`);
    this.reserved.add(`${folder}/${candidate}`.toLowerCase());
    return candidate;
  }

  private async writeResponse(dir: FileSystemDirectoryHandle, name: string, res: Response) {
    const handle = await dir.getFileHandle(name, { create: true });
    let size = 0;
    const counter = new TransformStream<Uint8Array, Uint8Array>({
      transform: (chunk, ctl) => {
        size += chunk.byteLength;
        this.update({ bytes: this.progress.bytes + chunk.byteLength }, true);
        ctl.enqueue(chunk);
      },
    });
    try {
      await res.body!.pipeThrough(counter).pipeTo(await handle.createWritable(), {
        signal: this.abort.signal,
      });
      return size;
    } catch (err) {
      await dir.removeEntry(name).catch(() => {});
      throw err;
    }
  }

  private async fileSize(
    dir: FileSystemDirectoryHandle,
    name: string,
  ): Promise<number | undefined> {
    try {
      return (await (await dir.getFileHandle(name)).getFile()).size;
    } catch {
      return undefined;
    }
  }

  private dir(year: string, month: string): Promise<FileSystemDirectoryHandle> {
    const key = `${year}/${month}`;
    let p = this.dirCache.get(key);
    if (!p) {
      p = this.root
        .getDirectoryHandle(year, { create: true })
        .then((y) => y.getDirectoryHandle(month, { create: true }));
      this.dirCache.set(key, p);
    }
    return p;
  }
}
