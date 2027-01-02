#!/bin/bash
# Builds the Zero Hour Reforged client of the server on the build host, without a kit.
# Usage: build.sh native|web [target...]
# The tree (CLIENT_TREE, by default ~/work/ZeroHourReforged) goes to ~/buildroot/zhr/client there; the native build
# is ~/buildroot/zhr/client-native, the browser's ~/buildroot/zhr/client-web. JOBS (12), CORES (0-7).
set -euo pipefail
KIND=${1:?native or web}; shift || true
HERE=$(cd "$(dirname "$0")" && pwd)
TREE=${CLIENT_TREE:-$HOME/work/ZeroHourReforged}
HOST=${BUILD_HOST:-buildhost}; NAME=${CLIENT_NAME:-client}
L=/GeneralsMD/Code/Libraries/Source
# What libs-remote.sh puts into these folders there stays; the repository has a .gitignore in each, which goes over.
LIBS=()
for d in SDL3 freetype glslang GameSpy miniaudio Compression/ZLib Compression/LZHCompress/CompLibHeader Compression/LZHCompress/CompLibSource; do
	LIBS+=(--include "$L/$d/.gitignore" --exclude "$L/$d/*")
done
rsync -a --delete --exclude /.git "${LIBS[@]}" "$TREE/" "$HOST:buildroot/zhr/$NAME/"
rsync -a "$HERE"/{libs-remote,build-remote,run-client,match,watch}.sh "$HERE/drive.py" "$HOST:src/deps/zhr/tools/"
exec ssh -o ConnectTimeout=10 "$HOST" "bash ~/src/deps/zhr/tools/build-remote.sh '$KIND' '$NAME' '${JOBS:-12}' '${CORES:-0-15}' $*" </dev/null
