#!/usr/bin/env bash
# Imitation then PPO of full control in the background on the build host, which a dropped SSH connection does not stop.
#   launch_full.sh bc <run name> <data folder> [bc.py arguments...]
#   launch_full.sh ppo <run name> <server> <init net> [train_full.py arguments...]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
KIND="$1"; NAME="$2"; shift 2
PATCH=~/commanders-host/test-kits/commanders-online-server-beta-v218-c9240bef/game/patch
ZH="$(readlink -f ~/commanders-host/zh)"
OUT=/srv/games/commanders/rl/$NAME
mkdir -p "$OUT"
cd "$HERE"
if [ "$KIND" = bc ]; then
	DATA="$1"; shift
	setsid nohup nice -n 10 ~/commanders-rl/venv/bin/python bc.py --data "$DATA" --out "$OUT" "$@" > "$OUT/stdout.txt" 2>&1 < /dev/null &
else
	SERVER="$1"; INIT="$2"; shift 2
	setsid nohup nice -n 10 ~/commanders-rl/venv/bin/python train_full.py --server "$SERVER" --patch "$PATCH" --zh "$ZH" --out "$OUT" \
		--init "$INIT" "$@" > "$OUT/stdout.txt" 2>&1 < /dev/null &
fi
echo "$!" > "$OUT/pid"
echo "started $KIND $NAME as $(cat "$OUT/pid")"
