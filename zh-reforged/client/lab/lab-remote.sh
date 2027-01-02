#!/bin/bash
# On the host: one tour, in a match of our server or, as the reference, in their engine alone.
#   lab-remote.sh server|reference <tour> <army> <army of the enemy> <seconds> [option=value...]
# SLOT (0..3) keeps runs at the same time apart: their ports, profiles, cores and folders. MONEY, MAP, STEP, LOD.
# SERVER_OPTIONS="key=value ..." are more lines of server.cfg (OUT there is the folder of the results). SERVER_NAME and MOD_DIR take the server of another worktree (dev.sh build <worktree> server) and its mod folder,
# SERVER_BINARY and PAGE those of a kit. ALLY=<army> adds a computer player to the player's team (a map with three starts). RES=1600x900 is the size of the page. gpu_trace=1 lists the longest works of the GPU process in run.txt.
set -u; LT=$HOME/commanders-host; W=$LT/zhr/web; L=$LT/zhr/lab; T=$HOME/buildroot/zhr/web/GeneralsMD/Code/GameEngineDevice/Source/WebDevice
KIND=$1; TOUR=$2; ARMY=$3; ENEMY=$4; SEC=$5; shift 5; SLOT=${SLOT:-0}; MONEY=${MONEY:-60000}; MAP=${MAP:-tournament desert}
NAME=$TOUR-$ARMY-$KIND${TAG:-}; OUT=$L/out/$NAME; rm -rf "${OUT:?}"; mkdir -p "$OUT"
PAGE=$(readlink -f "${PAGE:-$L/page}")
CPUS=(8-11 12-15 0-3 4-7); CORES=${CORES:-${CPUS[$SLOT]}}; PORT=$((8800 + SLOT)); PROFILE=$L/profile$SLOT
# another browser has a profile of its own; NEW_PROFILE=1 is a player who comes for the first time, with no shaders kept
case " $* " in *" browser="*) PROFILE=$L/profile-other$SLOT ;; esac
[ -z "${NEW_PROFILE:-}" ] || { PROFILE=$L/profile-new$SLOT; rm -rf "${PROFILE:?}"; }
. "$LT/test/lib/common.sh"
# While somebody plays on this machine: two runs at a time, 20 pictures a second, four efficiency cores for all of it.
RES=${RES:-1600x900}; SIZE="-xres ${RES%x*} -yres ${RES#*x}"
if [ "${LIGHT:-}" != 0 ] && { [ "${LIGHT:-}" = 1 ] || pgrep -f 'SteamLaunch AppId=[0-9]' > /dev/null; }; then
	LIGHT=1; CORES=16-19; SERVER_CPUS=16-19
	set -- "$@" pictures_a_second=${FPS:-20}
	exec 8> "$L/light$((SLOT % 2)).lock"; flock 8
fi
ZHD=$(readlink -f "$ZH")
ARGS="-lab $SIZE --option GraphicsQuality=${STEP:-3} --option StaticGameLOD=${LOD:-Low} --option IdealStaticGameLOD=${LOD:-Low}"
O=(size="$RES" port="$PORT" profile="$PROFILE" seconds="$((SEC + 60))" tour="$TOUR" army="$ARMY" enemy="$ENEMY" tour_seconds="$SEC" map="$MAP")
if [ "$KIND" = reference ]; then
	FACTION=$(node --input-type=module -e "import('$L/armies.mjs').then((m) => console.log(m.armies[$ARMY].faction, m.armies[$ENEMY].faction))" 2>/dev/null || distrobox enter commanders-web -- node --input-type=module -e "import('$L/armies.mjs').then((m) => console.log(m.armies[$ARMY].faction, m.armies[$ENEMY].faction))")
	set -- "$@" reference=1 script="$L/tour.mjs"
	ARGS="$ARGS -side 0 ${FACTION% *} -side 1 ${FACTION#* } -startingcash $MONEY -gamespeed 100 -takeover"
else
	SERVER_OPTIONS=${SERVER_OPTIONS:-}; SERVER_OPTIONS=${SERVER_OPTIONS//OUT/$OUT}
	D=$(mktemp -d "$LT/zhr-lab.XXXXXX"); trap 'kill ${SP:-} 2>/dev/null; rm -rf "${D:?}"' EXIT
	zh_view "$D/zh"
	distrobox enter commanders-web -- node "$L/armies.mjs" "$TOUR" "$ARMY" "$ENEMY" "$MONEY" > "$OUT/scenario.txt"
	SERVER=${SERVER_BINARY:-$HOME/buildroot/zhr/${SERVER_NAME:-zhreforged}/build/linux-server-x86_64/commanders-server}; MOD=$(readlink -f "${MOD_DIR:-$LT/zhr/mod}")
	UDP=$((21000 + RANDOM % 7000)); TOKEN=$(od -An -N8 -tx8 /dev/urandom | tr -d ' ' | tr a-f A-F)
	slots="HPlayer,0,8088,TT,0,$ARMY,0,0,1:CE,1,$ENEMY,1,1"; FREE=2
	[ -z "${ALLY:-}" ] || { slots="$slots:CE,2,$ALLY,2,0"; FREE=3; }	# a computer player of that army in the team of the player
	for n in $(seq $FREE 31); do slots="$slots:X"; done
	OPTIONS="US=0;M=00maps/$MAP;MC=0;MS=0;SD=${SEED:--1386894552};C=100;SR=0;SC=$MONEY;O=N;S=$slots;"
	printf '%s\n' "port=$UDP" "gameOptions=$OPTIONS" "slot0=$TOKEN" waitForPlayersSeconds=150 "namesFile=$D/names.txt" "statusFile=$D/status.json" \
		groupSpots=point pathFollow=exact pathSearch=classic projectilePairs=friends-pass "scenario=$OUT/scenario.txt" scenarioSlot=0 \
		${SERVER_OPTIONS:-} > "$D/server.cfg"
	(cd "$D/zh" && exec env COMMANDERS_SERVER_DATA="$D/data" nice -n 10 taskset -c "${SERVER_CPUS:-26-27}" "$SERVER" -setCwd "$D/zh" -mod "$MOD" -authoritativeServer "$D/server.cfg") > "$OUT/server.txt" 2>&1 & SP=$!
	for i in $(seq 1 120); do [ -s "$D/names.txt" ] && grep -aq "checksum\|error" "$D/server.cfg.log" 2>/dev/null && break; kill -0 $SP 2>/dev/null || break; sleep 0.5; done
	[ -s "$D/names.txt" ] || { echo "the server did not start"; tail -5 "$OUT/server.txt"; exit 1; }
	cp "$D/names.txt" "$L/names$SLOT.txt"
	printf 'tunnel=ws://127.0.0.1:%s/tunnel?0\ntoken=%s\nslot=0\ngameOptions=%s\n' "$PORT" "$TOKEN" "$OPTIONS" > "$OUT/match0.cfg"
	set -- "$@" tunnel="$UDP" config="$OUT/match0.cfg" script="$L/match.mjs" play=tour
fi
# each run has the page with the names of its own server
P=$L/pages/$SLOT; rm -rf "${P:?}"; mkdir -p "$P"; cp -rs "$PAGE"/. "$P"/; rm -f "$P/names.txt"; [ "$KIND" = reference ] || cp "$L/names$SLOT.txt" "$P/names.txt"
flock -s "$LT/gpu.lock" distrobox enter commanders-web -- nice -n 19 taskset -c "$CORES" timeout -k 5 $((SEC + 90)) \
	bash -c 'cd "$1"; shift; exec node "$@"' _ "$L" "$L/run.mjs" "$P" "$ZHD" "$OUT" args="$ARGS" "${O[@]}" "$@" > "$OUT/run.txt" 2>&1
CODE=$?
[ "$KIND" = reference ] || { sleep 1; kill $SP 2>/dev/null; wait $SP 2>/dev/null; grep -v "slot[0-9]*=\|token" "$D/server.cfg.log" > "$OUT/server.log"; rm -f "$OUT/match0.cfg"; }
echo "$NAME: exit $CODE, $(grep -a 'the tour .* ended' "$OUT/log.txt" | cut -c9- )"
