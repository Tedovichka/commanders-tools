#!/usr/bin/env bash
# The test of retaliation ("Units fire back when attacked") with the game server of a kit, as
# tools/retaliation-test/run.sh has it, but its two games at once and shorter: on Twilight Flame the 16 idle Rangers of
# player A, at the middle of the starts, are shot at by the 4 BattleMasters of player B, which attack-move there 5 s
# after the start; with retaliation off the Rangers fire no shot, with it on they fire back (by 20 s of game: 71 shots
# in one run). The test clients (fake-clients of the same commit) play both players and send the setting of each.
#   retaliation.sh <kit folder> <out folder>     [RET_SECONDS of each game, 30]
# fake-clients: ~/commanders-host/bench/server/bin/<commit>/ (bench-server builds it), or the build of a synced
# tree of that commit. Pass: 0 shots off, some on. Functional, on CPUS at nice NICE, under the guard.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
KIT="$(readlink -f "$1")"; OUT="$(mkdir -p "$2" && readlink -f "$2")"
SECS="${RET_SECONDS:-30}"
MIDDLE="${MIDDLE:-785}"
T0=$(date +%s.%N)
eval "$(kit_info "$KIT")"
CLIENTS=""
# Also build-all's own build of the commit (a kit of GAME_COMMIT), as unify found.
for c in "$LT/bench/server/bin/${server:0:8}/fake-clients" "$HOME/buildroot/all/${server:0:8}/server/fake-clients" \
	"$HOME"/buildroot/game/*/build/linux-server-x86_64/fake-clients; do
	[ -x "$c" ] || continue
	case "$c" in
		"$LT/bench/server/bin/"* | "$HOME/buildroot/all/"*) CLIENTS="$c"; break ;;
		*) t="${c%/build/*}"; [[ "$(sed -n 's/^SOURCE_SHA=//p' "$t/.source" 2>/dev/null)" == "$server"* ]] && { CLIENTS="$c"; break; } ;;
	esac
done
if [ -z "$CLIENTS" ]; then
	echo "no fake-clients of ${server:0:8}" > "$OUT/clients-missing.txt"
	python3 -I "$HERE/../lib/result.py" "$OUT" retaliation 3 0 --finding "no fake-clients of commit ${server:0:8}: bench-server.sh on the editing machine builds them"
	exit 1
fi
rm -rf "$OUT/zh"
zh_view "$OUT/zh"
OPTS='US=0;M=00maps/twilight flame;MC=0;MS=400412;SD=661413176;C=100;SR=0;SC=10000;O=N;S=HRetaliate0,0,8088,TT,0,2,0,-1,1:HRetaliate1,0,8088,TT,1,3,1,-1,1'
TOKEN_A=5D2F8C41A7B3E906
TOKEN_B=9E61B0D4C3F2A857
free_udp() { python3 -I -c 'import socket; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'; }

scenario() {
	echo "# The test of retaliation: the Rangers of slot 0 at the middle of the starts, the tanks of slot 1 500 behind it"
	local slot row col id
	for slot in 0 1; do
		echo "slot $slot"; echo "origin start"; echo "money 10000"
		if [ $slot = 0 ]; then
			echo "object AmericaCommandCenter 0.0 0.0 0 0 1.000 0 -1.0 1 0 -"
			echo "object AmericaPowerPlant 250.0 0.0 0 0 1.000 0 -1.0 2 0 -"
			id=10
			for row in 0 1 2 3; do
				for col in 0 1 2 3; do
					echo "object AmericaInfantryRanger $(( MIDDLE - row * 15 )).0 $(( col * 15 - 22 )).0 0 0 1.000 0 -1.0 $id 0 -"
					id=$(( id + 1 ))
				done
			done
		else
			echo "attackMove 5"
			echo "object ChinaCommandCenter 0.0 0.0 0 0 1.000 0 -1.0 101 0 -"
			echo "object ChinaPowerPlant 250.0 0.0 0 0 1.000 0 -1.0 102 0 -"
			id=110
			for col in 0 1 2 3; do
				echo "object ChinaTankBattleMaster $(( MIDDLE - 500 )).0 $(( col * 30 - 45 )).0 0 0 1.000 0 -1.0 $id 0 -"
				id=$(( id + 1 ))
			done
		fi
	done
}

game() {
	local mode="$1" dir="$OUT/$1" port server
	mkdir -p "$dir"
	port=$(free_udp)
	scenario > "$dir/scenario.txt"
	cat > "$dir/server.cfg" <<CFG
port=$port
bindAddress=127.0.0.1
gameOptions=$OPTS
slot0=$TOKEN_A
slot1=$TOKEN_B
waitForPlayersSeconds=60
workerThreads=1
statusFile=$dir/server.status.json
scenario=$dir/scenario.txt
CFG
	(cd "$OUT/zh" && exec bwrap --dev-bind / / --ro-bind "$ZH" "$ZH" -- env COMMANDERS_SERVER_DATA="$dir" nice -n "$NICE" taskset -c "$CPUS" \
		"$KIT/game/commanders-server" -setCwd "$OUT/zh" -mod "$KIT/game/patch" -authoritativeServer "$dir/server.cfg") > "$dir/server.stdout.txt" 2>&1 &
	server=$!
	for _ in $(seq 240); do grep -q "listening on UDP port" "$dir/server.cfg.log" 2>/dev/null && break; sleep 0.25; done
	local checksum
	checksum=$(sed -n 's/.*the data of the game have the checksum \([0-9A-Fa-f]*\).*/\1/p' "$dir/server.cfg.log" | head -1)
	nice -n "$NICE" taskset -c "$CPUS" "$CLIENTS" --data "$checksum" --retaliation "$mode" 127.0.0.1 "$port" "$SECS" "$TOKEN_A" "$TOKEN_B" > "$dir/clients.txt" 2>&1
	kill "$server" 2>/dev/null
	wait "$server" 2>/dev/null
}
game off &
game on &
wait
shots() { sed -n 's/^client 0 (player [0-9-]*): .* they fired \([0-9]*\) shots/\1/p' "$OUT/$1/clients.txt"; }
OFF="$(shots off)"; ON="$(shots on)"
F=()
[ "${OFF:-x}" = 0 ] || F+=("with retaliation off the Rangers fired ${OFF:-?} shots, not 0")
[ "${ON:-0}" -gt 0 ] 2>/dev/null || F+=("with retaliation on the Rangers fired ${ON:-?} shots, none")
grep -q "retaliation off sent" "$OUT/off/clients.txt" || F+=("the clients did not send retaliation off")
rm -rf "$OUT/zh"
ARGS=()
for f in "${F[@]}"; do ARGS+=(--finding "$f"); done
python3 -I "$HERE/../lib/result.py" "$OUT" retaliation 0 "$(python3 -c "import time; print(round(time.time() - $T0, 1))")" \
	--note "the Rangers fired ${OFF:-?} shots with retaliation off, ${ON:-?} with it on, in $SECS s of game; fake-clients $CLIENTS" "${ARGS[@]}"
