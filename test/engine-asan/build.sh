#!/bin/bash
# In the container commanders-webbuild: the engine of the page with threads and AddressSanitizer, from a source tree that a
# kit build left there, into its build/web-asan (page/commanders-mt.js and .wasm).
#   build.sh [source tree]      CLEAN=1: from nothing      JOBS (8)
# The memory pools of the game are left out, so that each block of theirs is one that AddressSanitizer knows, and it goes
# on after a finding: the first is not always the one looked for.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); TREE=${1:-$HOME/buildroot/all/tree}
export EMSDK=$HOME/work/toolchain/emsdk EMSDK_QUIET=1; . "$EMSDK/emsdk_env.sh" > /dev/null
cd "$TREE"
[ -z "${CLEAN:-}" ] || rm -rf "${TREE:?}/build/web-asan"
mkdir -p build/web-asan
emcc -O1 -pthread -c "$HERE/options.c" -o build/web-asan/options.o
FLAGS="-fsanitize=address -fsanitize-recover=address -DDISABLE_GAMEMEMORY=1 -include $HERE/strings.h"
export CFLAGS="$FLAGS" CXXFLAGS="$FLAGS" LDFLAGS="-fsanitize=address $PWD/build/web-asan/options.o"
DEPS_DIR=$HOME/work/toolchain/deps-web WEB_BUILD=build/web-asan WEB_CMAKE_ARGS=-DWEB_THREADS=ON nice -n 19 bash web/build.sh -j "${JOBS:-8}"
