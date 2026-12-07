#!/usr/bin/env bash
# The lobby of a kit for the softlock tests, on the build host, in ~/commanders-host/softlock: TCP 8670, pings on UDP
# 8677, games on UDP 8671-8689, pinned to the measuring cores with its game servers. Games without the tunnel: the test
# clients send their UDP straight to the game servers. Desktop clients (no site build) and solo games against bots
# are allowed, for the scripted players of player.mjs.
#   stand.sh start [kit .tar.xz, the newest of ~/commanders-kits]    unpacks the kit when it is another, and starts
#   stand.sh stop | restart                                           the lobby and its game servers / the lobby again
#   stand.sh node start|stop                                          a game node of the kit for this lobby (node scenarios)
# MODE=node: the lobby with its tunnel (nodes need it) and no games of its own, LOCAL_GAMES=0, for a node of the same
# kit on UDP 8690-8699. More settings of the lobby go through the environment (Lobby__RejoinWindowSeconds=60). The
# mode and those settings are kept in mode.env, so that restart brings the lobby back as it was.
set -euo pipefail
S="$(mkdir -p "$HOME/commanders-host/softlock" && readlink -f "$HOME/commanders-host/softlock")"
Z="$(readlink -f "$HOME/commanders-host/zh")"
CPUS="${CPUS:-16-21}"

# As systemd stops the live lobby: SIGTERM, then the wait for its end (90 s at most), so that a restart never runs
# two lobbies at once. The lobby log notes how long it took. LOBBY_STOP=kill: SIGKILL, as a lobby that crashes.
stop_lobby() {
	pgrep -f "^$S/kit/lobby-server/" > /dev/null || return 0
	local start=$SECONDS signal=TERM
	[ "${LOBBY_STOP:-}" = kill ] && signal=KILL
	echo "$(date +%H:%M:%S.%3N) stand.sh: SIG$signal to the lobby" >> "$S/lobby.log"
	pkill -$signal -f "^$S/kit/lobby-server/Lobby.Server" 2>/dev/null || true
	for _ in $(seq 180); do pgrep -f "^$S/kit/lobby-server/" > /dev/null || break; sleep 0.5; done
	pkill -9 -f "^$S/kit/lobby-server/" 2>/dev/null || true
	echo "$(date +%H:%M:%S.%3N) stand.sh: the lobby ended $((SECONDS - start)) s after SIG$signal" >> "$S/lobby.log"
}
stop_games() {
	pkill -9 -f "^$S/kit/game/commanders-server" 2>/dev/null || true
	pkill -9 -f "^$S/node/game/commanders-server" 2>/dev/null || true
}
start_lobby() {
	mkdir -p "$S/data"
	cd "$S/kit"
	# shellcheck disable=SC1091
	[ -f "$S/mode.env" ] && . "$S/mode.env"
	local tunnel=0 local_games=1
	[ "${MODE:-}" = node ] && tunnel=1 local_games=0
	GAME_TUNNEL=$tunnel LOCAL_GAMES=$local_games \
	LOBBY_PORT=8670 LOBBY_DATA="$S/data" GAME_DIR="$Z" PUBLIC_HOST=127.0.0.1 MAX_GAMES="${MAX_GAMES:-4}" \
		Lobby__PingListenPort=8677 Lobby__Regions__0__PingPort=8677 Lobby__Regions__0__FirstPort=8671 Lobby__Regions__0__LastPort=8689 \
		Lobby__AllowDesktopClients=true Lobby__AllowSoloGames=true Logging__Console__TimestampFormat="HH:mm:ss.fff " \
		taskset -c "$CPUS" setsid nohup ./run-lobby.sh >> "$S/lobby.log" 2>&1 < /dev/null &
	for _ in $(seq 40); do curl -s -o /dev/null http://127.0.0.1:8670/api/ping && break; sleep 0.5; done
	curl -s -o /dev/null -w "lobby on 8670: %{http_code}\n" http://127.0.0.1:8670/api/ping
}

case "${1:-}" in
	start)
		KIT="${2:-$(ls -t "$HOME"/commanders-kits/commanders-online-server-*.tar.xz | head -1)}"
		if [ "$(cat "$S/kit.name" 2>/dev/null)" != "$(basename "$KIT")" ]; then
			stop_lobby
			stop_games
			rm -rf "$S/kit"
			mkdir -p "$S/kit"
			tar -xf "$KIT" -C "$S/kit"
			basename "$KIT" > "$S/kit.name"
		fi
		head -1 "$S/kit/VERSION.txt"
		pgrep -f "^$S/kit/lobby-server/" > /dev/null && { echo "the lobby runs already"; exit 0; }
		# Without settings in the environment, those of the last start stay.
		if env | grep -qE '^(MODE|Lobby__[A-Za-z_]+)='; then
			env | grep -E '^(MODE|Lobby__[A-Za-z_]+)=' | sed 's/^/export /' > "$S/mode.env"
		fi
		start_lobby
		;;
	stop)
		stop_lobby
		stop_games
		;;
	restart)
		stop_lobby
		start_lobby
		;;
	node)
		# A game node of the same kit, connected to this lobby with its key, for the games that the lobby gives it.
		case "${2:-}" in
			start)
				# A node that runs already goes first: its folder is made again.
				pkill -f "^$S/node/lobby-server/Lobby.Server" 2>/dev/null || true
				for _ in $(seq 20); do pgrep -f "^$S/node/lobby-server/" > /dev/null || break; sleep 0.5; done
				rm -rf "$S/node"
				cp -a "$S/kit" "$S/node"
				cd "$S/node"
				# Never the default LOBBY_URL of run-node.sh, which is the live service.
				LOBBY_URL=http://127.0.0.1:8670 NODE_KEY="$(cat "$S/data/node-key")" NODE_NAME=softlock-node GAME_DIR="$Z" MAX_GAMES=2 \
					LOBBY_DATA="$S/node-data" Node__FirstPort=8690 Node__LastPort=8699 Node__RelayPort=8669 Logging__Console__TimestampFormat="HH:mm:ss.fff " \
					taskset -c "$CPUS" setsid nohup ./run-node.sh >> "$S/node.log" 2>&1 < /dev/null &
				sleep 3
				tail -3 "$S/node.log"
				;;
			stop)
				pkill -f "^$S/node/lobby-server/Lobby.Server" 2>/dev/null || true
				;;
			kill)
				# The node dies at once, as a machine that goes down; its game servers die with it.
				pkill -9 -f "^$S/node/lobby-server/Lobby.Server" 2>/dev/null || true
				pkill -9 -f "^$S/node/game/commanders-server" 2>/dev/null || true
				;;
		esac
		;;
	*)
		echo "stand.sh start [kit] | stop | restart | node start|stop" >&2
		exit 2
		;;
esac
