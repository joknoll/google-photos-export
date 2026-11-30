# Photo Backup for Google Photos

Download photos and videos from Google Photos to a local folder.

![Photo Backup extension](docs/Screenshot_2026-11-30_18-33-20.png)

## Install or update

1. Download `photo-backup-<version>.zip` from the [latest release](https://github.com/joknoll/google-photos-export/releases/latest).
2. Open `chrome://extensions`, turn on **Developer mode**, then click **Load unpacked** and select the unzipped folder.

## Back up

1. Open **Photo Backup for Google Photos** from Chrome’s extensions menu.
2. Then **Open Google Photos** and sign in if needed.
3. Choose a backup folder and click **Start backup**. Keep the extension and Google Photos tab open until it finishes.

To resume or add photos, choose the same backup folder.
In this folder there is an index file (`.gphotos-backup/index.json`), which tracks items already backed up.
Deleting it starts a fresh backup.

## Privacy and limits

The extension reads your signed-in Google Photos account and sends no data elsewhere. It uses an undocumented API that may change and break backups; automated use may not be covered by Google’s terms. Run **Compatibility** in the extension to check for API changes.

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

## License and credits

[MIT License](LICENSE). Google Photos request formats are based on xob0t’s [Google Photos Toolkit](https://github.com/xob0t/Google-Photos-Toolkit); see [third-party notices](docs/THIRD-PARTY-NOTICES.md). Bundled dependency licenses are in `THIRD-PARTY-LICENSES.md`.
