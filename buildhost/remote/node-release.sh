#!/usr/bin/env bash
# The releases of the game node, /srv/commanders-node, for deploys while its games run (hot update).
# deploy.sh copies it onto the node and runs it there as the user of the deploys, who has sudo:
#   node-release.sh state            one line: colors=<yes|no> current=<color> idle=<color> blue=<kit> green=<kit>
#                                    active_blue=<state> active_green=<state> flat=<the kit in the folder itself>
#   node-release.sh unpack <kit>     stdin: a tar of the kit's paths for the node, as deploy-parts.py chose them against
#                                    the current release. releases/<kit> is made from the current color's release as hard
#                                    links (cp -al), the tar over it: tar -U puts a new file in place of a link, so the
#                                    release before keeps its own files, and those that did not change take no room.
#   node-release.sh start <kit>      the color that is not current at releases/<kit>, without a drain file, enabled and
#                                    started, with the services as install-node-colors.sh of the kit writes them. Exit 3 when
#                                    that color still runs: it drains the games of a kit before.
#   node-release.sh bound            the bound of the memory of one color (MemoryMax of its limits.conf, where it has one) for
#                                    both together, which start sets too.
#   node-release.sh switch           current: the color that start started. The other drains (its drain file: it takes
#                                    no new game and stops once it has none, run-node.sh) and is disabled.
#   node-release.sh gc [<keep>]      removes the releases that no color names and no process runs from, but the newest
#                                    <keep> (3) and those of the builds that the replays of the lobby need for WATCH
#                                    (GET /node/replay-builds, with the key of the node); when the lobby does not answer,
#                                    none goes. REPLAY_BUILDS=0: the replays keep no release.
#   node-release.sh migrate <kit>    once, with the node stopped (no game): the kit in the folder itself, the setup
#                                    before, goes to releases/<kit> with the tar of stdin over it; node.env takes the
#                                    settings of commanders-node.service, which is disabled; install-node-colors.sh of
#                                    the kit installs the services of the colors, and blue starts from releases/<kit>.
#   node-release.sh copy <kit> <folder>
#                                    the node beside a lobby (remote/local-node-setup.sh): releases/<kit> from the kit that the
#                                    lobby runs in <folder>, on the same disk, without its site and data; the files that did
#                                    not change are hard links of the current release (rsync --link-dest).
# NODE_ROOT and NODE_OWNER name another folder and user, as for a try in a folder of one's own (no sudo for the files);
# NODE_UNIT the services of the colors, <unit>@blue and <unit>@green (commanders-node).
set -euo pipefail
ROOT="${NODE_ROOT:-/srv/commanders-node}"
OWNER="${NODE_OWNER:-commanders-node}"
UNIT="${NODE_UNIT:-commanders-node}"
AS=(sudo -u "$OWNER")
SUDO=(sudo)
[ "$OWNER" = "$(id -un)" ] && AS=() && SUDO=()

other() { [ "$1" = blue ] && echo green || echo blue; }
current() { readlink "$ROOT/current" 2>/dev/null || true; }
kit_of() { basename "$(readlink "$ROOT/$1" 2>/dev/null || true)"; }
active() { systemctl is-active "$UNIT@$1" 2>/dev/null || true; }

# The builds that the replays of the lobby need, a line each, from LOBBY_URL of node.env (the default of run-node.sh else);
# none from a lobby of before WATCH (404). Fails when the lobby does not answer. The key goes to curl on stdin, not on its
# command line.
replay_builds() {
	local url key code answer status=0
	[ "${REPLAY_BUILDS:-1}" = 0 ] && return 0
	url="$(sed -n 's/^LOBBY_URL=//p' "$ROOT/node.env" 2>/dev/null | tail -1)"
	url="${url:-https://play.commanders-online.net}"
	key="$("${AS[@]}" cat "$ROOT/data/node-key" 2>/dev/null)" || return 1
	[ -n "$key" ] || return 1
	answer="$(mktemp)"
	code="$(printf 'X-Node-Key: %s\n' "$key" | curl -sS --max-time 20 -H @- -o "$answer" -w '%{http_code}' "${url%/}/node/replay-builds")" || status=1
	case "$status:$code" in
		0:200) grep -E '^[0-9a-zA-Z]{1,40}$' "$answer" || true ;;
		0:404) ;;
		*) status=1 ;;
	esac
	rm -f "$answer"
	return "$status"
}

# needed <build>: one of the builds of the list of stdin is the build, as far as the shorter of the two goes (at least 7).
needed() {
	local build="$1" need short
	while read -r need; do
		short=$(( ${#need} < ${#build} ? ${#need} : ${#build} ))
		[ "$short" -ge 7 ] && [ "${need:0:$short}" = "${build:0:$short}" ] && return 0
		[ "$need" = "$build" ] && return 0
	done
	return 1
}

# running <color>: the color runs, or its journal and a failure: a deploy must not go on as if the node were up (v245
# said nothing of a unit that systemd refused, and the node was down until it was mended by hand).
running() {
	[ "$(active "$1")" = active ] && return 0
	echo "$UNIT@$1 does not run:" >&2
	sudo journalctl -u "$UNIT@$1" --no-pager -n 15 >&2 || true
	exit 1
}

# untar <folder>: the tar of stdin into the folder, as the user of the node. tar says "Cannot unlink: Directory not empty"
# for the folders that are there and ends with an error: that is all, the files in them are new.
untar() {
	{ "${AS[@]}" tar -C "$1" -xUf - 2>&1 || true; } | { grep -v 'Directory not empty\|Exiting with failure' || true; } | head -3 >&2
}

# bound: both colors run for a while after a deploy, each with a bound of its own: together they took the memory of the
# whole machine, and the staging stand hung with its lobby. The slice that systemd makes for the two gets the bound of one.
bound() {
	local limit slice
	# No such file where the node has no bound, as on a machine of its own.
	limit="$(sed -n 's/^MemoryMax=//p' "/etc/systemd/system/$UNIT@.service.d/limits.conf" 2>/dev/null | tail -1 || true)"
	[ -n "$limit" ] || return 0
	slice="$(systemctl show "$UNIT@blue" -p Slice --value)"
	case "$slice" in
		system-*.slice) ;;
		*) echo "$UNIT@blue is in $slice: no bound for both colors" >&2; return 0 ;;
	esac
	sudo systemctl set-property "$slice" "MemoryMax=$limit"
	echo "both colors of $UNIT: $limit of memory at most"
}

case "${1:-}" in
	bound)
		bound
		;;
	state)
		cur="$(current)"
		echo "colors=$([ -n "$cur" ] && echo yes || echo no) current=$cur idle=$(other "${cur:-green}") blue=$(kit_of blue) green=$(kit_of green)" \
			"active_blue=$(active blue) active_green=$(active green) flat=$(cat "$ROOT/.deployed-kit" 2>/dev/null || true)"
		;;
	unpack)
		kit="${2:?kit}"
		from="$(readlink -f "$ROOT/current")"
		[ -f "$from/VERSION.txt" ] || { echo "no current release in $ROOT" >&2; exit 1; }
		if [ -d "$ROOT/releases/$kit" ]; then
			untar "$ROOT/releases/$kit"
		else
			"${AS[@]}" rm -rf "$ROOT/releases/.$kit.part"
			"${AS[@]}" cp -al "$from" "$ROOT/releases/.$kit.part"
			untar "$ROOT/releases/.$kit.part"
			"${AS[@]}" mv -T "$ROOT/releases/.$kit.part" "$ROOT/releases/$kit"
		fi
		echo "releases/$kit: $(head -1 "$ROOT/releases/$kit/VERSION.txt")"
		;;
	copy)
		kit="${2:?kit}"
		from="${3:?folder of the kit}"
		[ -f "$from/run-node.sh" ] || { echo "no kit in $from" >&2; exit 1; }
		if [ ! -d "$ROOT/releases/$kit" ]; then
			prev="$(readlink -f "$ROOT/current" 2>/dev/null || true)"
			link=()
			[ -n "$prev" ] && [ -f "$prev/VERSION.txt" ] && link=(--link-dest="$prev/")
			sudo rm -rf "$ROOT/releases/.$kit.part"
			sudo rsync -a --chown="$OWNER:$(id -gn "$OWNER")" "${link[@]}" --exclude=/site --exclude=/data --exclude=/.incoming \
				--exclude='/.*' "$from/" "$ROOT/releases/.$kit.part/"
			sudo mv -T "$ROOT/releases/.$kit.part" "$ROOT/releases/$kit"
		fi
		echo "releases/$kit: $(head -1 "$ROOT/releases/$kit/VERSION.txt")"
		;;
	start)
		kit="${2:?kit}"
		[ -f "$ROOT/releases/$kit/run-node.sh" ] || { echo "no releases/$kit" >&2; exit 1; }
		color="$(other "$(current)")"
		if [ "$(active "$color")" = active ]; then
			# The same kit draining there takes games again: a deploy back to the kit before found it running with its drain
			# file and switch then drained the other color too, and the node took no match (seen on staging).
			if [ "$(kit_of "$color")" = "$kit" ]; then
				"${AS[@]}" rm -f "$ROOT/data/node-games-$color/drain"
				sudo systemctl enable "$UNIT@$color" 2>&1 | grep -v '^Created symlink' || true
				echo "$UNIT@$color runs $kit already: it takes games again"
				exit 0
			fi
			echo "$UNIT@$color still runs $(kit_of "$color"): it drains its games" >&2
			exit 3
		fi
		# The service of the colors as this kit writes it: a change of it (OOMPolicy) reached a node by a setup by hand only.
		if [ "${#SUDO[@]}" -gt 0 ] && [ -f "$ROOT/releases/$kit/install-node-colors.sh" ]; then
			sudo NODE_UNIT="$UNIT" bash "$ROOT/releases/$kit/install-node-colors.sh" "$ROOT" "$OWNER"
		fi
		"${AS[@]}" ln -sfn "releases/$kit" "$ROOT/.$color.new"
		"${AS[@]}" mv -T "$ROOT/.$color.new" "$ROOT/$color"
		"${AS[@]}" rm -f "$ROOT/data/node-games-$color/drain"
		bound
		sudo systemctl enable --now "$UNIT@$color" 2>&1 | grep -v '^Created symlink' || true
		sleep 3
		echo "$UNIT@$color: $(active "$color"), $kit"
		running "$color"
		;;
	switch)
		old="$(current)"
		new="$(other "$old")"
		[ "$(active "$new")" = active ] || { echo "$UNIT@$new does not run: current stays $old" >&2; exit 1; }
		"${AS[@]}" ln -sfn "$new" "$ROOT/.current.new"
		"${AS[@]}" mv -T "$ROOT/.current.new" "$ROOT/current"
		if [ "$(active "$old")" = active ]; then
			"${AS[@]}" mkdir -p "$ROOT/data/node-games-$old"
			"${AS[@]}" touch "$ROOT/data/node-games-$old/drain"
		fi
		sudo systemctl disable "$UNIT@$old" 2>&1 | grep -v '^Removed' || true
		echo "current: $new ($(kit_of "$new")); $old drains: $(active "$old")"
		;;
	gc)
		keep="${2:-3}"
		named=" $(kit_of blue) $(kit_of green) "
		# The newest by the number of the kit (vNNN in its name).
		newest=" $(ls -1 "$ROOT/releases" | grep -v '^\.' | sed 's/^\(.*-v\([0-9]*\)-.*\)$/\2 \1/' | sort -n | tail -n "$keep" | cut -d' ' -f2 | tr '\n' ' ') "
		keep_all=0
		if ! builds="$(replay_builds)"; then
			echo "the lobby did not say which builds its replays need: no release is removed"
			keep_all=1
		fi
		for dir in "$ROOT"/releases/*/; do
			kit="$(basename "$dir")"
			[ "$keep_all" = 1 ] && break
			case "$named$newest" in *" $kit "*) continue ;; esac
			build="$(sed -n 's/^Game server: commit \([0-9a-f][0-9a-f]*\).*/\1/p' "$dir/VERSION.txt" 2>/dev/null | head -n 1)"
			if [ -n "$build" ] && needed "$build" <<< "$builds"; then
				echo "releases/$kit stays: replays of its build $build may be watched"
				continue
			fi
			if "${SUDO[@]}" find /proc -mindepth 2 -maxdepth 2 \( -name exe -o -name cwd \) \( -lname "$ROOT/releases/$kit" -o -lname "$ROOT/releases/$kit/*" \) \
				-print -quit 2>/dev/null | grep -q .; then
				echo "releases/$kit stays: a process runs from it"
				continue
			fi
			"${AS[@]}" rm -rf "$ROOT/releases/$kit"
			echo "removed releases/$kit"
		done
		find "$ROOT/releases" -mindepth 1 -maxdepth 1 -name '.*.part' -mmin +1440 -print0 | xargs -0 -r "${AS[@]}" rm -rf
		echo "the disk: $(df -h --output=avail "$ROOT" | tail -1 | tr -d ' ') free"
		;;
	migrate)
		kit="${2:?kit}"
		[ -z "$(current)" ] || { echo "the node has its colors already" >&2; exit 1; }
		[ "$(systemctl is-active commanders-node 2>/dev/null || true)" != active ] || { echo "commanders-node runs: stop it first" >&2; exit 1; }
		"${AS[@]}" mkdir -p "$ROOT/releases"
		"${AS[@]}" rm -rf "$ROOT/releases/.$kit.part"
		"${AS[@]}" mkdir "$ROOT/releases/.$kit.part"
		# The kit of the folder itself; not data/, the node's own, nor .net, the files of its programs.
		for item in "$ROOT"/* "$ROOT/.deployed-kit"; do
			[ -e "$item" ] || continue
			case "$(basename "$item")" in data|releases|node.env|blue|green|current) continue ;; esac
			"${AS[@]}" mv "$item" "$ROOT/releases/.$kit.part/"
		done
		untar "$ROOT/releases/.$kit.part"
		"${AS[@]}" mv -T "$ROOT/releases/.$kit.part" "$ROOT/releases/$kit"
		[ -f "$ROOT/releases/$kit/install-node-colors.sh" ] || { echo "$kit has no install-node-colors.sh: a kit of a lobby of before 10 Nov 2026" >&2; exit 1; }
		# The settings of the service of before, as GAME_DIR=/srv/zerohour NODE_NAME=buildhost MAX_GAMES=500, one on each line.
		systemctl show commanders-node -p Environment --value | tr ' ' '\n' | grep '=' | "${AS[@]}" tee "$ROOT/node.env" >/dev/null
		sudo bash "$ROOT/releases/$kit/install-node-colors.sh" "$ROOT" "$OWNER"
		sudo systemctl disable commanders-node 2>&1 | grep -v '^Removed' || true
		"${AS[@]}" ln -sfn "releases/$kit" "$ROOT/blue"
		"${AS[@]}" ln -sfn blue "$ROOT/current"
		"${AS[@]}" rm -f "$ROOT/data/node-games-blue/drain"
		sudo systemctl enable --now commanders-node@blue 2>&1 | grep -v '^Created symlink' || true
		sleep 3
		echo "commanders-node@blue: $(active blue), $kit; node.env: $(tr '\n' ' ' < "$ROOT/node.env")"
		running blue
		;;
	*)
		sed -n '2,30p' "$0" >&2
		exit 2
		;;
esac
