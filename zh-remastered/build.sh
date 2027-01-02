#!/bin/bash
# Builds the browser client of Zero Hour Remastered on the build host, without a kit: the uncommitted state of the tree goes
# there as it is.
# Usage: build.sh [ninja targets]      CLIENT_TREE (~/work/ZeroHourRemastered), JOBS (8), CORES (16-23), ERRORS (40 lines)
set -euo pipefail
TREE=${CLIENT_TREE:-$HOME/work/ZeroHourRemastered}
HOST=${BUILD_HOST:-buildhost}; DEST=buildroot/zhrm/client
ssh -o ConnectTimeout=10 "$HOST" "mkdir -p $DEST" </dev/null
rsync -a --delete --exclude /.git --exclude /build --exclude /Tests --exclude /GenOnline/data --exclude /.build-info "$TREE/" "$HOST:$DEST/"
"$TREE/web/build-info.sh" | ssh "$HOST" "cat > $DEST/.build-info"
exec ssh "$HOST" "bash -s" <<RUN
set -euo pipefail
T=\$HOME/$DEST; W=\$HOME/work/toolchain; LOG=\$T/build/web.log
mkdir -p "\$T/build"
S=\$(date +%s)
if distrobox enter commanders-webbuild -- bash -c "cd '\$T' && DEPS_DIR='\$W/deps-web' exec taskset -c ${CORES:-16-23} nice -n 19 web/build.sh -k 0 -j ${JOBS:-8} $*" > "\$LOG" 2>&1 < /dev/null; then
	echo "web: ok, \$(( \$(date +%s) - S )) s"
else
	echo "web: FAILED, \$(( \$(date +%s) - S )) s, log \$LOG"
	grep -aE "error:|undefined symbol|CMake Error|fatal error" "\$LOG" | sed "s|\$T/||" | sort | uniq -c | sort -rn | head -${ERRORS:-40} | cut -c1-260
	grep -ac "^FAILED:" "\$LOG" || true
	exit 1
fi
RUN
