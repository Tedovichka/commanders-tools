#!/bin/bash
# Starts the page of the last build of build.sh in the browser of the test host, with no window, and brings its log and pictures.
#   run.sh <name> <seconds> [option=value ...]     the options of the client's run.mjs (shots=5,20 args="..." script=file)
# CORES (16-19). The results are in $OUT/<name> (the scratch folder of the shell).
set -euo pipefail
NAME=$1; SEC=$2; shift 2; HOST=${BUILD_HOST:-buildhost}; OUT=${OUT:-${TMPDIR:-/tmp}/zhrm}; R=commanders-host/zhrm
ssh "$HOST" "bash -s $(printf '%q ' "$NAME" "$SEC" "$@")" <<RUN || true
set -u; LT=\$HOME/commanders-host; L=\$LT/zhrm; NAME=\$1; SEC=\$2; shift 2
. "\$LT/test/lib/common.sh"; mkdir -p "\$L/out"; ln -sfn "\$PW_MODULES" "\$L/node_modules"; cp "\$LT/zhr/lab/run.mjs" "\$L/run.mjs"
rm -rf "\$L/out/\${NAME:?}"; mkdir -p "\$L/out/\$NAME"
P=\$L/page; rm -rf "\${P:?}"; mkdir -p "\$P"; cp -r \$HOME/buildroot/zhrm/client/build/web/page/. "\$P/"; [ -d "\$L/mod" ] && ln -sfn "\$L/mod" "\$P/mod"
ZHD=\$(readlink -f "\$ZH")
flock -s "\$LT/gpu.lock" distrobox enter commanders-web -- nice -n 19 taskset -c ${CORES:-16-19} timeout -k 5 \$((SEC + 60)) \
	bash -c 'cd "\$1"; shift; exec node "\$@"' _ "\$L" "\$L/run.mjs" "\$P" "\$ZHD" "\$L/out/\$NAME" port=8790 profile="\$L/profile" seconds="\$SEC" "\$@" < /dev/null > "\$L/out/\$NAME/run.txt" 2>&1
echo "\$NAME: exit \$?"
RUN
mkdir -p "$OUT"; rsync -a --delete "$HOST:$R/out/$NAME/" "$OUT/$NAME/"; ls "$OUT/$NAME"
