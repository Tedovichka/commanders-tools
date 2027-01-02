#!/usr/bin/env bash
# The part of benchmark/record-mod.sh on the build host: <kit folder> [game id...]
set -euo pipefail
KIT="$(cd "$1" && pwd -P)"; shift
TOOL="$(cd "$(dirname "$0")/.." && pwd -P)"
INPUTS="$HOME/commanders-kits/inputs"
RUNS="$HOME/commanders-host/bench/record/mods"
export GAME_DIR="${GAME_DIR:-$(readlink -f "$HOME/commanders-host/zh")}"
PROTOCOL="$(sed -n 's/^Protocol \([0-9]*\);.*/\1/p' "$KIT/VERSION.txt" | head -1)"
[ -n "$PROTOCOL" ] || { echo "no protocol in $KIT/VERSION.txt" >&2; exit 1; }
FROM=2 SECONDS_OF_BATTLE=60 RATE=30
GAME="$KIT/game"
if [ -n "${SERVER:-}" ]; then	# another build of the game server than the kit's
	GAME="$RUNS/../game-$(basename "$(dirname "$(dirname "$SERVER")")")"
	mkdir -p "$GAME"
	[ -x "$GAME/commanders-server" ] || cp -f "$KIT/game/run-game-server.sh" "$SERVER" "$GAME/"
	GAME="$(cd "$GAME" && pwd -P)"
fi
[ $# -gt 0 ] || set -- $(cd "$INPUTS/mods" && for m in */VERSION; do echo "${m%/VERSION}"; done) tedovichka-patch zh104
mkdir -p "$INPUTS/benchmark"
FAILED=()
# The games whose data have no Destruction Station (they hide the maps of Zero Hour): one of their own for 8 players, with
# open ground in the middle (on Whiteout every unit but the aircraft was cut off from it).
declare -A MAPS=([generals]="${GENERALS_MAP:-maps/twilight flame}" [ww2]="${WW2_MAP:-maps/[zh] bliss}")

# record <id> <-mod folder, empty for none> <player templates in turn> <paths that the game server must not see> [map, size and name]
record() {
	local id="$1" mod="$2" hide="$4" run="$RUNS/$1" name="bench-$1-p$PROTOCOL-v2" slots="" i
	local map="${5:-maps/destruction station}" size="${6:-208786}"
	local -a camera=("$TOOL/camera-melee.txt")
	local title="${7:-Destruction Station}"
	[ $# -lt 7 ] || camera=(- --camera-orbit 90)
	local -a templates; read -r -a templates <<< "$3"
	local dest="$INPUTS/benchmark/$name.bin.gz"
	if [ -f "$dest" ] && [ "${REPLACE:-0}" != 1 ]; then echo "$id: $dest is there (REPLACE=1 makes it again)"; return 0; fi
	rm -rf "${run:?}"; mkdir -p "$run"
	for i in 0 1 2 3 4 5 6 7; do slots+="${slots:+:}CH,$i,${templates[$((i % ${#templates[@]}))]},$i,-1"; done
	printf 'melee 200 300 150 0.85 1300\nattackMove 1 20\n' > "$run/scenario.txt"
	cat > "$run/server.cfg" <<CFG
port=${PORT:-8650}
bindAddress=127.0.0.1
gameOptions=US=0;M=00$map;MC=0;MS=$size;SD=1386894552;C=100;SR=0;SC=10000;O=N;S=$slots:;
logicFramesPerSecond=$RATE
testFrames=$(((FROM + SECONDS_OF_BATTLE + 2) * RATE))
testSpeed=0
deterministic=1
workerThreads=3
statusFile=$run/server.status.json
scenario=$run/scenario.txt
broadcastFile=$run/broadcast.raw
broadcastFileFrom=$FROM
broadcastFileSeconds=$SECONDS_OF_BATTLE
CFG
	GAME_MOD="$mod" GAME_HIDE="$hide" timeout 900 nice -n 19 taskset -c "${CPUS:-0-7}" "$GAME/run-game-server.sh" "$run/server.cfg" \
		> "$run/server.stdout.txt" 2>&1 || echo "$id: the game server ended with $?" >&2
	[ -s "$run/broadcast.raw" ] || { echo "$id: no recording; the last lines of its log:" >&2; tail -n 5 "$run/server.cfg.log" "$run/server.stdout.txt" >&2; return 1; }
	grep -a "melee" "$run/server.cfg.log" | cut -c1-230 | head -12 || true
	grep -aq "melee: nobody is defeated" "$run/server.cfg.log" || { echo "$id: no battle on $map" >&2; return 1; }
	python3 -I "$TOOL/make-benchmark.py" "$run/server.cfg" "$run/broadcast.raw" "${camera[@]}" "$run/$name.bin" \
		--name "$name" --protocol "$PROTOCOL" --game "$id" --map-name "$title" || return 1
	rm "$run/broadcast.raw"
	gzip -9 -n "$run/$name.bin" && mv "$run/$name.bin.gz" "$dest"
	echo "$id: $dest, $(du -h "$dest" | cut -f1)"
}

for id in "$@"; do
	case "$id" in
		zh104) record zh104 "" "2 3 4" "" || FAILED+=("$id"); continue ;;
		tedovichka-patch) record "$id" "$KIT/game/tpatch" "2 3 4" "" || FAILED+=("$id"); continue ;;
	esac
	folder="$INPUTS/mods/$id/$(cat "$INPUTS/mods/$id/VERSION")"
	[ -f "$folder/mod.json" ] || { echo "$id: no $folder/mod.json" >&2; FAILED+=("$id"); continue; }
	mapfile -t what < <(python3 -I - "$folder" "${MAPS[$id]:-}" <<'PY'
import json, os, sys
folder, wanted = sys.argv[1:]
mod = json.load(open(os.path.join(folder, 'mod.json')))
print(mod.get('dataChecksum', ''))
print(' '.join(str(a['template']) for a in mod.get('armies') or []) or '2 3 4')
print(';'.join(mod.get('hide') or []))
if wanted:
    maps = json.load(open(os.path.join(folder, mod['mapsFile'])))
    found = [m for m in (maps if isinstance(maps, list) else maps['maps']) if m['path'].lower() == wanted.lower()]
    print(wanted)
    print(found[0]['size'])
    print(found[0]['name'])
PY
)
	if [ "${what[0]}" = B649B667 ]; then echo "$id: the data of the Community Patch, which has its recording"; continue; fi
	# The folder that a kit makes of the mod for its game servers is this one's archives and mod.ini.
	record "$id" "$folder" "${what[1]}" "$(tr ';' '\n' <<< "${what[2]}")" "${what[@]:3}" || FAILED+=("$id")
done
[ ${#FAILED[@]} = 0 ] || { echo "no recording of: ${FAILED[*]}" >&2; exit 1; }
