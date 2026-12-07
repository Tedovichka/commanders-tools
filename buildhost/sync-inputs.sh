#!/usr/bin/env bash
# The inputs of the kits that do not come from git, into ~/commanders-kits/inputs on the build host: the Community
# Patch of community-patch/current of the work folder, Control Bar Pro of its control-bar/current (built over that patch by
# tools/control-bar/build-control-bar.py of the game) and the custom maps of its lobby-mac/custom-maps. Again
# whenever one of them changes.
set -euo pipefail
. "$(dirname "$0")/common.sh"
PATCH="$(cd "$HOME/work/community-patch/current" && pwd -P)"
VERSION="$(basename "$PATCH")"
tar --no-xattrs -C "$PATCH" -cf - . | "${SSH[@]}" "D=~/commanders-kits/inputs/community-patch; rm -rf \$D/$VERSION.new; \
	mkdir -p \$D/$VERSION.new && tar -xf - -C \$D/$VERSION.new && rm -rf \$D/$VERSION && mv \$D/$VERSION.new \$D/$VERSION && ln -sfn $VERSION \$D/current"
if [ -d "$HOME/work/control-bar/current" ]; then
	BAR="$(cd "$HOME/work/control-bar/current" && pwd -P)"
	BAR_VERSION="$(basename "$BAR")"
	tar --no-xattrs -C "$BAR" -cf - . | "${SSH[@]}" "D=~/commanders-kits/inputs/control-bar; rm -rf \$D/$BAR_VERSION.new; \
		mkdir -p \$D/$BAR_VERSION.new && tar -xf - -C \$D/$BAR_VERSION.new && rm -rf \$D/$BAR_VERSION && mv \$D/$BAR_VERSION.new \$D/$BAR_VERSION && ln -sfn $BAR_VERSION \$D/current"
fi
tar --no-xattrs -C "$HOME/work/lobby-mac/custom-maps" -cf - . | "${SSH[@]}" "D=~/commanders-kits/inputs/custom-maps; rm -rf \$D.new; \
	mkdir -p \$D.new && tar -xf - -C \$D.new && rm -rf \$D && mv \$D.new \$D"
"${SSH[@]}" 'head -1 ~/commanders-kits/inputs/community-patch/current/VERSION.txt; head -1 ~/commanders-kits/inputs/control-bar/current/VERSION.txt 2>/dev/null; ls ~/commanders-kits/inputs/custom-maps | wc -l | sed "s/$/ custom maps/"'
