#!/usr/bin/env bash
# The tests of the lobby (tests/Lobby.Tests), on the build host:
#   ./test-lobby.sh [worktree, <work>/Lobby] [commit, HEAD; WORKTREE] [dotnet test filter]
set -euo pipefail
. "$(dirname "$0")/common.sh"
TREE="${1:-$HOME/work/Lobby}"
DEST="buildroot/lobby/$(basename "$(cd "$TREE" && pwd -P)")"
install_remote
sync_tree "$TREE" "${2:-HEAD}" "$DEST"
remote lobby.sh test "$DEST" ${3:+"$3"}
