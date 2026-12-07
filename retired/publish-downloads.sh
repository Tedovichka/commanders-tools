#!/usr/bin/env bash
# Puts the archives of the players of a kit on the site, for everyone: into site/download of the
# server of commanders-online.net, with download/latest.json, which the page reads to show its
# buttons, one for each system. Older archives there go.
#   tools/publish-downloads.sh [N]
# N is the number of the kit, the newest by default. RELEASE, as for make-kits.sh, is the version on the page. PUBLISH_HOST and PUBLISH_KEY name another server.
set -euo pipefail
WORK="$HOME/work"
OUT_DIR="$WORK/test-kits"
HOST="${PUBLISH_HOST:-commanders@<old-vps-address>}"
KEY="${PUBLISH_KEY:-$HOME/.ssh/commanders_vps}"
SITE="commanders-server/site/download"
VERSION="${1:-$(cat "$WORK/tools/test-kit-version.txt")}"
SSH=(ssh -i "$KEY" -o IdentitiesOnly=yes "$HOST")

WINDOWS="$(ls "$OUT_DIR"/commanders-online-windows-*v"$VERSION"-*.zip 2>/dev/null | head -n 1 || true)"
LINUX="$(ls "$OUT_DIR"/commanders-online-linux-*v"$VERSION"-*.zip 2>/dev/null | head -n 1 || true)"
if [ -z "$WINDOWS" ] || [ -z "$LINUX" ]; then
	echo "The kit v$VERSION has no archive for Windows and for Linux in $OUT_DIR" >&2
	exit 1
fi
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
python3 -I - "${RELEASE:-v$VERSION}" "$WINDOWS" "$LINUX" > "$STAGE/latest.json" <<'JSON_EOF'
import datetime, json, os, sys
version, windows, linux = sys.argv[1:4]
entry = lambda path: {"file": os.path.basename(path), "size": os.path.getsize(path)}
print(json.dumps({"version": version, "date": datetime.date.today().isoformat(),
                  "files": {"windows": entry(windows), "linux": entry(linux)}}, indent=2))
JSON_EOF

"${SSH[@]}" "mkdir -p $SITE"
scp -q -i "$KEY" -o IdentitiesOnly=yes "$WINDOWS" "$LINUX" "$HOST:$SITE/"
scp -q -i "$KEY" -o IdentitiesOnly=yes "$STAGE/latest.json" "$HOST:$SITE/latest.json.new"
# The new list goes up whole, after its archives; then the older archives go.
"${SSH[@]}" "cd $SITE && mv latest.json.new latest.json && for f in commanders-online-*.zip; do case \"\$f\" in $(basename "$WINDOWS")|$(basename "$LINUX")) ;; *) rm -f \"\$f\";; esac; done; ls -la"
echo "Published v$VERSION: https://play.commanders-online.net/#download"
