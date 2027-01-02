#!/usr/bin/env bash
# On the build host: the native client (build.sh native) as a spectator of a game of computer players on our server, with no relay:
# the server plays the game as fast as it can and records its broadcast, the client plays the recording.
#   watch.sh <label> <seconds> <from second of the game, or end: the last SECONDS_BEFORE_END (60)> [arguments of the client...]
# SERVER_TREE, CLIENT_BUILD, MOD, DRIVE as match.sh; SIDES (2 3: the numbers of PlayerTemplate.ini, each a team), BOTS (H),
# MAP, CASH, SEED, FRAMES (108000, an hour, the longest game), SCENARIO. The recording stays in <work>/zhr/recordings/<name>, by what it is made of.
set -uo pipefail
. "$HOME/commanders-host/test/lib/common.sh"
LABEL="${1:?a label}"; SECONDS_RUN="${2:?seconds}"; FROM="${3:?a second, or end}"; shift 3
SERVER="$HOME/buildroot/zhr/${SERVER_TREE:-zhreforged}/build/linux-server-x86_64/commanders-server"
MOD="$(readlink -f "${MOD:-$LT/zhr/mod}")"
OUT="$LT/zhr/client/$LABEL-match"; rm -rf "${OUT:?}"; mkdir -p "$OUT" "$LT/zhr/recordings"
slots="HPlayer,0,8088,TT,-1,-2,-1,-1,1"; n=1
for side in ${SIDES:-2 3}; do slots="$slots:C${BOTS:-H},$((n - 1)),$side,$((n - 1)),$((n - 1))"; n=$((n + 1)); done
while [ $n -lt 32 ]; do slots="$slots:X"; n=$((n + 1)); done
OPTIONS="US=0;M=00maps/${MAP:-tournament desert};MC=0;MS=0;SD=${SEED:-1386894552};C=100;SR=0;SC=${CASH:-10000};O=N;S=$slots;"
NAME="$({ sha256sum "$SERVER" "$MOD"/*.big; echo "$OPTIONS $FROM ${SECONDS_BEFORE_END:-60} ${FRAMES:-108000}"; [ -z "${SCENARIO:-}" ] || cat "$SCENARIO"; } | sha256sum | cut -c1-12)"
R="$LT/zhr/recordings/$NAME"
# play <folder> <lines of the config...>: the game, as fast as the server can.
play() {
	local d="$1"; shift
	mkdir -p "$d"; zh_view "$d/zh"
	{
		cat <<CFG
port=$((20000 + RANDOM % 9000))
gameOptions=$OPTIONS
slot0=0000000000000001
waitForPlayersSeconds=1
namesFile=$d/names.txt
statusFile=$d/server.status.json
testFrames=${FRAMES:-108000}
testSpeed=0
deterministic=1
motionTracks=0
groupSpots=point
pathFollow=exact
pathSearch=classic
projectilePairs=friends-pass
CFG
		[ -z "${SCENARIO:-}" ] || printf 'scenario=%s\nscenarioSlot=1\n' "$SCENARIO"
		printf '%s\n' "$@"
	} > "$d/server.cfg"
	(cd "$d/zh" && exec env COMMANDERS_SERVER_DATA="$d/data" nice -n 10 taskset -c "${SERVER_CPUS:-6-7}" "$SERVER" \
		-setCwd "$d/zh" -mod "$MOD" -authoritativeServer "$d/server.cfg") > "$d/server.txt" 2>&1
}
if [ ! -s "$R/recording.bin" ]; then
	rm -rf "${R:?}"; D="$R.part"; rm -rf "${D:?}"; mkdir -p "$D"
	trap 'rm -rf "${D:?}"/*/zh' EXIT
	if [ "$FROM" = end ]; then
		play "$D/first"
		# The last frame that the log names before the result.
		LAST="$(sed '/game result:.*game over/q' "$D/first/server.cfg.log" | grep -aoE 'frame [0-9]+' | tail -1 | tr -dc 0-9)"
		echo "the game was decided after frame ${LAST:-?}: $(grep -a 'game result:.*game over' "$D/first/server.cfg.log" | head -1)"
		FROM=$(( ${LAST:-3000} / 30 > ${SECONDS_BEFORE_END:-60} ? ${LAST:-3000} / 30 - ${SECONDS_BEFORE_END:-60} : 0 ))
	fi
	play "$D/run" "broadcastFile=$D/run/broadcast.raw" "broadcastFileFrom=$FROM" "broadcastFileSeconds=$SECONDS_RUN"
	[ -s "$D/run/broadcast.raw" ] || { echo "no recording"; tail -20 "$D/run/server.cfg.log" "$D/run/server.txt"; exit 1; }
	mv "$D/run/broadcast.raw" "$D/recording.bin"; mv "$D/run/names.txt" "$D/names.txt"; mv "$D/run/server.cfg.log" "$D/server.log"
	rm -rf "${D:?}/run" "${D:?}/first"; mv "$D" "$R"; trap - EXIT
fi
ls -l "$R"; grep -a "game result:" "$R/server.log" | tail -5
{ printf 'slot=0\ntoken=0000000000000001\nserverNames=%s\ngameOptions=%s\nrecordedSeconds=%s\n' "$R/names.txt" "$OPTIONS" "$SECONDS_RUN"
	printf '%s' "${CLIENT_EXTRA:-}"; printf '#broadcast\n'; cat "$R/recording.bin"; } > "$OUT/client.cfg"
mkdir -p "$LT/zhr/dev"; exec 7> "$LT/zhr/dev/shot.lock"; flock -w 1800 7 || exit 4; export DRAW_TURN=1
control=()
[ -z "${DRIVE:-}" ] || { CONTROL=$((30000 + RANDOM % 9000)); control=(-control "$CONTROL"); }
bash ~/src/deps/zhr/tools/run-client.sh "${CLIENT_BUILD:-$HOME/buildroot/zhr/client-native}" "$LABEL" "$SECONDS_RUN" -authoritativeClient "$OUT/client.cfg" \
	-offscreen ${NOAUDIO--noaudio} -nologo -quickstart -noshellmap -xres "${XRES:-1920}" -yres "${YRES:-1080}" ${control[@]+"${control[@]}"} "$@" > "$OUT/run.txt" 2>&1 &
CP=$!
[ -z "${DRIVE:-}" ] || python3 -I ~/src/deps/zhr/tools/drive.py "$CONTROL" "$LT/zhr/client/$LABEL/home" "$OUT/shots" "$DRIVE" 2>&1 | tee "$OUT/drive.txt"
wait $CP; echo "client: exit $?"
mv "$OUT/client.cfg.log" "$OUT/client.log" 2>/dev/null; rm -f "$OUT/client.cfg"
tail -5 "$OUT/run.txt"; echo "--- client"; tail -"${LINES_SHOWN:-30}" "$OUT/client.log" 2>/dev/null
