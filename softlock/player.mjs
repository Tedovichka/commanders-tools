// Scripted players of the lobby for the softlock tests: each signs in, keeps the hub of the lobby and logs what the
// lobby tells it, and plays its games with a test client of the game server (fake-clients), which it can kill, stop
// and start again. The stand is stand.sh; the scenarios are scenarios.mjs.
import * as signalR from '@microsoft/signalr';
import { spawn, execFileSync } from 'node:child_process';
import dgram from 'node:dgram';
import { existsSync, readFileSync, writeFileSync, openSync, realpathSync, readdirSync, readlinkSync } from 'node:fs';

export const BASE = process.env.LOBBY ?? 'http://127.0.0.1:8670';
// The real path, which the command lines of the game servers show (/home is /var/home on an atomic Fedora host).
export const STAND = realpathSync(process.env.STAND ?? `${process.env.HOME}/commanders-host/softlock`);
export const CLIENTS = process.env.CLIENTS ?? `${process.env.HOME}/commanders-host/bench/server/bin/96a39577/fake-clients`;
export const MATCH_STATES = ['Starting', 'Running', 'Paused', 'Finished', 'Abandoned'];
const start = Date.now();
export const now = () => ((Date.now() - start) / 1000).toFixed(1);
export const log = (...parts) => console.log(`[${now().padStart(6)}]`, ...parts);
export const sleep = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

/** Waits until a check is true, polling every half second; false when the time runs out. */
export async function until(check, seconds, what = '') {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    if (await check())
      return true;
    await sleep(0.5);
  }
  if (what)
    log(`TIMEOUT after ${seconds} s: ${what}`);
  return false;
}

// The test clients die with the scenario that started them, whatever way it ends.
const children = new Set();
process.on('exit', () => {
  for (const child of children) {
    try {
      child.kill('SIGKILL');
    } catch {
      // gone
    }
  }
});

export class Player {
  constructor(login) {
    this.login = login;
    this.ticket = null;
    this.ended = null;
    this.client = null;
    this.events = [];
  }

  async signIn() {
    const headers = { 'Content-Type': 'application/json' };
    const body = JSON.stringify({ login: this.login, password: 'softlock-test-1' });
    // A test account of the stand: made the first time, signed in after.
    await fetch(`${BASE}/api/auth/register`, { method: 'POST', headers, body });
    const answer = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers, body });
    if (!answer.ok)
      throw new Error(`${this.login}: sign-in ${answer.status} ${await answer.text()}`);
    this.token = (await answer.json()).token;
    this.hub = new signalR.HubConnectionBuilder()
      .withUrl(`${BASE}/hub/lobby`, { accessTokenFactory: () => this.token })
      .configureLogging(signalR.LogLevel.None)
      .build();
    this.hub.on('GameStarting', (ticket) => {
      this.ticket = ticket;
      this.event('GameStarting', `match ${ticket.matchId.slice(0, 8)} slot ${ticket.slot} at ${ticket.host}:${ticket.port}`);
    });
    this.hub.on('MatchEnded', (result) => {
      this.ended = { at: Number(now()), result };
      const players = result.players.map((p) => `${p.login || 'bot' + (p.bot ?? '')}:${p.won ? 'won' : 'lost'}`).join(' ');
      this.event('MatchEnded', `${MATCH_STATES[result.state]}${result.serverFailed ? ' serverFailed' : ''} rated=${result.rated} [${players}]`);
    });
    this.hub.on('MatchChanged', (match) => {
      if (this.ticket && match.id === this.ticket.matchId)
        this.event('MatchChanged', MATCH_STATES[match.state]);
    });
    for (const name of ['RoomsChanged', 'RoomChanged', 'RoomClosed', 'Chat', 'PresenceChanged', 'MatchesChanged', 'ServersChanged', 'SiteUpdated'])
      this.hub.on(name, () => {});
    this.hub.onclose(() => this.event('hub', 'closed'));
    await this.hub.start();
    return this;
  }

  /** The hub again, as the page does after the lobby restarted: the ticket and the ending stay. */
  async reconnect() {
    try {
      await this.hub?.stop();
    } catch {
      // gone
    }
    await this.signIn();
    this.event('hub', 'connected again');
  }

  event(kind, text) {
    this.events.push({ at: Number(now()), kind, text });
    log(`${this.login}: ${kind} ${text}`);
  }

  call(method, ...args) {
    return this.hub.invoke(method, ...args);
  }

  /** What the lobby says of this player now: in a match (the ticket of GetState), the wait for a rejoin, the capacity. */
  async state() {
    const s = await this.call('GetState');
    return {
      inMatch: s.activeGame ? s.activeGame.matchId.slice(0, 8) : null,
      rejoinSeconds: s.rejoinSeconds,
      freeGames: s.servers?.freeGames,
      matches: s.matches.map((m) => `${m.id.slice(0, 8)}:${MATCH_STATES[m.state]}`),
      room: s.myRoom ? s.myRoom.id.slice(0, 8) : null,
    };
  }

  async logState(label = '') {
    const s = await this.state();
    log(`${this.login}: state${label ? ' ' + label : ''}: inMatch=${s.inMatch} rejoinSeconds=${s.rejoinSeconds} freeGames=${s.freeGames} matches=[${s.matches.join(' ')}] room=${s.room}`);
    return s;
  }

  /**
   * The tunnel of the lobby for a ticket that says so, as the browser has it: the test client sends its UDP to a
   * port here, and each datagram goes as a message of the WebSocket /play/<match>?token=, which comes back the same
   * way. A WebSocket that closes opens again every 2 s, as the client of the game does after a lobby restart.
   */
  async openTunnel(ticket) {
    const udp = dgram.createSocket('udp4');
    await new Promise((resolve) => udp.bind(0, '127.0.0.1', resolve));
    const tunnel = { udp, socket: null, peer: null, closed: false, opens: 0 };
    const url = `${BASE.replace(/^http/, 'ws')}/play/${ticket.matchId.replaceAll('-', '')}?token=${encodeURIComponent(ticket.token)}`;
    const connect = () => {
      if (tunnel.closed)
        return;
      const socket = new WebSocket(url);
      socket.binaryType = 'arraybuffer';
      socket.onopen = () => {
        tunnel.opens += 1;
        if (tunnel.opens > 1)
          this.event('tunnel', `open again (${tunnel.opens})`);
      };
      socket.onmessage = (message) => {
        if (tunnel.peer && !tunnel.closed)
          udp.send(Buffer.from(message.data), tunnel.peer.port, tunnel.peer.address);
      };
      socket.onclose = (closed) => {
        if (tunnel.socket === socket && !tunnel.closed) {
          this.event('tunnel', `closed (${closed.code}), again in 2 s`);
          setTimeout(connect, 2000);
        }
      };
      socket.onerror = () => {};
      tunnel.socket = socket;
    };
    udp.on('message', (data, from) => {
      tunnel.peer = from;
      if (tunnel.socket?.readyState === WebSocket.OPEN)
        tunnel.socket.send(data);
    });
    connect();
    tunnel.close = () => {
      if (tunnel.closed)
        return;
      tunnel.closed = true;
      tunnel.socket?.close();
      udp.close();
    };
    return tunnel;
  }

  /** The test client of this player's ticket, or of the ticket given. */
  async startClient(ticket = this.ticket, seconds = 3600) {
    const checksum = dataChecksum(ticket.matchId);
    const out = openSync(`${STAND}/client-${this.login}.log`, 'a');
    let [host, port] = [ticket.host, ticket.port];
    if (ticket.tunnel) {
      this.tunnel?.close();
      this.tunnel = await this.openTunnel(ticket);
      [host, port] = ['127.0.0.1', this.tunnel.udp.address().port];
    }
    this.client = spawn(CLIENTS, ['--data', checksum, host, String(port), String(seconds), ticket.token],
      { stdio: ['pipe', out, out], detached: false });
    children.add(this.client);
    this.event('client', `started (pid ${this.client.pid}) for slot ${ticket.slot}`);
    return this.client;
  }

  /** kill: 'SIGKILL' (crash), 'SIGSTOP' / 'SIGCONT' (a network cut and its end), 'SIGINT' (leaves the game on purpose). */
  signalClient(signal) {
    if (!this.client)
      return;
    // A game that crashes or closes takes its tunnel with it; a cut network leaves the WebSocket to its timeouts.
    if (signal === 'SIGKILL')
      this.tunnel?.close();
    try {
      process.kill(this.client.pid, signal);
    } catch {
      // gone
    }
    this.event('client', signal);
  }

  /** A vote of the game from this player's client: kick, wait, pause or resume, about a player index. */
  vote(kind, playerIndex) {
    this.client?.stdin.write(`vote ${kind} ${playerIndex}\n`);
    this.event('client', `vote ${kind} ${playerIndex}`);
  }

  /** The client leaves the game on purpose, as a player who closes it. */
  leave() {
    this.client?.stdin.write('leave\n');
    this.event('client', 'leave');
  }

  async close() {
    this.signalClient('SIGKILL');
    try {
      await this.hub?.stop();
    } catch {
      // gone
    }
  }
}

/** The checksum of the data that the game server of a match reported, which its clients must tell. */
export function dataChecksum(matchId) {
  const path = `${matchDir(matchId)}/server.cfg.log`;
  const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const found = /the data of the game have the checksum ([0-9A-Fa-f]+)/.exec(text);
  return found ? found[1] : '0';
}

export function matchDir(matchId) {
  // A game on the node of the stand has its folder there.
  const id = matchId.replaceAll('-', '');
  const onNode = `${STAND}/node-data/node-games/${id}`;
  return existsSync(onNode) ? onNode : `${STAND}/data/matches/${id}`;
}

/** The status of the game server of a match, as the lobby reads it. */
export function serverStatus(matchId) {
  const path = `${matchDir(matchId)}/server.status.json`;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * The process of the game server of a match, or 0. The lobby forks its game servers from a host process
 * (-authoritativeServerHost), so they all have its command line: the one of a match has the files of its folder open.
 */
export function serverPid(matchId) {
  // The game servers run in a sandbox (bwrap), whose paths may differ from ours: the folder of the match by its name.
  const folder = `/${matchId.replaceAll('-', '')}/`;
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry))
      continue;
    try {
      const command = readFileSync(`/proc/${entry}/cmdline`, 'utf8');
      // A game server (never the lobby, which may hold a file of the folder open too).
      if (!command.includes('/softlock/') || !command.includes('/game/commanders-server'))
        continue;
      for (const fd of readdirSync(`/proc/${entry}/fd`)) {
        if (readlinkSync(`/proc/${entry}/fd/${fd}`).includes(folder))
          return Number(entry);
      }
    } catch {
      // gone, or not ours
    }
  }
  return 0;
}

/** The lines of the log of the game server of a match that say how it went for the players. */
export function serverLog(matchId, pattern = /game started|game result|lost the connection|left the game|rejoin|waits|nobody|game ended|refused|gave the match up|paused|resumed|kicked|vote/) {
  const path = `${matchDir(matchId)}/server.cfg.log`;
  if (!existsSync(path))
    return [];
  return readFileSync(path, 'utf8').split('\n').filter((line) => pattern.test(line));
}

/** The scenario of the next game of the stand's lobby (next-game-scenario.txt), which one game takes. */
export function nextGameScenario(text) {
  // A lobby whose games run on the node: the node takes the scenario from its own folder of games. Only the folder of
  // the mode in use gets it: a copy in the other would go to the first game of a later run in that mode.
  const mode = existsSync(`${STAND}/mode.env`) ? readFileSync(`${STAND}/mode.env`, 'utf8') : '';
  const folder = /MODE=node\b/.test(mode) ? `${STAND}/node-data/node-games` : `${STAND}/data/matches`;
  writeFileSync(`${folder}/next-game-scenario.txt`, text);
}

/** A room on Twilight Flame with this player as host, the humans given join it, bots in the slots given. */
export async function room(host, humans = [], bots = [], { map = 'twilight-flame', teams = null } = {}) {
  // A match left over from a run that broke off: given up, so that the lobby lets these players start another.
  for (const player of [host, ...humans]) {
    if ((await player.state()).inMatch)
      log(`${player.login}: AbandonMatch of a match left over: ${await player.call('AbandonMatch')}`);
  }
  await host.call('LeaveRoom').catch(() => {});
  const regions = await (await fetch(`${BASE}/api/regions`, { headers: { Authorization: `Bearer ${host.token}` } })).json();
  const info = await host.call('CreateRoom', { name: `softlock ${now()}`, mapId: map, region: regions[0].id, password: null, settings: { rated: false }, preset: 0 });
  for (const player of humans) {
    await player.call('LeaveRoom').catch(() => {});
    await player.call('JoinRoom', info.id, null);
  }
  for (const [slot, difficulty] of bots)
    await host.call('SetBot', slot, difficulty);
  // teams: [[team, start position] of each human in order], and .bots: [[slot, team, start position]].
  if (teams) {
    const all = [host, ...humans];
    for (let i = 0; i < all.length; ++i)
      if (teams[i] !== undefined)
        await all[i].call('ChangeSlot', { team: teams[i][0], startPosition: teams[i][1] });
    for (const [slot, team, start] of teams.bots ?? [])
      await host.call('ChangeBot', slot, { team, startPosition: start });
  }
  for (const player of humans)
    await player.call('SetReady', true).catch(() => {});
  return info;
}
