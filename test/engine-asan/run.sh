#!/usr/bin/env bash
# The benchmark of a game with an engine of our own against a lobby that runs, as the staging stand:
#   run.sh <folder with commanders-mt.js and .wasm> "<game>" [seconds to wait for the result] [out folder]
# engine-proxy.mjs stands before the lobby and gives the page that engine instead of the lobby's. Prints the summary, what
# AddressSanitizer found and the picture folder. LOBBY_PORT (5180), PORT (5190).
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
ENGINE="$(readlink -f "$1")"; GAME="$2"; WAIT="${3:-90}"; OUT="${4:-$HOME/commanders-host/engine-asan}"; PORT="${PORT:-5190}"
rm -rf "${OUT:?}"; mkdir -p "$OUT"
distrobox enter commanders-web -- node "$HERE/engine-proxy.mjs" "$PORT" "${LOBBY_PORT:-5180}" "$ENGINE" > "$OUT/proxy.log" 2>&1 &
trap 'for p in $(pgrep -f "[e]ngine-proxy.mjs $PORT "); do kill "$p"; done' EXIT
sleep 2
QA_START_WAIT="${QA_START_WAIT:-120}" QA_BENCH_WAIT="$WAIT" "$HERE/../qa/bench-site.sh" "http://127.0.0.1:$PORT" "$OUT" "$GAME" 1
grep -v '^done$' "$OUT/summary.txt"
grep -q "own commanders-mt.wasm" "$OUT/proxy.log" || echo "the page did not take the engine of $ENGINE"
grep -h -A9 "ERROR: AddressSanitizer" "$OUT"/01/*page.log 2>/dev/null | cut -c1-300
echo "$OUT/01"
