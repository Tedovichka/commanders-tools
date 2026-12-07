#!/usr/bin/env bash
# An ephemeral test stand of a kit on the build host, for the suite (README.md) or by hand:
#   stand.sh up <name> <port base | auto> <kit .tar.xz | vN | newest>
#   stand.sh down <name | folder> [--purge]
#   stand.sh node-up <name> / node-down <name>     a game node of the stand (the case node-away)
#   stand.sh list
# The stand is <STANDS_DIR>/<name> (STANDS_DIR: the run's stands/ under suite.sh, else ~/commanders-host/test-runs/stands):
# - its kit: hard links of the kit unpacked once in ~/commanders-host/test-kits (read only);
# - its game folder: zh/, links to the Steam game with a Maps folder of its own (lib/common.sh zh_view), never the Steam
#   folder itself; and the lobby runs with the Steam folder mounted read only (guard), whatever it does;
# - its lobby on TCP <base>, pings on UDP <base>+7, its games on UDP <base>+8..+15, a node's on +16..+19, the network
#   proxy of the QA on TCP <base>+1;
# - its database and matches in data/: while it runs a link to ~/commanders-host/ts/<base>, moved into the stand
#   when it goes down. The lobby puts the socket of its host of game servers in data/matches, and a path of 108 bytes or
#   more sends it to /tmp, where the sandbox of the host cannot see the matches (no game starts): the path stays short;
# - MAX_GAMES games at once (6 by default), on the cores of CPUS at nice NICE (never 16-21);
# - the short timers of a test stand (TIMERS below; STAND_ENV="Key=value ..." adds or changes settings of the lobby).
# A port base is taken only when nothing listens on any port of its block and no stand of the suite holds it
# (~/commanders-host/test-ports); 8860, 8880, 8900, 8930, 8950, 8970, 8990, 9020 and 9060 belong to other stands.
# stand.json of the stand has its ports and timers, which the cases read for what they expect.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/lib/common.sh"
STANDS_DIR="${STANDS_DIR:-$RUNS/stands}"
MAX_GAMES="${MAX_GAMES:-6}"
# The waits of a test stand, short: the cases expect what stand.json says. Keys a kit does not know yet are ignored by
# its lobby (voteWait…timeout come with Lobby conn/players, 777888c).
TIMERS=(RejoinWindowSeconds=20 WaitForPlayersSeconds=20 SpectatorDelaySeconds=5 VoteWaitSeconds=10 PauseSeconds=10
	PauseRequestSeconds=5 LostAfterSeconds=3 TimeoutSeconds=6)
# STAND_ENV may set a timer otherwise (Lobby__RejoinWindowSeconds=60): stand.json says what the stand has.
for t in ${STAND_ENV:-}; do
	key="${t#Lobby__}"
	[ "$key" = "$t" ] && continue
	for i in "${!TIMERS[@]}"; do [ "${TIMERS[$i]%%=*}" = "${key%%=*}" ] && TIMERS[$i]="$key"; done
done
# The games of a stand run TIME_SCALE times as fast as the real time (4 by default, TIME_SCALE=1 for real time; STAND_ENV
# Lobby__GameServer__TimeScale=N too): the same frames sooner, the CRC the same. Only with a game server that knows the key
# timeScale (commanders/main from net/time-scale), as an older one stops at a key it does not know: 1 with it. stand.json
# says it.
TIME_SCALE="${TIME_SCALE:-4}"
for t in ${STAND_ENV:-}; do [ "${t%%=*}" = Lobby__GameServer__TimeScale ] && TIME_SCALE="${t#*=}"; done
# Many test accounts from one address in a minute: the sign-ups of a run are not an attack. A stand offers the games for
# test stands only too (testOnly of games.json: mods we may not host yet).
EXTRA=(AuthRequestsPerMinute=1000 MaxFailedLoginsPerAddress=1000 TestGames=true)
TAKEN=" 8820 8840 8860 8880 8900 8930 8950 8970 8990 9020 9060 "

port_free() {
	local base="$1" p
	case "$TAKEN" in *" $base "*) return 1 ;; esac
	# Listening TCP and every UDP socket (a TIME-WAIT of a stand gone does not hold a port).
	for p in $( (ss -Hltn; ss -Haun) | awk '{print $4}' | sed -n 's/.*:\([0-9]*\)$/\1/p' | sort -un); do
		[ "$p" -ge "$base" ] && [ "$p" -le $((base + 19)) ] && return 1
	done
	return 0
}

# reserve <base | auto> <stand dir>: the port base taken for the stand, printed.
reserve() {
	local want="$1" dir="$2" base holder
	mkdir -p "$PORTS"
	(
		flock 7
		for base in $([ "$want" = auto ] && seq 10100 20 31980 || echo "$want"); do
			if [ -f "$PORTS/$base" ]; then
				holder="$(cat "$PORTS/$base")"
				# A block stays taken while its stand runs, or for 10 minutes after it was taken (the stand is coming
				# up); after that a stand whose processes are gone (a run that was killed) leaves it free again.
				[ -n "$(find "$PORTS/$base" -mmin -10)" ] && continue
				[ -n "$(pids_under "$holder" | head -1)" ] && continue
			fi
			port_free "$base" || continue
			echo "$dir" > "$PORTS/$base"
			echo "$base"
			exit 0
		done
		exit 1
	) 7> "$PORTS/.lock" || die "no free port block ($want)"
}

release() {
	local dir="$1" f
	for f in "$PORTS"/[0-9]*; do
		[ -f "$f" ] && [ "$(cat "$f")" = "$dir" ] && rm -f "$f"
	done
	return 0
}

json_get() { python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]])' "$1" "$2"; }

up() {
	local name="$1" want="$2" kit S base kdir t
	kit="$(kit_path "$3")"
	[ -f "$kit" ] || die "no kit $3"
	mkdir -p "$STANDS_DIR"
	S="$(readlink -f "$STANDS_DIR")/$name"
	[ -n "$(pids_under "$S" | head -1)" ] && die "stand $S runs already"
	rm -rf "$S"
	mkdir -p "$S"
	base="$(reserve "$want" "$S")"
	# The data at a short path (the socket of the host of game servers in data/matches), linked from the stand.
	local data; data="$(readlink -f "$LT")/ts/$base"
	rm -rf "$data" && mkdir -p "$data"
	ln -sfnT "$data" "$S/data"
	kdir="$(kit_dir "$kit")"
	cp -al "$kdir" "$S/kit"
	grep -qa 'as fast as the real time, for a test stand' "$kdir/game/commanders-server" || TIME_SCALE=1
	zh_view "$S/zh"
	local env=(LOBBY_PORT="$base" LOBBY_DATA="$data" GAME_DIR="$S/zh" PUBLIC_HOST=127.0.0.1 MAX_GAMES="$MAX_GAMES"
		Lobby__PingListenPort=$((base + 7)) Lobby__Regions__0__PingPort=$((base + 7))
		Lobby__Regions__0__FirstPort=$((base + 8)) Lobby__Regions__0__LastPort=$((base + 15)))
	for t in "${TIMERS[@]}" "${EXTRA[@]}"; do env+=("Lobby__$t"); done
	[ "$TIME_SCALE" -gt 1 ] && env+=("Lobby__GameServer__TimeScale=$TIME_SCALE")
	for t in ${STAND_ENV:-}; do [ "${t%%=*}" = Lobby__GameServer__TimeScale ] || env+=("$t"); done
	# The start of its lobby, kept for restart-lobby.sh of the QA: the same settings, the log going on.
	{
		echo '#!/usr/bin/env bash'
		echo "# The lobby of the test stand $name, as stand.sh started it (also run by qa/restart-lobby.sh)."
		echo "cd $(printf %q "$S/kit")"
		printf 'exec setsid -f nohup bwrap --dev-bind / / --ro-bind %q %q -- nice -n %q taskset -c %q env' "$ZH" "$ZH" "$NICE" "$CPUS"
		printf ' %q' "${env[@]}"
		printf ' ./run-lobby.sh >> %q 2>&1 < /dev/null\n' "$S/lobby.log"
	} > "$S/start-lobby.sh"
	chmod +x "$S/start-lobby.sh"
	python3 -I - "$S" "$name" "$base" "$kit" "$MAX_GAMES" "$data" "$TIME_SCALE" "${TIMERS[@]}" > "$S/stand.json" <<'PY'
import json, sys
s, name, base, kit, games, data, scale, *timers = sys.argv[1:]
b = int(base)
print(json.dumps({"name": name, "dir": s, "data": data, "kit": kit, "url": f"http://localhost:{b}", "port": b, "pingPort": b + 7,
    "gamePorts": [b + 8, b + 15], "nodePorts": [b + 16, b + 19], "proxyPort": b + 1, "maxGames": int(games), "timeScale": int(scale),
    "timers": {t.split("=")[0][0].lower() + t.split("=")[0][1:]: int(t.split("=")[1]) for t in timers}}, indent=1))
PY
	local t0=$SECONDS
	"$S/start-lobby.sh"
	for _ in $(seq 120); do
		curl -s -o /dev/null "http://127.0.0.1:$base/api/ping" && break
		sleep 0.25
	done
	if ! curl -s -o /dev/null "http://127.0.0.1:$base/api/ping"; then
		tail -20 "$S/lobby.log" >&2
		down "$S"
		die "the lobby of $name did not answer on $base"
	fi
	log "stand $name up on $base in $((SECONDS - t0)) s: $(head -1 "$S/kit/VERSION.txt" | sed 's/.*(\(v[0-9]*\)).*/\1/'), x$TIME_SCALE"
	echo "$S"
}

stop_pids() {
	local S="$1" pids
	pids="$(pids_under "$S" | tr '\n' ' ')"
	[ -n "${pids// }" ] || return 0
	kill -TERM $pids 2>/dev/null || true
	for _ in $(seq 40); do
		[ -z "$(pids_under "$S" | head -1)" ] && return 0
		sleep 0.25
	done
	pids="$(pids_under "$S" | tr '\n' ' ')"
	[ -n "${pids// }" ] && kill -KILL $pids 2>/dev/null || true
	sleep 0.5
}

down() {
	local S="$1"
	case "$S" in /*) ;; *) S="$(readlink -f "$STANDS_DIR")/$S" ;; esac
	[ -f "$S/stand.json" ] || die "no stand $S"
	stop_pids "$S"
	local left d
	left="$(pids_under "$S" | tr '\n' ' ')"
	[ -z "${left// }" ] || log "stand $S: processes left: $left"
	# The data back into the stand, as the evidence of its run.
	for d in data node; do
		if [ -L "$S/$d" ]; then
			local real
			real="$(readlink "$S/$d")"
			rm -f "$S/$d"
			[ -d "$real" ] && mv "$real" "$S/$d"
		fi
	done
	release "$S"
	if [ "${2:-}" = --purge ]; then rm -rf "$S"; else rm -rf "$S/kit" "$S/zh"; fi
	log "stand $(basename "$S") down"
}

# The game node of a stand: a second Lobby.Server of the kit in node mode, connected to the stand's lobby with its key,
# its games on the stand's node ports. Under the same guard. Its data in node/.
node_up() {
	local S="$1" base
	case "$S" in /*) ;; *) S="$(readlink -f "$STANDS_DIR")/$S" ;; esac
	base="$(json_get "$S/stand.json" port)"
	local data; data="$(readlink -f "$LT")/ts/$base-node"
	rm -rf "$data" && mkdir -p "$data"
	ln -sfnT "$data" "$S/node"
	(umask 077 && cp "$S/data/node-key" "$data/node-key")
	(cd "$S/kit" && setsid -f nohup bwrap --dev-bind / / --ro-bind "$ZH" "$ZH" -- nice -n "$NICE" taskset -c "$CPUS" \
		env LOBBY_URL="http://127.0.0.1:$base" LOBBY_DATA="$data" NODE_NAME=qa-node MAX_GAMES=1 GAME_DIR="$S/zh" \
		Node__FirstPort=$((base + 16)) Node__LastPort=$((base + 19)) Node__RelayPort=$((base + 18)) \
		./run-node.sh > "$S/node.out" 2>&1 < /dev/null)
	for _ in $(seq 120); do
		grep -q "Connected to the lobby" "$S/node.out" 2>/dev/null && break
		sleep 0.5
	done
	grep -q "Connected to the lobby" "$S/node.out" || { tail -5 "$S/node.out" >&2; die "the node of $S did not connect"; }
	# The PID of the node's Lobby.Server, for node-away.sh.
	local pid
	for pid in $(pids_under "$S/kit"); do
		tr '\0' '\n' < "/proc/$pid/environ" 2>/dev/null | grep -qx "LOBBY_DATA=$data" && grep -q "Lobby.Server" "/proc/$pid/cmdline" && { echo "$pid"; return 0; }
	done
	die "no process of the node of $S"
}

case "${1:-}" in
	up) [ $# -ge 4 ] || die "stand.sh up <name> <port base|auto> <kit>"; up "$2" "$3" "$4" ;;
	down) [ $# -ge 2 ] || die "stand.sh down <name|folder> [--purge]"; down "$2" "${3:-}" ;;
	node-up) node_up "$2" ;;
	list)
		for f in "$PORTS"/[0-9]*; do
			[ -f "$f" ] || continue
			d="$(cat "$f")"
			echo "$(basename "$f") $d $( [ -n "$(pids_under "$d" | head -1)" ] && echo running || echo stopped)"
		done ;;
	*) sed -n 2,20p "$0" >&2; exit 2 ;;
esac
