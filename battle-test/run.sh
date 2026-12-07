#!/usr/bin/env bash
# The battle test of the Commanders Online game server: 4 or 8 players with hundreds of units each, which test
# clients send to attack-move to the middle of the map, and a report of the server and its traffic.
#   ./run.sh [players 2..8, 8] [units per player, 500] [seconds of battle, 180]
# It runs on the Linux build host, never on the editing machine: this script copies the tool there, starts
# battle.sh with the same arguments and the variables it knows (see battle.sh), and fetches the run into
# runs/ here. BUILD=1 first builds the server and the test clients of SRC there (default the worktree of
# the battle test) in ~/src/commanders-battle, on the cores of the run; "./run.sh build" only builds.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
[ -f "$HOME/.config/commanders/local.env" ] && . "$HOME/.config/commanders/local.env"
HOST="${BATTLE_HOST:-${BUILDHOST_HOST:?BUILDHOST_HOST=user@address of the build host, in ~/.config/commanders/local.env}}"
KEY="${BATTLE_KEY:-$HOME/.ssh/commanders_buildhost}"
SSH=(ssh -i "$KEY" -o IdentitiesOnly=yes "$HOST")
RSYNC_SSH="ssh -i $KEY -o IdentitiesOnly=yes"
REMOTE=commanders-host/battle

"${SSH[@]}" "mkdir -p $REMOTE/tool $REMOTE/runs $REMOTE/bin" || exit 1
rsync -a -e "$RSYNC_SSH" "$HERE/battle.sh" "$HERE/gen-armies.py" "$HERE/report.py" "$HERE/compare.py" "$HERE/README.md" "$HOST:$REMOTE/tool/" || exit 1

# ./run.sh build: only the build, kept as bin/server-<commit> and bin/clients-<commit> there for later comparisons.
[ "${1:-}" = build ] && BUILD=1
if [ -n "${BUILD:-}" ]; then
	SRC="${SRC:-$HOME/work/GeneralsGameCode-battle}"
	DIR=src/commanders-battle
	OUT_DIR=build/linux-server-x86_64
	rsync -a --delete --exclude='/build/' --exclude='.git' -e "$RSYNC_SSH" "$SRC/" "$HOST:$DIR/" || exit 1
	SHA="$(git -C "$SRC" rev-parse HEAD)"
	SHORT="$(git -C "$SRC" rev-parse --short=8 HEAD)"
	DATE="$(git -C "$SRC" log -1 --format=%cd --date=format:'%Y-%m-%d %H:%M:%S %z')"
	STAMP="$(git -C "$SRC" log -1 --format=%ct)"
	COUNT="$(git -C "$SRC" rev-list --count HEAD)"
	DIRTY=false; git -C "$SRC" diff --quiet HEAD || DIRTY=true
	# A build of uncommitted changes keeps the name of its commit with -dirty, never the name of the commit alone.
	BUILT="$SHORT"; [ "$DIRTY" = true ] && BUILT="$SHORT-dirty"
	"${SSH[@]}" "distrobox enter commanders-build -- bash -c 'set -o pipefail; export PATH=/usr/local/bin:/usr/bin:\$PATH; cd ~/$DIR && cmake -S linux-server -B $OUT_DIR -G Ninja -DSERVER_ARCH=x86_64 \
		-DSERVER_FRAME_POINTERS=OFF -DSERVER_MARCH=x86-64 -DDEPS_DIR=\$HOME/src/deps -DGIT_HEAD_SHA1=$SHA -DGIT_HEAD_SHORT_SHA1=$SHORT \
		\"-DGIT_COMMIT_DATE_ISO8601=$DATE\" -DGIT_COMMIT_TSTAMP=$STAMP -DGIT_REV_LIST_COUNT=$COUNT -DGIT_IS_DIRTY=$DIRTY > /dev/null \
		&& taskset -c ${CPUS_BUILD:-16-21} nice -n 10 ninja -j 6 -C $OUT_DIR commanders-server fake-clients | tail -3' \
		&& cp ~/$DIR/$OUT_DIR/commanders-server ~/$REMOTE/bin/server-$BUILT && cp ~/$DIR/$OUT_DIR/fake-clients ~/$REMOTE/bin/clients-$BUILT" || exit 1
	echo "built: SERVER=~/$REMOTE/bin/server-$BUILT CLIENTS=~/$REMOTE/bin/clients-$BUILT"
	[ "${1:-}" = build ] && exit 0
fi

STAMP="$(date +%Y%m%d-%H%M%S)"
NAME="${NAME:-$STAMP-${1:-8}x${2:-500}${TAG:+-$TAG}}"
VARS=""
for var in SERVER CLIENTS CPUS_SERVER CPUS_CLIENTS ATTACK EVERY FORWARD MIXED STARTS PORT WORKERS EXTRA PATCH MAP MAP_SIZE FORCE SEED LOGIC_FPS BOTS ATTACK_BOTS FACTIONS; do
	[ -n "${!var+set}" ] && VARS+="$var=$(printf %q "${!var}") "
done
"${SSH[@]}" "cd ~/$REMOTE && ${VARS}OUT=runs/$NAME tool/battle.sh $(printf '%q ' "$@")"
STATUS=$?
mkdir -p "$HERE/runs"
rsync -a -e "$RSYNC_SSH" "$HOST:$REMOTE/runs/$NAME" "$HERE/runs/" 2>/dev/null && echo "the run: $HERE/runs/$NAME"
exit $STATUS
