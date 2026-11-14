# Google Photos Backup

A Chrome extension (WXT + Svelte 5 + Vite+) that copies your whole Google Photos library into a local folder via the File System Access API.

## Usage

```sh
vp install
vp run dev        # opens Chrome with the extension loaded (HMR)
vp run build      # -> .output/chrome-mv3, load unpacked via chrome://extensions
```

> Use `vp run <script>` (or `vpr`), not `vp dev`/`vp build`: those are Vite+ built-ins that bypass WXT.

1. Open https://photos.google.com and sign in.
2. Click the extension's toolbar icon to open the backup page.
3. Choose a folder, then click **Start backup**. Keep both tabs open while it runs.

Re-running only downloads items that aren't in the index yet.

## Output layout

```
<folder>/
  2024/07/IMG_1234.HEIC
  2024/07/IMG_1234.mov          # live photo video (optional)
  2024/07/IMG_1234 (AF1Qip…).HEIC  # name collision -> mediaKey suffix
  From shared albums/2024/07/…  # album photos not in your library (optional)
  .gphotos-backup/index.json    # mediaKey -> path, timestamps, descriptions
  .gphotos-backup/albums/*.json # one manifest per album: title + local paths
```

Folders use the local capture date. Album items are matched to local files by `dedupKey`, because album views use different `mediaKey`s than the library.

### Fixing file dates

The File System Access API can't set file modification times, so files are dated to when they were downloaded. That's a problem for files without EXIF dates, like WhatsApp images and screenshots. After a backup, run:

```sh
vpx scripts/apply-dates.ts ~/Pictures/Gphotos           # dry run: shows what would change
vpx scripts/apply-dates.ts ~/Pictures/Gphotos --apply   # set mtimes to capture times
```

## How it works

- `src/entrypoints/photos.content.ts` runs on photos.google.com and forwards RPC calls to Google Photos' internal `batchexecute` API. Because it runs on that page, requests are same-origin and use your session. Request shapes and rpcids come from [Google Photos Toolkit](https://github.com/xob0t/Google-Photos-Toolkit).
- `src/entrypoints/backup/` is the extension page. It holds the directory handle (stored in IndexedDB) and runs `src/lib/backup.ts`, which:
  1. lists the timeline (`lcxiM`, 500 items per page),
  2. fetches file names in batches (`EWgK9e`),
  3. optionally reads all albums (`Z5xsfc`, `snAcKc`) and queues album items missing from the library,
  4. gets each item's download URL (`VrseUb`), falling back to `<baseUrl>=d` / `=dv`,
  5. streams each download straight to disk. `createWritable()` only commits on close, so an interrupted download leaves no partial file.
- `src/entrypoints/background.ts` opens the backup page when you click the toolbar icon.

## Caveats

- This uses an undocumented internal API, so Google can change it at any time. All index-based parsing is in `src/lib/gphotos.ts`.
- Chromium only (`showDirectoryPicker`).

## Scripts

| Command               | What it does                                                   |
| --------------------- | -------------------------------------------------------------- |
| `vp run dev`          | WXT dev mode                                                   |
| `vp run build`        | Production build                                               |
| `vp run build:bridge` | Build with the dev automation bridge (`src/lib/dev-bridge.ts`) |
| `vp run zip`          | Zip for the Chrome Web Store                                   |
| `vp check`            | Format (oxfmt), lint (oxlint), types                           |
| `vp test`             | Unit tests (Vitest via Vite+)                                  |
| `vp run typecheck`    | `svelte-check` for `.svelte` files                             |
