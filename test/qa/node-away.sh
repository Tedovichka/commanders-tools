#!/usr/bin/env bash
# A game node of the QA gone away as a machine goes: its Lobby.Server and its game servers killed at once (SIGKILL),
# for the case node-away of qa.mjs (on the host, through distrobox-host-exec) and for the cleanup of run-qa.sh after:
#   node-away.sh <pid of the node> <data folder of the node>
# Its game servers are the processes of the kit's commanders-server, and their bwrap, that have files of the node's
# folder open or name it.
set -uo pipefail
PID="$1"; DATA="$(readlink -f "$2")"
killed=()
if grep -q "Lobby.Server" "/proc/$PID/cmdline" 2>/dev/null && kill -9 "$PID" 2>/dev/null; then
	killed+=("node $PID")
fi
for p in $(pgrep -f "kit/game/commanders-server|^bwrap "); do
	if grep -qF "$DATA" "/proc/$p/cmdline" 2>/dev/null || ls -l "/proc/$p/fd" 2>/dev/null | grep -qF "$DATA"; then
		kill -9 "$p" 2>/dev/null && killed+=("game server $p")
	fi
done
echo "killed: ${killed[*]:-nothing}"
