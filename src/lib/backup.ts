import type { Album, AlbumRef, BulkInfo, GooglePhotos, LibraryItem } from "./gphotos";
import { ShapeError } from "gphotos-api";
import { formatCount, plural } from "./format";
import {
  captureDatePrefix,
  dateFolder,
  extFromMime,
  fileNameFromDisposition,
  sanitizeFileName,
  splitExt,
  withSuffix,
} from "./paths";
import {
  ALBUMS_DIR,
  INDEX_FILE,
  META_DIR,
  failureReason,
  writeState,
  type BackupOptions,
  type RunRecord,
} from "./backup-state";

export type { BackupOptions } from "./backup-state";

export type Phase =
  | "idle"
  | "scanning"
  | "albums"
  | "downloading"
  | "manifests"
  | "done"
  | "stopped"
  | "error";

export interface Progress {
  phase: Phase;
  startedAt: number;
  /** Items seen in the library so far. */
  scanned: number;
  /** New library items found by the scan. */
  newFromLibrary: number;
  albumsRead: number;
  albumsTotal: number;
  /** New items found only in albums (when downloading album-only items). */
  newFromAlbums: number;
  /** Items that need downloading this run. */
  total: number;
  done: number;
  failed: number;
  /** Failed items grouped by short reason. */
  failures: Record<string, number>;
  bytes: number;
  /** Signs that Google changed something and data may be incomplete. */
  warnings: string[];
  /** Set when phase is "error". */
  error?: string;
}

export function emptyProgress(phase: Phase = "idle"): Progress {
  return {
    phase,
    startedAt: Date.now(),
    scanned: 0,
    newFromLibrary: 0,
    albumsRead: 0,
    albumsTotal: 0,
    newFromAlbums: 0,
    total: 0,
    done: 0,
    failed: 0,
    failures: {},
    bytes: 0,
    warnings: [],
  };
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
  /** Downloaded via an album; not in the library. */
  albumOnly?: boolean;
}

interface BackupIndex {
  version: 1;
  items: Record<string, IndexEntry>;
}

const INFO_CHUNK = 100;
/** A download that delivers no data for this long is aborted (and retried). */
const STALL_MS = 60_000;

/** An abort signal that fires when `kick()` hasn't been called for `ms`. */
function stallWatch(ms: number) {
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const kick = () => {
    clearTimeout(timer);
    timer = setTimeout(
      () => ctl.abort(new DOMException(`No data received for ${ms / 1000} s`, "TimeoutError")),
      ms,
    );
  };
  kick();
  return { signal: ctl.signal, kick, stop: () => clearTimeout(timer) };
}
type StallWatch = ReturnType<typeof stallWatch>;
const MAX_FAIL_STREAK = 10;
/** Top-level folder for album items that aren't in the library. */
const ALBUM_ONLY_DIR = "From shared albums";

interface WorkItem {
  item: LibraryItem;
  /** Set for album-only items, which must be fetched in the album's context. */
  album?: AlbumRef;
}

interface AlbumContent {
  album: Album;
  items: LibraryItem[];
}

export interface BackupCallbacks {
  onProgress(p: Progress): void;
  onLog(level: "info" | "warn" | "error", msg: string): void;
}

/**
 * Mirrors the Google Photos library as `YYYY/MM/YYYY-MM-DD_HHMMSS_<file>`.
 * Album membership goes to `.gphotos-backup/albums/<title>.json`; album items
 * outside the library are saved under `From shared albums/YYYY/MM/`.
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
  /** dedupKey -> index entry; dedupKeys are stable across library and album views. */
  private byDedup = new Map<string, IndexEntry>();
  private libraryDedup = new Set<string>();
  private dirCache = new Map<string, Promise<FileSystemDirectoryHandle>>();
  private infoCache = new Map<number, Promise<Map<string, BulkInfo>>>();
  private indexLoaded = false;
  private dirtyCount = 0;
  private flushing: Promise<void> = Promise.resolve();
  private progress: Progress = emptyProgress();

  /** Counters for drift alarms; see driftWarnings(). */
  private signals = {
    downloaded: 0,
    noFileInfo: 0,
    idNames: 0,
    noDownloadUrl: 0,
    unknownDate: 0,
    liveExpected: 0,
    liveSaved: 0,
  };
  /** Parse problems reported by the API layer, by `field (problem)`. */
  private issueCounts = new Map<string, number>();
  private build?: string;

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
      if (known) this.cb.onLog("info", `${plural(known, "item")} already backed up.`);
      await this.preflight();

      const pending: WorkItem[] = (await this.scan()).map((item) => ({ item }));
      this.update({ newFromLibrary: pending.length });
      this.cb.onLog(
        "info",
        `Library: ${plural(this.progress.scanned, "item")} found, ${formatCount(pending.length)} to back up.`,
      );
      let albums: AlbumContent[] = [];
      if (this.opts.albums) {
        albums = await this.readAlbums();
        if (this.opts.albumOnlyItems) {
          const extra = this.albumOnlyItems(albums);
          this.update({ newFromAlbums: extra.length });
          if (extra.length)
            this.cb.onLog("info", `${plural(extra.length, "item")} to back up from albums.`);
          pending.push(...extra);
        }
      }

      this.update({ phase: "downloading", total: pending.length });
      this.cb.onLog("info", `${plural(pending.length, "item")} to download.`);
      await this.download(pending);
      await this.flushIndex();

      if (this.opts.albums && !this.abort.signal.aborted) {
        this.update({ phase: "manifests" });
        await this.writeAlbumManifests(albums);
      }
      const stopped = this.abort.signal.aborted;
      const warnings = this.driftWarnings();
      for (const w of warnings) this.cb.onLog("warn", w);
      this.update({ phase: stopped ? "stopped" : "done", warnings });
      this.cb.onLog(
        "info",
        stopped
          ? "Backup stopped."
          : this.progress.failed
            ? `Backup finished with ${plural(this.progress.failed, "failed download")}.`
            : "Backup complete.",
      );
    } catch (err) {
      // Never write an index we didn't manage to load: that would wipe it.
      if (this.indexLoaded) await this.flushIndex().catch(() => {});
      if (this.abort.signal.aborted) {
        this.update({ phase: "stopped" });
        this.cb.onLog("info", "Backup stopped.");
      } else {
        if (err instanceof ShapeError) {
          for (const i of err.issues.slice(0, 10))
            this.cb.onLog(
              "error",
              `${i.field}${i.path ? ` at ${i.path}` : ""}: ${i.problem}, found ${i.found}`,
            );
          this.update({
            phase: "error",
            error: `${err.message} Stopped before downloading anything else. Check for an extension update.`,
            warnings: this.driftWarnings(),
          });
        } else {
          this.update({ phase: "error", error: err instanceof Error ? err.message : String(err) });
        }
        this.cb.onLog("error", String(err));
      }
    }
    if (this.indexLoaded) await this.saveRunRecord().catch(() => {});
  }

  private saveRunRecord() {
    const p = this.progress;
    const lastRun: RunRecord = {
      startedAt: p.startedAt,
      finishedAt: Date.now(),
      result: p.phase === "done" ? "done" : p.phase === "error" ? "error" : "stopped",
      scanned: p.scanned,
      total: p.total,
      downloaded: p.done,
      failed: p.failed,
      bytes: p.bytes,
      albums: p.albumsTotal,
      ...(this.build && { build: this.build }),
      ...(p.warnings.length && { warnings: p.warnings }),
      ...(p.error && { error: p.error }),
    };
    return writeState(this.root, { options: this.opts, lastRun });
  }

  // ---- drift checks ------------------------------------------------------

  /** Check every RPC on a small sample before touching the library. */
  private async preflight() {
    this.update({ phase: "scanning" });
    this.gp.onIssues = (rpc, issues) => {
      for (const i of issues) {
        const key = `${i.field} (${i.problem})`;
        this.issueCounts.set(key, (this.issueCounts.get(key) ?? 0) + 1);
      }
    };
    this.build = await this.gp.buildLabel();
    const report = await this.gp.preflight();
    this.cb.onLog(
      "info",
      `Google Photos API check passed (${report.checked.join(", ")})` +
        (this.build ? `, build ${this.build}.` : "."),
    );
  }

  /** Warnings for patterns that suggest Google changed a field we read. */
  private driftWarnings(): string[] {
    const s = this.signals;
    const out: string[] = [];
    const many = (n: number) => s.downloaded >= 10 && n / s.downloaded > 0.2;
    if (many(s.noFileInfo))
      out.push(
        `File names were missing for ${plural(s.noFileInfo, "item")}; Google may have changed the file info call.`,
      );
    if (s.idNames)
      out.push(
        `${plural(s.idNames, "file")} had no name and ${s.idNames === 1 ? "was" : "were"} saved using ${s.idNames === 1 ? "its" : "their"} ID.`,
      );
    if (many(s.noDownloadUrl))
      out.push(
        `Download links were missing for ${plural(s.noDownloadUrl, "item")}; fallback links were used.`,
      );
    if (s.unknownDate)
      out.push(
        `${plural(s.unknownDate, "item")} had no capture date and went into "unknown-date".`,
      );
    if (s.liveExpected >= 3 && s.liveSaved === 0)
      out.push(
        `None of ${plural(s.liveExpected, "Live Photo")} had a video; Google may have changed the Live Photo field.`,
      );
    for (const [key, n] of this.issueCounts)
      out.push(`Unreadable data in ${plural(n, "response")}: ${key}.`);
    return out;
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
        this.cb.onLog(
          "warn",
          `Could not read the backup index. A copy was saved as ${backupName}. ${String(err)}`,
        );
      }
    }
    this.indexLoaded = true;
    for (const e of Object.values(this.index.items)) {
      this.byDedup.set(e.dedupKey, e);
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
    this.byDedup.set(entry.dedupKey, entry);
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
        this.libraryDedup.add(item.dedupKey);
        if (!this.index.items[item.mediaKey] && !this.byDedup.has(item.dedupKey))
          pending.push(item);
      }
      this.update({ scanned: seen.size });
      pageId = page.nextPageId;
    } while (pageId);
    return pending;
  }

  // ---- albums ------------------------------------------------------------

  private async readAlbums(): Promise<AlbumContent[]> {
    const albums: Album[] = [];
    let pageId: string | undefined;
    do {
      this.abort.signal.throwIfAborted();
      const page = await this.gp.albumsPage(pageId);
      albums.push(...page.items);
      pageId = page.nextPageId;
    } while (pageId);
    this.update({ phase: "albums", albumsRead: 0, albumsTotal: albums.length });

    const result: AlbumContent[] = [];
    for (const album of albums) {
      const items: LibraryItem[] = [];
      pageId = undefined;
      do {
        this.abort.signal.throwIfAborted();
        const page = await this.gp.albumItemsPage(album, pageId);
        items.push(...page.items);
        pageId = page.nextPageId;
      } while (pageId);
      result.push({ album, items });
      this.update({ albumsRead: result.length });
    }
    this.cb.onLog("info", `Read ${plural(albums.length, "album")}.`);
    return result;
  }

  /** Album items that are neither in the library nor already backed up. */
  private albumOnlyItems(albums: AlbumContent[]): WorkItem[] {
    const queued = new Set<string>();
    const out: WorkItem[] = [];
    for (const { album, items } of albums) {
      for (const item of items) {
        const key = item.dedupKey;
        if (!key || this.libraryDedup.has(key) || this.byDedup.has(key) || queued.has(key))
          continue;
        queued.add(key);
        out.push({ item, album: { mediaKey: album.mediaKey, authKey: album.authKey } });
      }
    }
    return out;
  }

  private async writeAlbumManifests(albums: AlbumContent[]) {
    const meta = await this.root.getDirectoryHandle(META_DIR, { create: true });
    const dir = await meta.getDirectoryHandle(ALBUMS_DIR, { create: true });
    const written = new Set<string>();
    let missing = 0;
    for (const { album, items } of albums) {
      let name = `${sanitizeFileName(album.title || "Untitled")}.json`;
      if (written.has(name.toLowerCase())) name = withSuffix(name, album.mediaKey.slice(-10));
      written.add(name.toLowerCase());

      const entries = items.map((item) => {
        const entry = this.byDedup.get(item.dedupKey);
        if (!entry) missing++;
        return { path: entry?.path ?? null, dedupKey: item.dedupKey, timestamp: item.timestamp };
      });
      const manifest = {
        title: album.title,
        mediaKey: album.mediaKey,
        shared: album.isShared,
        exportedAt: new Date().toISOString(),
        items: entries,
      };
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await w.write(JSON.stringify(manifest, null, 2));
      await w.close();
    }
    // Drop manifests of albums that no longer exist.
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind === "file" && name.endsWith(".json") && !written.has(name.toLowerCase())) {
        await dir.removeEntry(name);
      }
    }
    this.cb.onLog(
      "info",
      `Saved ${plural(albums.length, "album file")}.` +
        (missing ? ` Album entries without a local file: ${formatCount(missing)}.` : ""),
    );
  }

  // ---- download ----------------------------------------------------------

  private async download(items: WorkItem[]) {
    let next = 0;
    let failStreak = 0;
    const worker = async () => {
      while (next < items.length && !this.abort.signal.aborted) {
        const i = next++;
        const work = items[i];
        if (!work) break;
        const { item } = work;
        try {
          const info = (await this.bulkInfo(items, i)).get(item.mediaKey);
          await this.withRetry(() => this.backupItem(work, info));
          failStreak = 0;
          this.update({ done: this.progress.done + 1 });
        } catch (err) {
          if (this.abort.signal.aborted) return;
          const reason = failureReason(err);
          const failures = { ...this.progress.failures };
          failures[reason] = (failures[reason] ?? 0) + 1;
          this.update({ failed: this.progress.failed + 1, failures });
          this.cb.onLog("error", `${item.mediaKey}: ${String(err)}`);
          // Something systematic is wrong (permissions, session); don't grind through the library.
          if (++failStreak >= MAX_FAIL_STREAK) {
            this.cb.onLog(
              "error",
              `Stopping the backup after ${MAX_FAIL_STREAK} consecutive download failures.`,
            );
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
  private bulkInfo(items: WorkItem[], i: number): Promise<Map<string, BulkInfo>> {
    const chunk = Math.floor(i / INFO_CHUNK);
    let p = this.infoCache.get(chunk);
    if (!p) {
      const keys = items
        .slice(chunk * INFO_CHUNK, (chunk + 1) * INFO_CHUNK)
        .map((w) => w.item.mediaKey);
      p = this.gp.bulkInfo(keys).then(
        (infos) => new Map(infos.map((x) => [x.mediaKey, x])),
        (err: unknown) => {
          this.cb.onLog(
            "warn",
            `Could not get file names from Google Photos. Using alternative names. ${String(err)}`,
          );
          return new Map<string, BulkInfo>();
        },
      );
      this.infoCache.set(chunk, p);
      this.infoCache.delete(chunk - 2); // keep memory bounded
    }
    return p;
  }

  private async backupItem({ item, album }: WorkItem, info: BulkInfo | undefined) {
    const parts: string[] = dateFolder(item.timestamp, item.timezoneOffset);
    if (parts[0] === "unknown-date") this.signals.unknownDate++;
    if (album) parts.unshift(ALBUM_ONLY_DIR);
    const dir = await this.dir(parts);
    const folder = parts.join("/");
    const prefix = captureDatePrefix(item.timestamp, item.timezoneOffset);

    // Adopt files left by a previous run, including backups made before date prefixes.
    if (info?.fileName && info.size) {
      const name = sanitizeFileName(info.fileName);
      for (const candidate of prefix ? [`${prefix}${name}`, name] : [name]) {
        const existing = await this.fileSize(dir, candidate);
        const path = `${folder}/${candidate}`;
        if (existing === info.size && !this.reserved.has(path.toLowerCase())) {
          this.reserved.add(path.toLowerCase());
          this.record(item.mediaKey, this.entry(item, info, path, existing, album));
          return;
        }
      }
    }

    const details = await this.gp.itemDetails(item.mediaKey, album);
    this.signals.downloaded++;
    if (!info?.fileName) this.signals.noFileInfo++;
    if (!details.downloadUrl) this.signals.noDownloadUrl++;
    const isVideo = item.duration !== undefined;
    const url = details.downloadUrl ?? `${item.thumb}=${isVideo ? "dv" : "d"}`;
    const watch = stallWatch(STALL_MS);
    const res = await this.fetchOk(url, watch);

    const fallbackName = `${item.mediaKey}.${extFromMime(res.headers.get("content-type")) ?? "bin"}`;
    const rawName =
      info?.fileName ??
      fileNameFromDisposition(res.headers.get("content-disposition")) ??
      fallbackName;
    if (rawName === fallbackName) this.signals.idNames++;
    const name = await this.claimName(
      dir,
      folder,
      `${prefix}${sanitizeFileName(rawName)}`,
      item.mediaKey,
    );
    const size = await this.writeResponse(dir, name, res, watch);
    const entry = this.entry(item, info, `${folder}/${name}`, size, album);

    if (this.opts.livePhotoVideos && item.isLivePhoto) this.signals.liveExpected++;
    if (this.opts.livePhotoVideos && item.isLivePhoto && details.livePhotoVideoUrl) {
      try {
        const liveWatch = stallWatch(STALL_MS);
        const liveRes = await this.fetchOk(details.livePhotoVideoUrl, liveWatch);
        const ext = extFromMime(liveRes.headers.get("content-type")) ?? "mp4";
        const liveName = await this.claimName(
          dir,
          folder,
          `${splitExt(name)[0]}.${ext}`,
          item.mediaKey,
        );
        await this.writeResponse(dir, liveName, liveRes, liveWatch);
        entry.livePath = `${folder}/${liveName}`;
        this.signals.liveSaved++;
      } catch (err) {
        this.cb.onLog("warn", `Could not save the Live Photo video for ${name}: ${String(err)}`);
      }
    }
    this.record(item.mediaKey, entry);
  }

  private entry(
    item: LibraryItem,
    info: BulkInfo | undefined,
    path: string,
    size: number,
    album: AlbumRef | undefined,
  ): IndexEntry {
    return {
      ...(album && { albumOnly: true }),
      path,
      size,
      timestamp: item.timestamp,
      timezoneOffset: item.timezoneOffset,
      dedupKey: item.dedupKey,
      description: info?.description,
      savedAt: Date.now(),
    };
  }

  private async fetchOk(url: string, watch: StallWatch): Promise<Response> {
    const host = new URL(url).host;
    let res: Response;
    try {
      res = await fetch(url, {
        credentials: "include",
        signal: AbortSignal.any([this.abort.signal, watch.signal]),
      });
    } catch (err) {
      watch.stop();
      // A bare "Failed to fetch" is usually a missing host_permissions entry (CORS).
      if (err instanceof TypeError) throw new Error(`${err.message} (${host})`);
      throw err;
    }
    if (!res.ok || !res.body) {
      watch.stop();
      throw new Error(`HTTP ${res.status} from ${new URL(res.url).host}`);
    }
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

  private async writeResponse(
    dir: FileSystemDirectoryHandle,
    name: string,
    res: Response,
    watch: StallWatch,
  ) {
    const handle = await dir.getFileHandle(name, { create: true });
    let size = 0;
    const counter = new TransformStream<Uint8Array, Uint8Array>({
      transform: (chunk, ctl) => {
        size += chunk.byteLength;
        watch.kick();
        this.update({ bytes: this.progress.bytes + chunk.byteLength }, true);
        ctl.enqueue(chunk);
      },
    });
    try {
      await res.body!.pipeThrough(counter).pipeTo(await handle.createWritable(), {
        signal: AbortSignal.any([this.abort.signal, watch.signal]),
      });
      return size;
    } catch (err) {
      await dir.removeEntry(name).catch(() => {});
      throw err;
    } finally {
      watch.stop();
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

  private dir(parts: string[]): Promise<FileSystemDirectoryHandle> {
    const key = parts.join("/");
    let p = this.dirCache.get(key);
    if (!p) {
      p = parts.reduce<Promise<FileSystemDirectoryHandle>>(
        (parent, part) => parent.then((d) => d.getDirectoryHandle(part, { create: true })),
        Promise.resolve(this.root),
      );
      this.dirCache.set(key, p);
    }
    return p;
  }
}
