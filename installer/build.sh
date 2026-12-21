#!/usr/bin/env bash
# Builds "Library Folders for Stremio.exe" (Windows, 64-bit). Run web/build.sh first.
set -euo pipefail
cd "$(dirname "$0")"
test -f assets/folders-ui.zip || { echo "Run web/build.sh first"; exit 1; }
python3 mksyso.py icon.ico rsrc_windows_amd64.syso
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -H=windowsgui" -o "../dist/Library Folders for Stremio.exe" .
(cd ../dist && sha256sum "Library Folders for Stremio.exe" > SHA256SUMS.txt && cat SHA256SUMS.txt)
