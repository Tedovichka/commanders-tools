#!/bin/bash
# pairs.sh <tour> <seconds> <army> <enemy> [<army> <enemy>...]: tours of several armies, two pairs at a time, then what differs
cd "$(dirname "$0")"; T=$1; SEC=$2; shift 2; O=${OUT:-/tmp/lab-pairs}; mkdir -p "$O"
while [ $# -gt 0 ]; do
	for s in 0 2; do
		[ $# -gt 0 ] || break
		(SLOT=$s ./lab.sh run reference "$T" "$1" "$2" "$SEC" & SLOT=$((s + 1)) ./lab.sh run server "$T" "$1" "$2" "$SEC"; wait; ./lab.sh compare "$T" "$1") > "$O/$T-$1.txt" 2>&1 &
		shift 2
	done; wait
done
