#!/usr/bin/env python3
# How compressors do on snapshots, each compressed alone as a datagram must be: the dumps of snapdump.
#   compress-lab.py <dump> [train players] [eval players]
# Dictionaries are trained on the snapshots of the train players (default 0-3) and measured on the others (4-7).
import sys, time, zlib
from compression import zstd

def read(path):
    data = open(path, 'rb').read()
    out, i = [], 0
    while i + 5 <= len(data):
        n = int.from_bytes(data[i:i + 4], 'little')
        out.append((data[i + 4], data[i + 5:i + 5 + n]))
        i += 5 + n
    return out

def players(spec):
    a, _, b = spec.partition('-')
    return set(range(int(a), int(b or a) + 1))

snaps = read(sys.argv[1])
train_set = players(sys.argv[2] if len(sys.argv) > 2 else '0-3')
eval_set = players(sys.argv[3] if len(sys.argv) > 3 else '4-7')
train = [s for p, s in snaps if p in train_set]
test = [s for p, s in snaps if p in eval_set]
raw = sum(len(s) for s in test)
print(f'{len(test)} snapshots measured, {raw / len(test):.0f} bytes on average; trained on {len(train)}')

def report(name, sizes, seconds):
    total = sum(sizes) + len(sizes)  # a byte of the method in each
    print(f'  {name:34s} {total / len(sizes):7.0f} B  x{raw / total:4.2f}  {seconds * 1e6 / len(sizes):6.1f} us a snapshot')

def deflate(level, wbits=-15, zdict=None, mem=8):
    def run(s):
        c = zlib.compressobj(level, zlib.DEFLATED, wbits, mem, zlib.Z_DEFAULT_STRATEGY, *( [zdict] if zdict else []))
        out = c.compress(s) + c.flush()
        return min(len(out), len(s))
    return run

def measure(name, f):
    t = time.perf_counter()
    sizes = [f(s) for s in test]
    report(name, sizes, time.perf_counter() - t)

for level in (1, 6, 9):
    measure(f'deflate {level}', deflate(level))
measure('deflate 6, window 4 KB, mem 6', deflate(6, -12, None, 6))
for level in (1, 3, 9):
    def z(s, level=level):
        return min(len(zstd.compress(s, level)), len(s))
    measure(f'zstd {level}', z)

# Dictionaries: zstd trained, and for deflate the content of that dictionary or a sample of snapshots.
sample = train[::max(1, len(train) // 4000)]
for size in (16384, 32768, 65536):
    d = zstd.train_dict(sample, size)
    for level in (1, 3):
        def zd(s, d=d, level=level):
            return min(len(zstd.compress(s, level, zstd_dict=d)), len(s))
        measure(f'zstd {level}, trained dict {size // 1024} KB', zd)
    if size <= 32768:
        content = d.dict_content[-32768:]
        measure(f'deflate 6, zstd dict content {size // 1024} KB', deflate(6, -15, content))
        measure(f'deflate 9, zstd dict content {size // 1024} KB', deflate(9, -15, content))
# A dictionary of recent snapshots themselves: the last 32 KB of the trained ones.
tail = b''.join(train[-40:])[-32768:]
measure('deflate 6, 32 KB of snapshots', deflate(6, -15, tail))
