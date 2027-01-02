#!/bin/bash
# The input of the kits for the browser client of Zero Hour Remastered, from its build on the build host (build.sh page):
#   input.sh <version of the mod's input: r1>
#   inputs/engines/zhrm/<client commit>/     its engine page with the source, which make-kit.sh puts on the site with names.txt
#   inputs/mods/zh-remastered/<version>/     the archives of the Community Patch for the game servers and mod.json, and client/:
#                                            those with the pack of make-mod.py, which the browsers download
# CLIENT_TREE (~/work/ZeroHourRemastered) must be committed: the version names its commit. PATCH: the Community Patch.
set -euo pipefail
MOD_VERSION=${1:?a version of the mod, as r1}
HERE=$(cd "$(dirname "$0")" && pwd)
TREE=${CLIENT_TREE:-$HOME/work/ZeroHourRemastered}; HOST=${BUILD_HOST:-buildhost}
PATCH=commanders-kits/inputs/community-patch/${PATCH:-6c7f40d6}; UPSTREAM=4793112ec618
[ -z "$(git -C "$TREE" status --porcelain --untracked-files=no)" ] || { echo "$TREE has uncommitted changes" >&2; exit 1; }
VERSION=$(git -C "$TREE" rev-parse --short=10 HEAD)
CLIENT_TREE=$TREE "$HERE/build.sh" page
W=$(mktemp -d); trap 'rm -rf "${W:?}"' EXIT
# GPL-3.0 (section 6d): the source of the client goes with its page. It is the snapshot that tools/publish checks; the
# comments that the project itself published are left as they are. The data that is only packed is that of its commit.
UPSTREAM_BASE=fb51387f3 python3 -I "$HERE/../publish/publish.py" "$TREE" HEAD "$W/out" || python3 -I - "$TREE" "$UPSTREAM" "$W/out/hits.txt" <<'PY'
import subprocess, sys
repo, base, hits = sys.argv[1:]
theirs, bad = {}, []
for line in open(hits, encoding="utf-8"):
    key, place, text = line.rstrip("\n").split("\t", 2)
    name = place.rsplit(":", 1)[0]
    if name not in theirs:
        theirs[name] = subprocess.run(["git", "-C", repo, "show", f"{base}:{name}"], capture_output=True).stdout.decode("latin-1")
    if text.encode().decode("latin-1") not in theirs[name]:
        bad.append(line)
print("".join(bad), end="", file=sys.stderr)
sys.exit("not for the public: no input" if bad else 0)
PY
[ -z "$(git -C "$TREE" diff --name-only "$UPSTREAM" HEAD -- GenOnline/data tools/grass)" ] || { echo "SOURCE.txt says that this data is the project's: it is changed" >&2; exit 1; }
SRC=zero-hour-remastered-client-$VERSION
rm -rf "${W:?}/out/tree/GenOnline/data" "${W:?}/out/tree/tools/grass"
mkdir "$W/source"; cp "$W/out/tree/LICENSE.md" "$W/source/LICENSE.txt"
mv "$W/out/tree" "$W/$SRC"
tar --no-xattrs -C "$W" -czf "$W/source/$SRC-source.tar.gz" "$SRC"
cat > "$W/source/SOURCE.txt" <<TXT
The engine of this page is free software under the GNU GPL v3 (LICENSE.txt).
Its source: $SRC-source.tar.gz, made from ZeroHourRemastered-Engine
(https://github.com/DoMiNaToRuk2/ZeroHourRemastered-Engine, commit $UPSTREAM), whose GenOnline/data and tools/grass
belong to it unchanged.
TXT
mkdir "$W/patch" "$W/mod"
rsync -a "$HOST:$PATCH/600_900_SuperPatch_CoreINI.big" "$W/patch/"
python3 "$HERE/make-mod.py" "$TREE" "$W/patch" "$W/mod"
cp "$W/source/LICENSE.txt" "$W/mod/"
cat > "$W/mod/CREDITS.txt" <<TXT
Zero Hour Remastered in the browser of Commanders Online

The renderer, the effects, the models and the textures of this mod are the work of the author of ZeroHourRemastered-Engine
(https://github.com/DoMiNaToRuk2/ZeroHourRemastered-Engine), on the client of Generals Online, the GeneralsGameCode and the
Community Patch of TheSuperHackers, and the source code of Command & Conquer Generals Zero Hour that Electronic Arts Inc.
released under the GNU General Public License, version 3, with additional terms (LICENSE.txt).

This is a modified version made for Commanders Online: the data is that of commit $UPSTREAM without its HD packs, and
pictures that its engine paints at the start are in it already. The files here are under the same license. This mod is not
affiliated with or endorsed by the authors of these projects or Electronic Arts Inc.
TXT
T=buildroot/zhrm/input; ssh "$HOST" "mkdir -p $T" </dev/null
rsync -a --delete "$W/source" "$W/mod" "$HERE/input-remote.sh" "$HOST:$T/"
ssh -o ConnectTimeout=10 "$HOST" "bash $T/input-remote.sh '$VERSION' '$MOD_VERSION' '$PATCH'" </dev/null
