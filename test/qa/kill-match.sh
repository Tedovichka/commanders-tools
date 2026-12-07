#!/usr/bin/env bash
# The server of one match of a test stand killed, as a crash would: the game server host of the lobby forks a child
# for each match, with the command line of the host, so the child is found by its open files in the folder of the
# match, and only it is killed (SIGKILL). Runs on the host (distrobox-host-exec from the box).
#   kill-match.sh <match id without dashes> [stand folder, ~/commanders-host/relcheck]
ID="$1"; STAND="${2:-$HOME/commanders-host/relcheck}"
# The open files name the real folder of the matches (a stand of the suite links data/ to a short path).
DATA="$(readlink -f "$STAND/data")"
# Only a forked match server: a commanders-server whose parent is a commanders-server too (the host itself has
# bwrap for a parent), and whose open files are in the folder of this match.
for child in $(pgrep -x commanders-serv); do
	parent=$(ps -o ppid= -p "$child" | tr -d ' ')
	[ "$(ps -o comm= -p "$parent" 2>/dev/null)" = commanders-serv ] || continue
	if ls -l "/proc/$child/fd" 2>/dev/null | grep -q "$DATA/matches/$ID/"; then
		kill -KILL "$child" && echo "killed $child, the server of match $ID (forked by the host $parent)"
		exit 0
	fi
done
echo "no server of match $ID found" >&2
exit 1
