#!/usr/bin/env bash
# The server kit of Commanders Online, all of it built on this machine, with the layout and names of
# tools/make-kits.sh:
#   make-kit.sh <tree of the game server> <tree of the web port> <tree of the lobby>
#   make-kit.sh --built <all/<commit> of the build folder> <tree of the lobby>
# --built takes the game server, the engine page and the native engine that tools/build-all of commanders/main built
# from one commit, into that folder: the kit then names that commit for all three.
# into ~/commanders-kits/commanders-online-server-[<release>-]v<N>-<server commit>.tar.xz and .debug next to it.
# The trees are clean checkouts that the editing machine synced (tools/buildhost/make-kits.sh). N counts in
# ~/commanders-kits/version.txt, and only a kit that was made takes its number. The Community Patch and the custom
# maps come from ~/commanders-kits/inputs (tools/buildhost/sync-inputs.sh on the editing machine). The mods come from
# ~/commanders-kits/inputs/mods/<id>, as the lobby's tools/mods/build-mod.sh built them there, for a lobby with the games
# of games.json (one that has tools/mods/make-mod-index.py); in both modes.
#   MODS="contra"           packs only these mods of the inputs (by default all; MODS="" none)
#   MOD_LINKS=0             copies a mod's archives into site/mods, instead of hard links to those of game/mods
#   RELEASE="Beta"          the release, in the name, VERSION.txt and the screens of the lobby, which name the number of
#                           the kit with it (Beta v186)
#   WEB_BUILD=0             takes the engine page as the tree has it built, without building it
#   PROTOCOL=17             the protocol of the game server, whose recordings of the benchmark the kit takes; make-kits.sh
#                           gives it with --built, a tree says it itself (Protocol.h)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/env.sh"
BUILT_ALL=""
if [ "$1" = --built ]; then
	BUILT_ALL="$(cd "$2" && pwd -P)"
	LOBBY_TREE="$(cd "$3" && pwd -P)"
	for part in server/commanders-server server/commanders-server.debug web/page/commanders.wasm windows/engine/files.json; do
		[ -f "$BUILT_ALL/$part" ] || { echo "no $BUILT_ALL/$part: build-all.sh <commit> server web windows first" >&2; exit 1; }
	done
else
	SERVER_TREE="$(cd "$1" && pwd -P)"
	WEB_TREE="$(cd "$2" && pwd -P)"
	LOBBY_TREE="$(cd "$3" && pwd -P)"
fi
PATCH_DIR="$KITS/inputs/community-patch/current"
# Control Bar Pro of TheSuperHackers, as tools/control-bar/build-control-bar.py of the game built it over the patch
# (control-bar/current of the work folder, which sync-inputs.sh brings).
CONTROLBAR_DIR="$KITS/inputs/control-bar/current"
MAPS_DIR="$KITS/inputs/custom-maps"
# The recordings of the benchmark of the settings (tools/benchmark), named for their protocol: <name>-p<N>.bin and
# <name>-p<N>-<variant>.bin. A kit takes those of its protocol only: an engine plays no other.
BENCH_DIR="$KITS/inputs/benchmark"
MODS_DIR="$KITS/inputs/mods"
PATCH_VERSION="$(head -n 1 "$PATCH_DIR/VERSION.txt")"

if [ -n "$BUILT_ALL" ]; then
	# The folder is named for the commit (and -dirty); BUILD.txt begins "commit <sha> on <branch>, ...".
	GAME_COMMIT="$(basename "$BUILT_ALL")"
	GAME_BRANCH="$(sed -n '1s/^commit [0-9a-f]* on \(.*\), [0-9]\{4\}-.*/\1/p' "$BUILT_ALL/BUILD.txt")"
	WEB_ENGINE_COMMIT="$GAME_COMMIT"
	WEB_ENGINE_BRANCH="$GAME_BRANCH"
else
	load_source "$SERVER_TREE"
	GAME_COMMIT="$SOURCE_SHORT"
	GAME_BRANCH="$SOURCE_BRANCH"
	[ "$SOURCE_DIRTY" = true ] && GAME_COMMIT="$GAME_COMMIT-dirty"
	load_source "$WEB_TREE"
	WEB_ENGINE_COMMIT="$SOURCE_SHORT"
	WEB_ENGINE_BRANCH="$SOURCE_BRANCH"
	[ "$SOURCE_DIRTY" = true ] && WEB_ENGINE_COMMIT="$WEB_ENGINE_COMMIT-dirty"
fi
# The protocol of the game server: from the tree, or with --built from make-kits.sh, else from the checkout of build-all
# while it is still at the commit of the build.
protocol_in() { sed -n 's/.*PROTOCOL_VERSION = \([0-9]*\);.*/\1/p' "$1/Core/Libraries/Source/NetAuthority/Protocol.h" 2>/dev/null | head -1; }
if [ -z "$BUILT_ALL" ]; then
	TREE_PROTOCOL="$(protocol_in "$SERVER_TREE")"
	if [ -n "${PROTOCOL:-}" ] && [ "$PROTOCOL" != "$TREE_PROTOCOL" ]; then
		echo "PROTOCOL=$PROTOCOL, but $SERVER_TREE speaks protocol ${TREE_PROTOCOL:-?}" >&2
		exit 1
	fi
	PROTOCOL="$TREE_PROTOCOL"
elif [ -z "${PROTOCOL:-}" ] && [ -f "$(dirname "$BUILT_ALL")/tree/.source" ]; then
	ALL_TREE="$(dirname "$BUILT_ALL")/tree"
	if [ "$(. "$ALL_TREE/.source"; echo "$SOURCE_SHORT$([ "$SOURCE_DIRTY" = true ] && echo -dirty)")" = "$GAME_COMMIT" ]; then
		PROTOCOL="$(protocol_in "$ALL_TREE")"
	fi
fi
PROTOCOL="${PROTOCOL:-}"
load_source "$LOBBY_TREE"
LOBBY_COMMIT="$SOURCE_SHORT"
[ "$SOURCE_DIRTY" = true ] && LOBBY_COMMIT="$LOBBY_COMMIT-dirty"

VERSION=$(( $(cat "$KITS/version.txt") + 1 ))
RELEASE="${RELEASE:-}"
SLUG="$(printf '%s' "$RELEASE" | tr '[:upper:] ' '[:lower:]-')"
SERVER_NAME="commanders-online-server-${SLUG:+$SLUG-}v${VERSION}-${GAME_COMMIT}"
# The players' Linux bundle names the kit's version and commit too, as a download in their folder says which it is (two
# «commanders-online-linux-x86_64.tar.gz» in Downloads cannot be told apart). The front page takes the name
# from site/download/index.json.
LINUX_BUNDLE_NAME="commanders-online-linux-x86_64-v${VERSION}-${GAME_COMMIT}.tar.gz"
TITLE="${RELEASE:+$RELEASE (v${VERSION})}"
TITLE="${TITLE:-v${VERSION}}"
echo "making $SERVER_NAME: server $GAME_COMMIT ($GAME_BRANCH), web engine $WEB_ENGINE_COMMIT ($WEB_ENGINE_BRANCH), lobby $LOBBY_COMMIT"

# The builds, unless build-all made them.
NATIVE_ENGINE=""
NATIVE_SHELL=""
NATIVE_SHELL_TEST=""
NATIVE_SHELL_LINUX=""
NATIVE_LINUX_BUNDLE=""
if [ -n "$BUILT_ALL" ]; then
	BUILT="$BUILT_ALL/server"
	WEB_ENGINE="$BUILT_ALL/web/page"
	NATIVE_ENGINE="$BUILT_ALL/windows/engine"
	[ -f "$BUILT_ALL/shell/CommandersOnline.exe" ] && NATIVE_SHELL="$BUILT_ALL/shell/CommandersOnline.exe"
	# The suite's build of the shell, with --screenshot and --test-script, which the site's has no more (antivirus heuristics):
	# into test/ of the kit, which neither the site serves nor deploy.sh sends.
	[ -f "$BUILT_ALL/shell/CommandersOnline-test.exe" ] && NATIVE_SHELL_TEST="$BUILT_ALL/shell/CommandersOnline-test.exe"
	[ -f "$BUILT_ALL/shell-linux/commanders-online" ] && NATIVE_SHELL_LINUX="$BUILT_ALL/shell-linux/commanders-online"
	# The players' Linux shell: a folder with its own WebKitGTK, built on Ubuntu 22.04 (glibc 2.35+) by
	# native/kit/build-shell-linux.sh. The bare shell above needs the system's WebKitGTK 4.1 and a newer glibc.
	[ -f "$BUILT_ALL/shell-linux/CommandersOnline-linux.tar.gz" ] && NATIVE_LINUX_BUNDLE="$BUILT_ALL/shell-linux/CommandersOnline-linux.tar.gz"
else
	"$HERE/build-server.sh" "$SERVER_TREE" commanders-server
	[ "${WEB_BUILD:-1}" = 0 ] || "$HERE/build-web-engine.sh" "$WEB_TREE"
	BUILT="$SERVER_TREE/build/linux-server-x86_64/kit"
	WEB_ENGINE="$WEB_TREE/build/web/page"
fi
STAGE="$(mktemp -d "$KITS/stage.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
SERVER="$STAGE/server"
mkdir -p "$SERVER/game"
"$HERE/lobby.sh" publish "$LOBBY_TREE" "$SERVER/lobby-server"
# Each version of the engine page at a path of its own: Cloudflare and the browsers keep .js for hours,
# and the glue of one build with the WebAssembly of another breaks at once.
ENGINE_PATH="/engine/$WEB_ENGINE_COMMIT/index.html" RELEASE="$RELEASE" KIT_VERSION="v$VERSION" "$HERE/lobby.sh" web "$LOBBY_TREE"

# The server: the lobby service, the game server and the scripts that run them.
cp "$BUILT/commanders-server" "$LOBBY_TREE/deploy/game/run-game-server.sh" "$SERVER/game/"
# The game servers load the patch for all languages and its English archives, as run-game-server.sh says.
mkdir -p "$SERVER/game/patch"
for big in "$PATCH_DIR"/*.big; do
	case "$(basename "$big")" in
		*CoreAudio[A-Z]*|*CoreLang[A-Z]*) case "$big" in *English.big) cp "$big" "$SERVER/game/patch/" ;; esac ;;
		*) cp "$big" "$SERVER/game/patch/" ;;
	esac
done
cp "$PATCH_DIR/VERSION.txt" "$SERVER/game/patch/"
cp -R "$MAPS_DIR" "$SERVER/custom-maps"
# The site, without the downloads of the clients of before; the web lobby at site/app, the engine page at
# site/engine/<commit>, the Community Patch of every language at site/patch, which the engine page loads.
cp -R "$LOBBY_TREE/deploy/site" "$SERVER/site"
rm -rf "$SERVER/site/download" "$SERVER/site/engine" "$SERVER/site/patch" "$SERVER/site/mods"
mkdir -p "$SERVER/site/engine/$WEB_ENGINE_COMMIT" "$SERVER/site/patch"
for file in index.html main.js engine-worker.js commanders.js commanders.wasm; do
	cp "$WEB_ENGINE/$file" "$SERVER/site/engine/$WEB_ENGINE_COMMIT/"
done
# The engine with threads beside it, which the page loads where the site is isolated from other origins (the lobby's
# CrossOriginIsolation): builds of the engine since 10 Nov 2026 have it. v241 went without it, so it never ran on a site.
for file in commanders-mt.js commanders-mt.wasm; do
	[ -f "$WEB_ENGINE/$file" ] && cp "$WEB_ENGINE/$file" "$SERVER/site/engine/$WEB_ENGINE_COMMIT/"
done
# The sizes of the engine's files, for the progress of their download: the site's compression leaves out their lengths.
python3 -I -c 'import json, os, sys; d = sys.argv[1]; print(json.dumps({"files": {n: os.path.getsize(os.path.join(d, n)) for n in sorted(os.listdir(d)) if n != "files.json"}}, indent=1))' \
	"$SERVER/site/engine/$WEB_ENGINE_COMMIT" > "$SERVER/site/engine/$WEB_ENGINE_COMMIT/files.json"
# The native client's engine of the same commit beside the engine page, with its own files.json (size and sha256),
# which the shell downloads and checks (docs/native-client/DESIGN.md, Updates). After the page's files.json, which
# lists the files of the page only.
[ -n "$NATIVE_ENGINE" ] && cp -R "$NATIVE_ENGINE" "$SERVER/site/engine/$WEB_ENGINE_COMMIT/windows"
# The shell of the native client, which the site offers for download (native/kit/build-shell.sh of the tree names this place).
if [ -n "$NATIVE_SHELL" ]; then
	mkdir -p "$SERVER/site/download"
	cp "$NATIVE_SHELL" "$SERVER/site/download/CommandersOnline.exe"
fi
# The suite's build of it (tools/test/native/run-native.sh), outside site/.
if [ -n "$NATIVE_SHELL_TEST" ]; then
	mkdir -p "$SERVER/test"
	cp "$NATIVE_SHELL_TEST" "$SERVER/test/CommandersOnline-test.exe"
fi
# The same shell for Linux (WebKitGTK 4.1 and libsoup 3 of the system), beside it; a place the docs of the native client do
# not name yet.
if [ -n "$NATIVE_SHELL_LINUX" ]; then
	mkdir -p "$SERVER/site/download"
	cp "$NATIVE_SHELL_LINUX" "$SERVER/site/download/commanders-online"
fi
# For the players only the bundle, which runs on their systems; without it the page offers no Linux download. A tar.gz
# keeps the x bits (a browser saves a bare download without them), and the lobby serves it (no file of an unknown type).
if [ -n "$NATIVE_LINUX_BUNDLE" ]; then
	mkdir -p "$SERVER/site/download"
	cp "$NATIVE_LINUX_BUNDLE" "$SERVER/site/download/$LINUX_BUNDLE_NAME"
fi
# The apps for macOS and Android carry an engine of their own and do not update themselves: each names the engine that it is
# for, and the lobby tells an app of another engine than the site's to download the site's. A kit of another engine with
# the app of before would offer that same app again, without what the new engine has, as every kit from v318 to v377 did:
# such a kit is refused. make-apps.sh of the editing machine builds both. OLD_APPS=1 takes them as they are, for a kit that
# no player gets.
other_engine() {
	local what="$1" file="$2" engine="$3"
	[ -n "$engine" ] && [ "$engine" != "?" ] && [[ "$GAME_COMMIT" == "$engine"* ]] && return 0
	echo "$what in $file is for the engine ${engine:-(not named)}, and this kit's engine is $GAME_COMMIT" >&2
	[ "${OLD_APPS:-0}" = 1 ] && { echo "WARNING: taken as it is (OLD_APPS=1): not a kit for the players." >&2; return 0; }
	echo "build it for this engine first: make-apps.sh $GAME_COMMIT v$VERSION on the editing machine. No kit is made." >&2
	exit 1
}
# The app for Android (the engine's android/tools/package-apk.sh, signed with the release key that stays on the build host), which
# the lobby offers to an Android browser at /download/android/CommandersOnline.apk (Android plays in the app,
# not in the browser). The release APK kept on the build host, or ANDROID_APK; a kit without it offers none.
ANDROID_APK="${ANDROID_APK:-/srv/games/commanders/apk-release/CommandersOnline.apk}"
ANDROID_LINE=""
if [ -f "$ANDROID_APK" ]; then
	mkdir -p "$SERVER/site/download/android"
	cp "$ANDROID_APK" "$SERVER/site/download/android/CommandersOnline.apk"
	echo "$SERVER/site/download/android/CommandersOnline.apk: from $ANDROID_APK"
	# Its line of VERSION.txt names its content: a new APK goes to a place by it (deploy-parts.py), even with the game's
	# commit the same, as it did not before (v306: the page offered the app, and the file was not there).
	ANDROID_LINE="Android app: sha256 $(sha256sum "$ANDROID_APK" | cut -c1-16) at site/download/android/CommandersOnline.apk"
	# The commit of its own engine (assets/version.txt; none in an APK of before 28 Dec 2026).
	ANDROID_ABOUT="$(unzip -p "$ANDROID_APK" assets/version.txt 2>/dev/null | cut -d' ' -f2 | tr '\n' ' ' || true)"
	ANDROID_FOR="$(echo "$ANDROID_ABOUT" | cut -d' ' -f2)"
	ANDROID_LINE="$ANDROID_LINE, ${ANDROID_ABOUT%% *} for the engine ${ANDROID_FOR:-?}"
	other_engine "the app for Android" "$ANDROID_APK" "$ANDROID_FOR"
fi
# The app for macOS (the engine's macos/tools/package.sh, which builds it on a Mac: Apple Silicon, macOS 26 or newer, signed
# ad hoc, so a Mac asks its owner to allow it in System Settings the first time). The site offers it at
# /download/CommandersOnline-mac.zip. The zip kept on the build host, or MAC_APP; a kit without it offers none.
MAC_APP="${MAC_APP:-/srv/games/commanders/mac-release/CommandersOnline-mac.zip}"
MAC_LINE=""
if [ -f "$MAC_APP" ]; then
	mkdir -p "$SERVER/site/download"
	cp "$MAC_APP" "$SERVER/site/download/CommandersOnline-mac.zip"
	echo "$SERVER/site/download/CommandersOnline-mac.zip: from $MAC_APP"
	# Its line of VERSION.txt names its content, as the line of the app for Android: a new zip goes to a place by it
	# (deploy-parts.py), even with the game's commit the same.
	MAC_LINE="Mac app: sha256 $(sha256sum "$MAC_APP" | cut -c1-16) at site/download/CommandersOnline-mac.zip"
	# The site's engine that it was built for: its Contents/Resources/version.txt, "site <commit>".
	MAC_ABOUT="$(python3 -I -c 'import sys, zipfile
try:
    text = zipfile.ZipFile(sys.argv[1]).read("CommandersOnline.app/Contents/Resources/version.txt").decode()
except Exception:
    text = ""
about = dict(line.split(" ", 1) for line in text.splitlines() if " " in line)
print(about.get("version", "?"), about.get("commit", "?"), about.get("site", "?"))' "$MAC_APP")"
	MAC_SITE="${MAC_ABOUT##* }"
	MAC_LINE="$MAC_LINE, ${MAC_ABOUT%% *}-$(echo "$MAC_ABOUT" | cut -d' ' -f2) for the engine $MAC_SITE"
	other_engine "the app for macOS" "$MAC_APP" "$MAC_SITE"
fi
# GPL-3.0 (section 6d): the Corresponding Source of the engine in the apps and the engine page, offered from the same
# place as they are: site/download/source/, with the licence beside it, and named in index.json. make-kits.sh of the
# editing machine puts the snapshot of the commit into ~/commanders-kits/inputs/source.
SOURCE_TAR="$(ls ~/commanders-kits/inputs/source/commanders-engine-"$GAME_COMMIT"*-source.tar.gz 2>/dev/null | head -1 || true)"
if [ -n "$SOURCE_TAR" ]; then
	mkdir -p "$SERVER/site/download/source"
	cp "$SOURCE_TAR" "$SERVER/site/download/source/"
	tar -xzOf "$SOURCE_TAR" "$(basename "$SOURCE_TAR" -source.tar.gz)/LICENSE.md" > "$SERVER/site/download/source/LICENSE.txt"
	printf 'The engine of this page is free software under the GNU GPL v3 (LICENSE.txt in /download/source/).\nIts source: /download/source/%s\n' \
		"$(basename "$SOURCE_TAR")" > "$SERVER/site/engine/$WEB_ENGINE_COMMIT/SOURCE.txt" 2>/dev/null || true
	echo "source: $(basename "$SOURCE_TAR") into site/download/source"
elif [ -n "${RELEASE:-}" ]; then
	echo "no source of $GAME_COMMIT in ~/commanders-kits/inputs/source: a kit for the players must offer it (GPL-3.0)" >&2
	exit 1
fi
# What the download buttons of the front page read: the file, its size and sha256 for each system. The bundle for Linux is
# under "linux-app": the apps of before 13 Nov 2026 read "linux" and their download of the 80 MB bundle hung at 32 MiB over
# HTTP/2 (libsoup 3.0.7) until it timed out, at every start; without "linux" they open the lobby at once, which tells their
# player to download the new version. The new apps download it in pieces (SelfUpdate.cpp downloadInPieces).
if [ -n "$NATIVE_SHELL$NATIVE_LINUX_BUNDLE" ] || [ -f "$SERVER/site/download/android/CommandersOnline.apk" ] \
	|| [ -f "$SERVER/site/download/CommandersOnline-mac.zip" ]; then
	python3 -I -c 'import hashlib, json, os, sys
d, version, linux = sys.argv[1], sys.argv[2], sys.argv[3]
index = {"version": version}
for system, name in (("windows", "CommandersOnline.exe"), ("linux-app", linux), ("android", "android/CommandersOnline.apk"),
                     ("mac", "CommandersOnline-mac.zip")):
    path = os.path.join(d, name)
    if os.path.isfile(path):
        with open(path, "rb") as f:
            index[system] = {"file": name, "size": os.path.getsize(path), "sha256": hashlib.sha256(f.read()).hexdigest()}
# The source of the engine (GPL-3.0) and its licence.
for name in sorted(os.listdir(os.path.join(d, "source"))) if os.path.isdir(os.path.join(d, "source")) else []:
    if name.endswith("-source.tar.gz"):
        index["source"] = {"file": "source/" + name, "size": os.path.getsize(os.path.join(d, "source", name)),
                           "license": "GPL-3.0-or-later", "licenseFile": "source/LICENSE.txt"}
# The Macs that the app for macOS runs on, for the page that offers it.
if "mac" in index:
    index["mac"].update({"minimumMacOS": "26.0", "arch": "arm64"})
print(json.dumps(index, indent=1))' "$SERVER/site/download" "$GAME_COMMIT" "$LINUX_BUNDLE_NAME" > "$SERVER/site/download/index.json"
fi
cp "$PATCH_DIR"/*.big "$SERVER/site/patch/"
# The cursors of the patch, loose files of its Loose-* folders that the engine reads as files from Data/Cursors of the
# folder of -mod and never from an archive (Win32Mouse): its ForceAttackGround is SCCAttack7.ani, which no game folder has
# (without it there is no cursor for a force attack on the ground). site/patch/Data/Cursors, named in the indexes as "files".
for cursor in "$PATCH_DIR"/Loose-*/Data/Cursors/*.ani; do
	[ -f "$cursor" ] || continue
	mkdir -p "$SERVER/site/patch/Data/Cursors"
	cp "$cursor" "$SERVER/site/patch/Data/Cursors/"
done
# Their names go into the patch's line of VERSION.txt, which says when the patch goes to a place (deploy-parts.py): the
# kits once had the cursors with the patch's version as it was, so no deploy sent them, and the site's indexes
# named no cursor.
PATCH_CURSORS="$(ls "$SERVER/site/patch/Data/Cursors" 2>/dev/null | sort | tr '\n' ' ' | sed 's/ $//')"
# The site keeps the recordings gzipped, and the lobby gives them out so (BenchmarkFiles): those of the kit's protocol.
# The benchmark of the settings plays bench-gfx-p<protocol>-v2 on the player's client, the browser's and the apps'.
BENCH_NAME="bench-gfx-p${PROTOCOL:-?}-v2"
if [ -z "$PROTOCOL" ]; then
	BENCH_LINE="none: the protocol of the game server is not known (PROTOCOL=<n>), so the kit took no recording"
else
	for bin in "$BENCH_DIR"/*-p"$PROTOCOL".bin "$BENCH_DIR"/*-p"$PROTOCOL"-*.bin; do
		[ -f "$bin" ] || continue
		mkdir -p "$SERVER/site/benchmark"
		gzip -9 -n -c "$bin" > "$SERVER/site/benchmark/$(basename "$bin").gz"
		echo "site/benchmark/$(basename "$bin").gz: a recording of protocol $PROTOCOL"
	done
	# Those of the other games (record-mod.sh), kept gzipped: of every game, as a site keeps mods that this kit has not.
	for gz in "$BENCH_DIR"/*-p"$PROTOCOL"-v2.bin.gz; do
		[ -f "$gz" ] || continue
		mkdir -p "$SERVER/site/benchmark"
		cp -l "$gz" "$SERVER/site/benchmark/" 2>/dev/null || cp "$gz" "$SERVER/site/benchmark/"
		echo "site/benchmark/$(basename "$gz"): a recording of protocol $PROTOCOL"
	done
	if [ -f "$SERVER/site/benchmark/$BENCH_NAME.bin.gz" ]; then
		BENCH_LINE="$BENCH_NAME, in site/benchmark"
	else
		BENCH_LINE="none: $BENCH_DIR has no $BENCH_NAME.bin, so RUN THE BENCHMARK fails in this kit (tools/benchmark/record-benchmark.sh <commit> records it)"
	fi
fi
case "$BENCH_LINE" in none:*) echo "WARNING: the benchmark of the settings for protocol ${PROTOCOL:-?}: $BENCH_LINE" >&2 ;; esac
# The checksums of the data that the recordings need: the lobby offers a game the one of its own data (BenchmarkFiles.For).
BENCH_DATA="$(python3 -I -c 'import glob, gzip, sys
for path in glob.glob(sys.argv[1] + "/*-v2.bin.gz"):
    with gzip.open(path) as f:
        for line in f:
            if line.strip() == b"#broadcast":
                break
            if line.startswith(b"dataChecksum="):
                print(line.split(b"=")[1].strip().decode())' "$SERVER/site/benchmark" 2>/dev/null | sort -u | tr '\n' ' ')"
# What the site has of them, by their contents: a deploy sends them only when they changed (deploy-parts.py).
BENCH_SET="$(cd "$SERVER/site/benchmark" 2>/dev/null && find . -type f | sort | xargs -r sha256sum | sha256sum | cut -c1-16)"
# The archives, each at its address with the hash of its content (?v=), which the lobby lets the browsers keep for good
# (SiteCache): a page loaded again downloads none of them, and a changed archive has a new address. Their sizes go with
# them for the progress of their download.
python3 -I -c 'import hashlib, json, os, sys
d = sys.argv[1]
names = sorted(n for n in os.listdir(d) if n.lower().endswith(".big"))
def version(n):
    h = hashlib.sha256()
    with open(os.path.join(d, n), "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()[:16]
cursors = os.path.join(d, "Data", "Cursors")
loose = ["Data/Cursors/" + n for n in sorted(os.listdir(cursors))] if os.path.isdir(cursors) else []
index = {"archives": [{"name": n, "url": n + "?v=" + version(n)} for n in names],
    "sizes": {n: os.path.getsize(os.path.join(d, n)) for n in names + loose}}
if loose:
    index["files"] = [{"name": n, "url": n + "?v=" + version(n)} for n in loose]
print(json.dumps(index, indent=1))' \
	"$SERVER/site/patch" > "$SERVER/site/patch/index.json"
# Control Bar Pro: its archives at site/patch/controlbar, and for each of its presets (720, 1080, 1440, 2160 lines) an
# index of the patch with the bar's archives after the patch's, site/patch/controlbar-pro-<preset>.json, which the lobby
# gives the engine page and the native client in place of index.json when a player chooses that bar. Their names (340_)
# come before the patch's (600_900_): in the folder of -mod the archive whose name comes first has a file, so the bar's
# files are read over the patch's. A bar built over another patch than the kit's is left out, since it carries that
# patch's windows: the indexes are then the patch's alone, and the choice shows the original bar.
CONTROLBAR_LINE="none"
if [ -f "$CONTROLBAR_DIR/controlbar.json" ]; then
	CONTROLBAR_PATCH="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["patch"])' "$CONTROLBAR_DIR/controlbar.json")"
	if [ "$CONTROLBAR_PATCH" = "$PATCH_VERSION" ]; then
		mkdir -p "$SERVER/site/patch/controlbar"
		cp "$CONTROLBAR_DIR"/*.big "$CONTROLBAR_DIR/controlbar.json" "$CONTROLBAR_DIR/VERSION.txt" "$CONTROLBAR_DIR/LICENSE.txt" \
			"$SERVER/site/patch/controlbar/"
		CONTROLBAR_LINE="$(head -n 1 "$CONTROLBAR_DIR/VERSION.txt")"
	else
		echo "Control Bar Pro left out: built over \"$CONTROLBAR_PATCH\", the kit has \"$PATCH_VERSION\" (build it again with" \
			"tools/control-bar/build-control-bar.py, then sync-inputs.sh)" >&2
	fi
fi
python3 -I -c 'import hashlib, json, os, sys
d = sys.argv[1]
index = json.load(open(os.path.join(d, "index.json")))
bar = os.path.join(d, "controlbar", "controlbar.json")
presets = json.load(open(bar))["presets"] if os.path.exists(bar) else {p: [] for p in ("720", "1080", "1440", "2160")}
def version(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()[:16]
for preset, names in presets.items():
    out = {"archives": list(index["archives"]), "sizes": dict(index["sizes"])}
    if "files" in index:
        out["files"] = list(index["files"])
    for n in names:
        path = os.path.join(d, "controlbar", n)
        out["archives"].append({"name": n, "url": "controlbar/" + n + "?v=" + version(path)})
        out["sizes"][n] = os.path.getsize(path)
    with open(os.path.join(d, "controlbar-pro-" + preset + ".json"), "w") as f:
        f.write(json.dumps(out, indent=1) + "\n")' "$SERVER/site/patch"
# The patch at the address of its version, site/patch/<id>/, <id> the hash of its indexes, which name each file by the
# hash of its content: a deploy puts the next version beside it, and a match keeps the index of the version it started on
# (GameTicket.GameIndex, the lobby's PinnedIndex) while new ones take the next (hot update, 10 Nov 2026). Each index there
# names the version ("version"), which the lobby reads; site/patch/index.json and controlbar-pro-*.json stay where the
# pages of before load them, as the same indexes with <id>/ before each address.
PATCH_ID="$(python3 -I -c 'import hashlib, json, os, shutil, sys
d = sys.argv[1]
indexes = sorted(n for n in os.listdir(d) if n == "index.json" or (n.startswith("controlbar-pro-") and n.endswith(".json")))
h = hashlib.sha256()
for n in indexes:
    with open(os.path.join(d, n), "rb") as f:
        h.update(n.encode() + b"\n" + f.read() + b"\n")
pid = h.hexdigest()[:16]
target = os.path.join(d, pid)
os.mkdir(target)
for n in os.listdir(d):
    if n != pid:
        shutil.move(os.path.join(d, n), os.path.join(target, n))
for n in indexes:
    with open(os.path.join(target, n)) as f:
        index = {"version": pid, **json.load(f)}
    with open(os.path.join(target, n), "w") as f:
        f.write(json.dumps(index, indent=1) + "\n")
    for key in ("archives", "files"):
        if key in index:
            index[key] = [dict(a, url=pid + "/" + a["url"]) for a in index[key]]
    with open(os.path.join(d, n), "w") as f:
        f.write(json.dumps(index, indent=1) + "\n")
print(pid)' "$SERVER/site/patch")"
echo "site/patch/$PATCH_ID: the patch of this kit"
# The Tedovichka Patch (games.json: tedovichka-patch): the Community Patch and the archives that the game's
# tools/tedovichka-patch/build-overlay.py builds over the kit's patch, with the buttons that board infantry evenly and
# lock a production queue. game/tpatch is the -mod folder of its game servers, game/patch with its English archives;
# site/tpatch/<id>/ is site/patch/<id>/ with all of its archives, at the address of its version as the patch's. A game
# tree without the script makes a kit without it. With --built the script comes from the source of the kit's commit
# (SOURCE_TAR), which has the game's commit exactly; the checkout of build-all may be at another.
TPATCH_SCRIPT="${SERVER_TREE:-/nonexistent}/tools/tedovichka-patch/build-overlay.py"
TPATCH_FROM=""
if [ ! -f "$TPATCH_SCRIPT" ] && [ -n "${SOURCE_TAR:-}" ]; then
	TPATCH_FROM="$(mktemp -d)"
	TPATCH_TOP="$(basename "$SOURCE_TAR" -source.tar.gz)"
	tar -xzf "$SOURCE_TAR" -C "$TPATCH_FROM" "$TPATCH_TOP/tools/tedovichka-patch" 2>/dev/null || true
	TPATCH_SCRIPT="$TPATCH_FROM/$TPATCH_TOP/tools/tedovichka-patch/build-overlay.py"
fi
TPATCH_LINE=""
if [ -f "$TPATCH_SCRIPT" ]; then
	TPATCH_OUT="$(mktemp -d)"
	python3 -I "$TPATCH_SCRIPT" --patch "$PATCH_DIR" --out "$TPATCH_OUT"
	mkdir -p "$SERVER/game/tpatch" "$SERVER/site/tpatch"
	cp "$SERVER/game/patch"/* "$SERVER/game/tpatch/"
	cp "$TPATCH_OUT/550_TedovichkaPatch.big" "$TPATCH_OUT/550_TedovichkaPatch_LangEnglish.big" "$SERVER/game/tpatch/"
	cp -l "$SERVER/site/patch/$PATCH_ID"/*.big "$SERVER/site/tpatch/"
	[ -d "$SERVER/site/patch/$PATCH_ID/Data" ] && cp -lR "$SERVER/site/patch/$PATCH_ID/Data" "$SERVER/site/tpatch/"
	cp "$TPATCH_OUT"/*.big "$SERVER/site/tpatch/"
	TPATCH_HASH="$(cat "$TPATCH_OUT"/*.big | sha256sum | cut -c1-16)"
	rm -rf "$TPATCH_OUT"
	python3 -I -c 'import hashlib, json, os, shutil, sys
d = sys.argv[1]
def version(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()[:16]
names = sorted(n for n in os.listdir(d) if n.lower().endswith(".big"))
cursors = os.path.join(d, "Data", "Cursors")
loose = ["Data/Cursors/" + n for n in sorted(os.listdir(cursors))] if os.path.isdir(cursors) else []
index = {"archives": [{"name": n, "url": n + "?v=" + version(os.path.join(d, n))} for n in names],
    "sizes": {n: os.path.getsize(os.path.join(d, n)) for n in names + loose}}
if loose:
    index["files"] = [{"name": n, "url": n + "?v=" + version(os.path.join(d, n))} for n in loose]
text = json.dumps(index, indent=1)
pid = hashlib.sha256(b"index.json\n" + text.encode() + b"\n").hexdigest()[:16]
target = os.path.join(d, pid)
os.mkdir(target)
for n in os.listdir(d):
    if n != pid:
        shutil.move(os.path.join(d, n), os.path.join(target, n))
with open(os.path.join(target, "index.json"), "w") as f:
    f.write(json.dumps({"version": pid, **index}, indent=1) + "\n")
for key in ("archives", "files"):
    if key in index:
        index[key] = [dict(a, url=pid + "/" + a["url"]) for a in index[key]]
with open(os.path.join(d, "index.json"), "w") as f:
    f.write(json.dumps({"version": pid, **index}, indent=1) + "\n")
print(pid)' "$SERVER/site/tpatch" > "$SERVER/site/tpatch.id"
	TPATCH_ID="$(cat "$SERVER/site/tpatch.id")"
	rm -f "$SERVER/site/tpatch.id"
	TPATCH_LINE="Tedovichka Patch ${TPATCH_HASH} over ${PATCH_VERSION}, in game/tpatch and site/tpatch/${TPATCH_ID}"
	echo "site/tpatch/$TPATCH_ID: the Tedovichka Patch of this kit"
else
	echo "no Tedovichka Patch: the game's source has no tools/tedovichka-patch/build-overlay.py" >&2
fi
[ -n "$TPATCH_FROM" ] && rm -rf "$TPATCH_FROM"
# The mods. inputs/mods/<id>/VERSION names the build of each, and <version>/ there holds its archives, mod.json,
# maps-<id>.json (unless its mod.json names none) and mod.ini (what the engine started on the folder hides, tools/mods/mod-manifest.py). For each:
#   game/mods/<id>/   the archives, mod.json and mod.ini: the -mod folder of the mod's game servers (games.json:
#                     serverMod "mods/<id>"; -mod reads the folder with its subfolders, so one build only, flat);
#   site/mods/<id>/   index.json (make-mod-index.py of the lobby, which lists mod.ini as "files") and <version>/ with the
#                     archives, mod.ini, mod.json and maps-<id>.json, which the lobby reads (Games.cs ReadBuild), the
#                     browsers download the archives of and the native client all of.
# The site's archives are hard links to those of game/: pack.py (tarfile) stores a second name of a file as a link, so the
# kit carries them once, and the lobby serves them as the files they are. Not symbolic links: the lobby serves those
# with the length of the link. They are made before make-mod-index.py, which then copies nothing.
MOD_LINES=()
MOD_INDEXER="$LOBBY_TREE/tools/mods/make-mod-index.py"
for VERSION_FILE in "$MODS_DIR"/*/VERSION; do
	[ -f "$VERSION_FILE" ] || continue
	MOD_ID="$(basename "$(dirname "$VERSION_FILE")")"
	case " ${MODS- $MOD_ID } " in *" $MOD_ID "*) ;; *) continue ;; esac
	if [ ! -f "$MOD_INDEXER" ]; then
		echo "mod $MOD_ID left out: the lobby $LOBBY_COMMIT has no games of mods (tools/mods/make-mod-index.py)" >&2
		continue
	fi
	MOD_VERSION="$(head -n 1 "$VERSION_FILE")"
	MOD_SRC="$MODS_DIR/$MOD_ID/$MOD_VERSION"
	[ -f "$MOD_SRC/mod.json" ] || { echo "no mod.json in $MOD_SRC" >&2; exit 1; }
	# A mod that plays the maps of Zero Hour names none in its mod.json ("mapsFile": "", zh-reforged).
	MOD_MAPS="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1])).get("mapsFile", sys.argv[2]))' "$MOD_SRC/mod.json" "maps-$MOD_ID.json")"
	[ -z "$MOD_MAPS" ] || [ -f "$MOD_SRC/maps-$MOD_ID.json" ] || { echo "no maps-$MOD_ID.json in $MOD_SRC" >&2; exit 1; }
	MOD_GAME="$SERVER/game/mods/$MOD_ID"
	MOD_SITE="$SERVER/site/mods/$MOD_ID"
	mkdir -p "$MOD_GAME" "$MOD_SITE/$MOD_VERSION"
	# Hard links, not copies: the mods' gigabytes are the same in every kit (inputs and kits share the games disk).
	cp -l "$MOD_SRC"/*.big "$MOD_GAME/" 2>/dev/null || cp "$MOD_SRC"/*.big "$MOD_GAME/"
	cp "$MOD_SRC/mod.json" "$MOD_GAME/"
	[ -f "$MOD_SRC/mod.ini" ] && cp "$MOD_SRC/mod.ini" "$MOD_GAME/"
	# The files of edits that mod.ini names (Edits = <file>: C&C Generals' generals-edits.ini and generals-death-sounds.ini),
	# which the engine reads with it: beside it for the game servers, and below for the browsers. Without them a server of
	# the mod has no edits to read, and the indexer of the lobby lists none.
	MOD_EDITS=()
	[ -f "$MOD_SRC/mod.ini" ] && mapfile -t MOD_EDITS < <(tr -d '\r' < "$MOD_SRC/mod.ini" | sed -n 's/^[[:space:]]*[Ee]dits[[:space:]]*=[[:space:]]*\([^\\/[:space:]]*\)[[:space:]]*$/\1/p')
	for EDITS_FILE in ${MOD_EDITS[@]+"${MOD_EDITS[@]}"}; do
		[ -f "$MOD_SRC/$EDITS_FILE" ] || { echo "no $EDITS_FILE in $MOD_SRC, which its mod.ini names" >&2; exit 1; }
		cp "$MOD_SRC/$EDITS_FILE" "$MOD_GAME/"
	done
	# What the browsers get: the archives of the game servers, or for a game with an engine of its own (games.json: engine)
	# those of client/ of the build, which that engine reads.
	MOD_CLIENT="$MOD_GAME"
	[ -d "$MOD_SRC/client" ] && MOD_CLIENT="$MOD_SRC/client"
	if [ "${MOD_LINKS:-1}" = 1 ]; then
		for big in "$MOD_CLIENT"/*.big; do
			ln "$big" "$MOD_SITE/$MOD_VERSION/" 2>/dev/null || cp "$big" "$MOD_SITE/$MOD_VERSION/"
		done
	fi
	# The index hashes every archive of the mod: made once per build of the mod and indexer, then taken as it was.
	INDEX_CACHE="$MOD_SRC/.kit-index-$(sha256sum "$MOD_INDEXER" | cut -c1-12).json"
	if [ "${MOD_LINKS:-1}" = 1 ] && [ -f "$INDEX_CACHE" ]; then
		cp "$INDEX_CACHE" "$MOD_SITE/index.json"
		echo "$MOD_SITE/index.json: as made before for $MOD_ID $MOD_VERSION"
	else
		python3 -I "$MOD_INDEXER" "$MOD_CLIENT" "$MOD_ID" "$MOD_VERSION" "$MOD_SITE"
		cp "$MOD_SITE/index.json" "$INDEX_CACHE"
	fi
	cp "$MOD_SRC/mod.json" "$MOD_SITE/$MOD_VERSION/"
	[ -z "$MOD_MAPS" ] || cp "$MOD_SRC/maps-$MOD_ID.json" "$MOD_SITE/$MOD_VERSION/"
	# The files of ours that the index lists beside the archives ("files": mod.ini). make-mod-index.py copies them there, but
	# an index from the cache skips it: every kit after the first build of a mod had no site/mods/<id>/<version>/mod.ini,
	# and a browser's download of the mod stopped at its 404 ("Contra X: mod.ini: 404"). The live site kept the one of its
	# first deploy.
	[ "$MOD_CLIENT" = "$MOD_GAME" ] && [ -f "$MOD_GAME/mod.ini" ] && cp "$MOD_GAME/mod.ini" "$MOD_SITE/$MOD_VERSION/"
	for EDITS_FILE in ${MOD_EDITS[@]+"${MOD_EDITS[@]}"}; do
		cp "$MOD_GAME/$EDITS_FILE" "$MOD_SITE/$MOD_VERSION/"
	done
	# The index of this build beside its archives, with their addresses from there: a match keeps it while a deploy puts the
	# next build's at site/mods/<id>/index.json (the lobby's PinnedIndex, hot update of 10 Nov 2026).
	python3 -I -c 'import json, sys
index = json.load(open(sys.argv[1]))
prefix = index["version"] + "/"
for key in ("archives", "files"):
    for a in index.get(key, []):
        if a["url"].startswith(prefix):
            a["url"] = a["url"][len(prefix):]
with open(sys.argv[2], "w") as f:
    json.dump(index, f, indent=2)
    f.write("\n")' "$MOD_SITE/index.json" "$MOD_SITE/$MOD_VERSION/index.json"
	MOD_CHECKSUM="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["dataChecksum"])' "$MOD_SRC/mod.json")"
	case " $BENCH_DATA" in *" $MOD_CHECKSUM "*) ;; *) echo "WARNING: no recording of the benchmark for $MOD_ID $MOD_VERSION, data $MOD_CHECKSUM: the settings offer it none (tools/benchmark/record-mod.sh <kit> $MOD_ID, REPLACE=1)" >&2 ;; esac
	MOD_LINES+=("Mod ${MOD_ID} ${MOD_VERSION}, data checksum ${MOD_CHECKSUM}: game/mods/${MOD_ID} for its game servers, site/mods/${MOD_ID} for the browsers")
	# The engine page of a game with an engine of its own: inputs/engines/<engine>/<version>/, as its build packed it, with
	# the names of what this kit's game server numbers for the mod. It goes to site/engine/<engine>-<hash of its files>, where
	# the browsers keep it for good, and the page that the lobby names (Matches.EnginePathOf), site/engine/<commit>-<engine>,
	# is its index.html with that folder as its base.
	MOD_ENGINE="$(python3 -I -c 'import json, sys
games = json.load(open(sys.argv[1]))
games = games["games"] if isinstance(games, dict) else games
print(next((g.get("engine", "") for g in games if g["id"] == sys.argv[2]), ""))' "$LOBBY_TREE/src/Lobby.Server/games.json" "$MOD_ID")"
	if [ -n "$MOD_ENGINE" ]; then
		ENGINE_SRC="$KITS/inputs/engines/$MOD_ENGINE/$(head -n 1 "$KITS/inputs/engines/$MOD_ENGINE/VERSION")"
		[ -f "$ENGINE_SRC/index.html" ] || { echo "no engine page of $MOD_ENGINE in $ENGINE_SRC" >&2; exit 1; }
		[ -d "$MOD_SRC/client" ] || { echo "$MOD_ID runs on the engine $MOD_ENGINE, but $MOD_SRC has no client/" >&2; exit 1; }
		cp -R "$ENGINE_SRC" "$STAGE/engine-page"
		"$HERE/engine-names.sh" "$SERVER/game" "$MOD_GAME" "$STAGE/engine-page/names.txt"
		ENGINE_HASH="$(cd "$STAGE/engine-page" && find . -type f -print0 | sort -z | xargs -0 sha256sum | sha256sum | cut -c1-12)"
		ENGINE_PAGE="$MOD_ENGINE-$ENGINE_HASH"
		mv "$STAGE/engine-page" "$SERVER/site/engine/$ENGINE_PAGE"
		mkdir -p "$SERVER/site/engine/$WEB_ENGINE_COMMIT-$MOD_ENGINE"
		python3 -I -c 'import sys
page = open(sys.argv[1], encoding="utf-8").read()
head = page.index("<head>") + len("<head>")
assert "<base" not in page
open(sys.argv[2], "w", encoding="utf-8").write(page[:head] + "\n<base href=\"/engine/%s/\">" % sys.argv[3] + page[head:])' \
			"$ENGINE_SRC/index.html" "$SERVER/site/engine/$WEB_ENGINE_COMMIT-$MOD_ENGINE/index.html" "$ENGINE_PAGE"
		MOD_LINES+=("Engine ${MOD_ENGINE} ${ENGINE_HASH}: the page of ${MOD_ID} for the browsers, version $(basename "$ENGINE_SRC"), at site/engine/${ENGINE_PAGE}")
	fi
done
MOD_TEXT="$(printf '%s\n' ${MOD_LINES[@]+"${MOD_LINES[@]}"})"
cp "$LOBBY_TREE/deploy/linux/run-lobby.sh" "$LOBBY_TREE/deploy/linux/run-node.sh" "$LOBBY_TREE/deploy/linux/find-zero-hour.sh" \
	"$LOBBY_TREE/deploy/linux/install-service.sh" "$LOBBY_TREE/deploy/linux/README-server.txt" "$SERVER/"
# The services of a node that takes deploys while its games run (lobbies of after 10 Nov 2026).
[ -f "$LOBBY_TREE/deploy/linux/install-node-colors.sh" ] && cp "$LOBBY_TREE/deploy/linux/install-node-colors.sh" "$SERVER/"
cat > "$SERVER/VERSION.txt" <<VERSION_EOF
Commanders Online server ${TITLE}: the lobby service and the game server for Linux x64
Game server: commit ${GAME_COMMIT} on branch ${GAME_BRANCH}, game/commanders-server for Linux x86_64; the first line of each server.cfg.log names it
Its symbols, for the stacks of crashes: ${SERVER_NAME}.debug, which stays next to the kits where they are made
Game: commit ${GAME_COMMIT} on branch ${GAME_BRANCH}, which names the kit
Lobby service: commit ${LOBBY_COMMIT}
${PATCH_VERSION}${PATCH_CURSORS:+ and its cursors ${PATCH_CURSORS}}, in game/patch
Control bar: ${CONTROLBAR_LINE}, in site/patch/controlbar
${TPATCH_LINE:+${TPATCH_LINE}
}${MOD_TEXT:-No mods}
Browser version: the lobby at site/app, the engine page at site/engine/${WEB_ENGINE_COMMIT} from branch ${WEB_ENGINE_BRANCH}, the patch at site/patch/${PATCH_ID}
Protocol ${PROTOCOL:-unknown}; the benchmark of the settings: ${BENCH_LINE}
${BENCH_SET:+Benchmark recordings: ${BENCH_SET}
}${NATIVE_ENGINE:+Native client: its engine at site/engine/${WEB_ENGINE_COMMIT}/windows (CommandersEngine.exe, Windows i686) from the same commit
}${NATIVE_SHELL:+Native client: its shell at site/download/CommandersOnline.exe (Windows x64) from the same commit
}${NATIVE_SHELL_TEST:+Native client: the build of its shell for the suite, with --screenshot and --test-script, at test/CommandersOnline-test.exe, not on the site
}${NATIVE_SHELL_LINUX:+Native client: its shell for Linux at site/download/commanders-online (x86_64, WebKitGTK 4.1) from the same commit
}${NATIVE_LINUX_BUNDLE:+Native client: its Linux bundle for the players at site/download/${LINUX_BUNDLE_NAME} (WebKitGTK inside, glibc 2.35+) from the same commit
}${ANDROID_LINE:+${ANDROID_LINE}
}${MAC_LINE:+${MAC_LINE}
}Packed $(date '+%Y-%m-%d %H:%M')
Unpack into a folder of its own, see README-server.txt: tar xf ${SERVER_NAME}.tar.xz
VERSION_EOF

# The modes of the files go into the archive, which tar restores: the programs and the scripts run, the rest is only read.
find "$SERVER" -type d -exec chmod 755 {} +
find "$SERVER" -type f -exec chmod 644 {} +
chmod 755 "$SERVER/lobby-server/Lobby.Server" "$SERVER/game/run-game-server.sh" "$SERVER/game/commanders-server" \
	"$SERVER/run-lobby.sh" "$SERVER/run-node.sh" "$SERVER/install-service.sh"
[ -f "$SERVER/install-node-colors.sh" ] && chmod 755 "$SERVER/install-node-colors.sh"
# xz at level 0 by default: deploy.sh sends only the files that changed, so a small archive buys nothing, and level 9
# took minutes over the same mods in every kit.
in_box "$WEB_BOX" "KIT_XZ='${KIT_XZ:-0}' python3 -I '$HERE/pack.py' '$SERVER' '$KITS/$SERVER_NAME.tar.xz.part'"
mv "$KITS/$SERVER_NAME.tar.xz.part" "$KITS/$SERVER_NAME.tar.xz"
# The symbols of the game server of this kit, for the stacks of its crashes.
cp "$BUILT/commanders-server.debug" "$KITS/$SERVER_NAME.debug"
# And of the native client's Windows programs, which go out stripped (build-all of 9 Nov 2026 on): an address of a stack
# goes to llvm-symbolizer --obj=<this file>. prune-kits.sh keeps them with their kit.
if [ -n "$BUILT_ALL" ]; then
	[ -f "$BUILT_ALL/shell/CommandersOnline.exe.debug" ] && cp "$BUILT_ALL/shell/CommandersOnline.exe.debug" "$KITS/$SERVER_NAME.shell.debug"
	[ -f "$BUILT_ALL/windows/generalszh.exe.debug" ] && cp "$BUILT_ALL/windows/generalszh.exe.debug" "$KITS/$SERVER_NAME.engine.debug"
fi
# Once more at the end, where the output of a whole kit stops.
case "$BENCH_LINE" in none:*) echo "WARNING: the benchmark of the settings for protocol ${PROTOCOL:-?}: $BENCH_LINE" >&2 ;; esac
echo "$VERSION" > "$KITS/version.txt"
echo "$KITS/$SERVER_NAME.tar.xz"
