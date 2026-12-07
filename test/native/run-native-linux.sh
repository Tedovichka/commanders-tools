#!/usr/bin/env bash
# The native client for Linux against a stand of the suite (--native of suite.sh): the kit's own players' bundle,
# site/download/commanders-online-linux-x86_64-v<N>-<commit>.tar.gz (index.json names it), unpacked and run as a player has it, by the native session's
# ~/commanders-host/native-client/tool/native-mvp-linux.sh: in a headless gamescope with a null sink, the engine of
# the stand under Proton's wine in the native session's test prefix, Zero Hour native-client/zh; a match, the chat, Esc,
# surrender, the results, then the settings kept; with KIT_GAME the server checks of the kit's game folder.
# Until 4 Nov the suite never ran the Linux app: v139's crashed on the player's PC (libsoup off its main context).
#   run-native-linux.sh <stand folder> <out folder>
# Pass: native-mvp-linux.sh ends with 0 and says NATIVE-MVP PASS.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
STAND="$(readlink -f "$1")"; OUT="$(mkdir -p "$2" && readlink -f "$2")"
T0=$(date +%s.%N)
URL="$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["url"])' "$STAND/stand.json")"
KIT_DIR="$(kit_dir "$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["kit"])' "$STAND/stand.json")")"
TOOL="$LT/native-client/tool"
# The bundle that site/download/index.json names (commanders-online-linux-x86_64-v<N>-<commit>.tar.gz, the kits after v220); a kit
# of before has it without the version.
BUNDLE="$KIT_DIR/site/download/$(python3 -I -c 'import json,sys
try: index = json.load(open(sys.argv[1])); print((index.get("linux-app") or index["linux"])["file"])
except Exception: print("commanders-online-linux-x86_64.tar.gz")' "$KIT_DIR/site/download/index.json")"
if [ ! -f "$BUNDLE" ] || [ ! -x "$TOOL/native-mvp-linux.sh" ]; then
	python3 -I "$HERE/../lib/result.py" "$OUT" native-linux 0 0 --skip "no Linux bundle in the kit or no $TOOL/native-mvp-linux.sh"
	exit 0
fi
export KIT_GAME="$KIT_DIR/game"
# With --mods and a kit that carries the mod NATIVE_GAME (contra by default): a match of it in the Linux app too.
if [ "${SUITE_MODS:-0}" = 1 ] && [ -f "$KIT_DIR/game/mods/${NATIVE_GAME:-contra}/mod.json" ]; then
	export NATIVE_GAME="${NATIVE_GAME:-contra}"
	NATIVE_CHECKSUM="$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["dataChecksum"])' "$KIT_DIR/game/mods/$NATIVE_GAME/mod.json")"
	export NATIVE_CHECKSUM
else
	unset NATIVE_GAME
fi
# The app cases run side by side. Each has its own Wine prefix, game folder
# and data: copies of native-client's on btrfs that share their blocks, so instant and free, removed at the end.
CASE_DIR="$LT/native-client/cases/$(basename "$OUT")-linux"
rm -rf "$CASE_DIR"; mkdir -p "$CASE_DIR"
cp -a --reflink=auto "$LT/native-client/pfx" "$CASE_DIR/pfx"
if [ -z "${GAME_DIR:-}" ]; then cp -a --reflink=auto "$LT/native-client/zh" "$CASE_DIR/zh"; export GAME_DIR="$CASE_DIR/zh"; fi
export NATIVE_PREFIX="$CASE_DIR/pfx" NATIVE_LINUX_DATA="$CASE_DIR/linux-data" NATIVE_LINUX_CACHE="$CASE_DIR/linux-cache" \
	NATIVE_RUN_TAG=linux CPUS="${CPUS:-0-7}"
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
flock "$LT/native-client/.suite-native.lock" "$TOOL/native-mvp-linux.sh" "$BUNDLE" site "${URL%/}/app/" > "$OUT/native-mvp-linux.out" 2>&1
RC=$?
F=()
grep -q "NATIVE-MVP PASS" "$OUT/native-mvp-linux.out" || F+=(--finding "no NATIVE-MVP PASS: $(grep -E "NATIVE-MVP FAIL|TEST-FAILED|===" "$OUT/native-mvp-linux.out" | tail -3 | tr '\n' ' ' | cut -c1-300)")
python3 -I "$HERE/../lib/result.py" "$OUT" native-linux "$RC" "$(python3 -c "import time; print(round(time.time() - $T0, 1))")" --log "$OUT/native-mvp-linux.out" "${F[@]}" \
	--note "bundle $BUNDLE"
