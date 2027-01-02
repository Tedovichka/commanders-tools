#!/usr/bin/env bash
# What a game server numbers (things, weapons, upgrades, sciences, powers...), with their names, as the file that a client with an
# engine and data of its own reads (names.txt beside its page):
#   engine-names.sh <game folder of a kit> <mod folder> <out file>
# It starts the game server with the mod on a game of nobody, which writes the names (namesFile) before the map loads, and stops it.
set -euo pipefail
. "$HOME/commanders-host/test/lib/common.sh"
GAME="$(cd "$1" && pwd -P)"; MOD="$(cd "$2" && pwd -P)"; OUT="$3"
D="$(mktemp -d "$LT/engine-names.XXXXXX")"
SP=""
trap '[ -n "$SP" ] && kill "$SP" 2>/dev/null; rm -rf "${D:?}"' EXIT
zh_view "$D/zh"
slots="HPlayer,0,8088,TT,0,2,0,0,1:CM,1,3,1,1"
for _ in $(seq 3 32); do slots="$slots:X"; done
cat > "$D/server.cfg" <<CFG
port=$((20000 + RANDOM % 9000))
gameOptions=US=0;M=00maps/tournament desert;MC=0;MS=0;SD=1;C=100;SR=0;SC=10000;O=N;S=$slots;
slot0=0000000000000001
waitForPlayersSeconds=5
namesFile=$D/names.txt
statusFile=$D/server.status.json
CFG
chmod u+x "$GAME/commanders-server"
(cd "$D/zh" && exec env COMMANDERS_SERVER_DATA="$D/data" nice -n 19 "$GAME/commanders-server" -setCwd "$D/zh" -mod "$MOD" \
	-authoritativeServer "$D/server.cfg") > "$D/server.txt" 2>&1 &
SP=$!
# The log names the map after the names are written whole.
for _ in $(seq 240); do
	[ -s "$D/names.txt" ] && grep -aq checksum "$D/server.cfg.log" 2>/dev/null && break
	kill -0 "$SP" 2>/dev/null || break
	sleep 0.25
done
[ -s "$D/names.txt" ] || { echo "the game server wrote no names" >&2; tail -5 "$D/server.txt" "$D/server.cfg.log" >&2; exit 1; }
kill "$SP" 2>/dev/null || true; wait "$SP" 2>/dev/null || true; SP=""
cp "$D/names.txt" "$OUT"
echo "$OUT: $(wc -l < "$OUT") names"
