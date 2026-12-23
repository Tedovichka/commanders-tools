#!/usr/bin/env bash
# The browser check of C&C Generals on the Zero Hour engine on the staging stand (staging.commanders-online.net), on the
# Linux test machine: the scenario of generals-scenario.txt to the stand's local node for its next game, a match of
# coord-generals.mjs in Chromium (muted, on the shared GPU lock), then generals-shots.py against the references in
# generals-ref/. Pictures and logs in <out>.
#   generals-check.sh <out dir> [--make]
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
OUT="$(mkdir -p "$1" && readlink -f "$1")"; shift
VM=(ssh -i "$HOME/.ssh/commanders_vm" -p 2223 -o UserKnownHostsFile="$HOME/.ssh/known_hosts_staging_vm" commanders@127.0.0.1)
# The game goes to the local node of the stand first (priority 1): its folder of games of the color it runs.
COLOR="$("${VM[@]}" 'basename "$(readlink /srv/commanders-local-node/current)"')"
"${VM[@]}" "cat > /tmp/generals-scenario.txt && sudo -n -u commanders-node cp /tmp/generals-scenario.txt /srv/commanders-local-node/data/node-games-$COLOR/next-game-scenario.txt" < "$HERE/generals-scenario.txt"
rm -rf "$OUT/profile" "$OUT/shots"
mkdir -p "$OUT/profile" "$OUT/shots"
ln -sfn "$PW_MODULES" "$OUT/node_modules"
cp "$HERE/coord-generals.mjs" "$OUT/"
flock -s "$LT/gpu.lock" distrobox enter commanders-web -- nice -n 19 taskset -c "$CPUS" timeout 400 \
	node "$OUT/coord-generals.mjs" "${LOBBY:-https://staging.commanders-online.net}" "$OUT/shots" "$OUT/profile" first chrome > "$OUT/run.out" 2>&1
echo "match: exit $? ($(tr -cd '\11\12\15\40-\176' < "$OUT/run.out" | grep -E '^\[[0-9:]{8}\]' | tail -1 | cut -c1-160))"
# A scenario that no game took stays for none.
"${VM[@]}" "sudo -n -u commanders-node rm -f /srv/commanders-local-node/data/node-games-$COLOR/next-game-scenario.txt"
python3 -I "$HERE/generals-shots.py" "$OUT/shots" "$HERE/generals-ref" "$@"
