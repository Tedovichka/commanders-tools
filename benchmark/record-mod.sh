#!/usr/bin/env bash
# The recordings of the BENCHMARK of the settings for the games beside the Community Patch, on the build host from the
# editing machine: a battle of each game's own armies, which its players' clients play and measure.
#   benchmark/record-mod.sh <kit folder on the build host> <game id>...     every game of the inputs without an id
# The game server of the kit fights the same melee on Destruction Station for each of them (its scenario "melee": 8 armies
# of 200 units in a ring around the middle, 300 more each from 1300 out, the units taken from the data of the game), of
# computer players with no money, seed 1386894552, deterministic. Seconds 2 to 62 of it become
# ~/commanders-kits/inputs/benchmark/bench-<id>-p<protocol>-v2.bin.gz, which make-kit.sh takes into its next kit. The lobby
# offers a recording for the games whose data checksum it carries, so a new build of a mod needs a new one (REPLACE=1).
# A mod whose data are those of another game (the checksum of the Community Patch) plays that one's recording: none is made.
# CPUS (0-7) are the cores; SERVER=<file there> is another build of the game server than the kit's. The runs: ~/commanders-host/bench/record/mods/<id> there, without the raw broadcast.
set -euo pipefail
TOOLS="$(cd "$(dirname "$0")/.." && pwd -P)"
[ $# -ge 1 ] || { sed -n 2,5p "$0" >&2; exit 2; }
KIT="$1"; shift
. "$TOOLS/buildhost/common.sh"
TOOL=commanders-host/bench/record/tool
tar --no-xattrs -C "$TOOLS" -cf - benchmark/make-benchmark.py benchmark/camera-melee.txt benchmark/remote/record-mod.sh \
	| "${SSH[@]}" "mkdir -p $TOOL && tar -xf - -C $TOOL --strip-components=1"
"${SSH[@]}" "REPLACE=${REPLACE:-0} CPUS=${CPUS:-0-7} PORT=${PORT:-8650} SERVER=${SERVER:-} WW2_MAP='${WW2_MAP:-}' GENERALS_MAP='${GENERALS_MAP:-}' bash $TOOL/remote/record-mod.sh $(printf '%q ' "$KIT" "$@")" < /dev/null
