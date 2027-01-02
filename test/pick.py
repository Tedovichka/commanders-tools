#!/usr/bin/env python3
"""Picks the suite cases a kit needs: a case runs only when its part of the code changed since the kit on which it last
passed. Nothing changed there: it is not run again.

  ./pick.py <kit: vNNN> [--native] [--mods] [--run] [--force]

What it does:
- It reads every run of the suite on the build host: test-runs/*/run.json gives the kit's commits, and <case>/result.json
  says whether the case passed.
- For each case of the tiers, it finds the newest run where that case passed. git diff on the editing machine, from that kit's
  commits to the new kit's, lists what changed.
- The case runs when a changed path falls in one of its parts (PARTS, CASES below), or when it never passed. Changes
  to docs and Markdown run nothing.
- A changed path that no part names runs unit and det4 (UNKNOWN), and is listed, so that the map can be completed.
- --native adds det32-wine, native and native-linux; --mods adds mod-<id> of the kit's mods, watch-contra and the matches
  of Contra with a scenario (contra-widow-jump, contra-laser-fence), each by its own parts.
- --run runs the picked cases on the build host: one suite.sh call per tier. --force is kept for the callers.
Cases run by name only (QA_BY_NAME of suite.py) are not picked: name them to suite.sh yourself.
"""
import argparse
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ENGINE = os.path.expanduser('~/work/GeneralsGameCode')
LOBBY = os.path.expanduser('~/work/Lobby-rc')
SSH = ['ssh', '-i', os.path.expanduser('~/.ssh/commanders_buildhost'), '-o', 'IdentitiesOnly=yes']
STATUS = 'https://play.commanders-online.net/api/status'

# The parts of the code: (repository, regular expression of paths). e is the engine (commanders/main), l the lobby.
PARTS = {
    'engine': ('e', r'^(Core|GeneralsMD|Generals)/'),
    'engine-tests': ('e', r'^Tests/'),
    'engine-net': ('e', r'^Core/GameEngine/(Source|Include)/GameNetwork/'),
    'engine-files': ('e', r'(FileSystem|ArchiveFile|BIGFile|LocalFile|/INI/|INI\.cpp|GameText|game-files)'),
    'engine-device': ('e', r'^(Core|GeneralsMD)/(Code/)?(GameEngineDevice|Libraries/Source/WWVegas)/'),
    'server-build': ('e', r'^(linux-server/|cmake/|CMakeLists\.txt|tools/build-all/)'),
    'web': ('e', r'^web/'),
    'web-page': ('e', r'^web/(page|tests/page)/'),
    'web-device': ('e', r'^web/(device|compat)/'),
    'native': ('e', r'^native/'),
    'lobby-server': ('l', r'^src/Lobby\.(Server|Contracts)/'),
    'lobby-settings': ('l', r'^web/src/(clientSettings|accountSettings|engine)\.ts|^web/src/ui/Settings\.tsx'),
    'lobby-folder': ('l', r'^web/src/(gameCheck|download|zipEntries)\.ts|^web/src/ui/(GameFolder|KeepGame)\.tsx'),
    'lobby-room': ('l', r'(Room|Bot|Slot)[A-Za-z]*\.(cs|tsx?)$'),
    # The bans of the players: the list, the chat without the banned ones, the page of the chat, and the hub's calls.
    'lobby-bans': ('l', r'(BanList|BanTests|LobbyHub|Chat[A-Za-z]*|Home)\.(cs|tsx?)$'),
    'lobby-match': ('l', r'(Match|Wait|Watch|Spectat|Result|Tunnel|Node)[A-Za-z]*\.(cs|tsx?)$'),
    'logic-contain': ('e', r'(Contain|Parachute|Unmanned|SpecialPower|ObjectStatus|UpgradeSync|Upgrade|CommandSet|ClientTrace)'),
    'logic-looks': ('e', r'(StructureCollapse|JetAIUpdate|FloatUpdate|DeployStyleAIUpdate|HackInternetAIUpdate|BattlePlanUpdate|'
                         r'MissileLauncherBuilding|SpecialAbilityUpdate|GameClient/Drawable\.cpp|ClientTrace)'),
    # The buttons of the Tedovichka Patch: the production queue, the control bar, the server's orders, its archives.
    'logic-tpatch': ('e', r'(ProductionUpdate|GUI/ControlBar/|GameLogicDispatch|ClientTrace|^tools/tedovichka-patch/)'),
    # The formations of a player: the server's groups and their speed, the letter of the client's drawables.
    'logic-formation': ('e', r'(GameLogic/AI/(AIGroup|AIStates)\.cpp|GameClient/Drawable\.cpp|CommandXlat|MetaEvent|ClientTrace)'),
    # What a player explored and his groups: the shroud, the scripts that reveal the map, the groups of Ctrl and a number.
    'logic-vision': ('e', r'(PartitionManager|ExploredRows|ScriptEngine/Script(Actions|Engine)\.cpp|/Squad\.|ClientTrace)'),
    # Who may select what: Object::isSelectable, the drones that SlavedUpdate keeps, the client's selection.
    'logic-select': ('e', r'(GameLogic/Object/Object\.cpp|SlavedUpdate|SelectionXlat|ClientTrace)'),
    # What the scripts of a map show: the popup of a message, the UI that the server's scripts send the clients.
    'logic-script-ui': ('e', r'(InGamePopupMessage|GameClient/InGameUI\.cpp|ScriptEngine/ScriptActions\.cpp|ClientTrace)'),
    # The checks of special powers at a place and the buildings they put down (sneak attack, laser fences of Contra).
    'logic-powers': ('e', r'(ActionManager|SpecialPower|BuildAssistant|ClientTrace)'),
    'lobby-web': ('l', r'^web/'),
    'lobby-tests': ('l', r'^tests/'),
    'lobby-mods': ('l', r'^(tools/mods/|src/Lobby\.Server/(games\.json|GameCatalog\.cs|Games\.cs)|web/src/mod[A-Za-z]*\.ts)'),
    'lobby-native': ('l', r'^web/src/(engine|native[A-Za-z]*)\.ts'),
    # The benchmark of the settings: the recordings of the games (benchmark.ts), the engine on the game of the run
    # (games.ts), the site's files of the recordings (BenchmarkFiles), and their tests.
    'lobby-bench': ('l', r'^web/src/(games|benchmark)\.ts|^web/tests/benchmark\.test\.ts|Benchmark[A-Za-z]*\.(cs|tsx?)$'),
}
# Changes that run nothing: documentation.
QUIET = r'(^docs/|\.md$|^LICENSE|^README|^\.github/|^tools/(client-trace|buildhost|benchmark)/|^src/Lobby\.Client|^tools/Lobby\.Client)'
# What a case covers, by parts.
MATCH = ['engine', 'server-build', 'web', 'lobby-server', 'lobby-web']
CASES = {
    'netauthority': ['engine', 'engine-tests', 'server-build'],
    'lobby': ['lobby-server', 'lobby-web', 'lobby-tests'],
    'engine-page': ['web-page'],
    'det4': ['engine', 'server-build'],
    # A game saved and loaded on the server goes on with the same logic CRCs (ServerSaves of the engine).
    'det4-save': ['engine', 'server-build'],
    # The seeks of a replay start from the keys that its match kept (ServerReplay, ServerSaves).
    'replay-keys': ['engine', 'server-build'],
    # C&C Generals as a mod of the Zero Hour engine: its data checked and a game of computer players to a winner.
    'generals-mod': ['engine', 'server-build', 'lobby-mods'],
    # Zero Hour Reforged as a mod: its data checked, its generals and talents at rank 10, a save of it.
    'zh-reforged': ['engine', 'server-build', 'lobby-mods'],
    'retaliation': ['engine', 'server-build'],
    # Overlords with something on top die before a client without a display, which keeps its world right.
    'overlord': ['engine', 'server-build'],
    # A game saved by the live server is loaded by the kit's and goes on as it was.
    'old-save': ['engine', 'server-build'],
    'det32-wine': ['engine'],
    'bot-surrender': MATCH, 'bot-lose': MATCH, 'two-reload': MATCH,
    # MAIN MENU on the results page that waits for the ending: the lobby drops the match (lobby.ts), no banner of it.
    'surrender-to-lobby': MATCH,
    # Save game of the menu of the match, the saved games of the Games page, RESUME and the load of the save on the server.
    'save-resume': MATCH,
    'save-exit': MATCH,
    # The explored map, the enemy's structures in the fog and the groups of Ctrl and a number, after a load and a reload.
    'save-vision': ['logic-vision', 'engine-net', 'web-page'],
    'save-vision-shroud': ['logic-vision', 'engine-net', 'web-page'],
    'save-vision-off': ['logic-vision', 'engine-net', 'web-page'],
    # The tab of a player against bots closes: his match ends as saved (MatchWaits, AuthoritativeServer), as does one he leaves for another.
    'solo-away': MATCH,
    'network-stall': ['engine-net', 'web', 'lobby-server'],
    'network-drop': ['engine-net', 'web', 'lobby-server'],
    'renderer-change': ['web-device', 'web-page', 'lobby-settings'],
    'resize-match': ['web-device', 'web-page'],
    'renderer-switch': ['web-device', 'web-page', 'lobby-settings'],
    # WebGPU by default and WebGL 2 where it does not start: the lobby's settings and the engine page's start.
    'renderer-default': ['web-device', 'web-page', 'lobby-settings'],
    'quick-bots': ['lobby-room'],
    # The host kicks and bans, the chat without the banned player and the list of the bans on the page of the chat.
    'kick-ban': ['lobby-room', 'lobby-bans'],
    'wait-ui': ['engine-net', 'lobby-match'],
    'watch-stream': ['engine-net', 'web-page', 'lobby-match'],
    'paradrop': ['logic-contain', 'engine-net'],
    'unmanned-enter': ['logic-contain', 'engine-net'],
    'hijack': ['logic-contain', 'engine-net'],
    'drone-select': ['logic-select', 'engine-net'],
    # Ctrl+F: the units of a formation move at one speed, and the client shows their letter.
    'formation': ['logic-formation', 'engine-net', 'web-page'],
    'popup-ok': ['logic-script-ui', 'engine-net'],
    'looks': ['logic-looks', 'engine-net'],
    'tpatch-buttons': ['logic-tpatch', 'engine-net', 'lobby-mods'],
    'deploy-start': ['lobby-web', 'lobby-server'],
    'folder-copy': ['web-page', 'lobby-folder', 'engine-files'],
    'keep': ['web-page', 'lobby-folder', 'engine-files'],
    'map-guard': ['web-page', 'lobby-folder', 'lobby-match'],
    'settings-restart': ['web-page', 'lobby-settings'],
    'native': ['native', 'engine-device', 'engine-files', 'lobby-native'],
    'native-linux': ['native', 'engine-device', 'engine-files', 'lobby-native'],
    # The app of the kit before on a desktop as a player has it: its update and the real pointer on the menu over the match.
    'desk-linux': ['native', 'engine-device', 'engine-files', 'lobby-native'],
    'desk-windows': ['native', 'engine-device', 'engine-files', 'lobby-native'],
    'watch-contra': ['lobby-mods', 'engine-files', 'web-page', 'engine-net'],
    # Zero Hour Reforged with the client of its own, from the lobby and back (the client itself is no part of these commits).
    'zhr-client': ['lobby-mods', 'web-page', 'engine-net', 'server-build'],
    'zhr-watch': ['lobby-mods', 'web-page', 'engine-net', 'server-build'],
    'zhrm-watch': ['lobby-mods', 'web-page', 'engine-net', 'server-build'],
    # The same played by a script in the kit's page and in the mod's own engine, and what differs (zh-reforged/client/lab).
    'zhr-tour': ['lobby-mods', 'engine-net', 'logic-looks', 'server-build'],
    # The cases of qa.mjs in a room of the mod: its engine has the menu, the pause, the saves and the score screen of its own.
    **{f'zhr-{case}': ['lobby-mods', 'lobby-match', 'web-page', 'engine-net', 'server-build']
       for case in ('save-resume', 'save-exit', 'solo-away', 'two-reload', 'two-surrender', 'two-pause', 'spectator', 'network-drop', 'resize-match')},
    # And of Zero Hour Remastered, whose rules are those of the Community Patch and whose engine draws by itself.
    **{f'zhrm-{case}': ['lobby-mods', 'lobby-match', 'web-page', 'engine-net', 'server-build']
       for case in ('save-resume', 'save-exit', 'solo-away', 'two-reload', 'two-surrender', 'two-pause', 'spectator', 'network-drop', 'resize-match',
                    'bot-surrender')},
    # Both in a browser without WebGPU, where their engines draw on WebGL 2 (every other case has such a twin by name too).
    **{f'{mod}-{case}-webgl': ['lobby-mods', 'web-page'] for mod in ('zhr', 'zhrm') for case in ('solo-away', 'two-reload', 'resize-match')},
    'contra-widow-jump': ['logic-contain', 'engine-net', 'lobby-mods'],
    'contra-laser-fence': ['logic-powers', 'engine-net', 'lobby-mods'],
    'bench-local': ['engine-net', 'web-page', 'lobby-settings', 'lobby-bench'],
}
# Every mod's match runs only when the mods' own code changed (the catalog, the downloads, the mod tooling). A change
# to how the engine or the page loads files runs one mod per way of loading (not every mod for a change
# that is not theirs): Contra (it hides archives, the most played) and ww2 (it replaces the game's archives).
# The other mods run by name only, when their own archives change (a new version of the mod).
MOD_PARTS = []
MOD_PATHS = {'contra': ['lobby-mods', 'engine-files', 'web-page', 'server-build'],
             'ww2': ['lobby-mods', 'engine-files', 'web-page', 'server-build']}
UNKNOWN = ['netauthority', 'lobby', 'engine-page', 'det4']


def buildhost_host():
    env = os.path.expanduser('~/.config/commanders/local.env')
    for line in open(env):
        if line.startswith('BUILDHOST_HOST='):
            return line.split('=', 1)[1].strip()
    sys.exit('no BUILDHOST_HOST in ' + env)


REMOTE = r'''
import json, os, subprocess, sys
R = os.path.expanduser('~/commanders-host/test-runs')
runs = []
for d in sorted(os.listdir(R)):
    try:
        run = json.load(open(f'{R}/{d}/run.json'))
    except Exception:
        continue
    passed = []
    for c in os.listdir(f'{R}/{d}'):
        try:
            if json.load(open(f'{R}/{d}/{c}/result.json')).get('pass'):
                passed.append(c)
        except Exception:
            pass
    runs.append({'run': d, 'kit': run.get('kitInfo', {}), 'passed': passed})
info = subprocess.run(['bash', '-c', '. ~/commanders-host/test/lib/common.sh; d="$(kit_dir "$(kit_path "$1")")"; kit_info "$d"; ls "$d/game/mods" 2>/dev/null | sed "s/^/mod=/"', 'x', sys.argv[1]],
                      capture_output=True, text=True).stdout
kit = {'mods': []}
for line in info.splitlines():
    k, _, v = line.partition('=')
    if k == 'mod':
        kit['mods'].append(v)
    elif k:
        kit[k] = v
print(json.dumps({'runs': runs, 'kit': kit}))
'''


def cases_of(message):
    """The cases a commit message names: its lines "Cases: a, b", wherever they stand. Not git's trailers
    (%(trailers:key=Cases)): those are only the lines of the last paragraph, and the commits put their Cases line above
    a blank line and Co-Authored-By. Git saw none of them, and every commit ran its cases by its paths (5 Nov)."""
    names = set()
    for line in message.splitlines():
        found = re.match(r'\s*Cases:\s*(.*)$', line)
        if found:
            names |= {c.strip() for c in found.group(1).split(',') if c.strip()}
    return names


def changed(repo, a, b, cache={}):
    """What changed between two commits of a repository: (paths, named), or None when either is unknown here.
    A commit that names its cases in a line of its message, "Cases: a, b" ("Cases: none" for none), gives those names
    and no paths: its author knows what the change can break better than its files do (a benchmark
    change in the network client's file ran the parachutes). The paths are those of the commits that name none."""
    key = (repo, a, b)
    if key not in cache:
        tree = ENGINE if repo == 'e' else LOBBY
        git = ['git', '-C', tree]
        if subprocess.run(git + ['cat-file', '-e', f'{a}^{{commit}}']).returncode or \
                subprocess.run(git + ['cat-file', '-e', f'{b}^{{commit}}']).returncode:
            cache[key] = None
            return None
        # One git log for the whole range: each commit as STX, its hash, a NUL, its whole message and a SOH, then the names
        # of its files (merges: those of their dense combined diff, as git show gives them). Messages hold any line.
        log = subprocess.run(git + ['log', '--format=%x02%H%x00%B%x01', '--name-only', '--diff-merges=dense-combined',
                                    f'{a}...{b}'], capture_output=True, text=True).stdout
        paths, named = set(), set()
        for entry in log.split('\x02'):
            sha, found, rest = entry.partition('\x00')
            if not found:
                continue
            message, _, files = rest.partition('\x01')
            names = cases_of(message)
            if names:
                named |= names - {'none'}
            else:
                paths |= set(files.split())
        cache[key] = (sorted(paths), named)
    return cache[key]


def parts_of(path, repo):
    if re.search(QUIET, path):
        return set()
    return {name for name, (r, rx) in PARTS.items() if r == repo and re.search(rx, path)}


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('kit')
    p.add_argument('--native', action='store_true')
    p.add_argument('--mods', action='store_true')
    p.add_argument('--run', action='store_true')
    p.add_argument('--force', action='store_true')
    args = p.parse_args()
    host = buildhost_host()
    data = json.loads(subprocess.run(SSH + [host, 'python3', '-', args.kit], input=REMOTE, capture_output=True,
                                     text=True, check=True).stdout)
    kit, runs = data['kit'], data['runs']
    if not kit.get('server') or not kit.get('lobby'):
        sys.exit(f'no commits for kit {args.kit} on the build host: {kit}')
    engine_new = {kit['server'], kit.get('web') or kit['server']}

    cases = {c: parts for c, parts in CASES.items()
             if args.native or c not in ('det32-wine', 'native', 'native-linux', 'desk-linux', 'desk-windows')}
    if not args.mods:
        for case in [c for c in cases if c.startswith(('zhr-', 'zhrm-')) or c in ('watch-contra', 'contra-widow-jump', 'contra-laser-fence')]:
            cases.pop(case)
    else:
        for mod in kit['mods']:
            if MOD_PATHS.get(mod, MOD_PARTS):
                cases[f'mod-{mod}'] = MOD_PATHS[mod]
                cases[f'bench-mod-{mod}'] = sorted({*CASES['bench-local'], 'lobby-mods', *MOD_PATHS[mod]})
    tier_of = {}
    sys.path.insert(0, os.path.join(HERE, 'lib'))
    import suite  # noqa: E402  the tiers of the suite, to call it by tier
    for tier, names in suite.TIERS.items():
        for name in names:
            tier_of.setdefault(name, tier)
    tier_of.update({'det32-wine': 'server', 'native': 'full', 'native-linux': 'full', 'desk-linux': 'full', 'desk-windows': 'full',
                    **{case: 'full' for case in suite.MOD_CHECKS}})

    pick, unmapped = {}, set()
    for case, parts in cases.items():
        passes = [r for r in reversed(runs) if case in r['passed']][:30]
        if not passes:
            pick[case] = 'never passed'
            continue
        # Skipped when any recent pass ran on code the same in the case's parts; else the newest pass says what changed.
        verdicts = []
        for last in passes:
            old = last['kit']
            hits, unknown_commit, stray = [], False, set()
            for repo, olds, news in (('e', {old.get('server'), old.get('web') or old.get('server')}, engine_new),
                                     ('l', {old.get('lobby')}, {kit['lobby']})):
                for a in olds:
                    for b in news:
                        if not a or not b or a == b:
                            continue
                        diff = changed(repo, a, b)
                        if diff is None:
                            unknown_commit = True
                            continue
                        paths, named = diff
                        if case in named:
                            hits.append(f'named by a commit ({repo})')
                        for path in paths:
                            found = parts_of(path, repo)
                            if found & set(parts):
                                hits.append(path)
                            elif not found and not re.search(QUIET, path):
                                stray.add(f'{repo}:{path}')
            verdicts.append((old, hits, unknown_commit, stray))
            if not hits and not unknown_commit:
                break
        old, hits, unknown_commit, stray = verdicts[-1] if not verdicts[-1][1] and not verdicts[-1][2] else verdicts[0]
        if unknown_commit:
            pick[case] = f'a commit of {old.get("version")} is unknown here'
        elif hits:
            unmapped |= stray
            pick[case] = f'{len(hits)} changed since {old.get("version")}: {", ".join(sorted(set(hits))[:3])}'
        else:
            unmapped |= stray
            print(f'skip  {case:18} passed on {old.get("version")}; nothing in its parts changed since')
    if unmapped:
        for case in UNKNOWN:
            pick.setdefault(case, 'a changed path that no part names')
    for case, why in pick.items():
        print(f'run   {case:18} {why}')
    for path in sorted(unmapped)[:20]:
        print(f'      unmapped: {path}')
    if not pick:
        print('nothing to run: every case passed on the same code')
        return
    by_tier = {}
    for case in pick:
        by_tier.setdefault(tier_of.get(case, 'full'), []).append(case)
    order = [t for t in ('unit', 'server', 'smoke', 'full') if t in by_tier]
    for tier in order:
        print(f'suite.sh {tier} --kit {args.kit} --cases {",".join(by_tier[tier])}')
    if not args.run:
        return
    # The live matches of the site do not hold the run back.
    # The unit tier builds and tests the kit's own sources, which sync.sh --sources puts there; the app cases take the
    # native tools of the same tree (native/buildhost/test of the kit's engine commit).
    native = any(c in ('native', 'native-linux', 'desk-linux', 'desk-windows') for cases in by_tier.values() for c in cases)
    if ('unit' in by_tier or native) and subprocess.run([os.path.join(HERE, 'sync.sh'), '--sources', args.kit]).returncode != 0:
        sys.exit('sync.sh --sources failed')
    # Every tier at once; each gets its own run folder, a second apart.
    procs = {}
    for tier in order:
        flags = ' --force' if args.force else ''
        cmd = f'cd ~/commanders-host/test && ./suite.sh {tier} --kit {args.kit}{flags} --cases {",".join(by_tier[tier])}'
        procs[tier] = subprocess.Popen(SSH + [host, cmd])
        time.sleep(1.2)
    failed = [tier for tier, proc in procs.items() if proc.wait() != 0]
    if failed:
        sys.exit(f'failed: {", ".join(failed)}')


if __name__ == '__main__':
    main()
