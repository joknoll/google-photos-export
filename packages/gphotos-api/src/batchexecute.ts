/**
 * Minimal client for Google Photos' internal `batchexecute` RPC endpoint.
 *
 * Runs inside the content script on photos.google.com so requests are
 * same-origin and carry the user's session cookies. Endpoint shape and
 * rpcids come from https://github.com/xob0t/Google-Photos-Toolkit.
 * Browser-only: uses `document` and `location` of photos.google.com.
 */

export interface WizData {
  /** XSRF token (`SNlM0e`). */
  at: string;
  /** Session id (`FdrFJe`). */
  sid: string;
  /** Build label (`cfb2h`). */
  bl: string;
  /** App path prefix, e.g. `/_/PhotosUi/` (`eptZe`). */
  path: string;
}

const RPC_TIMEOUT_MS = 60_000;

const WIZ_KEYS = { at: "SNlM0e", sid: "FdrFJe", bl: "cfb2h", path: "eptZe" } as const;

/** Extract the WIZ_global_data fields we need from raw HTML / inline script text. */
export function parseWizData(text: string): WizData | null {
  const out: Partial<WizData> = {};
  for (const [field, key] of Object.entries(WIZ_KEYS)) {
    const match = new RegExp(`"${key}":"((?:[^"\\\\]|\\\\.)*)"`).exec(text);
    if (!match) return null;
    out[field as keyof WizData] = JSON.parse(`"${match[1]}"`) as string;
  }
  return out as WizData;
}

/**
 * Parse a batchexecute response body. The body is a `)]}'` prefixed stream
 * of length-prefixed JSON chunks; the payload sits in the `wrb.fr` envelope.
 */
export function parseBatchResponse(body: string, rpcid: string): unknown {
  for (const line of body.split("\n")) {
    if (!line.includes("wrb.fr")) continue;
    const envelopes = JSON.parse(line) as unknown[][];
    const env = envelopes.find((e) => e[0] === "wrb.fr" && e[1] === rpcid) ?? envelopes[0];
    const payload = env?.[2];
    if (typeof payload !== "string") throw new Error(`${rpcid}: empty payload`);
    return JSON.parse(payload);
  }
  throw new Error(`${rpcid}: no wrb.fr envelope in response`);
}

export class BatchExecuteClient {
  private wiz: WizData | null = null;

  /** `/u/1` style prefix for secondary accounts, or ''. */
  private accountPrefix(): string {
    return /^\/u\/\d+/.exec(location.pathname)?.[0] ?? "";
  }

  private async loadWiz(forceRefresh: boolean): Promise<WizData> {
    if (this.wiz && !forceRefresh) return this.wiz;
    if (!forceRefresh) {
      // Fast path: the inline <script> on the currently loaded page.
      for (const script of Array.from(document.scripts)) {
        const text = script.textContent ?? "";
        if (!text.includes("WIZ_global_data")) continue;
        const parsed = parseWizData(text);
        if (parsed) return (this.wiz = parsed);
      }
    }
    // Fresh tokens: fetch the app shell again.
    const res = await fetch(`${location.origin}${this.accountPrefix()}/`, {
      credentials: "include",
    });
    const parsed = parseWizData(await res.text());
    if (!parsed)
      throw new Error("Could not read session tokens. Are you signed in to Google Photos?");
    return (this.wiz = parsed);
  }

  /** Google Photos build label (`bl`), e.g. `boq_photos_20261120.04_p0`. */
  async buildLabel(): Promise<string> {
    return (await this.loadWiz(false)).bl;
  }

  async call(rpcid: string, data: unknown): Promise<unknown> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const wiz = await this.loadWiz(attempt > 0);
        const params = new URLSearchParams({
          rpcids: rpcid,
          "source-path": location.pathname,
          "f.sid": wiz.sid,
          bl: wiz.bl,
          pageId: "none",
          rt: "c",
        });
        const body = new URLSearchParams({
          "f.req": JSON.stringify([[[rpcid, JSON.stringify(data), null, "generic"]]]),
          at: wiz.at,
        });
        const res = await fetch(`${location.origin}${wiz.path}data/batchexecute?${params}`, {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
          body,
          // A hung request would otherwise stall the whole backup; the loop retries.
          signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
        });
        if (!res.ok) throw new Error(`${rpcid}: HTTP ${res.status}`);
        return parseBatchResponse(await res.text(), rpcid);
      } catch (err) {
        lastError = err;
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
    }
    throw lastError;
  }
}
