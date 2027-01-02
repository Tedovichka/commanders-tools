#!/usr/bin/env bash
# On the host: the page of the web build plays the recording of the benchmark, with no lobby and no server.
#   bench-web.sh <label> <seconds of the recording> <kit folder, whose names.txt fits its recordings> [option=value of run.mjs...]
# BENCH (bench-zh-reforged-p17-v2), DETAIL, CORES.
set -uo pipefail
. "$HOME/commanders-host/test/lib/common.sh"
LABEL="${1:?}"; SEC="${2:?}"; KIT="${3:?}"; shift 3
W="$LT/zhr/web"; T="$HOME/buildroot/zhr/web/GeneralsMD/Code/GameEngineDevice/Source/WebDevice"
OUT="$W/out/$LABEL"; [ -d "$OUT" ] && rm -rf "${OUT:?}"; mkdir -p "$OUT"
bash "$T/tests/make-page.sh" "$W/page-src" "$HOME/buildroot/zhr/web-web" "$W/page"
ln -sfn "$PW_MODULES" "$W/tests/node_modules"; cp "$T"/tests/*.mjs "$W/tests/"
NAMES="$(dirname "$(grep -l . "$KIT"/site/engine/zh*reforged*/names.txt "$KIT"/site/engine/zhr-*/names.txt 2>/dev/null | head -1)")"
cp "$NAMES/names.txt" "$W/page/names.txt"
BENCH="${BENCH:-bench-zh-reforged-p17-v2}"
mkdir -p "$W/page/benchmark"; gzip -dc "$KIT/site/benchmark/$BENCH.bin.gz" > "$W/page/benchmark/$BENCH.bin"
flock -s "$LT/gpu.lock" distrobox enter commanders-web -- nice -n 19 taskset -c "${CORES:-0-7}" timeout -k 5 $((SEC + 90)) \
	bash -c 'cd "$1"; shift; exec node tests/run.mjs "$@"' _ "$W" "$W/page" "$(readlink -f "$ZH")" "$OUT" profile="$W/profile" seconds="$((SEC + 60))" \
	query="benchmark=$BENCH&autostart=1&report=0&seconds=$SEC${DETAIL:+&detail=$DETAIL}" "$@" > "$OUT/run.txt" 2>&1
echo "exit $?"; rm -f "$W/page/benchmark/$BENCH.bin"
tail -"${TAIL:-40}" "$OUT/run.txt" | cut -c1-300
