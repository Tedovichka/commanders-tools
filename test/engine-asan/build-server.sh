#!/bin/bash
# In the container commanders-build: the game server with AddressSanitizer, from a source tree that a kit build left there, into
# its build/linux-server-asan (commanders-server). It is a client without a display too: server/overlord.sh takes it as ENGINE.
#   build-server.sh [source tree]      CLEAN=1: from nothing      JOBS (8)
# The memory pools of the game are left out, and it goes on after a finding, as build.sh.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); TREE=${1:-$HOME/buildroot/all/tree}
export PATH=/usr/local/bin:/usr/bin:$PATH
cd "$TREE"
O=build/linux-server-asan
[ -z "${CLEAN:-}" ] || rm -rf "${TREE:?}/$O"
mkdir -p $O
gcc -c "$HERE/options.c" -o $O/options.o
FLAGS="-fsanitize=address -fsanitize-recover=address -fno-omit-frame-pointer -DDISABLE_GAMEMEMORY=1"
export CFLAGS="$FLAGS" CXXFLAGS="$FLAGS" LDFLAGS="-fsanitize=address $PWD/$O/options.o"
cmake -S linux-server -B $O -G Ninja -DSERVER_ARCH=x86_64 -DSERVER_FRAME_POINTERS=ON -DSERVER_MARCH=x86-64 -DDEPS_DIR="$HOME/src/deps"
nice -n 19 ninja -C $O -j "${JOBS:-8}" commanders-server
