import { describe, expect, it } from "vite-plus/test";
import { parseBatchResponse, parseWizData } from "./batchexecute";
import { parseAlbumItemsPage, parseAlbumsPage, parseBulkInfo, parseTimelinePage } from "./gphotos";
import { dateFolder, fileNameFromDisposition, sanitizeFileName, withSuffix } from "./paths";

describe("paths", () => {
  it("sanitizes reserved characters and trailing dots", () => {
    expect(sanitizeFileName("a/b:c*?.jpg")).toBe("a_b_c__.jpg");
    expect(sanitizeFileName("name. ")).toBe("name");
    expect(sanitizeFileName("")).toBe("unnamed");
  });

  it("adds suffixes before the extension", () => {
    expect(withSuffix("IMG_1.JPG", "abc")).toBe("IMG_1 (abc).JPG");
    expect(withSuffix("noext", "abc")).toBe("noext (abc)");
  });

  it("uses the local capture date for folders", () => {
    // 2024-01-31T23:30Z at UTC+2 is already February locally.
    expect(dateFolder(Date.UTC(2024, 0, 31, 23, 30), 2 * 3600_000)).toEqual(["2024", "02"]);
    expect(dateFolder(Number.NaN)).toEqual(["unknown-date", "00"]);
  });

  it("parses content-disposition", () => {
    expect(fileNameFromDisposition('attachment; filename="IMG 1.jpg"')).toBe("IMG 1.jpg");
    expect(fileNameFromDisposition("attachment; filename*=UTF-8''f%C3%BCr.jpg")).toBe("für.jpg");
    expect(fileNameFromDisposition(null)).toBeUndefined();
  });
});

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

describe("gphotos parsers", () => {
  it("parses timeline items", () => {
    const raw = [
      [
        [
          "key1",
          ["https://lh3/x", 100, 200],
          1700000000000,
          "dedup1",
          3600000,
          1700000001000,
          null,
          null,
          null,
          null,
          null,
          null,
          null,
          false,
          { 76647426: [5000], 146008172: [1, 2] },
        ],
      ],
      "page2",
    ];
    const page = parseTimelinePage(raw);
    expect(page.nextPageId).toBe("page2");
    expect(page.items[0]).toMatchObject({
      mediaKey: "key1",
      thumb: "https://lh3/x",
      timestamp: 1700000000000,
      timezoneOffset: 3600000,
      duration: 5000,
      isLivePhoto: true,
    });
  });

  it("parses bulk info", () => {
    const raw = [[null, [["key1", [null, null, "desc", "IMG_1.HEIC", null, null, 1, 2, 3, 4242]]]]];
    expect(parseBulkInfo(raw)).toEqual([
      { mediaKey: "key1", description: "desc", fileName: "IMG_1.HEIC", size: 4242 },
    ]);
  });

  it("parses albums", () => {
    const raw = [
      [
        [
          "albumKey",
          ["thumb"],
          null,
          null,
          null,
          null,
          ["actor"],
          { 72930366: [null, "Holiday", [], 42, true, "auth"] },
        ],
      ],
      "next",
    ];
    expect(parseAlbumsPage(raw)).toEqual({
      albums: [
        { mediaKey: "albumKey", title: "Holiday", itemCount: 42, isShared: true, authKey: "auth" },
      ],
      nextPageId: "next",
    });
  });

  it("parses album items (items at [1], next page at [2])", () => {
    const raw = [
      null,
      [["itemKey", ["thumb"], 1, "dedup", 0, 2, {}]],
      "p2",
      ["albumKey", "Holiday"],
    ];
    const page = parseAlbumItemsPage(raw);
    expect(page.nextPageId).toBe("p2");
    expect(page.items[0]).toMatchObject({ mediaKey: "itemKey", dedupKey: "dedup", timestamp: 1 });
  });
});
