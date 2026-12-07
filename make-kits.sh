#!/usr/bin/env bash
# The archive of Commanders Online, from one build of the game:
#   test-kits/commanders-online-server-v<N>-<game commit>.tar.xz
#       for the server, Linux x64: the lobby service and the game server, the Linux program
#       commanders-server, unpacked into a folder of its own, without Wine. The game servers take the
#       files of the game from the Zero Hour folder and put nothing there. The same kit is a game
#       node of a lobby elsewhere (run-node.sh). Its site has the game for the players: they play in
#       the browser, with the web lobby at site/app and the engine page of the browser port at
#       site/engine; there are no clients for Windows or Linux to download any more.
# N is the number of the build of the game: make-test-kit.sh builds it and puts the new exe where
# the local game servers (deploy/mac) run; build-linux-server.sh builds the Linux game server from the
# branch feature/linux-server on the Linux build host. RELEASE names a release, as RELEASE="Beta",
# which goes into the name, commanders-online-server-beta-v<N>-<game commit>.tar.xz, and VERSION.txt.
set -euo pipefail
WORK="$HOME/work"
LOBBY="$(cd "$WORK/Lobby" && pwd -P)"   # The real path, as the other builds use it
KIT_DIR="$WORK/game/ZeroHour"
OUT_DIR="$WORK/test-kits"
# The Community Patch of TheSuperHackers, which every game of Commanders Online loads in the browser and
# on the servers: the archives that tools/community-patch/build-community-patch.py built, with VERSION.txt.
PATCH_DIR="${PATCH_DIR:-$WORK/community-patch/current}"
PATCH_VERSION="$(head -n 1 "$PATCH_DIR/VERSION.txt")"
export DOTNET_ROOT="$WORK/toolchain/dotnet" PATH="$WORK/toolchain/dotnet:$PATH" DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1
export DEVELOPER_DIR=/Library/Developer/CommandLineTools

# GAME_BUILD=0 keeps the game of the last build and only counts the kit up: the Windows game serves only the
# local game servers now, and the tree of the game may hold the unfinished work of another session.
if [ "${GAME_BUILD:-1}" = 0 ]; then
	echo $(( $(cat "$WORK/tools/test-kit-version.txt") + 1 )) > "$WORK/tools/test-kit-version.txt"
else
	"$WORK/tools/make-test-kit.sh" > /dev/null
fi
# LINUX_SERVER_BUILD=0 keeps the Linux game server of the last build, when it did not change.
[ "${LINUX_SERVER_BUILD:-1}" = 0 ] || "$WORK/tools/build-linux-server.sh" > /dev/null
VERSION="$(cat "$WORK/tools/test-kit-version.txt")"
GAME_COMMIT="$(sed -n 's/^Commit \([^ ]*\) on branch.*/\1/p' "$KIT_DIR/VERSION.txt")"
GAME_BRANCH="${GAME_BRANCH:-$(git -C "${REPO:-$WORK/GeneralsGameCode}" rev-parse --abbrev-ref HEAD)}"
LOBBY_COMMIT="$(git -C "$LOBBY" rev-parse --short=8 HEAD)"
git -C "$LOBBY" diff --quiet HEAD || LOBBY_COMMIT="$LOBBY_COMMIT-dirty"
RELEASE="${RELEASE:-}"
SLUG="$(printf '%s' "$RELEASE" | tr '[:upper:] ' '[:lower:]-')"
SERVER_NAME="commanders-online-server-${SLUG:+$SLUG-}v${VERSION}-${GAME_COMMIT}"
TITLE="${RELEASE:+$RELEASE (v${VERSION})}"
TITLE="${TITLE:-v${VERSION}}"
PACKED="$(date '+%Y-%m-%d %H:%M')"

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
# publish <project> <runtime> <folder> [more properties]
publish() {
	local project="$1" runtime="$2" folder="$3"
	shift 3
	dotnet publish "$LOBBY/src/$project" -c Release -r "$runtime" --self-contained -p:PublishSingleFile=true -p:DebugType=none \
		-p:IncludeNativeLibrariesForSelfExtract=true "$@" -o "$folder" > "$STAGE/publish-$project-$runtime.log" 2>&1 \
		|| { cat "$STAGE/publish-$project-$runtime.log" >&2; exit 1; }
	rm -f "$folder/"*.pdb
}

# The server: the lobby service, the game server and the scripts that run them.
SERVER="$STAGE/server"
mkdir -p "$SERVER/game"
publish Lobby.Server linux-x64 "$SERVER/lobby-server"
rm -f "$SERVER/lobby-server/appsettings.Development.json"
cp "$KIT_DIR/commanders-server" "$LOBBY/deploy/game/run-game-server.sh" "$SERVER/game/"
# The game servers load the patch for all languages and its English archives, as run-game-server.sh says.
mkdir -p "$SERVER/game/patch"
for big in "$PATCH_DIR"/*.big; do
	case "$(basename "$big")" in
		*CoreAudio[A-Z]*|*CoreLang[A-Z]*) case "$big" in *English.big) cp "$big" "$SERVER/game/patch/" ;; esac ;;
		*) cp "$big" "$SERVER/game/patch/" ;;
	esac
done
cp "$PATCH_DIR/VERSION.txt" "$SERVER/game/patch/"
cp -R "$WORK/lobby-mac/custom-maps" "$SERVER/custom-maps"
# The site, without the downloads of the clients of before.
cp -R "$LOBBY/deploy/site" "$SERVER/site"
rm -rf "$SERVER/site/download"
# The game in the browser: the web lobby (web/), built here, at site/app; the page of the engine of the
# browser port (GeneralsGameCode-web, built by its web/build.sh) at site/engine; the Community Patch of
# every language at site/patch, which the engine page loads.
WEB_ENGINE_REPO="${WEB_ENGINE_REPO:-$WORK/GeneralsGameCode-web}"
WEB_ENGINE="${WEB_ENGINE:-$WEB_ENGINE_REPO/build/web/page}"
WEB_ENGINE_COMMIT="$(git -C "$WEB_ENGINE_REPO" rev-parse --short=8 HEAD)"
git -C "$WEB_ENGINE_REPO" diff --quiet HEAD || WEB_ENGINE_COMMIT="$WEB_ENGINE_COMMIT-dirty"
# Each version of the engine page at a path of its own: Cloudflare and the browsers keep .js for hours,
# and the glue of one build with the WebAssembly of another breaks at once.
ENGINE_PATH="/engine/$WEB_ENGINE_COMMIT/index.html"
(export PATH="$WORK/toolchain/node/bin:$PATH" ENGINE_PATH; cd "$LOBBY/web" && npm ci --no-audit --no-fund > "$STAGE/web-npm.log" 2>&1 \
	&& npm run -s build > "$STAGE/web-build.log" 2>&1) || { cat "$STAGE"/web-*.log >&2; exit 1; }
rm -rf "$SERVER/site/app" "$SERVER/site/engine" "$SERVER/site/patch"
cp -R "$LOBBY/deploy/site/app" "$SERVER/site/app"
mkdir -p "$SERVER/site/engine/$WEB_ENGINE_COMMIT" "$SERVER/site/patch"
for file in index.html main.js engine-worker.js commanders.js commanders.wasm; do
	cp "$WEB_ENGINE/$file" "$SERVER/site/engine/$WEB_ENGINE_COMMIT/"
done
cp "$PATCH_DIR"/*.big "$SERVER/site/patch/"
python3 -I -c 'import json, os, sys; print(json.dumps({"archives": sorted(n for n in os.listdir(sys.argv[1]) if n.lower().endswith(".big"))}, indent=1))' \
	"$SERVER/site/patch" > "$SERVER/site/patch/index.json"
cp "$LOBBY/deploy/linux/run-lobby.sh" "$LOBBY/deploy/linux/run-node.sh" "$LOBBY/deploy/linux/find-zero-hour.sh" \
	"$LOBBY/deploy/linux/install-service.sh" "$LOBBY/deploy/linux/README-server.txt" "$SERVER/"
cat > "$SERVER/VERSION.txt" <<VERSION_EOF
Commanders Online server ${TITLE}: the lobby service and the game server for Linux x64
Game server: $(sed 's/^Commit/commit/' "$KIT_DIR/commanders-server.txt"), game/commanders-server for Linux x86_64; the first line of each server.cfg.log names it
Its symbols, for the stacks of crashes: ${SERVER_NAME}.debug, which stays next to the kits where they are made
Game: commit ${GAME_COMMIT} on branch ${GAME_BRANCH}, which names the kit
Lobby service: commit ${LOBBY_COMMIT}
${PATCH_VERSION}, in game/patch
Browser version: the lobby at site/app, the engine page at site/engine/${WEB_ENGINE_COMMIT} from branch $(git -C "$WEB_ENGINE_REPO" rev-parse --abbrev-ref HEAD), the patch at site/patch
Packed ${PACKED}
Unpack into a folder of its own, see README-server.txt: tar xf ${SERVER_NAME}.tar.xz
VERSION_EOF

# The modes of the files go into the archive, which tar restores: the programs and the scripts run,
# the rest is only read.
find "$SERVER" -type d -exec chmod 755 {} +
find "$SERVER" -type f -exec chmod 644 {} +
chmod 755 "$SERVER/lobby-server/Lobby.Server" "$SERVER/game/run-game-server.sh" "$SERVER/game/commanders-server" \
	"$SERVER/run-lobby.sh" "$SERVER/run-node.sh" "$SERVER/install-service.sh"

python3 -I - "$SERVER" "$OUT_DIR/$SERVER_NAME.tar.xz" <<'PACK_EOF'
import lzma, os, sys, tarfile
server, server_out = sys.argv[1:3]

# Without the file owner and the metadata that tar of macOS would add.
def plain(info):
	info.uid = info.gid = 0
	info.uname = info.gname = ""
	return info

with tarfile.open(server_out, "w:xz", preset=9 | lzma.PRESET_EXTREME, format=tarfile.PAX_FORMAT) as archive:
	for folder, folders, names in os.walk(server):
		folders.sort()
		relative = os.path.relpath(folder, server)
		if relative != ".":
			archive.add(folder, relative, recursive=False, filter=plain)
		for name in sorted(names):
			path = os.path.join(folder, name)
			archive.add(path, os.path.normpath(os.path.join(relative, name)), filter=plain)
PACK_EOF
# The symbols of the game server of this kit, for the stacks of its crashes.
cp "$KIT_DIR/commanders-server.debug" "$OUT_DIR/$SERVER_NAME.debug"
echo "$OUT_DIR/$SERVER_NAME.tar.xz"
