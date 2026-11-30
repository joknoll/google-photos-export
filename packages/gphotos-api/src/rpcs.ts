/**
 * The RPCs we use: their ids, request payloads and field tables.
 * Request formats come from https://github.com/xob0t/Google-Photos-Toolkit.
 */
import {
  formatPath,
  get,
  preview,
  ShapeError,
  parseFields,
  type Issue,
  type Path,
  type Table,
} from "./fields";

/** A library or album item. Album items have album-scoped `mediaKey`s; match by `dedupKey`. */
export const ITEM = {
  mediaKey: { path: [0], kind: "string", required: true },
  /** Base URL on lh3.googleusercontent.com (append `=d` / `=dv` to download). */
  thumb: { path: [1, 0], kind: "url", required: true },
  /** Capture time, ms since epoch (UTC). */
  timestamp: { path: [2], kind: "timestamp", required: true },
  dedupKey: { path: [3], kind: "string", required: true },
  /** Offset of the capture timezone from UTC, ms. */
  timezoneOffset: { path: [4], kind: "number" },
  isArchived: { path: [13], kind: "flag" },
  /** Video duration in ms; set only for videos. */
  duration: { path: [-1, "76647426", 0], kind: "number" },
  isLivePhoto: { path: [-1, "146008172"], kind: "flag" },
} as const satisfies Table;

export const ALBUM = {
  mediaKey: { path: [0], kind: "string", required: true },
  title: { path: [-1, "72930366", 1], kind: "string" },
  itemCount: { path: [-1, "72930366", 3], kind: "number" },
  isShared: { path: [-1, "72930366", 4], kind: "flag" },
  /** Needed to read some shared albums. */
  authKey: { path: [-1, "72930366", 5], kind: "string" },
} as const satisfies Table;

export const DETAILS = {
  downloadUrl: { path: [1], kind: "url" },
  livePhotoVideoUrl: { path: [0, { has: "146008172" }, "146008172", 3], kind: "url" },
} as const satisfies Table;

export const BULK_ITEM = {
  mediaKey: { path: [0], kind: "string", required: true },
  description: { path: [1, 2], kind: "string" },
  fileName: { path: [1, 3], kind: "string" },
  size: { path: [1, 9], kind: "number" },
} as const satisfies Table;

export interface ListSpec {
  /** Where the list sits in the response. */
  list: Path;
  table: Table;
  /** Where the next-page token sits, if paged. */
  next?: Path;
}

export interface RpcSpec {
  id: string;
  /** Short name used in issue reports, e.g. `timeline`. */
  name: string;
  lists?: Record<string, ListSpec>;
  fields?: Table;
}

export const RPCS = {
  timeline: {
    id: "lcxiM",
    name: "timeline",
    lists: { item: { list: [0], table: ITEM, next: [1] } },
  },
  albums: {
    id: "Z5xsfc",
    name: "albums",
    lists: { album: { list: [0], table: ALBUM, next: [1] } },
  },
  albumItems: {
    id: "snAcKc",
    name: "albumItems",
    lists: { item: { list: [1], table: ITEM, next: [2] } },
  },
  itemDetails: { id: "VrseUb", name: "itemDetails", fields: DETAILS },
  bulkInfo: {
    id: "EWgK9e",
    name: "bulkInfo",
    lists: { item: { list: [0, 1], table: BULK_ITEM } },
  },
} as const satisfies Record<string, RpcSpec>;

export type RpcName = keyof typeof RPCS;
export const RPC_BY_ID: Record<string, RpcSpec> = Object.fromEntries(
  Object.values(RPCS).map((r) => [r.id, r]),
);

export const requests = {
  timeline: (pageId: string | undefined, includeArchived: boolean) => [
    pageId ?? null,
    null,
    500,
    null,
    1,
    includeArchived ? 3 : 1,
  ],
  albums: (pageId: string | undefined) => [
    pageId ?? null,
    null,
    null,
    null,
    1,
    null,
    null,
    100,
    [2],
    5,
  ],
  albumItems: (album: { mediaKey: string; authKey?: string }, pageId: string | undefined) => [
    album.mediaKey,
    pageId ?? null,
    null,
    album.authKey ?? null,
  ],
  itemDetails: (mediaKey: string, album?: { mediaKey: string; authKey?: string }) => [
    mediaKey,
    null,
    album?.authKey ?? null,
    null,
    album?.mediaKey ?? null,
  ],
  bulkInfo: (mediaKeys: string[]) => {
    const fields: unknown[] = Array(36).fill(null);
    fields[24] = [];
    fields[35] = [];
    return [[[mediaKeys.map((k) => [k])], [fields]]];
  },
};

/**
 * Share of a page's items allowed to fail required fields before the whole
 * response counts as changed. Below it, bad items are skipped and reported.
 */
export const DRIFT_THRESHOLD = 0.5;

/**
 * Parse a list. Items with required-field problems are skipped; if most of
 * them have problems, the response shape has changed and this throws.
 */
export function parseList(
  raw: unknown,
  rpc: RpcSpec,
  key: string,
  issues: Issue[],
  strict = false,
): Record<string, unknown>[] {
  const spec = rpc.lists![key]!;
  const name = `${rpc.name}.${key}`;
  const list = get(raw, spec.list);
  if (list == null) return []; // empty page
  if (!Array.isArray(list)) {
    throw new ShapeError(rpc.name, [
      { field: name, path: formatPath(spec.list), problem: "wrong kind", found: preview(list) },
    ]);
  }
  const out: Record<string, unknown>[] = [];
  let bad = 0;
  for (const raw of list) {
    const before = issues.length;
    const parsed = parseFields(raw, spec.table, name, issues);
    const required = issues
      .slice(before)
      .some((i) => spec.table[i.field.slice(name.length + 1)]?.required);
    if (required) bad++;
    else out.push(parsed);
  }
  if (bad && (strict || bad / list.length > DRIFT_THRESHOLD))
    throw new ShapeError(rpc.name, issues);
  return out;
}

export function nextPage(raw: unknown, rpc: RpcSpec, key: string): string | undefined {
  const path = rpc.lists?.[key]?.next;
  const v = path ? get(raw, path) : undefined;
  return typeof v === "string" && v ? v : undefined;
}
