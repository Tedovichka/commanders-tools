#!/usr/bin/env bash
# The native client's MVP against a stand of the suite (--native of suite.sh; off by default: GPU and Proton), by the
# native session's own check, ~/commanders-host/native-client/tool/native-mvp.sh: the shell under Proton in a
# headless gamescope, a match on a custom map with a Gamma set, the chat line, Esc, SURRENDER, the results; then a new
# start of the shell keeps that Gamma.
#   run-native.sh <stand folder> <out folder>
# NATIVE_SHELL: the shell's CommandersOnline.exe (the kit's test/CommandersOnline-test.exe by default, else its site/download one, else the newest of
# native-client/runs); NATIVE_ENGINE: an engine
# exe, or "site" (default) for the engine the stand's site serves; NATIVE_MAP: the custom map (native-mvp.sh's default).
# shell-run.sh takes the bench lock, refuses while a game runs on the desktop, and ends gamescope only gracefully (never killed).
# Pass: native-mvp.sh ends with 0 and says NATIVE-MVP PASS.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
STAND="$(readlink -f "$1")"; OUT="$(mkdir -p "$2" && readlink -f "$2")"
T0=$(date +%s.%N)
URL="$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["url"])' "$STAND/stand.json")"
KIT_DIR="$(kit_dir "$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["kit"])' "$STAND/stand.json")")"
TOOL="$LT/native-client/tool"
# The kit's own shell: its test build, the site's shell with --test-script and --screenshot, which native-mvp.sh drives
# and the site's exe has no more (antivirus heuristics); the site's in a kit of before; the newest of
# native-client/runs only for a kit without one.
SHELL_EXE="${NATIVE_SHELL:-}"
[ -z "$SHELL_EXE" ] && [ -f "$KIT_DIR/test/CommandersOnline-test.exe" ] && SHELL_EXE="$KIT_DIR/test/CommandersOnline-test.exe"
[ -z "$SHELL_EXE" ] && [ -f "$KIT_DIR/site/download/CommandersOnline.exe" ] && SHELL_EXE="$KIT_DIR/site/download/CommandersOnline.exe"
[ -z "$SHELL_EXE" ] && SHELL_EXE="$(ls -t "$LT"/native-client/runs/*/app/CommandersOnline.exe 2>/dev/null | head -1)"
if [ ! -f "$SHELL_EXE" ] || [ ! -x "$TOOL/native-mvp.sh" ]; then
	python3 -I "$HERE/../lib/result.py" "$OUT" native 0 0 --skip "no native shell (NATIVE_SHELL) or no $TOOL/native-mvp.sh"
	exit 0
fi
cp "$SHELL_EXE" "$OUT/CommandersOnline.exe"
# With --mods (SUITE_MODS=1) and a kit that carries the mod NATIVE_GAME (contra by default): native-mvp.sh's step C, a
# match of it in the app, which must load the data checksum of the kit's mod.json. The first run downloads the mod into
# the test's Zero Hour.
# The kit's game folder: native-mvp.sh then also runs its server checks (the patch's checksum with a mod's archives under
# CommandersOnlineData, and a mod's own).
export KIT_GAME="$KIT_DIR/game"
if [ "${SUITE_MODS:-0}" = 1 ] && [ -f "$KIT_DIR/game/mods/${NATIVE_GAME:-contra}/mod.json" ]; then
	export NATIVE_GAME="${NATIVE_GAME:-contra}"
	NATIVE_CHECKSUM="$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["dataChecksum"])' "$KIT_DIR/game/mods/$NATIVE_GAME/mod.json")"
	export NATIVE_CHECKSUM
else
	unset NATIVE_GAME
fi
# The lobby page, as the shell opens by default: its test script runs only under /app, and the stand's root is the
# front page (the run of v131 waited 30 minutes on it).
# The app cases run side by side. Each has its own Wine prefix, game folder
# and data: copies of native-client's on btrfs that share their blocks, so instant and free, removed at the end.
CASE_DIR="$LT/native-client/cases/$(basename "$OUT")-win"
rm -rf "$CASE_DIR"; mkdir -p "$CASE_DIR"
cp -a --reflink=auto "$LT/native-client/pfx" "$CASE_DIR/pfx"
if [ -z "${GAME_DIR:-}" ]; then cp -a --reflink=auto "$LT/native-client/zh" "$CASE_DIR/zh"; export GAME_DIR="$CASE_DIR/zh"; fi
export NATIVE_PREFIX="$CASE_DIR/pfx" NATIVE_LINUX_DATA="$CASE_DIR/linux-data" NATIVE_LINUX_CACHE="$CASE_DIR/linux-cache" \
	NATIVE_RUN_TAG=win CPUS="${CPUS:-16-21}"
trap 'rm -rf "$CASE_DIR"' EXIT
# The native tools of the kit's own engine commit (native/buildhost/test), from the kit's source tree that sync.sh --sources
# puts on the build host (pick.py syncs it for these cases): the copy in native-client/tool stayed as the native session
# left it, without the checks the tree has had since (one window, a mod's version that is not whole).
SRC_TOOL="$HOME/buildroot/game/test-server/native/buildhost/test"
if [ -x "$SRC_TOOL/native-mvp.sh" ] && cp -a "$SRC_TOOL" "$CASE_DIR/tool"; then
	TOOL="$CASE_DIR/tool"
	echo "the native tools of $(sed -n 's/^SOURCE_SHORT=//p' "$HOME/buildroot/game/test-server/.source" 2>/dev/null || echo "the kit's tree")"
fi
# One app case on the GPU at a time: two headless gamescopes side by side put the driver into Xid 51 (BAD_TSG)
# and then 154 (the GPU wants a reset), on 3 Nov and again on 4 Nov 02:37. The other cases run beside them.
flock "$LT/native-client/.suite-native.lock" "$TOOL/native-mvp.sh" "$OUT/CommandersOnline.exe" "${NATIVE_ENGINE:-site}" "${URL%/}/app/" ${NATIVE_MAP:+"$NATIVE_MAP"} > "$OUT/native-mvp.out" 2>&1
RC=$?
F=()
grep -q "NATIVE-MVP PASS" "$OUT/native-mvp.out" || F+=(--finding "no NATIVE-MVP PASS: $(grep -E "NATIVE-MVP FAIL|TEST-FAILED|===" "$OUT/native-mvp.out" | tail -3 | tr '\n' ' ' | cut -c1-300)")
python3 -I "$HERE/../lib/result.py" "$OUT" native "$RC" "$(python3 -c "import time; print(round(time.time() - $T0, 1))")" --log "$OUT/native-mvp.out" "${F[@]}" \
	--note "shell $SHELL_EXE"
