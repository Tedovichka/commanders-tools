#!/usr/bin/env bash
# The kit of the first fill of the staging stand: an unpacked kit (the suite's, which carries no mods, as kits take only
# what changed) with every mod of ~/commanders-kits/inputs/mods laid out as make-kit.sh lays them: game/mods/<id> for the
# game servers, site/mods/<id>/<version> with hard links to the archives for the browsers, index.json from the cache that
# make-kit.sh keeps in the inputs; and its VERSION.txt naming them in place of "No mods", as deploy-parts.py reads them.
#   full-kit.sh <unpacked kit> <out folder>
set -euo pipefail
SRC="${1:?full-kit.sh <unpacked kit> <out folder>}"
OUT="${2:?out folder}"
MODS_DIR="$HOME/commanders-kits/inputs/mods"
[ ! -e "$OUT" ] || { echo "$OUT is there already" >&2; exit 1; }
mkdir -p "$(dirname "$OUT")"
cp -a "$SRC" "$OUT"
lines=()
for vf in "$MODS_DIR"/*/VERSION; do
	id="$(basename "$(dirname "$vf")")"
	ver="$(head -n 1 "$vf")"
	src="$MODS_DIR/$id/$ver"
	game="$OUT/game/mods/$id"
	site="$OUT/site/mods/$id"
	mkdir -p "$game" "$site/$ver"
	cp -l "$src"/*.big "$game/" 2>/dev/null || cp "$src"/*.big "$game/"
	cp "$src/mod.json" "$game/"
	[ -f "$src/mod.ini" ] && cp "$src/mod.ini" "$game/"
	for big in "$game"/*.big; do ln "$big" "$site/$ver/"; done
	cache="$(ls -t "$src"/.kit-index-*.json 2>/dev/null | head -1)"
	[ -n "$cache" ] || { echo "no index of make-kit.sh for $id $ver in $src" >&2; exit 1; }
	cp "$cache" "$site/index.json"
	cp "$src/mod.json" "$src/maps-$id.json" "$site/$ver/"
	python3 -I -c 'import json, sys
index = json.load(open(sys.argv[1]))
prefix = index["version"] + "/"
for key in ("archives", "files"):
    for a in index.get(key, []):
        if a["url"].startswith(prefix):
            a["url"] = a["url"][len(prefix):]
with open(sys.argv[2], "w") as f:
    json.dump(index, f, indent=2)
    f.write("\n")' "$site/index.json" "$site/$ver/index.json"
	sum="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["dataChecksum"])' "$src/mod.json")"
	lines+=("Mod $id $ver, data checksum $sum: game/mods/$id for its game servers, site/mods/$id for the browsers")
done
# The kit's files are read-only.
chmod u+w "$OUT/VERSION.txt"
python3 -I -c 'import sys
path, mods = sys.argv[1], "\n".join(sys.argv[2:])
text = open(path).read()
assert "No mods\n" in text, "no line No mods in " + path
open(path, "w").write(text.replace("No mods\n", mods + "\n", 1))' "$OUT/VERSION.txt" "${lines[@]}"
echo "$OUT: ${#lines[@]} mods, $(du -sh "$OUT" | cut -f1)"
