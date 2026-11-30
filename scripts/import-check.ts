/**
 * Import test data saved from the extension's Compatibility card.
 *
 * Usage: vpx scripts/import-check.ts <gphotos-api-check-YYYY-MM-DD.json>
 *
 * Writes each response to packages/gphotos-api/fixtures/<rpcid>/<date>.json,
 * prints the check results and what changed structurally since the previous
 * fixture. Then run `vp test`; new fixtures get snapshots, and a fixture that
 * no longer parses shows exactly which field broke.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  diffShapes,
  formatDiff,
  RPC_BY_ID,
  shapeOf,
  type CompatReport,
  type Fixture,
} from "gphotos-api";

const file = process.argv[2];
if (!file) {
  console.error("Usage: vpx scripts/import-check.ts <gphotos-api-check-YYYY-MM-DD.json>");
  process.exit(1);
}
const ROOT = join(import.meta.dirname, "..");
const FIXTURES = join(ROOT, "packages", "gphotos-api", "fixtures");
const report = JSON.parse(readFileSync(file, "utf8")) as CompatReport;

const MARK = { pass: "✓", warn: "!", fail: "✗", skip: "-" } as const;
console.log(`Check from ${report.at}${report.build ? `, build ${report.build}` : ""}:`);
for (const c of report.checks) {
  console.log(`  ${MARK[c.status]} ${c.label}${c.detail ? `: ${c.detail}` : ""}`);
  if (c.fix) console.log(`      fix: ${c.fix}`);
}

const load = (path: string) => JSON.parse(readFileSync(path, "utf8")) as Fixture;
for (const fx of report.fixtures) {
  const dir = join(FIXTURES, fx.rpcid);
  mkdirSync(dir, { recursive: true });
  const previous = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => load(join(dir, f)))
    .toSorted(
      (a, b) =>
        Number(!!b.synthetic) - Number(!!a.synthetic) || a.recordedAt.localeCompare(b.recordedAt),
    )
    .at(-1);
  const target = join(dir, `${fx.recordedAt.slice(0, 10)}.json`);
  writeFileSync(target, `${JSON.stringify(fx, null, 2)}\n`);
  console.log(`\n${RPC_BY_ID[fx.rpcid]?.name ?? fx.rpcid} -> ${relative(ROOT, target)}`);
  if (previous) {
    const diff = formatDiff(diffShapes(shapeOf(previous.response), shapeOf(fx.response)));
    console.log(
      `  compared with ${previous.synthetic ? "synthetic fixture" : previous.recordedAt.slice(0, 10)}:`,
    );
    console.log(diff.replace(/^/gm, "    "));
  }
}
console.log("\nReview the new files before committing, then run `vp test`.");
