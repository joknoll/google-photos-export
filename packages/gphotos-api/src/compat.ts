/**
 * Compatibility check against the user's own library.
 *
 * Without a test account we don't know any values in advance, so the check
 * uses facts Google gives us twice:
 * - Downloading a file reveals its real name (Content-Disposition) and size,
 *   which must match what the file-info call (bulkInfo) reported.
 * - An item in both the library and an album must have the same capture time
 *   in both responses.
 * When a value doesn't match, it's searched for in the raw response to show
 * where the field moved to.
 */
import { GooglePhotosApi, type LibraryItem, type Send } from "./client";
import { formatPath, get, ShapeError, type Path } from "./fields";
import { BULK_ITEM, ITEM, RPCS, type ListSpec } from "./rpcs";
import { sanitize, suggestItemPaths, type Fixture } from "./tools";

export type CheckStatus = "pass" | "warn" | "fail" | "skip";

export interface CheckResult {
  id: string;
  label: string;
  status: CheckStatus;
  detail?: string;
  /** Proposed field table change, e.g. `bulkInfo.item.fileName: [1,3] -> [1,4]`. */
  fix?: string;
}

export interface CompatReport {
  at: string;
  build?: string;
  checks: CheckResult[];
  /** Raw responses seen during the check, sanitized. */
  fixtures: Fixture[];
}

export interface FetchedFile {
  fileName?: string;
  size: number;
}

export interface CompatOptions {
  /** Download a file (into memory) and report its name and size. */
  fetchFile(url: string): Promise<FetchedFile>;
  build?: string;
  /** How many files to download as known values (default 3). */
  samples?: number;
}

export async function checkCompatibility(send: Send, opts: CompatOptions): Promise<CompatReport> {
  const raws: { rpcid: string; request: unknown; response: unknown }[] = [];
  const api = new GooglePhotosApi(async (rpcid, request) => {
    const response = await send(rpcid, request);
    raws.push({ rpcid, request, response });
    return response;
  });
  const checks: CheckResult[] = [];
  const add = (r: CheckResult) => checks.push(r);
  const lastRaw = (rpcid: string) => raws.findLast((r) => r.rpcid === rpcid)?.response;

  /** Run one step; a ShapeError or other failure becomes a failed check. */
  async function step<T>(id: string, label: string, fn: () => Promise<T>): Promise<T | undefined> {
    try {
      return await fn();
    } catch (err) {
      add({
        id,
        label,
        status: "fail",
        detail:
          err instanceof ShapeError
            ? err.issues
                .slice(0, 3)
                .map((i) => `${i.field} ${i.problem} (found ${i.found})`)
                .join("; ")
            : err instanceof Error
              ? err.message
              : String(err),
      });
      return undefined;
    }
  }

  // 1. Every RPC parses strictly.
  const timeline = await step("timeline", "Library list", () =>
    api.timelinePage(undefined, false, true),
  );
  if (timeline) {
    add({
      id: "timeline",
      label: "Library list",
      status: timeline.items.length ? "pass" : "skip",
      detail: timeline.items.length
        ? `${timeline.items.length} items read`
        : "Library is empty; most checks can't run",
    });
  }
  const items = timeline?.items ?? [];

  const albums = await step("albums", "Album list", () => api.albumsPage(undefined, true));
  if (albums)
    add({
      id: "albums",
      label: "Album list",
      status: "pass",
      detail: `${albums.items.length} albums read`,
    });

  // Read up to 5 albums, stopping at the first that shares items with the
  // newest library page, so capture times can be compared.
  let albumItems: LibraryItem[] = [];
  const libraryKeys = new Set(items.map((i) => i.dedupKey));
  const candidates = (albums?.items ?? []).filter((a) => (a.itemCount ?? 1) > 0).slice(0, 5);
  let albumsRead = 0;
  for (const album of candidates) {
    const page = await step("albumItems", "Album contents", () =>
      api.albumItemsPage(album, undefined, true),
    );
    if (!page) break;
    albumsRead++;
    albumItems = page.items;
    if (page.items.some((i) => libraryKeys.has(i.dedupKey))) break;
  }
  if (albumsRead) {
    add({
      id: "albumItems",
      label: "Album contents",
      status: "pass",
      detail: `${albumsRead} ${albumsRead === 1 ? "album" : "albums"} read`,
    });
  } else if (albums && !candidates.length) {
    add({
      id: "albumItems",
      label: "Album contents",
      status: "skip",
      detail: "No albums with items",
    });
  }

  // 2. Capture times agree between library and album responses.
  if (albumItems.length && items.length) {
    const byDedup = new Map(items.map((i) => [i.dedupKey, i]));
    const pairs = albumItems.flatMap((a) => {
      const lib = byDedup.get(a.dedupKey);
      return lib ? [[lib, a] as const] : [];
    });
    if (!pairs.length) {
      add({
        id: "timestamps",
        label: "Capture times",
        status: "skip",
        detail: `None of the ${albumsRead} albums read shares items with your newest ${items.length} items`,
      });
    } else {
      const bad = pairs.filter(([lib, a]) => lib.timestamp !== a.timestamp);
      const fix = bad.length
        ? suggest(
            "albumItems",
            RPCS.albumItems.lists.item,
            "timestamp",
            ITEM.timestamp.path,
            lastRaw(RPCS.albumItems.id),
            bad[0]![0].timestamp,
          )
        : undefined;
      add({
        id: "timestamps",
        label: "Capture times",
        status: bad.length ? "fail" : "pass",
        detail: bad.length
          ? `${bad.length} of ${pairs.length} shared items have different capture times in library and album`
          : `${pairs.length} items match between library and album`,
        ...(fix && { fix }),
      });
    }
  }

  // 3. File names and sizes agree with real downloads.
  const sample = pickSamples(items, opts.samples ?? 3);
  if (sample.length) {
    const infos = await step("bulkInfo", "File info", () =>
      api.bulkInfo(
        sample.map((i) => i.mediaKey),
        true,
      ),
    );
    const bulkRaw = lastRaw(RPCS.bulkInfo.id);
    const byKey = new Map((infos ?? []).map((i) => [i.mediaKey, i]));
    let names = 0;
    let sizes = 0;
    const nameProblems: string[] = [];
    const sizeProblems: string[] = [];
    let nameFix: string | undefined;
    let sizeFix: string | undefined;
    let downloads = 0;
    let livePhotos = 0;
    let liveVideos = 0;
    /** What happened per sample, e.g. "video: no download link, fallback link worked". */
    const notes: string[] = [];
    /** Samples whose name and size could be compared with file info. */
    let compared = 0;

    for (const item of sample) {
      const details = await step("itemDetails", "Download links", () =>
        api.itemDetails(item.mediaKey),
      );
      if (!details) continue;
      if (item.isLivePhoto) {
        livePhotos++;
        if (details.livePhotoVideoUrl) liveVideos++;
      }
      const kind =
        item.duration !== undefined ? "video" : item.isLivePhoto ? "Live Photo" : "photo";
      // Like the backup: without a download link, fall back to the base URL.
      const fallback = !details.downloadUrl;
      const url =
        details.downloadUrl ?? `${item.thumb}=${item.duration !== undefined ? "dv" : "d"}`;
      let file: FetchedFile;
      try {
        file = await opts.fetchFile(url);
      } catch (err) {
        notes.push(
          `${kind}: ${fallback ? "no download link, and the fallback link failed" : "download failed"} (${
            err instanceof Error ? err.message : String(err)
          })`,
        );
        continue;
      }
      downloads++;
      if (fallback) {
        // A fallback download isn't the original file, so names and sizes can't be compared.
        notes.push(`${kind}: no download link, fallback link worked`);
        continue;
      }
      compared++;
      const info = byKey.get(item.mediaKey);
      if (file.fileName) {
        if (info?.fileName === file.fileName) names++;
        else {
          nameProblems.push(
            `file info says ${JSON.stringify(info?.fileName)}, download is ${JSON.stringify(file.fileName)}`,
          );
          nameFix ??= suggest(
            "bulkInfo",
            RPCS.bulkInfo.lists.item,
            "fileName",
            BULK_ITEM.fileName.path,
            bulkRaw,
            file.fileName,
          );
        }
      }
      if (info?.size === file.size) sizes++;
      else {
        sizeProblems.push(
          `file info says ${info?.size ?? "nothing"}, download has ${file.size} bytes`,
        );
        sizeFix ??= suggest(
          "bulkInfo",
          RPCS.bulkInfo.lists.item,
          "size",
          BULK_ITEM.size.path,
          bulkRaw,
          file.size,
        );
      }
    }

    add({
      id: "downloads",
      label: "Download links",
      status:
        downloads < sample.length ? (downloads ? "warn" : "fail") : notes.length ? "warn" : "pass",
      detail: [`${downloads} of ${sample.length} sample files downloaded`, ...notes].join("; "),
    });
    if (compared) {
      add({
        id: "fileNames",
        label: "File names",
        status: nameProblems.length ? "fail" : names ? "pass" : "skip",
        detail:
          nameProblems[0] ??
          (names ? `${names} names match the downloads` : "Downloads didn't include a file name"),
        ...(nameFix && { fix: nameFix }),
      });
      // Sizes can legitimately differ for edited photos, so a mismatch only warns.
      add({
        id: "fileSizes",
        label: "File sizes",
        status: sizeProblems.length ? (sizes ? "warn" : "fail") : "pass",
        detail: sizeProblems[0] ?? `${sizes} sizes match the downloads`,
        ...(sizeFix && { fix: sizeFix }),
      });
    }
    add({
      id: "livePhotos",
      label: "Live Photos",
      status: !livePhotos ? "skip" : liveVideos === livePhotos ? "pass" : "fail",
      detail: !livePhotos
        ? "No Live Photo among the samples"
        : `${liveVideos} of ${livePhotos} Live Photos have a video link`,
    });
  }

  return {
    at: new Date().toISOString(),
    ...(opts.build && { build: opts.build }),
    checks,
    fixtures: toFixtures(raws, opts.build),
  };
}

/** Prefer variety: a Live Photo, a video and a plain photo from the newest items. */
function pickSamples(items: LibraryItem[], n: number): LibraryItem[] {
  const picks = [
    items.find((i) => i.isLivePhoto),
    items.find((i) => i.duration !== undefined),
    items.find((i) => !i.isLivePhoto && i.duration === undefined),
  ].filter((i): i is LibraryItem => !!i);
  for (const i of items) if (picks.length < n && !picks.includes(i)) picks.push(i);
  return [...new Set(picks)].slice(0, n);
}

/** "where the value is now" for a field whose table path no longer finds it. */
function suggest(
  rpc: string,
  spec: ListSpec,
  field: string,
  current: Path,
  raw: unknown,
  value: unknown,
): string | undefined {
  if (raw === undefined) return undefined;
  const list = get(raw, spec.list);
  if (Array.isArray(list) && list.some((it) => get(it, current) === value)) return undefined;
  const found = suggestItemPaths(raw, spec, value);
  if (!found.length) return `${rpc}.item.${field}: value not found anywhere in the response`;
  return `${rpc}.item.${field}: ${formatPath(current)} -> ${found.map(([p]) => formatPath(p)).join(" or ")}`;
}

/** Latest response per RPC, sanitized together so equal values stay equal across RPCs. */
function toFixtures(
  raws: { rpcid: string; request: unknown; response: unknown }[],
  build?: string,
): Fixture[] {
  const latest = [...new Map(raws.map((r) => [r.rpcid, r])).values()];
  const recordedAt = new Date().toISOString();
  // Only payloads are scrubbed; rpcids must stay as they are.
  const clean = sanitize(latest.map((r) => [r.request, r.response]));
  return latest.map((r, i) => ({
    rpcid: r.rpcid,
    recordedAt,
    ...(build && { build }),
    request: clean[i]![0],
    response: clean[i]![1],
  }));
}
