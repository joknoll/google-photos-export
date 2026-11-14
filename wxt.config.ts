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
    permissions: ["scripting"],
    host_permissions: ["https://photos.google.com/*", "https://*.googleusercontent.com/*"],
  },
});
