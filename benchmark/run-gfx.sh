#!/usr/bin/env bash
# The graphics benchmark on the build host: bench-gfx.mjs in the distrobox commanders-web on CPUS (the measuring cores,
# away from a game node on the same host), then the CSV of every result and the table of this commit. On the build host:
#   ~/commanders-host/bench/runner/run-gfx.sh <engine page dir> <commit> [setup...]
# The engine page dir holds index.html, main.js, commanders.wasm…, as build/web/page of a web engine build or
# site/engine/<commit> of a kit. WIDTH, HEIGHT, RENDER_THREAD, BENCH, BENCH_FILE, BENCH_SECONDS, PATCH_DIR, GAME_DIR, OUT_DIR, TIMELINE, SHOTS, PROFILE go to bench-gfx.mjs.
set -euo pipefail
cd "$(dirname "$0")"
[ $# -ge 2 ] || { sed -n 2,6p "$0" >&2; exit 2; }
CPUS="${CPUS:-16-21}"
[ -e node_modules ] || ln -s "$HOME/commanders-host/web/engine-work/node_modules" node_modules
ENVS=(CPUS="$CPUS")
for k in WIDTH HEIGHT ISOLATION RENDER_THREAD LOG_GREP BENCH BENCH_FILE BENCH_SECONDS PATCH_DIR GAME_DIR OUT_DIR TIMELINE SHOTS PROFILE BROWSER; do
	[ -n "${!k:-}" ] && ENVS+=("$k=${!k}")
done
# The results of another recording than bench-gfx-p15 go apart, as bench-gfx.mjs keeps them; WebKit's (BROWSER=webkit)
# in the same folder's name with -webkit.
BENCH_NAME="${BENCH:-bench-gfx-p15}"
DIR="${OUT_DIR:-$HOME/commanders-host/bench/$([ "$BENCH_NAME" = bench-gfx-p15 ] && echo gfx || echo "$BENCH_NAME")}"
[ "${BROWSER:-}" = webkit ] && DIR="$DIR-webkit"
# bench-server and this measure each other on 16-21: this holds the lock of bench-server while it runs, so a
# bench-server does not start meanwhile, and waits for one that runs.
exec 9> "$HOME/commanders-host/bench/server/.lock"
if ! flock -n 9; then
	echo "a bench-server runs now: waiting for it" >&2
	flock -w 1800 9 || { echo "a bench-server held its lock for 30 minutes" >&2; exit 4; }
fi
status=0
distrobox enter commanders-web -- env "${ENVS[@]}" nice -n 10 taskset -c "$CPUS" node bench-gfx.mjs "$@" || status=$?
python3 compare-gfx.py --dir "$DIR" --csv
python3 compare-gfx.py --dir "$DIR" --commit "$2"
exit $status
