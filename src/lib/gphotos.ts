/* Raw RPC payloads are untyped nested arrays; parsing is index-based. */
/* oxlint-disable typescript/no-explicit-any, typescript/no-unsafe-member-access, typescript/no-unsafe-assignment, typescript/no-unsafe-return, typescript/no-unsafe-call */
import type { ContentRequest, ContentResponse } from "./messages";

export const PHOTOS_URL = "https://photos.google.com/";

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

export interface TimelinePage {
  items: LibraryItem[];
  nextPageId?: string;
}

export interface ItemDetails {
  downloadUrl?: string;
  livePhotoVideoUrl?: string;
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

export interface BulkInfo {
  mediaKey: string;
  fileName?: string;
  size?: number;
  description?: string;
}

export function parseLibraryItem(d: any): LibraryItem {
  const ext = d?.at(-1);
  return {
    mediaKey: d?.[0],
    thumb: d?.[1]?.[0],
    timestamp: d?.[2],
    dedupKey: d?.[3],
    timezoneOffset: d?.[4] ?? 0,
    isArchived: Boolean(d?.[13]),
    duration: ext?.[76647426]?.[0] ?? undefined,
    isLivePhoto: Boolean(ext?.[146008172]),
  };
}

export function parseTimelinePage(d: any): TimelinePage {
  return {
    items: (d?.[0] ?? []).map(parseLibraryItem),
    nextPageId: d?.[1] ?? undefined,
  };
}

export function parseAlbumsPage(d: any): { albums: Album[]; nextPageId?: string } {
  return {
    albums: (d?.[0] ?? []).map((a: any) => {
      const ext = a?.at(-1)?.[72930366];
      return {
        mediaKey: a?.[0],
        title: ext?.[1] ?? "",
        itemCount: ext?.[3] ?? undefined,
        isShared: Boolean(ext?.[4]),
        authKey: ext?.[5] ?? undefined,
      };
    }),
    nextPageId: d?.[1] ?? undefined,
  };
}

/**
 * Album item keys are album-scoped: `mediaKey` differs from the library's,
 * so match album items to library items by `dedupKey`.
 */
export function parseAlbumItemsPage(d: any): TimelinePage {
  return {
    items: (d?.[1] ?? []).map(parseLibraryItem),
    nextPageId: d?.[2] ?? undefined,
  };
}

export function parseItemDetails(d: any): ItemDetails {
  const extObj = (d?.[0] ?? []).find(
    (x: unknown) => x && typeof x === "object" && !Array.isArray(x) && "146008172" in x,
  );
  return {
    downloadUrl: d?.[1] ?? undefined,
    livePhotoVideoUrl: extObj?.[146008172]?.[3] ?? undefined,
  };
}

export function parseBulkInfo(d: any): BulkInfo[] {
  return (d?.[0]?.[1] ?? []).map((item: any) => ({
    mediaKey: item?.[0],
    description: item?.[1]?.[2] || undefined,
    fileName: item?.[1]?.[3] || undefined,
    size: item?.[1]?.[9] ?? undefined,
  }));
}

/** Talks to Google Photos through the content script in an open photos.google.com tab. */
export class GooglePhotos {
  constructor(private tabId: number) {}

  /** Find a Google Photos tab, injecting the content script if it predates the extension. */
  static async connect(): Promise<GooglePhotos | null> {
    const tabs = await browser.tabs.query({ url: `${PHOTOS_URL}*` });
    for (const tab of tabs) {
      if (tab.id === undefined || tab.discarded) continue;
      const gp = new GooglePhotos(tab.id);
      if (await gp.ping()) return gp;
      try {
        await browser.scripting.executeScript({
          target: { tabId: tab.id },
          files: ["/content-scripts/photos.js"],
        });
        if (await gp.ping()) return gp;
      } catch {
        // tab not scriptable (e.g. still loading); try the next one
      }
    }
    return null;
  }

  private async send<T>(msg: ContentRequest): Promise<T> {
    const res = (await browser.tabs.sendMessage(this.tabId, msg)) as ContentResponse<T> | undefined;
    if (!res) throw new Error("Google Photos tab did not respond (was it closed or reloaded?)");
    if (!res.ok) throw new Error(res.error);
    return res.result;
  }

  async ping(): Promise<boolean> {
    try {
      return (await this.send<string>({ type: "ping" })) === "pong";
    } catch {
      return false;
    }
  }

  rpc(rpcid: string, data: unknown): Promise<any> {
    return this.send({ type: "rpc", rpcid, data });
  }

  /** Library timeline, newest first. `includeArchived` adds archived items. */
  async timelinePage(pageId: string | undefined, includeArchived: boolean): Promise<TimelinePage> {
    const source = includeArchived ? 3 : 1;
    return parseTimelinePage(await this.rpc("lcxiM", [pageId ?? null, null, 500, null, 1, source]));
  }

  async albumsPage(pageId: string | undefined) {
    return parseAlbumsPage(
      await this.rpc("Z5xsfc", [pageId ?? null, null, null, null, 1, null, null, 100, [2], 5]),
    );
  }

  async albumItemsPage(album: AlbumRef, pageId: string | undefined): Promise<TimelinePage> {
    return parseAlbumItemsPage(
      await this.rpc("snAcKc", [album.mediaKey, pageId ?? null, null, album.authKey ?? null]),
    );
  }

  /** Download URLs; pass `album` for items that are only reachable through an album. */
  async itemDetails(mediaKey: string, album?: AlbumRef): Promise<ItemDetails> {
    return parseItemDetails(
      await this.rpc("VrseUb", [
        mediaKey,
        null,
        album?.authKey ?? null,
        null,
        album?.mediaKey ?? null,
      ]),
    );
  }

  async bulkInfo(mediaKeys: string[]): Promise<BulkInfo[]> {
    const fields: unknown[] = Array(36).fill(null);
    fields[24] = [];
    fields[35] = [];
    return parseBulkInfo(await this.rpc("EWgK9e", [[[mediaKeys.map((k) => [k])], [fields]]]));
  }
}
