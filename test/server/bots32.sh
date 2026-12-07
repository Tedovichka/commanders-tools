#!/usr/bin/env bash
# One game of the 31 computer players of det32.cfg on a map of 32 starts, with the game server of a kit, as fast as it
# goes and deterministic: whether the computer players get their scripts' counters and flags and build and attack.
#   bots32.sh <kit folder> <out folder> "<map folder>" [maps folder] [frames]
# The map comes from the maps folder (the kit's custom-maps by default), so that two kits play the same map files. Prints
# the server's lines of the scripts (counters and flags in use, those that found no place) and of the objects every
# 10 seconds, and writes them to <out>/summary.txt. Functional, on CPUS at nice NICE, under the guard of the Steam folder.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
KIT="$(readlink -f "$1")"; OUT="$(mkdir -p "$2" && readlink -f "$2")"; MAP="$3"
MAPS="$(readlink -f "${4:-$KIT/custom-maps}")"; FRAMES="${5:-6000}"
[ -f "$MAPS/$MAP/$MAP.map" ] || die "no map $MAPS/$MAP/$MAP.map"
rm -rf "$OUT/zh"
zh_view "$OUT/zh"
cp -r "$MAPS/$MAP" "$OUT/zh/Maps/"
port=$(python3 -I -c 'import socket; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
mkdir -p "$OUT/data"
lower="$(printf '%s' "$MAP" | tr '[:upper:]' '[:lower:]')"
sed -e "s|^port=.*|port=$port|" -e "s|^statusFile=.*|statusFile=$OUT/server.status.json|" -e "s|^testFrames=.*|testFrames=$FRAMES|" \
	-e "s|M=00maps/destruction station 32;|M=00maps/$lower;|" "$HERE/det32.cfg" > "$OUT/server.cfg"
grep -q "M=00maps/$lower;" "$OUT/server.cfg" || die "the map did not go into the game options"
start=$(date +%s.%N)
(cd "$OUT/zh" && guard env COMMANDERS_SERVER_DATA="$OUT/data" nice -n "$NICE" taskset -c "$CPUS" "$KIT/game/commanders-server" \
	-setCwd "$OUT/zh" -mod "$KIT/game/patch" -authoritativeServer "$OUT/server.cfg") > "$OUT/stdout.txt" 2>&1 || echo "exit $?" >> "$OUT/stdout.txt"
echo "wall $(python3 -c "import time; print(round(time.time() - $start, 1))") s" >> "$OUT/stdout.txt"
{
	echo "map: $MAP ($MAPS), $FRAMES frames, server $(basename "$KIT")"
	tail -2 "$OUT/stdout.txt"
	grep -E '^\[ *[0-9.]+\] logic frame [0-9]+, ' "$OUT/server.cfg.log" | sed -E 's/^\[ *[0-9.]+\] //; s/, [0-9]+ sounds.*//'
	grep -E 'scripts: ' "$OUT/server.cfg.log" | tail -1 | sed -E 's/^\[ *[0-9.]+\] +//'
} | tee "$OUT/summary.txt"
