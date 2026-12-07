#!/usr/bin/env bash
# The unit tests of NetAuthority (Tests/Google/Core/Libraries/NetAuthority) of a tree of the game, natively on
# Linux with Google Test, built by netauthority-tests/CMakeLists.txt here into <tree>/build/netauthority-tests:
#   test-netauthority.sh <tree> [Google Test arguments, like --gtest_filter='NetAuthority*']
# Any tree and commit: the build needs nothing of the tree but the library and its tests.
set -euo pipefail
. "$(dirname "$0")/env.sh"
HERE="$(cd "$(dirname "$0")" && pwd -P)"
TREE="$(cd "$1" && pwd -P)"
shift
load_source "$TREE"
ARGS="$(printf '%q ' "$@")"
in_box "$GAME_BOX" "cd '$TREE' && CXX=\$(command -v clang++ || command -v g++) cmake -S '$HERE/netauthority-tests' -B build/netauthority-tests -G Ninja \
	-DCMAKE_BUILD_TYPE=Release -DROOT='$TREE' -DGTEST_DIR='$TOOLCHAIN/googletest' > /dev/null \
	&& ninja -j $BUILD_JOBS -C build/netauthority-tests netauthority-tests | tail -1 \
	&& echo 'tests of commit $SOURCE_SHORT on branch $SOURCE_BRANCH' && build/netauthority-tests/netauthority-tests --gtest_brief=1 $ARGS"
