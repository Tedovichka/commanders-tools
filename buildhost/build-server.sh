#!/usr/bin/env bash
# The Linux game server of a worktree of the game, built on the build host, with its symbols split off:
#   ./build-server.sh [worktree, <work>/GeneralsGameCode-linux] [commit, HEAD; WORKTREE] [ninja targets]
# A clean checkout goes to game/<worktree> of the build folder there; the program is build/linux-server-x86_64/kit there.
set -euo pipefail
. "$(dirname "$0")/common.sh"
TREE="${1:-$HOME/work/GeneralsGameCode-linux}"
DEST="buildroot/game/$(basename "$(cd "$TREE" && pwd -P)")"
install_remote
sync_tree "$TREE" "${2:-HEAD}" "$DEST"
shift $(( $# < 2 ? $# : 2 ))
remote build-server.sh "$DEST" "$@"
