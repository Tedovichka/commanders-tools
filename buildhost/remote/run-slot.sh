#!/usr/bin/env bash
# Runs a build or a functional test (a match, a CRC test, a browser check) on a free slot of the build host's cores:
#   run-slot.sh <command...>
# Slot a: the desktop's cores (the case below).
# Slot b: the cores of a game node on the same host, at the lowest priority, so that the node wins them whenever it
# needs them.
# Measurements (bench-server, bench-gfx, profiles, fps of a benchmark) stay on the measuring cores under
# bench/server/.lock and never use this. The command gets the cores of its slot in CPUS and the slot in SLOT; a script
# that pins itself to the measuring cores should take CPUS instead. With every slot busy it waits for the first that frees. The lock is held by flock, not by the command
# (-o), so a stand that a test leaves running does not keep the slot.
set -uo pipefail
D="$HOME/commanders-host/bench/slots"
mkdir -p "$D"
[ $# -gt 0 ] || { echo "usage: run-slot.sh <command...>" >&2; exit 2; }
BUSY=75
announced=0
while :; do
	for slot in a b; do
		case $slot in
			a) cpus=0-7; niceness=0 ;;
			b) cpus=8-15,22-27; niceness=19 ;;
		esac
		flock -n -o -E $BUSY "$D/$slot.lock" \
			env CPUS="$cpus" SLOT="$slot" nice -n "$niceness" taskset -c "$cpus" "$@"
		rc=$?
		[ $rc -ne $BUSY ] && exit $rc
	done
	[ $announced = 0 ] && { echo "run-slot: both slots busy, waiting" >&2; announced=1; }
	sleep 3
done
