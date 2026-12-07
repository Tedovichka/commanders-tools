#!/usr/bin/env bash
# Builds Zero Hour with llvm-mingw and packs the authoritative server test kit as
# test-kits/authoritative-test-kit-v<N>-<commit>.zip. Every run increases N by one.
set -euo pipefail

WORK="$HOME/work"                                  # The work folder, by a path without '&' (the build tools need one)
SCRATCH_LINK="${SCRATCH_LINK:-}"                       # Optional other link to the work folder used by the build
# REPO and BUILD name another copy of the game and its build, e.g. a worktree, when the main copy is busy.
REPO="${REPO:-$WORK/GeneralsGameCode}"
BUILD="${BUILD:-$REPO/build/llvm-mingw-i686-kit}"
KIT_DIR="$WORK/game/ZeroHour"
OUT_DIR="$WORK/test-kits"
COUNTER="$WORK/tools/test-kit-version.txt"
TOOLS="$WORK/toolchain"

export DEVELOPER_DIR=/Library/Developer/CommandLineTools
export PATH="$TOOLS/llvm-mingw-20261020-ucrt-macos-universal/bin:$TOOLS/cmake-4.4.5-macos-universal/CMake.app/Contents/bin:$TOOLS/ninja:$PATH"

ninja -C "$BUILD" z_generals > "$BUILD/make-test-kit.log" 2>&1 || { echo "Build failed, see $BUILD/make-test-kit.log" >&2; exit 1; }

COMMIT="$(git -C "$REPO" rev-parse --short=8 HEAD)"
DIRTY=""
git -C "$REPO" diff --quiet HEAD || DIRTY="-dirty"
VERSION=$(( $(cat "$COUNTER") + 1 ))
echo "$VERSION" > "$COUNTER"
NAME="authoritative-test-kit-v${VERSION}-${COMMIT}${DIRTY}"

# A rename leaves a game server that runs right now on its old file; copying over it could crash it.
cp "$BUILD/GeneralsMD/generalszh.exe" "$KIT_DIR/generalszh_authoritative.exe.new"
mv -f "$KIT_DIR/generalszh_authoritative.exe.new" "$KIT_DIR/generalszh_authoritative.exe"
# The client looks for the game by the name it has in the players' kit.
cp "$KIT_DIR/generalszh_authoritative.exe" "$KIT_DIR/CommandersOnlineGame.exe.new"
mv -f "$KIT_DIR/CommandersOnlineGame.exe.new" "$KIT_DIR/CommandersOnlineGame.exe"
# The debug file of the same build stays with the exe that runs the game servers here: winedbg
# finds it there, and profile-report.py turns the addresses of a hang or a profile into lines.
cp "$BUILD/GeneralsMD/generalszh.exe.debug" "$KIT_DIR/generalszh.exe.debug.new"
mv -f "$KIT_DIR/generalszh.exe.debug.new" "$KIT_DIR/generalszh.exe.debug"
cat > "$KIT_DIR/VERSION.txt" <<VERSION_EOF
Test kit v${VERSION}
Commit ${COMMIT}${DIRTY} on branch $(git -C "$REPO" rev-parse --abbrev-ref HEAD)
Packed $(date '+%Y-%m-%d %H:%M')
The first line of server.cfg.log and clientN.cfg.log names the same commit.
VERSION_EOF

# The launch scripts that the lobby service uses live with the lobby service.
cp "$WORK/Lobby/deploy/game/"*.sh "$KIT_DIR/"

cd "$KIT_DIR"
rm -f "$OUT_DIR/$NAME.zip"
zip -q -X "$OUT_DIR/$NAME.zip" generalszh_authoritative.exe server.cfg client0.cfg client1.cfg \
	run-authoritative-test.sh run-authoritative-test.bat README-authoritative-test.txt VERSION.txt \
	proton-env.sh run-game-server.sh run-game-client.sh
echo "$OUT_DIR/$NAME.zip"
