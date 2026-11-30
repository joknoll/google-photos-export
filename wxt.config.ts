import { defineConfig } from "wxt";

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
  srcDir: "src",
  modules: ["@wxt-dev/module-svelte"],
  manifest: {
    name: "Google Photos Backup",
    description: "Back up your Google Photos library to a local folder.",
    action: { default_title: "Open Google Photos Backup" },
    // `scripting` lets us inject the content script into Photos tabs opened before install.
    // `tabGroups` keeps the Google Photos tab in a "Photos Backup" group.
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
