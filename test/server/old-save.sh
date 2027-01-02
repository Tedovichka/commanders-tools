#!/usr/bin/env bash
# The saved games of the players outlive a release: a game saved by the server of another engine commit, the live one, is
# loaded by the kit's server and goes on. det4's game (det4.cfg), saved at logic frame 3000 and by the autosave (5400):
# - a: the other server plays it to frame 6000 and writes both saves;
# - b, c: the kit's server loads the save of frame 3000 and the autosave, and plays to frame 6000.
# Both must load, play to the end without a crash or an error of the load; the CRCs of the world right after the load must
# be those of a. The CRCs after it are compared for the notes only: an older save lacks what the newer engine saves.
#   old-save.sh <kit folder> <out folder>        OLD: a server binary, or a commit of build-all's builds (dae23085)
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
KIT="$(readlink -f "$1")"; OUT="$(mkdir -p "$2" && readlink -f "$2")"
T0=$(date +%s.%N)
OLD="${OLD:-dae23085}"
[ -f "$OLD" ] || OLD="$HOME/buildroot/all/$OLD/server/commanders-server"
[ -x "$OLD" ] || { python3 -I "$HERE/../lib/result.py" "$OUT" old-save 0 0 --skip "no server of another commit at $OLD (OLD)"; exit 0; }
eval "$(kit_info "$KIT")"
rm -rf "$OUT/zh" "$OUT"/a "$OUT"/b "$OUT"/c
zh_view "$OUT/zh"
cp -r "$KIT/custom-maps/Destruction Station 32" "$OUT/zh/Maps/"
free_udp() { python3 -I -c 'import socket; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'; }

# game <run> <server> <extra config lines...>
game() {
	local run="$OUT/$1" server="$2"
	shift 2
	mkdir -p "$run/data"
	sed -e "s|^port=.*|port=$(free_udp)|" -e "s|^statusFile=.*|statusFile=$run/server.status.json|" "$HERE/det4.cfg" > "$run/server.cfg"
	printf '%s\n' "$@" >> "$run/server.cfg"
	(cd "$OUT/zh" && guard env COMMANDERS_SERVER_DATA="$run/data" nice -n "$NICE" taskset -c "$CPUS" "$server" \
		-setCwd "$OUT/zh" -mod "$KIT/game/patch" -authoritativeServer "$run/server.cfg") > "$run/stdout.txt" 2>&1
	echo "exit $?" >> "$run/stdout.txt"
	grep -oE '(crc|views) of logic frame [0-9]+: [0-9a-f]+' "$run/server.cfg.log" > "$run/crcs-all.txt" 2>/dev/null || true
}

F=(); N=()
game a "$OLD" "saveAtFrame=3000" "autosaveSeconds=30" "motionTracks=0" "crcEvery=30"
game b "$KIT/game/commanders-server" "loadGame=$OUT/a/saves/save-3000.sav" "autosaveSeconds=0" "motionTracks=0" "crcEvery=30" &
game c "$KIT/game/commanders-server" "loadGame=$OUT/a/saves/autosave.sav" "autosaveSeconds=0" "motionTracks=0" "crcEvery=30" &
wait
[ "$(tail -1 "$OUT/a/stdout.txt")" = "exit 0" ] || F+=("the other server ended with $(tail -1 "$OUT/a/stdout.txt")")
for r in b c; do
	log="$OUT/$r/server.cfg.log"
	[ "$(tail -1 "$OUT/$r/stdout.txt")" = "exit 0" ] || F+=("run $r ended with $(tail -1 "$OUT/$r/stdout.txt"): $(tail -3 "$OUT/$r/stdout.txt" | tr '\n' ' ' | cut -c1-200)")
	loaded=$(grep -oE 'crc of the loaded game at logic frame [0-9]+: [0-9a-f]+' "$log" 2>/dev/null | head -1)
	[ -n "$loaded" ] || { F+=("run $r did not load the save: $(grep -iE 'cannot|could not|error' "$log" 2>/dev/null | head -2 | tr '\n' ' ' | cut -c1-300)"); continue; }
	frame=$(sed -E 's/.*frame ([0-9]+):.*/\1/' <<< "$loaded"); crc="${loaded##* }"
	expected=$(grep "^crc of logic frame $frame:" "$OUT/a/crcs-all.txt" | head -1); expected="${expected##* }"
	if [ "$crc" = "$expected" ]; then N+=("run $r: loaded at frame $frame with the CRC of the game that was saved ($crc)")
	else F+=("run $r: the loaded world of frame $frame has the CRC $crc, the saved one ${expected:-none}"); fi
	last=$(grep '^crc of logic frame' "$OUT/$r/crcs-all.txt" | tail -1)
	[[ "$last" == "crc of logic frame 6000:"* ]] || F+=("run $r stopped before frame 6000: \"$last\"")
	first=$(grep '^crc of logic frame' "$OUT/$r/crcs-all.txt" | grep -vxFf "$OUT/a/crcs-all.txt" | head -1)
	N+=("run $r: ${first:+the first other CRC after the load: $first}${first:-every CRC after the load is that of the other server}")
done
rm -rf "$OUT/zh"
ARGS=()
for f in ${F[@]+"${F[@]}"}; do ARGS+=(--finding "$f"); done
for n in ${N[@]+"${N[@]}"}; do ARGS+=(--note "$n"); done
python3 -I "$HERE/../lib/result.py" "$OUT" old-save 0 "$(python3 -c "import time; print(round(time.time() - $T0, 1))")" ${ARGS[@]+"${ARGS[@]}"}
