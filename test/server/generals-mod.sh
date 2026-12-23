#!/usr/bin/env bash
# C&C Generals on the Zero Hour engine (the mod generals of a kit, its game/mods/generals) on the kit's game server:
# - the check of its data (-checkINI): nothing that stops the game, no file of edits missing, no edit that finds nothing,
#   Generals' AI scripts read (LOOSE 2), and no more fields skipped than the 4 that DIFFERENCES.md of the mod names;
# - a game of computer players of Generals, America against GLA on Tournament Desert, twice at once to a winner or
#   108000 logic frames: the same CRCs in both runs, a side that wins, no line of an error, the data checksum of the
#   kit's mod.json.
#   generals-mod.sh <kit folder> <out folder>
# A kit without the mod passes with a note. Functional, on CPUS at nice NICE, through a view of the game folder.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
KIT="$(readlink -f "$1")"; OUT="$(mkdir -p "$2" && readlink -f "$2")"
T0=$(date +%s.%N)
F=()
N=()
finish() {
	rm -rf "$OUT/zh"
	local args=()
	for f in "${F[@]}"; do args+=(--finding "$f"); done
	for n in "${N[@]}"; do args+=(--note "$n"); done
	python3 -I "$HERE/../lib/result.py" "$OUT" generals-mod 0 "$(python3 -c "import time; print(round(time.time() - $T0, 1))")" ${args[@]+"${args[@]}"}
	exit 0
}
MOD="$KIT/game/mods/generals"
if [ ! -f "$MOD/mod.ini" ]; then
	N+=("the kit has no mod generals (game/mods/generals)")
	finish
fi
WANT="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1])).get("dataChecksum", ""))' "$MOD/mod.json" 2>/dev/null)"
rm -rf "$OUT/zh"
zh_view "$OUT/zh"
free_udp() { python3 -I -c 'import socket; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'; }
# The settings of a game node (node.env), which a game of the mod runs with.
NODE_SETTINGS=$'groupSpots=point\npathFollow=exact\npathSearch=classic\nprojectilePairs=friends-pass'

# The config of a game of computer players: an observer in slot 0 that never comes, then America (2) and GLA (4) hard.
config() {
	local run="$1" frames="$2" slots="HObserver,0,8088,TT,-1,1,-1,-1,1:CH,1,2,0,-1:CH,2,4,1,-1" n=3
	while [ $n -lt 32 ]; do slots="$slots:X"; n=$((n + 1)); done
	cat <<EOF
port=$(free_udp)
gameOptions=US=0;M=00maps/tournament desert;MC=0;MS=0;SD=1386894552;C=100;SR=0;SC=10000;O=N;S=$slots;
slot0=D840101942E5AE3B
waitForPlayersSeconds=1
statusFile=$run/server.status.json
testFrames=$frames
testSpeed=0
deterministic=1
$NODE_SETTINGS
EOF
}
server() {
	local run="$1"; shift
	(cd "$OUT/zh" && guard env COMMANDERS_SERVER_DATA="$run/data" nice -n "$NICE" taskset -c "$CPUS" timeout 900 "$KIT/game/commanders-server" \
		-setCwd "$OUT/zh" -mod "$MOD" "$@" -authoritativeServer "$run/server.cfg") > "$run/stdout.txt" 2>&1
	echo $? > "$run/exit.txt"
}

# The check of the data.
mkdir -p "$OUT/check/data"
config "$OUT/check" 3000 > "$OUT/check/server.cfg"
server "$OUT/check" -checkINI
DONE="$(grep -a '^INI check: done:' "$OUT/check/stdout.txt" | tail -1)"
count() { sed -n "s/.*[ ,]$1 \([0-9]*\).*/\1/p" <<< "$DONE"; }
if [ -z "$DONE" ]; then
	F+=("the check of the data ended without its last line, exit $(cat "$OUT/check/exit.txt"): $(tail -2 "$OUT/check/stdout.txt" | tr '\n' ' ' | cut -c1-300)")
else
	N+=("data: ${DONE#INI check: done: }")
	[ "$(cat "$OUT/check/exit.txt")" = 0 ] || F+=("the check of the data exits $(cat "$OUT/check/exit.txt"): something stops the game")
	for kind in ERROR UNKNOWN-BLOCK MISSING-FILE MISSING UNUSED-EDIT; do
		[ "$(count "$kind")" = 0 ] || F+=("$kind $(count "$kind") in the check of the data: $(grep -a "^INI check: $kind " "$OUT/check/stdout.txt" | head -2 | tr '\n' ' ' | cut -c1-300)")
	done
	[ "$(count LOOSE)" = 2 ] || F+=("LOOSE $(count LOOSE), not 2: Generals' AI scripts are not read from its folder")
	[ "${WANT_FIELDS:-4}" -ge "$(count UNKNOWN-FIELD)" ] || F+=("UNKNOWN-FIELD $(count UNKNOWN-FIELD), more than the ${WANT_FIELDS:-4} skipped on purpose: $(grep -a '^INI check: UNKNOWN-FIELD ' "$OUT/check/stdout.txt" | head -3 | tr '\n' ' ' | cut -c1-400)")
fi

# The game, twice at once.
for r in a b; do
	mkdir -p "$OUT/$r/data"
	config "$OUT/$r" "${FRAMES:-108000}" > "$OUT/$r/server.cfg"
	server "$OUT/$r" &
done
wait
for r in a b; do
	grep -aoE '(crc|views) of logic frame [0-9]+: [0-9a-f]+' "$OUT/$r/server.cfg.log" > "$OUT/$r/crcs.txt" 2>/dev/null || true
done
LOG="$OUT/a/server.cfg.log"
if [ ! -s "$LOG" ]; then
	F+=("the game wrote no log, exit $(cat "$OUT/a/exit.txt"): $(tail -2 "$OUT/a/stdout.txt" | tr '\n' ' ' | cut -c1-300)")
	finish
fi
GOT="$(grep -ao 'the data of the game have the checksum [0-9A-F]*' "$LOG" | head -1 | awk '{print $NF}')"
[ -z "$WANT" ] || [ "$GOT" = "$WANT" ] || F+=("the data checksum of the game is $GOT, the kit's mod.json says $WANT")
cmp -s "$OUT/a/crcs.txt" "$OUT/b/crcs.txt" || F+=("the two runs differ: $(diff "$OUT/a/crcs.txt" "$OUT/b/crcs.txt" | grep '^[<>]' | head -2 | tr '\n' ' ')")
WON="$(grep -a 'game result:' "$LOG" | grep -a 'game over' | head -1)"
FRAME="$(awk '/logic frame [0-9]+, /{match($0, /logic frame [0-9]+/); f = substr($0, RSTART + 12, RLENGTH - 12)} /game result:.*game over/{print f; exit}' "$LOG")"
if [ -z "$WON" ]; then
	F+=("no side won in ${FRAMES:-108000} logic frames")
else
	N+=("a side won after logic frame $FRAME: ${WON#*game result: }")
fi
ERRS="$(grep -aciE 'error|assert|crash' "$LOG")"
[ "$ERRS" = 0 ] || F+=("$ERRS lines of an error in the game's log: $(grep -aiE 'error|assert|crash' "$LOG" | head -2 | tr '\n' ' ' | cut -c1-300)")
N+=("game: $(grep -c '^crc of logic frame' "$OUT/a/crcs.txt") CRCs, last $(grep '^crc' "$OUT/a/crcs.txt" | tail -1), checksum $GOT; $(grep -a 'game ended' "$LOG" | tail -1 | sed 's/^\[[^]]*\] //')")
finish
