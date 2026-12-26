# Library Folders for Stremio

Folders for the Library in the **Stremio desktop app for Windows**.

| Folders | Stats |
|---|---|
| ![Folders in the Stremio Library](docs/library.png) | ![Watch-time stats](docs/stats.png) |

**[Download the latest release](https://github.com/saltyweetbix123/stremio-library-folders/releases/latest)**

- Drag one title onto another to make a folder, or onto a folder to add it. Folders can go inside folders.
- Drag a title or folder to the left/right edge of another to reorder.
- Folder cards show covers of what's inside and a **+** count of shows with new episodes.
- Titles in folders are only *hidden* from the main Library — **Show all** brings everything back.
- A folder badge on a title jumps to its folder. Right-click a title for **Add to folder / Remove from folder**.
- **Export / Import** back up your folder layout.
- **Past week / Past month / Past year** show only what you watched in that time, newest first, without folders.
- **Hover a title** to see how long it takes to watch: every aired episode of a show (episodes × running time, from Cinemeta), or a movie's length.
- **Stats** shows your watch time: total, shows vs movies, the past week / month / year, a 30-day chart and your most watched titles. Stremio doesn't record when you watch, so time per day and per period is counted from when you install.

> Unofficial. Not made by or affiliated with Stremio.

## Install

1. Install [Stremio for Windows](https://www.stremio.com/downloads) and open it once.
2. Download **`Library Folders for Stremio.exe`** from [Releases](../../releases).
3. Open it and click **Install folders**. Stremio closes for a moment and reopens with folders.

Windows may say *"Windows protected your PC"* because the app isn't code-signed — click **More info → Run anyway**.
Every release is built by GitHub Actions straight from this repository (see the [Build workflow](.github/workflows/build.yml)),
and its SHA-256 is listed in `SHA256SUMS.txt` next to the download.

**Uninstall:** open the app again (or **Settings → Apps → Installed apps → Library Folders for Stremio**) and click **Uninstall**.
Stremio goes back exactly as it was.

## What it changes on your PC — all of it

Stremio's desktop app is a window that shows Stremio's web interface (`https://web.stremio.com/`). Stremio's web interface is
[open source](https://github.com/Stremio/stremio-web). This project is that same interface with folders added, and the
installer points the Stremio window at it instead of the online one.

| What | Where | Why |
|---|---|---|
| The folders interface (Stremio's web app + folders) | `%LOCALAPPDATA%\StremioLibraryFolders\folders-ui\` | The interface Stremio shows |
| 24 bytes in `stremio-shell-ng.exe`: `https://web.stremio.com/` → `http://127.0.0.1:17641/#` | `%LOCALAPPDATA%\Programs\Stremio\` | Makes Stremio load the local interface instead of the online one |
| A short block added to the top of `server.js` ([`installer/assets/prelude.js`](installer/assets/prelude.js)) | `%LOCALAPPDATA%\Programs\Stremio\` | Stremio's own background server serves the interface on `127.0.0.1:17641` (this PC only), and lets that one page use the streaming server (it only answers pages it recognises) |
| Backups of the two original files | `%LOCALAPPDATA%\StremioLibraryFolders\backup\` | Uninstall puts them back |
| Scheduled task **Stremio Library Folders** (every 5 min, runs the app with `--repair`) | Task Scheduler (your user only) | Re-applies the change after a Stremio update replaces those two files |
| Entry in *Installed apps* | `HKCU\...\Uninstall\StremioLibraryFolders` | So you can uninstall it like any app |

What it does **not** do:
- No admin rights, no drivers, no services, nothing outside your own user's AppData, Task Scheduler and registry.
- Nothing is sent anywhere. The app makes no network requests of its own; the interface talks to Stremio's servers exactly like the normal one.
- Your Stremio library and account aren't changed. Folders are saved locally in Stremio's own app storage.
- It doesn't unlock or bypass any paid Stremio feature.

## How it's built

- [`web/overlay/`](web/overlay) — the only files changed/added in Stremio's web app
  (based on commit [`8fbf7eb`](https://github.com/Stremio/stremio-web/tree/8fbf7eb982919d99a566e66ae4ed66f1ea4881b7)):
  - `src/routes/Library/FolderLibrary.js`, `folderStore.js`, `folders.less` — the folders feature (new)
  - `src/routes/Library/Library.js` — uses the folders view
  - `src/components/LibItem/LibItem.js` — lets the Library add "Add to folder" options to a title's menu
  - `tests/libraryFolders.test.js` — tests for the folder logic
- [`web/build.sh`](web/build.sh) — clones Stremio's web app at that commit, adds the overlay, runs the tests and builds it.
- [`installer/`](installer) — the Windows app (Go, standard library only). Its window is a local page shown in an Edge app window.

Build it yourself (Linux/macOS/WSL with Node 22, pnpm 11, Go 1.24, Python 3, zip):

```sh
web/build.sh
installer/build.sh   # -> dist/Library Folders for Stremio.exe
```

## Stremio updates

The scheduled check switches folders back on after an update, the next time Stremio is closed. If a future Stremio version
changes the part the installer edits, it changes nothing and the app says that version isn't supported yet.

## License

GPL-2.0, the same license as [stremio-web](https://github.com/Stremio/stremio-web), which this is based on. See [LICENSE.md](LICENSE.md).
