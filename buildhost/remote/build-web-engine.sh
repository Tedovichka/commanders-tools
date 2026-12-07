#!/usr/bin/env bash
# The browser engine of a tree of the web port, by its own web/build.sh, which leaves the page in
# <tree>/build/web/page:
#   build-web-engine.sh <tree> [ninja targets]
# web/build.sh takes its tools from the toolchain folder (TOOLCHAIN in env.sh) with the layout of a macOS one: emsdk is there for real, and the
# macOS names it uses for python, cmake and ninja point to those of the distrobox (set up below).
set -euo pipefail
. "$(dirname "$0")/env.sh"
TREE="$(cd "$1" && pwd -P)"
shift
load_source "$TREE"
mkdir -p "$TOOLCHAIN/python312/bin" "$TOOLCHAIN/cmake-4.4.5-macos-universal/CMake.app/Contents/bin" "$TOOLCHAIN/ninja"
ln -sfn /usr/bin/python3 "$TOOLCHAIN/python312/bin/python3"
for tool in cmake ctest cpack; do ln -sfn "/usr/bin/$tool" "$TOOLCHAIN/cmake-4.4.5-macos-universal/CMake.app/Contents/bin/$tool"; done
ln -sfn /usr/bin/ninja "$TOOLCHAIN/ninja/ninja"
# The tree came without .git: its commit, for the build stamp of the engine (web/build-info.sh), is that of .source.
cat > "$TREE/.build-info" <<EOF
sha1=$SOURCE_SHA
short=$SOURCE_SHORT
date=$SOURCE_DATE
timestamp=$SOURCE_STAMP
author=
tag=
revision=$SOURCE_COUNT
branch=$SOURCE_BRANCH
dirty=$SOURCE_DIRTY
EOF
# The sources the game fetches: those of the Linux server, and stb, which only the web port needs.
in_box "$WEB_BOX" "cd '$TREE' && DEPS_DIR='$TOOLCHAIN/deps-web' web/build.sh $* | tail -3"
PAGE="$TREE/build/web/page"
for file in index.html main.js engine-worker.js commanders.js commanders.wasm; do
	[ -f "$PAGE/$file" ] || { echo "no $PAGE/$file" >&2; exit 1; }
done
echo "$PAGE: commit $SOURCE_SHORT on branch $SOURCE_BRANCH"
