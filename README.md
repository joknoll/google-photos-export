# Photo Backup for Google Photos

A Chrome extension that backs up your Google Photos library to a local folder and exports album lists as JSON.

> **Not affiliated with or endorsed by Google.** Google Photos is a trademark of Google LLC.
> The extension uses Google Photos' undocumented internal API through your signed-in browser
> session, the same way the Google Photos website does. It only reads the library of the account
> you are signed in with and sends nothing anywhere else. Google can change that API at any time,
> which can break backups, and automated use of it may not be covered by Google's terms of service.
> Use it at your own risk, and keep [Google Takeout](https://takeout.google.com/) as the official
> way to export your data.

![Photo Backup extension](docs/Screenshot_2026-11-30_18-33-20.png)

## Install

Requires Chrome and [Vite+](https://viteplus.dev/).
Build the extension from source:

```sh
git clone https://github.com/joknoll/google-photos-export.git
cd google-photos-export
vp install
vp run build
```

In Chrome, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select `.output/chrome-mv3`.

## Backup

1. Click **Photo Backup for Google Photos** in Chrome’s extensions menu. The backup opens in the side panel.
2. If Google Photos isn't open yet, click **Open Google Photos** and sign in. The tab opens in a **Photo Backup** tab group, so you can tell which tab the backup uses.
3. Choose a local folder and click **Start backup**. Keep the side panel and the Google Photos tab open until it finishes. Progress also shows on the toolbar icon.

For a long first backup, **Open in a tab** at the bottom of the panel opens the backup in its own tab instead. Only one backup runs at a time; other windows show that one is in progress. While a backup runs, Chrome's Memory Saver won't unload the Google Photos tab.

To continue an interrupted backup or add newer photos, select the same folder again. Keep `.gphotos-backup/index.json`: the extension uses it to skip previously backed-up items. It does not check whether every indexed file is still on disk.

Album export is on by default. It writes one JSON manifest per album, pointing to files in the backup instead of copying them into separate album folders. The option to download items that are only in albums, such as someone else’s photos in a shared album, is also on by default. Both can be turned off under **What to back up**. Settings are saved in the backup folder (`.gphotos-backup/state.json`), together with a summary of the last run.

## Files

The backup folder has two kinds of content: media files organized by capture date, and `.gphotos-backup/` metadata used to resume runs and describe album membership. Album JSON files point to media files; they do not contain copies of them.

```text
<backup>/
├── <year>/<month>/<filename>          media from your library
├── From shared albums/<year>/<month>/  media found only in albums
└── .gphotos-backup/
    ├── index.json                      media records; used to skip items on later runs
    ├── state.json                      settings and last-run summary
    └── albums/<album>.json              album membership and paths to media
```

For example, `2024/07/IMG_1234.HEIC` is a library photo; a Live Photo video may sit beside it as `IMG_1234.mov`.
`From shared albums/2024/07/IMG_5678.jpg` is an item not in your library.
An album manifest can refer to either file by its path.

## File dates

Chrome saves files with their download time as the modification time. To set it to the capture time recorded in the index, run the following from the cloned repository. This is useful for files without an embedded capture date, such as screenshots.

```sh
vpx scripts/apply-dates.ts ~/Pictures/Gphotos           # dry run: shows what would change
vpx scripts/apply-dates.ts ~/Pictures/Gphotos --apply   # set mtimes to capture times
```

## Limitations

Requires a signed-in Google Photos session in Chrome. The extension uses Google’s undocumented API, which can change; it checks responses before downloading and stops if they are incompatible. Some changes may only trigger warnings.

The index prevents repeat downloads but does not verify files still exist. Keep it to resume a backup; deleting it starts a fresh one. For API diagnostics, see [`packages/gphotos-api`](packages/gphotos-api/README.md) or run the **Compatibility** check in the extension.

## Credits and license

The Google Photos request formats are based on [Google Photos Toolkit](https://github.com/xob0t/Google-Photos-Toolkit) by xob0t (MIT, see [docs/THIRD-PARTY-NOTICES.md](docs/THIRD-PARTY-NOTICES.md)).

This project is licensed under the [MIT License](LICENSE). The build adds `LICENSE` and `THIRD-PARTY-LICENSES.md` to the extension folder. The latter lists the licenses of everything bundled into the extension (Svelte, WXT, the Google Sans Flex font and others), collected by Vite’s [`build.license`](https://vite.dev/config/build-options#build-license).
