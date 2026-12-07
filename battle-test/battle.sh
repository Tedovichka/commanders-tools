#!/usr/bin/env bash
# The battle test of the Commanders Online game server, on the Linux build host: 4 or 8 players get
# hundreds of units each at their starts, and test clients send them all to attack-move to the middle of
# the map. run.sh on the editing machine starts this; here it runs as well:
#   battle.sh [players 2..8, 8] [units per player, 500] [seconds of battle, 120]
# Environment:
#   SERVER=<commanders-server>   default the build of ~/src/commanders-battle
#   CLIENTS=<fake-clients>       default the same build's test clients
#   CPUS_SERVER=18-21            cores of the server (main thread and its workers); CPUS_CLIENTS=16-17 of the clients:
#                                away from the cores of a game node on the same host
#   ATTACK=5 EVERY=30            the clients order the attack 5 s after their army comes, and again every 30 s
#   MIXED=1                      every player has units of all three factions, not of its own
#   FORWARD=900                  the first row of each army this far from its start towards the middle, which is
#                                about 2000 away on Twilight Flame: the armies meet within a minute of game time
#   STARTS=0,2,4,6               the start positions of the players (default: all 8 for 8 players, 0,2,4,6 for 4)
#   PORT=8600  WORKERS=3         UDP port (the battle test has 8600-8699); worker threads of the server
#   EXTRA="key=value;..."        more lines for server.cfg
#   PATCH=<folder>               the Community Patch the games of the players have; PATCH= for none
#   OUT=<dir>                    where the run goes, by default runs/<date>-<players>x<units>
#   FORCE=1                      run even while a Steam game runs on the host's desktop
#   SEED=<n>                     the seed of the game, random by default
#   FACTIONS=3,10,...            the player templates of the slots (2 USA, 3 China, 4 GLA, 5-13 the generals),
#                                by default USA, China and GLA in turn as gen-armies.py gives them their units
#   SERVER_ORDERS=1              the server gives the attack-moves of every army (attackMove of the scenario, ATTACK and
#                                EVERY seconds of game, on exact logic frames), the test clients only play: with
#                                deterministic=1 every run fights the same battle (bench-server)
#   BOTS=<n>                     the last n slots are computer players (hard) instead of test clients: the server
#                                orders their armies (attackMove ATTACK_BOTS of the scenario, "15 20" by default)
#   LOGIC_FPS=<n>                the logic frames a second of the server (logicFramesPerSecond=), its default (30) if unset
#   RING=<map name>              the armies packed in a ring around the middle of the starts of that map, in contact from
#                                the first second (gen-armies.py --ring; DENSE, INNER, RESERVE and RESERVE_FROM give its
#                                --dense, --inner, --reserve and --reserve-from);
#                                MAP and MAP_SIZE name the same map for the game ("maps/destruction station", 208786)
#   GAME_SECONDS=<n>             run until that many seconds of game instead of the seconds of battle on the clock, and
#                                measure the window from FIGHT_FROM (60) seconds of game to its end: the wall time, the
#                                CPU of the server and the load of the machine before and after, into bench.env
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
BASE="$HOME/commanders-host/battle"
PLAYERS="${1:-8}"
UNITS="${2:-500}"
SECONDS_OF_BATTLE="${3:-180}"
GAME="${GAME:-$(readlink -f "$HOME/commanders-host/zh")}"
BUILD="$HOME/src/commanders-battle/build/linux-server-x86_64"
SERVER="${SERVER:-$BUILD/commanders-server}"
CLIENTS="${CLIENTS:-$BUILD/fake-clients}"
CPUS_SERVER="${CPUS_SERVER:-18-21}"
CPUS_CLIENTS="${CPUS_CLIENTS:-16-17}"
ATTACK="${ATTACK:-5}"
FORWARD="${FORWARD:-900}"
EVERY="${EVERY:-30}"
PORT="${PORT:-8600}"
WORKERS="${WORKERS:-3}"
PATCH="${PATCH-$HOME/commanders-host/main/patch}"
MAP="${MAP:-maps/twilight flame}"
MAP_SIZE="${MAP_SIZE:-400412}"

case "$PLAYERS" in 2|3|4|5|6|7|8) ;; *) echo "players: 2 to 8" >&2; exit 2 ;; esac
if [ -z "${STARTS:-}" ]; then
	if [ "$PLAYERS" = 4 ]; then STARTS=0,2,4,6; else STARTS=$(seq 0 $((PLAYERS - 1)) | paste -sd, -); fi
fi
IFS=, read -r -a START_LIST <<< "$STARTS"
for f in "$SERVER" "$CLIENTS"; do [ -x "$f" ] || { echo "no $f" >&2; exit 1; }; done

# The build host may be a desktop too: no heavy test while a game of Steam runs.
# The brackets keep the pattern from matching the command line of another pgrep with it, as of a battle.sh started at the same time.
if [ -z "${FORCE:-}" ] && pgrep -f "[S]teamLaunch AppId|[s]team_app_[0-9]" > /dev/null; then
	echo "a Steam game runs on this machine. Not now (FORCE=1 to run anyway)." >&2
	exit 3
fi

STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="${OUT:-$BASE/runs/$STAMP-${PLAYERS}x$UNITS}"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd -P)"
CFG="$OUT/server.cfg"

# The players: USA, China and GLA in turn (player templates 2, 3, 4), as gen-armies.py gives them their units.
IFS=, read -r -a FACTION_LIST <<< "${FACTIONS:-}"
faction() { echo "${FACTION_LIST[$1]:-$((2 + $1 % 3))}"; }
BOTS="${BOTS:-0}"
HUMANS=$((PLAYERS - BOTS))
[ "$HUMANS" -ge 1 ] || { echo "BOTS leaves no slot for a test client" >&2; exit 2; }
SLOTS=""
TOKENS=()
for ((i = 0; i < PLAYERS; i++)); do
	if [ "$i" -lt "$HUMANS" ]; then
		TOKENS+=("$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n' | tr a-f A-F)")
		SLOTS+="${SLOTS:+:}HBattle$i,0,8088,TT,$i,$(faction $i),${START_LIST[$i]},-1,1"
	else
		SLOTS+="${SLOTS:+:}CH,$i,$(faction $i),${START_LIST[$i]},-1"
	fi
done
GEN_FLAGS=()
[ -n "${MIXED:-}" ] && GEN_FLAGS+=(--mixed)
[ -n "${RING:-}" ] && GEN_FLAGS+=(--ring "$RING" --starts "$STARTS" --dense "${DENSE:-1}" --inner "${INNER:-150}" \
	--reserve "${RESERVE:-0}" --reserve-from "${RESERVE_FROM:-1500}")
if [ -n "${SERVER_ORDERS:-}" ]; then
	GEN_FLAGS+=(--attack "$ATTACK" --every "$EVERY")
elif [ "$BOTS" -gt 0 ]; then
	read -r BOT_ATTACK BOT_EVERY <<< "${ATTACK_BOTS:-15 20}"
	GEN_FLAGS+=(--attack "$BOT_ATTACK" --every "$BOT_EVERY" --attack-slots "$(seq "$HUMANS" $((PLAYERS - 1)) | paste -sd, -)")
fi
python3 -I "$HERE/gen-armies.py" "$PLAYERS" "$UNITS" --forward "$FORWARD" ${GEN_FLAGS[@]+"${GEN_FLAGS[@]}"} > "$OUT/scenario.txt" || exit 1
{
	echo "# The battle test: $PLAYERS players with $UNITS units each, $(date)"
	echo "port=$PORT"
	echo "bindAddress=127.0.0.1"
	echo "gameOptions=US=0;M=00$MAP;MC=0;MS=$MAP_SIZE;SD=${SEED:-$RANDOM$RANDOM};C=100;SR=0;SC=10000;O=N;S=$SLOTS"
	for ((i = 0; i < HUMANS; i++)); do echo "slot$i=${TOKENS[$i]}"; done
	echo "waitForPlayersSeconds=60"
	echo "rejoinWindowSeconds=10"
	echo "workerThreads=$WORKERS"
	[ -n "${LOGIC_FPS:-}" ] && echo "logicFramesPerSecond=$LOGIC_FPS"
	echo "statusFile=$OUT/server.status.json"
	echo "scenario=$OUT/scenario.txt"
	[ -n "${EXTRA:-}" ] && tr ';' '\n' <<< "$EXTRA"
} > "$CFG"
{
	echo "server $SERVER on cores $CPUS_SERVER, clients on $CPUS_CLIENTS"
	echo "$(nproc) cores, load $(cut -d' ' -f1-3 /proc/loadavg)"
	nvidia-smi --query-gpu=utilization.gpu,memory.used --format=csv,noheader 2>/dev/null | sed 's/^/gpu /'
} > "$OUT/machine.txt"

# The load of the machine over 2 s: the busy share of the cores of the server, of the clients, of a game node of the
# live games on the same host and of all.
load_sample() { # <label>
	python3 -I - "$CPUS_SERVER" "$CPUS_CLIENTS" "$1" <<'LOAD_EOF'
import sys, time
def cores(text):
    out = set()
    for part in text.split(','):
        a, _, b = part.partition('-')
        out.update(range(int(a), int(b or a) + 1))
    return out
def read():
    times = {}
    for line in open('/proc/stat'):
        if line.startswith('cpu') and line[3].isdigit():
            f = line.split()
            values = [int(v) for v in f[1:]]
            times[int(f[0][3:])] = (values[3] + values[4], sum(values))
    return times
first = read(); time.sleep(2); second = read()
def busy(group):
    idle = sum(second[c][0] - first[c][0] for c in group if c in first)
    total = sum(second[c][1] - first[c][1] for c in group if c in first)
    return 100.0 * (1 - idle / total) if total else 0.0
groups = [('server', cores(sys.argv[1])), ('clients', cores(sys.argv[2])), ('node_vm', cores('8-15,22-27')), ('all', set(first))]
print('LOAD_%s="%s load %s"' % (sys.argv[3].upper(), ' '.join('%s %.0f%%' % (n, busy(g)) for n, g in groups), open('/proc/loadavg').read().split()[0]))
LOAD_EOF
	# The VM of the live game node, as TESTING.md asks next to every number.
	echo "VM_$(echo "$1" | tr a-z A-Z)=\"$(podman stats --no-stream --format '{{.CPUPerc}} CPU, {{.MemUsage}}' commanders-vm 2>/dev/null | head -1)\""
}
# The CPU of a process in seconds: user and system.
cpu_seconds() { awk -v tck="$(getconf CLK_TCK)" '{ print ($14 + $15) / tck }' "/proc/$1/stat" 2>/dev/null || echo 0; }
[ -n "${GAME_SECONDS:-}" ] && load_sample start > "$OUT/bench.env"

SERVER_PID=""
CLIENTS_PID=""
cleanup() {
	[ -n "$CLIENTS_PID" ] && kill "$CLIENTS_PID" 2>/dev/null
	if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
		# The players left: the server ends the game a few seconds later by itself.
		for _ in $(seq 20); do kill -0 "$SERVER_PID" 2>/dev/null || break; sleep 1; done
		kill "$SERVER_PID" 2>/dev/null
	fi
}
trap cleanup EXIT INT TERM

MOD=()
[ -n "$PATCH" ] && [ -d "$PATCH" ] && MOD=(-mod "$PATCH")
echo "$PLAYERS players x $UNITS units at starts $STARTS, $SECONDS_OF_BATTLE s of battle; the run in $OUT"
(cd "$GAME" && exec taskset -c "$CPUS_SERVER" "$SERVER" -setCwd "$GAME" ${MOD[@]+"${MOD[@]}"} -authoritativeServer "$CFG") \
	> "$OUT/server.stdout.txt" 2>&1 &
SERVER_PID=$!

LOG="$CFG.log"
wait_for() { # <pattern> <seconds>
	for _ in $(seq "$2"); do
		grep -q "$1" "$LOG" 2>/dev/null && return 0
		kill -0 "$SERVER_PID" 2>/dev/null || { echo "the server stopped, see $LOG and $OUT/server.stdout.txt" >&2; return 1; }
		sleep 1
	done
	echo "no \"$1\" in $LOG after $2 s" >&2
	return 1
}
wait_for "listening on UDP port" 120 || exit 1
CHECKSUM="$(sed -n 's/.*the data of the game have the checksum \([0-9A-Fa-f]*\).*/\1/p' "$LOG" | head -1)"
# The logic rate of the server: it says it from protocol 15 on; before, its snapshots every N frames, M a second.
RATE="$(sed -n 's/.*the game logic steps \([0-9]*\) frames a second.*/\1/p' "$LOG" | head -1)"
[ -n "$RATE" ] || RATE="$(sed -n 's/.*snapshots every \([0-9]*\) frames, \([0-9]*\) a second.*/\1 \2/p' "$LOG" | head -1 | awk '{ print $1 * $2 }')"
RATE="${RATE:-60}"
# Test clients that can count the seconds of their orders in frames of the game do so.
ORDERS=(--attack "$ATTACK" --every "$EVERY")
"$CLIENTS" 2>&1 | grep -q -- --frames-per-second && ORDERS+=(--frames-per-second "$RATE")
# The orders of the server instead: the clients only play.
[ -n "${SERVER_ORDERS:-}" ] && ORDERS=()
taskset -c "$CPUS_CLIENTS" "$CLIENTS" --data "${CHECKSUM:-0}" ${ORDERS[@]+"${ORDERS[@]}"} \
	127.0.0.1 "$PORT" 7200 "${TOKENS[@]}" > "$OUT/clients.txt" 2>&1 &
CLIENTS_PID=$!
CLIENTS_WALL="$(date +%s.%N)"
wait_for "started from the scenario" 180 || exit 1
if [ -n "${GAME_SECONDS:-}" ]; then
	# The logic frame of the status, which the server writes every second.
	logic_frame() { sed -n 's/.*"logicFrame":\([0-9]*\).*/\1/p' "$OUT/server.status.json" 2>/dev/null | head -1; }
	FIGHT_FROM="${FIGHT_FROM:-60}"
	echo "the armies stand; measuring from $FIGHT_FROM to $GAME_SECONDS s of game at $RATE frames a second"
	START_WALL="" START_CPU=""
	DEADLINE=$(( $(date +%s) + ${MAX_WALL:-1800} ))
	while [ "$(date +%s)" -lt "$DEADLINE" ] && kill -0 "$SERVER_PID" 2>/dev/null; do
		FRAME="$(logic_frame)"
		FRAME="${FRAME:-0}"
		if [ -z "$START_WALL" ] && [ "$FRAME" -ge $((FIGHT_FROM * RATE)) ]; then
			START_WALL="$(date +%s.%N)" START_CPU="$(cpu_seconds "$SERVER_PID")" START_FRAME="$FRAME"
		fi
		[ "$FRAME" -ge $((GAME_SECONDS * RATE)) ] && break
		sleep 0.5
	done
	END_WALL="$(date +%s.%N)" END_CPU="$(cpu_seconds "$SERVER_PID")" END_FRAME="$(logic_frame)"
	load_sample end >> "$OUT/bench.env"
	{
		echo "RATE=$RATE FIGHT_FROM=$FIGHT_FROM GAME_SECONDS=$GAME_SECONDS CPUS_SERVER=$CPUS_SERVER CPUS_CLIENTS=$CPUS_CLIENTS"
		echo "START_WALL=$START_WALL START_CPU=$START_CPU START_FRAME=${START_FRAME:-0} END_WALL=$END_WALL END_CPU=$END_CPU END_FRAME=$END_FRAME CLIENTS_WALL=$CLIENTS_WALL"
	} >> "$OUT/bench.env"
else
	echo "the armies stand, the battle runs for $SECONDS_OF_BATTLE s"
	sleep "$SECONDS_OF_BATTLE"
fi
# The clients leave the game, and the server ends it.
kill -INT "$CLIENTS_PID" 2>/dev/null
wait "$CLIENTS_PID" 2>/dev/null
CLIENTS_PID=""
cleanup
SERVER_PID=""
python3 -I "$HERE/report.py" "$OUT" > "$OUT/report.txt"
cat "$OUT/report.txt"
