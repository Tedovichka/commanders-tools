#!/bin/bash
# The folder of the mod on the build host, where match.sh and run.sh take it from: the archives of the Community Patch as
# links, the pack of make-mod.py and their index.
# Usage: mod.sh      CLIENT_TREE (~/work/ZeroHourRemastered), PATCH (the build of the Community Patch: 6c7f40d6)
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
TREE=${CLIENT_TREE:-$HOME/work/ZeroHourRemastered}; HOST=${BUILD_HOST:-buildhost}; PATCH=commanders-kits/inputs/community-patch/${PATCH:-6c7f40d6}
WORK=$(mktemp -d); trap 'rm -rf "${WORK:?}"' EXIT
mkdir "$WORK/patch" "$WORK/mod"
rsync -a "$HOST:$PATCH/600_900_SuperPatch_CoreINI.big" "$WORK/patch/"
python3 "$HERE/make-mod.py" "$TREE" "$WORK/patch" "$WORK/mod"
ssh "$HOST" "mkdir -p commanders-host/zhrm/mod" </dev/null
rsync -a "$WORK/mod/zh-remastered-data.big" "$HOST:commanders-host/zhrm/mod/"
ssh "$HOST" "cd commanders-host/zhrm/mod && rm -f *SuperPatch*.big && for n in Audio AudioEnglish INI LangEnglish Maps Textures W3D Window; do ln -s ~/$PATCH/600_900_SuperPatch_Core\$n.big .; done && python3 -I -c '
import glob, json, os
names = sorted(glob.glob(\"*.big\"))
json.dump({\"archives\": names, \"sizes\": {n: os.path.getsize(n) for n in names}}, open(\"index.json\", \"w\"))
print(len(names), \"archives,\", sum(map(os.path.getsize, names)), \"bytes\")'" </dev/null
