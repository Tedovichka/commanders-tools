#!/bin/bash
# The build host's half of input.sh: <tree name> <version of the engine page> <version of the mod>
set -euo pipefail
NAME=$1; VERSION=$2; MOD_VERSION=$3
WEB=$HOME/buildroot/zhr/$NAME/GeneralsMD/Code/GameEngineDevice/Source/WebDevice
BUILD=$HOME/buildroot/zhr/$NAME-web
INPUTS=$HOME/commanders-kits/inputs
ENGINE=$INPUTS/engines/zhr; MOD=$INPUTS/mods/zh-reforged
[ ! -e "$ENGINE/$VERSION" ] || { echo "$ENGINE/$VERSION is there already" >&2; exit 1; }
mkdir -p "$ENGINE"
P=$ENGINE/.$VERSION.part; M=$MOD/.$MOD_VERSION.part
trap 'rm -rf "${P:?}" "${M:?}"' EXIT
rm -rf "${P:?}" "${M:?}"
bash "$WEB/tests/make-page.sh" "$HOME/src/deps/zhr/page" "$BUILD" "$P" "$BUILD/overlay"
cp -R "$HOME/src/deps/zhr/source" "$P/source"
# The licences of the libraries and the fonts in the page.
L=$HOME/src/deps/zhr
{
	echo "What the engine of this page contains besides its own code, and the licence of each."
	while read -r name file; do
		printf '\n======== %s ========\n\n' "$name"; cat "$file"
	done <<LIST
SDL3 $L/SDL3/LICENSE.txt
FreeType $L/freetype/docs/FTL.TXT
miniaudio $L/miniaudio/LICENSE
glslang $L/glslang-dawn/LICENSE.txt
SPIRV-Tools $L/spirv-tools/LICENSE
SPIRV-Headers $L/spirv-headers/LICENSE
Tint $L/tint/LICENSE
Abseil $L/abseil-cpp/LICENSE
GameSpy-SDK $HOME/buildroot/zhr/$NAME/GeneralsMD/Code/Libraries/Source/GameSpy/LICENSE
Liberation-fonts $(find /usr/share/licenses/liberation-sans-fonts -type f | head -1)
LIST
} > "$P/source/THIRD-PARTY.txt"
# A version of the mod that is there stays, when its archive is this one: the players have it already.
if [ -e "$MOD/$MOD_VERSION/client" ]; then
	for f in "$P"/mod/*.big; do
		cmp "$f" "$MOD/$MOD_VERSION/client/$(basename "$f")" || { echo "$MOD/$MOD_VERSION has another archive: it needs a new version" >&2; exit 1; }
	done
	rm -r "${P:?}/mod"
	mv "$P" "$ENGINE/$VERSION"; trap - EXIT
	echo "$VERSION" > "$ENGINE/VERSION"; echo "$MOD_VERSION" > "$MOD/VERSION"
	du -sh "$ENGINE/$VERSION"
	exit 0
fi
# A version that make-zh-reforged.py has just made has the data of the server alone; else the version before gives them.
OLD=$MOD/$MOD_VERSION; [ -e "$OLD" ] || OLD=$MOD/$(head -n 1 "$MOD/VERSION")
mkdir "$M" "$M/client"
cp -l "$OLD"/*.big "$M/"
cp "$OLD"/{CREDITS.txt,LICENSE.txt,mod.ini,mod.json} "$M/"
mv "$P"/mod/*.big "$M/client/"
rm -r "${P:?}/mod"
# What the players see as the size of the game is what their browsers download.
python3 -I - "$M" "$MOD_VERSION" <<'PY'
import json, os, sys
folder, version = sys.argv[1:]
path = os.path.join(folder, "mod.json")
m = json.load(open(path))
client = os.path.join(folder, "client")
m["version"], m["size"] = version, sum(os.path.getsize(os.path.join(client, n)) for n in os.listdir(client))
with open(path, "w") as f:
    json.dump(m, f, indent=2)
    f.write("\n")
PY
rm -rf "${MOD:?}/${MOD_VERSION:?}"
mv "$P" "$ENGINE/$VERSION"; mv "$M" "$MOD/$MOD_VERSION"; trap - EXIT
echo "$VERSION" > "$ENGINE/VERSION"; echo "$MOD_VERSION" > "$MOD/VERSION"
du -sh "$ENGINE/$VERSION" "$MOD/$MOD_VERSION"; ls -l "$ENGINE/$VERSION" "$MOD/$MOD_VERSION/client"
