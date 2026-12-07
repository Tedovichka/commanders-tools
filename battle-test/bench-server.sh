#!/usr/bin/env bash
# bench-server: the benchmark of the game server and its network, which every session uses for numbers of the
# server, the logic and the network. It runs on the build host (bench.sh there: the fixed inputs), never on the editing machine.
#   ./bench-server.sh [run] [commit, HEAD]     builds the server and test clients of the commit in SRC if not built yet,
#                                              runs the benchmark, prints the report and adds its row to results.csv
#   ./bench-server.sh compare <A> <B>          two runs side by side, by commit (its newest run) or run name
#   ./bench-server.sh list                     the rows of results.csv
# SRC is the worktree of the commit, GeneralsGameCode-battle of the work folder by default. The commit needs the hooks of the
# battle test (scenario parts per slot, frameTimes=, fake-clients --frames-per-second): test/battle, or a branch that
# has it merged. BASE labels the commit of the game it measures, by default the newest commit of feature/linux-server
# in it. CPUS_SERVER, CPUS_CLIENTS, LOGIC_FPS and SERVER_KEYS go on to bench.sh. SERVER_KEYS="movement=modern;..." adds
# lines to server.cfg, to measure an option of the server on the same commit: the keys go into the run's name, its
# bench.meta and the server_keys column of results.csv. Results: ~/commanders-host/bench/server on the build host.
set -euo pipefail
BATTLE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HOME/work/tools/buildhost/common.sh"   # Its HERE is its own folder
TOOL=commanders-host/battle/tool
BENCH=commanders-host/bench/server
ACTION=run
case "${1:-}" in run|compare|list) ACTION="$1"; shift ;; esac

install_tool() {
	tar --no-xattrs -C "$BATTLE" -cf - battle.sh bench.sh bench-report.py bench-compare.py report.py compare.py gen-armies.py README.md \
		| "${SSH[@]}" "mkdir -p $TOOL $BENCH && tar -xf - -C $TOOL && chmod +x $TOOL/*.sh"
}

case "$ACTION" in
	list)
		"${SSH[@]}" "column -s, -t < $BENCH/results.csv | cut -c1-220"
		;;
	compare)
		install_tool
		"${SSH[@]}" "python3 -I $TOOL/bench-compare.py $BENCH/results.csv $(printf '%q ' "$1" "$2")"
		;;
	run)
		SRC="${SRC:-$HOME/work/GeneralsGameCode-battle}"
		SHORT="$(git -C "$SRC" rev-parse --short=8 "${1:-HEAD}^{commit}")"
		PROTOCOL="$(git -C "$SRC" show "$SHORT:Core/Libraries/Source/NetAuthority/Protocol.h" | sed -n 's/.*PROTOCOL_VERSION = \([0-9]*\);.*/\1/p' | head -1)"
		BASE="${BASE:-$(git -C "$SRC" rev-parse --short=8 "$(git -C "$SRC" merge-base "$SHORT" feature/linux-server)")}"
		install_remote
		install_tool
		if ! "${SSH[@]}" "test -x $BENCH/bin/$SHORT/commanders-server && test -x $BENCH/bin/$SHORT/fake-clients"; then
			echo "building $SHORT"
			sync_tree "$SRC" "$SHORT" buildroot/game/bench
			remote build-server.sh buildroot/game/bench commanders-server fake-clients | tail -1
			"${SSH[@]}" "mkdir -p $BENCH/bin/$SHORT && cp buildroot/game/bench/build/linux-server-x86_64/commanders-server \
				buildroot/game/bench/build/linux-server-x86_64/fake-clients $BENCH/bin/$SHORT/"
		fi
		VARS=""
		for var in CPUS_SERVER CPUS_CLIENTS LOGIC_FPS SERVER_KEYS FORCE; do
			[ -n "${!var+set}" ] && VARS+="$var=$(printf %q "${!var}") "
		done
		"${SSH[@]}" "${VARS}$TOOL/bench.sh $SHORT $BASE $PROTOCOL"
		;;
esac
