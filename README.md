# Google Photos Export

A Chrome extension that to back up Google Photos to a local folder and export albums as JSON.

## Install

Requires Chrome and [Vite+](https://viteplus.dev/). Build the extension from source:

```sh
git clone https://github.com/joknoll/google-photos-export.git
cd google-photos-export
vp install
vp run build
```

In Chrome, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select `.output/chrome-mv3`.

## Backup

1. Click **Google Photos Backup** in Chrome’s extensions menu. The backup opens in the side panel.
2. If Google Photos isn't open yet, click **Open Google Photos** and sign in. The tab opens in a **Photos Backup** tab group, so you can tell which tab the backup uses.
3. Choose a local folder and click **Start backup**. Keep the side panel and the Google Photos tab open until it finishes. Progress also shows on the toolbar icon.

For a long first backup, **Open in a tab** at the bottom of the panel opens the backup in its own tab instead. Only one backup runs at a time; other windows show that one is in progress. While a backup runs, Chrome's Memory Saver won't unload the Google Photos tab.

To continue an interrupted backup or add newer photos, select the same folder again. Keep `.gphotos-backup/index.json`: the extension uses it to skip previously backed-up items. It does not check whether every indexed file is still on disk.

Album export is on by default. It writes one JSON manifest per album, pointing to files in the backup instead of copying them into separate album folders. The option to download items that are only in albums, such as someone else’s photos in a shared album, is also on by default. Both can be turned off under **What to back up**. Settings are saved in the backup folder (`.gphotos-backup/state.json`), together with a summary of the last run.

## Files

The selected folder contains the downloaded media, plus a hidden `.gphotos-backup` folder used to track backups:

```text
<backup-folder>/
  2024/07/IMG_1234.HEIC
  2024/07/IMG_1234.mov          # Live Photo video, if available
  From shared albums/2024/07/…  # items found only in albums
  .gphotos-backup/
    index.json                  # media-to-file records used to skip items on later runs
    state.json                  # backup options and last-run summary
    albums/*.json               # album membership lists that refer to local files
```

Media is organized by capture year and month, using the local time zone. Album JSON files are lists of items and their paths in this backup; they do not duplicate the media. Items found in albums but not in your library are saved separately under `From shared albums`.

## File dates

Chrome saves files with their download time as the modification time. To set it to the capture time recorded in the index, run the following from the cloned repository. This is useful for files without an embedded capture date, such as screenshots.

```sh
vpx scripts/apply-dates.ts ~/Pictures/Gphotos           # dry run: shows what would change
vpx scripts/apply-dates.ts ~/Pictures/Gphotos --apply   # set mtimes to capture times
```

## Limitations

This extension relies on two things that can affect a backup:

- **Your Chrome session:** You must be signed in to Google Photos in Chrome. The extension reads the same library available to that account.
- **Google’s private API:** Google does not document the API the extension uses and can change it at any time. Each run checks that key responses still have the expected shape before downloading. If that check fails, the backup stops rather than continuing with data it cannot interpret reliably. Other changes may only produce warnings, for example when a filename or Live Photo video is missing.

The backup index helps avoid downloading items again, but it is not a file-integrity check: if a file recorded in `index.json` is deleted or moved, selecting the same folder will not automatically restore it. Keep the index to resume backups and add newer items; deleting it makes the extension treat the library as new.

For API diagnostics and recovery guidance, see [`packages/gphotos-api`](packages/gphotos-api/README.md). The **Compatibility** card can check API behavior against the signed-in account.
