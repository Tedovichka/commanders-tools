#!/usr/bin/env bash
# On the build host: a match of the native client (build.sh native) against a server of our engine with the mod's rules.
#   match.sh <label> <seconds> <army: a number of PlayerTemplate.ini> [arguments of the client...]
# SERVER_TREE (zhreforged), CLIENT_BUILD (client-native), MOD (~/commanders-host/zhr/mod), MAP, BOTS (2: medium computer),
# SPECTATE (1: watch), CASH, SCENARIO (a file: the army and the rank the player starts with), DRIVE (a script of drive.py: orders and pictures), XRES, YRES, OUT (<work folder>/zhr/client/<label>). The server's log is server.cfg.log there, the client's client.log.
set -uo pipefail
. "$HOME/commanders-host/test/lib/common.sh"
LABEL="${1:?a label}"; SECONDS_RUN="${2:?seconds}"; ARMY="${3:?an army}"; shift 3
SERVER="$HOME/buildroot/zhr/${SERVER_TREE:-zhreforged}/build/linux-server-x86_64/commanders-server"
MOD="$(readlink -f "${MOD:-$LT/zhr/mod}")"
OUT="$LT/zhr/client/$LABEL-match"; rm -rf "${OUT:?}"; mkdir -p "$OUT"
# The server waits for its player a minute only: one drawing program at a time, so the turn comes first.
mkdir -p "$LT/zhr/dev"; exec 7> "$LT/zhr/dev/shot.lock"; flock -w 1800 7 || exit 4; export DRAW_TURN=1
D="$(mktemp -d "$LT/zhr-match.XXXXXX")"
trap '[ -n "${SP:-}" ] && kill "$SP" 2>/dev/null; rm -rf "${D:?}"' EXIT
zh_view "$D/zh"
PORT=$((20000 + RANDOM % 9000)); TOKEN="$(od -An -N8 -tx8 /dev/urandom | tr -d ' ' | tr a-f A-F)"
slots="HPlayer,0,8088,TT,0,$ARMY,0,0,1:C${BOTS:-M},1,${SIDE1:-3},1,1"; n=2
# SPECTATE=1: the client watches two computer players instead (sides ARMY and SIDE1).
[ -z "${SPECTATE:-}" ] || { slots="HPlayer,0,8088,TT,-1,-2,-1,-1,1:C${BOTS:-M},0,$ARMY,0,0:C${BOTS:-M},1,${SIDE1:-3},1,1"; n=3; }
while [ $n -lt 32 ]; do slots="$slots:X"; n=$((n + 1)); done
OPTIONS="US=0;M=00maps/${MAP:-tournament desert};MC=0;MS=0;SD=${SEED:-1386894552};C=100;SR=0;SC=${CASH:-10000};O=N;S=$slots;"
cat > "$D/server.cfg" <<CFG
port=$PORT
gameOptions=$OPTIONS
slot0=$TOKEN
waitForPlayersSeconds=60
namesFile=$D/names.txt
statusFile=$D/server.status.json
groupSpots=point
pathFollow=exact
pathSearch=classic
projectilePairs=friends-pass
CFG
printf '%s' "${SERVER_EXTRA:-}" >> "$D/server.cfg"
[ -z "${SCENARIO:-}" ] || printf '\nscenario=%s\nscenarioSlot=0\n' "$SCENARIO" >> "$D/server.cfg"
(cd "$D/zh" && exec env COMMANDERS_SERVER_DATA="$D/data" nice -n 10 taskset -c "${SERVER_CPUS:-6-7}" "$SERVER" \
	-setCwd "$D/zh" -mod "$MOD" -authoritativeServer "$D/server.cfg") > "$OUT/server.txt" 2>&1 7>&- &
SP=$!
for i in $(seq 1 120); do grep -aq "checksum\|error" "$D/server.cfg.log" 2>/dev/null && [ -s "$D/names.txt" ] && break; kill -0 $SP 2>/dev/null || break; sleep 0.5; done
[ -s "$D/names.txt" ] || { echo "the server did not start"; tail -20 "$OUT/server.txt" "$D/server.cfg.log"; exit 1; }
cp "$D/names.txt" "$OUT/names.txt"
cat > "$D/client.cfg" <<CFG
server=127.0.0.1:$PORT
token=$TOKEN
slot=0
serverNames=$OUT/names.txt
gameOptions=$OPTIONS
CFG
[ -z "${SPECTATE:-}" ] || echo spectator=1 >> "$D/client.cfg"
printf '%s' "${CLIENT_EXTRA:-}" >> "$D/client.cfg"
control=()
if [ -n "${DRIVE:-}" ]; then
	CONTROL=$((30000 + RANDOM % 9000)); control=(-control "$CONTROL")
fi
bash ~/src/deps/zhr/tools/run-client.sh "${CLIENT_BUILD:-$HOME/buildroot/zhr/client-native}" "$LABEL" "$SECONDS_RUN" -authoritativeClient "$D/client.cfg" \
	-offscreen ${NOAUDIO--noaudio} -nologo -quickstart -noshellmap -xres "${XRES:-1920}" -yres "${YRES:-1080}" ${control[@]+"${control[@]}"} "$@" > "$OUT/run.txt" 2>&1 &
CP=$!
if [ -n "${DRIVE:-}" ]; then
	python3 -I ~/src/deps/zhr/tools/drive.py "$CONTROL" "$LT/zhr/client/$LABEL/home" "$OUT/shots" "$DRIVE" 2>&1 | tee "$OUT/drive.txt"
fi
wait $CP; echo "client: exit $?"
kill "$SP" 2>/dev/null; wait "$SP" 2>/dev/null; SP=
grep -v "slot[0-9]*=\|token" "$D/server.cfg.log" > "$OUT/server.log"
cp "$D"/client.cfg.log "$OUT/client.log" 2>/dev/null
tail -5 "$OUT/run.txt"; echo "--- server"; tail -12 "$OUT/server.log"; echo "--- client"; tail -"${LINES_SHOWN:-30}" "$OUT/client.log" 2>/dev/null
