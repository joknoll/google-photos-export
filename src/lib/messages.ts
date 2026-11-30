/** Messages sent from the backup page to the content script on photos.google.com. */
export type ContentRequest =
  | { type: "ping" }
  | { type: "build" }
  | { type: "rpc"; rpcid: string; data: unknown };

export type ContentResponse<T = unknown> = { ok: true; result: T } | { ok: false; error: string };
