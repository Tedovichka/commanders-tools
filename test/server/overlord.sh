#!/usr/bin/env bash
# The client keeps its world right while Overlords with something on top die: two armies of them, with battle bunkers full of
# tank hunters, gattling cannons and propaganda towers, fight on the kit's game server before a client without a display
# (commanders-server -headless -authoritativeClient). What a tank carries goes at once when it dies, the tank some frames
# later: the client kept the deleted rider on the list of the tank and crashed in the first minute (reports of 30 December
# 2026). Two battles at once, of 60 s. Pass: the clients live to the end, the worlds match the server's (no SYNC line), and
# at least 10 tanks of the player died.
#   overlord.sh <kit folder> <out folder>     [OVERLORD_SECONDS, 60]
# ENGINE: another commanders-server than the kit's, as one with AddressSanitizer (its findings are findings here).
# Functional, no GPU, on CPUS at nice NICE, through a view of the game folder.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
KIT="$(readlink -f "$1")"; OUT="$(mkdir -p "$2" && readlink -f "$2")"
ENGINE="${ENGINE:-$KIT/game/commanders-server}"; SECS="${OVERLORD_SECONDS:-60}"
T0=$(date +%s.%N)
F=()
N=()
rm -rf "$OUT/zh" "$OUT"/few "$OUT"/many
zh_view "$OUT/zh"
free_udp() { python3 -I -c 'import socket; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'; }
TOKEN=D840101942E5AE3B

# The armies of the slots 0 and 1, <tanks> each, 400 apart at the middle of the map.
scenario() {
	python3 -I - "$1" <<'P'
import sys
number = 1
def put(what, x, y, health, container, upgrades):
    global number
    print(f'object {what} {x:.0f} {y:.0f} 0 0 {health} 0 -1 {number} {container} {upgrades}')
    number += 1
    return number - 1
for slot in (0, 1):
    print(f'slot {slot}\nmoney 10000\norigin start')
    put('ChinaCommandCenter', -60, 0, 1, 0, '-')
    for tank in range(int(sys.argv[1])):
        x, y = 560 - tank // 8 * 45, (tank % 8 - 3.5) * 45
        top = ('BattleBunker', 'BattleBunker', 'GattlingCannon', 'PropagandaTower')[tank % 4]
        carrier = put('ChinaTankOverlord', x, y, 0.5, 0, 'Upgrade_ChinaOverlord' + top)
        if top == 'BattleBunker':
            for _ in range(4):
                put('ChinaInfantryTankHunter', x, y, 1, carrier, '-')
    print('attackMove 2 10')
P
}

battle() {
	local run="$OUT/$1" port options
	mkdir -p "$run"
	scenario "$2" > "$run/scenario.txt"
	port="$(free_udp)"
	options="US=0;M=00maps/tournament desert;MC=0;MS=0;SD=$3;C=100;SR=0;SC=10000;O=N;S=HAlice,0,8088,TT,0,3,0,0,1:CH,1,3,1,1$(printf ':X%.0s' $(seq 30));"
	cat > "$run/server.cfg" <<E
port=$port
bindAddress=127.0.0.1
gameOptions=$options
slot0=$TOKEN
waitForPlayersSeconds=60
statusFile=$run/server.status.json
scenario=$run/scenario.txt
scenarioSlot=0
autosaveSeconds=0
groupSpots=point
pathFollow=exact
pathSearch=classic
projectilePairs=friends-pass
E
	printf 'server=127.0.0.1:%s\ntoken=%s\nslot=0\ngameOptions=%s\nmaxFps=30\n' "$port" "$TOKEN" "$options" > "$run/client.cfg"
	engine server $((SECS + 20)) -authoritativeServer &
	sleep 1
	engine client "$SECS" -headless -authoritativeClient
	wait
}
# engine <server or client> <seconds> <arguments...>, in the folder of the battle
engine() {
	local who="$1" seconds="$2"; shift 2
	(cd "$OUT/zh" && guard env COMMANDERS_SERVER_DATA="$run/$who-data" nice -n "$NICE" taskset -c "$CPUS" timeout "$seconds" "$ENGINE" \
		-setCwd "$OUT/zh" "$@" "$run/$who.cfg") > "$run/$who.txt" 2>&1
	echo $? > "$run/$who.exit"
}
battle few 20 1386894552 &
battle many 32 271828182 &
wait

for g in few many; do
	LOG="$OUT/$g/client.cfg.log"
	RC="$(cat "$OUT/$g/client.exit")"
	FRAME="$(grep -ao 'frame [0-9]*, server frame' "$LOG" 2>/dev/null | tail -1 | grep -o '[0-9]*')"
	# 124: timeout ended it, which is how a battle ends here.
	[ "$RC" = 124 ] || F+=("the client of the battle $g ended by itself after frame ${FRAME:-0}, exit $RC: $(tail -1 "$OUT/$g/client.txt" | cut -c1-200)")
	[ "${FRAME:-0}" -ge $((SECS * 30 / 2)) ] || F+=("the client of the battle $g came to frame ${FRAME:-0} in $SECS s")
	SYNC="$(grep -ac 'SYNC' "$LOG" 2>/dev/null)"
	[ "${SYNC:-0}" = 0 ] || F+=("$SYNC times another world than the server's in the battle $g: $(grep -a 'SYNC' "$LOG" | head -1 | cut -c1-250)")
	LOST="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["players"][0]["unitsLost"])' "$OUT/$g/server.status.json" 2>/dev/null)"
	[ "${LOST:-0}" -ge 10 ] || F+=("only ${LOST:-0} units of the player died in the battle $g: the test shows nothing")
	for who in client server; do
		FOUND="$(grep -ac 'ERROR: AddressSanitizer' "$OUT/$g/$who.txt")"
		[ "$FOUND" = 0 ] || F+=("AddressSanitizer in the $who of the battle $g, $FOUND times: $(grep -a -A4 'ERROR: AddressSanitizer' "$OUT/$g/$who.txt" | head -5 | tr '\n' ' ' | cut -c1-400)")
	done
	N+=("$g: frame ${FRAME:-0}, ${LOST:-0} units of the player lost")
done
rm -rf "$OUT/zh"
args=()
for f in ${F[@]+"${F[@]}"}; do args+=(--finding "$f"); done
for n in "${N[@]}"; do args+=(--note "$n"); done
python3 -I "$HERE/../lib/result.py" "$OUT" overlord 0 "$(python3 -c "import time; print(round(time.time() - $T0, 1))")" "${args[@]}"
