import {
  checkCompatibility,
  GooglePhotosApi,
  type CompatReport,
  type FetchedFile,
  type Issue,
} from "gphotos-api";
import type { ContentRequest, ContentResponse } from "./messages";
import { fileNameFromDisposition } from "./paths";

export type {
  Album,
  AlbumRef,
  BulkInfo,
  CheckResult,
  CompatReport,
  ItemDetails,
  LibraryItem,
  Issue,
} from "gphotos-api";

export const PHOTOS_URL = "https://photos.google.com/";
/** Title of the tab group the extension keeps its Google Photos tab in. */
export const GROUP_TITLE = "Photos Backup";

/** Most recent raw payload per rpcid, for recording fixtures and diagnostics. */
export interface RawSample {
  rpcid: string;
  request: unknown;
  response: unknown;
  at: number;
}

async function sendToTab<T>(tabId: number, msg: ContentRequest): Promise<T> {
  const res = (await browser.tabs.sendMessage(tabId, msg)) as ContentResponse<T> | undefined;
  if (!res) throw new Error("Google Photos tab did not respond (was it closed or reloaded?)");
  if (!res.ok) throw new Error(res.error);
  return res.result;
}

/** The internal API, reached through the content script in an open photos.google.com tab. */
export class GooglePhotos extends GooglePhotosApi {
  /** Latest raw payloads by rpcid (a few per id). */
  readonly samples = new Map<string, RawSample[]>();
  /** Called with parse problems that didn't stop the call. */
  onIssues?: (rpc: string, issues: Issue[]) => void;

  constructor(readonly tabId: number) {
    super((rpcid, data) => sendToTab(tabId, { type: "rpc", rpcid, data }), {
      onRaw: (rpcid, request, response) => {
        const list = this.samples.get(rpcid) ?? [];
        list.push({ rpcid, request, response, at: Date.now() });
        this.samples.set(rpcid, list.slice(-3));
      },
      onIssues: (rpc, issues) => this.onIssues?.(rpc, issues),
    });
  }

  /** Find a Google Photos tab, injecting the content script if it predates the extension. */
  static async connect(): Promise<GooglePhotos | null> {
    const tabs = await browser.tabs.query({ url: `${PHOTOS_URL}*` });
    // Prefer the tab in our own group, if there is one.
    const groups = new Set(
      (await browser.tabGroups.query({ title: GROUP_TITLE }).catch(() => [])).map((g) => g.id),
    );
    tabs.sort((a, b) => Number(groups.has(b.groupId ?? -1)) - Number(groups.has(a.groupId ?? -1)));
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

  async ping(): Promise<boolean> {
    try {
      return (await sendToTab<string>(this.tabId, { type: "ping" })) === "pong";
    } catch {
      return false;
    }
  }

  /**
   * Check that the API still returns what we expect, using the user's own
   * library. Downloads a few sample files into memory as known values.
   */
  async checkCompatibility(): Promise<CompatReport> {
    return checkCompatibility(
      (rpcid, data) => sendToTab(this.tabId, { type: "rpc", rpcid, data }),
      {
        fetchFile,
        build: await this.buildLabel(),
      },
    );
  }

  /** Google Photos build label, or undefined if it can't be read. */
  async buildLabel(): Promise<string | undefined> {
    try {
      return await sendToTab<string>(this.tabId, { type: "build" });
    } catch {
      return undefined;
    }
  }
}

/** Name and size of a download, reading the body only when the size isn't in the headers. */
async function fetchFile(url: string): Promise<FetchedFile> {
  const res = await fetch(url, { credentials: "include", signal: AbortSignal.timeout(120_000) });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} from ${new URL(res.url).host}`);
  const fileName = fileNameFromDisposition(res.headers.get("content-disposition"));
  const length = Number(res.headers.get("content-length"));
  if (length > 0 && !res.headers.get("content-encoding")) {
    await res.body.cancel();
    return { fileName, size: length };
  }
  let size = 0;
  const reader = res.body.getReader();
  for (let r = await reader.read(); !r.done; r = await reader.read()) size += r.value.byteLength;
  return { fileName, size };
}

/**
 * Open Google Photos in this window, inside the extension's tab group
 * (created on first use), so it's clear which tab the backup talks to.
 */
export async function openPhotosTab(): Promise<void> {
  const win = await browser.windows.getCurrent();
  const tab = await browser.tabs.create({ url: PHOTOS_URL, windowId: win.id, active: true });
  if (tab.id === undefined || win.id === undefined) return;
  try {
    const [existing] = await browser.tabGroups.query({ windowId: win.id, title: GROUP_TITLE });
    const groupId = await browser.tabs.group({
      tabIds: [tab.id],
      ...(existing ? { groupId: existing.id } : { createProperties: { windowId: win.id } }),
    });
    await browser.tabGroups.update(groupId, { title: GROUP_TITLE, color: "blue" });
  } catch {
    // Grouping is cosmetic; the tab works without it (e.g. in a popup window).
  }
}

/**
 * Stop Chrome's Memory Saver from unloading the tab while a backup needs it.
 * Returns a function that restores the previous setting.
 */
export async function keepTabLoaded(tabId: number): Promise<() => Promise<void>> {
  try {
    const { autoDiscardable } = await browser.tabs.get(tabId);
    if (autoDiscardable === false) return async () => {};
    await browser.tabs.update(tabId, { autoDiscardable: false });
    return async () => {
      await browser.tabs.update(tabId, { autoDiscardable: true }).catch(() => {});
    };
  } catch {
    return async () => {};
  }
}
