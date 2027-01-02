#!/usr/bin/env python3
"""The parts of an unpacked kit that a place lacks, by the kit's VERSION.txt, with no file hashed or compared.

The git history already says what changed, so nothing is hashed. The kit's VERSION.txt names what
built each part: the game's commit, the lobby's commit, the patch's, each mod's version. A part goes when its line
differs from the place's VERSION.txt.

  deploy-parts.py paths <kit dir> <the place's VERSION.txt> <site|node> [<the place's custom-maps signature, or keep>]
      The paths to send, relative to the kit, one per line; what changed on stderr.
      VERSION.txt, the READMEs and the scripts of the kit's top always go: they are small and name the kit.
      - game's commit:   game/commanders-server, game/run-game-server.sh; site: site/engine/<commit>, site/download,
                         site/app (the lobby's app names the engine)
      - lobby's commit:  lobby-server; site: site/ but engine, download, mods, patch and benchmark
      - the recordings of the benchmark: site: site/benchmark, by its line of VERSION.txt (Benchmark recordings: ...)
      - patch:           game/patch; site: site/patch
      - Tedovichka Patch: game/tpatch; site: site/tpatch (its line, which names the patch it is over too)
      - control bar:     site: site/patch (kits of after 10 Nov 2026 keep the bar in the folder of the patch's version,
                         site/patch/<id>/controlbar; before, site/patch/controlbar and site/patch/controlbar-pro-*.json)
      - a mod's version: game/mods/<id>; site: site/mods/<id>, site/mods/index.json
      site/patch of a kit is the folder of its version and the indexes that name it, so the patch of before stays on the
      site beside it for the matches that play it (hot update).
      - the app for macOS: site: site/download, by its line of VERSION.txt (Mac app: sha256 ...), as the app for Android
      - an engine page of a mod's own: site: site/engine/<engine>-<hash> and site/engine/<commit>-<engine>, which names it
      - custom maps:     custom-maps, when their signature (names, sizes and contents) differs
      - the patch's folder: site: site/patch when the site has the patch at another folder (VERSION.txt: the patch at
                         site/patch/<version>), and from a site of before those folders site/mods/<id>/<version>/index.json
      The node serves no site: site/ never goes to it.
  deploy-parts.py maps <dir>        the custom-maps signature of a folder of the kit or of a place
  deploy-parts.py throttle <bytes a second>
      stdin to stdout, no faster than that: a deploy over an uplink that the node shares does not crowd out the live matches.
"""
import hashlib
import os
import re
import sys
import time


def parts(text):
    game = re.search(r'^Game: commit ([0-9a-f]+)', text, re.M)
    lobby = re.search(r'^Lobby service: commit ([0-9a-f]+)', text, re.M)
    # All of the patch's line: its version, and the cursors that go with it to site/patch (from 10 Nov 2026).
    patch = re.search(r'^(Community Patch.*), in game/patch$', text, re.M)
    bar = re.search(r'^Control bar: (.*), in site/patch/controlbar$', text, re.M)
    tpatch = re.search(r'^(Tedovichka Patch .*), in game/tpatch', text, re.M)
    mods = dict(re.findall(r'^Mod (\S+) (\S+), data checksum', text, re.M))
    # The engine pages of the games with an engine of their own, by the hash of their files.
    engines = dict(re.findall(r'^Engine (\S+) ([0-9a-f]+): the page', text, re.M))
    # Where the site has the patch: site/patch/<version> from 10 Nov 2026, site/patch before.
    patch_at = re.search(r'the patch at (site/patch\S*)', text)
    # The app for Android by its content (make-kit.sh, kits of after 15 Nov 2026).
    android = re.search(r'^Android app: sha256 ([0-9a-f]+)', text, re.M)
    # The app for macOS by its content, as the app for Android (kits of after 17 Nov 2026).
    mac = re.search(r'^Mac app: sha256 ([0-9a-f]+)', text, re.M)
    # The recordings of the benchmark by their contents: hundreds of MB, which a new lobby alone does not send again.
    bench = re.search(r'^Benchmark recordings: ([0-9a-f]+)', text, re.M)
    return {'game': game and game.group(1), 'lobby': lobby and lobby.group(1),
            'patch': patch and patch.group(1), 'bar': bar and bar.group(1), 'mods': mods,
            'tpatch': tpatch and tpatch.group(1),
            'patch_at': patch_at and patch_at.group(1), 'android': android and android.group(1),
            'mac': mac and mac.group(1), 'engines': engines, 'bench': bench and bench.group(1)}


def maps_signature(folder):
    # Names, sizes and contents: a map built again can keep its size (the casino maps once, whose scripts
    # changed), and a signature of names and sizes alone left it out of the deploy.
    # The metadata of a Mac's tar (._<name>, .DS_Store) is no map: 18 ._ files of the casino maps once stayed on the
    # VPS and the node (tar -U never removes), so every deploy saw other maps and sent them all again.
    entries = []
    for root, _, files in os.walk(os.path.join(folder, 'custom-maps')):
        for name in files:
            if name.startswith('._') or name == '.DS_Store':
                continue
            path = os.path.join(root, name)
            digest = hashlib.sha256()
            with open(path, 'rb') as f:
                for block in iter(lambda: f.read(1 << 20), b''):
                    digest.update(block)
            entries.append(f'{os.path.relpath(path, folder)} {os.path.getsize(path)} {digest.hexdigest()}')
    return hashlib.sha256('\n'.join(sorted(entries)).encode()).hexdigest()[:16]


def paths(kit, old_version, place, old_maps=''):
    new = parts(open(os.path.join(kit, 'VERSION.txt')).read())
    old = parts(open(old_version).read()) if os.path.exists(old_version) else {'game': None, 'lobby': None,
                                                                                  'patch': None, 'bar': None, 'mods': {},
                                                                                  'patch_at': None}
    out = ['VERSION.txt'] + sorted(n for n in os.listdir(kit)
                                   if os.path.isfile(os.path.join(kit, n)) and (n.endswith('.sh') or n.startswith('README')))
    site = place == 'site'
    changed = []
    if new['game'] != old['game']:
        changed.append(f'game {old["game"]} -> {new["game"]}')
        out += ['game/commanders-server', 'game/run-game-server.sh']
        if site:
            # The lobby's app names the engine that the page and the native client load: without it they kept the old
            # one, as the live site kept 0e00a6d5 through v164 and v165.
            out += [f'site/engine/{new["game"]}', 'site/download', 'site/app']
    # A new app for Android goes with the site's downloads, all of them, so that index.json names files that are there.
    if site and new.get('android') != old.get('android') and new['game'] == old['game'] and os.path.isdir(os.path.join(kit, 'site/download')):
        changed.append(f'android app {old.get("android")} -> {new.get("android")}')
        out += ['site/download']
    # A new app for macOS the same way.
    if site and new.get('mac') != old.get('mac') and new['game'] == old['game'] and os.path.isdir(os.path.join(kit, 'site/download')):
        changed.append(f'mac app {old.get("mac")} -> {new.get("mac")}')
        out += ['site/download']
    if new['lobby'] != old['lobby']:
        changed.append(f'lobby {old["lobby"]} -> {new["lobby"]}')
        out += ['lobby-server']
        if site:
            out += [f'site/{n}' for n in sorted(os.listdir(os.path.join(kit, 'site')))
                    if n not in ('engine', 'download', 'mods', 'patch', 'tpatch', 'benchmark')]
    if site and (not new['bench'] or new['bench'] != old.get('bench')) and os.path.isdir(os.path.join(kit, 'site/benchmark')):
        if new['bench'] or new['lobby'] != old['lobby']:
            changed.append(f'benchmark recordings {old.get("bench")} -> {new["bench"]}')
            out.append('site/benchmark')
    if new['patch'] != old['patch']:
        changed.append(f'patch {old["patch"]} -> {new["patch"]}')
        out += ['game/patch'] + (['site/patch'] if site else [])
    if new.get('tpatch') != old.get('tpatch'):
        changed.append(f'tedovichka patch {old.get("tpatch")} -> {new.get("tpatch")}')
        out += ['game/tpatch'] + (['site/tpatch'] if site else [])
    # Control Bar Pro goes with the patch, over which it was built; alone when only it changed. Only the site has it. In
    # the folder of the patch's version (kits of after 10 Nov 2026) a new bar is a new version: all of site/patch goes.
    if new['bar'] != old['bar']:
        changed.append(f'control bar {old["bar"]} -> {new["bar"]}')
        if site and new['patch'] == old['patch'] and os.path.isdir(os.path.join(kit, 'site/patch')):
            if os.path.isdir(os.path.join(kit, 'site/patch/controlbar')):
                out += [f'site/patch/{n}' for n in sorted(os.listdir(os.path.join(kit, 'site/patch'))) if n.startswith('controlbar')]
            else:
                out.append('site/patch')
    # The site of a kit of before the folders of the versions takes the patch's folder once, and the index of each mod's
    # version beside its archives: without them a match keeps no version through a deploy (the lobby's PinnedIndex).
    if site and new['patch_at'] != old['patch_at']:
        changed.append(f'the patch at {new["patch_at"]}, the site has it at {old["patch_at"]}')
        out.append('site/patch')
        if old['patch_at'] in (None, 'site/patch'):
            out += [f'site/mods/{mod}/{version}/index.json' for mod, version in sorted(new['mods'].items())]
    for mod, version in sorted(new['mods'].items()):
        if old['mods'].get(mod) != version:
            changed.append(f'mod {mod} {old["mods"].get(mod)} -> {version}')
            out += [f'game/mods/{mod}'] + ([f'site/mods/{mod}'] if site else [])
            if site and os.path.exists(os.path.join(kit, 'site/mods/index.json')):
                out.append('site/mods/index.json')
    # The page that the lobby names has the game's commit in its folder, so it goes with a new commit too.
    for engine, page in sorted(new['engines'].items()) if site else []:
        if old.get('engines', {}).get(engine) != page:
            changed.append(f'engine {engine} {old.get("engines", {}).get(engine)} -> {page}')
            out.append(f'site/engine/{engine}-{page}')
        elif new['game'] == old['game']:
            continue
        out.append(f'site/engine/{new["game"]}-{engine}')
    if old_maps == 'keep':
        # KEEP_MAPS=1 of deploy.sh: the place keeps its maps, as when the kit's are of work not yet released.
        changed.append('custom maps kept as the place has them (KEEP_MAPS=1)')
    elif maps_signature(kit) != old_maps:
        changed.append('custom maps')
        out.append('custom-maps')
    out = [p for i, p in enumerate(out) if os.path.exists(os.path.join(kit, p)) and p not in out[:i]]
    print('changed: ' + ('; '.join(changed) if changed else 'nothing but VERSION.txt'), file=sys.stderr)
    print('\n'.join(out))


def throttle(rate):
    rate = max(1, int(rate))
    start, sent = time.monotonic(), 0
    for chunk in iter(lambda: sys.stdin.buffer.read(256 * 1024), b''):
        sys.stdout.buffer.write(chunk)
        sent += len(chunk)
        ahead = sent / rate - (time.monotonic() - start)
        if ahead > 0:
            time.sleep(ahead)
    sys.stdout.buffer.flush()


if __name__ == '__main__':
    if len(sys.argv) in (5, 6) and sys.argv[1] == 'paths':
        paths(*sys.argv[2:])
    elif len(sys.argv) == 3 and sys.argv[1] == 'maps':
        print(maps_signature(sys.argv[2]))
    elif len(sys.argv) == 3 and sys.argv[1] == 'throttle':
        throttle(sys.argv[2])
    else:
        sys.exit(__doc__)
