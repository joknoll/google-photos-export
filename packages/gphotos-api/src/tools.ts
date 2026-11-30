/**
 * Tools for noticing and fixing API drift: structural shapes and diffs,
 * finding where a known value moved to, and sanitizing payloads for fixtures.
 */
import type { Path, Step } from "./fields";
import type { ListSpec } from "./rpcs";

// ---- shapes ------------------------------------------------------------------

/** path -> kind(s), e.g. `$[0][*][2]` -> `number`. Lists are collapsed to `[*]`. */
export type Shape = Map<string, string>;

function kindOf(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "string") return /^https?:\/\//.test(v) ? "url" : "string";
  return typeof v;
}

/** Arrays whose elements are all arrays or objects are treated as lists. */
function isList(v: unknown[]): boolean {
  return v.length >= 2 && v.every((x) => x !== null && typeof x === "object");
}

function add(shape: Shape, path: string, kind: string) {
  const prev = shape.get(path);
  if (!prev) shape.set(path, kind);
  else if (!prev.split("|").includes(kind))
    shape.set(path, [...prev.split("|"), kind].sort().join("|"));
}

export function shapeOf(value: unknown, shape: Shape = new Map(), path = "$", depth = 0): Shape {
  add(shape, path, kindOf(value));
  if (depth > 12 || value === null || typeof value !== "object") return shape;
  if (Array.isArray(value)) {
    if (isList(value)) {
      for (const x of value.slice(0, 20)) shapeOf(x, shape, `${path}[*]`, depth + 1);
    } else {
      value.forEach((x, i) => shapeOf(x, shape, `${path}[${i}]`, depth + 1));
    }
  } else {
    for (const [k, x] of Object.entries(value)) shapeOf(x, shape, `${path}.${k}`, depth + 1);
  }
  return shape;
}

export interface ShapeDiff {
  added: [path: string, kind: string][];
  removed: [path: string, kind: string][];
  changed: [path: string, from: string, to: string][];
}

/**
 * `number|null` vs `number` is just optional data. But a field that was always
 * set and is now always empty (or the reverse) is how a moved field looks.
 */
function sameKind(a: string, b: string) {
  const strip = (k: string) =>
    k
      .split("|")
      .filter((x) => x !== "null")
      .join("|");
  return strip(a) === strip(b);
}

export function diffShapes(before: Shape, after: Shape): ShapeDiff {
  const diff: ShapeDiff = { added: [], removed: [], changed: [] };
  for (const [p, k] of after) {
    const old = before.get(p);
    if (old === undefined) diff.added.push([p, k]);
    else if (!sameKind(old, k)) diff.changed.push([p, old, k]);
  }
  for (const [p, k] of before) if (!after.has(p)) diff.removed.push([p, k]);
  return diff;
}

export function formatDiff(diff: ShapeDiff): string {
  const lines = [
    ...diff.changed.map(([p, a, b]) => `~ ${p}: ${a} -> ${b}`),
    ...diff.removed.map(([p, k]) => `- ${p}: ${k}`),
    ...diff.added.map(([p, k]) => `+ ${p}: ${k}`),
  ];
  return lines.length ? lines.join("\n") : "(no structural changes)";
}

// ---- locate ------------------------------------------------------------------

/** Every path at which `target` occurs in `value`. */
export function locate(
  value: unknown,
  target: unknown,
  path: Step[] = [],
  out: Path[] = [],
): Path[] {
  if (value === target) out.push([...path]);
  else if (Array.isArray(value)) value.forEach((x, i) => locate(x, target, [...path, i], out));
  else if (value && typeof value === "object")
    for (const [k, x] of Object.entries(value)) locate(x, target, [...path, k], out);
  return out;
}

/**
 * Where, relative to a list item, `target` sits. Returns candidate item-relative
 * paths with how often each occurred, most frequent first.
 */
export function suggestItemPaths(raw: unknown, spec: ListSpec, target: unknown): [Path, number][] {
  const counts = new Map<string, [Path, number]>();
  for (const abs of locate(raw, target)) {
    const prefix = spec.list;
    if (abs.length <= prefix.length + 1) continue;
    if (!prefix.every((s, i) => s === abs[i]) || typeof abs[prefix.length] !== "number") continue;
    const rel = abs.slice(prefix.length + 1);
    const key = JSON.stringify(rel);
    const entry = counts.get(key) ?? [rel, 0];
    entry[1]++;
    counts.set(key, entry);
  }
  return [...counts.values()].sort((a, b) => b[1] - a[1]);
}

// ---- sanitize ----------------------------------------------------------------

export interface SanitizeOptions {
  /** Strings to keep verbatim (e.g. known test file names). */
  keep?: Iterable<string>;
}

/** Output of an earlier sanitize(), so sanitizing twice changes nothing. */
const PLACEHOLDER = /^(KEY_\d+|text_\d+|file_\d+\.[A-Za-z0-9]+|https?:\/\/[^/]+\/redacted_\d+)$/;

/** Extension keys whose numbers are personal: 129168200 is an item's location. */
const PRIVATE_NUMBER_KEYS = new Set(["129168200"]);

/** `[lat, lng]` in degrees × 10^7, as Google stores coordinates. Timestamps are too large to match. */
function looksLikeCoordinates(v: unknown[]): boolean {
  if (v.length !== 2 || !v.every((x) => Number.isInteger(x))) return false;
  const [lat, lng] = v as [number, number];
  return (
    Math.abs(lat) > 1e6 && Math.abs(lat) <= 9e8 && Math.abs(lng) > 1e6 && Math.abs(lng) <= 1.8e9
  );
}

/** Same structure, every number set to 0. */
function zeroNumbers(v: unknown): unknown {
  if (typeof v === "number") return 0;
  if (Array.isArray(v)) return v.map(zeroNumbers);
  if (v && typeof v === "object")
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, zeroNumbers(x)]));
  return v;
}

/**
 * Replace personal strings with stable placeholders while keeping structure
 * and kinds: URLs keep their origin, keys/tokens become `KEY_n`, file names
 * keep their extension, other text becomes `text_n`. Locations (known
 * location fields, and anything shaped like coordinates) become 0. Other
 * numbers, booleans and object keys (field ids) are kept. Equal inputs map to
 * equal outputs.
 */
export function sanitize<T>(value: T, opts: SanitizeOptions = {}): T {
  const keep = new Set(opts.keep);
  const seen = new Map<string, string>();
  const counters = { url: 0, key: 0, file: 0, text: 0 };
  const replace = (s: string): string => {
    if (keep.has(s) || s.length <= 3 || PLACEHOLDER.test(s)) return s;
    const hit = seen.get(s);
    if (hit) return hit;
    let out: string;
    const url = /^(https?:\/\/[^/]+)/.exec(s);
    const file = /\.([A-Za-z0-9]{2,5})$/.exec(s);
    if (url) out = `${url[1]}/redacted_${++counters.url}`;
    else if (/^[A-Za-z0-9_-]{16,}$/.test(s)) out = `KEY_${++counters.key}`;
    else if (file && !s.includes(" ") && s.length < 120) out = `file_${++counters.file}.${file[1]}`;
    else out = `text_${++counters.text}`;
    seen.set(s, out);
    return out;
  };
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return replace(v);
    if (Array.isArray(v)) return looksLikeCoordinates(v) ? [0, 0] : v.map(walk);
    if (v && typeof v === "object")
      return Object.fromEntries(
        Object.entries(v).map(([k, x]) => [
          k,
          PRIVATE_NUMBER_KEYS.has(k) ? zeroNumbers(walk(x)) : walk(x),
        ]),
      );
    return v;
  };
  return walk(value) as T;
}

// ---- fixtures ----------------------------------------------------------------

export interface Fixture {
  rpcid: string;
  recordedAt: string;
  /** Google Photos build label (`bl`) at recording time. */
  build?: string;
  /** Hand-made rather than recorded. */
  synthetic?: boolean;
  request: unknown;
  response: unknown;
}

// ---- trimming ----------------------------------------------------------------

/**
 * Shorten the list at `path` to at most `max` items, keeping the items that
 * together cover the most structural variants (videos, Live Photos,
 * locations…), so a small fixture still exercises every shape.
 */
export function trimList(raw: unknown, path: Path, max: number): unknown {
  const list = path.reduce<unknown>(
    (cur, step) => (Array.isArray(cur) && typeof step === "number" ? cur.at(step) : undefined),
    raw,
  );
  if (!Array.isArray(list) || list.length <= max) return raw;

  const shapes = list.map((item) => new Set(shapeOf(item).keys()));
  const covered = new Set<string>();
  const picked: number[] = [];
  while (picked.length < max) {
    let best = -1;
    let gain = 0;
    shapes.forEach((s, i) => {
      if (picked.includes(i)) return;
      const g = [...s].filter((p) => !covered.has(p)).length;
      if (g > gain) [best, gain] = [i, g];
    });
    if (best < 0) break;
    picked.push(best);
    for (const p of shapes[best]!) covered.add(p);
  }
  // Fill up with the first items, keep original order.
  for (let i = 0; picked.length < Math.min(max, list.length) && i < list.length; i++)
    if (!picked.includes(i)) picked.push(i);
  const trimmed = picked.toSorted((a, b) => a - b).map((i) => list[i]);

  const copy = structuredClone(raw) as unknown[];
  let parent: unknown = copy;
  for (const step of path.slice(0, -1)) parent = (parent as unknown[])[step as number];
  (parent as unknown[])[path.at(-1) as number] = trimmed;
  return copy;
}
