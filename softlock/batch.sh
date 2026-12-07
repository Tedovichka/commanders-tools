#!/usr/bin/env bash
# A batch of softlock scenarios on a kit, from the editing machine: the stand in one mode, then the scenarios one after another.
#   ./batch.sh <kit name pattern, as v107> node|local <scenario>...
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
KEY="$HOME/.ssh/commanders_buildhost"
[ -f "$HOME/.config/commanders/local.env" ] && . "$HOME/.config/commanders/local.env"
HOST="${BUILDHOST_HOST:?BUILDHOST_HOST=user@address of the build host, in ~/.config/commanders/local.env}"
PATTERN="$1"
MODE="$2"
shift 2
export COPYFILE_DISABLE=1
tar --no-xattrs -C "$HERE" -cf - stand.sh player.mjs scenarios.mjs package.json README.md | ssh -i "$KEY" "$HOST" 'tar -xf - -C ~/commanders-host/softlock/tool'
ssh -i "$KEY" "$HOST" "cd ~/commanders-host/softlock/tool && ./stand.sh node stop; ./stand.sh stop; \
	rm -f ../data/matches/next-game-scenario.txt ../node-data/node-games/next-game-scenario.txt; \
	MODE=$MODE Lobby__RejoinWindowSeconds=60 Lobby__WaitForPlayersSeconds=60 ./stand.sh start \$(ls -t ~/commanders-kits/*$PATTERN*.tar.xz | head -1) | tail -2; \
	[ $MODE = node ] && ./stand.sh node start > /dev/null && sleep 4; true"
for scenario in "$@"; do
	echo "=== $scenario"
	"$HERE/run.sh" "$scenario" > /dev/null 2>&1
	ls -t "$HERE/runs/"*"-$scenario.log" | head -1
done
ssh -i "$KEY" "$HOST" "cd ~/commanders-host/softlock/tool && ./stand.sh node stop; ./stand.sh stop"
