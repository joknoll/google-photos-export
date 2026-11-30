import { defineConfig } from "wxt";
import { bundleLicenses, LICENSE_DIR } from "./scripts/bundle-licenses";

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
// Each Vite build (WXT runs one per entrypoint group) writes its bundled
// dependencies' licenses; `build:done` merges them into THIRD-PARTY-LICENSES.md.
let licenseFiles = 0;

export default defineConfig({
  srcDir: "src",
  vite: (env) =>
    env.mode === "production"
      ? { build: { license: { fileName: `${LICENSE_DIR}/licenses-${licenseFiles++}.json` } } }
      : {},
  // Release asset name (see .github/workflows/release.yml).
  zip: { artifactTemplate: "photo-backup-{{packageVersion}}.zip" },
  hooks: {
    "build:done": (wxt, output) => {
      if (wxt.config.mode !== "production") return;
      bundleLicenses(wxt.config.root, wxt.config.outDir);
      // The per-build files are gone now; drop them from WXT's output summary.
      for (const step of output.steps) {
        const chunks = step.chunks as typeof step.chunks & unknown[];
        for (let i = chunks.length - 1; i >= 0; i--)
          if (chunks[i]!.fileName.startsWith(`${LICENSE_DIR}/`)) chunks.splice(i, 1);
      }
    },
  },
  modules: ["@wxt-dev/module-svelte"],
  manifest: {
    name: "Photo Backup for Google Photos",
    short_name: "Photo Backup",
    description: "Back up your Google Photos library to a local folder.",
    action: { default_title: "Open Photo Backup" },
    // `scripting` lets us inject the content script into Photos tabs opened before install.
    // `tabGroups` keeps the Google Photos tab in a "Photo Backup" group.
    // (`sidePanel` is added by WXT for the sidepanel entrypoint.)
    permissions: ["scripting", "tabGroups"],
    // Download hosts seen so far: photos.fife.usercontent.google.com (photos),
    // video-downloads.googleusercontent.com (videos), lh3.google.com (unedited originals).
    host_permissions: [
      "https://photos.google.com/*",
      "https://*.googleusercontent.com/*",
      "https://*.usercontent.google.com/*",
      "https://lh3.google.com/*",
    ],
  },
});
