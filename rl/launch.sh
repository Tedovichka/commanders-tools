#!/usr/bin/env bash
# A training run in the background on the build host, which a dropped SSH connection does not stop.
#   launch.sh <run name> <server binary> [train.py arguments...]
# The code is the folder of this script; the run goes to OUT below (rl/<run name> on the data disk).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
NAME="$1"; SERVER="$2"; shift 2
PATCH=~/commanders-host/test-kits/commanders-online-server-beta-v218-c9240bef/game/patch
ZH="$(readlink -f ~/commanders-host/zh)"
OUT=/srv/games/commanders/rl/$NAME
mkdir -p "$OUT"
cd "$HERE"
setsid nohup nice -n 10 ~/commanders-rl/venv/bin/python train.py --server "$SERVER" --patch "$PATCH" --zh "$ZH" --out "$OUT" "$@" \
	> "$OUT/stdout.txt" 2>&1 < /dev/null &
echo "$!" > "$OUT/pid"
echo "started $NAME as $(cat "$OUT/pid")"
