#!/usr/bin/env bash
# The web lobby of a worktree of the Lobby repo, built on the build host (npm ci, npm run build):
#   ENGINE_PATH=/engine/<commit>/index.html RELEASE="Beta" KIT_VERSION=v186 ./build-web-lobby.sh [worktree, <work>/Lobby] [commit, HEAD; WORKTREE]
# Into lobby/<worktree>/deploy/site/app of the build folder there.
set -euo pipefail
. "$(dirname "$0")/common.sh"
TREE="${1:-$HOME/work/Lobby}"
DEST="buildroot/lobby/$(basename "$(cd "$TREE" && pwd -P)")"
install_remote
sync_tree "$TREE" "${2:-HEAD}" "$DEST"
remote lobby.sh web "$DEST"
