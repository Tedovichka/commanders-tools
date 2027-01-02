#!/bin/bash
# probe-remote.sh <label> <args> <do> [option=value...]: the page with their engine alone, on the host
set -u; LT=$HOME/commanders-host; W=$LT/zhr/web; T=$HOME/buildroot/zhr/web/GeneralsMD/Code/GameEngineDevice/Source/WebDevice
L=$1; A=$2; D=$3; shift 3; OUT=$W/out/$L; rm -rf "${OUT:?}"; mkdir -p "$OUT"
[ -n "${PAGE:-}" ] || { PAGE=$W/page-lab; mkdir -p "$PAGE"; ln -sfn "$W/page/mod" "$PAGE/mod"; bash "$T/tests/make-page.sh" "$W/page-src" "$HOME/buildroot/zhr/web-web" "$PAGE"; }
mkdir -p "$W/tests"; cp "$T"/tests/*.mjs "$LT"/zhr/lab/*.mjs "$W/tests/"
. "$LT/test/lib/common.sh"; ln -sfn "$PW_MODULES" "$W/tests/node_modules"
flock -s "$LT/gpu.lock" distrobox enter commanders-web -- nice -n 19 taskset -c "${CORES:-8-15}" timeout -k 5 "${SEC:-90}" bash -c 'cd "$1"; shift; exec node tests/run.mjs "$@"' _ "$W" "$PAGE" "$(readlink -f "$ZH")" "$OUT" port="${PORT:-8790}" profile="$W/profile-lab${PORT:-}" seconds="${SEC:-90}" script=tests/probe.mjs args="$A" do="$D" "$@" > "$OUT/run.txt" 2>&1
echo "exit $?"
