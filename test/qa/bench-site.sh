#!/usr/bin/env bash
# The benchmark of games against a lobby that runs already, as the staging stand, whose site holds the mods of earlier
# kits, which a kit of the suite leaves out:
#   bench-site.sh <lobby url> <out folder> "<game>;<game>;..." [jobs]
# Each game in a browser of its own (qa.mjs bench-local), its login one that the lists of the stand leave out (stage...).
# <out folder>/<n>/qa.out, the pictures and, at the end, summary.txt: a line for each game.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
URL="$1"; OUT="$2"; JOBS="${4:-2}"
mkdir -p "$OUT"; OUT="$(readlink -f "$OUT")"; : > "$OUT/summary.txt"
one() {
	local dir="$OUT/$1" game="$2" from=$SECONDS
	mkdir -p "$dir"; cp "$HERE/qa.mjs" "$dir/qa.mjs"; ln -sfn "$PW_MODULES" "$dir/node_modules"
	flock -s ~/commanders-host/gpu.lock distrobox enter commanders-web -- env QA_LOGIN=stage QA_SHOTS=all QA_BENCH_GAMES="$game" \
		QA_START_WAIT="${QA_START_WAIT:-}" QA_ENGINE_ARGS="${QA_ENGINE_ARGS:-}" QA_BENCH_SHOTS="${QA_BENCH_SHOTS:-}" QA_WORKER_EVAL="${QA_WORKER_EVAL:-}" \
		nice -n "$NICE" taskset -c "$CPUS" node "$dir/qa.mjs" bench-local "$URL" "$dir" > "$dir/qa.out" 2>&1 </dev/null
	local rc=$?
	echo "$game | rc $rc | $((SECONDS - from)) s | $(grep -o '"fps":[0-9.]*' "$dir/qa.out" | tail -1) | $(grep -c FINDING "$dir/qa.out") findings $(grep -m1 -o 'FINDING: .*' "$dir/qa.out" | cut -c1-200)" >> "$OUT/summary.txt"
	rm -f "$dir/node_modules" "$dir/qa.mjs"
}
n=0
IFS=';' read -ra GAMES <<< "$3"
for game in "${GAMES[@]}"; do
	while [ "$(jobs -rp | wc -l)" -ge "$JOBS" ]; do wait -n; done
	n=$((n + 1)); one "$(printf %02d $n)" "$game" &
done
wait
echo done >> "$OUT/summary.txt"
