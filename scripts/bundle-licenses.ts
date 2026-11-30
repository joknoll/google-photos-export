/**
 * Combine the license files Vite writes per build (`build.license`) into one
 * THIRD-PARTY-LICENSES.md in the extension folder, so the distributed
 * extension carries the licenses of everything it bundles.
 *
 * WXT runs one Vite build per group of entrypoints, each writing its own
 * `.vite/licenses-<n>.json`; this runs after the last one.
 */
import {
  copyFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

export const LICENSE_DIR = ".vite";

interface License {
  name: string;
  version: string;
  identifier?: string;
  text?: string;
}

/**
 * Packages bundled as assets (fonts via CSS) rather than JavaScript, which
 * Vite's license collection doesn't see.
 */
const ASSET_PACKAGES = ["@fontsource-variable/google-sans-flex"];

const MIT = (holder: string) => `MIT License

Copyright (c) ${holder}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

interface PackageJson {
  version: string;
  license?: string;
  author?: string | { name?: string };
  repository?: string | { url?: string };
}

/** Find an installed package: a direct dependency, or in pnpm's store by name and version. */
function readPackage(
  root: string,
  name: string,
  version?: string,
): { dir: string; pkg: PackageJson } | undefined {
  const modules = join(root, "node_modules");
  const store = join(modules, ".pnpm");
  const prefix = `${name.replace("/", "+")}@${version ?? ""}`;
  const candidates = [
    join(modules, name),
    ...(existsSync(store)
      ? readdirSync(store)
          .filter((d) => d.startsWith(prefix))
          .map((d) => join(store, d, "node_modules", name))
      : []),
  ];
  for (const dir of candidates) {
    const file = join(dir, "package.json");
    if (!existsSync(file)) continue;
    const pkg = JSON.parse(readFileSync(file, "utf8")) as PackageJson;
    if (!version || pkg.version === version) return { dir, pkg };
  }
  return undefined;
}

function repoUrl(pkg: PackageJson): string | undefined {
  const url = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
  return url?.replace(/^git\+/, "").replace(/\.git$/, "");
}

/** License text from the package itself, or the standard MIT text with its author. */
function fillText(root: string, lic: License): string {
  if (lic.text?.trim()) return lic.text.trim();
  const found = readPackage(root, lic.name, lic.version);
  const file = found && readdirSync(found.dir).find((f) => /^(licen[cs]e|copying)/i.test(f));
  if (found && file) return readFileSync(join(found.dir, file), "utf8").trim();
  const author = typeof found?.pkg.author === "string" ? found.pkg.author : found?.pkg.author?.name;
  const repo = found && repoUrl(found.pkg);
  if (lic.identifier === "MIT" && author)
    return `${MIT(author.replace(/\s*<.*>/, ""))}${repo ? `\n\n(The package ships no license file; see ${repo}.)` : ""}`;
  return `${lic.identifier ?? "Unknown"} license${repo ? `, see ${repo}` : ""}.`;
}

export function bundleLicenses(root: string, outDir: string): void {
  const dir = join(outDir, LICENSE_DIR);
  const byKey = new Map<string, License>();
  if (existsSync(dir)) {
    for (const f of readdirSync(dir).filter((f) => /^licenses-\d+\.json$/.test(f)))
      for (const lic of JSON.parse(readFileSync(join(dir, f), "utf8")) as License[])
        byKey.set(`${lic.name}@${lic.version}`, lic);
    rmSync(dir, { recursive: true, force: true });
  }
  for (const name of ASSET_PACKAGES) {
    const found = readPackage(root, name);
    if (found)
      byKey.set(`${name}@${found.pkg.version}`, {
        name,
        version: found.pkg.version,
        identifier: found.pkg.license,
      });
  }

  const sections = [...byKey.values()]
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .map(
      (lic) =>
        `## ${lic.name} ${lic.version} (${lic.identifier ?? "unknown"})\n\n\`\`\`text\n${fillText(root, lic)}\n\`\`\``,
    );
  const notices = existsSync(join(root, "docs", "THIRD-PARTY-NOTICES.md"))
    ? readFileSync(join(root, "docs", "THIRD-PARTY-NOTICES.md"), "utf8")
        .replace(/^# .*\n+/, "")
        .trim()
    : "";

  writeFileSync(
    join(outDir, "THIRD-PARTY-LICENSES.md"),
    [
      "# Third-party licenses",
      "This extension is licensed under the MIT License (see LICENSE). It includes the following third-party code and assets.",
      ...(notices ? ["## Google Photos Toolkit", notices] : []),
      ...sections,
    ].join("\n\n") + "\n",
  );
  if (existsSync(join(root, "LICENSE")))
    copyFileSync(join(root, "LICENSE"), join(outDir, "LICENSE"));
}
