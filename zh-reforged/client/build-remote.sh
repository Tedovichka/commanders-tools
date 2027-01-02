#!/bin/bash
# The build host's half of build.sh: <native|web> <tree name> <jobs> <cores> [target...]
set -euo pipefail
KIND=$1; NAME=$2; JOBS=$3; CORES=$4; shift 4
# While the stand (lab) measures, on cores 0-15, a build stays off them.
! pgrep -f "run[.]mjs .*tour=" > /dev/null || { CORES=16-25; JOBS=10; }
T=$HOME/buildroot/zhr/$NAME; B=$T-$KIND; LOG=$B/build.log
bash ~/src/deps/zhr/tools/libs-remote.sh "$T" ~/src/deps/zhr/glslang-dawn | tail -1
mkdir -p "$B" ~/src/deps/zhr/bin
EM=$HOME/work/toolchain/emsdk
ln -sfn "$EM/upstream/bin/lld" ~/src/deps/zhr/bin/ld.lld
TARGETS=${*:-generals zh_overlay}
case $KIND in
native)
	BOX=commanders-native
	CONF="/usr/bin/cmake -S '$T/GeneralsMD/Code' -B '$B' -G Ninja -DCMAKE_BUILD_TYPE=RelWithDebInfo -DZH_COMMANDERS=ON -DSDL_X11_XSCRNSAVER=OFF -DCMAKE_MAKE_PROGRAM=$HOME/.local/bin/ninja -DCMAKE_EXE_LINKER_FLAGS=-fuse-ld=lld"
	ENV="export PATH=$HOME/src/deps/zhr/bin:/usr/bin:/bin"
	;;
web)
	BOX=commanders-webbuild
	CONF="emcmake /usr/bin/cmake -S '$T/GeneralsMD/Code' -B '$B' -G Ninja -DCMAKE_BUILD_TYPE=Release -DZH_COMMANDERS=ON -DCMAKE_MAKE_PROGRAM=$HOME/.local/bin/ninja"
	ENV="export PATH=/usr/bin:/bin; source $EM/emsdk_env.sh >/dev/null 2>&1"
	;;
*) echo "native or web" >&2; exit 2;;
esac
# CMake lists the sources by their folders: it reads them again when a file came or went.
(cd "$T" && find GeneralsMD/Code -name '*.cpp' -o -name '*.c' -o -name '*.h' -o -name CMakeLists.txt | sort) > "$B/sources.new"
AGAIN=:
cmp -s "$B/sources.new" "$B/sources.txt" || AGAIN="/usr/bin/cmake '$B'"
cat > "$B/run.sh" <<RUN
set -e
$ENV
if [ -e '$B/build.ninja' ]; then $AGAIN; else $CONF; fi
mv '$B/sources.new' '$B/sources.txt'
exec taskset -c $CORES nice -n 19 $HOME/.local/bin/ninja -C '$B' -k 0 -j $JOBS $TARGETS
RUN
S=$(date +%s)
if distrobox enter $BOX -- bash "$B/run.sh" > "$LOG" 2>&1 < /dev/null; then
	echo "$KIND: ok, $(( $(date +%s) - S )) s"
else
	echo "$KIND: FAILED, $(( $(date +%s) - S )) s, log $LOG"
	grep -aE "error:|Error at|undefined (reference|symbol)|CMake Error|fatal error" "$LOG" | sort | uniq -c | sort -rn | head -${ERRORS:-40} | cut -c1-260
	grep -ac "^FAILED:" "$LOG" || true
	exit 1
fi
