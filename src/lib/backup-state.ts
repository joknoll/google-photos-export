/**
 * Per-folder metadata outside the item index: saved settings, the last run's
 * outcome, and a cheap summary of what the folder already holds. Everything
 * lives in `.gphotos-backup/` so the backup folder describes itself.
 */

export const META_DIR = ".gphotos-backup";
export const INDEX_FILE = "index.json";
export const STATE_FILE = "state.json";
export const ALBUMS_DIR = "albums";

export interface BackupOptions {
  concurrency: number;
  includeArchived: boolean;
  livePhotoVideos: boolean;
  /** Write album manifests to `.gphotos-backup/albums/`. */
  albums: boolean;
  /** Also download album items that aren't in the library (e.g. others' photos in shared albums). */
  albumOnlyItems: boolean;
}

export const DEFAULT_OPTIONS: BackupOptions = {
  concurrency: 3,
  includeArchived: true,
  livePhotoVideos: true,
  albums: true,
  albumOnlyItems: true,
};

export interface RunRecord {
  startedAt: number;
  finishedAt: number;
  result: "done" | "stopped" | "error";
  /** Library items seen during the scan. */
  scanned: number;
  /** Items that needed downloading. */
  total: number;
  downloaded: number;
  failed: number;
  bytes: number;
  albums: number;
  /** Google Photos build label during the run. */
  build?: string;
  /** Drift warnings, see Progress.warnings. */
  warnings?: string[];
  error?: string;
}

interface StateFile {
  version: 1;
  options?: BackupOptions;
  lastRun?: RunRecord;
}

export interface BackupSummary {
  /** Items recorded in the index. */
  items: number;
  /** Of those, items that came from albums rather than the library. */
  albumOnly: number;
  /** Sum of recorded file sizes (excludes Live Photo videos). */
  bytes: number;
  /** Album manifests on disk. */
  albums: number;
  /** Most recent `savedAt` in the index. */
  newestSavedAt?: number;
  /** The index exists but couldn't be parsed; the next run will set it aside. */
  indexUnreadable: boolean;
  options?: BackupOptions;
  lastRun?: RunRecord;
}

async function metaDir(root: FileSystemDirectoryHandle, create = false) {
  try {
    return await root.getDirectoryHandle(META_DIR, { create });
  } catch (err) {
    if ((err as DOMException).name === "NotFoundError") return undefined;
    throw err;
  }
}

async function readText(dir: FileSystemDirectoryHandle, name: string): Promise<string> {
  try {
    return await (await (await dir.getFileHandle(name)).getFile()).text();
  } catch (err) {
    if ((err as DOMException).name === "NotFoundError") return "";
    throw err;
  }
}

export async function readState(root: FileSystemDirectoryHandle): Promise<StateFile> {
  const meta = await metaDir(root);
  const text = meta ? await readText(meta, STATE_FILE) : "";
  try {
    const parsed = JSON.parse(text) as StateFile;
    if (parsed.version === 1) return parsed;
  } catch {
    // missing or damaged: state is advisory, so start over
  }
  return { version: 1 };
}

/** Merge `patch` into `state.json`. Writes are serialized per page. */
let stateWrites: Promise<unknown> = Promise.resolve();
export function writeState(
  root: FileSystemDirectoryHandle,
  patch: Partial<Omit<StateFile, "version">>,
): Promise<void> {
  const next = stateWrites.then(async () => {
    const state = { ...(await readState(root)), ...patch, version: 1 };
    const meta = (await metaDir(root, true))!;
    const w = await (await meta.getFileHandle(STATE_FILE, { create: true })).createWritable();
    await w.write(JSON.stringify(state, null, 2));
    await w.close();
  });
  stateWrites = next.catch(() => {});
  return next;
}

/** What the folder already holds, without talking to Google. */
export async function readSummary(root: FileSystemDirectoryHandle): Promise<BackupSummary> {
  const summary: BackupSummary = {
    items: 0,
    albumOnly: 0,
    bytes: 0,
    albums: 0,
    indexUnreadable: false,
  };
  const meta = await metaDir(root);
  if (!meta) return summary;

  const text = await readText(meta, INDEX_FILE);
  if (text.trim()) {
    try {
      const index = JSON.parse(text) as {
        version: number;
        items: Record<string, { size?: number; savedAt?: number; albumOnly?: boolean }>;
      };
      if (index.version !== 1 || !index.items) throw new Error("unknown index format");
      for (const e of Object.values(index.items)) {
        summary.items++;
        summary.bytes += e.size ?? 0;
        if (e.albumOnly) summary.albumOnly++;
        if (e.savedAt && e.savedAt > (summary.newestSavedAt ?? 0))
          summary.newestSavedAt = e.savedAt;
      }
    } catch {
      summary.indexUnreadable = true;
    }
  }

  try {
    const albums = await meta.getDirectoryHandle(ALBUMS_DIR);
    for await (const [name, handle] of albums.entries())
      if (handle.kind === "file" && name.endsWith(".json")) summary.albums++;
  } catch (err) {
    if ((err as DOMException).name !== "NotFoundError") throw err;
  }

  const state = await readState(root);
  summary.options = state.options && { ...DEFAULT_OPTIONS, ...state.options };
  summary.lastRun = state.lastRun;
  return summary;
}

/** Short, groupable reason for a failed download. */
export function failureReason(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  const http = /HTTP (\d{3})/.exec(msg);
  if (http) return `HTTP ${http[1]}`;
  if (/TimeoutError|No data received|timed out/i.test(msg)) return "Timed out";
  if (/did not respond|Receiving end does not exist/i.test(msg))
    return "Google Photos tab not responding";
  if (/Failed to fetch|NetworkError|network/i.test(msg)) return "Network error";
  if (/QuotaExceeded|not enough space/i.test(msg)) return "Disk full";
  if (/NotAllowed|permission/i.test(msg)) return "Folder access denied";
  return msg.length > 60 ? `${msg.slice(0, 57)}…` : msg;
}
