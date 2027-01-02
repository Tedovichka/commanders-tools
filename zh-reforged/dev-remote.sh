#!/usr/bin/env bash
# The part of dev.sh on the build host (see there). dev.sh installs it into <test work folder>/zhr/dev.
#   dev-remote.sh build <name> [web] [server]     the builds of the synced tree
#   dev-remote.sh kit <name> <mod folder>         a kit for the stands: the base kit with this engine, server and mod
#   dev-remote.sh shot <name> <label> <army...>   a stand of that kit, the pictures of talents-check.sh, the stand away
set -uo pipefail
. "$HOME/commanders-host/test/lib/common.sh"
WHAT="$1"; NAME="${2:?}"; shift 2
TREE="$HOME/buildroot/zhr/$NAME"
DEV="$LT/zhr/dev"
KITNAME="commanders-online-server-dev-zhr-$NAME"
T="$HOME/work/toolchain"
CORES="${DEV_CORES:-0-15,22-27}"; JOBS="${DEV_JOBS:-20}"
# While the stand of the client measures (client/lab), on cores 0-15, a build stays off them.
! pgrep -f "run[.]mjs .*tour=" > /dev/null || { CORES="${DEV_CORES:-16-25}"; JOBS="${DEV_JOBS:-10}"; }

errors() { grep -aE 'error|undefined|FAILED|fatal' "$1" | grep -av 'ninja: build stopped' | cut -c1-300 | head -"${ERRORS:-50}"; }

case "$WHAT" in
build)
	[ $# -gt 0 ] || set -- web server
	. "$TREE/.source"
	pids=(); names=()
	for target in "$@"; do
		log="$TREE/build-$target.log"
		case "$target" in
		web)
			printf 'sha1=%s\nshort=%s\ndate=%s\ntimestamp=%s\nauthor=\ntag=\nrevision=%s\nbranch=%s\ndirty=false\n' \
				"$SOURCE_SHA" "$SOURCE_SHORT" "$SOURCE_DATE" "$SOURCE_STAMP" "$SOURCE_COUNT" "$SOURCE_BRANCH" > "$TREE/.build-info"
			distrobox enter commanders-webbuild -- bash -c "export PATH=/usr/local/bin:/usr/bin:\$PATH; cd '$TREE' && \
				DEPS_DIR='$T/deps-web' WEB_BUILD=build/web-mt WEB_CMAKE_ARGS=-DWEB_THREADS=ON nice -n 15 taskset -c '$CORES' web/build.sh -k 0 -j $JOBS" > "$log" 2>&1 < /dev/null & ;;
		server)
			distrobox enter commanders-build -- bash -c "export PATH=/usr/local/bin:/usr/bin:\$PATH; cd '$TREE' && cmake -S linux-server -B build/linux-server-x86_64 -G Ninja \
				-DSERVER_ARCH=x86_64 -DSERVER_FRAME_POINTERS=OFF -DSERVER_MARCH=x86-64 -DDEPS_DIR=\$HOME/src/deps \
				-DGIT_HEAD_SHA1=$SOURCE_SHA -DGIT_HEAD_SHORT_SHA1=$SOURCE_SHORT > /dev/null && nice -n 15 taskset -c '$CORES' ninja -k 0 -C build/linux-server-x86_64 -j $JOBS commanders-server" > "$log" 2>&1 < /dev/null & ;;
		*) echo "no target $target"; exit 2 ;;
		esac
		pids+=($!); names+=("$target")
	done
	bad=0
	for i in "${!pids[@]}"; do
		if wait "${pids[$i]}"; then echo "${names[$i]}: ok, $SECONDS s"; else echo "${names[$i]}: FAILED, $SECONDS s"; errors "$TREE/build-${names[$i]}.log"; bad=1; fi
	done
	exit $bad ;;
kit)
	MOD="$(readlink -f "$1")"
	BASE="$(kit_dir "$(kit_path "${BASE_KIT:-v387}")")"
	SERVER="$TREE/build/linux-server-x86_64/commanders-server"
	WEB="$TREE/build/web-mt/page"
	K="${KIT_CACHE:?}/${KITNAME:?}"
	OUT="$(mktemp -d "$LT/zhr-check.XXXXXX")"
	trap 'rm -rf "${OUT:?}"' EXIT
	# The data checked by the server; its log has the checksum that the lobby compares.
	KEEP="$OUT/game.log" bash "$DEV/check.sh" "$MOD" "$TREE" 0 > "$OUT/check.txt" 2>&1
	grep -aE '^ *[0-9]+ INI check: ' "$OUT/check.txt" | grep -avE ': (done|FILE) ' | head -"${ERRORS:-40}"
	KEEP="$OUT/game.log" bash "$DEV/check.sh" "$MOD" "$TREE" 30 > "$OUT/game.txt" 2>&1
	SUM="$(grep -ahoiE 'checksum[^0-9A-F]{1,12}[0-9A-F]{8}\b' "$OUT/game.log" "$OUT/game.txt" 2>/dev/null | grep -oE '[0-9A-F]{8}$' | head -1)"
	[ -n "$SUM" ] || { echo "no checksum of the data:"; tail -15 "$OUT/check.txt" "$OUT/game.txt"; exit 1; }
	# Hard links of the base kit; what is of this build is written as a file of its own (--remove-destination), never into a link.
	rm -rf "${KIT_CACHE:?}/${KITNAME:?}" && cp -al "$BASE" "$K"
	E="$(ls -d "$K"/site/engine/* | head -1)"
	cp --remove-destination "$SERVER" "$K/game/commanders-server"
	for f in index.html main.js engine-worker.js commanders-mt.js commanders-mt.wasm; do cp --remove-destination "$WEB/$f" "$E/$f" || exit 1; done
	# Only the engine with threads is of this build: without the other one, a page that falls back to it fails and says so.
	rm -f "${E:?}/files.json" "${E:?}/commanders.js" "${E:?}/commanders.wasm"
	G="$K/game/mods/zh-reforged"; S="$K/site/mods/zh-reforged"
	rm -rf "${K:?}/game/mods/zh-reforged" "${K:?}/site/mods/zh-reforged"; mkdir -p "$G" "$S/dev"
	cp "$MOD"/*.big "$MOD/mod.ini" "$G/"
	python3 -I - "$BASE/game/mods/zh-reforged/mod.json" "$G" "$SUM" <<'PY' || exit 1
import hashlib, json, os, sys
base, folder, checksum = sys.argv[1:]
m = json.load(open(base))
def hashes(path):
    whole, pieces = hashlib.sha256(), hashlib.sha256()
    with open(path, "rb") as f:
        while piece := f.read(16 << 20):
            whole.update(piece)
            pieces.update(hashlib.sha256(piece).digest())
    return whole.hexdigest(), pieces.hexdigest()
m["archives"] = []
for name in sorted(n for n in os.listdir(folder) if n.lower().endswith(".big")):
    p = os.path.join(folder, name)
    sha, piece = hashes(p)
    m["archives"].append({"name": name, "size": os.path.getsize(p), "sha256": sha, "hash": piece})
m["version"], m["dataChecksum"], m["size"] = "dev", checksum, sum(a["size"] for a in m["archives"])
json.dump(m, open(os.path.join(folder, "mod.json"), "w"), indent=2)
PY
	python3 -I "$DEV/make-mod-index.py" "$G" zh-reforged dev "$S" > /dev/null || exit 1
	cp "$G/mod.json" "$G/mod.ini" "$S/dev/"
	python3 -I -c 'import json, sys
i = json.load(open(sys.argv[1]))
for key in ("archives", "files"):
    for a in i.get(key, []):
        a["url"] = a["url"][len(i["version"]) + 1:]
json.dump(i, open(sys.argv[2], "w"), indent=2)' "$S/index.json" "$S/dev/index.json" || exit 1
	echo "kit $NAME: data $SUM" ;;
shot)
	LABEL="${1:?}"; shift
	[ $# -gt 0 ] || set -- USA
	export STANDS_DIR="$DEV/stands" TIME_SCALE=1 MAX_GAMES=4 NICE=5
	mkdir -p "$DEV/kits" "$STANDS_DIR"; : > "$DEV/kits/$KITNAME.tar.xz"
	RESULT="${DEV:?}/out/${NAME:?}/${LABEL:?}"
	rm -rf "${DEV:?}/out/${NAME:?}/${LABEL:?}"; mkdir -p "$RESULT"
	S="$("$SUITE/stand.sh" up "zhr-$NAME-$LABEL" auto "$DEV/kits/$KITNAME.tar.xz" 2> "$RESULT/stand.log" | tail -1)"
	[ -f "$S/stand.json" ] || { cat "$RESULT/stand.log"; exit 1; }
	URL="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["url"])' "$S/stand.json")"
	mkdir -p "$S/data/matches"
	# One match of pictures at a time, whichever worktree asks for it: they draw on the machine's one GPU.
	exec 7> "$DEV/shot.lock"; flock -w 1800 7 || { echo "the lock of the pictures was held for 30 minutes"; exit 4; }
	NEXT_FILE="$S/data/matches/next-game-scenario.txt" LOBBY="$URL" bash "$SUITE/coord/talents-check.sh" "$RESULT" "$@" 7>&-; rc=$?
	flock -u 7
	# The logs of the games, not their settings, which hold the players' tokens.
	find "$S/data/matches" -name 'server.cfg.log' -exec sh -c 'cp "$1" "$2/$(basename "$(dirname "$1")").server.log"' _ {} "$RESULT" \;
	"$SUITE/stand.sh" down "$S" --purge 2>> "$RESULT/stand.log"
	exit $rc ;;
*) sed -n 2,6p "$0"; exit 2 ;;
esac
