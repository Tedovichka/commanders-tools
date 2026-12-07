#!/usr/bin/env bash
# Builds the game server of Commanders Online for Linux x86_64, from the branch feature/linux-server
# in GeneralsGameCode-linux, on the Linux build host (linux-server/sync-and-build.sh), and
# brings it here for make-kits.sh:
#   game/ZeroHour/commanders-server          the program, without its symbols
#   game/ZeroHour/commanders-server.debug    its symbols, for the stacks of crashes of this build
#   game/ZeroHour/commanders-server.txt      the commit it was built from
# BUILD_HOST, BUILD_KEY and BUILD_BOX name the machine, the SSH key and the distrobox, as for
# sync-and-build.sh. LINUX_TREE names another worktree of a Linux server branch, as
# GeneralsGameCode-release with release/linux-server, the Linux server of the kits for the players.
set -euo pipefail
WORK="$HOME/work"
TREE="$(cd "${LINUX_TREE:-$WORK/GeneralsGameCode-linux}" && pwd -P)"
OUT="$WORK/game/ZeroHour"
[ -f "$HOME/.config/commanders/local.env" ] && . "$HOME/.config/commanders/local.env"
HOST="${BUILD_HOST:-${BUILDHOST_HOST:?BUILDHOST_HOST=user@address of the build host, in ~/.config/commanders/local.env}}"
KEY="${BUILD_KEY:-$HOME/.ssh/commanders_buildhost}"
BOX="${BUILD_BOX:-commanders-build}"
# Each tree builds in a folder of its own there: GeneralsGameCode-linux in src/commanders-linux,
# GeneralsGameCode-release in src/commanders-release, so that one does not build the other's sources.
export BUILD_DIR="${BUILD_DIR:-src/commanders-${TREE##*-}}"
SSH=(ssh -i "$KEY" -o IdentitiesOnly=yes "$HOST")
export DEVELOPER_DIR=/Library/Developer/CommandLineTools

SERVER_ARCH=x86_64 "$TREE/linux-server/sync-and-build.sh" commanders-server > "$OUT/commanders-server-build.log" 2>&1 \
	|| { tail -30 "$OUT/commanders-server-build.log" >&2; echo "The build failed, see $OUT/commanders-server-build.log" >&2; exit 1; }

# The symbols go into a file of their own, which the program names, and out of the program.
BUILT="$BUILD_DIR/build/linux-server-x86_64"
"${SSH[@]}" "distrobox enter $BOX -- bash -c 'cd ~/$BUILT && rm -rf kit && mkdir kit \
	&& objcopy --only-keep-debug commanders-server kit/commanders-server.debug \
	&& objcopy --strip-debug --add-gnu-debuglink=kit/commanders-server.debug commanders-server kit/commanders-server'"
scp -q -i "$KEY" -o IdentitiesOnly=yes "$HOST:$BUILT/kit/commanders-server" "$HOST:$BUILT/kit/commanders-server.debug" "$OUT/"
chmod 755 "$OUT/commanders-server"

COMMIT="$(git -C "$TREE" rev-parse --short=8 HEAD)"
BRANCH="$(git -C "$TREE" rev-parse --abbrev-ref HEAD)"
DIRTY=""
git -C "$TREE" diff --quiet HEAD || DIRTY=" with uncommitted changes"
echo "Commit $COMMIT on branch $BRANCH$DIRTY" > "$OUT/commanders-server.txt"
echo "$OUT/commanders-server: $(cat "$OUT/commanders-server.txt")"
