#!/usr/bin/env bash
# Builds the folders interface: Stremio's open-source web app (stremio-web) at a pinned commit,
# plus the files in web/overlay. Output: installer/assets/folders-ui.zip and installer/assets/font.ttf
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(dirname "$HERE")"
UPSTREAM_COMMIT=8fbf7eb982919d99a566e66ae4ed66f1ea4881b7
WORK="$ROOT/.build/stremio-web"

rm -rf "$WORK"
git clone --quiet https://github.com/Stremio/stremio-web.git "$WORK"
git -C "$WORK" checkout --quiet "$UPSTREAM_COMMIT"

# Apply the folder changes.
cp -R "$HERE/overlay/." "$WORK/"
# Turn off Stremio's offline cache (service worker) so updates to this build show straight away.
sed -i 's/SERVICE_WORKER_DISABLED: false,/SERVICE_WORKER_DISABLED: true,/' "$WORK/webpack.config.js"
grep -q 'SERVICE_WORKER_DISABLED: true,' "$WORK/webpack.config.js"

cd "$WORK"
pnpm install --frozen-lockfile
pnpm exec jest tests/libraryFolders.test.js tests/watchHistory.test.js tests/runtime.test.js --runInBand
pnpm exec webpack --mode production

BUILD="$WORK/build"
find "$BUILD" -name '*.map' -delete
rm -rf "$BUILD/images/splash" "$BUILD/screenshots" "$BUILD/.well-known"
# Replace the generated service worker with one that clears any old cached copy.
cp "$HERE/service-worker.js" "$BUILD/service-worker.js"

mkdir -p "$ROOT/installer/assets"
rm -f "$ROOT/installer/assets/folders-ui.zip"
(cd "$BUILD" && zip -q -9 -r "$ROOT/installer/assets/folders-ui.zip" .)
cp "$BUILD/fonts/PlusJakartaSans.ttf" "$ROOT/installer/assets/font.ttf"
echo "Built installer/assets/folders-ui.zip"
