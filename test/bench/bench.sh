#!/usr/bin/env bash
# The bench tier of the suite, measurements only, never beside the functional tiers:
#   bench.sh gfx <setup> <kit folder> <out folder> [recording] [case prefix]
#                                                       bench-gfx (run-gfx.sh) of the kit's engine page: webgl-high, webgpu-high…;
#                                                       the recording bench-gfx-p15 by default, as the case gfx-<setup>; the
#                                                       cases melee-<setup> give bench-gfx-p15-v2 (the melee of tools/benchmark/
#                                                       record-melee.sh), the kit's site/benchmark copy when it has one, else
#                                                       ~/commanders-host/bench/bench-gfx-p15-v2.bin; each its own baseline
#   bench.sh server <kit folder> <out folder>           one bench-server run (battle/tool/bench.sh) of the kit's server commit
#   bench.sh ab-server <out folder>                     A/B of server commits, not of a kit: bench-server of each commit of
#                                                       BENCH_SERVERS="<commit>[:<protocol>] ..." in turn, the first the base;
#                                                       their rows side by side; the end CRCs must be equal (the battle is
#                                                       deterministic) unless AB_CRC_MAY_DIFFER=1 (a commit changes the logic)
#   bench.sh ab-gfx <out folder>                        A/B of recordings on one page: bench-gfx (GFX_SETUP, webgl-high) of the
#                                                       page bench/pages/$GFX_PAGE on each recording of GFX_RECORDINGS="<file
#                                                       .bin> ..." in turn, GFX_ROUNDS (2) rounds, for what the recordings
#                                                       differ in, like what the client makes itself; the means side by side
#   bench.sh native-gfx <kit folder> <out folder>       the native engine of the kit (site/engine/<web>/windows/CommandersEngine.exe,
#                                                       NATIVE_ENGINE for another) on each recording of RECORDINGS (bench-gfx-p15
#                                                       and bench-gfx-p15-v2 of ~/commanders-host/bench) in turn, at
#                                                       NATIVE_DETAIL (High), by native-client/tool/bench-native.sh: Proton,
#                                                       a headless gamescope at 1920x1080 on 16-21, its own turn at the lock;
#                                                       the numbers are notes and native-gfx.json, its findings runs that failed
# The A/B modes compare their own runs with each other, not with a baseline: their findings are runs that failed (and,
# of ab-server, CRCs that part); the numbers are notes. In the suite: the cases ab-server and ab-gfx of the bench tier,
# only by name (suite.sh bench --kit newest --cases ab-server), never in the tier's own run.
# Each takes ~/commanders-host/bench/server/.lock for its run, as run-gfx.sh and bench.sh do themselves, on cores
# 16-21 (their own pinning), and starts only when nobody plays. Every setting is given, never taken from an account:
# bench-gfx gets the recording, 1920x1080, the renderer and the detail in its URL, and the kit's Community Patch;
# bench-server has its fixed inputs. The result is compared with a kept baseline (~/commanders-host/test-baselines/
# bench/<name>.json) within ±10% (BAND): fps and 1% low of bench-gfx may not fall more, the logic ms of bench-server
# (average, p99) may not rise more. Without a baseline the run becomes it (BASELINE=1 makes this run the baseline).
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
WHAT="$1"; shift
BAND="${BAND:-10}"
T0=$(date +%s.%N)
mkdir -p "$BASELINES/bench"
while blocker="$(user_plays)"; do
	log "waiting: a game runs on this machine ($blocker)"
	sleep 30
done

# gpu_quiet: bench-gfx shares the GPU with every browser of the matches of the other tiers and sessions, which moved its
# fps by 25% from one run to the next (4 Nov): it waits until no headless Chromium runs, for up to two hours, then measures
# anyway and says so. By the name of the program, never a text of command lines.
GPU_NOTE=""
gpu_quiet() {
	local waited=0
	while pgrep -x chrome > /dev/null || pgrep -x chromium > /dev/null || pgrep -x headless_shell > /dev/null; do
		[ $waited = 0 ] && log "waiting: a browser runs, which would share the GPU"
		waited=$((waited + 30))
		if [ $waited -ge 7200 ]; then
			GPU_NOTE="measured beside a browser that shared the GPU (it ran two hours)"
			return
		fi
		sleep 30
	done
}

# compare <name> <result json> <keys…>: the run against its baseline; prints the arguments of result.py.
compare() {
	python3 -I - "$BASELINES/bench/$1.json" "$2" "$BAND" "${BASELINE:-0}" "${@:3}" <<'PY'
import json, os, shutil, sys
base_path, result_path, band, force, *keys = sys.argv[1:]
band = float(band)
result = json.load(open(result_path))
args = []
if force == '1' or not os.path.exists(base_path):
    shutil.copy(result_path, base_path)
    args += ['--note', f'new baseline {os.path.basename(base_path)}: ' + ', '.join(f'{k} {result.get(k)}' for k in keys)]
else:
    base = json.load(open(base_path))
    for key in keys:
        higher_better = not key.startswith('logic')
        now, was = result.get(key), base.get(key)
        if now is None or was in (None, 0):
            args += ['--finding', f'{key}: {now} against the baseline {was}']
            continue
        change = (now - was) / was * 100
        worse = -change if higher_better else change
        line = f'{key} {now} against {was} of {base.get("commit") or base.get("engine")} ({change:+.1f}%)'
        args += ['--finding' if worse > band else '--note', line + (f', beyond ±{band:g}%' if worse > band else '')]
print('\0'.join(args))
PY
}

case "$WHAT" in
	gfx)
		SETUP="$1"; KIT="$(readlink -f "$2")"; OUT="$(mkdir -p "$3" && readlink -f "$3")"
		RECORDING="${4:-bench-gfx-p15}"; NAME="${5:-gfx}-$SETUP"
		eval "$(kit_info "$KIT")"
		PAGE="$KIT/site/engine/$web"
		[ -d "$PAGE" ] || { python3 -I "$HERE/../lib/result.py" "$OUT" "$NAME" 2 0 --finding "no engine page $PAGE"; exit 1; }
		FILE=()
		[ "$RECORDING" != bench-gfx-p15 ] && [ -f "$KIT/site/benchmark/$RECORDING.bin.gz" ] && FILE=(BENCH_FILE="$KIT/site/benchmark/$RECORDING.bin.gz")
		[ "$RECORDING" != bench-gfx-p15 ] && [ ${#FILE[@]} = 0 ] && [ ! -f "$LT/bench/$RECORDING.bin" ] && {
			python3 -I "$HERE/../lib/result.py" "$OUT" "$NAME" 2 0 --finding "no recording $RECORDING in the kit or in $LT/bench"; exit 1; }
		gpu_quiet
		env WIDTH=1920 HEIGHT=1080 BENCH="$RECORDING" ${FILE[@]+"${FILE[@]}"} PATCH_DIR="$KIT/site/patch" OUT_DIR="$OUT" CPUS=16-21 \
			"$LT/bench/runner/run-gfx.sh" "$PAGE" "$web" "$SETUP" > "$OUT/run-gfx.out" 2>&1
		RC=$?
		R="$OUT/$web/$SETUP.json"
		if [ -f "$R" ]; then
			mapfile -d '' ARGS < <(compare "$NAME" "$R" fps low1 | tr -d '\n')
			ARGS+=(--note "$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["text"][:220])' "$R")")
			[ -n "$GPU_NOTE" ] && ARGS+=(--note "$GPU_NOTE")
		else
			ARGS=(--finding "no result: $(cat "$OUT/$web/$SETUP.failed.txt" 2>/dev/null | head -3 | tr '\n' ' ' | cut -c1-300)")
		fi
		python3 -I "$HERE/../lib/result.py" "$OUT" "$NAME" "$RC" "$(python3 -c "import time; print(round(time.time() - $T0, 1))")" --log "$OUT/run-gfx.out" "${ARGS[@]}" ;;
	server)
		KIT="$(readlink -f "$1")"; OUT="$(mkdir -p "$2" && readlink -f "$2")"
		eval "$(kit_info "$KIT")"
		SHORT="${server:0:8}"
		BIN="$LT/bench/server/bin/$SHORT"
		[ -x "$BIN/commanders-server" ] && [ -x "$BIN/fake-clients" ] || {
			python3 -I "$HERE/../lib/result.py" "$OUT" bench-server 2 0 --finding "no build in $BIN: bench-server.sh on the editing machine builds it"; exit 1; }
		# One at a time: bench.sh refuses while another runs, so wait for the lock to be free first.
		for _ in $(seq 360); do flock -n "$BENCH_LOCK" true && break; sleep 10; done
		"$LT/battle/tool/bench.sh" "$SHORT" "$SHORT" > "$OUT/bench.out" 2>&1
		RC=$?
		RUN="$(ls -td "$LT"/bench/server/runs/*-"$SHORT"* 2>/dev/null | head -1)"
		python3 -I - "$LT/bench/server/results.csv" "$(basename "$RUN")" "$OUT/bench-server.json" <<'PY'
import csv, json, sys
rows = [r for r in csv.DictReader(open(sys.argv[1])) if r['run'] == sys.argv[2]]
row = rows[-1] if rows else {}
out = {'commit': row.get('commit'), 'run': row.get('run')}
for k in ('rtf', 'logic_avg', 'logic_p50', 'logic_p99', 'logic_max', 'cpu_pct', 'recv_kbs_avg', 'crc_end'):
    try:
        out[k] = float(row[k]) if k != 'crc_end' else row[k]
    except (KeyError, ValueError):
        out[k] = None
json.dump(out, open(sys.argv[3], 'w'), indent=1)
PY
		mapfile -d '' ARGS < <(compare bench-server "$OUT/bench-server.json" logic_avg logic_p99 rtf | tr -d '\n')
		python3 -I "$HERE/../lib/result.py" "$OUT" bench-server "$RC" "$(python3 -c "import time; print(round(time.time() - $T0, 1))")" --log "$OUT/bench.out" "${ARGS[@]}" ;;
	ab-server)
		OUT="$(mkdir -p "$1" && readlink -f "$1")"
		[ -n "${BENCH_SERVERS:-}" ] || { python3 -I "$HERE/../lib/result.py" "$OUT" ab-server 2 0 --finding "BENCH_SERVERS names no commit"; exit 1; }
		read -r -a ITEMS <<< "$BENCH_SERVERS"
		BASE="${ITEMS[0]%%:*}"
		RC=0
		: > "$OUT/rows.txt"
		for item in "${ITEMS[@]}"; do
			SHORT="${item%%:*}"; PROTOCOL=""
			[ "$item" != "$SHORT" ] && PROTOCOL="${item#*:}"
			BIN="$LT/bench/server/bin/$SHORT"
			if [ ! -x "$BIN/commanders-server" ] || [ ! -x "$BIN/fake-clients" ]; then
				echo "$SHORT none no build in $BIN" >> "$OUT/rows.txt"; RC=1; continue
			fi
			BEFORE="$(ls -td "$LT"/bench/server/runs/*-"$SHORT" 2>/dev/null | head -1)"
			# One at a time: bench.sh refuses while another runs, so wait for the lock to be free first. It also refuses
			# while its cores are busy: then again a minute later, for up to two hours.
			for _ in $(seq 120); do
				for _ in $(seq 360); do flock -n "$BENCH_LOCK" true && break; sleep 10; done
				"$LT/battle/tool/bench.sh" "$SHORT" "$BASE" $PROTOCOL > "$OUT/bench-$SHORT.out" 2>&1 && break
				grep -q "run it when they are free" "$OUT/bench-$SHORT.out" || { RC=1; break; }
				sleep 60
			done
			RUN="$(ls -td "$LT"/bench/server/runs/*-"$SHORT" 2>/dev/null | head -1)"
			# An earlier run of the commit is not this one's.
			[ "$RUN" = "$BEFORE" ] && RUN=""
			echo "$SHORT $(basename "${RUN:-none}") $(tail -1 "$OUT/bench-$SHORT.out" | cut -c1-200)" >> "$OUT/rows.txt"
		done
		mapfile -d '' ARGS < <(python3 -I - "$LT/bench/server/results.csv" "$OUT/rows.txt" "$OUT/ab-server.json" "${AB_CRC_MAY_DIFFER:-0}" <<'PY'
import csv, json, sys
results, rows_path, out_path, may_differ = sys.argv[1:]
table = {r['run']: r for r in csv.DictReader(open(results))}
keys = ('rtf', 'logic_avg', 'logic_p99', 'cpu_pct', 'snap_kb_per_game_s_avg', 'snap_bytes_avg', 'snap_bytes_max', 'recv_kbs_avg')
rows, args = [], []
for line in open(rows_path):
    commit, run, *rest = line.split()
    row = table.get(run)
    if row is None:
        args += ['--finding', f'{commit}: no row ({" ".join(rest) or run})']
        continue
    entry = {'commit': commit, 'run': run, 'protocol': row.get('protocol'), 'crc_end': row.get('crc_end')}
    for k in keys:
        try:
            entry[k] = float(row[k])
        except (KeyError, ValueError):
            entry[k] = None
    rows.append(entry)
json.dump(rows, open(out_path, 'w'), indent=1)
crcs = {r['crc_end'] for r in rows}
if len(crcs) > 1 and may_differ != '1':
    args += ['--finding', 'the battle parted: CRCs at the end ' + ', '.join(f'{r["commit"]} {r["crc_end"]}' for r in rows)]
for r in rows:
    args += ['--note', f'{r["commit"]} (protocol {r["protocol"]}): snapshots {r["snap_kb_per_game_s_avg"]} KB/s a client, '
             f'{r["snap_bytes_avg"]:.0f} bytes on average, {r["snap_bytes_max"]:.0f} at most; received {r["recv_kbs_avg"]} KB/s; '
             f'logic {r["logic_avg"]} ms, p99 {r["logic_p99"]}; server CPU {r["cpu_pct"]}%; real time x{r["rtf"]}; CRC {r["crc_end"]}']
print('\0'.join(args))
PY
)
		python3 -I "$HERE/../lib/result.py" "$OUT" ab-server "$RC" "$(python3 -c "import time; print(round(time.time() - $T0, 1))")" "${ARGS[@]}" ;;
	native-gfx)
		KIT="$(readlink -f "$1")"; OUT="$(mkdir -p "$2" && readlink -f "$2")"
		eval "$(kit_info "$KIT")"
		EXE="${NATIVE_ENGINE:-$KIT/site/engine/$web/windows/CommandersEngine.exe}"
		[ -f "$EXE" ] || { python3 -I "$HERE/../lib/result.py" "$OUT" native-gfx 2 0 --finding "no native engine $EXE (NATIVE_ENGINE names another)"; exit 1; }
		read -r -a RECORDINGS <<< "${RECORDINGS:-$LT/bench/bench-gfx-p15.bin $LT/bench/bench-gfx-p15-v2.bin}"
		DETAIL="${NATIVE_DETAIL:-High}"
		# The bench script of the kit's own tree, when sync.sh --sources put it on the build host (as the native cases take their
		# tools): it takes the engine's library of WebGPU (libwebgpu_dawn.dll, in the engine's folder of kits from the modern
		# renderer on) with the exe, so that the engine draws as a player's does under Proton, through its own device. The
		# copy in native-client/tool is the native session's of 4 Nov and takes the exe alone: the engine then draws through
		# d3d8.dll, and this case would not measure the device at all.
		NATIVE_BENCH="$HOME/buildroot/game/test-server/native/buildhost/test/bench-native.sh"
		[ -f "$NATIVE_BENCH" ] || NATIVE_BENCH="$LT/native-client/tool/bench-native.sh"
		echo "the bench script $NATIVE_BENCH"
		RC=0
		: > "$OUT/runs.txt"
		for file in "${RECORDINGS[@]}"; do
			name="$(basename "$file" .bin)"
			[ -f "$file" ] || { echo "$name none no recording $file" >> "$OUT/runs.txt"; RC=1; continue; }
			# Its own run name, so that the runs of the native session in native-client/bench stay as they are.
			# BENCH_DXVK=1: an engine that draws through d3d8.dll (a kit of before the device, or the device did not start)
			# has DXVK's, as Proton gives it to a player's game, not Wine's wined3d (the tree's script; the old copy has none).
			BENCH_DXVK="${BENCH_DXVK:-1}" bash "$NATIVE_BENCH" "$EXE" "suite-$name" "$DETAIL" "$file" > "$OUT/$name.out" 2>&1
			R="$LT/native-client/bench/suite-$name-$DETAIL/result.json"
			if [ -s "$R" ]; then
				cp "$R" "$OUT/$name.json"
				echo "$name $OUT/$name.json" >> "$OUT/runs.txt"
			else
				echo "$name none no result: $(tail -n 3 "$OUT/$name.out" | tr '\n' ' ' | cut -c1-200)" >> "$OUT/runs.txt"
				RC=1
			fi
		done
		mapfile -d '' ARGS < <(python3 -I - "$OUT/runs.txt" "$OUT/native-gfx.json" "$DETAIL" "$(basename "$EXE")" <<'PY'
import json, sys
runs_path, json_path, detail, exe = sys.argv[1:]
args, table = [], {}
for line in open(runs_path):
    name, path, *why = line.rstrip('\n').split(' ', 2)
    if path == 'none':
        args += ['--finding', f'{name}: {" ".join(why)}']
        continue
    r = json.load(open(path))
    table[name] = {k: r.get(k) for k in ('benchmark', 'fps', 'low1', 'low01', 'seconds', 'frames')}
    table[name]['cpu_ms'] = (r.get('cpuMs') or {}).get('avg')
    table[name]['frame_p99_ms'] = (r.get('frameMs') or {}).get('p99')
    args += ['--note', f'{name} at {detail}: {r.get("fps")} fps, 1% low {r.get("low1")}, 0.1% low {r.get("low01")}, '
             f'CPU {table[name]["cpu_ms"]} ms, p99 {table[name]["frame_p99_ms"]} ms a frame ({exe})']
json.dump({'detail': detail, 'recordings': table}, open(json_path, 'w'), indent=1)
print('\0'.join(args))
PY
)
		python3 -I "$HERE/../lib/result.py" "$OUT" native-gfx "$RC" "$(python3 -c "import time; print(round(time.time() - $T0, 1))")" "${ARGS[@]}" ;;
	ab-gfx)
		OUT="$(mkdir -p "$1" && readlink -f "$1")"
		SETUP="${GFX_SETUP:-webgl-high}"
		PAGE="$LT/bench/pages/${GFX_PAGE:-}"
		if [ -z "${GFX_PAGE:-}" ] || [ ! -f "$PAGE/commanders.wasm" ] || [ -z "${GFX_RECORDINGS:-}" ]; then
			python3 -I "$HERE/../lib/result.py" "$OUT" ab-gfx 2 0 --finding "GFX_PAGE (a folder of bench/pages) and GFX_RECORDINGS name no page and recordings"
			exit 1
		fi
		read -r -a RECORDINGS <<< "$GFX_RECORDINGS"
		RC=0
		for round in $(seq "${GFX_ROUNDS:-2}"); do
			for file in "${RECORDINGS[@]}"; do
				name="$(basename "$file" .bin)"
				[ -f "$file" ] || { echo "no recording $file" >> "$OUT/missing.txt"; RC=1; continue; }
				gpu_quiet
				[ -n "$GPU_NOTE" ] && echo "$name, round $round: $GPU_NOTE" >> "$OUT/gpu.txt"
				GPU_NOTE=""
				WIDTH=1920 HEIGHT=1080 BENCH="$name" BENCH_FILE="$file" OUT_DIR="$OUT/$name-$round" CPUS=16-21 \
					"$LT/bench/runner/run-gfx.sh" "$PAGE" "$GFX_PAGE" "$SETUP" >> "$OUT/run-gfx.out" 2>&1 || RC=1
			done
		done
		mapfile -d '' ARGS < <(python3 -I - "$OUT" "$SETUP" "$OUT/ab-gfx.json" <<'PY'
import glob, json, os, statistics, sys
out, setup, json_path = sys.argv[1:]
runs, args = {}, []
for path in sorted(glob.glob(os.path.join(out, '*-*', '*', setup + '.json'))):
    name = os.path.basename(os.path.dirname(os.path.dirname(path))).rsplit('-', 1)[0]
    runs.setdefault(name, []).append(json.load(open(path)))
for missing in open(os.path.join(out, 'missing.txt')) if os.path.exists(os.path.join(out, 'missing.txt')) else []:
    args += ['--finding', missing.strip()]
for shared in open(os.path.join(out, 'gpu.txt')) if os.path.exists(os.path.join(out, 'gpu.txt')) else []:
    args += ['--note', shared.strip()]
def mean(values):
    values = [v for v in values if isinstance(v, (int, float))]
    return round(statistics.mean(values), 2) if values else None
table = {}
for name, results in runs.items():
    table[name] = {'runs': len(results), 'fps': mean(r.get('fps') for r in results), 'low1': mean(r.get('low1') for r in results),
                   'cpu_ms': mean((r.get('cpuMs') or {}).get('avg') for r in results),
                   'gpu_ms': mean((r.get('gpuMs') or {}).get('avg') for r in results),
                   'fps_each': [r.get('fps') for r in results]}
    args += ['--note', f'{name}: {table[name]["fps"]} fps (runs {table[name]["fps_each"]}), 1% low {table[name]["low1"]}, '
             f'CPU {table[name]["cpu_ms"]} ms, GPU {table[name]["gpu_ms"]} ms a frame']
json.dump(table, open(json_path, 'w'), indent=1)
print('\0'.join(args))
PY
)
		python3 -I "$HERE/../lib/result.py" "$OUT" ab-gfx "$RC" "$(python3 -c "import time; print(round(time.time() - $T0, 1))")" --log "$OUT/run-gfx.out" "${ARGS[@]}" ;;
	*) sed -n 2,20p "$0" >&2; exit 2 ;;
esac
