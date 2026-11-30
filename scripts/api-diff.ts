/**
 * Show structural changes between recorded responses of an RPC.
 *
 * Usage:
 *   vpx scripts/api-diff.ts                 # latest two fixtures of every RPC
 *   vpx scripts/api-diff.ts <old.json> <new.json>
 *
 * Only shapes are compared (which path holds which kind), so a moved field
 * shows up as one `~`/`-` line and one `+` line, regardless of values.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { diffShapes, formatDiff, RPC_BY_ID, shapeOf, type Fixture } from "gphotos-api";

const FIXTURES = join(import.meta.dirname, "..", "packages", "gphotos-api", "fixtures");
const load = (file: string) => JSON.parse(readFileSync(file, "utf8")) as Fixture;

function show(oldFile: string, newFile: string) {
  const a = load(oldFile);
  const b = load(newFile);
  const name = RPC_BY_ID[b.rpcid]?.name ?? b.rpcid;
  console.log(
    `\n${name} (${b.rpcid}): ${a.recordedAt.slice(0, 10)} -> ${b.recordedAt.slice(0, 10)}`,
  );
  if (a.build || b.build) console.log(`  build ${a.build ?? "?"} -> ${b.build ?? "?"}`);
  const text = formatDiff(diffShapes(shapeOf(a.response), shapeOf(b.response)));
  console.log(text.replace(/^/gm, "  "));
}

const args = process.argv.slice(2);
if (args.length === 2) {
  show(args[0]!, args[1]!);
} else if (args.length === 0) {
  for (const rpcid of readdirSync(FIXTURES).sort()) {
    const files = readdirSync(join(FIXTURES, rpcid))
      .filter((f) => f.endsWith(".json"))
      .map((f) => join(FIXTURES, rpcid, f))
      .sort((x, y) => load(x).recordedAt.localeCompare(load(y).recordedAt));
    if (files.length < 2) {
      console.log(`\n${rpcid}: only ${files.length} fixture(s), nothing to compare`);
      continue;
    }
    show(files.at(-2)!, files.at(-1)!);
  }
} else {
  console.error("Usage: vpx scripts/api-diff.ts [<old.json> <new.json>]");
  process.exit(1);
}
