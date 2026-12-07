#!/usr/bin/env bash
# The melee of the recordings bench-gfx-p<protocol>-v2, on the build host: 8 armies packed in a ring around the middle of
# Destruction Station, in contact from the first second, fought by the game server deterministically, its broadcast
# recorded to a file. record-benchmark.sh on the editing machine runs it for a commit and makes the recording of its protocol.
#   record-melee.sh <server bin dir> <out dir> [units per army, 400] [first second, 2] [seconds, 118] [reserve per army, 0]
# The server bin dir holds commanders-server and fake-clients of one commit, as bench/server/bin/<commit>; the
# recording takes its protocol and its broadcast. A functional run: it goes through run-slot.sh, on the cores of its
# slot. Beside the recording in the out dir: server.cfg and its log, which make-benchmark.py reads, the scenario, and
# report.py's report of the battle (objects every 10 s of game). The inputs:
# - map Destruction Station (the flattest middle of the official maps with 8 starts, map-survey.py), all 8 starts;
# - USA, China and GLA in turn, seed 1386894552; the armies of gen-armies.py --ring --dense 0.85, front rows 150 from
#   the middle of the starts; a reserve of more units of each army from 1300 out (gen-armies.py --reserve), which the
#   attack-moves bring into the fight over the first minute; a base of four structures at each start;
# - the server orders every army to attack-move to the middle 1 s after the scenario and again every 20 s; the 8 test
#   clients only play;
# - the server deterministic, with the Community Patch of PATCH (record-benchmark.sh: the kits' own; battle.sh has a
#   default), whose data checksum the recording carries; UDP port PORT (8645).
set -euo pipefail
[ $# -ge 2 ] || { sed -n 2,5p "$0" >&2; exit 2; }
BIN="$(cd "$1" && pwd -P)"
OUT="$2"
UNITS="${3:-400}"
FROM="${4:-2}"
LENGTH="${5:-118}"
RESERVE="${6:-0}"
TOOL="$(cd "$(dirname "$0")" && pwd -P)"
[ -f "$TOOL/battle.sh" ] && [ -f "$TOOL/gen-armies.py" ] && [ -f "$TOOL/map-survey.py" ] || { echo "battle.sh, gen-armies.py and map-survey.py go beside this" >&2; exit 1; }
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd -P)"
exec "$HOME/commanders-host/build-infra/bin/run-slot.sh" env \
	SERVER="$BIN/commanders-server" CLIENTS="$BIN/fake-clients" OUT="$OUT" SEED=1386894552 \
	MAP="maps/destruction station" MAP_SIZE=208786 RING="Destruction Station" DENSE=0.85 INNER=150 RESERVE="$RESERVE" RESERVE_FROM=1300 \
	SERVER_ORDERS=1 ATTACK=1 EVERY=20 PORT="${PORT:-8645}" GAME_SECONDS=$((FROM + LENGTH + 2)) FIGHT_FROM="$FROM" \
	EXTRA="deterministic=1;broadcastFile=$OUT/broadcast.raw;broadcastFileFrom=$FROM;broadcastFileSeconds=$LENGTH" \
	bash -c 'CPUS_SERVER="$CPUS" CPUS_CLIENTS="$CPUS" exec "$0" 8 "$1" 240' "$TOOL/battle.sh" "$UNITS"
