#!/usr/bin/env bash
# The browser check of the talents of Zero Hour Reforged on the staging stand, on the Linux test machine: for each army a match of
# coord-generals.mjs (MOD=zh-reforged) with a player of rank 10, the window of the general's powers with the strip of the talents, and
# clicks on it. Pictures and logs in <out>/<army>. Chromium muted, on the shared GPU lock, one army after another.
#   [TALENTS="x,y ... hover:x,y"] talents-check.sh <out dir> [USA China GLA]
# With BATTLE="<pictures>x<milliseconds>" the match is that of battle-scenario.txt (or of SCENARIO) instead, for its explosions, smoke and fire;
# with BATTLE_PAGE=1 the pictures are those of the page, as the player sees it, not the engine's own;
# with GAME=webgl or GAME=webgpu it is a match of plain Zero Hour (coord-staging-match.mjs) with that renderer,
# and ENGINE_PARAMS more parameters of the engine's page (modern=0).
# With NEXT_FILE (zh-reforged/dev.sh) the scenario goes into that file of a stand of this machine, not to the staging stand; with
# GPU=webgpu the engine draws on WebGPU; CLICKS as coord-generals.mjs has it.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
OUT="$(mkdir -p "$1" && readlink -f "$1")"; shift
[ $# -gt 0 ] || set -- USA China GLA
VM=(ssh -i "$HOME/.ssh/commanders_vm" -p 2223 -o UserKnownHostsFile="$HOME/.ssh/known_hosts_staging_vm" commanders@127.0.0.1)
# The scenario of the next game goes to both nodes of the stand: the one beside the lobby takes the games first, and only two at a time.
NEXT=()
for node in $([ -n "${NEXT_FILE:-}" ] || echo /srv/commanders-local-node /srv/commanders-node); do
	color="$("${VM[@]}" "basename \"\$(readlink $node/current)\"")"
	NEXT+=("$node/data/node-games-$color/next-game-scenario.txt")
done
FAILED=0
for army in "$@"; do
	case "$army" in USA) center=AmericaCommandCenter ;; China) center=ChinaCommandCenter ;; *) center=GLACommandCenter ;; esac
	rm -rf "${OUT:?}/$army"
	mkdir -p "$OUT/$army/profile" "$OUT/$army/shots"
	ln -sfn "$PW_MODULES" "$OUT/$army/node_modules"
	cp "$HERE/coord-generals.mjs" "$HERE/coord-staging-match.mjs" "$OUT/$army/"
	run=("$OUT/$army/coord-generals.mjs" "${LOBBY:-https://staging.commanders-online.net}" "$OUT/$army/shots" "$OUT/$army/profile" first chrome)
	[ -z "${GAME:-}" ] || run=("$OUT/$army/coord-staging-match.mjs" "${LOBBY:-https://staging.commanders-online.net}" "$GAME" "$OUT/$army/shots" 40)
	{ if [ -n "${BATTLE:-}" ]; then cat "${SCENARIO:-$HERE/battle-scenario.txt}"; else
		printf 'origin start\nmoney 10000\nrank 10\nobject %s 0 0 0 0 1 0 -1 1 0 -\n' "$center"; fi; } \
		| if [ -n "${NEXT_FILE:-}" ]; then cat > "$NEXT_FILE"; else
			"${VM[@]}" "cat > /tmp/talents-scenario.txt && for next in ${NEXT[*]}; do sudo -n -u commanders-node cp /tmp/talents-scenario.txt \$next; done"
		fi
	[ -n "${BATTLE:-}" ] || TALENTS="${TALENTS:-}"
	flock -s "$LT/gpu.lock" distrobox enter commanders-web -- \
		env MOD=zh-reforged ARMY="$army" ${GPU:+GPU="$GPU"} ${CLICKS:+CLICKS="$CLICKS"} ${PAGE_SHOTS:+PAGE_SHOTS=1} ${BATTLE:+BATTLE="$BATTLE"} ${BATTLE_PAGE:+BATTLE_PAGE=1} ${ENGINE_PARAMS:+ENGINE_PARAMS="$ENGINE_PARAMS"} ${TALENTS+TALENTS="$TALENTS"} nice -n 19 taskset -c "$CPUS" timeout 300 \
		node "${run[@]}" > "$OUT/$army/run.out" 2>&1
	echo "$army: exit $? ($(tr -cd '\11\12\15\40-\176' < "$OUT/$army/run.out" | grep -E '^\[[0-9:]{8}\]' | tail -1 | cut -c1-160))"
	if [ -n "${NEXT_FILE:-}" ]; then rm -f "${NEXT_FILE:?}"; else "${VM[@]}" "sudo -n -u commanders-node rm -f ${NEXT[*]:?}"; fi
	# Black smoke, fire and ranks: draws whose second texture stage was left on without a texture (the engine says so when it makes the shader).
	log="$OUT/$army/shots/engine-log.txt"
	if [ -f "$log" ] && grep -a "their color is black" "$log" | sort | uniq -c; then echo "$army: FAIL, black draws"; FAILED=1; fi
	rm -rf "$OUT/$army/profile"
done
exit $FAILED
