#!/usr/bin/env bash
# The apps that carry an engine of their own, for the engine of a kit: the app for macOS (built on this Mac, which has
# Apple's SDK) and the APK (built on the build host), each put where make-kit.sh takes it. The apps for Windows and Linux
# load the engine of the site and need nothing of this.
#   ./make-apps.sh <commit of the engine> <the kit's version, as v378>
# make-kits.sh runs it before each kit. An app that is there for this commit already is kept, so a kit with a change of
# the lobby alone builds none. From 17 Nov to 28 Dec 2026 nobody built them, and the site gave its players an engine
# without saved games, replays and C&C Generals: make-kit.sh takes no app of another engine any more.
#   APPS_TREE  the worktree of the engine that they are built in, moved to the commit (<work>/GeneralsGameCode-apps, made
#              when it is not there)
#   GAME_TREE  a worktree of the engine that knows the commit (<work>/GeneralsGameCode)
#   JOBS       the jobs of the build on this Mac (6)
set -euo pipefail
. "$(dirname "$0")/common.sh"
GAME_TREE="${GAME_TREE:-$HOME/work/GeneralsGameCode}"
APPS_TREE="${APPS_TREE:-$HOME/work/GeneralsGameCode-apps}"
VERSION="${2:?./make-apps.sh <commit of the engine> <the version of the kit, as v378>}"
case "$VERSION" in v[0-9]*) ;; *) echo "the version of the kit, as v378: $VERSION" >&2; exit 2 ;; esac
FULL="$(git -C "$GAME_TREE" rev-parse "$1^{commit}")"
C="${FULL:0:8}"
MAC_PLACE=/srv/games/commanders/mac-release/CommandersOnline-mac.zip
APK_PLACE=/srv/games/commanders/apk-release

# The engine that each of the two is for now, as its own version.txt says; empty for one that does not say.
ABOUT="$("${SSH[@]}" python3 -I - "$MAC_PLACE" "$APK_PLACE/CommandersOnline.apk" <<'PY'
import sys, zipfile
for path, name, key in ((sys.argv[1], "CommandersOnline.app/Contents/Resources/version.txt", "site"), (sys.argv[2], "assets/version.txt", "commit")):
    try:
        lines = zipfile.ZipFile(path).read(name).decode().splitlines()
        print(dict(line.split(" ", 1) for line in lines if " " in line).get(key, "-"))
    except Exception:
        print("-")
PY
)"
MAC_FOR="$(sed -n 1p <<< "$ABOUT")"
APK_FOR="$(sed -n 2p <<< "$ABOUT")"
if [ "$MAC_FOR" = "$C" ] && [ "$APK_FOR" = "$C" ]; then
	echo "the apps for macOS and Android are for the engine $C already"
	exit 0
fi

[ -e "$APPS_TREE/.git" ] || git -C "$GAME_TREE" worktree add -q --detach "$APPS_TREE" "$FULL"
[ -z "$(git -C "$APPS_TREE" status --porcelain --untracked-files=no)" ] || { echo "uncommitted changes in $APPS_TREE" >&2; exit 2; }
git -C "$APPS_TREE" checkout -q --detach "$FULL"

LOGS="$(mktemp -d)"
trap 'rm -rf "$LOGS"' EXIT
mac() {
	[ "$MAC_FOR" = "$C" ] && { echo "the app for macOS is for $C already"; return; }
	SITE_COMMIT="$C" UPLOAD=1 bash "$APPS_TREE/macos/tools/package.sh" "$VERSION" -j "${JOBS:-6}"
}
apk() {
	[ "$APK_FOR" = "$C" ] && { echo "the APK is for $C already"; return; }
	bash "$APPS_TREE/android/buildhost.sh" build
	# Android takes an update only with a higher versionCode: the number of the kit.
	VERSION_CODE="${VERSION#v}" VERSION_NAME="$VERSION" bash "$APPS_TREE/android/buildhost.sh" apk
	"${SSH[@]}" "set -e; F=\$(ls ~/buildroot/android/apk/CommandersOnline-$C*.apk | head -1); P=$APK_PLACE; cp \"\$F\" \$P/CommandersOnline-$VERSION-$C.apk
		cp \"\$F\" \$P/CommandersOnline.apk.part; mv \$P/CommandersOnline.apk.part \$P/CommandersOnline.apk; sha256sum \$P/CommandersOnline.apk"
}
# The two machines work at the same time.
mac > "$LOGS/mac" 2>&1 & MAC_PID=$!
apk > "$LOGS/apk" 2>&1 & APK_PID=$!
FAILED=0
wait $MAC_PID || FAILED=1
echo "== the app for macOS"; tail -n "$([ $FAILED = 1 ] && echo 60 || echo 8)" "$LOGS/mac"
APK_FAILED=0
wait $APK_PID || APK_FAILED=1
echo "== the APK"; tail -n "$([ $APK_FAILED = 1 ] && echo 60 || echo 4)" "$LOGS/apk"
[ $FAILED = 0 ] && [ $APK_FAILED = 0 ] || { echo "an app was not built: no kit of $C without it" >&2; exit 1; }
