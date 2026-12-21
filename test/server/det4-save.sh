#!/usr/bin/env bash
# The saved games of the server (ServerSaves.h of the engine): a game saved and loaded goes on with the same logic as if it
# had never stopped. det4's game (det4.cfg), four runs of the kit's server:
# - a: the game without saves;
# - b: the same game with a save at logic frame 3000 (saveAtFrame) and the autosave every 30 s of the game: its CRCs and
#   views must be those of a, every 300 frames to frame 6000 (a save does not change the game);
# - c: the game loaded from b's save of frame 3000, to frame 6000;
# - d: the game loaded from b's last autosave, to frame 6000;
# c and d: the CRC of the world right after the load must be a's CRC of that frame, and every CRC and view after it a's.
# e and f: a with the CRC of every object and of the parts of the world at frame 3000 and 5400 (crcObjectsFrame), which c and
# d give for their loads: the notes name the objects and the parts that differ, and where the data of the CRCs first differ.
# A test game waits for the save before the next, so its saves are of the frames asked: 3000, and every 900 frames.
# All four without the tracks of motion (motionTracks=0): a loaded game starts new tracks, which changes the views but not
# the world; without them the views are the world as each player knows it, the ghosts of the save included.
#   det4-save.sh <kit folder> <out folder>
# Functional, on CPUS at nice NICE; the server reads the game through a view (lib/common.sh zh_view) with the map of the
# kit in its Maps, under the guard that mounts the Steam folder read only.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
KIT="$(readlink -f "$1")"; OUT="$(mkdir -p "$2" && readlink -f "$2")"
T0=$(date +%s.%N)
eval "$(kit_info "$KIT")"
rm -rf "$OUT/zh" "$OUT"/a "$OUT"/b "$OUT"/c "$OUT"/d "$OUT"/e "$OUT"/f
zh_view "$OUT/zh"
cp -r "$KIT/custom-maps/Destruction Station 32" "$OUT/zh/Maps/"
free_udp() { python3 -I -c 'import socket; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'; }

# game <run> <extra config lines...>
game() {
	local run="$OUT/$1" start
	shift
	mkdir -p "$run/data"
	sed -e "s|^port=.*|port=$(free_udp)|" -e "s|^statusFile=.*|statusFile=$run/server.status.json|" "$HERE/det4.cfg" > "$run/server.cfg"
	printf '%s\n' "$@" >> "$run/server.cfg"
	start=$(date +%s.%N)
	(cd "$OUT/zh" && guard env COMMANDERS_SERVER_DATA="$run/data" nice -n "$NICE" taskset -c "$CPUS" "$KIT/game/commanders-server" \
		-setCwd "$OUT/zh" -mod "$KIT/game/patch" -authoritativeServer "$run/server.cfg") > "$run/stdout.txt" 2>&1 || echo "exit $?" >> "$run/stdout.txt"
	echo "wall $(python3 -c "import time; print(round(time.time() - $start, 1))") s" >> "$run/stdout.txt"
	grep -oE '(crc|views) of logic frame [0-9]+: [0-9a-f]+' "$run/server.cfg.log" > "$run/crcs-all.txt" 2>/dev/null || true
	# every 300 frames, as det4 has them; crcEvery=30 of e, f, c and d gives the frames between too
	awk '{ n = $5; sub(":", "", n); if (n % 300 == 0) print }' "$run/crcs-all.txt" > "$run/crcs.txt"
}

game a "autosaveSeconds=0" "motionTracks=0" &
game b "saveAtFrame=3000" "autosaveSeconds=30" "motionTracks=0" &
game e "autosaveSeconds=0" "motionTracks=0" "crcObjectsFrame=3000" "crcEvery=30" "crcTraceFrom=3000" "crcTraceFrames=30" &
game f "autosaveSeconds=0" "motionTracks=0" "crcObjectsFrame=5400" "crcEvery=30" "crcTraceFrom=5400" "crcTraceFrames=30" &
wait
F=()
N=()
for r in a b; do
	frames=$(grep -c '^crc of logic frame' "$OUT/$r/crcs.txt")
	last=$(grep '^crc of logic frame' "$OUT/$r/crcs.txt" | tail -1)
	N+=("run $r: $(tail -1 "$OUT/$r/stdout.txt"), $frames CRCs, last: $last")
	[ "$frames" -eq 21 ] && [[ "$last" == "crc of logic frame 6000:"* ]] || F+=("run $r ended with $frames CRCs, the last \"$last\": $(grep -v '^wall' "$OUT/$r/stdout.txt" | tail -2 | tr '\n' ' ')")
done
cmp -s "$OUT/a/crcs.txt" "$OUT/b/crcs.txt" || F+=("the saves changed the game: $(diff "$OUT/a/crcs.txt" "$OUT/b/crcs.txt" | grep '^[<>]' | head -2 | tr '\n' ' ')")
for r in e f; do
	cmp -s "$OUT/a/crcs.txt" "$OUT/$r/crcs.txt" && N+=("run $r: the CRCs and views of a") || N+=("run $r: the dump of the CRCs changed the game: $(diff "$OUT/a/crcs.txt" "$OUT/$r/crcs.txt" | grep '^[<>]' | head -1)")
done
while read -r line; do N+=("b: $line"); done < <(grep -oE '(saved the game of logic frame|the (auto|manual) save).*' "$OUT/b/server.cfg.log" | tail -4)

SAVE="$OUT/b/saves/save-3000.sav"
AUTO="$OUT/b/saves/autosave.sav"
[ -f "$SAVE" ] || F+=("run b wrote no save of frame 3000")
[ -f "$AUTO" ] || F+=("run b wrote no autosave")
[ -f "$SAVE" ] && game c "loadGame=$SAVE" "autosaveSeconds=0" "motionTracks=0" "crcObjectsFrame=3000" "crcEvery=30" "crcTraceFrom=3000" "crcTraceFrames=30" &
[ -f "$AUTO" ] && game d "loadGame=$AUTO" "autosaveSeconds=0" "motionTracks=0" "crcObjectsFrame=5400" "crcEvery=30" "crcTraceFrom=5400" "crcTraceFrames=30" &
wait

# compare <run>: the CRC of the load and every line after it against run a
compare() {
	local r="$1" loaded frame crc expected
	[ -f "$OUT/$r/server.cfg.log" ] || return
	loaded=$(grep -oE 'crc of the loaded game at logic frame [0-9]+: [0-9a-f]+' "$OUT/$r/server.cfg.log" | head -1)
	if [ -z "$loaded" ]; then
		F+=("run $r did not load: $(grep -E 'cannot|could not' "$OUT/$r/server.cfg.log" | head -2 | tr '\n' ' ') $(grep -v '^wall' "$OUT/$r/stdout.txt" | tail -2 | tr '\n' ' ')")
		return
	fi
	frame=$(echo "$loaded" | sed -E 's/.*frame ([0-9]+):.*/\1/')
	crc=$(echo "$loaded" | awk '{print $NF}')
	expected=$(grep "^crc of logic frame $frame:" "$OUT/a/crcs.txt" | awk '{print $NF}')
	N+=("run $r: loaded at logic frame $frame, $(grep -oE 'loaded the saved game .* in [0-9]+ ms' "$OUT/$r/server.cfg.log" | sed -E 's/.* in ([0-9]+ ms)/\1/'), $(tail -1 "$OUT/$r/stdout.txt")")
	while read -r line; do N+=("$r: $line"); done < <(grep -oE 'the load could not put back: .*' "$OUT/$r/server.cfg.log" | head -1)
	if [ -z "$expected" ]; then
		N+=("run $r: run a has no CRC of frame $frame to compare the load with")
	elif [ "$crc" != "$expected" ]; then
		F+=("run $r: the loaded world of frame $frame has the CRC $crc, the game had $expected")
	fi
	awk -v f="$frame" '{ split($0, w, " "); n = w[5]; sub(":", "", n); if (n + 0 > f + 0) print }' "$OUT/a/crcs.txt" > "$OUT/$r/expected.txt"
	if cmp -s "$OUT/$r/expected.txt" "$OUT/$r/crcs.txt"; then
		N+=("run $r: the $(wc -l < "$OUT/$r/crcs.txt" | tr -d ' ') CRCs and views after the load are the game's")
	else
		F+=("run $r went otherwise after the load: $(diff "$OUT/$r/expected.txt" "$OUT/$r/crcs.txt" | grep '^[<>]' | head -2 | tr '\n' ' ')")
	fi
}
compare c
compare d
# first <game> <load>: the first logic frame, every 30, where the load went otherwise than the game
first() {
	local game="$1" load="$2" frame
	[ -f "$OUT/$game/crcs-all.txt" ] && [ -f "$OUT/$load/crcs-all.txt" ] || return
	frame=$(awk 'NR == FNR { if ($1 == "crc") want[$5] = $6; next } $1 == "crc" && ($5 in want) && want[$5] != $6 { n = $5; sub(":", "", n); print n; exit }' \
		"$OUT/$game/crcs-all.txt" "$OUT/$load/crcs-all.txt")
	[ -n "$frame" ] && N+=("run $load: its first CRC that is not the game's is of logic frame $frame") || N+=("run $load: every CRC every 30 frames after the load is the game's")
}
first e c
first f d
# What of the world of the load differs from the game's at frame 3000: objects, parts, the first byte of the data of the CRC.
explain() {
	local game="$1" load="$2" frame="$3"
	[ -f "$OUT/$game/server.cfg.log" ] && [ -f "$OUT/$load/server.cfg.log" ] || return
	while read -r line; do N+=("$load: $line"); done < <(python3 -I - "$OUT/$game" "$OUT/$load" "$frame" <<'PY'
import os, re, sys
game, load, frame = sys.argv[1], sys.argv[2], sys.argv[3]
def log(run):
    return open(os.path.join(run, 'server.cfg.log'), errors='replace').read()
def objects(text, kind):
    found = {}
    order = []
    for m in re.finditer(r'%s of object (\d+) (\S+) on logic frame %s: ([0-9a-f]+)' % (kind, frame), text):
        found[int(m.group(1))] = (m.group(2), m.group(3))
        order.append(int(m.group(1)))
    return found, order
g, l = log(game), log(load)
for kind in ('crc', 'state'):
    a, ao = objects(g, kind)
    b, bo = objects(l, kind)
    only_game = [i for i in ao if i not in b]
    only_load = [i for i in bo if i not in a]
    differ = [i for i in ao if i in b and a[i][1] != b[i][1]]
    print('%s of objects at %s: %d in the game, %d loaded; only in the game: %s; only loaded: %s; %d differ: %s' % (
        kind, frame, len(ao), len(bo), ' '.join('%d %s' % (i, a[i][0]) for i in only_game[:6]) or 'none',
        ' '.join('%d %s' % (i, b[i][0]) for i in only_load[:6]) or 'none', len(differ),
        ' '.join('%d %s' % (i, a[i][0]) for i in differ[:10]) or 'none'))
    if kind == 'crc':
        same = [i for i in ao if i in b] == [i for i in bo if i in a]
        print('the list of objects has %s order' % ('the same' if same else 'another'))
pattern = r'crc of the parts of logic frame %s: (.*)' % frame
pg, pl = re.search(pattern, g), re.search(pattern, l)
if pg and pl:
    parts_g = dict(p.split(' ') for p in pg.group(1).split(', '))
    parts_l = dict(p.split(' ') for p in pl.group(1).split(', '))
    print('parts of the CRC that differ: %s' % (', '.join('%s %s/%s' % (k, parts_g[k], parts_l.get(k)) for k in parts_g if parts_g[k] != parts_l.get(k)) or 'none'))
mg, ml = os.path.join(game, 'server.cfg.modules%s.txt' % frame), os.path.join(load, 'server.cfg.modules%s.txt' % frame)
if os.path.exists(mg) and os.path.exists(ml):
    def modules(path):
        out = {}
        for line in open(path, errors='replace'):
            w = line.split()
            if len(w) == 6:
                out[(int(w[0]), int(w[2]))] = (w[1], w[3], w[4], w[5])
        return out
    a, b = modules(mg), modules(ml)
    differ = sorted(k for k in a if k in b and a[k][3] != b[k][3])
    kinds = {}
    for k in differ:
        kinds[a[k][1]] = kinds.get(a[k][1], 0) + 1
    print('states of modules: %d of %d differ, by module: %s' % (len(differ), len(a),
        ', '.join('%s %d' % kv for kv in sorted(kinds.items(), key=lambda kv: -kv[1])) or 'none'))
    seen = set()
    shown = []
    for k in differ:
        if a[k][1] in seen:
            continue
        seen.add(a[k][1])
        shown.append('%d %s %s (%s)' % (k[0], a[k][0], a[k][1], a[k][2]))
    if shown:
        print('one object of each: ' + ', '.join(shown[:12]))
sg, sl = os.path.join(game, 'server.cfg.states%s.bin' % frame), os.path.join(load, 'server.cfg.states%s.bin' % frame)
if os.path.exists(sg) and os.path.exists(sl):
    import struct
    def states(path):
        data = open(path, 'rb').read()
        out = {}
        at = 0
        while at + 12 <= len(data):
            ident, place, size = struct.unpack_from('<IiI', data, at)
            out[(ident, place)] = data[at + 12:at + 12 + size]
            at += 12 + size
        return out
    a, b = states(sg), states(sl)
    names = {}
    if os.path.exists(mg):
        for line in open(mg, errors='replace'):
            w = line.split()
            if len(w) == 6:
                names[(int(w[0]), int(w[2]))] = w[3]
                names[(int(w[0]), -1)] = w[1]
    shown = {}
    for key in sorted(a):
        if key not in b or a[key] == b[key]:
            continue
        kind = names.get(key, '?') if key[1] >= 0 else 'object'
        if key[1] < 0 and any(k[0] == key[0] and k[1] >= 0 and k in b and a[k] != b[k] for k in a):
            continue  # the object differs in its modules, named there
        if shown.get(kind, 0) >= 2:
            continue
        shown[kind] = shown.get(kind, 0) + 1
        x, y = a[key], b[key]
        at = next((i for i in range(min(len(x), len(y))) if x[i] != y[i]), min(len(x), len(y)))
        print('bytes of %s %s of object %d: %d/%d, first differ at %d: game %s, load %s' % (
            kind, 'state' if key[1] < 0 else 'module %d' % key[1], key[0], len(x), len(y), at,
            x[max(0, at - 8):at + 24].hex(), y[max(0, at - 8):at + 24].hex()))
dg, dl = os.path.join(game, 'server.cfg.crc%s.bin' % frame), os.path.join(load, 'server.cfg.crc%s.bin' % frame)
if os.path.exists(dg) and os.path.exists(dl):
    x, y = open(dg, 'rb').read(), open(dl, 'rb').read()
    at = next((i for i in range(min(len(x), len(y))) if x[i] != y[i]), None)
    if at is None and len(x) == len(y):
        print('the data of the CRCs are the same, %d bytes' % len(x))
    else:
        at = min(len(x), len(y)) if at is None else at
        marker = x.rfind(b'MARKER:', 0, at)
        name = re.match(rb'MARKER:[A-Za-z]*', x[marker:]).group(0).decode('ascii') if marker >= 0 else 'before any marker'
        print('the data of the CRCs first differ at byte %d of %d/%d, after %s at byte %d' % (at, len(x), len(y), name, marker))
PY
)
}
explain e c 3000
explain f d 5400
# trace <game> <load> <frame>: the 30 updates after the load, as the game had them: the first frame whose parts of the CRC
# differ, its objects that differ, and the first event of the logic that differs (a random number with where, a state that a
# machine enters, a look, a reveal of the shroud, a path), with the object that updated then.
trace() {
	local game="$1" load="$2" frame="$3"
	[ -f "$OUT/$game/server.cfg.log" ] && [ -f "$OUT/$load/server.cfg.log" ] || return
	while read -r line; do N+=("$load trace: $line"); done < <(python3 -I - "$OUT/$game" "$OUT/$load" "$frame" <<'PY'
import os, re, sys
game, load, frame = sys.argv[1], sys.argv[2], int(sys.argv[3])
def parts(run):
    out = {}
    for m in re.finditer(r'crc of the parts of logic frame (\d+): (.*)', open(os.path.join(run, 'server.cfg.log'), errors='replace').read()):
        if int(m.group(1)) > frame:
            out[int(m.group(1))] = dict(p.split(' ') for p in m.group(2).split(', '))
    return out
a, b = parts(game), parts(load)
first = next((f for f in sorted(a) if f in b and a[f] != b[f]), None)
if first is None:
    print('the parts of the CRC are as in the game in the %d traced updates' % len([f for f in a if f in b]))
else:
    print('the parts of the CRC first differ at logic frame %d: %s' % (first, ', '.join('%s %s/%s' % (k, a[first][k], b[first].get(k)) for k in a[first] if a[first][k] != b[first].get(k))))
    def shroud(run):
        found = re.search(r'shroud of logic frame %d \(player: hash/looked/fogged\): (.*)' % first, open(os.path.join(run, 'server.cfg.log'), errors='replace').read())
        return dict(p.rsplit(' ', 1) for p in found.group(1).split(', ') if ' ' in p) if found and found.group(1) else {}
    u, v = shroud(game), shroud(load)
    if u != v:
        print('the shroud differs at logic frame %d for players (index: game | load): %s' % (first, ', '.join('%s: %s | %s' % (k, u.get(k), v.get(k)) for k in sorted(set(u) | set(v), key=int) if u.get(k) != v.get(k))))
    def objects(run):
        path = os.path.join(run, 'server.cfg.trace%d.txt' % first)
        return {int(w[0]): (w[1], w[2]) for w in (l.split() for l in open(path, errors='replace')) if len(w) == 3} if os.path.exists(path) else {}
    x, y = objects(game), objects(load)
    differ = [i for i in x if i in y and x[i][1] != y[i][1]]
    print('at logic frame %d, %d objects differ: %s; only in the game: %s; only loaded: %s' % (first, len(differ),
        ' '.join('%d %s' % (i, x[i][0]) for i in differ[:10]) or 'none',
        ' '.join(['%d %s' % (i, x[i][0]) for i in x if i not in y][:5]) or 'none',
        ' '.join(['%d %s' % (i, y[i][0]) for i in y if i not in x][:5]) or 'none'))
def events(run):
    path = os.path.join(run, 'server.cfg.events.txt')
    return [l.rstrip('\n') for l in open(path, errors='replace')] if os.path.exists(path) else []
x, y = events(game), events(load)
at = next((i for i in range(min(len(x), len(y))) if x[i] != y[i]), None)
if at is None and len(x) == len(y):
    print('the %d events of the logic are as in the game' % len(x))
else:
    at = min(len(x), len(y)) if at is None else at
    print('event %d of %d/%d differs (frame, object that updates, event): game %s | load %s' % (at, len(x), len(y),
        ' / '.join(x[at:at + 3]) or 'none', ' / '.join(y[at:at + 3]) or 'none'))
    print('the events before it: %s' % (' / '.join(x[max(0, at - 4):at]) or 'none'))
PY
)
}
trace e c 3000
trace f d 5400
for f in "$SAVE" "$AUTO"; do
	[ -f "$f" ] && N+=("$(basename "$f"): $(stat -c %s "$f") bytes")
done
rm -rf "$OUT/zh"
ARGS=()
for f in "${F[@]}"; do ARGS+=(--finding "$f"); done
for n in "${N[@]}"; do ARGS+=(--note "$n"); done
python3 -I "$HERE/../lib/result.py" "$OUT" det4-save 0 "$(python3 -c "import time; print(round(time.time() - $T0, 1))")" "${ARGS[@]}"
