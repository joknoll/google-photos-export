import { describe, expect, it } from "vite-plus/test";
import {
  diffShapes,
  formatDiff,
  locate,
  RPCS,
  sanitize,
  shapeOf,
  suggestItemPaths,
  trimList,
} from "../src";

const page = (ts: (n: number) => [number, unknown]) => [
  [1, 2, 3].map((n) => {
    const d: unknown[] = [`key${n}`, ["https://lh3.googleusercontent.com/x"], null, `dedup${n}`, 0];
    const [i, v] = ts(n);
    d[i] = v;
    return d;
  }),
  "next",
];

describe("shapes", () => {
  it("collapses lists and reports moved fields", () => {
    const before = shapeOf(page((n) => [2, 1_700_000_000_000 + n]));
    const after = shapeOf(page((n) => [5, 1_700_000_000_000 + n]));
    expect(before.get("$[0][*][2]")).toBe("number");
    const diff = diffShapes(before, after);
    expect(diff.changed).toEqual([["$[0][*][2]", "number", "null"]]);
    expect(diff.added).toEqual([["$[0][*][5]", "number"]]);
    expect(formatDiff(diff)).toContain("~ $[0][*][2]: number -> null");
    expect(formatDiff(diff)).toContain("+ $[0][*][5]: number");
  });

  it("ignores optional fields that are sometimes null", () => {
    const a = shapeOf([
      [
        [1, null],
        [2, "x"],
      ],
    ]);
    const b = shapeOf([
      [
        [1, "y"],
        [2, "z"],
      ],
    ]);
    expect(diffShapes(a, b).changed).toEqual([]);
  });
});

describe("locate", () => {
  it("finds a value and suggests item-relative paths", () => {
    const raw = page((n) => [5, 1_700_000_000_000 + n]);
    expect(locate(raw, 1_700_000_000_002)).toEqual([[0, 1, 5]]);
    expect(suggestItemPaths(raw, RPCS.timeline.lists.item, 1_700_000_000_002)).toEqual([[[5], 1]]);
  });
});

describe("sanitize", () => {
  it("keeps structure, kinds and equality but drops personal strings", () => {
    const raw = [
      "AF1QipAbcdefghijklmnop",
      ["https://lh3.googleusercontent.com/secret-path", "IMG_2024.HEIC", "Trip to Rome"],
      { "72930366": ["AF1QipAbcdefghijklmnop", 42, true, null, "abc"] },
    ];
    const out = sanitize(raw);
    expect(out).toEqual([
      "KEY_1",
      ["https://lh3.googleusercontent.com/redacted_1", "file_1.HEIC", "text_1"],
      { "72930366": ["KEY_1", 42, true, null, "abc"] },
    ]);
    expect(sanitize(raw, { keep: ["Trip to Rome"] })[1]).toContain("Trip to Rome");
  });

  it("is idempotent", () => {
    const once = sanitize([
      "AF1QipAbcdefghijklmnop",
      "https://lh3.google.com/x",
      "IMG_1.JPG",
      "Some text",
    ]);
    expect(sanitize(once)).toEqual(once);
  });

  it("removes locations but keeps timestamps, offsets and sizes", () => {
    const item = [
      "key",
      1_700_000_000_000,
      [1_630_505_022_000, 7_200_000],
      {
        "129168200": [
          [[473_728_000, 89_699_389], 5],
          [null, null, null, null, [[null, ["Zürich"]]]],
        ],
      },
      [123_456_789, 98_765_432],
      [4032, 3024],
    ];
    expect(sanitize(item)).toEqual([
      "key",
      1_700_000_000_000,
      [1_630_505_022_000, 7_200_000],
      {
        "129168200": [
          [[0, 0], 0],
          [null, null, null, null, [[null, ["text_1"]]]],
        ],
      },
      [0, 0],
      [4032, 3024],
    ]);
  });
});

describe("trimList", () => {
  it("keeps the items that cover the most shapes, in order", () => {
    const plain = (n: number) => [`k${n}`, 1];
    const video = ["v", 1, { "76647426": [5] }];
    const live = ["l", 1, { "146008172": [1] }];
    const raw = [[plain(1), plain(2), video, plain(3), live, plain(4)], "next"];
    expect(trimList(raw, [0], 3)).toEqual([[plain(1), video, live], "next"]);
    expect(raw[0]).toHaveLength(6); // input untouched
    expect(trimList(raw, [0], 10)).toBe(raw);
  });
});
