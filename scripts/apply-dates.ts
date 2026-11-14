/**
 * Set each backed-up file's modification time to its capture time.
 *
 * The browser's File System Access API can't set mtimes, so downloaded files
 * are dated to when they were downloaded. Photo apps fall back to mtime for
 * files without EXIF dates (WhatsApp images, screenshots), so fix it from the
 * backup index.
 *
 * Usage: vpx scripts/apply-dates.ts <backup-folder> [--apply]
 * Without --apply it only reports what would change.
 */
import { readFile, stat, utimes } from "node:fs/promises";
import { join, relative, resolve } from "node:path";

interface Entry {
  path: string;
  livePath?: string;
  timestamp: number;
}

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const root = args.find((a) => !a.startsWith("--"));
if (!root) {
  console.error("Usage: vpx scripts/apply-dates.ts <backup-folder> [--apply]");
  process.exit(1);
}

const indexPath = join(root, ".gphotos-backup", "index.json");
const index = JSON.parse(await readFile(indexPath, "utf8")) as { items: Record<string, Entry> };

const counts = { changed: 0, alreadyCorrect: 0, missing: 0, noDate: 0, outsideRoot: 0 };
for (const entry of Object.values(index.items)) {
  if (!Number.isFinite(entry.timestamp) || entry.timestamp <= 0) {
    counts.noDate++;
    continue;
  }
  const date = new Date(entry.timestamp);
  for (const rel of [entry.path, entry.livePath]) {
    if (!rel) continue;
    const file = resolve(root, rel);
    if (relative(resolve(root), file).startsWith("..")) {
      counts.outsideRoot++;
      continue;
    }
    let mtimeMs: number;
    try {
      mtimeMs = (await stat(file)).mtimeMs;
    } catch {
      counts.missing++;
      continue;
    }
    if (Math.abs(mtimeMs - entry.timestamp) < 2000) {
      counts.alreadyCorrect++;
      continue;
    }
    counts.changed++;
    if (apply) await utimes(file, date, date);
  }
}

console.log(apply ? "Applied:" : "Dry run (pass --apply to write):", counts);
