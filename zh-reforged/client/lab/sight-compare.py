# python3 -I sight-compare.py <out folder of a run of tour-sight>: the client's cells against the server's trace of the shroud.
import json, sys, glob
out = sys.argv[1]
server = []
for line in open(out + '/shroud.txt', encoding='latin-1'):
    f = line.split()
    if len(f) >= 4: server.append((int(f[0]), int(f[1]), int(f[2]), f[3], f[4:]))
print(len(server), 'frames of the server,', server[0][0], 'to', server[-1][0], 'map', server[0][1], 'x', server[0][2])
for name in sorted(glob.glob(out + '/shroud-*.json')):
    c = json.load(open(name))
    cells = c['cells']
    best = None
    for s in server:
        if s[1] != c['width'] or s[2] != c['height']: continue
        d = [i for i in range(len(cells)) if cells[i] != s[3][i]]
        if best is None or len(d) < len(best[1]): best = (s, d)
    s, d = best
    more = sum(1 for i in d if cells[i] < s[3][i]); clear = cells.count('0')
    print(f"{name.rsplit('/', 1)[1]}: client frame {c['frame']}, server frame {s[0]}: {len(d)} cells differ of {len(cells)}, client sees {clear}, server {s[3].count('0')}; client shows more in {more}, less in {len(d) - more}")
    if '-v' in sys.argv:
        for i in d[:40]: print('   ', i % s[1], i // s[1], 'client', cells[i], 'server', s[3][i])
