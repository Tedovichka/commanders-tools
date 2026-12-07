#!/usr/bin/env bash
# The recording of the BENCHMARK of the settings for the protocol of an engine commit, made on the build host from the editing
# machine (it runs a game server and 8 test clients there for about 3 minutes):
#   benchmark/record-benchmark.sh <commit> [engine tree, <work>/GeneralsGameCode-unify]
# The game server and the test clients of the commit, as tools/build-all built them there (all/<commit>/server of the build folder;
# build-all.sh <commit> server first), play the melee of record-melee.sh: 8 armies of 200 units in a ring around the
# middle of Destruction Station, 300 more each from 1300 out, seed 1386894552, deterministic, over the Community Patch of
# the kits (inputs/community-patch/current, the archives that a kit's game servers load). make-benchmark.py makes of
# seconds 2 to 120 of that game, with the camera of camera-melee.txt, bench-gfx-p<protocol>-v2.bin in
# ~/commanders-kits/inputs/benchmark, where make-kit.sh takes the recordings of its kit's protocol. A recording of that
# protocol there stays unless REPLACE=1 (the old one is kept as .bin.old). Not while the live site has games (FORCE=1
# runs anyway). The run's files: ~/commanders-host/bench/record/<date>-p<protocol>-<commit> there. Another
# protocol, or another patch (other data of the game), needs a recording of its own. DRY=1 prints what would run there.
set -euo pipefail
TOOLS="$(cd "$(dirname "$0")/.." && pwd -P)"
[ $# -ge 1 ] || { sed -n 2,4p "$0" >&2; exit 2; }
TREE="${2:-$HOME/work/GeneralsGameCode-unify}"
SHA="$(git -C "$TREE" rev-parse "$1^{commit}")"
COMMIT="${SHA:0:8}"
PROTOCOL="$(git -C "$TREE" show "$SHA:Core/Libraries/Source/NetAuthority/Protocol.h" | sed -n 's/.*PROTOCOL_VERSION = \([0-9]*\);.*/\1/p' | head -1)"
[ -n "$PROTOCOL" ] || { echo "no PROTOCOL_VERSION in Protocol.h of $COMMIT" >&2; exit 1; }
echo "the recording of the benchmark for protocol $PROTOCOL, from the game server of $COMMIT"

# What runs there: the tools of the recording beside each other in TOOL, as record-melee.sh wants them, then the run.
REMOTE='set -euo pipefail
COMMIT="$1"; PROTOCOL="$2"; REPLACE="$3"; FORCE="$4"
NAME="bench-gfx-p$PROTOCOL-v2"
LT="$HOME/commanders-host"
TOOL="$LT/bench/record/tool"
BIN="$HOME/buildroot/all/$COMMIT/server"
INPUTS="$HOME/commanders-kits/inputs"
DEST="$INPUTS/benchmark/$NAME.bin"
for f in commanders-server fake-clients; do
	[ -x "$BIN/$f" ] || { echo "no $BIN/$f: build-all.sh $COMMIT server first" >&2; exit 1; }
done
if [ -f "$DEST" ] && [ "$REPLACE" != 1 ]; then
	echo "$DEST is there already (REPLACE=1 makes it again)" >&2
	exit 1
fi
if [ "$FORCE" != 1 ]; then
	games="$(curl -s -m 10 https://play.commanders-online.net/api/status | python3 -c "import json, sys; print(json.load(sys.stdin)[\"games\"])" 2>/dev/null || echo "?")"
	[ "$games" = 0 ] || { echo "the live site has games ($games): not now (FORCE=1 runs anyway)" >&2; exit 3; }
fi
RUN="$LT/bench/record/$(date +%Y%m%d-%H%M%S)-p$PROTOCOL-$COMMIT"
mkdir -p "$RUN/patch"
# The patch as the game servers of a kit load it (make-kit.sh): every archive, those of the languages in English only;
# links, which the server lists and opens as the files (StdLocalFileSystem), so nothing is copied onto the home disk.
for big in "$INPUTS/community-patch/current"/*.big; do
	case "$big" in
		*CoreAudio[A-Z]*|*CoreLang[A-Z]*) case "$big" in *English.big) ln -s "$big" "$RUN/patch/" ;; esac ;;
		*) ln -s "$big" "$RUN/patch/" ;;
	esac
done
ls "$RUN/patch"/*.big > /dev/null
echo "the run: $RUN"
# FORCE=1 also lets battle.sh run while a Steam game runs (an idle Steam app does not count).
FORCE="$FORCE" PATCH="$RUN/patch" "$TOOL/record-melee.sh" "$BIN" "$RUN" 200 2 118 300
python3 -I "$TOOL/make-benchmark.py" "$RUN/server.cfg" "$RUN/broadcast.raw" "$TOOL/camera-melee.txt" "$RUN/$NAME.bin" \
	--name "$NAME" --protocol "$PROTOCOL"
rm -r "$RUN/patch"
mkdir -p "$INPUTS/benchmark"
[ -f "$DEST" ] && mv "$DEST" "$DEST.old"
cp "$RUN/$NAME.bin" "$DEST"
echo "$DEST: $(du -h "$DEST" | cut -f1), md5 $(md5sum "$DEST" | cut -c1-12); the next kit of protocol $PROTOCOL takes it"'

ARGS="$(printf '%q ' "$COMMIT" "$PROTOCOL" "${REPLACE:-0}" "${FORCE:-0}")"
if [ "${DRY:-0}" = 1 ]; then
	echo "there: bash -s -- $ARGS"
	printf '%s\n' "$REMOTE"
	exit 0
fi
. "$TOOLS/buildhost/common.sh"
TOOL=commanders-host/bench/record/tool
tar --no-xattrs -C "$TOOLS" -cf - benchmark/record-melee.sh benchmark/make-benchmark.py benchmark/camera-melee.txt benchmark/map-survey.py \
	battle-test/battle.sh battle-test/gen-armies.py battle-test/report.py \
	| "${SSH[@]}" "mkdir -p $TOOL && tar -xf - -C $TOOL --strip-components=1 && chmod +x $TOOL/*.sh"
printf '%s\n' "$REMOTE" | "${SSH[@]}" "bash -s -- $ARGS"
