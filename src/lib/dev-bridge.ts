/**
 * Dev-only remote control, compiled in only when built with WXT_DEV_BRIDGE=1.
 *
 * Browser automation can script photos.google.com but not extension pages,
 * so page JS posts commands to the content script, which relays them:
 *
 *   window.postMessage({ gpbDev: "req", id, cmd })   // on photos.google.com
 *     -> content script -> runtime.sendMessage({ type: "dev", cmd })
 *     -> background ("reload") or backup page ("state" | "start" | "stop")
 *   <- window.postMessage({ gpbDev: "res", id, res })
 */
export const DEV_BRIDGE = import.meta.env.WXT_DEV_BRIDGE === "1";

export type DevCommand = "state" | "start" | "stop" | "reload";
export interface DevMessage {
  type: "dev";
  cmd: DevCommand;
}

export function isDevMessage(msg: unknown): msg is DevMessage {
  return (msg as DevMessage | undefined)?.type === "dev";
}

/** Content script side: relay page commands to the extension. */
export function installPageRelay() {
  window.addEventListener(
    "message",
    (e: MessageEvent<{ gpbDev?: string; id?: number; cmd?: DevCommand }>) => {
      if (e.source !== window || e.data?.gpbDev !== "req" || !e.data.cmd) return;
      const { id, cmd } = e.data;
      const reply = (res: unknown) =>
        window.postMessage({ gpbDev: "res", id, res }, location.origin);
      browser.runtime
        .sendMessage({ type: "dev", cmd } satisfies DevMessage)
        .then(reply, (err: unknown) => reply({ error: String(err) }));
    },
  );
}
