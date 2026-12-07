#!/usr/bin/env bash
# A unit test of the suite, of the commit that the kit names (VERSION.txt):
#   unit.sh netauthority <kit folder> <out folder>   NetAuthority with Google Test, of the game server's commit
#   unit.sh lobby <kit folder> <out folder>          tests/Lobby.Tests and the web lobby's (npm test), of the lobby's commit
#   unit.sh engine-page <kit folder> <out folder>    the engine page's (web/tests/page, node --test), of its commit
# The source is a tree synced from the editing machine (game/test-server, lobby/test-lobby of the build folder: sync.sh
# --sources does it); without it, any synced tree of that commit (*/*/.source there) is copied there, read only
# for its owner. The build stays in our tree, so the next run builds only what changed. Builds go through the remote
# scripts of tools/buildhost (build-infra/bin) on CPUS at nice 10.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
WHAT="$1"; KIT="$2"; OUT="$(mkdir -p "$3" && readlink -f "$3")"
T0=$(date +%s.%N)
eval "$(kit_info "$KIT")"
case "$WHAT" in
	netauthority) SHA="$server"; KIND=game; TREE="$HOME/buildroot/game/test-server" ;;
	lobby) SHA="$lobby"; KIND=lobby; TREE="$HOME/buildroot/lobby/test-lobby" ;;
	engine-page) SHA="${web:-$server}"; KIND=game; TREE="$HOME/buildroot/game/test-server" ;;
	*) echo "unit.sh netauthority|lobby|engine-page <kit> <out>" >&2; exit 2 ;;
esac
result() { python3 -I "$HERE/../lib/result.py" "$OUT" "$WHAT" "$1" "$(python3 -c "import time; print(round(time.time() - $T0, 1))")" --log "$OUT/test.out" "${@:2}"; }
sha_of() { sed -n 's/^SOURCE_SHA=//p' "$1/.source" 2>/dev/null; }
{
	if [[ "$(sha_of "$TREE")" != "$SHA"* ]]; then
		FOUND=""
		for t in "$HOME/buildroot/$KIND"/*; do
			[ "$t" = "$TREE" ] && continue
			[[ "$(sha_of "$t")" == "$SHA"* ]] && [ "$(sed -n 's/^SOURCE_DIRTY=//p' "$t/.source")" = false ] && { FOUND="$t"; break; }
		done
		if [ -z "$FOUND" ]; then
			echo "no synced tree of $KIND commit $SHA: on the editing machine, tools/test/sync.sh --sources"
			# A finding of its own, not a case without a result (the unit runs of v131 and v134).
			result 3 --finding "no synced tree of $KIND commit $SHA: on the editing machine, tools/test/sync.sh --sources"
			exit 3
		fi
		echo "the source of $SHA from $FOUND"
		mkdir -p "$TREE"
		rsync -a --delete --exclude '/build*/' --exclude 'bin/' --exclude 'obj/' --exclude 'node_modules/' --exclude '/publish/' "$FOUND/" "$TREE/"
	fi
	echo "tree $TREE: $(grep -E 'SOURCE_(SHORT|BRANCH)' "$TREE/.source" | tr '\n' ' ')"
	export CPUS_BUILD="$CPUS" BUILD_JOBS="${BUILD_JOBS:-20}"
	case "$WHAT" in
		netauthority) "$LT/build-infra/bin/test-netauthority.sh" "$TREE" ;;
		lobby) "$LT/build-infra/bin/lobby.sh" test "$TREE"
			echo "dotnet test exit $?"
			# The web lobby's own unit tests, where the commit has them: Node of the toolchain runs TypeScript as it is,
			# through the harness of the tests (tests/harness.mjs) where there is one.
			if compgen -G "$TREE/web/tests/*.test.ts" > /dev/null; then
				echo "the web lobby's unit tests"
				HARNESS=""
				[ -f "$TREE/web/tests/harness.mjs" ] && HARNESS="--import ./tests/harness.mjs"
				distrobox enter commanders-webbuild -- bash -c "cd '$TREE/web' && nice -n $NICE taskset -c $CPUS '$HOME/work/toolchain/node/bin/node' $HARNESS --test tests/*.test.ts"
			fi ;;
		engine-page)
			if compgen -G "$TREE/web/tests/page/*.test.mjs" > /dev/null; then
				echo "the engine page's unit tests"
				distrobox enter commanders-webbuild -- bash -c "cd '$TREE' && nice -n $NICE taskset -c $CPUS '$HOME/work/toolchain/node/bin/node' --import ./web/tests/page/harness.mjs --test web/tests/page/*.test.mjs"
			else
				echo "the commit has no unit tests of the engine page (web/tests/page)"
			fi ;;
	esac
} > "$OUT/test.out" 2>&1
RC=$?
F=()
case "$WHAT" in
	netauthority) grep -q "PASSED" "$OUT/test.out" || F=(--finding "no PASSED from Google Test") ;;
	# Its exit, not a summary line: the console logger of lobby.sh says "Test Run Successful.", -v q said "Passed!".
	lobby) grep -q "^dotnet test exit 0$" "$OUT/test.out" || F=(--finding "dotnet test did not pass")
		if grep -q "the web lobby's unit tests" "$OUT/test.out" && ! grep -qE "^ℹ fail 0$" "$OUT/test.out"; then
			F+=(--finding "the web lobby's unit tests did not pass: $(grep -E '^✖|^ℹ (pass|fail)' "$OUT/test.out" | head -4 | tr '\n' ' ')")
		fi ;;
	engine-page)
		if grep -q "the engine page's unit tests" "$OUT/test.out" && ! grep -qE "^ℹ fail 0$" "$OUT/test.out"; then
			F=(--finding "the engine page's unit tests did not pass: $(grep -E '^✖|^ℹ (pass|fail)' "$OUT/test.out" | head -4 | tr '\n' ' ')")
		fi ;;
esac
# A failed test of dotnet is "  Failed Lobby.Tests.<name> [time]"; "Failed to invoke hub method" is a test's own log.
grep -E "^\[  FAILED  \]|^\s*Failed [A-Za-z0-9_.]+ \[|error [A-Z]+[0-9]+" "$OUT/test.out" | head -10 | while read -r l; do echo "$l"; done > "$OUT/failed.txt"
while read -r l; do F+=(--finding "$l"); done < "$OUT/failed.txt"
[ $RC -eq 0 ] || [ ${#F[@]} -gt 0 ] || F=(--finding "exit $RC: $(tail -3 "$OUT/test.out" | tr '\n' ' ')")
result "$RC" "${F[@]}" --note "$(grep -E "PASSED|Passed!|Failed:|^ +Passed: [0-9]|^ℹ pass|no unit tests" "$OUT/test.out" | tail -1)"
