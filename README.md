# Google Photos Export

A Chrome extension that backs up your Google Photos library to a local folder and can export album membership as JSON.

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

1. Open [Google Photos](https://photos.google.com/) in Chrome and sign in.
2. Click **Google Photos Backup** in Chrome’s extensions menu to open the backup page.
3. Choose a local folder and click **Start backup**. Keep the Google Photos and backup tabs open until it finishes.

To continue an interrupted backup or add newer photos, select the same folder again. Keep `.gphotos-backup/index.json`: the extension uses it to skip previously backed-up items. It does not check whether every indexed file is still on disk.

Album export is on by default. It writes one JSON manifest per album, pointing to files in the backup instead of copying them into separate album folders. The option to download items that are only in albums, such as someone else’s photos in a shared album, is also on by default. Both options can be turned off before starting.

## Output layout

```
<folder>/
  2024/07/IMG_1234.HEIC
  2024/07/IMG_1234.mov          # Live Photo video, when downloaded
  From shared albums/2024/07/…  # items not in your library
  .gphotos-backup/index.json    # file paths and metadata
  .gphotos-backup/albums/*.json # album titles and local file paths
```

Year and month folders use the capture date in the local time zone.

## File dates

Chrome saves files with their download time as the modification time. To set it to the capture time recorded in the index, run the following from the cloned repository. This is useful for files without an embedded capture date, such as screenshots.

```sh
vpx scripts/apply-dates.ts ~/Pictures/Gphotos           # dry run: shows what would change
vpx scripts/apply-dates.ts ~/Pictures/Gphotos --apply   # set mtimes to capture times
```

## Limitations

The extension uses your signed-in browser session and an undocumented Google Photos API. Changes on Google’s side can break backups. The API request formats are based on [Google Photos Toolkit](https://github.com/xob0t/Google-Photos-Toolkit).
