#!/usr/bin/env bash
# The test of retaliation ("Units fire back when attacked", MSG_ENABLE_RETALIATION_MODE) on the game server, on the
# Linux build host. On Twilight Flame player A (slot 0, USA) has 16 Rangers standing idle at the middle of the
# starts, player B (slot 1, China) 4 BattleMasters 500 behind it, which attack-move there 5 s after the start (the server
# orders it, the "attackMove" of the scenario) and fire at the Rangers from the range of their guns, 150: beyond what a
# Ranger sees, 100, and within the 210 that retaliation answers (MaxRetaliationDistance of the AI). A Ranger that a shot
# hits calls its friends within 120 to fire back when its player has retaliation on (ActiveBody::attemptDamage); with it
# off they stand. Artillery would not do: an Inferno cannon fires from as far as its player sees, 300, beyond those 210.
# One process of the test clients plays both players and sends the setting of each, once the match shows, as the client
# of the game does (fake-clients --retaliation), and counts the shots of the army of each. Two games, retaliation off and on:
#   run.sh <dir of commanders-server and fake-clients> [seconds of each game, 75]
# Exit 0 when the Rangers fire no shot with retaliation off and some with it on. A functional test, not a measurement: it
# runs in a slot of the build host's cores (run-slot.sh run.sh ..., which pins it), not on those of bench-server; UDP port 8657.
# With PROBE=1 only a short game, for the distance from the start to the middle of the starts that the server logs ("from
# the middle of the starts"), which the scenario needs.
set -u
B="$1"; SECS="${2:-75}"
Z="$(readlink -f "$HOME/commanders-host/zh")"
PATCH=~/commanders-host/main/patch
OUT=~/commanders-host/snap/retaliation-test
# From the start of slot 0 or 1 on Twilight Flame to the middle of the starts, which the log of the server tells.
MIDDLE="${MIDDLE:-785}"
mkdir -p "$OUT"
[ -n "${CPUS:-}" ] || echo "not in a slot of run-slot.sh: on any core" >&2

OPTS='US=0;M=00maps/twilight flame;MC=0;MS=400412;SD=661413176;C=100;SR=0;SC=10000;O=N;S=HRetaliate0,0,8088,TT,0,2,0,-1,1:HRetaliate1,0,8088,TT,1,3,1,-1,1'
TOKEN_A=5D2F8C41A7B3E906
TOKEN_B=9E61B0D4C3F2A857

scenario()
{
	echo "# The test of retaliation: the Rangers of slot 0 at the middle of the starts, the tanks of slot 1 500 behind it"
	for slot in 0 1; do
		echo "slot $slot"
		echo "origin start"
		echo "money 10000"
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

# One game: its name, its seconds, the setting; then the shots of each army.
game()
{
	local dir="$OUT/$1" seconds="$2" mode="$3"
	rm -rf "$dir"; mkdir -p "$dir"
	scenario > "$dir/scenario.txt"
	cat > "$dir/server.cfg" <<CFG
port=8657
bindAddress=127.0.0.1
gameOptions=$OPTS
slot0=$TOKEN_A
slot1=$TOKEN_B
waitForPlayersSeconds=120
workerThreads=1
statusFile=$dir/server.status.json
scenario=$dir/scenario.txt
CFG
	(cd "$Z" && exec "$B/commanders-server" -setCwd "$Z" -mod "$PATCH" -authoritativeServer "$dir/server.cfg") > "$dir/server.stdout.txt" 2>&1 &
	local server=$!
	for i in $(seq 120); do grep -q "listening on UDP port" "$dir/server.cfg.log" 2>/dev/null && break; sleep 1; done
	local checksum
	checksum=$(sed -n 's/.*the data of the game have the checksum \([0-9A-Fa-f]*\).*/\1/p' "$dir/server.cfg.log" | head -1)
	"$B/fake-clients" --data "$checksum" --retaliation "$mode" 127.0.0.1 8657 "$seconds" "$TOKEN_A" "$TOKEN_B" > "$dir/clients.txt" 2>&1
	for i in $(seq 30); do kill -0 $server 2>/dev/null || break; sleep 1; done
	kill $server 2>/dev/null
	wait $server 2>/dev/null
}

if [ "${PROBE:-0}" = 1 ]; then
	[ "$MIDDLE" -gt 0 ] || MIDDLE=1000
	game probe 30 on
	grep -h "from the middle of the starts" "$OUT/probe/server.cfg.log"
	exit 0
fi
[ "$MIDDLE" -gt 0 ] || { echo "MIDDLE: the distance from the start to the middle of the starts (PROBE=1 tells it)" >&2; exit 2; }

status=0
for mode in off on; do
	game $mode "$SECS" $mode
	echo "=== retaliation $mode"
	grep -h "retaliation .* sent\|fired" "$OUT/$mode/clients.txt"
	grep -h "attack-move\|from the middle of the starts" "$OUT/$mode/server.cfg.log" | head -3
done
shots_off=$(sed -n 's/^client 0 (player [0-9-]*): .* they fired \([0-9]*\) shots/\1/p' "$OUT/off/clients.txt")
shots_on=$(sed -n 's/^client 0 (player [0-9-]*): .* they fired \([0-9]*\) shots/\1/p' "$OUT/on/clients.txt")
echo "the Rangers of player A fired ${shots_off:-?} shots with retaliation off, ${shots_on:-?} with it on"
if [ "${shots_off:-x}" = 0 ] && [ "${shots_on:-0}" -gt 0 ] 2>/dev/null; then
	echo "PASS"
else
	echo "FAIL"
	status=1
fi
exit $status
