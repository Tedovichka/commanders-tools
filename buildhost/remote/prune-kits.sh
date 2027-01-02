#!/usr/bin/env bash
# Keeps the build host from filling its disk with kits: dozens of kits and unpacked ones fill a home disk.
# Kits should live on a large data disk (~/commanders-kits and the suite's test-kits as links to it).
#   prune-kits.sh            run by make-kits.sh after each kit, and by deploy.sh after a deploy
# It keeps:
#   - the newest KEEP_KITS (6) kits of ~/commanders-kits, with their .debug, .shell.debug, .engine.debug and .index;
#   - the kits live on the site and the node, and on the staging stand: KEEP.* there, which deploy.sh writes;
#   - the newest KEEP_UNPACKED (2) unpacked kits of the suite (it unpacks an older one again from its archive);
#   - the newest 10 runs of the native client;
#   - the newest KEEP_BUILDS (6) builds of build-all, and those of the kits above: 400 MB each, one for every commit built;
#   - the large files (pictures, videos, traces) of the suite's runs for two weeks; what they say stays;
#   - deltas of the deploys for a day.
set -euo pipefail
K="$HOME/commanders-kits"
T="$HOME/commanders-host/test-kits"
R="$HOME/commanders-host/native-client/runs"
KEEP_KITS="${KEEP_KITS:-6}"
KEEP_UNPACKED="${KEEP_UNPACKED:-2}"
KEEP_BUILDS="${KEEP_BUILDS:-6}"
B="$HOME/buildroot/all"

keep="$(ls -t "$K"/commanders-online-server-*.tar.xz 2>/dev/null | head -n "$KEEP_KITS" | xargs -r -n1 basename | sed 's/\.tar\.xz$//')"
keep+=$'\n'"$(cat "$K"/KEEP.* 2>/dev/null || true)"
removed=0
for f in "$K"/commanders-online-server-*; do
	[ -e "$f" ] || continue
	name="$(basename "$f")"
	name="${name%.index}"; name="${name%.tar.xz}"; name="${name%.debug}"
	# The symbols of the native client's shell and engine (make-kit.sh): <kit>.shell.debug, <kit>.engine.debug.
	name="${name%.shell}"; name="${name%.engine}"
	grep -qxF "$name" <<<"$keep" && continue
	rm -rf "$f"; removed=$((removed + 1))
done
ls -td "$T"/commanders-online-server-* 2>/dev/null | tail -n +"$((KEEP_UNPACKED + 1))" | while read -r d; do rm -rf "$d"; done
ls -td "$R"/*/ 2>/dev/null | tail -n +11 | while read -r d; do rm -rf "$d"; done
commits="$(sed -n 's/.*-\([0-9a-f]\{8\}\)$/\1/p' <<<"$keep")"
ls -td "$B"/*/ 2>/dev/null | xargs -r -n1 basename | grep -E '^[0-9a-f]{8}(-dirty)?$' | tail -n +"$((KEEP_BUILDS + 1))" | while read -r d; do
	grep -qxF "${d%-dirty}" <<<"$commits" || rm -rf "${B:?}/$d"
done
find -H "$HOME/commanders-host/test-runs" -type f -size +1M -mtime +14 ! -name '*.json' -delete 2>/dev/null || true
find "$K/deltas" -maxdepth 1 -type f -mtime +0 -delete 2>/dev/null || true
echo "prune-kits: $removed kit files removed; home $(df --output=avail -h "$HOME" | tail -1 | tr -d ' ') free, games disk $(df --output=avail -h /srv/games | tail -1 | tr -d ' ') free"
