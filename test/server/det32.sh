#!/usr/bin/env bash
# The CRC check of the world (TESTING.md, layer 2) with the game server of a kit: the deterministic game of 32 computer
# players (det32.cfg: Destruction Station 32, 6000 logic frames as fast as it goes), twice at once, each with the kit's
# Community Patch, then:
# - the two runs must have the same CRCs and views every 300 frames, to frame 6000 (it repeats itself);
# - they must equal the baseline of that server commit and data checksum, ~/commanders-host/test-baselines/det32/
#   <commit>-<checksum>.txt, which the first run of a commit writes (a new commit changes the CRCs only when its logic
#   changes: the notes name the baselines of other commits it equals);
#   det32.sh <kit folder> <out folder>
# Functional, on CPUS at nice NICE; the server reads the game through a view (lib/common.sh zh_view) with the map of
# the kit in its Maps, under the guard that mounts the Steam folder read only.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
KIT="$(readlink -f "$1")"; OUT="$(mkdir -p "$2" && readlink -f "$2")"
T0=$(date +%s.%N)
eval "$(kit_info "$KIT")"
rm -rf "$OUT/zh"
zh_view "$OUT/zh"
cp -r "$KIT/custom-maps/Destruction Station 32" "$OUT/zh/Maps/"
free_udp() { python3 -I -c 'import socket; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'; }

game() {
	local run="$OUT/$1" start
	mkdir -p "$run/data"
	sed -e "s|^port=.*|port=$(free_udp)|" -e "s|^statusFile=.*|statusFile=$run/server.status.json|" "$HERE/det32.cfg" > "$run/server.cfg"
	start=$(date +%s.%N)
	(cd "$OUT/zh" && guard env COMMANDERS_SERVER_DATA="$run/data" nice -n "$NICE" taskset -c "$CPUS" "$KIT/game/commanders-server" \
		-setCwd "$OUT/zh" -mod "$KIT/game/patch" -authoritativeServer "$run/server.cfg") > "$run/stdout.txt" 2>&1 || echo "exit $?" >> "$run/stdout.txt"
	echo "wall $(python3 -c "import time; print(round(time.time() - $start, 1))") s" >> "$run/stdout.txt"
	grep -oE '(crc|views) of logic frame [0-9]+: [0-9a-f]+' "$run/server.cfg.log" > "$run/crcs.txt" 2>/dev/null || true
	grep -o 'the data of the game have the checksum [0-9A-Fa-f]*' "$run/server.cfg.log" 2>/dev/null | head -1 | awk '{print $NF}' > "$run/checksum.txt"
}
game a &
game b &
wait
F=()
N=()
for r in a b; do
	frames=$(grep -c '^crc of logic frame' "$OUT/$r/crcs.txt")
	last=$(grep '^crc of logic frame' "$OUT/$r/crcs.txt" | tail -1)
	N+=("run $r: $(tail -1 "$OUT/$r/stdout.txt"), $frames CRCs, last: $last")
	[ "$frames" -eq 21 ] && [[ "$last" == "crc of logic frame 6000:"* ]] || F+=("run $r ended with $frames CRCs, the last \"$last\": $(grep -v '^wall' "$OUT/$r/stdout.txt" | tail -2 | tr '\n' ' ')")
done
CHECKSUM="$(cat "$OUT/a/checksum.txt")"
if ! cmp -s "$OUT/a/crcs.txt" "$OUT/b/crcs.txt"; then
	F+=("the two runs differ: $(diff "$OUT/a/crcs.txt" "$OUT/b/crcs.txt" | grep '^[<>]' | head -2 | tr '\n' ' ')")
fi
mkdir -p "$BASELINES/det32"
BASE="$BASELINES/det32/${server:0:8}-${CHECKSUM:-none}.txt"
if [ ${#F[@]} -eq 0 ]; then
	if [ -f "$BASE" ]; then
		if cmp -s "$BASE" "$OUT/a/crcs.txt"; then
			N+=("equal to the baseline $(basename "$BASE")")
		else
			F+=("differs from the baseline $(basename "$BASE"): $(diff "$BASE" "$OUT/a/crcs.txt" | grep '^[<>]' | head -2 | tr '\n' ' ')")
		fi
	else
		cp "$OUT/a/crcs.txt" "$BASE"
		N+=("new baseline $(basename "$BASE")")
	fi
	same=""
	for other in "$BASELINES/det32"/*-"${CHECKSUM:-none}".txt; do
		[ -f "$other" ] && [ "$other" != "$BASE" ] && cmp -s "$other" "$OUT/a/crcs.txt" && same+=" $(basename "$other" .txt)"
	done
	N+=("the same CRCs as the baselines of:${same:- no other commit}")
fi
cp "$OUT/a/crcs.txt" "$OUT/crcs.txt" 2>/dev/null
rm -rf "$OUT/zh"
ARGS=()
for f in "${F[@]}"; do ARGS+=(--finding "$f"); done
for n in "${N[@]}"; do ARGS+=(--note "$n"); done
python3 -I "$HERE/../lib/result.py" "$OUT" det32 0 "$(python3 -c "import time; print(round(time.time() - $T0, 1))")" "${ARGS[@]}"
