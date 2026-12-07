#!/usr/bin/env python3
"""The crash in a minidump of the game: the exception, and the exe addresses on the stack of the
crashing thread, as offsets in the exe. Runs anywhere with Python 3, on the player's computer too:

    python3 minidump-stack.py <CrashMZ-....dmp>

The game writes its dumps to "Documents/Command and Conquer Generals Zero Hour Data/CrashDumps"; under
Proton that is in steamapps/compatdata/2732960/pfx/drive_c/users/steamuser. CommandersOnlineGame.exe
of the kits writes them to its own folder, CommandersOnlineData/CrashDumps next to it. The offsets turn into
functions with the debug file of the same build (its commit is in the name of the dump):

    llvm-symbolizer --obj=generalszh.exe.debug --inlining 0x<0x400000 + offset>
"""
import struct
import sys

d = open(sys.argv[1], 'rb').read()
u32 = lambda o: struct.unpack_from('<I', d, o)[0]
u64 = lambda o: struct.unpack_from('<Q', d, o)[0]
streams = {}
for i in range(u32(8)):
    t, size, rva = struct.unpack_from('<III', d, u32(12) + 12 * i)
    streams[t] = (size, rva)
mods = []
if 4 in streams:  # ModuleListStream
    o = streams[4][1]
    for i in range(u32(o)):
        m = o + 4 + 108 * i
        base, size = u64(m), u32(m + 8)
        n = u32(m + 20)
        name = d[n + 4:n + 4 + u32(n)].decode('utf-16-le', 'replace')
        mods.append((base, size, name.split('\\')[-1]))


def where(a):
    for base, size, name in mods:
        if base <= a < base + size:
            return '%s+%x' % (name, a - base)
    return '%x' % a


# The game of the kits is CommandersOnlineGame.exe; builds of the game itself are generalszh*.exe.
exe = [m for m in mods if m[2].lower().startswith(('generalszh', 'commandersonlinegame'))]
print('exe', ['%s base %x size %x' % (m[2], m[0], m[1]) for m in exe])
tid = None
if 6 in streams:  # ExceptionStream, the context is x86
    o = streams[6][1]
    tid = u32(o)
    code, addr, npar = u32(o + 8), u64(o + 24), u32(o + 32)
    params = [u64(o + 40 + 8 * k) for k in range(min(npar, 3))]
    print('exception %08x at %s params %s' % (code, where(addr), ['%x' % p for p in params]))
    crva = u32(o + 164)
    print('eip %s esp %x ebp %x' % (where(u32(crva + 0xB8)), u32(crva + 0xC4), u32(crva + 0xB4)))
if 3 in streams and exe:  # ThreadListStream
    o = streams[3][1]
    base, size = exe[0][0], exe[0][1]
    for i in range(u32(o)):
        t = o + 4 + 48 * i
        if tid is not None and u32(t) != tid:
            continue
        start, msize, mrva = u64(t + 24), u32(t + 32), u32(t + 36)
        words = struct.unpack_from('<%dI' % (msize // 4), d, mrva)
        hits = ['%x' % (w - base) for w in words if base <= w < base + size]
        print('thread %x stack %x..%x: %d exe addresses' % (u32(t), start, start + msize, len(hits)))
        print(' '.join(hits[:120]))
