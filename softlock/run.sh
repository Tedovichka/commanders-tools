#!/usr/bin/env bash
# Runs a softlock scenario on the stand of the build host (stand.sh), from the editing machine: ./run.sh <scenario>
# The log goes to runs/<date>-<scenario>.log here and there.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
KEY="$HOME/.ssh/commanders_buildhost"
[ -f "$HOME/.config/commanders/local.env" ] && . "$HOME/.config/commanders/local.env"
HOST="${BUILDHOST_HOST:?BUILDHOST_HOST=user@address of the build host, in ~/.config/commanders/local.env}"
export COPYFILE_DISABLE=1
tar --no-xattrs -C "$HERE" -cf - stand.sh player.mjs scenarios.mjs package.json | ssh -i "$KEY" "$HOST" 'tar -xf - -C ~/commanders-host/softlock/tool'
NAME="$(date +%Y%m%d-%H%M%S)-$1"
mkdir -p "$HERE/runs"
# On the host, not in a distrobox: the scenarios find the game servers by /proc, which a rootless box cannot read.
ssh -i "$KEY" "$HOST" "mkdir -p ~/commanders-host/softlock/runs && cd ~/commanders-host/softlock/tool && \
	LOBBY_STOP=${LOBBY_STOP:-} taskset -c 16-21 ~/work/toolchain/node/bin/node scenarios.mjs $1 2>&1 | tee ~/commanders-host/softlock/runs/$NAME.log" | tee "$HERE/runs/$NAME.log"
