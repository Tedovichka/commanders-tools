#!/usr/bin/env bash
# Brings the reports that players sent with Settings, Send report from the lobby of commanders-online.net
# to this machine, each zip unpacked into a folder of its own next to its .json:
#   tools/fetch-reports.sh [id]
# Without an id it brings the ones it does not have yet; with one, the id that the player saw, only that.
# REPORTS_DIR names the folder here, reports/ of the work folder by default. PUBLISH_HOST and PUBLISH_KEY name
# another server and its SSH key. The reports stay on the server, which keeps 1 GB of them.
set -euo pipefail
HOST="${PUBLISH_HOST:-commanders@<old-vps-address>}"
KEY="${PUBLISH_KEY:-$HOME/.ssh/commanders_vps}"
OUT="${REPORTS_DIR:-$HOME/work/reports}"
REMOTE=commanders-server/data/reports
SSH=(ssh -i "$KEY" -o IdentitiesOnly=yes -o ConnectTimeout=10 "$HOST")
mkdir -p "$OUT"

if [ $# -gt 0 ]; then
	NAMES="$(printf '%s\n' "$1")"
else
	NAMES="$("${SSH[@]}" "cd $REMOTE 2>/dev/null && ls -1 *.zip 2>/dev/null | sed 's/\\.zip\$//'" < /dev/null || true)"
fi
[ -n "$NAMES" ] || { echo "No reports on $HOST."; exit 0; }

COUNT=0
while IFS= read -r NAME; do
	[ -n "$NAME" ] || continue
	case "$NAME" in *[!A-Za-z0-9._-]*) echo "Skipped an odd name: $NAME" >&2; continue ;; esac
	[ -d "$OUT/$NAME" ] && [ $# -eq 0 ] && continue
	mkdir -p "$OUT/$NAME"
	scp -q -i "$KEY" -o IdentitiesOnly=yes "$HOST:$REMOTE/$NAME.zip" "$HOST:$REMOTE/$NAME.json" "$OUT/$NAME/" < /dev/null
	# What the players send is their data, not ours to run: unpacked into the folder, nothing executed.
	(cd "$OUT/$NAME" && unzip -q -o "$NAME.zip" -d files) || echo "Could not unpack $NAME.zip" >&2
	echo "$OUT/$NAME: $(tr -d '\n' < "$OUT/$NAME/$NAME.json" | cut -c1-200)"
	COUNT=$((COUNT + 1))
done <<< "$NAMES"
echo "$COUNT new reports in $OUT"
