/**
 * Find where a known value sits in a recorded response, to fix a moved field.
 *
 * Usage: vpx scripts/api-locate.ts <fixture.json> <value> [<value>...]
 *   Values that look like numbers are matched as numbers; quote to force a
 *   string match, e.g. '"123"'.
 *
 * Prints absolute paths and, for list RPCs, the item-relative path to put in
 * the field table in packages/gphotos-api/src/rpcs.ts.
 */
import { readFileSync } from "node:fs";
import { formatPath, locate, RPC_BY_ID, suggestItemPaths, type Fixture } from "gphotos-api";

const [file, ...values] = process.argv.slice(2);
if (!file || !values.length) {
  console.error("Usage: vpx scripts/api-locate.ts <fixture.json> <value> [<value>...]");
  process.exit(1);
}
const fx = JSON.parse(readFileSync(file, "utf8")) as Fixture;
const rpc = RPC_BY_ID[fx.rpcid];

for (const arg of values) {
  const value: unknown = /^-?\d+(\.\d+)?$/.test(arg) ? Number(arg) : arg.replace(/^"(.*)"$/, "$1");
  const hits = locate(fx.response, value);
  console.log(`\n${JSON.stringify(value)}: ${hits.length ? "" : "not found"}`);
  for (const p of hits.slice(0, 10)) console.log(`  at ${formatPath(p)}`);
  for (const [key, spec] of Object.entries(rpc?.lists ?? {})) {
    for (const [rel, n] of suggestItemPaths(fx.response, spec, value))
      console.log(`  ${rpc!.name}.${key} item path: ${JSON.stringify(rel)} (${n}x)`);
  }
}
