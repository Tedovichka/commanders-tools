#!/bin/bash
# The build host's half of input.sh: <version of the engine page> <version of the mod> <folder of the Community Patch>
set -euo pipefail
VERSION=$1; MOD_VERSION=$2; PATCH=$HOME/$3
HERE=$(cd "$(dirname "$0")" && pwd); PAGE=$HOME/buildroot/zhrm/client/build/web/page
INPUTS=$HOME/commanders-kits/inputs; ENGINE=$INPUTS/engines/zhrm; MOD=$INPUTS/mods/zh-remastered
mkdir -p "$ENGINE" "$MOD"
P=$ENGINE/.$VERSION.part; M=$MOD/.$MOD_VERSION.part
trap 'rm -rf "${P:?}" "${M:?}"' EXIT; rm -rf "${P:?}" "${M:?}"
if [ ! -e "$ENGINE/$VERSION" ]; then
	mkdir "$P"
	cp "$PAGE"/{commanders.js,commanders.wasm,engine-worker.js,index.html,main.js} "$P/"
	cp -r "$HERE/source" "$P/source"
	printf '{"files":{"commanders.wasm":%s}}\n' "$(stat -c %s "$P/commanders.wasm")" > "$P/files.json"
	mv "$P" "$ENGINE/$VERSION"
fi
mkdir -p "$M/client"
for n in Audio AudioEnglish INI LangEnglish Maps Textures W3D Window; do
	cp -l "$PATCH/600_900_SuperPatch_Core$n.big" "$M/" 2>/dev/null || cp "$PATCH/600_900_SuperPatch_Core$n.big" "$M/"
	cp -l "$M/600_900_SuperPatch_Core$n.big" "$M/client/"
done
cp "$HERE"/mod/*.big "$M/client/"; cp "$HERE"/mod/*.txt "$M/"
python3 -I - "$M" "$MOD_VERSION" "$(basename "$PATCH")" <<'PY'
import hashlib, json, os, sys
folder, version, patch = sys.argv[1:]
def files(path):
    return [(n, os.path.join(path, n)) for n in sorted(os.listdir(path)) if n.endswith(".big")]
archives = [{"name": n, "size": os.path.getsize(p), "sha256": hashlib.sha256(open(p, "rb").read()).hexdigest()} for n, p in files(folder)]
json.dump({"id": "zh-remastered", "version": version, "title": "Zero Hour Remastered", "release": "27 Dec 2026",
           "dataChecksum": "B649B667", "base": {"game": "zh104", "communityPatch": patch}, "hide": [], "archives": archives,
           "size": sum(os.path.getsize(p) for _, p in files(os.path.join(folder, "client"))), "colors": [], "mapsFile": "", "maps": 0,
           "source": {"repository": "https://github.com/DoMiNaToRuk2/ZeroHourRemastered-Engine"}, "credits": []},
          open(os.path.join(folder, "mod.json"), "w"), indent=2)
PY
# A version that is there stays: the players have it already.
if [ -e "$MOD/$MOD_VERSION" ]; then
	for f in "$M"/client/*.big; do
		cmp "$f" "$MOD/$MOD_VERSION/client/$(basename "$f")" || { echo "$MOD/$MOD_VERSION has another archive: it needs a new version" >&2; exit 1; }
	done
	cp "$M"/{mod.json,CREDITS.txt} "$MOD/$MOD_VERSION/"; rm -r "${M:?}"
else
	mv "$M" "$MOD/$MOD_VERSION"
fi
echo "$VERSION" > "$ENGINE/VERSION"; echo "$MOD_VERSION" > "$MOD/VERSION"
du -sh "$ENGINE/$VERSION" "$MOD/$MOD_VERSION"
