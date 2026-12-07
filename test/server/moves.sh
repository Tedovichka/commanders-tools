#!/usr/bin/env bash
# The test of moves (moves.scenario, moves.cfg) with a game server: units ordered into a tunnel network and a bunker, rangers
# to capture a barracks, columns of tanks through each other and into a crowd, as a player's clicks on exact frames, on
# Destruction Station 32, deterministic and as fast as it goes:
#   moves.sh <kit folder> <out folder> [server program, the kit's] [more lines of server.cfg, ';' between them]
# CLIENT=<fake-clients> plays slot 0, by default the one next to the server program. SCENARIO=<file> instead of
# moves.scenario, like beam.scenario (the beams of the Particle Uplink Cannon).
# A first short game finds the starts; the barracks of the computer player then stands 260 behind the start of slot 0.
# The server's lines of the test ("test of moves:"), of the vehicles that stand in each other ("overlap:") and of the
# path search go into <out>/summary.txt. Functional, on CPUS at nice NICE, under the guard of the Steam folder.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
KIT="$(readlink -f "$1")"; OUT="$(mkdir -p "$2" && readlink -f "$2")"
SERVER="$(readlink -f "${3:-$KIT/game/commanders-server}")"; EXTRA="${4:-}"
CLIENT="${CLIENT:-$(dirname "$SERVER")/fake-clients}"
SCENARIO="$(readlink -f "${SCENARIO:-$HERE/moves.scenario}")"
[ -x "$CLIENT" ] || die "no test client $CLIENT (CLIENT=, fake-clients of linux-server)"
rm -rf "$OUT/zh"
zh_view "$OUT/zh"
cp -r "$KIT/custom-maps/Destruction Station 32" "$OUT/zh/Maps/"
free_udp() { python3 -I -c 'import socket; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'; }

game() { # <name> <scenario> <frames>
	local run="$OUT/$1"
	rm -rf "$run"
	mkdir -p "$run/data"
	sed -e "s|^port=.*|port=$(free_udp)|" -e "s|^statusFile=.*|statusFile=$run/server.status.json|" -e "s|^testFrames=.*|testFrames=$3|" \
		-e "s|^scenario=.*|scenario=$2|" "$HERE/moves.cfg" > "$run/server.cfg"
	printf '%s\n' "$EXTRA" | tr ';' '\n' | grep -v '^$' >> "$run/server.cfg"
	(cd "$OUT/zh" && guard env COMMANDERS_SERVER_DATA="$run/data" nice -n "$NICE" taskset -c "$CPUS" "$SERVER" \
		-setCwd "$OUT/zh" -mod "$KIT/game/patch" -authoritativeServer "$run/server.cfg") > "$run/stdout.txt" 2>&1 &
	local pid=$! client=""
	# The player of slot 0 is a test client that only plays: the server takes orders only from a player in the game.
	for _ in $(seq 600); do grep -q "listening on UDP port" "$run/server.cfg.log" 2>/dev/null && break; sleep 0.1; done
	local checksum port
	checksum="$(sed -n 's/.*the data of the game have the checksum \([0-9A-Fa-f]*\).*/\1/p' "$run/server.cfg.log" | head -1)"
	port="$(sed -n 's/^port=//p' "$run/server.cfg")"
	taskset -c "$CPUS" "$CLIENT" --data "${checksum:-0}" 127.0.0.1 "$port" 900 "$(sed -n 's/^slot0=//p' "$run/server.cfg")" > "$run/client.txt" 2>&1 &
	client=$!
	wait "$pid" || echo "exit $?" >> "$run/stdout.txt"
	[ -n "$client" ] && { kill -INT "$client" 2>/dev/null; wait "$client" 2>/dev/null; }
	return 0
}

start_of() { # <log> <slot>: x y degrees
	sed -nE "s/.*the objects of slot $2 stand from its start at (-?[0-9.]+) (-?[0-9.]+), towards (-?[0-9.]+) degrees.*/\1 \2 \3/p" "$1" | head -1
}

{ cat "$SCENARIO"; printf 'slot 16\norigin start\nobject ChinaCommandCenter 0 0 0 0 1 0 -1 900 0 -\n'; } > "$OUT/probe.scenario"
game probe "$OUT/probe.scenario" 60
read -r X0 Y0 F0 <<< "$(start_of "$OUT/probe/server.cfg.log" 0)"
read -r X16 Y16 F16 <<< "$(start_of "$OUT/probe/server.cfg.log" 16)"
[ -n "${X0:-}" ] && [ -n "${X16:-}" ] || die "the probe found no starts: $OUT/probe/server.cfg.log"
read -r BX BY <<< "$(python3 -I -c "import math; f = math.radians($F0); print(round($X0 - 260 * math.cos(f)), round($Y0 - 260 * math.sin(f)))")"
{ cat "$SCENARIO"; printf 'slot 16\nobject ChinaCommandCenter %s %s 0 0 1 0 -1 900 0 -\nobject ChinaBarracks %s %s 0 0 1 0 -1 901 0 -\n' \
	"$X16" "$Y16" "$BX" "$BY"; } > "$OUT/moves.scenario"
game test "$OUT/moves.scenario" "${FRAMES:-2700}"
{
	echo "server $(basename "$(dirname "$SERVER")")/$(basename "$SERVER"), settings: ${EXTRA:-none}; start of slot 0 $X0 $Y0, barracks $BX $BY"
	tail -1 "$OUT/test/stdout.txt"
	grep -E 'test of moves:|overlap:|path search:|started from the scenario|paths are found|square|path follow|pathFollow' "$OUT/test/server.cfg.log" \
		| sed -E 's/^\[ *[0-9.]+\] +//'
} | tee "$OUT/summary.txt"
