# Common to the scripts of the test suite on the build host (README.md). Sourced, not run.
# shellcheck shell=bash

# The game of the Steam library, which every stand reads and nothing of ours ever writes into or links into.
ZH="$(readlink -f "$HOME/commanders-host/zh")"
LT="$HOME/commanders-host"
SUITE="$LT/test"                       # this suite, installed by sync.sh
RUNS="$LT/test-runs"                   # one folder per run of suite.sh
KIT_CACHE="$LT/test-kits"              # each kit unpacked once, read only; stands hard-link it
BASELINES="$LT/test-baselines"         # det32 CRCs and bench numbers, kept across runs and installs
PORTS="$LT/test-ports"                 # the port blocks the stands of the suite hold now
BENCH_LOCK="$LT/bench/server/.lock"    # the lock of every measurement on the measuring cores
PW_MODULES="$LT/web/pw/node_modules"   # Playwright and Chromium of the box commanders-web
KITS_DIR="${KITS_DIR:-$HOME/commanders-kits}"

# Functional runs (builds, matches, browsers, CRC games) on the cores that are not the benchmark's, at nice 10: a
# game node on the same host keeps the cores it needs. The measuring cores are for measurements under BENCH_LOCK only.
CPUS="${CPUS:-0-15,22-27}"
NICE="${NICE:-10}"
slot() { nice -n "$NICE" taskset -c "$CPUS" "$@"; }

# guard <command...>: the command with the Steam folder mounted read only (bubblewrap, the rest of the system as it
# is), so that nothing it starts can write into the game, whatever its scripts do. The game servers' own sandbox of
# run-game-server.sh nests inside it.
guard() { bwrap --dev-bind / / --ro-bind "$ZH" "$ZH" -- "$@"; }

log() { printf '[%s] %s\n' "$(date -u +%H:%M:%S)" "$*" >&2; }
die() { log "error: $*"; exit 1; }

# kit_path <kit .tar.xz | vN | newest>: the path of the kit.
kit_path() {
	local k="$1"
	case "$k" in
		newest|"") ls -t "$KITS_DIR"/commanders-online-server-*.tar.xz | head -1 ;;
		# With a release in the name or without: commanders-online-server-[<release>-]vN-<commit>.
		# One of the two patterns matches nothing, and ls then fails: under pipefail (stand.sh) that killed the caller
		# without a word (stand.sh up desk 10100 v235 exited 2).
		v[0-9]*) { ls -t "$KITS_DIR"/commanders-online-server-"$k"-*.tar.xz "$KITS_DIR"/commanders-online-server-*-"$k"-*.tar.xz 2>/dev/null || true; } | head -1 ;;
		/*) echo "$k" ;;
		*) [ -f "$k" ] && readlink -f "$k" || echo "$KITS_DIR/$k" ;;
	esac
}

# kit_dir <kit .tar.xz>: the kit unpacked once into KIT_CACHE, its files read only (the stands hard-link them: one that
# would write into its kit fails rather than change the others' copies), and its folder printed.
kit_dir() {
	local kit="$1" name dir tmp
	name="$(basename "$kit" .tar.xz)"
	dir="$KIT_CACHE/$name"
	mkdir -p "$KIT_CACHE"
	(
		flock 8
		if [ ! -f "$dir/.unpacked" ]; then
			tmp="$KIT_CACHE/.$name.$$"
			rm -rf "$tmp" && mkdir -p "$tmp"
			tar -xJf "$kit" -C "$tmp"
			find "$tmp" -type f -exec chmod a-w {} +
			rm -rf "$dir" && mv "$tmp" "$dir"
			touch "$dir/.unpacked"
		fi
	) 8> "$KIT_CACHE/.lock"
	echo "$dir"
}

# kit_info <kit dir>: name=value lines of the kit's VERSION.txt: version, server, lobby, web.
kit_info() {
	local v="$1/VERSION.txt"
	echo "version=$(sed -n '1s/.*(\(v[0-9]*\)).*/\1/p' "$v")"
	echo "server=$(sed -n 's/^Game server: commit \([0-9a-f]*\).*/\1/p' "$v" | head -1)"
	echo "lobby=$(sed -n 's/^Lobby service: commit \([0-9a-f]*\).*/\1/p' "$v" | head -1)"
	echo "web=$(sed -n 's/.*site\/engine\/\([0-9a-f]*\).*/\1/p' "$v" | head -1)"
}

# zh_view <folder>: a fresh folder that stands for the Steam game: a symbolic link to each of its files and folders,
# but a Maps folder of its own, where a lobby puts the custom maps of its games (Matches.InstallCustomMap). Links are
# made only inside the new folder (ln -T: never into a link to a folder), so nothing lands in the Steam folder.
zh_view() {
	local view="$1" entry name
	[ -e "$view" ] && die "zh_view: $view exists"
	mkdir -p "$view/Maps"
	for entry in "$ZH"/*; do
		name="$(basename "$entry")"
		[ "$name" = Maps ] && continue
		# Not the player's own data of Commanders Online: a link to it let a test write into the Steam folder (native's
		# testmod, 4 Nov), and an engine of the view finds its own (empty) folder instead.
		[ "$name" = CommandersOnlineData ] && continue
		ln -sT "$entry" "$view/$name"
	done
}

# pids_under <folder>: the processes that run a program of that folder, or a bubblewrap that names it, by their
# command lines read from /proc (never pgrep -f of a text that other command lines may hold too).
pids_under() {
	local dir="$1" pid
	local -a argv
	for pid in $(ls /proc | grep -E '^[0-9]+$'); do
		[ "$pid" = $$ ] && continue
		mapfile -d '' argv < "/proc/$pid/cmdline" 2>/dev/null || continue
		[ "${#argv[@]}" -gt 0 ] || continue
		case "${argv[0]}" in
			"$dir"/*) echo "$pid"; continue ;;
		esac
		if [ "${argv[0]##*/}" = bwrap ]; then
			local a
			for a in "${argv[@]}"; do
				case "$a" in "$dir"/*) echo "$pid"; break ;; esac
			done
		fi
	done
}

# user_plays: a game runs on the host's desktop (Steam, the client of Commanders Online, gamescope of a game, a browser on the
# site): the line of it.
user_plays() {
	local pid name
	local -a argv
	for pid in $(pgrep -f 'CommandersOnlineGame\.exe|SteamLaunch AppId|steam_app_[0-9]'); do
		mapfile -d '' argv < "/proc/$pid/cmdline" 2>/dev/null || continue
		[ "${#argv[@]}" -gt 0 ] || continue
		name="${argv[0]##*/}"
		case "$name" in grep|pgrep|flock|timeout|sleep|tail|ssh|watch) continue ;; esac
		case "$name" in bash|sh|zsh|dash) [ "${argv[1]:-}" = "-c" ] && continue ;; esac
		echo "$pid ${argv[*]}" | cut -c1-160
		return 0
	done
	user_on_site
}

# user_on_site: a desktop browser (not one of the tests) has a connection to the site or the VPS of Commanders
# Online: the line of it. The browser matches leave no process of their own, only the browser's sockets.
user_on_site() {
	local ips host line peer name pid exe
	# The VPS's own address (VPS_HOST) lives outside git, in ~/.config/commanders/local.env.
	[ -n "${VPS_HOST:-}" ] || { [ -f "$HOME/.config/commanders/local.env" ] && . "$HOME/.config/commanders/local.env"; }
	ips=" ${VPS_HOST:-} "
	for host in play.commanders-online.net staging.commanders-online.net; do
		ips+="$(getent ahosts "$host" 2>/dev/null | awk '{print $1}' | sort -u | tr '\n' ' ')"
	done
	while read -r line; do
		peer="$(awk '{print $6}' <<<"$line")"
		peer="${peer%:*}"; peer="${peer#[}"; peer="${peer%]}"
		case "$ips" in *" $peer "*) ;; *) continue ;; esac
		name="$(grep -o '(("[^"]*"' <<<"$line" | head -1 | tr -d '("')"
		case "$name" in brave|chrome|chromium|firefox|firefox-bin|msedge|vivaldi-bin|opera) ;; *) continue ;; esac
		pid="$(grep -o 'pid=[0-9]*' <<<"$line" | head -1 | cut -d= -f2)"
		exe="$(readlink "/proc/$pid/exe" 2>/dev/null)"
		case "$exe" in *ms-playwright*|*/commanders-host/*) continue ;; esac
		tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -q -- '--remote-debugging\|--headless' && continue
		echo "$pid $name on $peer (the site of Commanders Online)"
		return 0
	done < <(ss -Htunp 2>/dev/null)
	return 1
}
