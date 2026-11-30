/**
 * Declarative field tables for Google Photos' nested-array RPC payloads.
 *
 * Each field says where its value lives (a path) and what it must look like.
 * When Google moves a field, the fix is a one-line path change, and
 * `locate()` can usually find the new path from a known value.
 */

/**
 * One step into a payload:
 * - number: array index (negative counts from the end)
 * - string: object key (extension objects are keyed by numeric strings)
 * - { has: key }: the first array element that is an object containing `key`
 */
export type Step = number | string | { has: string };
export type Path = readonly Step[];

export function get(value: unknown, path: Path): unknown {
  let cur = value;
  for (const step of path) {
    if (cur == null || typeof cur !== "object") return undefined;
    if (typeof step === "number") {
      if (!Array.isArray(cur)) return undefined;
      cur = cur.at(step);
    } else if (typeof step === "string") {
      cur = (cur as Record<string, unknown>)[step];
    } else {
      if (!Array.isArray(cur)) return undefined;
      cur = cur.find((x) => x && typeof x === "object" && !Array.isArray(x) && step.has in x);
    }
  }
  return cur;
}

export function formatPath(path: Path): string {
  return path
    .map((s) =>
      typeof s === "number" ? `[${s}]` : typeof s === "string" ? `.${s}` : `{has ${s.has}}`,
    )
    .join("");
}

export type Kind =
  /** Non-empty string. */
  | "string"
  /** http(s) URL. */
  | "url"
  /** Finite number. */
  | "number"
  /** Milliseconds since epoch between 1900 and tomorrow. */
  | "timestamp"
  /** Anything; read as truthy/falsy. */
  | "flag";

export interface Field {
  path: Path;
  kind: Kind;
  /** A missing or malformed required field is a shape error; optional ones only need the right kind when present. */
  required?: boolean;
}

export type Table = Record<string, Field>;

type KindType<K extends Kind> = K extends "flag"
  ? boolean
  : K extends "number" | "timestamp"
    ? number
    : string;
export type Parsed<T extends Table> = {
  [F in keyof T as T[F]["required"] extends true ? F : never]: KindType<T[F]["kind"]>;
} & {
  [F in keyof T as T[F]["required"] extends true ? never : F]?: KindType<T[F]["kind"]>;
};

export interface Issue {
  /** e.g. `timeline.item.timestamp` */
  field: string;
  path: string;
  problem: "missing" | "wrong kind";
  /** Short preview of what was found. */
  found: string;
}

const MIN_TS = Date.UTC(1900, 0, 1);

function ok(kind: Kind, v: unknown): boolean {
  switch (kind) {
    case "string":
      return typeof v === "string" && v.length > 0;
    case "url":
      return typeof v === "string" && /^https?:\/\//.test(v);
    case "number":
      return typeof v === "number" && Number.isFinite(v);
    case "timestamp":
      return typeof v === "number" && v >= MIN_TS && v <= Date.now() + 86_400_000;
    case "flag":
      return true;
  }
}

export function preview(v: unknown): string {
  const s = JSON.stringify(v) ?? String(v);
  return s.length > 60 ? `${s.slice(0, 57)}…` : s;
}

/**
 * Read every field of `table` from `raw`. Values that fail their kind are
 * dropped (left undefined) and reported in `issues`.
 */
export function parseFields<T extends Table>(
  raw: unknown,
  table: T,
  name: string,
  issues: Issue[],
): Parsed<T> {
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(table)) {
    const v = get(raw, field.path);
    if (field.kind === "flag") {
      out[key] = Boolean(v);
      continue;
    }
    if (v == null || v === "") {
      if (field.required)
        issues.push({
          field: `${name}.${key}`,
          path: formatPath(field.path),
          problem: "missing",
          found: preview(v),
        });
      continue;
    }
    if (!ok(field.kind, v)) {
      issues.push({
        field: `${name}.${key}`,
        path: formatPath(field.path),
        problem: "wrong kind",
        found: preview(v),
      });
      continue;
    }
    out[key] = v;
  }
  return out as Parsed<T>;
}

/** Thrown when a response no longer looks like what the tables describe. */
export class ShapeError extends Error {
  constructor(
    readonly rpc: string,
    readonly issues: Issue[],
  ) {
    const fields = [...new Set(issues.map((i) => i.field))];
    super(
      `Google Photos seems to have changed its internal API (${fields.slice(0, 3).join(", ")}${
        fields.length > 3 ? ", …" : ""
      }).`,
    );
    this.name = "ShapeError";
  }
}
