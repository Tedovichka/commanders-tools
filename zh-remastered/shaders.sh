#!/bin/bash
# The programs of the renderer on Direct3D 11 for the browser, after a change of the HLSL or of web/d3d11/tool: the tool is built and
# run on the build host, and web/d3d11/shaders of the tree is written.
#   shaders.sh        CLIENT_TREE (~/work/ZeroHourRemastered), REFORGED_TREE (the list of Tint's files), JOBS (6), CORES (0-7)
set -euo pipefail
TREE=${CLIENT_TREE:-$HOME/work/ZeroHourRemastered}; REFORGED=${REFORGED_TREE:-$HOME/work/ZeroHourReforged-web}
HOST=${BUILD_HOST:-buildhost}; R=buildroot/zhrm; WORK=$(mktemp -d); trap 'rm -rf "${WORK:?}"' EXIT
python3 "$TREE/web/d3d11/tool/prepare.py" "$TREE" "$WORK/hlsl"
ssh -o ConnectTimeout=10 "$HOST" "mkdir -p $R/tool $R/programs" < /dev/null
rsync -a "$TREE/web/d3d11/tool/" "$HOST:$R/tool/"
rsync -a --delete "$WORK/hlsl" "$WORK/hlsl-gl" "$HOST:$R/programs/"
rsync -a "$REFORGED/GeneralsMD/Code/GameEngineDevice/Source/WebDevice/gpu/tint-sources.txt" "$HOST:$R/tint-sources.txt"
ssh "$HOST" "JOBS=${JOBS:-6} CORES=${CORES:-0-7} bash -s" <<'RUN'
set -euo pipefail
cd ~/buildroot/zhrm; rm -rf programs/out; mkdir programs/out
distrobox enter commanders-native -- bash -c "cd ~/buildroot/zhrm && taskset -c $CORES nice -n 19 bash -c 'PATH=/usr/bin:/bin; cmake -S tool -B tool-build -G Ninja -DCMAKE_BUILD_TYPE=Release -DTINT_SOURCES=\$PWD/tint-sources.txt > tool-cmake.log 2>&1 \
	&& ninja -C tool-build -j $JOBS hlsl2wgsl > tool-build.log 2>&1'" < /dev/null || { tail -5 tool-cmake.log; grep -E "error|FAILED" -A3 tool-build.log | head -40; exit 1; }
distrobox enter commanders-native -- taskset -c "$CORES" nice -n 19 ./tool-build/hlsl2wgsl programs/hlsl programs/out programs/hlsl-gl < programs/hlsl/jobs.txt
RUN
rsync -a --delete "$HOST:$R/programs/out/" "$WORK/out/"
mkdir -p "$TMPDIR/zhrm-programs"; rsync -a --delete "$WORK/out/" "$TMPDIR/zhrm-programs/"
python3 "$TREE/web/d3d11/tool/pack.py" "$WORK/out" "$TREE/web/d3d11/shaders"
