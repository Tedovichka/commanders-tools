#!/bin/bash
# The input of the kits for the browser client of Zero Hour Reforged, from the web build on the build host (build.sh web, and
# its target zh_overlay):
#   input.sh <version of the mod's input: r5>          builds what it packs (build.sh web)
#   inputs/engines/zhr/<client commit>-<page commit>/   its engine page, which make-kit.sh puts on the site with names.txt
#   inputs/mods/zh-reforged/<version>/                  the build of before (its rules, for the game servers) with client/,
#                                                       the archive that the browsers download
# CLIENT_TREE (~/work/ZeroHourReforged) and PAGE_TREE (~/work/GeneralsGameCode-zhreforged, whose web/page is the page's
# own part) must be committed: the versions name their commits. CLIENT_NAME as for build.sh (client).
set -euo pipefail
MOD_VERSION=${1:?a version of the mod, as r5}
HERE=$(cd "$(dirname "$0")" && pwd)
CLIENT_TREE=${CLIENT_TREE:-$HOME/work/ZeroHourReforged}
PAGE_TREE=${PAGE_TREE:-$HOME/work/GeneralsGameCode-zhreforged}
HOST=${BUILD_HOST:-buildhost}; NAME=${CLIENT_NAME:-client}
for t in "$CLIENT_TREE" "$PAGE_TREE"; do
	[ -z "$(git -C "$t" status --porcelain --untracked-files=no)" ] || { echo "$t has uncommitted changes" >&2; exit 1; }
done
VERSION="$(git -C "$CLIENT_TREE" rev-parse --short=10 HEAD)-$(git -C "$PAGE_TREE" rev-parse --short=10 HEAD)"
# The page is the build of these very commits.
CLIENT_TREE=$CLIENT_TREE CLIENT_NAME=$NAME "$HERE/build.sh" web
# GPL-3.0 (section 6d): the source of the client goes with its page. It is the snapshot that tools/publish checks; the comments
# that the fork itself published are left as they are. The art (GeneralsMD/Code/Data) and Zero Hour's older code (Generals)
# are those of the fork's commit, which SOURCE.txt names.
UPSTREAM=959203c066
S=$(mktemp -d); trap 'rm -rf "${S:?}"' EXIT
UPSTREAM_BASE=$UPSTREAM python3 -I "$HERE/../../publish/publish.py" "$CLIENT_TREE" HEAD "$S/out" || python3 -I - "$CLIENT_TREE" "$UPSTREAM" "$S/out/hits.txt" <<'PY'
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
[ -z "$(git -C "$CLIENT_TREE" diff --name-only "$UPSTREAM" HEAD -- GeneralsMD/Code/Data Generals)" ] || { echo "SOURCE.txt says that the art is the fork's: it is changed" >&2; exit 1; }
SRC=zero-hour-reforged-client-$(git -C "$CLIENT_TREE" rev-parse --short=10 HEAD)
rm -rf "${S:?}/out/tree/GeneralsMD/Code/Data" "${S:?}/out/tree/Generals"
mkdir "$S/source"; cp "$S/out/tree/LICENSE.md" "$S/source/LICENSE.txt"
mv "$S/out/tree" "$S/$SRC"
tar --no-xattrs -C "$S" -czf "$S/source/$SRC-source.tar.gz" "$SRC"
cat > "$S/source/SOURCE.txt" <<TXT
The engine of this page is free software under the GNU GPL v3 (LICENSE.txt).
Its source: $SRC-source.tar.gz, made from CnCGeneralsZH-Reforged by Olcay Seygan
(https://github.com/olcayseygan/CnCGeneralsZH-Reforged, commit $UPSTREAM), whose GeneralsMD/Code/Data and Generals
belong to it unchanged.
TXT
rsync -a --delete "$S/source/" "$HOST:src/deps/zhr/source/"
rsync -a --delete "$PAGE_TREE/web/page/" "$HOST:src/deps/zhr/page/"
rsync -a "$HERE/input-remote.sh" "$HOST:src/deps/zhr/tools/"
ssh -o ConnectTimeout=10 "$HOST" "bash ~/src/deps/zhr/tools/input-remote.sh '$NAME' '$VERSION' '$MOD_VERSION'" </dev/null
