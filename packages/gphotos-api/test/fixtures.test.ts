/**
 * Golden tests: every recorded (or synthetic) response in fixtures/ must still
 * parse strictly. Snapshots make parser changes visible in review.
 * Add new fixtures from the extension's Compatibility card (Save test data)
 * with `vpx scripts/import-check.ts <file>`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { parseByRpcId, type Fixture, type Issue } from "../src";

const dir = join(import.meta.dirname, "..", "fixtures");
const files = readdirSync(dir, { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".json"))
  .sort();

describe("fixtures", () => {
  it("exist", () => expect(files.length).toBeGreaterThan(0));

  for (const file of files) {
    it(file, () => {
      const fx = JSON.parse(readFileSync(join(dir, file), "utf8")) as Fixture;
      const issues: Issue[] = [];
      const parsed = parseByRpcId(fx.rpcid, fx.response, issues, true);
      expect(issues).toEqual([]);
      expect(parsed).toMatchSnapshot();
    });
  }
});
