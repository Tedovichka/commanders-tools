#!/usr/bin/env bash
# The lobby service of a test stand of the suite started again, as a restart of the service does it, for the cases
# lobby-restart and lobby-restart-ended of qa.mjs (which run this on the host through distrobox-host-exec):
#   restart-lobby.sh <stand folder> [port, unused: the stand knows its own]
# Its Lobby.Server gets SIGTERM and is started again by the stand's own start-lobby.sh (stand.sh), with the same
# settings and timers, its log going on in <stand>/lobby.log. The game servers are left to do what they do; the lines
# say how many still run. Only the stand's own processes are touched, found by the paths of their programs.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
S="$(readlink -f "$1")"
[ -x "$S/start-lobby.sh" ] || { echo "no stand $S" >&2; exit 1; }
PORT="$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["port"])' "$S/stand.json")"

# The PIDs of the stand's programs of one kind: lobby-server or game.
of() {
	local pid
	for pid in $(pids_under "$S/kit/$1"); do
		[ "$(basename "$(tr '\0' '\n' < "/proc/$pid/cmdline" 2>/dev/null | head -1)")" != bwrap ] && echo "$pid"
	done
}
count() { of "$1" | grep -c . || true; }

echo "game servers before: $(count game)"
T0=$(date +%s.%N)
LOBBY="$(of lobby-server | tr '\n' ' ')"
[ -n "${LOBBY// }" ] || { echo "no lobby of $S runs" >&2; exit 1; }
kill -TERM $LOBBY
for _ in $(seq 200); do
	[ -z "$(of lobby-server | head -1)" ] && break
	sleep 0.1
done
if [ -n "$(of lobby-server | head -1)" ]; then
	kill -KILL $(of lobby-server) 2>/dev/null || true
	echo "the lobby did not exit within 20 s of SIGTERM: SIGKILL"
else
	echo "the lobby exited $(python3 -c "import time; print(round(time.time() - $T0, 2))") s after SIGTERM"
fi
echo "game servers with the lobby down: $(count game)"
"$S/start-lobby.sh"
for _ in $(seq 120); do
	curl -s -o /dev/null "http://127.0.0.1:$PORT/api/ping" && break
	sleep 0.25
done
echo "lobby back: HTTP $(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/app/"), game servers: $(count game)"
