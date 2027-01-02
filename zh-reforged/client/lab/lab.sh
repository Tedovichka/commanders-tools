#!/bin/bash
# The test stand of the Zero Hour Reforged client: a tour of the game that a script plays with the mouse and the keys of
# the page, with the sensors of the client on (Commanders/Include/GameClient/Lab.h), in a match of our server and in
# their engine alone, and what differs.
#   lab.sh scripts                                the scripts alone
#   lab.sh push                                   the page of the last build of client/build.sh web and the scripts; a run
#                                                 that goes on keeps the page it began with
#   lab.sh run server|reference <tour> <army> <army of the enemy> <seconds> [option=value...]
#   lab.sh both <tour> <army> <army of the enemy> <seconds>    the two at once, then compare
#   lab.sh compare <tour> <army>
#   lab.sh sweep <label> "<tour>[:seconds[:option=value,...]] ..." "<army>[:enemy] ..."    one pair after the other, and a report
set -euo pipefail
D="$(cd "$(dirname "$0")" && pwd)"; R=commanders-host/zhr/lab
TREE=${CLIENT_TREE:-$HOME/work/ZeroHourReforged-web}/GeneralsMD/Code/GameEngineDevice/Source/WebDevice
case "$1" in
scripts)
	rsync -a --exclude __pycache__ "$D"/ buildhost:$R/; rsync -a "$TREE/tests/run.mjs" "$D/../web-bench/scripts/match.mjs" buildhost:$R/
	ssh buildhost ". \$HOME/commanders-host/test/lib/common.sh; ln -sfn \"\$PW_MODULES\" \$HOME/$R/node_modules" </dev/null ;;
push)
	"$0" scripts
	rsync -a "$TREE/tests" "$TREE/page" buildhost:buildroot/zhr/web/GeneralsMD/Code/GameEngineDevice/Source/WebDevice/
	ssh buildhost "L=\$HOME/$R; W=\$HOME/commanders-host/zhr/web; . \$HOME/commanders-host/test/lib/common.sh; V=\$L/page-versions/\$(date +%s); mkdir -p \$V \$L/pages; ln -sfn \$W/page/mod \$V/mod; bash \$HOME/buildroot/zhr/web/GeneralsMD/Code/GameEngineDevice/Source/WebDevice/tests/make-page.sh \$W/page-src \$HOME/buildroot/zhr/web-web \$V && { [ -L \$L/page ] || rm -rf \$L/page; ln -sfn \$V \$L/page; ls -d \$L/page-versions/* | head -n -3 | xargs -r rm -rf; }" </dev/null ;;
run) shift; ssh buildhost "SLOT=${SLOT:-0} TAG=${TAG:-} MONEY=${MONEY:-60000} STEP=${STEP:-3} LOD=${LOD:-Low} SERVER_NAME=${SERVER_NAME:-} MOD_DIR=${MOD_DIR:-} ALLY=${ALLY:-} RES=${RES:-} MAP='${MAP:-}' SERVER_OPTIONS='${SERVER_OPTIONS:-}' bash $R/lab-remote.sh $(printf '%q ' "$@")" </dev/null ;;
both) shift; SLOT=0 "$0" run reference "$@" & SLOT=1 "$0" run server "$@"; wait; "$0" compare "$1" "$2" ;;
compare) ssh buildhost "cd $R; python3 -I compare.py --all out/$2-$3" </dev/null ;;
sweep) shift; ssh buildhost "JOBS=${JOBS:-1} AGAIN=${AGAIN:-} LIGHT=${LIGHT:-} bash $R/sweep-remote.sh $(printf "%q " "$@")" </dev/null ;;
esac
