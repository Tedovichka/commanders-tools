#!/usr/bin/env bash
# bench-server on the build host: the benchmark of the game server and its network, with fixed inputs, that all sessions use
# for numbers of the server, the logic and the network. bench-server.sh on the editing machine builds the commit and starts this:
#   bench.sh <commit> [base] [protocol]
# with the server and the test clients of that commit in ~/commanders-host/bench/server/bin/<commit>.
# The fixed inputs:
# - Twilight Flame;
# - 8 test clients in human slots, USA, China and GLA in turn, seed 1386894552;
# - armies of 500 units, 900 from each start towards the middle, and a base of four structures at each start;
# - every army attack-moves to the middle 5 s of game after the scenario and again every 30 s of game, ordered by the
#   server on exact logic frames (SERVER_ORDERS): orders of the clients reach the server a frame sooner or later
#   from run to run, and the battles part; the test clients only play, and take the snapshots of their views;
# - the server deterministic (paths by count, the CRC of the world every 300 frames);
# - the run lasts 190 s of game, and the window of the report is the fight, from 10 s to 190 s of game: the armies
#   meet about 10 s into the game, and by 60 s half of the 6300 objects are gone.
# - Cores: the server on CPUS_SERVER, the clients on CPUS_CLIENTS (defaults below), port 8640. Keep the same cores
#   from run to run: a faster core type steps the logic much faster, and the runs no longer compare.
# LOGIC_FPS sets another rate. SERVER_KEYS="key=value;..." adds lines to server.cfg, an option of the server to measure
# on the same commit (movement=modern); the keys the benchmark fixes itself are refused. Results:
# - each run: runs/<date>-<commit>[-<rate>hz][-<keys>]/ (report.txt, bench-report.txt, frames.txt, the logs);
# - its row: results.csv.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
BENCH="$HOME/commanders-host/bench/server"
COMMIT="$1"
BASE="${2:-$COMMIT}"
PROTOCOL="${3:-}"
BIN="$BENCH/bin/$COMMIT"
[ -x "$BIN/commanders-server" ] && [ -x "$BIN/fake-clients" ] || { echo "no build in $BIN: bench-server.sh on the editing machine builds it" >&2; exit 1; }
# More keys of server.cfg. The server takes the last line of a key, so a key the benchmark sets would change its fixed
# inputs: those are refused (LOGIC_FPS sets the rate). A key the server does not know stops it at the start.
SERVER_KEYS="${SERVER_KEYS:-}"
KEYS_TAG=""
if [ -n "$SERVER_KEYS" ]; then
	IFS=';' read -ra PAIRS <<< "$SERVER_KEYS"
	for pair in "${PAIRS[@]}"; do
		key="${pair%%=*}"
		[[ "$pair" == *=* && "$key" =~ ^[A-Za-z][A-Za-z0-9]*$ && "$pair" != *[[:space:]]* ]] || { echo "SERVER_KEYS: \"$pair\" is not key=value" >&2; exit 2; }
		case "$key" in
			port|bindAddress|gameOptions|slot[0-9]*|waitForPlayersSeconds|rejoinWindowSeconds|workerThreads|logicFramesPerSecond|statusFile|scenario|deterministic|frameTimes)
				echo "SERVER_KEYS: the benchmark sets $key itself" >&2; exit 2 ;;
		esac
	done
	SERVER_KEYS="$(IFS=';'; echo "${PAIRS[*]}")"
	KEYS_TAG="-$(tr -c 'A-Za-z0-9.\n' '-' <<< "$SERVER_KEYS")"
fi
mkdir -p "$BENCH/runs"
# One benchmark at a time on this machine: two would measure each other.
exec 9> "$BENCH/.lock"
flock -n 9 || { echo "another bench-server runs now; try again when it is done" >&2; exit 4; }

# The cores of the benchmark must be free: another run on them would be in the numbers. FORCE=1 runs anyway.
BUSY="$(python3 -I - "${CPUS_SERVER:-18-21},${CPUS_CLIENTS:-16-17}" <<'BUSY_EOF'
import sys, time
cores = set()
for part in sys.argv[1].split(','):
    a, _, b = part.partition('-')
    cores.update(range(int(a), int(b or a) + 1))
def read():
    t = {}
    for line in open('/proc/stat'):
        if line.startswith('cpu') and line[3].isdigit():
            f = line.split()
            v = [int(x) for x in f[1:]]
            t[int(f[0][3:])] = (v[3] + v[4], sum(v))
    return t
a = read(); time.sleep(3); b = read()
idle = sum(b[c][0] - a[c][0] for c in cores); total = sum(b[c][1] - a[c][1] for c in cores)
print('%.0f' % (100.0 * (1 - idle / total)))
BUSY_EOF
)"
if [ "$BUSY" -gt 10 ] && [ -z "${FORCE:-}" ]; then
	echo "the cores of the benchmark are ${BUSY}% busy; something else runs on them:" >&2
	for p in $(pgrep -f .); do
		case "$(taskset -cp "$p" 2>/dev/null | sed 's/.*: //')" in 0-27|"") ;; *16*|*17*|*18*|*19*|*20*|*21*) ps -o pid=,args= -p "$p" | cut -c1-120 >&2 ;; esac
	done 2>/dev/null | head -8
	echo "run it when they are free, or FORCE=1" >&2
	exit 5
fi
OUT="$BENCH/runs/$(date +%Y%m%d-%H%M%S)-$COMMIT${LOGIC_FPS:+-${LOGIC_FPS}hz}$KEYS_TAG"
mkdir -p "$OUT"
SEED=1386894552
cat > "$OUT/bench.meta" <<META
COMMIT=$COMMIT BASE=$BASE PROTOCOL=$PROTOCOL DATE=$(date +%Y-%m-%dT%H:%M) SEED=$SEED DETERMINISTIC=1 BUSY_BEFORE=$BUSY SERVER_KEYS=$(printf %q "$SERVER_KEYS")
META
SERVER="$BIN/commanders-server" CLIENTS="$BIN/fake-clients" OUT="$OUT" SEED="$SEED" FORWARD=900 ATTACK=5 EVERY=30 SERVER_ORDERS=1 \
	GAME_SECONDS=190 FIGHT_FROM=10 CPUS_SERVER="${CPUS_SERVER:-18-21}" CPUS_CLIENTS="${CPUS_CLIENTS:-16-17}" PORT=8640 \
	EXTRA="deterministic=1;frameTimes=$OUT/frames.txt${SERVER_KEYS:+;$SERVER_KEYS}" \
	"$HERE/battle.sh" 8 500 240 > "$OUT/battle.txt" 2>&1 || { tail -20 "$OUT/battle.txt" >&2; exit 1; }
python3 -I "$HERE/bench-report.py" "$OUT" "$BENCH/results.csv" > "$OUT/bench-report.txt"
cat "$OUT/bench-report.txt"
echo "the run: $OUT"
