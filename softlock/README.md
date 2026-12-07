# Softlock and ending tests of the lobby and the game server

Scripted players of the lobby, with test clients of the game server. They show how matches end, or fail to
end, on the server and in the lobby. Everything runs on the Linux build host in `~/commanders-host/softlock`, on the
measuring cores and ports 8669-8699.

```
softlock/run.sh <scenario>        # from the editing machine; the log goes to runs/ here and there
```

The stand, on the build host (`~/commanders-host/softlock/tool/stand.sh`):

- `stand.sh start [kit]`: the lobby of a kit, by default the newest of `~/commanders-kits`, on TCP 8670 and
  games on UDP 8671-8689. It has no tunnel: the test clients go straight to the game servers. Desktop clients
  and solo games against bots are allowed. Settings come through the environment, e.g. shorter windows:
  `Lobby__RejoinWindowSeconds=60 Lobby__WaitForPlayersSeconds=60`.
- `MODE=node stand.sh start` and then `stand.sh node start`: the lobby with its tunnel and no games of its own,
  and a node of the same kit (UDP 8690-8699, relay 8669). The test clients then go through the tunnel's
  WebSocket, with a bridge in `player.mjs`.
- `stand.sh stop | restart`, `stand.sh node stop | kill`.

The test clients are `linux-server/fake-clients.cpp` of the server's commit. They take `vote kick|wait|pause|resume
<player>` and `leave` on stdin (test/battle bc2c48f2) and are built in `game/softlock-<commit>` of the build folder there.
`CLIENTS=` names another build.

Scenarios (`scenarios.mjs`). Each logs, with seconds from its start, every change of:
- the server status and its slots;
- each player's lobby state (in a match, rejoin seconds, free games);
- the lobby's events (GameStarting, MatchChanged, MatchEnded).

At the end it logs what is left.

| Scenario | What |
|---|---|
| soloDefeated, soloSurrenderConnected, soloSurrenderClosed | The only human is defeated, or gives up in the lobby with the game open or closed, against bots |
| oneOfTwoSurrenders | One of two humans gives up, the other plays on |
| rejoinWithin, neverBack, networkCut | A crashed client comes back with Rejoin, or never; a client frozen for 25 s |
| pauseResumed, pauseNeverResumed | A voted pause, resumed by votes or left to run out |
| serverKill, serverHang | The game server killed (-9) or stopped (SIGSTOP) |
| missingPlayer | One human never connects |
| allianceVictory2, endWhileDisconnected | One alliance left; the end after a player was voted out |
| backToBack | Local mode: each game starts the moment the one before ended, while its server still runs (also across a lobby restart): no port clash, every game runs |
| nodeKilled, nodeFrozen, lobbyRestartNode, lobbyRestartNodeSpectated | Node mode: the node dies or freezes; the lobby restarts as systemd restarts it (SIGTERM, then the wait; `LOBBY_STOP=kill` as a crash) with a game on the node, also with a spectator |

A v102/v103 server takes the scenario of `next-game-scenario.txt` for slot 0 only. For quick endings the human
gets nothing (`money 0`) or an army at an enemy's start (`armyAtEnemy`).
