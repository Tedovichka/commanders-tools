#!/usr/bin/env bash
# Zero Hour Reforged (the mod zh-reforged of a kit, its game/mods/zh-reforged) on the kit's game server:
# - the check of its data (-checkINI): nothing that stops the game, no block, field, file or name that the engine has not;
# - the twelve generals as computer players of rank 10 (the scenario of each: a Command Center, two builders, the rank), two
#   games of six for 54000 logic frames, each twice at once: the same CRCs in both runs, a side that wins, no line of an
#   error, the data checksum of the kit's mod.json, and every general ends with rank 10 and one talent of each pair;
# - one of the games saved at frame 6000 and loaded: the world of the save, and the same CRCs after it.
#   zh-reforged.sh <kit folder> <out folder>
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
	python3 -I "$HERE/../lib/result.py" "$OUT" zh-reforged 0 "$(python3 -c "import time; print(round(time.time() - $T0, 1))")" ${args[@]+"${args[@]}"}
	exit 0
}
MOD="${MOD:-$KIT/game/mods/zh-reforged}"
if [ ! -f "$MOD/mod.ini" ]; then
	N+=("the kit has no mod zh-reforged (game/mods/zh-reforged)")
	finish
fi
WANT="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1])).get("dataChecksum", ""))' "$MOD/mod.json" 2>/dev/null)"
rm -rf "$OUT/zh"
zh_view "$OUT/zh"
free_udp() { python3 -I -c 'import socket; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'; }

# The generals by their number in PlayerTemplate.ini: the prefix of their objects and their side.
GENERALS=(- - :America :China :GLA SupW_:America Lazr_:America AirF_:America Tank_:China Infa_:China Nuke_:China Chem_:GLA Demo_:GLA Slth_:GLA)

# game <run> <map> <generals> <extra config lines...>
game() {
	local run="$OUT/$1" map="$2" generals="$3" slots="HObserver,0,8088,TT,-1,1,-1,-1,1" n=1 g pre side builder
	shift 3
	mkdir -p "$run/data"
	for g in $generals; do
		pre="${GENERALS[$g]%%:*}"; side="${GENERALS[$g]##*:}"
		case "$side" in GLA) builder=InfantryWorker ;; *) builder=VehicleDozer ;; esac
		slots="$slots:CH,$n,$g,$((n - 1)),-1"
		printf 'slot %d\nmoney 100000\nrank 10\norigin start\n' "$n"
		printf 'object %s%sCommandCenter 0 0 0 0 1 0 -1 %d 0 -\n' "$pre" "$side" $((n * 10))
		printf 'object %s%s%s 80 40 0 0 1 0 -1 %d 0 -\n' "$pre" "$side" "$builder" $((n * 10 + 1))
		printf 'object %s%s%s 80 -40 0 0 1 0 -1 %d 0 -\n' "$pre" "$side" "$builder" $((n * 10 + 2))
		n=$((n + 1))
	done > "$run/scenario.txt"
	while [ $n -lt 32 ]; do slots="$slots:X"; n=$((n + 1)); done
	cat > "$run/server.cfg" <<EOF
port=$(free_udp)
gameOptions=US=0;M=00maps/$map;MC=0;MS=0;SD=1386894552;C=100;SR=0;SC=10000;O=N;S=$slots;
slot0=D840101942E5AE3B
waitForPlayersSeconds=1
statusFile=$run/server.status.json
testFrames=$FRAMES
testSpeed=0
deterministic=1
motionTracks=0
groupSpots=point
pathFollow=exact
pathSearch=classic
projectilePairs=friends-pass
EOF
	printf '%s\n' "$@" >> "$run/server.cfg"
	server "$run"
	grep -aoE '(crc|views) of logic frame [0-9]+: [0-9a-f]+' "$run/server.cfg.log" > "$run/crcs.txt" 2>/dev/null || true
}
server() {
	local run="$1"; shift
	(cd "$OUT/zh" && guard env COMMANDERS_SERVER_DATA="$run/data" nice -n "$NICE" taskset -c "$CPUS" timeout 600 "$KIT/game/commanders-server" \
		-setCwd "$OUT/zh" -mod "$MOD" "$@" -authoritativeServer "$run/server.cfg") > "$run/stdout.txt" 2>&1
	echo $? > "$run/exit.txt"
}

# The check of the data beside the games.
check() {
	mkdir -p "$OUT/check/data"
	cat > "$OUT/check/server.cfg" <<EOF
port=$(free_udp)
gameOptions=US=0;M=00maps/tournament desert;MC=0;MS=0;SD=1;C=100;SR=0;SC=10000;O=N;S=HObserver,0,8088,TT,-1,1,-1,-1,1:CH,1,2,0,-1:CH,2,3,1,-1$(printf ':X%.0s' $(seq 29));
slot0=D840101942E5AE3B
waitForPlayersSeconds=1
testFrames=300
EOF
	server "$OUT/check" -checkINI
}
SCENARIO=(scenarioSlot=1)
FRAMES="${FRAMES:-54000}"
rm -rf "$OUT"/one-a "$OUT"/one-b "$OUT"/two-a "$OUT"/two-b "$OUT"/loaded "$OUT"/check
check &
for r in a b; do
	game "one-$r" "death valley" "2 3 4 5 6 7" "scenario=$OUT/one-$r/scenario.txt" "${SCENARIO[@]}" $([ $r = b ] && echo saveAtFrame=6000) autosaveSeconds=0 &
	game "two-$r" "whiteout" "8 9 10 11 12 13" "scenario=$OUT/two-$r/scenario.txt" "${SCENARIO[@]}" autosaveSeconds=0 &
done
wait

DONE="$(grep -a '^INI check: done:' "$OUT/check/stdout.txt" | tail -1)"
count() { sed -n "s/.*[ ,]$1 \([0-9]*\).*/\1/p" <<< "$DONE"; }
if [ -z "$DONE" ]; then
	F+=("the check of the data ended without its last line, exit $(cat "$OUT/check/exit.txt"): $(tail -2 "$OUT/check/stdout.txt" | tr '\n' ' ' | cut -c1-300)")
else
	N+=("data: ${DONE#INI check: done: }")
	[ "$(cat "$OUT/check/exit.txt")" = 0 ] || F+=("the check of the data exits $(cat "$OUT/check/exit.txt"): something stops the game")
	for kind in ERROR UNKNOWN-BLOCK MISSING-FILE MISSING UNKNOWN-FIELD DUPLICATE; do
		[ "$(count "$kind")" = 0 ] || F+=("$kind $(count "$kind") in the check of the data: $(grep -a "^INI check: $kind " "$OUT/check/stdout.txt" | head -2 | tr '\n' ' ' | cut -c1-300)")
	done
fi

for g in one two; do
	LOG="$OUT/$g-a/server.cfg.log"
	if ! grep -aq 'game ended' "$LOG" 2>/dev/null; then
		F+=("the game $g did not end, exit $(cat "$OUT/$g-a/exit.txt"): $(tail -2 "$OUT/$g-a/stdout.txt" | tr '\n' ' ' | cut -c1-300)")
		continue
	fi
	GOT="$(grep -ao 'the data of the game have the checksum [0-9A-F]*' "$LOG" | head -1 | awk '{print $NF}')"
	[ -z "$WANT" ] || [ "$GOT" = "$WANT" ] || F+=("the data checksum of the game $g is $GOT, the kit's mod.json says $WANT")
	cmp -s "$OUT/$g-a/crcs.txt" "$OUT/$g-b/crcs.txt" || F+=("the two runs of the game $g differ: $(diff "$OUT/$g-a/crcs.txt" "$OUT/$g-b/crcs.txt" | grep '^[<>]' | head -2 | tr '\n' ' ')")
	WON="$(grep -a 'game result:' "$LOG" | grep -a 'game over' | head -1)"
	[ -n "$WON" ] || F+=("no side won the game $g in $FRAMES logic frames")
	ERRS="$(grep -aciE 'error|assert|crash' "$LOG")"
	[ "$ERRS" = 0 ] || F+=("$ERRS lines of an error in the log of the game $g: $(grep -aiE 'error|assert|crash' "$LOG" | head -2 | tr '\n' ' ' | cut -c1-300)")
	# Each general: rank 10, and one card of each of the five pairs.
	PLAYERS=0
	while read -r line; do
		PLAYERS=$((PLAYERS + 1))
		for rank in 6 7 8 9 10; do
			[ "$(grep -oE "SCIENCE_[A-Za-z]*Talent$rank[AB]( |$)" <<< "$line" | wc -l)" = 1 ] || F+=("${line%%: *} has not one talent of rank $rank: $(cut -c1-300 <<< "$line")")
		done
		[[ "$line" == *": rank 10, "* ]] || F+=("$(cut -d, -f1-3 <<< "$line"): not rank 10")
	done < <(grep -aoE 'player [0-9]+, Faction.*' "$LOG")
	[ "$PLAYERS" = 6 ] || F+=("$PLAYERS players of the game $g in its last lines, not 6")
	N+=("game $g: $(grep -c '^crc of logic frame' "$OUT/$g-a/crcs.txt") CRCs, last $(grep '^crc' "$OUT/$g-a/crcs.txt" | tail -1), checksum $GOT; ${WON#*game result: }")
done

# The save of frame 6000.
SAVE="$(ls "$OUT"/one-b/saves/save-6000.sav 2>/dev/null)"
if [ -z "$SAVE" ]; then
	F+=("the game one wrote no save of frame 6000")
else
	game loaded "death valley" "2 3 4 5 6 7" "loadGame=$SAVE" autosaveSeconds=0
	LOADED="$(grep -aoE 'crc of the loaded game at logic frame [0-9]+: [0-9a-f]+' "$OUT/loaded/server.cfg.log" | head -1)"
	FRAME="$(sed -E 's/.*frame ([0-9]+):.*/\1/' <<< "$LOADED")"
	if [ -z "$LOADED" ]; then
		F+=("the save did not load: $(grep -aE 'cannot|could not' "$OUT/loaded/server.cfg.log" | head -2 | tr '\n' ' ')")
	else
		[ "$(awk '{print $NF}' <<< "$LOADED")" = "$(grep "^crc of logic frame $FRAME:" "$OUT/one-a/crcs.txt" | awk '{print $NF}')" ] \
			|| F+=("the loaded world of frame $FRAME is not the game's: $LOADED")
		awk -v f="$FRAME" '{ n = $5; sub(":", "", n); if (n + 0 > f + 0) print }' "$OUT/one-a/crcs.txt" > "$OUT/loaded/expected.txt"
		if cmp -s "$OUT/loaded/expected.txt" "$OUT/loaded/crcs.txt"; then
			N+=("saved and loaded at frame $FRAME: the $(wc -l < "$OUT/loaded/crcs.txt" | tr -d ' ') CRCs and views after it are the game's")
		else
			F+=("the loaded game went otherwise: $(diff "$OUT/loaded/expected.txt" "$OUT/loaded/crcs.txt" | grep '^[<>]' | head -2 | tr '\n' ' ')")
		fi
	fi
fi
finish
