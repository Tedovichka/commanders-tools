#!/usr/bin/env bash
# The world of the Windows client against a baseline (--native of the server tier): the deterministic game of 32
# computer players of det32.cfg, run on to WIN_AB_FRAMES (9000), past frame 7200, where a map for 32 players first has
# more pathfinding zones than 14 bits hold. Two Windows engines play it at once under Wine, as headless servers
# (-authoritativeServer: no window, no device):
# - the kit's: site/engine/<web>/windows/CommandersEngine.exe, or the build-all build of its server commit,
#   all/<commit>/windows/generalszh.exe of the build folder; WIN_AB_KIT_EXE names another exe in its place (a bisection);
# - the baseline's, WIN_AB_BASE: an exe, or a commit of build-all's builds; 3a284803 by default, unify/no-server
#   (commanders/main without the server branch, which brings the server's logic work into the client).
# They must have the same CRCs and views every 300 frames to the end: the logic of the Windows desktop client (and of the
# native client's engine) plays the same world as before the server branch. The notes say how the kit's Linux server
# compares, from its det32 baseline (to frame 6000).
# Since 74e81069 (kit v187) a server finds paths fast, sends a group to a square of spots and keeps the verdicts of the
# lines of a path by default, which the client's own logic never does: a kit engine that knows these keys plays with
# pathSearch=classic, groupSpots=point and pathFollow=exact, the logic of the client (the baseline engine would refuse
# the keys), and the Linux server's det32 baseline, which plays the server's defaults, is not compared then.
#   det32-wine.sh <kit folder> <out folder>
# Functional, on CPUS at nice NICE, under guard; Proton's Wine in a prefix of the suite (a copy of Zero Hour's Proton
# prefix, made once): nothing of Steam is written.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
KIT="$(readlink -f "$1")"; OUT="$(mkdir -p "$2" && readlink -f "$2")"
T0=$(date +%s.%N)
eval "$(kit_info "$KIT")"
FRAMES="${WIN_AB_FRAMES:-9000}"
WINE="${WINE:-$HOME/.local/share/Steam/steamapps/common/Proton - Experimental/files/bin/wine}"
WINESERVER="$(dirname "$WINE")/wineserver"
ZH_PREFIX="${ZH_PREFIX:-$(readlink -f "$ZH/../../compatdata/2732960/pfx")}"
PREFIX="$LT/test-wine/pfx"
seconds() { python3 -c "import time; print(round(time.time() - $T0, 1))"; }
skip() { python3 -I "$HERE/../lib/result.py" "$OUT" det32-wine 0 "$(seconds)" --skip "$1"; exit 0; }

# The two engines.
KIT_EXE="${WIN_AB_KIT_EXE:-$KIT/site/engine/$web/windows/CommandersEngine.exe}"
[ -f "$KIT_EXE" ] || KIT_EXE="$HOME/buildroot/all/${server:0:8}/windows/generalszh.exe"
BASE="${WIN_AB_BASE:-3a284803}"
case "$BASE" in
	*.exe) BASE_EXE="$BASE" ;;
	*) BASE_EXE="$HOME/buildroot/all/$BASE/windows/generalszh.exe" ;;
esac
[ -f "$KIT_EXE" ] || skip "no Windows engine of the kit: no site/engine/$web/windows in it and no build-all build of ${server:0:8} (tools/build-all/build-all.sh ${server:0:8} windows)"
[ -f "$BASE_EXE" ] || skip "no baseline engine $BASE_EXE (WIN_AB_BASE: an exe or a commit of build-all's builds)"
[ -x "$WINE" ] || skip "no Wine of Proton at $WINE"
cmp -s "$KIT_EXE" "$BASE_EXE" && skip "the kit's engine is the baseline's own exe: nothing to compare"

# The prefix of the suite, made once from Zero Hour's (read only there).
mkdir -p "$LT/test-wine"
(
	flock 8
	if [ ! -f "$PREFIX/.made" ]; then
		rm -rf "$PREFIX.new" && cp -a "$ZH_PREFIX" "$PREFIX.new" && rm -rf "$PREFIX" && mv "$PREFIX.new" "$PREFIX" && touch "$PREFIX/.made"
	fi
) 8> "$LT/test-wine/.lock"
[ -f "$PREFIX/.made" ] || skip "no Wine prefix: $ZH_PREFIX could not be copied"

rm -rf "$OUT/zh"
zh_view "$OUT/zh"
cp -r "$KIT/custom-maps/Destruction Station 32" "$OUT/zh/Maps/"
win() { printf 'Z:%s' "${1//\//\\}"; }
free_udp() { python3 -I -c 'import socket; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'; }
cp "$KIT_EXE" "$OUT/kit.exe"
cp "$BASE_EXE" "$OUT/base.exe"
# The logic of the client in an engine whose server has other defaults (see above): each engine that knows the keys plays
# with them, the baseline too, so that a baseline of after 74e81069 (WIN_AB_BASE of the live kit's commit) compares the
# clients' logic; the baseline of before knows none. Given to the kit alone, two builds of one commit differed (10 Nov).
modes_of() { grep -q -a "pathFollow" "$1" && printf '%s\n' 'pathSearch=classic' 'groupSpots=point' 'pathFollow=exact'; }
CLIENT_MODES="$(modes_of "$OUT/kit.exe" || true)"

game() {
	local name="$1" exe="$OUT/$1.exe" run="$OUT/$1" start
	mkdir -p "$run/data"
	sed -e "s|^port=.*|port=$(free_udp)|" -e "s|^statusFile=.*|statusFile=$run/server.status.json|" -e "s|^testFrames=.*|testFrames=$FRAMES|" \
		"$HERE/det32.cfg" > "$run/server.cfg"
	modes_of "$exe" >> "$run/server.cfg" || true
	start=$(date +%s.%N)
	# No display: the engine as a server opens no window, and Wine shows nothing on the desktop.
	(cd "$OUT/zh" && guard env -u DISPLAY -u WAYLAND_DISPLAY WINEPREFIX="$PREFIX" WINEDEBUG=-all \
		nice -n "$NICE" taskset -c "$CPUS" "$WINE" "$exe" -setCwd "$(win "$OUT/zh")" -mod "$(win "$KIT/game/patch")" \
		-userDataDir "$(win "$run/data")" -authoritativeServer "$run/server.cfg") > "$run/stdout.txt" 2>&1 || echo "exit $?" >> "$run/stdout.txt"
	echo "wall $(python3 -c "import time; print(round(time.time() - $start, 1))") s" >> "$run/stdout.txt"
	grep -oE '(crc|views) of logic frame [0-9]+: [0-9a-f]+' "$run/server.cfg.log" > "$run/crcs.txt" 2>/dev/null || true
	grep -o 'the data of the game have the checksum [0-9A-Fa-f]*' "$run/server.cfg.log" 2>/dev/null | head -1 | awk '{print $NF}' > "$run/checksum.txt"
	head -1 "$run/server.cfg.log" 2>/dev/null | sed 's/^\[[^]]*\] //' > "$run/build.txt"
}
game kit &
game base &
wait
WINEPREFIX="$PREFIX" "$WINESERVER" -k 2>/dev/null

F=()
N=()
WANT=$(( FRAMES / 300 + 1 ))
for r in kit base; do
	frames=$(grep -c '^crc of logic frame' "$OUT/$r/crcs.txt")
	last=$(grep '^crc of logic frame' "$OUT/$r/crcs.txt" | tail -1)
	N+=("$r: $(cat "$OUT/$r/build.txt"), data $(cat "$OUT/$r/checksum.txt"), $(tail -1 "$OUT/$r/stdout.txt"), $frames CRCs, last: $last")
	[ "$frames" -eq "$WANT" ] && [[ "$last" == "crc of logic frame $FRAMES:"* ]] \
		|| F+=("$r ended with $frames CRCs of $WANT, the last \"$last\": $(grep -v '^wall' "$OUT/$r/stdout.txt" | tail -2 | tr '\n' ' ' | cut -c1-200)")
done
[ "$(cat "$OUT/kit/checksum.txt")" = "$(cat "$OUT/base/checksum.txt")" ] || F+=("the data checksums differ: kit $(cat "$OUT/kit/checksum.txt"), baseline $(cat "$OUT/base/checksum.txt")")
# The world CRCs; the views too when both engines log them (an engine before the server branch logs none).
cmp_lines() { grep "^$1 " "$OUT/kit/crcs.txt" > "$OUT/kit-$1.txt"; grep "^$1 " "$OUT/base/crcs.txt" > "$OUT/base-$1.txt"; }
cmp_lines crc
if ! cmp -s "$OUT/kit-crc.txt" "$OUT/base-crc.txt"; then
	F+=("the Windows engine of the kit plays another world than the baseline's, from $(diff "$OUT/base-crc.txt" "$OUT/kit-crc.txt" | grep '^>' | head -1 | sed 's/^> //'), the baseline's $(diff "$OUT/base-crc.txt" "$OUT/kit-crc.txt" | grep '^<' | head -1 | sed 's/^< //')")
fi
cmp_lines views
if [ -s "$OUT/kit-views.txt" ] && [ -s "$OUT/base-views.txt" ]; then
	cmp -s "$OUT/kit-views.txt" "$OUT/base-views.txt" || F+=("the views differ: $(diff "$OUT/base-views.txt" "$OUT/kit-views.txt" | grep '^[<>]' | head -2 | tr '\n' ' ')")
else
	N+=("views compared: no, logged by $([ -s "$OUT/kit-views.txt" ] && echo the kit || echo neither)$([ -s "$OUT/base-views.txt" ] && echo ' and the baseline')")
fi
rm -f "$OUT"/kit-*.txt "$OUT"/base-*.txt
# How the Linux server of the kit compares, from its det32 baseline (frames 0-6000): the world CRCs; the views apart.
LINUX="$BASELINES/det32/${server:0:8}-$(cat "$OUT/kit/checksum.txt").txt"
if [ -n "$CLIENT_MODES" ]; then
	N+=("the kit's engine played with pathSearch=classic, groupSpots=point, pathFollow=exact, the logic of the client; the Linux server's det32 baseline plays the server's defaults: not compared")
elif [ -f "$LINUX" ]; then
	grep '^crc ' "$LINUX" > "$OUT/linux-crc.txt"
	grep '^crc ' "$OUT/kit/crcs.txt" | head -n "$(wc -l < "$OUT/linux-crc.txt")" > "$OUT/kit-crc6000.txt"
	if cmp -s "$OUT/linux-crc.txt" "$OUT/kit-crc6000.txt"; then
		N+=("to frame 6000 the same world CRCs as the Linux server's baseline $(basename "$LINUX")")
	else
		N+=("to frame 6000 not the world CRCs of the Linux server's baseline $(basename "$LINUX"): $(diff "$OUT/linux-crc.txt" "$OUT/kit-crc6000.txt" | grep '^[<>]' | head -2 | tr '\n' ' ')")
	fi
	grep -q '^views ' "$LINUX" && N+=("the views hash of the Windows engine is $(cmp -s <(grep '^views ' "$LINUX") <(grep '^views ' "$OUT/kit/crcs.txt" | head -n "$(grep -c '^views ' "$LINUX")") && echo 'the same as' || echo 'not that of') the Linux server")
	rm -f "$OUT/linux-crc.txt" "$OUT/kit-crc6000.txt"
else
	N+=("no det32 baseline of the Linux server ${server:0:8} to compare with (suite.sh server writes it)")
fi
N+=("kit engine $KIT_EXE, baseline $BASE_EXE, $FRAMES frames")
cp "$OUT/kit/crcs.txt" "$OUT/crcs.txt" 2>/dev/null
rm -rf "$OUT/zh" "$OUT/kit.exe" "$OUT/base.exe"
ARGS=()
for f in "${F[@]}"; do ARGS+=(--finding "$f"); done
for n in "${N[@]}"; do ARGS+=(--note "$n"); done
python3 -I "$HERE/../lib/result.py" "$OUT" det32-wine 0 "$(seconds)" "${ARGS[@]}"
