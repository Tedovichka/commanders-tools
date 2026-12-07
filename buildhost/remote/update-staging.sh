#!/usr/bin/env bash
# Puts a kit on the old staging lobby, ~/commanders-host/staging, and starts it again:
#   update-staging.sh <kit .tar.xz, by default the newest in ~/commanders-kits>
#   update-staging.sh --start      the kit already there, started again as it is (after a reboot of the host)
# The lobby listens on TCP 8880 and answers pings on UDP 8887; its games take the UDP ports 8888-8899; its
# database and its games stay in staging/data. The kit before stays in staging/kit.old. Running games end. MAX_GAMES
# (2 by default) is how many games the stand runs at once.
# STAGING_DIR and STAGING_PORT put another stand elsewhere: its pings on STAGING_PORT+7, its games on STAGING_PORT+8
# to +19. The ports of the games are those of the region (Lobby__Regions__0__FirstPort): GameServer__FirstPort is no
# setting, and with it the games of every stand took 8100 and up.
set -euo pipefail
. "$(dirname "$0")/env.sh"
# The real path, which the command lines of its processes show (/home is /var/home here).
mkdir -p "${STAGING_DIR:-$HOME/commanders-host/staging}"
S="$(readlink -f "${STAGING_DIR:-$HOME/commanders-host/staging}")"
PORT="${STAGING_PORT:-8880}"
Z="$(readlink -f "$HOME/commanders-host/zh")"
START_ONLY=false
if [ "${1:-}" = --start ]; then
	START_ONLY=true
	[ -d "$S/kit" ] || { echo "no kit in $S to start" >&2; exit 1; }
else
	KIT="${1:-$(ls -t "$KITS"/commanders-online-server-*.tar.xz | head -1)}"
	case "$KIT" in /*) ;; *) KIT="$KITS/$KIT" ;; esac
	[ -f "$KIT" ] || { echo "no kit $KIT" >&2; exit 1; }
	rm -rf "$S/kit.new"
	mkdir -p "$S/kit.new" "$S/data"
	tar -xf "$KIT" -C "$S/kit.new"
fi
# The lobby of the kit before, and the game servers it started.
for pattern in "$S/kit/lobby-server/Lobby.Server" "$S/kit/game/commanders-server"; do
	pkill -f "^$pattern" 2>/dev/null || true
done
for _ in $(seq 20); do
	pgrep -f "^$S/kit/(lobby-server|game)/" > /dev/null || break
	sleep 1
done
pkill -9 -f "^$S/kit/(lobby-server|game)/" 2>/dev/null || true
if [ "$START_ONLY" = false ]; then
	rm -rf "$S/kit.old"
	[ -d "$S/kit" ] && mv "$S/kit" "$S/kit.old"
	mv "$S/kit.new" "$S/kit"
fi
head -1 "$S/kit/VERSION.txt"
cd "$S/kit"
# TEST_GAMES=true shows the games of the catalog marked testOnly (the mods we have no permission to host): the staging
# lobby is behind the key of its gate, a private stand, never live.
LOBBY_PORT=$PORT LOBBY_DATA="$S/data" GAME_DIR="$Z" PUBLIC_HOST=127.0.0.1 MAX_GAMES=${MAX_GAMES:-2} Lobby__PingListenPort=$((PORT + 7)) \
	Lobby__TestGames=${TEST_GAMES:-false} \
	Lobby__Regions__0__PingPort=$((PORT + 7)) Lobby__Regions__0__FirstPort=$((PORT + 8)) Lobby__Regions__0__LastPort=$((PORT + 19)) \
	setsid nohup ./run-lobby.sh > "$S/lobby.log" 2>&1 < /dev/null &
for _ in $(seq 30); do
	curl -s -o /dev/null "http://127.0.0.1:$PORT/api/ping" && break
	sleep 1
done
curl -s -o /dev/null -w "ping %{http_code}\n" "http://127.0.0.1:$PORT/api/ping" || { tail -20 "$S/lobby.log" >&2; exit 1; }
curl -s "http://127.0.0.1:$PORT/app/" | grep -o '/app/assets/index-[^"]*js' || true
