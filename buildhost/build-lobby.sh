#!/usr/bin/env bash
# The lobby service of a worktree of the Lobby repo, published on the build host for linux-x64 as the kits have it:
#   ./build-lobby.sh [worktree, <work>/Lobby] [commit, HEAD; WORKTREE]
# Into lobby/<worktree>/publish/linux-x64 of the build folder there.
set -euo pipefail
. "$(dirname "$0")/common.sh"
TREE="${1:-$HOME/work/Lobby}"
DEST="buildroot/lobby/$(basename "$(cd "$TREE" && pwd -P)")"
install_remote
sync_tree "$TREE" "${2:-HEAD}" "$DEST"
remote lobby.sh publish "$DEST"
