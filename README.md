# Photo Backup for Google Photos

Back up photos and videos to a local folder from Chrome.

![Photo Backup extension](docs/Screenshot_2026-11-30_18-33-20.png)

## Install

1. Download `photo-backup-<version>.zip` from the [latest release](https://github.com/joknoll/google-photos-export/releases/latest). Unzip it into a folder you can keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder.

**To update:** Replace the contents of the extension folder and click its reload icon in Chrome. This keeps your backup and settings.

## Back up

1. Open **Photo Backup for Google Photos** from Chrome’s extensions menu.
2. If needed, click **Open Google Photos** and sign in.
3. Choose a backup folder and click **Start backup**. Keep the side panel and Google Photos tab open until the backup finishes. For long backups, use **Open in a tab** instead of the side panel.

**To resume or add photos:** Choose the same backup folder. Keep `.gphotos-backup/index.json`: the extension skips items in the index, even if their files are missing. Deleting the index starts a fresh backup.

**Albums:** By default, the extension saves album lists and downloads items found only in albums, including other people’s shared photos. Turn off either option under **Settings**.

## Backup folder

```text
<year>/<month>/                       Library photos and videos, by capture date
From shared albums/<year>/<month>/    Items found only in albums
.gphotos-backup/
  index.json                          Items already backed up
  state.json                          Settings and last backup summary
  albums/<album>.json                 Paths to files in each album
```

Chrome sets each file’s modification time to the download time.
To use the capture time from the index instead, run these commands from the cloned repository:

```sh
vpx scripts/apply-dates.ts ~/Pictures/Gphotos          # Preview changes
vpx scripts/apply-dates.ts ~/Pictures/Gphotos --apply  # Apply them
```

## Privacy and limits

The extension reads from your signed-in Google Photos account and sends nothing elsewhere.
It uses an undocumented API.
Google may change it, which can break backups, and its terms may not cover automated use.
Run **Compatibility** in the extension to check for API changes.

This project is independent of Google. [Google Takeout](https://takeout.google.com/) is Google’s official export tool.

## Build from source

Install [Vite+](https://viteplus.dev/), then run:

```sh
git clone https://github.com/joknoll/google-photos-export.git
cd google-photos-export
vp install
vp run build
```

In `chrome://extensions`, use **Load unpacked** to load `.output/chrome-mv3`.

## Credits and license

[MIT License](LICENSE). Google Photos request formats are based on xob0t’s [Google Photos Toolkit](https://github.com/xob0t/Google-Photos-Toolkit) ([MIT notice](docs/THIRD-PARTY-NOTICES.md)). The extension includes licenses for bundled dependencies in `THIRD-PARTY-LICENSES.md`.
