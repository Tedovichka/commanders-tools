#!/usr/bin/env bash
# Inside the machine of the staging stand, as its administrator (commanders, with sudo), once its files came (the kit of
# full-kit.sh in ~/commanders-server, and without site/ in /srv/commanders-node/releases/<kit>; /srv/zerohour as in the
# node's VM): the lobby as a service of commanders, as on the VPS, and the game node as the colors of commanders-node, as
# in the node's VM, with the live node's settings of its game servers, 5 games at once and the lobby of this machine.
#   setup-vm.sh <kit>
set -euo pipefail
KIT="${1:?setup-vm.sh <kit>}"
ROOT=/srv/commanders-node
[ -f "$ROOT/releases/$KIT/run-node.sh" ] || { echo "no $ROOT/releases/$KIT" >&2; exit 1; }
mkdir -p ~/.config/systemd/user ~/commanders-server/data
cat > ~/.config/systemd/user/commanders-lobby.service <<'EOF'
[Unit]
Description=Commanders Online lobby of the staging stand (staging.commanders-online.net), its games on its node

[Service]
ExecStart=/home/commanders/commanders-server/run-lobby.sh
Environment="REGION_NAME=North America"
Environment="LOCAL_GAMES=0"
Environment="COUNTRY=US"
Environment="REPLAY_HIDDEN_LOGINS=(stage|mac|pad|and|native|modchrome)[0-9]+"
KillMode=process
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable --now commanders-lobby 2>&1 | grep -v '^Created symlink' || true
for i in $(seq 1 60); do
	[ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 http://127.0.0.1:5080/api/ping)" = 204 ] && { echo "lobby up after $i s"; break; }
	sleep 1
done
[ -s ~/commanders-server/data/node-key ] || { echo "the lobby made no data/node-key" >&2; exit 1; }
# 10 ports: each color gets 5 (run-node.sh), so 5 games at once, and 10 for a moment while a deploy drains the old color.
sudo -u commanders-node tee "$ROOT/node.env" > /dev/null <<'EOF'
GAME_DIR=/srv/zerohour
NODE_NAME=staging
MAX_GAMES=5
Node__FirstPort=9000
Node__LastPort=9009
LOBBY_URL=http://127.0.0.1:5080
Lobby__GameServer__Settings__pathSearch=classic
Lobby__GameServer__Settings__pathFollow=exact
Lobby__GameServer__Settings__groupSpots=point
EOF
sudo install -o commanders-node -g commanders-node -m 600 ~/commanders-server/data/node-key "$ROOT/data/node-key"
sudo bash "$ROOT/releases/$KIT/install-node-colors.sh" "$ROOT" commanders-node
# 8 GB for the lobby, this node and the small one beside the lobby (local-node-setup.sh, 3000M).
sudo mkdir -p /etc/systemd/system/commanders-node@.service.d
printf '[Service]\nMemoryMax=3500M\nOOMScoreAdjust=300\n' | sudo tee /etc/systemd/system/commanders-node@.service.d/limits.conf > /dev/null
sudo systemctl daemon-reload
sudo -u commanders-node ln -sfn "releases/$KIT" "$ROOT/blue"
sudo -u commanders-node ln -sfn blue "$ROOT/current"
sudo systemctl enable --now commanders-node@blue 2>&1 | grep -v '^Created symlink' || true
for i in $(seq 1 30); do
	journalctl --user -u commanders-lobby --since '-3 min' --no-pager | grep -q 'Node staging-blue connected' && { echo "node staging-blue connected after $((i * 2)) s"; break; }
	sleep 2
done
systemctl is-active commanders-node@blue
journalctl --user -u commanders-lobby --since '-3 min' --no-pager | grep -o 'Node staging-blue.*' | tail -2
