#!/usr/bin/env bash
# The Linux game server of a tree of the game, as linux-server/sync-and-build.sh builds it, in
# <tree>/build/linux-server-x86_64, and its symbols split off into kit/ there for the kits:
#   build-server.sh <tree> [ninja targets, by default commanders-server]
# TESTS=1 also configures the unit tests of NetAuthority (netauthority-tests) with Google Test.
set -euo pipefail
. "$(dirname "$0")/env.sh"
TREE="$(cd "$1" && pwd -P)"
shift
TARGETS="${*:-commanders-server}"
load_source "$TREE"
OUT=build/linux-server-x86_64
GTEST=""
[ -n "${TESTS:-}" ] && GTEST="-DGTEST_DIR=$TOOLCHAIN/googletest"
in_box "$GAME_BOX" "cd '$TREE' && cmake -S linux-server -B $OUT -G Ninja -DSERVER_ARCH=x86_64 -DSERVER_FRAME_POINTERS=OFF \
	-DSERVER_MARCH=x86-64 -DDEPS_DIR=\$HOME/src/deps -DGIT_HEAD_SHA1=$SOURCE_SHA -DGIT_HEAD_SHORT_SHA1=$SOURCE_SHORT \
	'-DGIT_COMMIT_DATE_ISO8601=$SOURCE_DATE' -DGIT_COMMIT_TSTAMP=$SOURCE_STAMP -DGIT_REV_LIST_COUNT=$SOURCE_COUNT \
	-DGIT_IS_DIRTY=$SOURCE_DIRTY $GTEST > /dev/null && ninja -j $BUILD_JOBS -C $OUT $TARGETS | tail -3"
case " $TARGETS " in
	*" commanders-server "*)
		# The symbols go into a file of their own, which the program names, and out of the program.
		in_box "$GAME_BOX" "cd '$TREE/$OUT' && rm -rf kit && mkdir kit \
			&& objcopy --only-keep-debug commanders-server kit/commanders-server.debug \
			&& objcopy --strip-debug --add-gnu-debuglink=kit/commanders-server.debug commanders-server kit/commanders-server"
		echo "$TREE/$OUT/kit/commanders-server: commit $SOURCE_SHORT on branch $SOURCE_BRANCH"
		;;
esac
