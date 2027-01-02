#!/bin/bash
# Compiles only the client's own sources (GeneralsMD/Code/Commanders) of a tree with the flags of its native build, without linking:
#   check.sh [name of a source...]     CLIENT_TREE, CLIENT_NAME as build.sh. Needs one configured native build.
set -euo pipefail
TREE=${CLIENT_TREE:-$HOME/work/ZeroHourReforged}; HOST=${BUILD_HOST:-buildhost}; NAME=${CLIENT_NAME:-client}
rsync -a --delete "$TREE/GeneralsMD/Code/Commanders/" "$HOST:buildroot/zhr/$NAME/GeneralsMD/Code/Commanders/"
rsync -a --exclude .git --exclude Libraries "$TREE/GeneralsMD/Code/GameEngine/" "$HOST:buildroot/zhr/$NAME/GeneralsMD/Code/GameEngine/"
ssh -o ConnectTimeout=10 "$HOST" "bash -s" -- "$NAME" "${ERRORS:-60}" "$@" <<'REMOTE'
NAME=$1; ERRORS=$2; shift 2
B=$HOME/buildroot/zhr/$NAME-native
cat > "$B/check.py" <<'PY'
import json, os, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
build, wanted = sys.argv[1], sys.argv[2:]
commands = [c for c in json.load(open(build + '/compile_commands.json')) if '/Commanders/Source/' in c['file']]
one = commands[0]
folder = one['file'].rsplit('/', 1)[0]
# A source that the build does not know yet has the flags of the others.
jobs = [dict(one, file=f'{folder}/{f}', command=one['command'].replace(one['file'], f'{folder}/{f}'))
        for f in sorted(os.listdir(folder)) if f.endswith('.cpp') and (not wanted or any(w in f for w in wanted))]
for f in os.listdir(build):
    if f.startswith('check-'): os.remove(f'{build}/{f}')
def run(c):
    cmd = re.sub(r' -o \S+', ' -o /dev/null', c['command']) + ' -fsyntax-only -w -fmax-errors=0'
    return c['file'].rsplit('/', 1)[1], subprocess.run(cmd, shell=True, cwd=c['directory'], capture_output=True, text=True, errors='replace').stderr
with ThreadPoolExecutor(8) as pool:
    for name, err in pool.map(run, jobs):
        lines = [l for l in err.splitlines() if ' error: ' in l]
        open(f'{build}/check-{name}.txt', 'w').write(err)
        print(name, len(lines))
PY
distrobox enter commanders-native -- taskset -c 0-7 nice -n 19 python3 -I "$B/check.py" "$B" "$@" </dev/null
cd "$B"; cat check-*.txt | grep -a ' error: ' | sed -E 's/^[^:]*\/([^:\/]+):([0-9]+):[0-9]+: error: /\1:\2 /' | head -"$ERRORS"
REMOTE
