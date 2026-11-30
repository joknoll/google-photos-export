import { describe, expect, it } from "vite-plus/test";
import { checkCompatibility, type CheckResult } from "../src";

const item = (key: string, ts: number, ext: object = {}) => {
  const d: unknown[] = Array(15).fill(null);
  d[0] = key;
  d[1] = [`https://lh3.googleusercontent.com/${key}`];
  d[2] = ts;
  d[3] = `dedup-${key}`;
  d[4] = 0;
  d[14] = ext;
  return d;
};

const files: Record<string, { fileName: string; size: number }> = {
  k1: { fileName: "IMG_0001.HEIC", size: 1000 },
  k2: { fileName: "VID_0002.mp4", size: 2000 },
  k3: { fileName: "IMG_0003.JPG", size: 3000 },
};

/** bulkInfo entry with the file name at [1][namePos]. */
const bulkEntry = (k: string, namePos = 3) => {
  const info: unknown[] = [null, null, null, null, null, null, null, null, null, files[k]!.size];
  info[namePos] = files[k]!.fileName;
  return [k, info];
};

function fakeGoogle(opts: { namePos?: number } = {}) {
  const responses: Record<string, (data: any) => unknown> = {
    lcxiM: () => [
      [
        item("k1", 1_700_000_003_000, { "146008172": [1] }),
        item("k2", 1_700_000_002_000, { "76647426": [5000] }),
        item("k3", 1_700_000_001_000),
      ],
      null,
    ],
    Z5xsfc: () => [[["a1", null, { "72930366": [null, "Album", [], 2, false, null] }]], null],
    snAcKc: () => [null, [item("k1", 1_700_000_003_000), item("x9", 1_600_000_000_000)], null],
    EWgK9e: (data) => [
      [null, (data[0][0][0] as [string][]).map(([k]) => bulkEntry(k, opts.namePos))],
    ],
    VrseUb: (data) => [
      [
        data[0],
        { "146008172": [null, null, null, "https://video-downloads.googleusercontent.com/live"] },
      ],
      `https://photos.fife.usercontent.google.com/${data[0]}`,
    ],
  };
  return {
    send: async (rpcid: string, data: unknown) => responses[rpcid]!(data),
    fetchFile: async (url: string) => files[url.split("/").at(-1)!]!,
  };
}

const byId = (checks: CheckResult[]) => Object.fromEntries(checks.map((c) => [c.id, c]));

describe("checkCompatibility", () => {
  it("passes against healthy responses", async () => {
    const google = fakeGoogle();
    const report = await checkCompatibility(google.send, {
      fetchFile: google.fetchFile,
      build: "boq_test",
    });
    const checks = byId(report.checks);
    expect(report.checks.filter((c) => c.status === "fail" || c.status === "warn")).toEqual([]);
    expect(checks.fileNames).toMatchObject({
      status: "pass",
      detail: "3 names match the downloads",
    });
    expect(checks.timestamps).toMatchObject({ status: "pass" });
    expect(checks.livePhotos).toMatchObject({ status: "pass" });
    expect(report.build).toBe("boq_test");
  });

  it("finds a moved file name field and suggests the new path", async () => {
    const google = fakeGoogle({ namePos: 4 });
    const report = await checkCompatibility(google.send, { fetchFile: google.fetchFile });
    expect(byId(report.checks).fileNames).toMatchObject({
      status: "fail",
      fix: "bulkInfo.item.fileName: [1][3] -> [1][4]",
    });
  });

  it("falls back like the backup when an item has no download link", async () => {
    const google = fakeGoogle();
    const send = async (rpcid: string, data: any) =>
      rpcid === "VrseUb" && data[0] === "k2" ? [[data[0]], null] : google.send(rpcid, data);
    const fetched: string[] = [];
    const report = await checkCompatibility(send, {
      fetchFile: async (url) => (
        fetched.push(url),
        google.fetchFile(url.replace(/.*\/(k\d)=dv$/, "x/$1"))
      ),
    });
    expect(fetched).toContain("https://lh3.googleusercontent.com/k2=dv");
    expect(byId(report.checks).downloads).toMatchObject({
      status: "warn",
      detail: "3 of 3 sample files downloaded; video: no download link, fallback link worked",
    });
    expect(byId(report.checks).fileNames).toMatchObject({
      status: "pass",
      detail: "2 names match the downloads",
    });
  });

  it("exports sanitized fixtures that keep rpcids and structure", async () => {
    const google = fakeGoogle();
    const report = await checkCompatibility(google.send, { fetchFile: google.fetchFile });
    const ids = report.fixtures.map((f) => f.rpcid).sort();
    expect(ids).toEqual(["EWgK9e", "VrseUb", "Z5xsfc", "lcxiM", "snAcKc"]);
    const text = JSON.stringify(report.fixtures);
    expect(text).not.toContain("IMG_0001.HEIC");
    expect(text).not.toContain("photos.fife.usercontent.google.com/k");
    expect(text).toContain("file_1.HEIC");
  });
});
