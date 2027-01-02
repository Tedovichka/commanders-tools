#!/usr/bin/env bash
# Sets up, once, a small game node beside a lobby, on its machine (the VPS, or the staging stand for a try): the lobby
# gives it the new games first (NODE_PRIORITY), up to MAX_GAMES games and MAX_PLAYERS people, and the next ones go to the
# other nodes. deploy.sh copies it there with node-release.sh and runs it as the user of the deploys, who has sudo:
#   bash local-node-setup.sh <folder of the lobby's kit> < node.env
# stdin is the node's node.env (run-node.sh's settings): NODE_NAME, MAX_GAMES, MAX_PLAYERS, NODE_PRIORITY, LOBBY_URL (the
# lobby at a loopback address), COUNTRY, GAME_DIR (a Zero Hour folder that the user commanders-node can read),
# Node__FirstPort, Node__LastPort, Node__RelayPort (free on the machine), the game servers' settings of the other nodes.
# The node: /srv/commanders-local-node (NODE_ROOT), the services commanders-local-node@blue and @green (NODE_UNIT) as the
# system user commanders-node, which cannot read the lobby's folder. Its games get a lower share of the processors than
# the lobby, and at most MEMORY_MAX of memory (5500M) for both colors together, so that the kernel stops a game, not the lobby.
# Later deploys: node-release.sh copy, start and switch, by deploy.sh after the lobby restarted.
set -euo pipefail
KIT="$(cd "${1:?local-node-setup.sh <folder of the lobby kit> < node.env}" && pwd -P)"
HERE="$(cd "$(dirname "$0")" && pwd -P)"
export NODE_ROOT="${NODE_ROOT:-/srv/commanders-local-node}"
export NODE_UNIT="${NODE_UNIT:-commanders-local-node}"
export NODE_OWNER=commanders-node
ROOT="$NODE_ROOT"
MEMORY_MAX="${MEMORY_MAX:-5500M}"
ENV="$(cat)"
NAME="$(cat "$KIT/.deployed-kit" 2>/dev/null || true)"
[ -n "$NAME" ] || NAME="$(sed -n 's/.*(\(v[0-9]*\)).*/\1/p' "$KIT/VERSION.txt" | head -1)"
[ -f "$KIT/run-node.sh" ] && [ -s "$KIT/data/node-key" ] || { echo "$KIT is not a lobby's kit with its node key" >&2; exit 1; }
grep -q NODE_UNIT "$KIT/install-node-colors.sh" || { echo "$KIT has an install-node-colors.sh of before NODE_UNIT" >&2; exit 1; }
[ -z "$(readlink "$ROOT/current" 2>/dev/null || true)" ] || { echo "$ROOT has its node already" >&2; exit 1; }
GAME_DIR="$(sed -n 's/^GAME_DIR=//p' <<<"$ENV" | tail -1)"
[ -n "$GAME_DIR" ] || { echo "node.env names no GAME_DIR" >&2; exit 1; }
command -v rsync >/dev/null && command -v bwrap >/dev/null || { echo "the node needs rsync and bwrap" >&2; exit 1; }

id commanders-node >/dev/null 2>&1 || sudo useradd --system --home-dir "$ROOT" --no-create-home --shell /usr/sbin/nologin commanders-node
sudo -u commanders-node test -r "$GAME_DIR/INIZH.big" || { echo "commanders-node cannot read $GAME_DIR/INIZH.big" >&2; exit 1; }
sudo install -d -o commanders-node -g commanders-node -m 755 "$ROOT" "$ROOT/releases"
sudo install -d -o commanders-node -g commanders-node -m 700 "$ROOT/data"
sudo install -o commanders-node -g commanders-node -m 600 "$KIT/data/node-key" "$ROOT/data/node-key"
printf '%s\n' "$ENV" | sudo install -o commanders-node -g commanders-node -m 644 /dev/stdin "$ROOT/node.env"

bash "$HERE/node-release.sh" copy "$NAME" "$KIT"
sudo NODE_UNIT="$NODE_UNIT" bash "$ROOT/releases/$NAME/install-node-colors.sh" "$ROOT" commanders-node
sudo mkdir -p "/etc/systemd/system/$NODE_UNIT@.service.d"
printf '[Service]\nNice=5\nCPUWeight=50\nMemoryMax=%s\nOOMScoreAdjust=500\n' "$MEMORY_MAX" \
	| sudo tee "/etc/systemd/system/$NODE_UNIT@.service.d/limits.conf" >/dev/null
sudo systemctl daemon-reload
bash "$HERE/node-release.sh" bound
sudo -u commanders-node ln -sfn "releases/$NAME" "$ROOT/blue"
sudo -u commanders-node ln -sfn blue "$ROOT/current"
sudo systemctl enable --now "$NODE_UNIT@blue" 2>&1 | grep -v '^Created symlink' || true
sleep 3
systemctl is-active "$NODE_UNIT@blue" >/dev/null || { sudo journalctl -u "$NODE_UNIT@blue" --no-pager -n 20 >&2; exit 1; }
echo "$NODE_UNIT@blue: active, $NAME; node.env: $(tr '\n' ' ' <<<"$ENV")"
