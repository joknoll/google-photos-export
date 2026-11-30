import { parseFields, ShapeError, type Issue } from "./fields";
import { DETAILS, nextPage, parseList, requests, RPCS, type RpcSpec } from "./rpcs";

export interface LibraryItem {
  mediaKey: string;
  dedupKey: string;
  /** Capture time, ms since epoch (UTC). */
  timestamp: number;
  /** Offset of the capture timezone from UTC, ms. */
  timezoneOffset: number;
  /** Base URL on lh3.googleusercontent.com (append `=d` / `=dv` to download). */
  thumb: string;
  /** Video duration in ms; set only for videos. */
  duration?: number;
  isLivePhoto: boolean;
  isArchived: boolean;
}

export interface Page<T> {
  items: T[];
  nextPageId?: string;
}

export interface Album {
  mediaKey: string;
  title: string;
  itemCount?: number;
  isShared: boolean;
  /** Needed to read some shared albums. */
  authKey?: string;
}

/** Context needed to fetch an item that is only reachable through an album. */
export interface AlbumRef {
  mediaKey: string;
  authKey?: string;
}

export interface ItemDetails {
  downloadUrl?: string;
  livePhotoVideoUrl?: string;
}

export interface BulkInfo {
  mediaKey: string;
  fileName?: string;
  size?: number;
  description?: string;
}

/** Sends one RPC and resolves with its decoded payload. */
export type Send = (rpcid: string, data: unknown) => Promise<unknown>;

export interface ApiHooks {
  /** Every raw payload, e.g. for recording fixtures. */
  onRaw?(rpcid: string, request: unknown, response: unknown): void;
  /** Problems that didn't stop parsing: skipped items, malformed optional fields. */
  onIssues?(rpc: string, issues: Issue[]): void;
}

export interface PreflightReport {
  libraryEmpty: boolean;
  checked: string[];
}

// ---- parsers (pure; also used by fixture tests) ------------------------------

const toItem = (p: Record<string, unknown>): LibraryItem =>
  ({ ...p, timezoneOffset: (p.timezoneOffset as number | undefined) ?? 0 }) as LibraryItem;

export const parsers = {
  timeline(raw: unknown, issues: Issue[] = [], strict = false): Page<LibraryItem> {
    return {
      items: parseList(raw, RPCS.timeline, "item", issues, strict).map(toItem),
      nextPageId: nextPage(raw, RPCS.timeline, "item"),
    };
  },
  albums(raw: unknown, issues: Issue[] = [], strict = false): Page<Album> {
    return {
      items: parseList(raw, RPCS.albums, "album", issues, strict).map(
        (a) => ({ ...a, title: (a.title as string | undefined) ?? "" }) as Album,
      ),
      nextPageId: nextPage(raw, RPCS.albums, "album"),
    };
  },
  albumItems(raw: unknown, issues: Issue[] = [], strict = false): Page<LibraryItem> {
    return {
      items: parseList(raw, RPCS.albumItems, "item", issues, strict).map(toItem),
      nextPageId: nextPage(raw, RPCS.albumItems, "item"),
    };
  },
  itemDetails(raw: unknown, issues: Issue[] = []): ItemDetails {
    return parseFields(raw, DETAILS, "itemDetails", issues);
  },
  bulkInfo(raw: unknown, issues: Issue[] = [], strict = false): BulkInfo[] {
    return parseList(raw, RPCS.bulkInfo, "item", issues, strict) as unknown as BulkInfo[];
  },
};

/** Parser for a raw payload by rpcid, for fixtures and tools. */
export function parseByRpcId(rpcid: string, raw: unknown, issues: Issue[] = [], strict = false) {
  const entry = Object.entries(RPCS).find(([, r]) => r.id === rpcid);
  if (!entry) throw new Error(`Unknown rpcid ${rpcid}`);
  const name = entry[0] as keyof typeof parsers;
  return parsers[name](raw, issues, strict);
}

// ---- client ------------------------------------------------------------------

/** Google Photos' internal API over any transport that can run `batchexecute`. */
export class GooglePhotosApi {
  constructor(
    private send: Send,
    private hooks: ApiHooks = {},
  ) {}

  private async call<T>(
    rpc: RpcSpec,
    request: unknown,
    parse: (raw: unknown, issues: Issue[]) => T,
  ): Promise<T> {
    const raw = await this.send(rpc.id, request);
    this.hooks.onRaw?.(rpc.id, request, raw);
    const issues: Issue[] = [];
    const result = parse(raw, issues);
    if (issues.length) this.hooks.onIssues?.(rpc.name, issues);
    return result;
  }

  /** Library timeline, newest first. `includeArchived` adds archived items. */
  timelinePage(pageId: string | undefined, includeArchived: boolean, strict = false) {
    return this.call(RPCS.timeline, requests.timeline(pageId, includeArchived), (r, i) =>
      parsers.timeline(r, i, strict),
    );
  }

  albumsPage(pageId: string | undefined, strict = false) {
    return this.call(RPCS.albums, requests.albums(pageId), (r, i) => parsers.albums(r, i, strict));
  }

  albumItemsPage(album: AlbumRef, pageId: string | undefined, strict = false) {
    return this.call(RPCS.albumItems, requests.albumItems(album, pageId), (r, i) =>
      parsers.albumItems(r, i, strict),
    );
  }

  /** Download URLs; pass `album` for items that are only reachable through an album. */
  itemDetails(mediaKey: string, album?: AlbumRef) {
    return this.call(RPCS.itemDetails, requests.itemDetails(mediaKey, album), (r, i) =>
      parsers.itemDetails(r, i),
    );
  }

  bulkInfo(mediaKeys: string[], strict = false) {
    return this.call(RPCS.bulkInfo, requests.bulkInfo(mediaKeys), (r, i) =>
      parsers.bulkInfo(r, i, strict),
    );
  }

  /**
   * Call each RPC once on a small sample and check it still looks right.
   * Throws ShapeError before anything is downloaded if not.
   */
  async preflight(): Promise<PreflightReport> {
    const checked: string[] = [];
    const fail = (rpc: string, field: string, found: string): never => {
      throw new ShapeError(rpc, [{ field, path: "", problem: "missing", found }]);
    };

    const timeline = await this.timelinePage(undefined, false, true);
    checked.push("timeline");
    const sample = timeline.items.slice(0, 3);
    if (sample.length) {
      const infos = await this.bulkInfo(
        sample.map((i) => i.mediaKey),
        true,
      );
      checked.push("bulkInfo");
      if (!infos.some((i) => i.fileName))
        fail("bulkInfo", "bulkInfo.item.fileName", `no file names for ${sample.length} items`);

      const details = await this.itemDetails(sample[0]!.mediaKey);
      checked.push("itemDetails");
      if (!details.downloadUrl) fail("itemDetails", "itemDetails.downloadUrl", "no download URL");
    }

    const albums = await this.albumsPage(undefined, true);
    checked.push("albums");
    const album = albums.items.find((a) => (a.itemCount ?? 1) > 0);
    if (album) {
      await this.albumItemsPage(album, undefined, true);
      checked.push("albumItems");
    }
    return { libraryEmpty: sample.length === 0, checked };
  }
}
