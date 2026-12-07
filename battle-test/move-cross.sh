#!/usr/bin/env bash
# A test of moves through each other, on the build host: transports full of infantry let them out, then the transports drive
# one way and the infantry walk the other, through each other (for example 30 Troop
# Crawlers with infantry: the infantry get out, the crawlers drive one way and the infantry walk the other).
#   move-cross.sh <commanders-server> <fake-clients> <out dir>
# Environment:
#   TRANSPORT=ChinaVehicleTroopCrawler  INFANTRY=ChinaInfantryRedguard   the transport and its initial payload
#   COUNT=30                     transports, in rows of 6 across the way, 50 apart, from AT (900) towards the middle
#   TO_TRANSPORTS=1700 TO_INFANTRY=350   where each goes along the way from the start to the middle of the starts
#   EVACUATE=3 MOVE=10 WATCH_EVERY=5 WATCH_UNTIL=70   seconds of game after the scenario
#   EXTRA="key=value;..."        more lines of server.cfg (the live node's paths by default: classic, exact, point;
#                                add ;blockedCount=steady for the steady count of blocked frames, engine f120ef66d)
#   MOVE_TRANSPORTS=0            the transports stay: the infantry walk alone, the run to compare with
#   B_AT=<along the way>         two groups of vehicles instead, to see how vehicles pass each other:
#                                TRANSPORT is group A, from AT; INFANTRY is group B, COUNT_B (COUNT) of them in rows of 6
#                                from B_AT away from the start, facing it (B_ANGLE, radians, pi); nobody gets out.
#                                MOVE_B=0: group B stays where it is, for A to drive through it.
#   ROW=6 GAP=50 B_ROW=$ROW B_GAP=$GAP   units across the way in each row and the distance between units, of group A and
#                                group B (a Nuke Cannon is 64 long: GAP=80; infantry close together: B_GAP=20)
#   MAP, MAP_SIZE (Twilight Flame), PATCH (the Community Patch folder), GAME (the Zero Hour folder), PORT (8690)
# The run gets server.cfg, its log, the trace of every unit (moves.txt, moveTrace=) and the clients' output in <out dir>.
# The server needs the scenario lines evacuate and watch and moveTrace= (engine branch test/move-trace).
# The report: move-cross-report.py <out dir>; who blocks whom: move-cross-blockers.py <out dir>; the picture over the
# map: move-cross-picture.py.
# It runs the server and the clients on CPUS when run-slot.sh gives them, else on 0-7.
set -uo pipefail
SERVER="${1:?move-cross.sh <commanders-server> <fake-clients> <out dir>}"
CLIENTS="${2:?fake-clients}"
OUT="${3:?out dir}"
TRANSPORT="${TRANSPORT:-ChinaVehicleTroopCrawler}"
INFANTRY="${INFANTRY:-ChinaInfantryRedguard}"
COUNT="${COUNT:-30}"
AT="${AT:-900}"
ROW="${ROW:-6}"
GAP="${GAP:-50}"
TO_TRANSPORTS="${TO_TRANSPORTS:-1700}"
TO_INFANTRY="${TO_INFANTRY:-350}"
EVACUATE="${EVACUATE:-3}"
MOVE="${MOVE:-10}"
WATCH_EVERY="${WATCH_EVERY:-5}"
WATCH_UNTIL="${WATCH_UNTIL:-70}"
EXTRA="${EXTRA-pathSearch=classic;pathFollow=exact;groupSpots=point}"
MAP="${MAP:-maps/twilight flame}"
MAP_SIZE="${MAP_SIZE:-400412}"
GAME="${GAME:-$(readlink -f "$HOME/commanders-host/zh")}"
PATCH="${PATCH:-$(ls -d "$HOME"/commanders-host/test-kits/commanders-online-server-*/game/patch 2>/dev/null | tail -1)}"
PORT="${PORT:-8690}"
CPUS="${CPUS:-0-7}"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd -P)"
CFG="$OUT/server.cfg"

# The scenario: slot 0 has the transports, which take their infantry by themselves (InitialPayload) on their first frame.
{
	echo "slot 0"
	echo "origin start"
	# A command center at the start: a player without a structure is defeated, and its units with it.
	echo "object ChinaCommandCenter 0 0 0 0 1 0 -1 1000 0 -"
	for ((i = 0; i < COUNT; i++)); do
		x=$((AT + (i / ROW) * GAP))
		y=$(( (i % ROW) * GAP - (ROW - 1) * GAP / 2 ))
		echo "object $TRANSPORT $x $y 0 0 1 0 -1 $((i + 1)) 0 -"
	done
	if [ -n "${B_AT:-}" ]; then
		BR="${B_ROW:-$ROW}"
		BG="${B_GAP:-$GAP}"
		for ((i = 0; i < ${COUNT_B:-$COUNT}; i++)); do
			x=$((B_AT + (i / BR) * BG))
			y=$(( (i % BR) * BG - (BR - 1) * BG / 2 ))
			echo "object $INFANTRY $x $y 0 ${B_ANGLE:-3.14159} 1 0 -1 $((COUNT + i + 1)) 0 -"
		done
	else
		echo "evacuate $EVACUATE $TRANSPORT 5"
	fi
	# MOVE_TRANSPORTS=0: the transports stay where they let their infantry out, for the infantry alone.
	[ "${MOVE_TRANSPORTS:-1}" = 0 ] || echo "move $MOVE $TRANSPORT $TO_TRANSPORTS 0 $((WATCH_UNTIL - MOVE))"
	[ "${MOVE_B:-1}" = 0 ] || echo "move $MOVE $INFANTRY $TO_INFANTRY 0 $((WATCH_UNTIL - MOVE))"
	for ((s = MOVE; s <= WATCH_UNTIL; s += WATCH_EVERY)); do
		echo "watch $s $TRANSPORT $TO_TRANSPORTS 0"
		echo "watch $s $INFANTRY $TO_INFANTRY 0"
	done
} > "$OUT/scenario.txt"

TOKENS=()
SLOTS=""
for i in 0 1; do
	TOKENS+=("$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n' | tr a-f A-F)")
	# China (template 3) at starts 0 and 4 of Twilight Flame, far from each other.
	SLOTS+="${SLOTS:+:}HMoves$i,0,8088,TT,$i,3,$((i * 4)),-1,1"
done
{
	echo "# move-cross.sh: $COUNT $TRANSPORT let out their $INFANTRY, then go $TO_TRANSPORTS and $TO_INFANTRY, $(date)"
	echo "port=$PORT"
	echo "bindAddress=127.0.0.1"
	echo "gameOptions=US=0;M=00$MAP;MC=0;MS=$MAP_SIZE;SD=${SEED:-1386894552};C=100;SR=0;SC=10000;O=N;S=$SLOTS"
	echo "slot0=${TOKENS[0]}"
	echo "slot1=${TOKENS[1]}"
	echo "waitForPlayersSeconds=60"
	echo "statusFile=$OUT/server.status.json"
	echo "scenario=$OUT/scenario.txt"
	echo "deterministic=1"
	echo "overlapStats=1"
	echo "moveTrace=$OUT/moves.txt"
	echo "moveTraceEvery=15"
	[ -n "$EXTRA" ] && tr ';' '\n' <<< "$EXTRA"
} > "$CFG"

SERVER_PID=""
CLIENTS_PID=""
cleanup() {
	[ -n "$CLIENTS_PID" ] && kill "$CLIENTS_PID" 2>/dev/null
	[ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null
	sleep 1
	[ -n "$SERVER_PID" ] && kill -9 "$SERVER_PID" 2>/dev/null
	true
}
trap cleanup EXIT INT TERM
(cd "$GAME" && exec taskset -c "$CPUS" "$SERVER" -setCwd "$GAME" -mod "$PATCH" -authoritativeServer "$CFG") > "$OUT/server.stdout.txt" 2>&1 &
SERVER_PID=$!
LOG="$CFG.log"
wait_for() { # <pattern> <seconds>
	for _ in $(seq "$2"); do
		grep -q "$1" "$LOG" 2>/dev/null && return 0
		kill -0 "$SERVER_PID" 2>/dev/null || { echo "the server stopped, see $LOG" >&2; return 1; }
		sleep 1
	done
	echo "no \"$1\" in $LOG after $2 s" >&2
	return 1
}
wait_for "listening on UDP port" 120 || exit 1
CHECKSUM="$(sed -n 's/.*the data of the game have the checksum \([0-9A-Fa-f]*\).*/\1/p' "$LOG" | head -1)"
taskset -c "$CPUS" "$CLIENTS" --data "${CHECKSUM:-0}" 127.0.0.1 "$PORT" 7200 "${TOKENS[@]}" > "$OUT/clients.txt" 2>&1 &
CLIENTS_PID=$!
wait_for "started from the scenario" 180 || exit 1
# The report of the infantry's move (group B's) comes with the last watch; the transports' when only they move.
LAST="$INFANTRY"
[ "${MOVE_B:-1}" = 0 ] && LAST="$TRANSPORT"
wait_for "s after the order, [0-9]* of [0-9]* $LAST" $((WATCH_UNTIL * 3 + 60)) || exit 1
sleep 2
grep -E "started from the scenario|test of moves|vehicles that stand|stand in each other" "$LOG" | sed 's/^\[ *[0-9.]*\] //'
