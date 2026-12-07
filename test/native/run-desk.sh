#!/usr/bin/env bash
# The app on a desktop as a player has it, against a stand of the suite (--native of suite.sh): native/buildhost/test/desktop-run.sh
# of the kit's tree, a KWin of its own with two outputs (a wide primary one and a second), the app on the wide
# one over the whole screen, silent, a match with an easy bot, and the menu over the match clicked with the real pointer
# (xdotool), after the pointer went over the game: SETTINGS, BACK TO THE GAME, SURRENDER and its question. The cases
# native and native-linux click the menu from the page, which no pointer needs: under Wine the game's held cursor took the
# clicks of the menu on a desktop and they passed, while on Linux a real click on the menu did nothing in a match.
# The app is the one the players have, the previous kit's: it has to update itself to the stand's version first, or, an
# app for Linux of before "linux-app" of the index, open the lobby at once and get its banner to download the new
# version (old apps did not update themselves: their download hung at 32 MiB over HTTP/2).
#   run-desk.sh <linux|windows> <stand folder> <out folder>
# Pass: desktop-run.sh says RESULT PASS (its TEST-DONE, no real click that did nothing, and the update or the banner).
# One app on the GPU at a time (the native lock, and the suite's gpu.lock that suite.py takes for it).
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
SYSTEM="$1"; STAND="$(readlink -f "$2")"; OUT="$(mkdir -p "$3" && readlink -f "$3")"
CASE="desk-$SYSTEM"
T0=$(date +%s.%N)
URL="$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["url"])' "$STAND/stand.json")"
KIT_DIR="$(kit_dir "$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["kit"])' "$STAND/stand.json")")"
seconds() { python3 -c "import time; print(round(time.time() - $T0, 1))"; }
skip() { python3 -I "$HERE/../lib/result.py" "$OUT" "$CASE" 0 "$(seconds)" --skip "$1"; exit 0; }

# The kit's version, and the kit before it, whose app the players have: the newest kit of a smaller number.
NUMBER="$(basename "$KIT_DIR" | sed -n 's/.*-v\([0-9]*\)-.*/\1/p')"
VERSION="$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "$KIT_DIR/site/download/index.json" 2>/dev/null)"
[ -n "$NUMBER" ] && [ -n "$VERSION" ] || skip "no version of the kit $KIT_DIR"
# An unpacked kit before its .tar.xz of the same number.
PREV="$(python3 -I - "$NUMBER" "$LT/test-kits" "$HOME/commanders-kits" <<'PY'
import os, re, sys
number, found = int(sys.argv[1]), []
for folder in sys.argv[2:]:
    for name in os.listdir(folder) if os.path.isdir(folder) else []:
        m = re.match(r'commanders-online-server-.*-v(\d+)-[0-9a-f]+(\.tar\.xz)?$', name)
        path = os.path.join(folder, name)
        if m and int(m.group(1)) < number and (os.path.isdir(path) or m.group(2)):
            found.append((int(m.group(1)), os.path.isdir(path), path))
print(max(found)[2] if found else '')
PY
)"
# DESK_PREV: the kit whose app updates (its folder or .tar.xz) in place of the newest kit before, as the live site's app
# when kits of staging came between (for example v309 on the live site, v310-v313 on staging only).
[ -n "${DESK_PREV:-}" ] && PREV="$DESK_PREV"
[ -n "$PREV" ] || skip "no kit before v$NUMBER"
CASE_DIR="$LT/native-client/cases/suite-$CASE"
rm -rf "$CASE_DIR"; mkdir -p "$CASE_DIR/prev"
trap 'rm -rf "$CASE_DIR"' EXIT
if [ -d "$PREV" ]; then
	cp -a "$PREV/site/download/." "$CASE_DIR/prev/"
else
	nice -n 15 tar -xJf "$PREV" -C "$CASE_DIR/prev" --strip-components=2 --wildcards 'site/download/*' 2>/dev/null
fi
PREV_INDEX="$CASE_DIR/prev/index.json"
[ -f "$PREV_INDEX" ] || skip "no site/download/index.json in $(basename "$PREV")"
if [ "$SYSTEM" = linux ]; then
	APP="$CASE_DIR/prev/$(python3 -I -c 'import json,sys; i = json.load(open(sys.argv[1])); print((i.get("linux-app") or i["linux"])["file"])' "$PREV_INDEX" 2>/dev/null)"
	# An app of before "linux-app" does not read the bundle of this kit: the lobby's banner instead of the update.
	if python3 -I -c 'import json,sys; sys.exit(0 if "linux-app" in json.load(open(sys.argv[1])) else 1)' "$PREV_INDEX"; then EXPECT=update; else EXPECT=banner; fi
else
	APP="$CASE_DIR/prev/CommandersOnline.exe"
	EXPECT=update
fi
[ -f "$APP" ] || skip "no app for $SYSTEM in $(basename "$PREV")"
PREV_VERSION="$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "$PREV_INDEX")"
[ "$PREV_VERSION" = "$VERSION" ] && EXPECT=same

# The desk tools of the kit's own engine commit, from the kit's source tree that sync.sh --sources puts on the build host.
SRC_TOOL="$HOME/buildroot/game/test-server/native/buildhost/test"
[ -x "$SRC_TOOL/desktop-run.sh" ] || skip "no $SRC_TOOL/desktop-run.sh (sync.sh --sources)"
cp -a "$SRC_TOOL" "$CASE_DIR/tool"
echo "the app of $(basename "$PREV") ($PREV_VERSION) on a desk against v$NUMBER ($VERSION): $EXPECT" | tee "$OUT/desk.txt"
ENVS=(DESK_EASY=1)
case "$EXPECT" in
	update) ENVS+=(DESK_EXPECT_UPDATE="$VERSION") ;;
	banner) ENVS+=(DESK_EXPECT_BANNER=1) ;;
esac
# One run of desktop-run.sh: its output in <out>/<part>.out and its logs beside it; a finding when it did not pass.
F=()
RUNS=""
desk() {
	local part="$1" app="$2"; shift 2
	env "$@" flock "$LT/native-client/.suite-native.lock" "$CASE_DIR/tool/desktop-run.sh" "suite-$SYSTEM" "$app" "$URL" 60 > "$OUT/$part.out" 2>&1
	local run
	run="$(sed -n 's/^run //p' "$OUT/$part.out" | head -1)"
	RUNS="$RUNS $run"
	mkdir -p "$OUT/$part"
	[ -n "$run" ] && [ -d "$run" ] && cp -a "$run/steps.txt" "$run/shell.log" "$run/engine-game.log" "$OUT/$part/" 2>/dev/null
	grep -q "^RESULT PASS" "$OUT/$part.out" || F+=(--finding "$part: no RESULT PASS: $( { grep -E "NOT UPDATED|RESULT" "$OUT/$part.out"; grep -E "REAL-CLICK-FAILED|TEST-FAILED" "$OUT/$part/shell.log" 2>/dev/null; } | tail -4 | tr '\n' ' ' | cut -c1-400)")
}
if [ "$SYSTEM" = linux ]; then
	# The players' bundle has the test's hooks: the app of before updates itself (or gets the banner) and plays the match.
	desk desk "$APP" "${ENVS[@]}"
else
	# The players' app of Windows has no --test-script: its update in a run of its own, then the kit's test build (the same
	# shell with the hooks) plays the match with the real pointer.
	if [ "$EXPECT" = update ]; then
		desk update "$APP" DESK_UPDATE_ONLY=1 DESK_EXPECT_UPDATE="$VERSION"
	fi
	if [ -f "$KIT_DIR/test/CommandersOnline-test.exe" ]; then
		desk desk "$KIT_DIR/test/CommandersOnline-test.exe" DESK_EASY=1
	else
		F+=(--finding "no test/CommandersOnline-test.exe in the kit: the match with the real pointer did not run")
	fi
fi
RC=0
[ "${#F[@]}" -gt 0 ] && RC=1
python3 -I "$HERE/../lib/result.py" "$OUT" "$CASE" "$RC" "$(seconds)" --log "$OUT/desk.out" "${F[@]}" \
	--note "app of $(basename "$PREV"), $EXPECT, runs$RUNS"
