#!/usr/bin/env bash
# One release check (coord-*.mjs) on a stand of the suite, with what it checks that the cases of
# qa.mjs do not (README.md: the dedup):
#   run-coord.sh <check> <stand folder> <out folder>
# Checks:
#   folder-copy       the folder check with the copy of the game (~/commanders-host/fakezh): the game comes up
#   keep              the game kept in the browser: kept on the first visit, the next starts without the folder, a
#                     match of the kept game, the smooth start and the removal (keep-test, keep-match, keep-smooth)
#   renderer-switch   another renderer out of a match and in one, back in the same match
#   renderer-default  WebGPU by default: a browser that does not draw with it comes up on WebGL 2 and the lobby keeps
#                     that; one that does draws with it, a player from before gets it, a choice of the settings page
#                     stays; a start on WebGPU that stops or never ended comes up on WebGL 2
#   map-guard         a custom map lost by the engine before the start is given again and reported
#   settings-account  the settings of an account in a new browser; a new player's defaults (camera 300%, Medium)
#   settings-ui       the settings page across visits
#   settings-keep     the game's settings outlive a visit closed 2 s and 20 s after the change
#   settings-audit    the engine page alone in a recorded battle: settings given just before a restart are the new
#                     engine's, each setting reads back and takes effect in a match, a benchmark at Low keeps Low
#   settings-restart  the first part of settings-audit alone: settings given just before a restart are the new engine's
#   download-gate     the gate while the game downloads on a slow line, then from the cache
#   mod-<id>          a match of the mod <id> of the kit and its second visit from the kept mod (--mods), the mod kept
#                     between runs (downloaded only for a new version; SUITE_FRESH_MODS=1 downloads it anew); in each
#                     match, the engine misses no label of the mod's own string table (lib/mod-strings.py) and holds
#                     its middle and last ones (games-mod.mjs). contra is mod-contra.
#   zhr-client        Zero Hour Reforged with the client of its own through the lobby, from the game kept in the browser
#                     (without its music): download, room, match against a computer player, the general's powers, the menu, the score screen with its tabs, back in the lobby; WebGPU
#   zhr-tour          Zero Hour Reforged played by a script with the mouse and the keys (zh-reforged/client/lab): the kit's
#                     page and server against the mod's own engine alone, in the same page: what is said, heard, shown,
#                     selected, built and jerks. Only what known.json explains may differ. ZHR_TOURS, ZHR_ARMIES choose
#   zhr-watch         the same as watch-contra for Zero Hour Reforged: its own client reads the broadcast of the relay
#   zhrm-watch        the same as watch-contra for Zero Hour Remastered, whose engine draws on WebGPU by itself
#   watch-contra      WATCH on a match of Contra from a browser without it (--mods; needs a kit with Contra): it asks
#                     first and starts nothing before DOWNLOAD AND WATCH; then Contra downloads, the engine watches on
#                     its data (the catalog's checksum), STOP WATCHING and a room of the
#                     Community Patch bring it back (B649B667); a browser without File System Access has WATCH greyed,
#                     with the reason
# Pass: every script ends with 0, no "FAIL" line, and the lines it must say. Screenshots are kept only on a failure.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
CHECK="$1"; STAND="$(readlink -f "$2")"; OUT="$3"
mkdir -p "$OUT"
OUT="$(readlink -f "$OUT")"
URL="$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["url"])' "$STAND/stand.json")"
T0=$(date +%s.%N)
ln -sfn "$PW_MODULES" "$OUT/node_modules"
FINDINGS=()
LOGS=()
RC=0
# run <log name> [VAR=value...] <script> <arguments...>: the script copied next to its log, run in the box.
run() {
	local name="$1"; shift
	local env=()
	while [[ "$1" == *=* ]]; do env+=("$1"); shift; done
	local script="$1"; shift
	cp "$HERE/$script" "$OUT/$script"
	# SUITE_CPU_GL=1: WebGL on the CPU (SwiftShader) instead of the video card, while another app or game on the host holds it.
	if [ "${SUITE_CPU_GL:-0}" = 1 ]; then
		sed -i "s#'--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl'#'--use-angle=swiftshader', '--enable-unsafe-swiftshader'#" "$OUT/$script"
	fi
	LOGS+=("$OUT/$name.out")
	distrobox enter commanders-web -- env ${QA_GPU:+QA_GPU=$QA_GPU} "${env[@]}" nice -n "$NICE" taskset -c "$CPUS" node "$OUT/$script" "$@" > "$OUT/$name.out" 2>&1
	local rc=$?
	[ $rc -ne 0 ] && RC=$rc
	return $rc
}
must() { grep -q -- "$2" "$OUT/$1.out" || FINDINGS+=("$1: no \"$2\": $(grep -v '^\s*$' "$OUT/$1.out" | tail -2 | tr '\n' ' ' | cut -c1-300)"); }
# mod_port <id>: the port of the kept profile of a mod, the same in every run: given once, from 9900 on, in
# $LT/mod-profiles/ports.
mod_port() {
	(
		flock 9
		local map="$LT/mod-profiles/ports" port
		touch "$map"
		port="$(awk -v id="$1" '$1 == id { print $2 }' "$map")"
		if [ -z "$port" ]; then
			port=$((9900 + $(wc -l < "$map")))
			echo "$1 $port" >> "$map"
		fi
		echo "$port"
	) 9> "$LT/mod-profiles/.ports.lock"
}

case "$CHECK" in
	folder-copy)
		run folder-check coord-folder-check.mjs "$URL" "$LT/fakezh" "$OUT/folder-copy.png"
		must folder-check "the game is up" ;;
	keep)
		P="$OUT/profile"
		run keep-first coord-keep-test.mjs "$URL" "$P" first "$OUT" && must keep-first "kept: The game is kept in this browser"
		run keep-second coord-keep-test.mjs "$URL" "$P" second "$OUT" && must keep-second "the lobby opens without the folder"
		run keep-match coord-keep-match.mjs "$URL" "$P" "$OUT"
		run keep-smooth coord-keep-smooth.mjs "$URL" "$P" "$OUT"
		rm -rf "$P" ;;
	renderer-switch)
		run renderer-switch coord-renderer-switch.mjs "$URL" "$OUT" ;;
	renderer-default)
		run renderer-default coord-renderer-default.mjs "$URL" "$OUT"
		must renderer-default "ALL PASSED" ;;
	map-guard)
		mkdir -p "$STAND/data/reports"   # the lobby makes it at the first report; the check lists it before
		run map-guard ZH_DIR="$LT/zh-nomaps" MODE=guard coord-map-guard.mjs "$URL" "$OUT" "$STAND/data/reports" ;;
	settings-account|settings-ui|settings-keep)
		run "$CHECK" "coord-$CHECK.mjs" "$URL" "$OUT" ;;
	settings-audit)
		run settings-audit coord-settings-audit.mjs "$URL" "$OUT" "$(ls "$STAND/kit/site/engine" | head -1)"
		must settings-audit "ALL PASSED" ;;
	settings-restart)
		run settings-restart PARTS=restart coord-settings-audit.mjs "$URL" "$OUT" "$(ls "$STAND/kit/site/engine" | head -1)"
		must settings-restart "ALL PASSED" ;;
	download-gate)
		run download-gate coord-download-gate.mjs "$URL" "$OUT" "${GATE_RATE:-4}" ;;
	contra|mod-*)
		ID="${CHECK#mod-}"
		# The mod is kept between runs, as a player keeps it: a browser profile of its own, $LT/mod-profiles/<id>, on an
		# address of its own (a fixed port that socat forwards to this stand: the browser keeps a site's files by its
		# address), so a run downloads it only when the kit has another version of it. SUITE_FRESH_MODS=1, or a profile
		# that another run holds, downloads it anew into a profile of the case, for a change of the download itself.
		P="$OUT/profile"
		MOD_URL="$URL"
		FWD=""
		if [ "${SUITE_FRESH_MODS:-0}" != 1 ]; then
			mkdir -p "$LT/mod-profiles"
			exec {MOD_LOCK}> "$LT/mod-profiles/.$ID.lock"
			if flock -n "$MOD_LOCK"; then
				PORT="$(mod_port "$ID")"
				socat "TCP-LISTEN:$PORT,bind=127.0.0.1,reuseaddr,fork" "TCP:127.0.0.1:${URL##*:}" &
				FWD=$!
				P="$LT/mod-profiles/$ID"
				MOD_URL="http://localhost:$PORT"
			fi
		fi
		# The mod's own string table: the labels the engine may miss are those it lacks.
		if ! python3 -I "$HERE/../lib/mod-strings.py" "$STAND/kit/game/mods/$ID" "$STAND/zh" > "$OUT/strings-$ID.json" 2> "$OUT/strings-$ID.err"; then
			FINDINGS+=("no string table of $ID: $(tail -1 "$OUT/strings-$ID.err")")
			RC=1
		fi
		run "mod-$ID-first" MOD="$ID" MOD_STRINGS="$OUT/strings-$ID.json" games-mod.mjs "$MOD_URL" "$OUT/first" "$P" first chrome
		run "mod-$ID-again" MOD="$ID" MOD_STRINGS="$OUT/strings-$ID.json" games-mod.mjs "$MOD_URL" "$OUT/again" "$P" again chrome
		# The engine's missing strings in each match, against the mod's table (games-mod.mjs: FAIL lines).
		must "mod-$ID-first" "strings: "
		must "mod-$ID-again" "strings: "
		[ -n "$FWD" ] && kill "$FWD" 2>/dev/null
		[ "$P" = "$OUT/profile" ] && rm -rf "$P" ;;
	zhr-client)
		# The points are of the page of 1600x900: EXIT GAME of the menu, its confirmation, the tabs and EXIT of the score screen.
		run zhr-client MOD=zh-reforged KEEP=1 ARMY="${ZHR_ARMY:-China}" \
			CLICKS="${ZHR_CLICKS:-star:1561,712 closed:key:Escape menu:key:Escape exit:800,476 yes:${ZHR_YES:-1000,517} score:wait:4000 graphs:1348,57 order:1484,57 out:1424,834 ending:lobby:60000}" \
			coord-generals.mjs "$URL" "$OUT/shots" "$OUT/profile" first chrome
		must zhr-client "the game kept in the browser"
		must zhr-client "the match of zh-reforged shows"
		must zhr-client "the lobby shows the ending"
		# The score screen is the game's own and stays until its EXIT.
		grep -q -- "order: no frame of the engine" "$OUT/zhr-client.out" && FINDINGS+=("zhr-client: the score screen of the game was gone before its EXIT")
		rm -rf "$OUT/profile" ;;
	zhr-tour)
		LAB="$LT/zhr/lab"; P="$OUT/page"; KIT="$(readlink -f "$STAND/kit")"; MODS="$KIT/site/mods/zh-reforged"
		mkdir -p "$P/mod"; cp -rs "$KIT"/site/engine/zhr-*/. "$P/"
		ln -s "$(ls -t "$MODS"/*/Overlay.big | head -1)" "$P/mod/Overlay.big"
		printf '{"archives": ["Overlay.big"], "sizes": {"Overlay.big": %s}}' "$(stat -Lc %s "$P/mod/Overlay.big")" > "$P/mod/index.json"
		LOGS+=("$OUT/zhr-tour.out")
		# Which sounds and particles only one of the two had is chance in so few matches: the log has them, and they fail nothing.
		tours() { PAGE="$P" SERVER_BINARY="$KIT/game/commanders-server" MOD_DIR="$KIT/game/mods/zh-reforged" AGAIN=1 bash "$LAB/sweep-remote.sh" "$@" >> "$OUT/zhr-tour.out" 2>&1; }
		tours suite "${ZHR_TOURS:-battle:50 orders:100 tech:80 powers:60:each=6}" "${ZHR_ARMIES:-3 2 4}"
		tours motion "${ZHR_MOTION_TOURS:-fly:150 shots:95 deaths:190 looks:100}" "${ZHR_MOTION_ARMIES:-2}"
		grep -q "^== .* [1-9][0-9]* differences\|no result of" "$OUT/zhr-tour.out" && RC=1
		must zhr-tour "sweep suite: "
		must zhr-tour "sweep motion: "
		while IFS= read -r line; do FINDINGS+=("zhr-tour: ${line:0:240}"); done < <(grep "^== .* [1-9][0-9]* differences\|no result of" "$OUT/zhr-tour.out") ;;
	zhrm-watch)
		run zhrm-watch MOD=zh-remastered coord-watch-contra.mjs "$URL" "$OUT/shots"
		must zhrm-watch "PASS" ;;
	zhr-watch)
		run zhr-watch MOD=zh-reforged coord-watch-contra.mjs "$URL" "$OUT/shots"
		must zhr-watch "PASS" ;;
	watch-contra)
		run watch-contra coord-watch-contra.mjs "$URL" "$OUT"
		must watch-contra "PASS" ;;
	*) echo "no check $CHECK" >&2; exit 2 ;;
esac
ARGS=()
for l in "${LOGS[@]}"; do ARGS+=(--log "$l"); done
for f in "${FINDINGS[@]}"; do ARGS+=(--finding "$f"); done
python3 -I "$HERE/../lib/result.py" "$OUT" "$CHECK" "$RC" "$(python3 -c "import time; print(round(time.time() - $T0, 1))")" "${ARGS[@]}"
status=$?
[ $status -eq 0 ] && [ "${QA_SHOTS:-}" != all ] && find "$OUT" -name '*.png' -delete
exit $status
