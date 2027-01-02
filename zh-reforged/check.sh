#!/usr/bin/env bash
# The data of the mod checked by a server built from a worktree, on the build host (README.md):
#   check.sh <mod folder> <checkout of the engine there> [frames of a game after it, 0: none]
# Runs there from the editing machine; the mod folder is one there.
set -uo pipefail
. "$HOME/commanders-host/test/lib/common.sh"
MOD="$(readlink -f "$1")"; SERVER="$(readlink -f "$2/build/linux-server-x86_64/commanders-server")"; FRAMES="${3:-0}"
OUT="$(mktemp -d "$LT/zhr-check.XXXXXX")"
trap 'rm -rf "$OUT"' EXIT
zh_view "$OUT/zh"
slots="HObserver,0,8088,TT,-1,1,-1,-1,1:CH,1,${SIDE1:-2},0,-1:CH,2,${SIDE2:-3},1,-1"; n=3
while [ $n -lt 32 ]; do slots="$slots:X"; n=$((n + 1)); done
cat > "$OUT/server.cfg" <<CFG
port=$((20000 + RANDOM % 9000))
gameOptions=US=0;M=00maps/tournament desert;MC=0;MS=0;SD=${SEED:-1386894552};C=100;SR=0;SC=10000;O=N;S=$slots;
slot0=D840101942E5AE3B
waitForPlayersSeconds=1
statusFile=$OUT/server.status.json
testFrames=$([ "$FRAMES" = 0 ] && echo 3000 || echo "$FRAMES")
testSpeed=0
deterministic=1
groupSpots=point
pathFollow=exact
pathSearch=classic
projectilePairs=friends-pass
CFG
check=(-checkINI); [ "$FRAMES" = 0 ] || check=()
(cd "$OUT/zh" && guard env COMMANDERS_SERVER_DATA="$OUT/data" nice -n 10 taskset -c "$CPUS" timeout 900 "$SERVER" \
	-setCwd "$OUT/zh" -mod "$MOD" ${check[@]+"${check[@]}"} -authoritativeServer "$OUT/server.cfg") > "$OUT/stdout.txt" 2>&1
echo "exit $?"
if [ "$FRAMES" = 0 ]; then
	grep -a '^INI check: ' "$OUT/stdout.txt" | grep -v ': FILE ' | sort | uniq -c | sort -rn | head -"${LINES_SHOWN:-150}"
	grep -aq '^INI check: done' "$OUT/stdout.txt" || tail -15 "$OUT/stdout.txt"
else
	tail -5 "$OUT/stdout.txt"
	[ -n "${KEEP:-}" ] && cp "$OUT/server.cfg.log" "$KEEP"
	grep -aE 'crc of logic frame' "$OUT/server.cfg.log" | tail -1
	grep -aE 'checksum|game result|game ended|error|assert|crash' "$OUT/server.cfg.log" | head -20
fi
