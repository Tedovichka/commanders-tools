#!/usr/bin/env bash
# On the host: a match of the page against a server of our engine with the mod's rules; as client/match.sh, whose server it starts.
#   match-web.sh <label> <seconds> <army> [option=value of run.mjs...]
# MOD, MAP, BOTS, CASH, SCENARIO, SIDE1 as there.
set -uo pipefail; export PERF="${PERF:-}" PERF_ARGS="${PERF_ARGS:-}"
. "$HOME/commanders-host/test/lib/common.sh"
LABEL="${1:?}"; SEC="${2:?}"; ARMY="${3:?}"; shift 3
W="$LT/zhr/web"; T="$HOME/buildroot/zhr/web/GeneralsMD/Code/GameEngineDevice/Source/WebDevice"
SERVER="$HOME/buildroot/zhr/${SERVER_TREE:-zhreforged}/build/linux-server-x86_64/commanders-server"
MOD="$(readlink -f "${MOD:-$LT/zhr/mod}")"
OUT="$W/out/$LABEL"; [ -d "$OUT" ] && rm -rf "${OUT:?}"; mkdir -p "$OUT"
bash "$T/tests/make-page.sh" "$W/page-src" "$HOME/buildroot/zhr/web-web" "$W/page"
ln -sfn "$PW_MODULES" "$W/tests/node_modules"; cp "$T"/tests/*.mjs "$W/tests/"; cp "$W"/scripts/*.mjs "$W/tests/" 2>/dev/null
PAGE="$W/page"; [ -z "${AB:-}" ] || PAGE="$W/ab/$AB"	# AB=<name>: a page kept to compare with
ARGS="-xres 1600 -yres 900 --option GraphicsQuality=${STEP:-10} --option StaticGameLOD=${LOD:-Ultra} --option IdealStaticGameLOD=${LOD:-Ultra}"
[ -z "${NOOPT:-}" ] || ARGS="-xres 1600 -yres 900"
ARGS="$ARGS ${EXTRA:-}"	# more arguments of the engine, as --gl-checks 1
# OWN=1: the web engine of Commanders Online with the same rules, for the frame times
if [ -n "${OWN:-}" ]; then
	PAGE="$W/page-own"; ARGS="-xres 1600 -yres 900"
	[ -d "$PAGE" ] || { mkdir -p "$PAGE/mod" && cp "$HOME/buildroot/zhr/zhreforged/build/web-mt/page"/* "$PAGE/" && python3 -I "$LT/zhr/dev/make-mod-index.py" "$MOD" zhr 1 "$PAGE/mod"; }
fi
[ -z "${NOOPT:-}" ] || [ "$NOOPT" = keep ] || rm -rf "${W:?}/profile-new"
exec 7> "$LT/zhr/dev/shot.lock"; flock -w 1800 7 || exit 4
D="$(mktemp -d "$LT/zhr-web.XXXXXX")"
trap '[ -n "${SPS:-}" ] && kill $SPS 2>/dev/null; rm -rf "${D:?}"' EXIT
zh_view "$D/zh"
PORTS=; SPS=
for m in $(seq 0 $((${MATCHES:-1} - 1))); do
PORT=$((20000 + RANDOM % 9000)); TOKEN="$(od -An -N8 -tx8 /dev/urandom | tr -d ' ' | tr a-f A-F)"
slots="HPlayer,0,8088,TT,0,$ARMY,0,0,1:C${BOTS:-M},1,${SIDE1:-3},1,1"; n=2
[ -z "${SPECTATE:-}" ] || slots="C${BOTS:-M},0,$ARMY,0,0:C${BOTS:-M},1,${SIDE1:-3},1,1"
[ -z "${FFA:-}" ] || { t() { [ -z "${TEAMS:-}" ] && echo -1 || echo $(($1 % TEAMS)); }; slots="HPlayer,0,8088,TT,0,$ARMY,0,$(t 0),1"; n=1; while [ $n -lt $FFA ]; do slots="$slots:C${BOTS:-M},$((n % 8)),$((2 + n)),$n,$(t $n)"; n=$((n + 1)); done; }
WATCHER="$(od -An -N8 -tx8 /dev/urandom | tr -d ' ' | tr a-f A-F)"
watched="$slots:HWatcher,0,8088,TT,-1,-2,-1,-1,1:X"; slots="$slots:X:X"; n=4
while [ $n -lt 32 ]; do slots="$slots:X"; watched="$watched:X"; n=$((n + 1)); done
OPTIONS="US=0;M=00maps/${MAP:-tournament desert};MC=0;MS=0;SD=${SEED:-1386894552};C=100;SR=0;SC=${CASH:-10000};O=N;S=$slots;"
WATCH_OPTIONS="${OPTIONS/"S=$slots;"/"S=$watched;"}"
cat > "$D/server$m.cfg" <<CFG
port=$PORT
gameOptions=$OPTIONS
$([ -n "${SPECTATE:-}" ] || echo "slot0=$TOKEN")
spectator0=$WATCHER
spectatorDelaySeconds=3
waitForPlayersSeconds=150
namesFile=$D/names$m.txt
statusFile=$D/server$m.status.json
groupSpots=point
pathFollow=exact
pathSearch=classic
projectilePairs=friends-pass
CFG
[ -z "${SCENARIO:-}" ] || printf 'scenario=%s\nscenarioSlot=0\n' "$SCENARIO" >> "$D/server$m.cfg"
(cd "$D/zh" && exec env COMMANDERS_SERVER_DATA="$D/data$m" nice -n 10 taskset -c "${SERVER_CPUS:-26-27}" "$SERVER" \
	-setCwd "$D/zh" -mod "$MOD" -authoritativeServer "$D/server$m.cfg") > "$OUT/server$m.txt" 2>&1 7>&- &
SP=$!
for i in $(seq 1 120); do grep -aq "checksum\|error" "$D/server$m.cfg.log" 2>/dev/null && [ -s "$D/names$m.txt" ] && break; kill -0 $SP 2>/dev/null || break; sleep 0.5; done
[ -s "$D/names$m.txt" ] || { echo "the server did not start"; tail -20 "$OUT/server$m.txt" "$D/server$m.cfg.log"; exit 1; }
cp "$D/names$m.txt" "$OUT/names.txt"; cp "$D/names$m.txt" "$PAGE/names.txt"
printf 'tunnel=ws://127.0.0.1:8780/tunnel?%s\ntoken=%s\nslot=0\ngameOptions=%s\n%b' "$m" "$TOKEN" "$OPTIONS" "${CLIENT_EXTRA:-}" > "$OUT/match$m.cfg"
printf 'tunnel=ws://127.0.0.1:8780/tunnel?%s\ntoken=%s\nslot=2\nspectator=1\ngameOptions=%s\n' "$m" "$WATCHER" "$WATCH_OPTIONS" > "$OUT/watch$m.cfg"
[ -z "${SPECTATE:-}" ] || cp "$OUT/watch$m.cfg" "$OUT/match$m.cfg"
PORTS="$PORTS,$PORT"; SPS="$SPS $SP"
done
(exec nvidia-smi pmon -s u -d 2 -o T) > "$OUT/pmon.txt" 2>/dev/null 7>&- & PMON=$!
flock -s "$LT/gpu.lock" distrobox enter commanders-web -- nice -n 19 taskset -c "${CORES:-8-15,22-25}" timeout -k 5 $((SEC + 60)) \
	bash -c 'cd "$1"; shift; [ -z "$PERF" ] || exec env LD_LIBRARY_PATH=$PWD/perf ./perf/perf record -D $PERF -F 997 -e cycles:u ${PERF_ARGS:-} -o out/perf.data -- env -u LD_LIBRARY_PATH node tests/run.mjs "$@"; exec node tests/run.mjs "$@"' _ "$W" "$PAGE" "$(readlink -f "$ZH")" "$OUT" profile="$W/profile${OWN:+-own}${NOOPT:+-new}" seconds="$SEC" tunnel="${PORTS#,}" \
	config="$OUT/match0.cfg" script=tests/match.mjs args="$ARGS" "$@" > "$OUT/run.txt" 2>&1 7>&-
echo "exit $?"; kill $PMON 2>/dev/null; date +%T
sleep 1; kill $SPS 2>/dev/null; wait 2>/dev/null; SPS=
grep -v "slot[0-9]*=\|spectator[0-9]=\|token" "$D"/server0.cfg.log > "$OUT/server.log"; [ -f "$D/server1.cfg.log" ] && grep -v "slot[0-9]*=\|spectator[0-9]=\|token" "$D"/server1.cfg.log > "$OUT/server1.log"; rm -f "$OUT"/match?.cfg "$OUT"/watch?.cfg
tail -${TAIL:-60} "$OUT/run.txt" | cut -c1-${WIDTH:-300}; echo "--- server"; tail -${SERVER_TAIL:-15} "$OUT/server.log" | cut -c1-300
