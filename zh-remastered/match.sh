#!/bin/bash
# A match of our server with the page of the last build of build.sh as its player, and its log and pictures.
#   match.sh <name> <seconds> [option=value ...]   the options of the client's run.mjs (args="..." size=1600x900 gpu=webgl), and of play.mjs
# MAP, MONEY, LEVEL (E, M, H: the computer), ARMY and ENEMY (2 America, 3 China, 4 GLA, 5 to 13 the generals), SCENARIO (a file for the server: what stands
# where at the start; none: a match as players have it), SERVER_OPTIONS ("key=value ..." of server.cfg), CORES (16-19), NEW_PROFILE=1 (a browser that never
# started the game), PAGE (another build's folder on the build host, as the site/engine/<name> of a kit). Results: $OUT/<name>.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
NAME=$1; SEC=$2; shift 2; HOST=${BUILD_HOST:-buildhost}; OUT=${OUT:-${TMPDIR:-/tmp}/zhrm}; R=commanders-host/zhrm
ssh "$HOST" "mkdir -p $R/out" < /dev/null
rsync -a "$HERE/play.mjs" "$HERE/profile.mjs" "${REFORGED_TREE:-$HOME/work/ZeroHourReforged-web}/GeneralsMD/Code/GameEngineDevice/Source/WebDevice/tests/run.mjs" "$HOST:$R/"; [ "${SCENARIO:-}" = none ] || rsync -a "${SCENARIO:-$HERE/battle.txt}" "$HOST:$R/scenario.txt"
ssh "$HOST" "MAP=$(printf %q "${MAP:-tournament desert}") MONEY=${MONEY:-50000} LEVEL=${LEVEL:-E} ARMY=${ARMY:-2} ENEMY=${ENEMY:-4} SCENARIO=$([ "${SCENARIO:-}" = none ] && echo none) SERVER_OPTIONS=$(printf %q "${SERVER_OPTIONS:-}") CORES=${CORES:-16-19} NEW_PROFILE=${NEW_PROFILE:-} PAGE=$(printf %q "${PAGE:-}") bash -s $(printf '%q ' "$NAME" "$SEC" "$@")" <<'RUN' || true
set -u; LT=$HOME/commanders-host; L=$LT/zhrm; NAME=$1; SEC=$2; shift 2
. "$LT/test/lib/common.sh"; ln -sfn "$PW_MODULES" "$L/node_modules"; cp "$LT/zhr/lab/match.mjs" "$L/"
OUT=$L/out/$NAME; rm -rf "${OUT:?}"; mkdir -p "$OUT"
P=$L/page; rm -rf "${P:?}"; mkdir -p "$P"; cp -r "${PAGE:-$HOME/buildroot/zhrm/client/build/web/page}/." "$P/"; ln -sfn "$L/mod" "$P/mod"
# The server has the data of the Community Patch, and nothing of the pack of the client.
D=$(mktemp -d "$LT/zhrm-match.XXXXXX"); trap 'kill ${SP:-} 2>/dev/null; rm -rf "${D:?}"' EXIT
mkdir "$D/mod"; for f in "$L/mod"/*SuperPatch*.big; do ln -s "$(readlink -f "$f")" "$D/mod/$(basename "$f")"; done
zh_view "$D/zh"
SERVER=${SERVER_BINARY:-$HOME/buildroot/zhr/zhreforged/build/linux-server-x86_64/commanders-server}
UDP=$((21000 + RANDOM % 7000)); TOKEN=$(od -An -N8 -tx8 /dev/urandom | tr -d ' ' | tr a-f A-F)
slots="HPlayer,0,8088,TT,0,$ARMY,0,0,1:C$LEVEL,1,$ENEMY,1,1"; for n in $(seq 2 31); do slots="$slots:X"; done
OPTIONS="US=0;M=00maps/$MAP;MC=0;MS=0;SD=-1386894552;C=100;SR=0;SC=$MONEY;O=N;S=$slots;"
printf '%s\n' "port=$UDP" "gameOptions=$OPTIONS" "slot0=$TOKEN" waitForPlayersSeconds=150 "namesFile=$D/names.txt" "statusFile=$D/status.json" \
	groupSpots=point pathFollow=exact pathSearch=classic projectilePairs=friends-pass $([ "$SCENARIO" = none ] || echo "scenario=$L/scenario.txt" scenarioSlot=0) $SERVER_OPTIONS > "$D/server.cfg"
(cd "$D/zh" && exec env COMMANDERS_SERVER_DATA="$D/data" nice -n 10 taskset -c 26-27 "$SERVER" -setCwd "$D/zh" -mod "$D/mod" -authoritativeServer "$D/server.cfg") > "$OUT/server.txt" 2>&1 & SP=$!
for i in $(seq 1 120); do [ -s "$D/names.txt" ] && grep -aq "checksum\|error" "$D/server.cfg.log" 2>/dev/null && break; kill -0 $SP 2>/dev/null || break; sleep 0.5; done
[ -z "${NEW_PROFILE:-}" ] || rm -rf "${L:?}/profile"
[ -s "$D/names.txt" ] || { echo "the server did not start"; tail -5 "$OUT/server.txt"; exit 1; }
cp "$D/names.txt" "$P/names.txt"
printf 'tunnel=ws://127.0.0.1:8790/tunnel?0\ntoken=%s\nslot=0\ngameOptions=%s\n' "$TOKEN" "$OPTIONS" > "$OUT/match0.cfg"
flock -s "$LT/gpu.lock" distrobox enter commanders-web -- nice -n 19 taskset -c "$CORES" timeout -k 5 $((SEC + 150)) \
	bash -c 'cd "$1"; shift; exec node "$@"' _ "$L" "$L/run.mjs" "$P" "$(readlink -f "$ZH")" "$OUT" port=8790 profile="$L/profile" seconds="$((SEC + 90))" \
	tunnel="$UDP" config="$OUT/match0.cfg" script="$L/match.mjs" play=play play_seconds="$SEC" "$@" < /dev/null > "$OUT/run.txt" 2>&1
echo "$NAME: exit $?"
sleep 1; kill $SP 2>/dev/null; wait $SP 2>/dev/null; grep -v "slot[0-9]*=\|token" "$D/server.cfg.log" > "$OUT/server.log"; rm -f "$OUT/match0.cfg"
RUN
mkdir -p "$OUT"; rsync -a --delete "$HOST:$R/out/$NAME/" "$OUT/$NAME/"; ls "$OUT/$NAME" | tr '\n' ' '
