#!/usr/bin/env bash
# The browser engine of a worktree of the web port, built on the build host by its web/build.sh:
#   ./build-web-engine.sh [worktree, <work>/GeneralsGameCode-web] [commit, HEAD; WORKTREE for the uncommitted state]
# A clean checkout of the commit goes to web/<worktree> of the build folder there; the page is build/web/page in it.
set -euo pipefail
. "$(dirname "$0")/common.sh"
TREE="${1:-$HOME/work/GeneralsGameCode-web}"
DEST="buildroot/web/$(basename "$(cd "$TREE" && pwd -P)")"
install_remote
sync_tree "$TREE" "${2:-HEAD}" "$DEST"
remote build-web-engine.sh "$DEST"
