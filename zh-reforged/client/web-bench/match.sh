#!/bin/bash
# match.sh <label> <seconds> <army> options...: match-web.sh on the host; the environment as there
D="$(cd "$(dirname "$0")" && pwd)"
rsync -a "$D"/scripts/ buildhost:commanders-host/zhr/web/scripts/
[ -f "${SCENARIO:-}" ] && scp -q "$SCENARIO" buildhost:commanders-host/zhr/web/scenario.txt && R='SCENARIO=$HOME/commanders-host/zhr/web/scenario.txt'
scp -q "$D"/match-web.sh buildhost:commanders-host/zhr/web/match-web.sh
rsync -a "$HOME/work/ZeroHourReforged-web/GeneralsMD/Code/GameEngineDevice/Source/WebDevice/tests" "$HOME/work/ZeroHourReforged-web/GeneralsMD/Code/GameEngineDevice/Source/WebDevice/page" buildhost:buildroot/zhr/web/GeneralsMD/Code/GameEngineDevice/Source/WebDevice/
ssh buildhost "TAIL=${TAIL:-60} WIDTH=${WIDTH:-300} SERVER_TAIL=${SERVER_TAIL:-15} MAP='${MAP:-tournament desert}' BOTS=${BOTS:-M} MATCHES=${MATCHES:-1} SPECTATE=${SPECTATE:-} CASH=${CASH:-10000} FFA=${FFA:-} TEAMS=${TEAMS:-} OWN=${OWN:-} NOOPT=${NOOPT:-} STEP=${STEP:-10} LOD=${LOD:-Ultra} CORES=${CORES:-8-15,22-25} AB=${AB:-} PERF=${PERF:-} PERF_ARGS='${PERF_ARGS:-}' EXTRA='${EXTRA:-}' $R bash ~/commanders-host/zhr/web/match-web.sh $(printf '%q ' "$@")" </dev/null
