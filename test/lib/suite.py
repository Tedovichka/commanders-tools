"""The test suite of Commanders Online on the build host (README.md), run by suite.sh:
    suite.sh <tier> --kit <kit .tar.xz | vN | newest> [--cases a,b] [--jobs N] [--mods] [--native] [--force] [--keep]
Tiers: unit, server, smoke, full, bench (see TIERS). Writes ~/commanders-host/test-runs/<UTC time>-<kit>-<tier>/:
a folder per case (its logs and result.json), stands/ (the ephemeral stands, their logs), run.json, summary.json and
summary.md (case | pass/fail | seconds | finding). Exit 0 only when every case passed (a skipped case is no failure)."""
import argparse
import concurrent.futures as futures
import glob
import json
import os
import queue
import signal
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOME = os.path.expanduser('~')
LT = os.path.join(HOME, 'commanders-host')
RUNS = os.path.join(LT, 'test-runs')
ZH = os.path.realpath(os.path.expanduser('~/commanders-host/zh'))

# Each case and the seconds it took on v130 with the suite (for the order: the longest first, 4 Nov).
QA = {
    'bot-surrender': 24, 'bot-lose': 11, 'chat-line': 13, 'room-checks': 24,
    'two-surrender': 18, 'two-close-tab': 18, 'two-reload': 22, 'two-pause': 20, 'host-leaves': 17,
    'network-stall': 62, 'network-drop': 62, 'server-dies': 21, 'renderer-change': 25,
    'rematch': 39, 'lobby-restart': 42, 'lobby-restart-ended': 27, 'node-away': 56, 'spectator': 46,
    'guest-reloading': 20, 'esc-loop': 34, 'settings-live': 49, 'stale-end': 28,
    'wait-early': 37, 'wait-kick': 32, 'wait-timeout': 46, 'wait-four': 75, 'wait-times': 70, 'out-watch': 60, 'out-no-second': 60, 'rider-select': 70, 'quick-bots': 25, 'hud-spectator': 420,
    'wait-ui': 45, 'watch-stream': 40,
    'formation': 40,
    'kick-ban': 45,
    'worker-command-set': 45, 'paradrop': 50, 'drone-select': 60, 'popup-ok': 45, 'unmanned-enter': 60, 'hijack': 60, 'looks': 90, 'laser-beams': 60, 'laser-beams-webgpu': 80,
    # Not run yet, an estimate: two buttons of the Tedovichka Patch, a minute of the match after them.
    'tpatch-buttons': 120,
    # Not run yet, an estimate: Contra downloads into the browser (up to 300 s on a fresh profile), then a minute of a match.
    'contra-widow-jump': 300, 'contra-laser-fence': 300,
    # Not run yet, an estimate: a match of two started through a change of the site, the lobby restarted in it.
    'deploy-start': 120,
    'resize-match': 60,
    # Not run yet, an estimate: a match against a bot, SURRENDER, then 15 s in the lobby while the ending is held 5 s.
    'surrender-to-lobby': 40,
    # Not run yet, an estimate: a match against a bot saved, surrendered, resumed from the Games page and surrendered again.
    'save-resume': 90,
    # Not run yet, an estimate: a match against a bot ended by Save and exit, then resumed from the Games page and surrendered.
    'save-exit': 80,
    'save-vision': 60, 'save-vision-shroud': 60, 'save-vision-off': 70,
    # Not run yet, an estimate: 66 s of a match whose tab closes, then its save resumed and left for another match.
    'solo-away': 200,
    # Not run yet, an estimate: the download of the recording (25 MB), its 118 s and the engine's starts around it.
    'bench-local': 300,
    # Measurements by name: a run of the quick benchmark is about a minute with the engine's start after it.
    'bench-quick': 3600,
    'bench-profile': 600,
}
# rider-select only by name (--cases rider-select): the NetAuthority test NetAuthorityContainerSync holds the riders'
# swap and getting off; the case stays for a real mouse when the client's selection changes.
# The cases of the lobby's logic only by name too: it is tested through the hub in Lobby.Tests, and the rules of the waits
# in MatchWaits of NetAuthority, in ms. The browser keeps of them a whole match (bot-surrender), a rejoin
# (two-reload), the UI of the waits and the pause (wait-ui) and the stream of a spectator (watch-stream). See the README.
QA_BY_NAME = {'hud-spectator', 'rider-select', 'wait-early', 'wait-kick', 'wait-timeout', 'wait-four', 'wait-times', 'two-pause',
              'two-surrender', 'two-close-tab', 'host-leaves', 'room-checks', 'rematch', 'stale-end', 'lobby-restart',
              'lobby-restart-ended', 'server-dies', 'node-away', 'out-watch', 'out-no-second', 'guest-reloading', 'spectator'}
# What the unit tests of the web lobby and of the engine page hold now, only by name too: chat-line,
# esc-loop and stale-end are the lobby's frontend.test.ts; settings-live's dictionary to the game is there too, and its
# frames' costs are a measurement, for a look by name.
QA_BY_NAME |= {'chat-line', 'esc-loop', 'stale-end', 'settings-live'}
# laser-beams and laser-beams-webgpu only by name: what a renderer draws of the beams of laser weapons, for a change of
# lasers or of the renderers (the beams that did not show in v149/v150). In real time: a beam lasts 7 frames.
QA_BY_NAME |= {'laser-beams', 'laser-beams-webgpu'}
# worker-command-set only by name: the NetAuthority test NetAuthorityUpgradeSync holds how the client follows the GLA
# Worker's toggles between its real and fake buildings (05/11); the case presses them on the command bar of a real match.
QA_BY_NAME |= {'worker-command-set'}
# The Contra cases are MOD_CHECKS: --mods adds them to full.
QA_BY_NAME |= {'contra-widow-jump', 'contra-laser-fence'}
# bench-quick only by name: the client's frames in the benchmark of the settings for a list of settings, a measurement
# (QA_BENCH_RUNS, QA_VIEWPORT), on a stand of its own.
QA_BY_NAME |= {'bench-quick', 'bench-profile'}
OWN_STAND = {'server-dies', 'lobby-restart', 'lobby-restart-ended', 'node-away', 'network-stall', 'network-drop', 'deploy-start'}
# The settings of a case's own stand beyond the short timers. The network cases cut the page for the server's timeout
# and 5 s; the page then needs 5-10 s to take the player back (the banner, then its rejoin), which a rejoin window of
# 20 s from the moment he went silent does not leave: he would be counted out by the test's own timer.
OWN_STAND_ENV = {'network-stall': 'Lobby__RejoinWindowSeconds=60', 'network-drop': 'Lobby__RejoinWindowSeconds=60'}
# The stands run their games 4 times as fast as the real time (stand.sh TIME_SCALE). These cases measure real seconds
# against the game's (the panel after the server's lostAfter, the network's real timeouts against the rejoin window, a
# reloaded page back within the game's 20 s of waiting, which at 4 times are 5 real ones): each gets a stand of its own
# in real time.
REAL_TIME = {'wait-ui', 'network-stall', 'network-drop', 'wait-early', 'wait-kick', 'wait-timeout', 'wait-four', 'wait-times',
             'two-pause', 'two-reload', 'laser-beams', 'laser-beams-webgpu'}
# bench-quick and bench-profile measure the client's frames: a stand of their own, nothing else in their way. The benchmark
# of the settings is a recording that the client plays with no game server: bench-local needs none.
REAL_TIME |= {'bench-quick', 'bench-profile'}
# contra-widow-jump presses a power whose button the client enables by its own timer: the client's logic steps 30 times a
# real second and takes the server's ready frame as frames of its own (NetAuthorityEngine toLocal), so at 4 times the
# real time its button greyed four times as long as the 20 s of its recharge (v341: 29 % at frame 751, ready at 620).
REAL_TIME |= {'contra-widow-jump'}
# The client of Zero Hour Reforged itself, at the speed that players see.
REAL_TIME |= {'zhr-client', 'zhr-watch', 'zhrm-watch', 'zhr-tour'}
# The release checks (coord-*.mjs) that the cases of qa.mjs do not cover. Left out as duplicates: coord-chat-test
# (chat-line), coord-room-checks (room-checks), coord-staging-match (bot-surrender, renderer-change). Not here:
# coord-site-update (needs a second kit), coord-lobby-sizes (pictures only), coord-benchmark-strip and the case
# benchmark (a whole benchmark run: the bench tier), coord-gate-probe (a probe).
COORD = {'folder-copy': 3, 'keep': 100, 'renderer-switch': 46, 'renderer-default': 50, 'map-guard': 21, 'settings-account': 19,
         'settings-ui': 14, 'settings-keep': 39, 'download-gate': 9, 'settings-audit': 58, 'settings-restart': 20}
# Only by name as well: their logic is the unit tests of the web lobby (account-settings, client-settings, download) and
# of the engine page (web/tests/page: what the worker saves and when, the wasm counted; LobbySettingRules of the engine);
# settings-restart keeps the one thing only a browser shows, an engine that starts again with the settings just saved.
# The checks of mods, with --mods: a match of each mod of the kit and its second visit (mod-<id>; contra names
# mod-contra), and WATCH on a match of Contra from a browser without it (watch-contra, when the kit carries Contra).
# contra-widow-jump and contra-laser-fence (qa.mjs) play a match of Contra X with a scenario: a Widow that jumps and stays
# selectable, a laser fence of the Laser General that the server places. Only with --mods or by name, and only on a kit
# that carries Contra. zhr-client plays and zhr-watch
# watches Zero Hour Reforged with the client of its own, on a kit that carries it; zhr-tour compares it with the mod's own
# engine alone, order by order, for three armies.
# zhr-<case>: that case of qa.mjs in a room of Zero Hour Reforged (QA_GAME): its engine has the menu, the pause, the saves
# and the score screen of its own.
ZHR_QA = {f'zhr-{case}': case for case in ('save-resume', 'save-exit', 'solo-away', 'two-reload', 'two-surrender', 'two-pause',
                                           'spectator', 'network-drop', 'resize-match')}
# zhrm-<case>: the same in a room of Zero Hour Remastered, whose engine draws on a Direct3D 11 of its own.
ZHRM_QA = {f'zhrm-{case}': case for case in (*ZHR_QA.values(), 'bot-surrender')}
ENGINE_QA = {**{case: ('zh-reforged', 'Zero Hour Reforged', of) for case, of in ZHR_QA.items()},
             **{case: ('zh-remastered', 'Zero Hour Remastered', of) for case, of in ZHRM_QA.items()}}
# <case>-webgl: the same in a browser without WebGPU, where these engines draw on WebGL 2.
ENGINE_QA |= {f'{case}-webgl': of for case, of in ENGINE_QA.items()}
REAL_TIME |= set(ENGINE_QA)
# The first load of a map takes its engine 20 s and more on a busy machine, longer than the short waits of a stand; the
# players' own servers wait two and three minutes.
OWN_STAND_ENV |= {case: 'Lobby__WaitForPlayersSeconds=120 Lobby__RejoinWindowSeconds=90' for case in (*ENGINE_QA, 'zhr-client', 'zhr-watch', 'zhrm-watch')}
MOD_CHECKS = ['watch-contra', 'contra-widow-jump', 'contra-laser-fence', 'zhr-client', 'zhr-watch', 'zhrm-watch', 'zhr-tour', *ENGINE_QA]
# bench-mod-<id>: bench-local with that game's recording, in the engine that plays it; bench-mods has them all of the kit.
BENCH_MOD = 'bench-mod-'
MOD_ESTIMATE = 120
COORD_BY_NAME = {'settings-account', 'settings-ui', 'settings-keep', 'download-gate', 'settings-audit'}
UNIT = {'netauthority': 9, 'lobby': 13, 'engine-page': 3}
SERVER = {'det4': 10, 'det4-save': 25, 'replay-keys': 30, 'retaliation': 31, 'overlord': 62, 'old-save': 15, 'generals-mod': 60, 'zh-reforged': 45}
# det32, the same game with 32 players, only by name (--cases det32): det4 holds the CRC.
SERVER_BY_NAME = {'det32': 25}
# With --native: det32 of the kit's Windows engine against a baseline engine under Wine (server/det32-wine.sh).
SERVER_NATIVE = {'det32-wine': 60}
BENCH = ['gfx-webgl-high', 'gfx-webgpu-high', 'melee-webgl-high', 'melee-webgpu-high', 'bench-server']
# A/B of the bench tier, only by name (--cases): server commits (BENCH_SERVERS) or recordings on a page (GFX_PAGE,
# GFX_RECORDINGS) against each other, not a kit against its baseline; see bench/bench.sh.
AB = ['ab-server', 'ab-gfx', 'native-gfx']
SMOKE = ['bot-surrender', 'renderer-change', 'two-reload']
TIERS = {
    'unit': list(UNIT),
    'server': list(SERVER),
    'smoke': SMOKE,
    'full': [c for c in QA if c not in QA_BY_NAME] + [c for c in COORD if c not in COORD_BY_NAME],
    'bench': BENCH,
}
ESTIMATE = {**QA, **COORD, **UNIT, **SERVER, **SERVER_BY_NAME, **SERVER_NATIVE, 'watch-contra': 150, 'zhr-client': 150, 'zhr-watch': 150, 'zhrm-watch': 150, 'zhr-tour': 2700, **{case: QA[of] + 60 for case, (_, _, of) in ENGINE_QA.items()}, 'native': 300, 'native-linux': 300,
            'desk-linux': 300, 'desk-windows': 300}


def is_mod_case(case):
    return case.startswith('mod-')


def is_bench_mod(case):
    return case.startswith(BENCH_MOD)


def estimate(case):
    return MOD_ESTIMATE if is_mod_case(case) or is_bench_mod(case) else ESTIMATE.get(case, 60)


def bash(command, *args, env=None, capture=True):
    """A command of the suite's shell library (lib/common.sh sourced) on the host."""
    script = f'. "{HERE}/lib/common.sh"; {command}'
    return subprocess.run(['bash', '-c', script, 'suite', *args], env=env, text=True,
                          stdout=subprocess.PIPE if capture else None, stderr=subprocess.PIPE if capture else None)


def say(text):
    print(f'[{datetime.now(timezone.utc).strftime("%H:%M:%S")}] {text}', flush=True)


def kill_under(path):
    """Every process that has an argument in that folder (a case's browser, proxy or node that its runner left)."""
    me = os.getpid()
    # The folder whole, not as the start of another's name (det32 of det32-wine).
    folder = path.rstrip('/').encode()
    for pid in os.listdir('/proc'):
        if not pid.isdigit() or int(pid) == me:
            continue
        try:
            argv = open(f'/proc/{pid}/cmdline', 'rb').read().split(b'\0')
        except OSError:
            continue
        if any(a == folder or folder + b'/' in a for a in argv if a) and argv[0] not in (b'bash', b'/bin/bash', b'/usr/bin/bash'):
            try:
                os.kill(int(pid), signal.SIGKILL)
            except OSError:
                pass


class Run:
    def __init__(self, args):
        self.args = args
        self.tier = args.tier
        kit = bash('kit_path "$1"', args.kit).stdout.strip()
        if not kit or not os.path.isfile(kit):
            sys.exit(f'no kit {args.kit}')
        self.kit = kit
        say(f'kit {os.path.basename(kit)}')
        self.kit_dir = bash('kit_dir "$1"', kit).stdout.strip()
        info = dict(l.split('=', 1) for l in bash('kit_info "$1"', self.kit_dir).stdout.split() if '=' in l)
        self.info = info
        stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
        self.dir = os.path.join(RUNS, f'{stamp}-{info.get("version") or "kit"}-{self.tier}')
        os.makedirs(os.path.join(self.dir, 'stands'), exist_ok=True)
        open(os.path.join(self.dir, '.started'), 'w').close()
        self.results = {}
        self.stands = []
        self.lock = threading.Lock()
        self.jobs = max(1, args.jobs or 3)
        # SIGINT or SIGTERM: the running cases are killed, no new one starts, the stands go down (go's finally).
        self.procs = set()
        self.stopping = False
        signal.signal(signal.SIGINT, self.stop)
        signal.signal(signal.SIGTERM, self.stop)

    def stop(self, signum, frame):
        self.stopping = True
        say(f'stopping on signal {signum}')
        for proc in list(self.procs):
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except OSError:
                pass
        raise KeyboardInterrupt

    # The stands -----------------------------------------------------------------------------------------------------
    def stand_up(self, name, max_games=6, stand_env=''):
        env = dict(os.environ, STANDS_DIR=os.path.join(self.dir, 'stands'), MAX_GAMES=str(max_games),
                   STAND_ENV=(os.environ.get('STAND_ENV', '') + ' ' + stand_env).strip())
        for attempt in range(3):
            done = subprocess.run(['bash', f'{HERE}/stand.sh', 'up', name, 'auto', self.kit], env=env, text=True,
                                  stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            with open(os.path.join(self.dir, 'stands', f'{name}.up.log'), 'a') as f:
                f.write(done.stderr)
            if done.returncode == 0:
                path = done.stdout.strip().splitlines()[-1]
                with self.lock:
                    self.stands.append(path)
                say(f'stand {name}: {json.load(open(os.path.join(path, "stand.json")))["url"]}')
                return path
            time.sleep(2)
        raise RuntimeError(f'stand {name} did not come up: {done.stderr.strip()[-300:]}')

    def stand_down(self, path):
        subprocess.run(['bash', f'{HERE}/stand.sh', 'down', path], text=True, stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL)
        with self.lock:
            if path in self.stands:
                self.stands.remove(path)

    # The cases ------------------------------------------------------------------------------------------------------
    def command(self, case, stand, out):
        if case in QA:
            return ['bash', f'{HERE}/qa/run-case.sh', case, stand, out], 900
        if is_bench_mod(case):
            game = self.game_name(case[len(BENCH_MOD):])
            return ['env', f'QA_BENCH_GAMES={game}', f'QA_GAME={game}', 'bash', f'{HERE}/qa/run-case.sh', 'bench-local', stand, out], 900
        if case in ENGINE_QA:
            return ['env', f'QA_GAME={ENGINE_QA[case][1]}', *(['QA_GPU=webgl'] if case.endswith('-webgl') else []), 'bash', f'{HERE}/qa/run-case.sh', ENGINE_QA[case][2], stand, out], 900
        if case in COORD or case in MOD_CHECKS or is_mod_case(case):
            return ['bash', f'{HERE}/coord/run-coord.sh', case, stand, out], 7200 if case == 'zhr-tour' else 900
        if case == 'native-linux':
            return ['env', f'SUITE_MODS={1 if self.args.mods else 0}', 'bash', f'{HERE}/native/run-native-linux.sh', stand, out], 3000
        if case in ('desk-linux', 'desk-windows'):
            # The app of the kit before on a desktop as a player has it: its update, and the menu over the match clicked with the
            # real pointer (native/run-desk.sh).
            return ['bash', f'{HERE}/native/run-desk.sh', case.split('-')[1], stand, out], 1800
        if case == 'native':
            # With --mods, a kit that carries Contra also plays a match of it in the app (run-native.sh, step C).
            return ['env', f'SUITE_MODS={1 if self.args.mods else 0}', 'bash', f'{HERE}/native/run-native.sh', stand, out], 3000
        if case in UNIT:
            return ['bash', f'{HERE}/unit/unit.sh', case, self.kit_dir, out], 900
        if case == 'det4':
            return ['bash', f'{HERE}/server/det4.sh', self.kit_dir, out], 600
        if case == 'det4-save':
            # det4's game saved at frame 3000 and from its autosave, and loaded: the same CRCs and views as the game.
            return ['bash', f'{HERE}/server/det4-save.sh', self.kit_dir, out], 900
        if case == 'replay-keys':
            # The replay of det4's game with its keys: every seek ends, and the world after it is the match's.
            return ['bash', f'{HERE}/server/replay-keys.sh', self.kit_dir, out], 600
        if case == 'generals-mod':
            # C&C Generals on the Zero Hour engine, the mod generals of the kit: the check of its data, and a game of
            # computer players twice to a winner, the same CRCs (server/generals-mod.sh).
            return ['bash', f'{HERE}/server/generals-mod.sh', self.kit_dir, out], 1500
        if case == 'zh-reforged':
            # Zero Hour Reforged, the mod zh-reforged of the kit: the check of its data, the twelve generals at rank 10 with
            # their talents, each game twice, and a save (server/zh-reforged.sh).
            return ['bash', f'{HERE}/server/zh-reforged.sh', self.kit_dir, out], 1500
        if case == 'det32':
            return ['bash', f'{HERE}/server/det32.sh', self.kit_dir, out], 600
        if case == 'det32-wine':
            return ['bash', f'{HERE}/server/det32-wine.sh', self.kit_dir, out], 900
        if case == 'retaliation':
            return ['bash', f'{HERE}/server/retaliation.sh', self.kit_dir, out], 600
        if case == 'overlord':
            # Two battles of Overlords with bunkers, cannons and towers before clients without a display (server/overlord.sh).
            return ['bash', f'{HERE}/server/overlord.sh', self.kit_dir, out], 300
        if case == 'old-save':
            # The live server's save loaded by the kit's (server/old-save.sh); OLD= the live kit's commit.
            return ['bash', f'{HERE}/server/old-save.sh', self.kit_dir, out], 300
        if case.startswith('gfx-'):
            return ['bash', f'{HERE}/bench/bench.sh', 'gfx', case[4:], self.kit_dir, out], 1800
        if case.startswith('melee-'):
            # The melee of the kit's own protocol, site/benchmark/bench-gfx-p<N>-v2.bin.gz: an engine plays no recording
            # of another protocol, and its page then waits for nothing ("ready" for 7 minutes with bench-gfx-p15-v2 on
            # the engine of protocol 17, kit v311). A kit without one gets the recording of protocol 15, as before.
            own = sorted(glob.glob(f'{self.kit_dir}/site/benchmark/bench-gfx-p*-v2.bin.gz'))
            recording = os.path.basename(own[-1])[:-len('.bin.gz')] if own else 'bench-gfx-p15-v2'
            return ['bash', f'{HERE}/bench/bench.sh', 'gfx', case[6:], self.kit_dir, out, recording, 'melee'], 1800
        if case == 'bench-server':
            return ['bash', f'{HERE}/bench/bench.sh', 'server', self.kit_dir, out], 3600
        if case == 'native-gfx':
            return ['bash', f'{HERE}/bench/bench.sh', case, self.kit_dir, out], 2 * 3600
        if case in AB:
            return ['bash', f'{HERE}/bench/bench.sh', case, out], 4 * 3600
        raise ValueError(case)

    # The GPU of the build host takes an app case alone: a headless gamescope of native or native-linux beside the WebGL
    # of a browser case put the driver into Xid 51 and 154 (gamescope with bench-local), as two gamescopes did too. The app cases and the GPU measurements hold this lock alone (flock -x); the browser cases share
    # it (flock -s) and run beside each other as before.
    GPU_LOCK = os.path.expanduser('~/commanders-host/gpu.lock')
    GPU_ALONE = {'native', 'native-linux', 'native-gfx', 'desk-linux', 'desk-windows'}

    def gpu_wrap(self, case, cmd):
        if case in self.GPU_ALONE or case.startswith('gfx-') or case.startswith('melee-'):
            return ['flock', '-x', self.GPU_LOCK] + cmd
        if case in QA or case in COORD or case in MOD_CHECKS or is_mod_case(case) or is_bench_mod(case):
            return ['flock', '-s', self.GPU_LOCK] + cmd
        return cmd

    def run_case(self, case, stand=None):
        out = os.path.join(self.dir, case)
        os.makedirs(out, exist_ok=True)
        if self.stopping:
            self.fail(case, 'the run was stopped before the case')
            return self.results[case]
        cmd, limit = self.command(case, stand, out)
        cmd = self.gpu_wrap(case, cmd)
        # A case under the GPU lock may wait for the others first: an app case for the browser cases, a browser case for
        # the app cases (v232: quick-bots, watch-stream and settings-restart waited 15 minutes for native and native-linux
        # and were stopped at their 900 s).
        if cmd[:1] == ['flock']:
            limit += 2400
        t0 = time.time()
        say(f'{case} starts' + (f' on {os.path.basename(stand)}' if stand else ''))
        with open(os.path.join(out, 'runner.out'), 'w') as log:
            proc = subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
            with self.lock:
                self.procs.add(proc)
            try:
                proc.wait(timeout=limit)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.wait()
                log.write(f'\nthe suite stopped the case after {limit} s\n')
            finally:
                with self.lock:
                    self.procs.discard(proc)
        kill_under(out)
        seconds = round(time.time() - t0, 1)
        path = os.path.join(out, 'result.json')
        try:
            result = json.load(open(path))
        except (OSError, ValueError):
            tail = open(os.path.join(out, 'runner.out'), errors='replace').read().strip().splitlines()[-4:]
            result = {'case': case, 'status': 'fail', 'pass': False, 'findings': ['no result.json: ' + ' | '.join(tail)[-400:]],
                      'notes': [], 'dir': out}
        result['seconds'] = seconds
        result['stand'] = os.path.basename(stand) if stand else None
        with self.lock:
            self.results[case] = result
        first = (result.get('findings') or result.get('notes') or [''])[0]
        say(f'{case} {result["status"].upper()} in {seconds:.0f} s{": " + first[:160] if first else ""}')
        return result

    # The tiers ------------------------------------------------------------------------------------------------------
    def cases(self):
        wanted = TIERS[self.tier]
        if self.args.cases:
            wanted = ['mod-contra' if c.strip() == 'contra' else c.strip() for c in self.args.cases.split(',') if c.strip()]
            if 'bench-mods' in wanted:
                wanted = [c for c in wanted if c != 'bench-mods'] + [f'{BENCH_MOD}{m}' for m in self.mods()]
            unknown = [c for c in wanted if c not in ESTIMATE and not is_mod_case(c) and not is_bench_mod(c) and c not in BENCH and c not in AB]
            if unknown:
                sys.exit(f'unknown cases: {", ".join(unknown)}; known: {", ".join(list(ESTIMATE) + BENCH + AB)}, mod-<id>, bench-mod-<id>, bench-mods')
        if self.tier != 'bench' and any(c in AB for c in wanted):
            sys.exit('ab-server, ab-gfx and native-gfx measure: only in the bench tier (suite.sh bench --kit newest --cases ab-server)')
        if self.tier == 'full' and not self.args.cases:
            if self.args.mods:
                wanted.extend(f'mod-{m}' for m in self.mods())
                wanted.extend(f'{BENCH_MOD}{m}' for m in self.mods())
                wanted.extend(MOD_CHECKS)
            if self.args.native:
                wanted.append('native')
                wanted.append('native-linux')
                wanted.append('desk-linux')
                wanted.append('desk-windows')
        if self.tier == 'server' and not self.args.cases and self.args.native:
            wanted.append('det32-wine')
        return wanted

    def parallel(self, cases):
        with futures.ThreadPoolExecutor(len(cases)) as pool:
            list(pool.map(self.run_case, cases))

    def on_stands(self, cases, shared):
        """The cases on `shared` stands, each running one case at a time (the longest first); a case that kills or
        restarts what its stand runs gets a stand of its own, which goes down after it."""
        order = sorted(cases, key=lambda c: -estimate(c))
        work = queue.Queue()
        for c in order:
            work.put(c)
        with futures.ThreadPoolExecutor(shared) as pool:
            stands = list(pool.map(lambda i: self.stand_up(f's{i + 1}'), range(shared)))

        def worker(stand):
            while not self.stopping:
                try:
                    case = work.get_nowait()
                except queue.Empty:
                    return
                if is_mod_case(case) and case[4:] not in self.mods():
                    self.skip(case, f'the kit carries no mod {case[4:]}')
                    continue
                if is_bench_mod(case) and case[len(BENCH_MOD):] not in self.mods():
                    self.skip(case, f'the kit carries no mod {case[len(BENCH_MOD):]}')
                    continue
                needs = ENGINE_QA[case][0] if case in ENGINE_QA else 'zh-remastered' if case.startswith('zhrm-') else 'zh-reforged' if case.startswith('zhr-') else 'contra'
                if case in MOD_CHECKS and needs not in self.mods():
                    self.skip(case, f'the kit carries no {needs}')
                    continue
                if case in OWN_STAND or case in REAL_TIME:
                    env = ' '.join(e for e in (OWN_STAND_ENV.get(case, ''), 'Lobby__GameServer__TimeScale=1' if case in REAL_TIME else '') if e)
                    try:
                        own = self.stand_up(f'own-{case}', max_games=2, stand_env=env)
                    except RuntimeError as error:
                        self.fail(case, str(error))
                        continue
                    try:
                        self.run_case(case, own)
                    finally:
                        self.stand_down(own)
                else:
                    self.run_case(case, stand)

        threads = [threading.Thread(target=worker, args=(s,), daemon=True) for s in stands]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

    def concurrent_on_one(self, cases):
        """The smoke: one stand, all its cases at once (--jobs, when given, limits how many)."""
        stand = self.stand_up('smoke')
        with futures.ThreadPoolExecutor(self.jobs) as pool:
            list(pool.map(lambda c: self.run_case(c, stand), cases))

    def mods(self):
        """The ids of the mods the kit carries (game/mods/<id>/mod.json)."""
        return sorted(os.path.basename(os.path.dirname(p)) for p in glob.glob(os.path.join(self.kit_dir, 'game', 'mods', '*', 'mod.json')))

    def game_name(self, mod):
        """A game of the kit as the lobby names it (lobby-server/games.json)."""
        with open(os.path.join(self.kit_dir, 'lobby-server', 'games.json'), encoding='utf-8-sig') as f:
            games = json.load(f)
        games = games if isinstance(games, list) else games.get('games', [])
        return next((g['name'] for g in games if g.get('id') == mod), mod)

    def skip(self, case, why):
        os.makedirs(os.path.join(self.dir, case), exist_ok=True)
        self.results[case] = {'case': case, 'status': 'skip', 'pass': True, 'seconds': 0, 'findings': [], 'notes': [why]}
        say(f'{case} SKIP: {why}')

    def fail(self, case, why):
        self.results[case] = {'case': case, 'status': 'fail', 'pass': False, 'seconds': 0, 'findings': [why], 'notes': []}
        say(f'{case} FAIL: {why}')

    def go(self):
        cases = self.cases()
        # Every case at once, each on a stand of its own, unless --jobs limits it; the
        # bench measures one at a time under its lock anyway.
        if self.tier != 'bench':
            self.jobs = max(1, min(self.args.jobs or len(cases), len(cases)))
        load = open('/proc/loadavg').read().split()[:3]
        vm = subprocess.run(['timeout', '10', 'podman', 'stats', '--no-stream', '--format', '{{.CPUPerc}}', 'commanders-vm'],
                            text=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL).stdout.strip()
        meta = {'tier': self.tier, 'kit': self.kit, 'kitInfo': self.info, 'cases': cases, 'jobs': self.jobs,
                'started': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'load': load, 'nodeVm': vm,
                'cpus': os.environ.get('CPUS', '0-15,22-27')}
        json.dump(meta, open(os.path.join(self.dir, 'run.json'), 'w'), indent=1)
        say(f'{self.tier}: {len(cases)} cases into {self.dir} (load {" ".join(load)}, node VM {vm or "?"})')
        t0 = time.time()
        try:
            if self.tier in ('unit', 'server'):
                self.parallel(cases)
            elif self.tier == 'bench':
                for case in cases:   # one measurement at a time, each under the lock
                    self.run_case(case)
            else:
                if any(c in QA or c in COORD or is_mod_case(c) or is_bench_mod(c) or c in (*MOD_CHECKS, 'native', 'native-linux') for c in cases):
                    subprocess.run(['distrobox', 'enter', 'commanders-web', '--', 'true'], stdout=subprocess.DEVNULL,
                                   stderr=subprocess.DEVNULL)
                if self.tier == 'smoke':
                    self.concurrent_on_one(cases)
                else:
                    self.on_stands(cases, min(self.jobs, len(cases)))
        except KeyboardInterrupt:
            self.stopping = True
        finally:
            if self.stopping:
                kill_under(self.dir)
            if not self.args.keep or self.stopping:
                for stand in list(self.stands):
                    self.stand_down(stand)
        wall = round(time.time() - t0, 1)
        self.summary(cases, wall, meta)
        return 0 if all(self.results.get(c, {}).get('pass') for c in cases) else 1

    def summary(self, cases, wall, meta):
        # Whatever wrote into the Steam folder during the run, which cannot be the suite's (its programs run with the
        # folder read only): another stand or session, named for whoever looks.
        written = bash('find "$ZH" -maxdepth 3 -newer "$1" 2>/dev/null | head -5', os.path.join(self.dir, '.started')).stdout.split('\n')
        written = [w for w in written if w]
        rows = [self.results.get(c, {'case': c, 'status': 'fail', 'pass': False, 'seconds': 0,
                                     'findings': ['the case did not run'], 'notes': []}) for c in cases]
        passed = sum(1 for r in rows if r['status'] == 'pass')
        failed = sum(1 for r in rows if r['status'] == 'fail')
        skipped = sum(1 for r in rows if r['status'] == 'skip')
        summary = {**meta, 'wallSeconds': wall, 'passed': passed, 'failed': failed, 'skipped': skipped,
                   'caseSeconds': round(sum(r.get('seconds') or 0 for r in rows), 1), 'steamFolderWritten': written,
                   'results': rows}
        json.dump(summary, open(os.path.join(self.dir, 'summary.json'), 'w'), indent=1)
        info = self.info
        lines = [f'# {self.tier}: {"PASS" if failed == 0 else "FAIL"}, {os.path.basename(self.kit)}', '',
                 f'Kit {info.get("version")}: server {info.get("server")}, web {info.get("web")}, lobby {info.get("lobby")}. '
                 f'{passed} passed, {failed} failed, {skipped} skipped; {wall:.0f} s wall, {summary["caseSeconds"]:.0f} s of cases, '
                 f'{self.jobs} jobs; load {" ".join(meta["load"])} at the start, node VM {meta["nodeVm"] or "?"}.', '',
                 '| case | result | seconds | finding |', '|---|---|---|---|']
        for r in rows:
            text = '; '.join(r.get('findings') or []) or '; '.join(n for n in r.get('notes') or [] if n)
            text = text.replace('|', '\\|').replace('\n', ' ')
            lines.append(f'| {r["case"]} | {r["status"]} | {r.get("seconds") or 0:.0f} | {text[:400]} |')
        if written:
            lines += ['', f'Written into the Steam folder during the run, not by the suite: {", ".join(written)}']
        open(os.path.join(self.dir, 'summary.md'), 'w').write('\n'.join(lines) + '\n')
        print('\n'.join(lines))
        print(self.dir)


def main():
    parser = argparse.ArgumentParser(prog='suite.sh', description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('tier', choices=list(TIERS))
    parser.add_argument('--kit', required=True)
    parser.add_argument('--cases', default='')
    parser.add_argument('--jobs', type=int, default=0, help='stands (cases) at once; all of them by default')
    parser.add_argument('--mods', action='store_true', help='full: a match of Contra when the kit carries it')
    parser.add_argument('--native', action='store_true', help='full: the native client MVP (GPU and Proton); server: det32-wine (Wine)')
    parser.add_argument('--force', action='store_true', help='kept for the callers: the suite no longer waits for live matches')
    parser.add_argument('--keep', action='store_true', help='leave the stands running after the run (for a look)')
    args = parser.parse_args()
    # Neither another game or app on the host nor the live matches of the site stop the suite: it runs beside them.
    run = Run(args)
    sys.exit(run.go())


if __name__ == '__main__':
    main()
