// The faults of a game node, on the staging lobby and its two nodes (the small one beside the lobby, "local", which takes the
// matches first, and the main one, "staging"), with no browser: a match of one test client against a bot, and playbacks.
//   node node-faults.mjs kill    the node of a running match is ended by SIGKILL, once while it runs and three times while its
//                                next host still loads: the match goes on, and one host of game servers is left for the node
//   node node-faults.mjs oom     the memory of the main node is bounded while a match and playbacks run on it: the kernel ends
//                                processes of the playbacks, the match and the node go on, nothing stays behind
//   node node-faults.mjs mods    a match of each of MODS, one after another, on the small node, whose memory holds fewer hosts of
//                                game servers than that: each match plays on, the kernel ends hosts alone and none again and
//                                again; once there was no match for IDLE_MIN minutes, the host of the default game is left alone
// CLIENTS: the test client of the build of the nodes (fake-clients). ACCOUNTS: the test's own accounts, made once (600).
import * as signalR from '@microsoft/signalr';
import dgram from 'node:dgram';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const env = process.env;
const BASE = env.LOBBY ?? 'http://127.0.0.1:5180';
const { CLIENTS, ACCOUNTS, OUT = '.' } = env;
const VM = ['-i', `${env.HOME}/.ssh/commanders_vm`, '-p', env.VM_PORT ?? '2223', '-o',
  `UserKnownHostsFile=${env.VM_HOSTS ?? `${env.HOME}/.ssh/known_hosts_staging_vm`}`, '-o', 'ConnectTimeout=10', 'commanders@127.0.0.1'];
const t0 = Date.now();
const log = (...parts) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}]`, ...parts);
const sleep = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));
const vm = (command) => execFileSync('ssh', [...VM, 'bash -s'], { input: command, encoding: 'utf8', timeout: 60000 }).trim();
let failures = 0;
const check = (ok, what) => {
  log(ok ? 'PASS' : 'FAIL', what);
  failures += ok ? 0 : 1;
};
async function until(what, seconds, condition) {
  for (const by = Date.now() + seconds * 1000; ;) {
    const got = await condition();
    if (got)
      return got;
    if (Date.now() > by) {
      check(false, `${what}: not within ${seconds} s`);
      return null;
    }
    await sleep(0.5);
  }
}

let build = '';
const headers = (token) => ({ 'Content-Type': 'application/json', 'X-Commanders-Build': build, ...(token ? { Authorization: `Bearer ${token}` } : {}) });

async function signIn(login) {
  const accounts = existsSync(ACCOUNTS) ? JSON.parse(readFileSync(ACCOUNTS, 'utf8')) : {};
  const known = accounts[login] ?? { password: randomBytes(18).toString('base64url') };
  const body = JSON.stringify({ login, password: known.password });
  if (!accounts[login]) {
    const made = await fetch(`${BASE}/api/auth/register`, { method: 'POST', headers: headers(), body });
    if (!made.ok)
      throw new Error(`${login}: register ${made.status} ${await made.text()}`);
    accounts[login] = known;
    writeFileSync(ACCOUNTS, JSON.stringify(accounts, null, 1));
    chmodSync(ACCOUNTS, 0o600);
  }
  const answer = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: headers(), body });
  if (!answer.ok)
    throw new Error(`${login}: sign-in ${answer.status}`);
  const { token } = await answer.json();
  const player = { login, token, ticket: null, ended: null };
  player.hub = new signalR.HubConnectionBuilder()
    .withUrl(`${BASE}/hub/lobby?build=${encodeURIComponent(build)}`, { accessTokenFactory: () => token, headers: { 'X-Commanders-Build': build } })
    .configureLogging(signalR.LogLevel.None).build();
  player.hub.on('GameStarting', (ticket) => { player.ticket = ticket; });
  player.hub.on('MatchEnded', (result) => { player.ended = result; });
  await player.hub.start();
  player.call = (method, ...args) => player.hub.invoke(method, ...args);
  if ((await player.call('GetState')).activeGame)
    await player.call('AbandonMatch');
  await player.call('LeaveRoom').catch(() => {});
  return player;
}

/** A match of the player against a bot, with a test client through the tunnel of the lobby. */
async function match(player, game, mapId = 'tournament-tundra') {
  const region = (await (await fetch(`${BASE}/api/regions`, { headers: headers(player.token) })).json())[0].id;
  await player.call('CreateRoom', { name: 'Node faults', mapId, game: game.id, region, password: randomBytes(9).toString('base64url'),
    settings: { startingCash: 10000, limitSuperweapons: false, allowSpectators: false, spectatorDelay: true, rated: false }, preset: 0 });
  await player.call('SetBot', 1, 0);
  await player.call('SetGame', game.id, 100);
  await player.call('SetMapProgress', 100);
  await player.call('SetChecks', null, 20);
  player.ticket = player.ended = null;
  const id = (await player.call('StartGame')).replaceAll('-', '');
  await until('a ticket', 30, () => player.ticket);
  const udp = dgram.createSocket('udp4');
  await new Promise((resolve) => udp.bind(0, '127.0.0.1', resolve));
  let peer = null;
  let socket = null;
  player.stop = () => {
    player.stopped = true;
    player.client.kill('SIGKILL');
    socket.close();
    udp.close();
  };
  player.stopped = false;
  const connect = () => {
    if (player.stopped)
      return;
    socket = new WebSocket(`${BASE.replace(/^http/, 'ws')}/play/${id}?token=${encodeURIComponent(player.ticket.token)}`);
    socket.binaryType = 'arraybuffer';
    socket.onmessage = (message) => peer && !player.stopped && udp.send(Buffer.from(message.data), peer.port, peer.address);
    socket.onclose = () => setTimeout(connect, 1000);
    socket.onerror = () => {};
  };
  udp.on('message', (data, from) => {
    peer = from;
    if (socket.readyState === WebSocket.OPEN)
      socket.send(data);
  });
  connect();
  const out = openSync(`${OUT}/node-faults-client.log`, 'a');
  // The test client gives up where the game of a player connects again: a new one comes with the ticket.
  player.join = () => {
    player.client?.kill('SIGKILL');
    peer = null;
    player.client = spawn(CLIENTS, ['--data', game.dataChecksum, '127.0.0.1', String(udp.address().port), '600', player.ticket.token], { stdio: ['pipe', out, out] });
  };
  player.join();
  return id;
}

/** Where a game runs and how far it is: the newest status file of it on the VM. */
function status(id) {
  const text = vm(`sudo sh -c 'cat /srv/commanders*-node/data/node-games-*/${id}/server.status.json 2>/dev/null' || true`);
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
const frame = (id) => status(id)?.logicFrame ?? -1;
const folder = (id) => vm(`sudo sh -c 'ls -d /srv/commanders*-node/data/node-games-*/${id}'`);
const unitOf = (path) => `${path.split('/')[2]}@${/node-games-([a-z]+)/.exec(path)[1]}`;
const show = (unit) => Object.fromEntries(vm(`systemctl show ${unit} -p MainPID,NRestarts,ActiveState,OOMPolicy,MemoryMax`).split('\n').map((l) => l.split('=')));
/** The processes of the game servers of a unit: the hosts by their command line, and all of them. */
const servers = (unit) => vm(`for p in $(cat /sys/fs/cgroup$(systemctl show ${unit} -p ControlGroup --value)/cgroup.procs); do tr '\\0' ' ' < /proc/$p/cmdline 2>/dev/null | sed "s/^/$p /"; echo; done | grep commanders-server | grep -v bwrap || true`)
  .split('\n').filter(Boolean).map((l) => ({ pid: Number(l.split(' ')[0]), line: l }));

async function goesOn(player, id, what) {
  const from = frame(id);
  await sleep(4);
  const to = frame(id);
  check(!player.ended && to > from && from >= 0, `${what}: the match goes on, frame ${from} to ${to}`);
}

async function kill(player, game) {
  const id = await match(player, game);
  await until('the match runs', 40, () => status(id)?.state === 'running');
  const unit = unitOf(folder(id));
  log(`match ${id} on ${unit}`, JSON.stringify(show(unit)));
  await goesOn(player, id, 'before');
  const before = show(unit);
  const hosts = servers(unit).length;
  log(`${hosts} processes of game servers`);
  vm(`sudo systemctl kill -s KILL --kill-whom=main ${unit}`);
  for (let i = 0; i < 3; ++i) {
    // Its next run, ended again while its host still loads.
    const last = show(unit).MainPID;
    await until('the node starts again', 20, () => { const { MainPID } = show(unit); return MainPID !== '0' && MainPID !== last; });
    await until('its host loads', 20, () => servers(unit).length > 0);
    await sleep(0.7);
    if (i < 2)
      vm(`sudo systemctl kill -s KILL --kill-whom=main ${unit}`);
  }
  await until('the host is ready again', 40, () => vm(`sudo journalctl -u ${unit} --since "@${Math.floor(Date.now() / 1000) - 25}" -o cat | grep -c 'is ready on' || true`) !== '0');
  await sleep(3);
  const after = show(unit);
  check(Number(after.NRestarts) >= Number(before.NRestarts) + 3, `the node was started again ${after.NRestarts - before.NRestarts} times`);
  const now = servers(unit);
  check(now.length === hosts, `${now.length} processes of game servers after, ${hosts} before`);
  for (const { line } of now.length === hosts ? [] : now)
    log('   ', line.slice(0, 200));
  log(vm(`sudo journalctl -u ${unit} --since "@${Math.floor(t0 / 1000)}" -o cat | grep -E 'still ran|left behind|ran on through' || true`));
  check(!player.ended && status(id)?.state === 'paused', 'the match waits for its player');
  player.join();
  await until('its player is back', 20, () => status(id)?.state === 'running');
  await goesOn(player, id, 'after');
  await player.call('AbandonMatch');
  player.stop();
  await until('the game server ends', 60, () => servers(unit).length === hosts - 1);
  check(servers(unit).length === hosts - 1, 'the game server of the match, which the node before started, is gone');
}

async function playback(player, replay) {
  const ticket = await player.call('WatchReplay', replay.matchId);
  const id = ticket.matchId.replaceAll('-', '');
  const auth = { 'X-Watch-Ticket': ticket.token, ...headers(player.token) };
  const stop = new AbortController();
  fetch(`${BASE}${ticket.relayPath}`, { headers: auth, signal: stop.signal }).then(async (answer) => {
    if (!answer.ok)
      log(`watch: ${answer.status}`);
    for await (const chunk of answer.body)
      void chunk;
  }).catch(() => {});
  await sleep(2);
  const control = await fetch(`${BASE}${ticket.relayPath.replace('/watch/', '/control/')}?paused=0&speed=8`, { headers: auth });
  log(`playback ${id} of ${replay.seconds} s: control ${control.status}`);
  return { id, stop: () => stop.abort() };
}

async function oom(player, viewers, game) {
  // The small node aside: the match and the playbacks share the main one.
  const local = vm('readlink /srv/commanders-local-node/current');
  const main = `commanders-node@${vm('readlink /srv/commanders-node/current')}`;
  vm(`sudo systemctl stop commanders-local-node@${local}`);
  try {
    await sleep(2);
    const id = await match(player, game);
    await until('the match runs', 40, () => status(id)?.state === 'running');
    const unit = unitOf(folder(id));
    check(unit === main, `the match is on ${unit}`);
    const quiet = servers(unit).length;
    const { replays } = await (await fetch(`${BASE}/api/replays?limit=50`)).json();
    const watchable = replays.filter((r) => r.canWatch).sort((a, b) => b.seconds - a.seconds);
    const before = show(unit);
    const playing = [];
    for (const viewer of viewers)
      playing.push(await playback(viewer, watchable[0]));
    await sleep(6);
    const group = `/sys/fs/cgroup$(systemctl show ${unit} -p ControlGroup --value)`;
    const memory = () => vm(`awk '/^(anon|shmem) /{s+=$2} END{print int(s/1048576)}' ${group}/memory.stat`);
    const used = Number(memory());
    log(`${servers(unit).length} processes, ${used} MB; the bound: ${used + 60} MB`);
    vm(`sudo systemctl set-property --runtime ${unit} MemoryMax=${used + 60}M MemorySwapMax=0`);
    await until('the kernel ends a process', 60, () => vm(`grep -w oom_kill ${group}/memory.events`) .split(' ')[1] !== '0');
    await sleep(10);
    log(vm(`grep -w oom_kill ${group}/memory.events; sudo journalctl -k --since "@${Math.floor(t0 / 1000)}" -o cat | grep -E 'Killed process|oom-kill:' | cut -c1-230 | tail -8`));
    const after = show(unit);
    check(after.MainPID === before.MainPID && after.NRestarts === before.NRestarts, `the node runs on: ${after.MainPID}, OOMPolicy ${after.OOMPolicy}`);
    await goesOn(player, id, 'after the memory ran out');
    for (const each of playing)
      each.stop();
    // A playback whose spectator went or whose game server is silent ends: nothing of it stays.
    await until('nothing of the playbacks stays', 100, () => servers(unit).length <= quiet);
    check(servers(unit).length <= quiet, `${servers(unit).length} processes of game servers after the playbacks, ${quiet} before; ${memory()} MB`);
    await goesOn(player, id, 'after the playbacks');
    await player.call('AbandonMatch');
    player.stop();
  } finally {
    vm(`sudo systemctl set-property --runtime ${main} MemoryMax=infinity MemorySwapMax=infinity; sudo systemctl start commanders-local-node@${local}`);
  }
}

async function mods(player, games) {
  const maps = await (await fetch(`${BASE}/api/maps`)).json();
  const unit = `commanders-local-node@${vm('readlink /srv/commanders-local-node/current')}`;
  const group = `/sys/fs/cgroup$(systemctl show ${unit} -p ControlGroup --value)`;
  const kills = () => Number(vm(`grep -w oom_kill ${group}/memory.events`).split(' ')[1]);
  const anon = () => vm(`awk '/^anon /{print int($2/1048576)}' ${group}/memory.stat`);
  // A game in a host has the command line of the host: the host itself is the one under the sandbox.
  const hosts = () => {
    const all = servers(unit).filter((p) => p.line.includes('-authoritativeServerHost'));
    const own = vm(`for p in ${all.map((p) => p.pid).join(' ')}; do grep -qs bwrap /proc/$(awk '{print $4}' /proc/$p/stat 2>/dev/null)/comm && echo $p; done; true`)
      .split('\n').map(Number);
    return all.filter((p) => own.includes(p.pid));
  };
  const journal = (what) => Number(vm(`sudo journalctl -u ${unit} --since "@${Math.floor(t0 / 1000)}" -o cat | grep -cE '${what}' || true`));
  const before = show(unit);
  const killsBefore = kills();
  log(`${unit}: bound ${Math.round(before.MemoryMax / 1048576)} MB, ${hosts().length} hosts, ${anon()} MB, ${killsBefore} killed before`);
  const last = process.env.MODS.split(',').pop();
  // The small node takes two games: the next match is on it only once the one before is gone, and its end has come.
  const quit = async () => {
    await player.call('AbandonMatch');
    player.stop();
    await until('the match before is gone', 40, async () => (await (await fetch(`${BASE}/api/status`)).json()).games === 0
      && servers(unit).length === hosts().length);
    await sleep(1);
  };
  for (const name of process.env.MODS.split(',')) {
    const mod = games.find((g) => g.id === name);
    const own = maps.filter((m) => m.games?.includes(name) && m.maxPlayers <= 4);
    const id = await match(player, mod, (own.length ? own : maps.filter((m) => !m.games && m.id === 'tournament-tundra'))[0].id);
    await until(`the match of ${name} runs`, 60, () => status(id)?.state === 'running');
    check(unitOf(folder(id)) === unit, `${name} on ${unit}`);
    // Its host loads beside it, which is when the memory runs out.
    await sleep(8);
    await goesOn(player, id, name);
    const scores = vm(`for p in ${servers(unit).map((p) => p.pid).join(' ')}; do echo $p $(sudo cat /proc/$p/oom_score_adj); done`);
    log(`${name}: ${servers(unit).length} processes, ${hosts().length} hosts, ${anon()} MB, ${kills() - killsBefore} killed`, JSON.stringify(scores));
    if (name === last) {
      // A second match of it, in its host.
      await quit();
      const again = await match(player, mod, own[0]?.id);
      await until('a second match of it runs', 60, () => status(again)?.state === 'running');
      await goesOn(player, again, `${name} again`);
    }
    await quit();
  }
  const ended = Date.now();
  const starts = journal('Started the host of game servers of');
  const killed = kills() - killsBefore;
  log(`${starts} hosts started, ${killed} processes killed, ${hosts().length} hosts, ${anon()} MB`);
  check(starts <= process.env.MODS.split(',').length + 2, `${starts} starts of hosts for ${process.env.MODS.split(',').length} games: none again and again`);
  const minutes = Number(process.env.IDLE_MIN ?? 10);
  await until('the hosts of the mods end', minutes * 60 + 90, async () => { await sleep(10); return hosts().length <= 1; });
  const left = hosts();
  log(`${Math.round((Date.now() - ended) / 1000)} s after the last match: ${left.length} hosts, ${anon()} MB`);
  check(left.length === 1 && left[0].line.includes('/game/patch '), 'the host of the default game is left alone');
  const after = show(unit);
  check(after.MainPID === before.MainPID, `the node ran on: ${after.MainPID}`);
}

const page = await (await fetch(`${BASE}/app/`)).text();
build = /\/app\/assets\/index-[^"']+\.js/.exec(page)?.[0] ?? '';
const games = await (await fetch(`${BASE}/api/games`)).json();
const game = games.find((g) => g.isDefault);
log(`${BASE}, ${build}, ${game.id} ${game.dataChecksum}`);
const player = await signIn('qafaults1');
try {
  if (process.argv[2] === 'kill')
    await kill(player, game);
  else if (process.argv[2] === 'oom')
    await oom(player, [await signIn('qafaults2'), await signIn('qafaults3')], game);
  else if (process.argv[2] === 'mods')
    await mods(player, games);
  else
    throw new Error('kill, oom or mods');
} catch (error) {
  check(false, error.stack ?? String(error));
}
if (player.client)
  player.client.kill('SIGKILL');
log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
