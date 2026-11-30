import { BatchExecuteClient } from "gphotos-api";
import { DEV_BRIDGE, installPageRelay } from "@/lib/dev-bridge";
import type { ContentRequest, ContentResponse } from "@/lib/messages";

/**
 * Runs on photos.google.com and proxies RPC calls for the backup page, so
 * that API requests are same-origin and use the signed-in session.
 */
export default defineContentScript({
  matches: ["https://photos.google.com/*"],
  main() {
    // Guard against double registration when injected programmatically.
    const w = window as typeof window & { __gphotosBackup?: boolean };
    if (w.__gphotosBackup) return;
    w.__gphotosBackup = true;

    const client = new BatchExecuteClient();
    if (DEV_BRIDGE) installPageRelay();

    browser.runtime.onMessage.addListener(
      (msg: ContentRequest, _sender, sendResponse: (r: ContentResponse) => void) => {
        if (msg.type === "ping") {
          sendResponse({ ok: true, result: "pong" });
          return false;
        }
        if (msg.type === "build") {
          client.buildLabel().then(
            (result) => sendResponse({ ok: true, result }),
            (err: unknown) => sendResponse({ ok: false, error: String(err) }),
          );
          return true;
        }
        if (msg.type === "rpc") {
          client.call(msg.rpcid, msg.data).then(
            (result) => sendResponse({ ok: true, result }),
            (err: unknown) => sendResponse({ ok: false, error: String(err) }),
          );
          return true; // async response
        }
        return false;
      },
    );
  },
});
