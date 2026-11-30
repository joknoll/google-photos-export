import { describe, expect, it } from "vite-plus/test";
import {
  GooglePhotosApi,
  parseBatchResponse,
  parsers,
  parseWizData,
  ShapeError,
  get,
  type Issue,
} from "../src";

const item = (key: string, ts: unknown = 1_700_000_000_000, ext: object = {}) => {
  const d: unknown[] = Array(15).fill(null);
  d[0] = key;
  d[1] = [`https://lh3.googleusercontent.com/${key}`];
  d[2] = ts;
  d[3] = `dedup-${key}`;
  d[4] = 0;
  d[14] = ext;
  return d;
};

describe("batchexecute", () => {
  it("extracts WIZ_global_data fields", () => {
    const html = `<script>window.WIZ_global_data = {"FdrFJe":"-123","SNlM0e":"tok:1\\u003d","cfb2h":"boq_photos_123","eptZe":"/_/PhotosUi/"};</script>`;
    expect(parseWizData(html)).toEqual({
      at: "tok:1=",
      sid: "-123",
      bl: "boq_photos_123",
      path: "/_/PhotosUi/",
    });
    expect(parseWizData("nothing here")).toBeNull();
  });

  it("unwraps the wrb.fr envelope", () => {
    const body = `)]}'\n\n123\n[["wrb.fr","lcxiM","[[1,2],\\"next\\"]",null,null,null,"generic"]]\n25\n[["e",4,null,null,123]]`;
    expect(parseBatchResponse(body, "lcxiM")).toEqual([[1, 2], "next"]);
    expect(() => parseBatchResponse(')]}\'\n[["e"]]', "x")).toThrow(/wrb.fr/);
  });
});

describe("paths", () => {
  it("follows indexes, negative indexes, keys and {has}", () => {
    const v = [1, [2, { "7": "x" }], [null, { a: 1 }, { b: [9] }]];
    expect(get(v, [1, -1, "7"])).toBe("x");
    expect(get(v, [2, { has: "b" }, "b", 0])).toBe(9);
    expect(get(v, [5, 0])).toBeUndefined();
    expect(get(v, [0, 0])).toBeUndefined();
  });
});

describe("parsers", () => {
  it("parses timeline items and the next page", () => {
    const raw = [
      [item("k1", 1_700_000_000_000, { "76647426": [5000], "146008172": [1] })],
      "page2",
    ];
    const page = parsers.timeline(raw);
    expect(page.nextPageId).toBe("page2");
    expect(page.items[0]).toMatchObject({
      mediaKey: "k1",
      duration: 5000,
      isLivePhoto: true,
      isArchived: false,
    });
  });

  it("treats a missing list as an empty page", () => {
    expect(parsers.timeline([null, null])).toEqual({ items: [], nextPageId: undefined });
  });

  it("skips and reports a few bad items", () => {
    const issues: Issue[] = [];
    const raw = [[item("k1"), item("k2"), item("k3", "not a time")]];
    const page = parsers.timeline(raw, issues);
    expect(page.items.map((i) => i.mediaKey)).toEqual(["k1", "k2"]);
    expect(issues).toEqual([
      expect.objectContaining({ field: "timeline.item.timestamp", problem: "wrong kind" }),
    ]);
  });

  it("throws ShapeError when most items are wrong (a moved field)", () => {
    // timestamp moved from [2] to [5]
    const moved = [1, 2, 3].map((n) => {
      const d = item(`k${n}`);
      d[5] = d[2];
      d[2] = null;
      return d;
    });
    expect(() => parsers.timeline([moved])).toThrow(ShapeError);
    try {
      parsers.timeline([moved]);
    } catch (err) {
      expect((err as ShapeError).message).toMatch(/timeline\.item\.timestamp/);
    }
  });

  it("strict mode throws on any bad item", () => {
    expect(() => parsers.timeline([[item("k1"), item("k2", null)]], [], true)).toThrow(ShapeError);
  });

  it("throws when the list itself isn't a list", () => {
    expect(() => parsers.albums(["oops"])).toThrow(ShapeError);
  });

  it("reads optional fields only when they have the right kind", () => {
    const issues: Issue[] = [];
    const details = parsers.itemDetails([[], 12345], issues);
    expect(details.downloadUrl).toBeUndefined();
    expect(issues[0]).toMatchObject({ field: "itemDetails.downloadUrl", problem: "wrong kind" });
  });
});

describe("preflight", () => {
  const healthy: Record<string, unknown> = {
    lcxiM: [[item("k1"), item("k2")], null],
    EWgK9e: [[null, [["k1", [null, null, null, "IMG_1.JPG", null, null, 1, 2, 3, 10]]]]],
    VrseUb: [[], "https://photos.fife.usercontent.google.com/x"],
    Z5xsfc: [[["a1", null, { "72930366": [null, "Album", [], 1, false, null] }]], null],
    snAcKc: [null, [item("ak1")], null],
  };
  const api = (overrides: Record<string, unknown> = {}) =>
    new GooglePhotosApi(async (rpcid) => ({ ...healthy, ...overrides })[rpcid]);

  it("passes on healthy responses", async () => {
    await expect(api().preflight()).resolves.toEqual({
      libraryEmpty: false,
      checked: ["timeline", "bulkInfo", "itemDetails", "albums", "albumItems"],
    });
  });

  it("fails when file names disappear", async () => {
    const noNames = [[null, [["k1", [null, null, null, null]]]]];
    await expect(api({ EWgK9e: noNames }).preflight()).rejects.toThrow(/bulkInfo\.item\.fileName/);
  });

  it("fails when download URLs disappear", async () => {
    await expect(api({ VrseUb: [[], null] }).preflight()).rejects.toThrow(/downloadUrl/);
  });

  it("fails on a single malformed item", async () => {
    await expect(api({ lcxiM: [[item("k1", null)], null] }).preflight()).rejects.toThrow(
      ShapeError,
    );
  });

  it("reports raw payloads and non-fatal issues through hooks", async () => {
    const raws: string[] = [];
    const reported: string[] = [];
    const client = new GooglePhotosApi(async () => [[item("k1"), item("k2"), item("k3", "x")]], {
      onRaw: (rpcid) => raws.push(rpcid),
      onIssues: (rpc, issues) => reported.push(`${rpc}:${issues[0]!.field}`),
    });
    await client.timelinePage(undefined, true);
    expect(raws).toEqual(["lcxiM"]);
    expect(reported).toEqual(["timeline:timeline.item.timestamp"]);
  });
});
