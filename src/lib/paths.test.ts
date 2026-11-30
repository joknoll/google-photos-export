import { describe, expect, it } from "vite-plus/test";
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
