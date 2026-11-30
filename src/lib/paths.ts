const MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/avif": "avif",
  "image/x-adobe-dng": "dng",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/3gpp": "3gp",
};

export function extFromMime(mime: string | null | undefined): string | undefined {
  return mime ? MIME_EXT[(mime.split(";")[0] ?? "").trim().toLowerCase()] : undefined;
}

/** Make a string safe as a file name on Windows, macOS and Linux. */
export function sanitizeFileName(name: string): string {
  const cleaned = name
    // oxlint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/[. ]+$/, "")
    .trim();
  return cleaned.slice(0, 200) || "unnamed";
}

export function splitExt(name: string): [base: string, ext: string] {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
}

/** `name.jpg` -> `name (abc123).jpg` */
export function withSuffix(name: string, suffix: string): string {
  const [base, ext] = splitExt(name);
  return `${base} (${suffix})${ext}`;
}

function localCaptureDate(timestampMs: number, timezoneOffsetMs: number): Date | undefined {
  const date = new Date(timestampMs + timezoneOffsetMs);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** Folder for an item, by local capture date: `YYYY/MM`. */
export function dateFolder(timestampMs: number, timezoneOffsetMs = 0): [string, string] {
  const d = localCaptureDate(timestampMs, timezoneOffsetMs);
  if (!d) return ["unknown-date", "00"];
  return [String(d.getUTCFullYear()), String(d.getUTCMonth() + 1).padStart(2, "0")];
}

/** Prefix for sorting filenames by local capture date: `YYYY-MM-DD_HHMMSS_`. */
export function captureDatePrefix(timestampMs: number, timezoneOffsetMs = 0): string {
  const date = localCaptureDate(timestampMs, timezoneOffsetMs);
  if (!date) return "";
  // Strip the milliseconds and Z after shifting to local capture time.
  return `${date.toISOString().slice(0, -5).replace("T", "_").replaceAll(":", "")}_`;
}

/** Parse the filename from a Content-Disposition header. */
export function fileNameFromDisposition(header: string | null): string | undefined {
  if (!header) return undefined;
  const star = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent((star[1] ?? "").trim().replace(/^"|"$/g, ""));
    } catch {
      // fall through to the plain filename
    }
  }
  return /filename\s*=\s*"?([^";]+)"?/i.exec(header)?.[1]?.trim();
}
