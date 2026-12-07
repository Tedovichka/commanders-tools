#!/usr/bin/env bash
# A live match (match16.cfg: Canyons 32, its seed, 16 against 16 with 31 hard computer players) on the
# game server alone, as fast as it goes: where the server's frame goes in such a game (the live server ran at 16 fps in it).
#   match16.sh <kit folder> <out folder> [frames, 13500] [server program, the kit's]
# DETERMINISTIC=0 (the default) searches paths in their time as the live node does; 1 makes runs repeat themselves.
# PERF=1 runs the server under perf in the distrobox commanders-build (as load-test's perf-server.sh, which may only sample
# a process of its own), its main thread's profile into <out>/perf-*.txt; without it the server runs under the guard of
# the Steam folder. Prints, every 10 s of game, the frames a second of the logic, the work of a frame and the parts of the
# slow frames that the server describes (scripts, AI, modules, ...), into <out>/summary.txt. On CPUS (18-21) under the
# bench lock.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
KIT="$(readlink -f "$1")"; OUT="$(mkdir -p "$2" && readlink -f "$2")"; FRAMES="${3:-13500}"
SERVER="$(readlink -f "${4:-$KIT/game/commanders-server}")"
CPUS="${CPUS:-18-21}"
[ -f "$KIT/custom-maps/Canyons 32/Canyons 32.map" ] || die "the kit has no Canyons 32"
rm -rf "$OUT/zh" "$OUT/data"
zh_view "$OUT/zh"
cp -r "$KIT/custom-maps/Canyons 32" "$OUT/zh/Maps/"
mkdir -p "$OUT/data"
port=$(python3 -I -c 'import socket; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
sed -e "s|^port=.*|port=$port|" -e "s|^statusFile=.*|statusFile=$OUT/server.status.json|" -e "s|^testFrames=.*|testFrames=$FRAMES|" \
	-e "s|^deterministic=.*|deterministic=${DETERMINISTIC:-0}|" "$HERE/match16.cfg" > "$OUT/server.cfg"
exec 9> "$HOME/commanders-host/bench/server/.lock"
flock 9
start=$(date +%s.%N)
if [ "${PERF:-0}" = 1 ]; then
	# perf may only sample a child of the box: the server starts there, pinned again to the cores, its data folder and
	# its current folder given as arguments (distrobox passes no environment).
	(distrobox enter commanders-build -- python3 -c '
import os, sys
server, data, cpus, dataDir, cwd = sys.argv[1:6]
os.environ["COMMANDERS_SERVER_DATA"] = dataDir
cores = set()
for part in cpus.split(","):
    low, _, high = part.partition("-")
    cores.update(range(int(low), int(high or low) + 1))
os.sched_setaffinity(0, cores)
os.chdir(cwd)
os.execvp("perf", ["perf", "record", "-e", "cpu-clock:u", "-F", "99", "--call-graph", "dwarf,8192", "--user-callchains", "-o", data,
                   "--", server] + sys.argv[6:])
' "$SERVER" "$OUT/perf.data" "$CPUS" "$OUT/data" "$OUT/zh" -setCwd "$OUT/zh" -mod "$KIT/game/patch" -authoritativeServer "$OUT/server.cfg") \
		> "$OUT/stdout.txt" 2>&1 || echo "exit $?" >> "$OUT/stdout.txt"
	distrobox enter commanders-build -- sh -c "perf buildid-cache --add '$SERVER.debug' 2>/dev/null; \
		perf report -i '$OUT/perf.data' --stdio --no-children --sort comm,symbol -g none --percent-limit 0.3 > '$OUT/perf-self.txt' 2>&1; \
		perf report -i '$OUT/perf.data' --stdio --children --sort symbol -g none --percent-limit 1 > '$OUT/perf-children.txt' 2>&1; \
		perf report -i '$OUT/perf.data' --stdio --children --sort symbol -g caller,2,callee --percent-limit 4 > '$OUT/perf-callers.txt' 2>&1"
else
	(cd "$OUT/zh" && guard env COMMANDERS_SERVER_DATA="$OUT/data" nice -n "$NICE" taskset -c "$CPUS" "$SERVER" \
		-setCwd "$OUT/zh" -mod "$KIT/game/patch" -authoritativeServer "$OUT/server.cfg") > "$OUT/stdout.txt" 2>&1 || echo "exit $?" >> "$OUT/stdout.txt"
fi
echo "wall $(python3 -c "import time; print(round(time.time() - $start, 1))") s" >> "$OUT/stdout.txt"
python3 -I - "$OUT/server.cfg.log" "$FRAMES" "${DETERMINISTIC:-0}" "${PERF:-0}" <<'PY' | tee "$OUT/summary.txt"
import re, sys
log, frames, det, perf = sys.argv[1:5]
print(f"match16: Canyons 32, 16 against 16, {frames} frames, deterministic={det}, perf={perf}")
parts = ["scripts", "terrain", "commands", "modules", "ai", "production", "partition", "destroy", "end"]
window = []
last = None
for line in open(log, errors="replace"):
    m = re.match(r"\[\s*([0-9.]+)\] logic frame (\d+), .*?, (\d+) objects", line)
    if m:
        t, frame, objects = float(m[1]), int(m[2]), int(m[3])
        fps = (frame - last[1]) / (t - last[0]) if last and t > last[0] else 0.0
        if window:
            avg = {p: sum(w[p] for w in window) / len(window) for p in parts}
            logic = sum(w["logic"] for w in window) / len(window)
            split = ", ".join(f"{p} {avg[p]:.1f}" for p in parts if avg[p] >= 0.5)
            print(f"frame {frame:5d}: {fps:5.1f} logic fps, {objects} objects; slow frames {len(window)}: logic {logic:.1f} ms = {split}")
        else:
            print(f"frame {frame:5d}: {fps:5.1f} logic fps, {objects} objects")
        last = (t, frame)
        window = []
        continue
    m = re.search(r"slow frame \d+: logic ([0-9.]+) ms: (.*?);", line)
    if m:
        entry = {"logic": float(m[1])}
        for p in parts:
            pm = re.search(rf"\b{p} ([0-9.]+)", m[2])
            entry[p] = float(pm[1]) if pm else 0.0
        window.append(entry)
    m = re.search(r"frame work: average ([0-9.]+) ms", line)
    if m:
        print(f"           frame work {m[1]} ms on average")
PY
