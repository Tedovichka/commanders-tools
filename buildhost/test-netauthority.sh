#!/usr/bin/env bash
# The unit tests of NetAuthority, built and run natively on the build host with Google Test:
#   ./test-netauthority.sh [worktree, <work>/GeneralsGameCode-linux] [commit, HEAD; WORKTREE] [Google Test arguments]
# Any tree and commit: remote/netauthority-tests/CMakeLists.txt builds the library and its tests on their own.
set -euo pipefail
. "$(dirname "$0")/common.sh"
TREE="${1:-$HOME/work/GeneralsGameCode-linux}"
DEST="buildroot/game/$(basename "$(cd "$TREE" && pwd -P)")"
install_remote
sync_tree "$TREE" "${2:-HEAD}" "$DEST"
shift $(( $# < 2 ? $# : 2 ))
remote test-netauthority.sh "$DEST" "$@"
