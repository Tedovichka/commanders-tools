// The softlock scenarios: how matches end, or fail to, on the server and in the lobby.
//   node scenarios.mjs <name>      see SCENARIOS below; the stand is stand.sh (lobby of a kit on TCP 8670)
// Each logs, with seconds from its start, what the lobby tells each player (GameStarting, MatchChanged, MatchEnded),
// every change of the status of the game server and of its slots, of the state of each player in the lobby
// (in a match, rejoin seconds, free games), and whether the server process still runs; and at the end what is left.
import { Player, log, now, sleep, until, serverStatus, serverPid, serverLog, nextGameScenario, room, STAND, BASE } from './player.mjs';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

/** stand.sh of the tool folder: restart the lobby, kill or start the node. */
function stand(...args) {
  const out = execFileSync(`${STAND}/tool/stand.sh`, args, { encoding: 'utf8' });
  log(`stand.sh ${args.join(' ')}: ${out.trim().split('\n').pop()}`);
}

const HARD = 2;
// The start waypoints of Twilight Flame, by start position.
const STARTS = [[537, 3188], [1733, 4205], [3196, 4103], [4361, 3126], [4426, 1630], [3095, 539], [1753, 539], [460, 1679]];

/**
 * The scenario of slot 0, the only one a v102 server takes: a command center at its own start, and a ring of
 * Overlords around the start of the enemy, whose command center it destroys in seconds.
 */
function armyAtEnemy(ownStart, enemyStart) {
  const [ox, oy] = STARTS[ownStart];
  const [ex, ey] = STARTS[enemyStart];
  let text = `money 10000\nobject AmericaCommandCenter ${ox} ${oy} 0 0 1.000 0 -1.0 1 0 -\n`;
  for (let i = 0; i < 24; ++i) {
    const angle = (i / 24) * 2 * Math.PI;
    text += `object ChinaTankOverlord ${(ex + 130 * Math.cos(angle)).toFixed(0)} ${(ey + 130 * Math.sin(angle)).toFixed(0)} 0 0 1.000 0 -1.0 ${i + 2} 0 -\n`;
  }
  return text;
}

/** Logs every change of the server and the lobby for a match until stopped. */
function monitor(match, players) {
  let last = '';
  let running = true;
  const loop = (async () => {
    while (running) {
      const status = serverStatus(match);
      const slots = status ? status.slots.map((s) => `${s.slot}:${s.inGame ? 'in' : 'out'}${s.defeated ? ',defeated' : ''}${s.victorious ? ',won' : ''}${s.waiting ? ',waiting' : ''}${s.connected ? '' : ',disc'}${s.lost ? ',lost' : ''}`).join(' ') : '';
      const states = [];
      for (const player of players) {
        try {
          const s = await player.state();
          states.push(`${player.login}:${s.inMatch ? 'inMatch' : '-'}${s.rejoinSeconds ? ' rejoin ' + s.rejoinSeconds : ''}`);
          if (player === players[0])
            states.push(`free=${s.freeGames} active=[${s.matches.join(' ')}]`);
        } catch {
          states.push(`${player.login}:?`);
        }
      }
      const line = `server ${serverPid(match) ? 'runs' : 'GONE'}, status ${status ? status.state + (status.gameOver ? ' gameOver' : '') + ' pause ' + status.pauseSecondsLeft : 'none'} [${slots}] | ${states.join(' ')}`;
      if (line !== last) {
        log(`MONITOR ${line}`);
        last = line;
      }
      await sleep(1);
    }
  })();
  return { stop: async () => { running = false; await loop; } };
}

async function signIn(...logins) {
  const players = [];
  for (const login of logins)
    players.push(await new Player(login).signIn());
  return players;
}

/** Starts the game of the room of the host; the humans that play get their tickets and start their clients. */
async function startGame(host, players, { connect = players } = {}) {
  const matchId = await host.call('StartGame');
  log(`game ${matchId.slice(0, 8)} started by ${host.login}`);
  await until(() => players.every((p) => p.ticket), 20, 'tickets');
  // The server writes the checksum of its data a moment after it starts.
  await until(() => serverLog(matchId, /checksum/).length > 0, 30, 'server log');
  for (const player of connect)
    await player.startClient();
  return matchId;
}

async function leftovers(match, players, label = 'END') {
  await sleep(2);
  log(`--- ${label}: ${serverLog(match).length} server lines of note:`);
  for (const line of serverLog(match))
    log(`    ${line}`);
  for (const player of players) {
    await player.logState();
    log(`${player.login}: MatchEnded ${player.ended ? 'at ' + player.ended.at + ' s' : 'NEVER'}`);
  }
  log(`server process ${serverPid(match) ? 'STILL RUNS' : 'gone'}`);
}

/** B watches a game through the relay of the lobby until stopped: the bytes, the chunks and when the first came. */
function spectate(b, match, label) {
  const stats = { bytes: 0, chunks: 0, first: null };
  const controller = new AbortController();
  const reading = (async () => {
    try {
      const ticket = await b.call('Spectate', match);
      log(`${label}: Spectate gave ${ticket.relayPath}, delay ${ticket.spectatorDelaySeconds} s`);
      const answer = await fetch(`${BASE}${ticket.relayPath}`, { headers: { 'X-Watch-Ticket': ticket.token }, signal: controller.signal });
      log(`${label}: relay answer ${answer.status} ${answer.headers.get('content-type')}`);
      for await (const chunk of answer.body) {
        stats.bytes += chunk.length;
        stats.chunks += 1;
        stats.first ??= Number(now());
      }
      log(`${label}: the stream ended`);
    } catch (error) {
      if (error.name !== 'AbortError')
        log(`${label}: ${error.message}`);
    }
  })();
  return {
    stop: async () => {
      controller.abort();
      await reading;
      log(`${label}: ${stats.bytes} bytes in ${stats.chunks} chunks, the first at ${stats.first ?? 'never'} s`);
    },
  };
}

/** The lobby restarts as systemd restarts it while A plays against bots on the node (and B watches, if spectated). */
async function restartNodeGame(spectated) {
  const players = await signIn('sl-a', ...(spectated ? ['sl-b'] : []));
  const [a, b] = players;
  await room(a, [], [[1, HARD], [2, HARD]]);
  const match = await startGame(a, [a]);
  const watch = monitor(match, [a]);
  await until(() => serverStatus(match)?.state === 'running', 60, 'running on the node');
  const slot = () => serverStatus(match)?.slots?.find((s) => s.slot === a.ticket.slot);
  let before = null;
  if (spectated) {
    await sleep(5);
    before = spectate(b, match, 'b before the restart');
    // The broadcast comes spectatorDelaySeconds late: the spectator has some of it before the restart.
    await sleep(35);
  } else {
    await sleep(10);
  }
  const restartAt = Number(now());
  stand('restart');
  const stopped = readFileSync(`${STAND}/lobby.log`, 'utf8').split('\n').filter((line) => line.includes('stand.sh: the lobby ended')).pop();
  log(`lobby.log: ${stopped?.trim()}`);
  await before?.stop();
  await sleep(1);
  for (const player of players)
    await player.reconnect();
  await a.logState('after the restart');
  // The client's tunnel opens again every 2 s by itself, as the game's does, once the new lobby took the game.
  const tunnelBack = await until(() => a.events.some((e) => e.kind === 'tunnel' && e.text.startsWith('open again') && e.at >= restartAt), 20, 'the tunnel to open again');
  // The page asks for its ticket again (Rejoin) when its game lost the connection; here it asks either way.
  let ticket = null;
  try {
    ticket = await a.call('Rejoin');
    log(`a Rejoin: match ${ticket.matchId.slice(0, 8)} slot ${ticket.slot} token ${ticket.token === a.ticket.token ? 'same' : 'new'}`);
  } catch (error) {
    log(`a Rejoin: ${error.message.replace(/^.*HubException: /, '')}`);
  }
  // A server that lost the client (7 s without its packets) takes it back only with a new hello, which the page sends
  // with the ticket of Rejoin when its game lost the connection; a tunnel that opened in time keeps the game as it was.
  const kept = tunnelBack && await until(() => slot()?.connected, 8);
  log(`A ${kept ? 'stayed in the game through the tunnel' : 'lost the game server: the client starts again with the ticket of Rejoin, as the page does'}`);
  if (!kept && ticket) {
    a.signalClient('SIGKILL');
    await a.startClient(ticket);
  }
  if (await until(() => serverStatus(match)?.state === 'running' && slot()?.connected, 30, 'running with A connected after the restart'))
    log(`running with A connected, ${(Number(now()) - restartAt).toFixed(1)} s after the restart began`);
  const after = spectated ? spectate(b, match, 'b after the restart') : null;
  await sleep(40);
  await a.logState('40 s after the restart');
  log(`server: ${serverStatus(match)?.state}, A ${slot()?.connected ? 'connected' : 'NOT connected'}${slot()?.defeated ? ', defeated' : ''}`);
  await after?.stop();
  a.leave();
  await until(() => a.ended, 60, 'MatchEnded after the client left');
  await sleep(5);
  await watch.stop();
  await leftovers(match, players);
  const relay = readFileSync(`${STAND}/node.log`, 'utf8').split('\n').filter((line) => line.includes('did not take the broadcast') && line.includes(match));
  log(`node.log: ${relay.length} lines of the broadcast not taken for this game`);
  for (const line of relay)
    log(`  ${line.trim()}`);
}

const SCENARIOS = {
  // 1. The only human is defeated at once (his part of the scenario takes all he has) while 3 bots play on.
  async soloDefeated() {
    const [a] = await signIn('sl-a');
    nextGameScenario('slot 0\nmoney 0\n');
    await room(a, [], [[1, HARD], [2, HARD], [3, HARD]]);
    const match = await startGame(a, [a]);
    const watch = monitor(match, [a]);
    await until(() => a.ended, 90, 'MatchEnded with the client still connected');
    if (!a.ended) {
      log('the client leaves on purpose (closes the game)');
      a.leave();
      await until(() => a.ended, 60, 'MatchEnded after the client left');
    }
    await sleep(5);
    await watch.stop();
    await leftovers(match, [a]);
  },

  // 1. The only human surrenders in the lobby while his client stays connected.
  async soloSurrenderConnected() {
    const [a] = await signIn('sl-a');
    await room(a, [], [[1, HARD], [2, HARD]]);
    const match = await startGame(a, [a]);
    const watch = monitor(match, [a]);
    await until(() => serverStatus(match)?.state === 'running', 60, 'running');
    await sleep(10);
    log(`AbandonMatch: ${await a.call('AbandonMatch')}`);
    await until(() => a.ended, 60, 'MatchEnded after the surrender');
    if (!a.ended) {
      a.leave();
      await until(() => a.ended, 60, 'MatchEnded after the client left');
    }
    await sleep(5);
    await watch.stop();
    await leftovers(match, [a]);
  },

  // 1. The only human closes his game (client killed), then surrenders in the lobby.
  async soloSurrenderClosed() {
    const [a] = await signIn('sl-a');
    await room(a, [], [[1, HARD], [2, HARD]]);
    const match = await startGame(a, [a]);
    const watch = monitor(match, [a]);
    await until(() => serverStatus(match)?.state === 'running', 60, 'running');
    await sleep(10);
    a.signalClient('SIGKILL');
    await sleep(3);
    log(`AbandonMatch: ${await a.call('AbandonMatch')}`);
    await until(() => a.ended, 90, 'MatchEnded after the surrender');
    await sleep(5);
    await watch.stop();
    await leftovers(match, [a]);
  },

  // 1. Two humans and two bots: one human closes his game and surrenders, the other plays on, then leaves.
  async oneOfTwoSurrenders() {
    const [a, b] = await signIn('sl-a', 'sl-b');
    await room(a, [b], [[2, HARD], [3, HARD]]);
    const match = await startGame(a, [a, b]);
    const watch = monitor(match, [a, b]);
    await until(() => serverStatus(match)?.state === 'running', 60, 'running');
    await sleep(10);
    b.signalClient('SIGKILL');
    await sleep(2);
    log(`b AbandonMatch: ${await b.call('AbandonMatch')}`);
    await sleep(40);
    log('a plays on; then a leaves on purpose');
    a.leave();
    await until(() => a.ended && b.ended, 60, 'MatchEnded for both');
    await sleep(5);
    await watch.stop();
    await leftovers(match, [a, b]);
  },

  // 2. Two humans and two bots: B's client crashes, B comes back with the ticket of Rejoin within the window.
  async rejoinWithin() {
    const [a, b] = await signIn('sl-a', 'sl-b');
    await room(a, [b], [[2, HARD], [3, HARD]]);
    const match = await startGame(a, [a, b]);
    const watch = monitor(match, [a, b]);
    await until(() => serverStatus(match)?.state === 'running', 60, 'running');
    await sleep(10);
    b.signalClient('SIGKILL');
    await sleep(20);
    const ticket = await b.call('Rejoin');
    log(`b Rejoin: match ${ticket.matchId.slice(0, 8)} slot ${ticket.slot} token ${ticket.token === b.ticket.token ? 'same' : 'NEW'}`);
    await b.startClient(ticket);
    await until(() => serverStatus(match)?.state === 'running', 30, 'running again after the rejoin');
    await sleep(15);
    a.leave();
    b.leave();
    await until(() => a.ended && b.ended, 60, 'MatchEnded for both');
    await watch.stop();
    await leftovers(match, [a, b]);
  },

  // 2. B's client crashes and B never comes back: the window ends, A plays on, then leaves.
  async neverBack() {
    const [a, b] = await signIn('sl-a', 'sl-b');
    await room(a, [b], [[2, HARD], [3, HARD]]);
    const match = await startGame(a, [a, b]);
    const watch = monitor(match, [a, b]);
    await until(() => serverStatus(match)?.state === 'running', 60, 'running');
    await sleep(10);
    b.signalClient('SIGKILL');
    await sleep(100);
    a.leave();
    await until(() => a.ended && b.ended, 60, 'MatchEnded for both');
    await watch.stop();
    await leftovers(match, [a, b]);
  },

  // 2. B's network is cut for 25 s (its client stops), then comes back by itself.
  async networkCut() {
    const [a, b] = await signIn('sl-a', 'sl-b');
    await room(a, [b], [[2, HARD], [3, HARD]]);
    const match = await startGame(a, [a, b]);
    const watch = monitor(match, [a, b]);
    await until(() => serverStatus(match)?.state === 'running', 60, 'running');
    await sleep(10);
    b.signalClient('SIGSTOP');
    await sleep(25);
    b.signalClient('SIGCONT');
    await until(() => serverStatus(match)?.state === 'running', 30, 'running again after the cut');
    await sleep(15);
    a.leave();
    b.leave();
    await until(() => a.ended && b.ended, 60, 'MatchEnded for both');
    await watch.stop();
    await leftovers(match, [a, b]);
  },

  // 2. A asks for a pause and B agrees; nobody resumes it: what ends it?
  async pauseNeverResumed() {
    const [a, b] = await signIn('sl-a', 'sl-b');
    await room(a, [b], [[2, HARD], [3, HARD]]);
    const match = await startGame(a, [a, b]);
    const watch = monitor(match, [a, b]);
    await until(() => serverStatus(match)?.state === 'running', 60, 'running');
    await sleep(10);
    a.vote('pause', 2);
    await sleep(1);
    b.vote('pause', 3);
    await until(() => serverStatus(match)?.state === 'paused', 15, 'the pause');
    await until(() => serverStatus(match)?.state === 'running', 150, 'the end of the pause');
    await sleep(10);
    a.leave();
    b.leave();
    await until(() => a.ended && b.ended, 60, 'MatchEnded for both');
    await watch.stop();
    await leftovers(match, [a, b]);
  },

  // 2. A asks for a pause, B agrees, then both vote to go on.
  async pauseResumed() {
    const [a, b] = await signIn('sl-a', 'sl-b');
    await room(a, [b], [[2, HARD], [3, HARD]]);
    const match = await startGame(a, [a, b]);
    const watch = monitor(match, [a, b]);
    await until(() => serverStatus(match)?.state === 'running', 60, 'running');
    await sleep(10);
    a.vote('pause', 2);
    await sleep(1);
    b.vote('pause', 3);
    await until(() => serverStatus(match)?.state === 'paused', 15, 'the pause');
    await sleep(10);
    a.vote('resume', 2);
    await sleep(1);
    b.vote('resume', 3);
    await until(() => serverStatus(match)?.state === 'running', 15, 'running again');
    await sleep(5);
    a.leave();
    b.leave();
    await until(() => a.ended && b.ended, 60, 'MatchEnded for both');
    await watch.stop();
    await leftovers(match, [a, b]);
  },

  // 3. The game server crashes (kill -9) mid-match.
  async serverKill() {
    const [a] = await signIn('sl-a');
    await room(a, [], [[1, HARD], [2, HARD]]);
    const match = await startGame(a, [a]);
    const watch = monitor(match, [a]);
    await until(() => serverStatus(match)?.state === 'running', 60, 'running');
    await sleep(10);
    const pid = serverPid(match);
    log(`kill -9 the game server ${pid}`);
    if (pid)
      process.kill(pid, 'SIGKILL');
    await until(() => a.ended, 90, 'MatchEnded after the crash');
    await sleep(5);
    await watch.stop();
    await leftovers(match, [a]);
  },

  // 3. The game server hangs (SIGSTOP) mid-match.
  async serverHang() {
    const [a] = await signIn('sl-a');
    await room(a, [], [[1, HARD], [2, HARD]]);
    const match = await startGame(a, [a]);
    const watch = monitor(match, [a]);
    await until(() => serverStatus(match)?.state === 'running', 60, 'running');
    await sleep(10);
    const pid = serverPid(match);
    log(`SIGSTOP the game server ${pid}`);
    if (pid)
      process.kill(pid, 'SIGSTOP');
    await until(() => a.ended, 120, 'MatchEnded after the hang');
    await sleep(10);
    log(`the hung server ${pid}: ${serverPid(match) === pid ? 'STILL THERE' : 'gone'}`);
    await watch.stop();
    await leftovers(match, [a]);
    if (serverPid(match))
      process.kill(serverPid(match), 'SIGKILL');
  },

  // 4. Two humans: B never connects. The wait, then what for each.
  async missingPlayer() {
    const [a, b] = await signIn('sl-a', 'sl-b');
    await room(a, [b], [[2, HARD], [3, HARD]]);
    const match = await startGame(a, [a, b], { connect: [a] });
    const watch = monitor(match, [a, b]);
    await until(() => serverStatus(match)?.state === 'running', 150, 'running without B');
    await sleep(20);
    a.leave();
    await until(() => a.ended && b.ended, 60, 'MatchEnded for both');
    await watch.stop();
    await leftovers(match, [a, b]);
  },

  // 5. One alliance left: A (start 0) and bot 1 (start 1) in team 0; A's army stands at the start of bot 2 (team 1,
  // start 2) and destroys its command center. Then the client stays connected: does the server stop?
  async allianceVictory2() {
    const [a] = await signIn('sl-a');
    nextGameScenario(armyAtEnemy(0, 2));
    await room(a, [], [[1, HARD], [2, HARD]], { teams: Object.assign([[0, 0]], { bots: [[1, 0, 1], [2, 1, 2]] }) });
    const match = await startGame(a, [a]);
    const watch = monitor(match, [a]);
    await until(() => a.ended, 120, 'MatchEnded after the victory');
    log(`the client stays connected; the server ${serverPid(match) ? 'still runs' : 'is gone'}`);
    await until(() => !serverPid(match), 150, 'the server to stop while the client stays');
    a.leave();
    await sleep(8);
    await watch.stop();
    await leftovers(match, [a]);
  },

  // 5. The end while a player is away: A (start 0) and B (start 3) in team 0 against bot 2 (team 1, start 2), A's
  // army at bot 2's start. B's game crashes at once; A votes to stop waiting for B; then A's army wins.
  async endWhileDisconnected() {
    const [a, b] = await signIn('sl-a', 'sl-b');
    nextGameScenario(armyAtEnemy(0, 2));
    await room(a, [b], [[2, HARD]], { teams: Object.assign([[0, 0], [0, 3]], { bots: [[2, 1, 2]] }) });
    const match = await startGame(a, [a, b]);
    const watch = monitor(match, [a, b]);
    await until(() => serverStatus(match)?.state === 'running', 60, 'running');
    b.signalClient('SIGKILL');
    await until(() => serverStatus(match)?.state === 'paused', 20, 'the pause for B');
    a.vote('kick', 3);
    await until(() => a.ended, 300, 'MatchEnded after the victory');
    await until(() => b.ended, 10, 'MatchEnded for B');
    a.leave();
    await sleep(8);
    await watch.stop();
    await leftovers(match, [a, b]);
  },

  // 6. Games back to back on the lobby's own game servers (local mode): each game starts the moment the one before
  // ended, while that server may still run. A new game must not get a UDP port that a server still holds, and must run
  // (Lobby 9f071b3, 86265d9). The lobby gives the lowest free port of its range.
  //   game 1 -> 2: A, alone against bots, is defeated at once; the lobby stops that server itself, which takes a moment;
  //   game 2 -> 3: A and B, one against one; B leaves, A wins and his client stays: that server runs on (2 min at most);
  //   game 3 -> 4: as 2; then the server of game 3 goes, the one of game 2 runs on into a restart of the lobby, and
  //                game 4 starts at once: the new lobby does not know of that server, on the lowest port.
  async backToBack() {
    const [a, b] = await signIn('sl-a', 'sl-b');
    const games = [];
    let watch = null;
    const play = async (label, humans, bots, scenario = null) => {
      for (const player of [a, ...humans])
        player.ticket = null;
      if (scenario)
        nextGameScenario(scenario);
      const lastEnd = Math.max(0, ...games.map((g) => g.endedAt ?? 0));
      await room(a, humans, bots);
      const match = await startGame(a, [a, ...humans]);
      const port = a.ticket.port;
      const holding = games.filter((g) => serverPid(g.match));
      log(`${label}: game ${match.slice(0, 8)} on UDP port ${port}, ${(Number(now()) - lastEnd).toFixed(1)} s after the last ending; ` +
        `servers of earlier games that still run: ${holding.map((g) => `${g.match.slice(0, 8)} on ${g.port}`).join(', ') || 'none'}`);
      if (holding.some((g) => g.port === port))
        log(`${label}: PORT CLASH: port ${port} is still held by the server of an earlier game`);
      const game = { label, match, port, clients: [a.client, ...humans.map((p) => p.client)] };
      games.push(game);
      await watch?.stop();
      watch = monitor(match, [a, ...humans]);
      log(`${label}: ${await until(() => serverStatus(match)?.state === 'running', 30, `${label} running`) ? 'running' : 'NOT RUNNING'}`);
      return game;
    };
    // The ending of a game for this player, by its match: a late ending of the game before is not this one's.
    const ended = async (game, player) => {
      if (await until(() => player.ended?.result?.matchId === game.match, 60, `${game.label}: MatchEnded`))
        game.endedAt = Number(now());
    };
    const game1 = await play('game 1', [], [[1, HARD], [2, HARD]], 'slot 0\nmoney 0\n');
    await ended(game1, a);
    const game2 = await play('game 2', [b], []);
    await sleep(3);
    b.leave();
    await ended(game2, a);
    const game3 = await play('game 3', [b], []);
    await sleep(3);
    b.leave();
    await ended(game3, a);
    game3.clients[0].stdin.write('leave\n');
    await until(() => !serverPid(game3.match), 30, 'the server of game 3 to go');
    log(`servers that run on into the restart of the lobby: ${games.filter((g) => serverPid(g.match)).map((g) => `${g.match.slice(0, 8)} on ${g.port}`).join(', ') || 'none'}`);
    stand('restart');
    await a.reconnect();
    const game4 = await play('game 4 (after the restart)', [], [[1, HARD], [2, HARD]]);
    await sleep(3);
    a.leave();
    await ended(game4, a);
    for (const game of games)
      for (const client of game.clients)
        client?.stdin.write('leave\n');
    await sleep(8);
    await watch?.stop();
    await a.logState();
    for (const game of games)
      log(`${game.label} (${game.match.slice(0, 8)}) on ${game.port}: server ${serverPid(game.match) ? 'STILL RUNS' : 'gone'}`);
  },

  // 3. The game runs on a node (stand in MODE=node), which dies mid-match; later it comes back.
  async nodeKilled() {
    const [a] = await signIn('sl-a');
    await room(a, [], [[1, HARD], [2, HARD]]);
    const match = await startGame(a, [a]);
    const watch = monitor(match, [a]);
    await until(() => serverStatus(match)?.state === 'running', 60, 'running on the node');
    await sleep(10);
    stand('node', 'kill');
    await until(() => a.ended, 120, 'MatchEnded after the node died');
    await a.logState('after the node died');
    stand('node', 'start');
    await sleep(30);
    await watch.stop();
    await leftovers(match, [a]);
  },

  // 3. The node loses the lobby for 45 s without dying (its process stopped), and comes back: is its game, which
  // the lobby gave up meanwhile, stopped?
  async nodeFrozen() {
    const [a] = await signIn('sl-a');
    await room(a, [], [[1, HARD], [2, HARD]]);
    const match = await startGame(a, [a]);
    const watch = monitor(match, [a]);
    await until(() => serverStatus(match)?.state === 'running', 60, 'running on the node');
    await sleep(10);
    const node = Number(execFileSync('pgrep', ['-f', `^${STAND}/node/lobby-server/Lobby.Server`]).toString().trim().split('\n')[0]);
    log(`SIGSTOP the node ${node}`);
    process.kill(node, 'SIGSTOP');
    await until(() => a.ended, 60, 'MatchEnded while the node is away');
    await sleep(45 - 30);
    log('SIGCONT the node');
    process.kill(node, 'SIGCONT');
    await until(() => !serverPid(match), 60, 'the game server of the node to stop after it came back');
    await a.logState('after the node came back');
    await watch.stop();
    await leftovers(match, [a]);
  },

  // 3. The lobby restarts mid-match while the game runs on a node, as systemd restarts it (SIGTERM, the wait for its
  // end): the game, the tunnel, the hub and Rejoin after it. lobbyRestartNodeSpectated: B watches it through the relay
  // before and after.
  async lobbyRestartNode() {
    await restartNodeGame(false);
  },

  async lobbyRestartNodeSpectated() {
    await restartNodeGame(true);
  },

  // Spectators and the end of a node game: B watches A's game through the relay of the lobby for 50 s (the broadcast
  // comes spectatorDelaySeconds late); then A leaves, and the place of the game on its node comes back.
  async spectateAndEnd() {
    const [a, b] = await signIn('sl-a', 'sl-b');
    await room(a, [], [[1, HARD], [2, HARD]]);
    const match = await startGame(a, [a]);
    const watch = monitor(match, [a]);
    await until(() => serverStatus(match)?.state === 'running', 60, 'running');
    await sleep(5);
    const ticket = await b.call('Spectate', match);
    log(`b Spectate: relay ${ticket.relayPath}, delay ${ticket.spectatorDelaySeconds} s`);
    const controller = new AbortController();
    let bytes = 0;
    let chunks = 0;
    let first = null;
    const reading = (async () => {
      try {
        const answer = await fetch(`${BASE}${ticket.relayPath}`, { headers: { 'X-Watch-Ticket': ticket.token }, signal: controller.signal });
        log(`b relay answer ${answer.status} ${answer.headers.get('content-type')}`);
        for await (const chunk of answer.body) {
          bytes += chunk.length;
          chunks += 1;
          first ??= Number(now());
        }
      } catch (error) {
        if (error.name !== 'AbortError')
          log(`b relay error ${error.message}`);
      }
    })();
    await sleep(50);
    controller.abort();
    await reading;
    log(`b watched 50 s: ${bytes} bytes in ${chunks} chunks, the first at ${first ?? 'never'} s`);
    const warnings = readFileSync(`${STAND}/lobby.log`, 'utf8').split('\n').filter((line) => line.includes(match) && /broadcast|relay/i.test(line));
    for (const line of warnings.slice(-4))
      log(`lobby: ${line.trim()}`);
    a.leave();
    await until(() => a.ended, 60, 'MatchEnded after A left');
    const ended = Number(now());
    await until(async () => (await a.state()).freeGames === 2, 180, 'the place of the game on the node to come back');
    log(`the place on the node came back ${(Number(now()) - ended).toFixed(1)} s after the end`);
    await watch.stop();
    await leftovers(match, [a, b]);
  },

  // 5. One alliance left: A and bot 1 in team 0, bot 2 in team 1 has nothing (the scenario) and loses at once.
  async allianceVictory() {
    const [a] = await signIn('sl-a');
    nextGameScenario('slot 2\nmoney 0\n');
    await room(a, [], [[1, HARD], [2, HARD]], { teams: Object.assign([0], { bots: [[1, 0], [2, 1]] }) });
    const match = await startGame(a, [a]);
    const watch = monitor(match, [a]);
    await until(() => a.ended, 60, 'MatchEnded after the victory');
    await sleep(10);
    log(`the client is still connected; the server ${serverPid(match) ? 'still runs' : 'is gone'}`);
    await until(() => !serverPid(match), 150, 'the server to stop while the client stays');
    a.leave();
    await sleep(8);
    await watch.stop();
    await leftovers(match, [a]);
  },
};

const name = process.argv[2];
if (!SCENARIOS[name]) {
  console.log(`scenarios: ${Object.keys(SCENARIOS).join(', ')}`);
  process.exit(2);
}
log(`=== ${name} on ${STAND}`);
try {
  await SCENARIOS[name]();
} catch (error) {
  log(`ERROR ${error.stack ?? error}`);
}
process.exit(0);
