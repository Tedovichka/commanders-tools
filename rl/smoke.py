"""One game of the scripted rush player (slot 0) against random actions (slot 1): whether the bridge works.
    python3 smoke.py <server> <patch> <zh> <work> [frames]
"""
import sys
import time

from env import ACTIONS, GameEnv, random_policy, rush_policy

server, patch, zh, work = sys.argv[1:5]
frames = int(sys.argv[5]) if len(sys.argv) > 5 else 9000
env = GameEnv(99, server, patch, zh, work, "16-17", frames=frames)
start = time.time()
message = env.reset(seed=12345)
step = 0
taken = [[0] * len(ACTIONS) for _ in range(2)]
while not message['end']:
    players = message['p']
    actions = []
    for i, player in enumerate(players):
        policy = rush_policy if i == 0 else random_policy
        action = policy(player['o'], player['m'], step)
        taken[i][action] += 1
        actions.append(action)
    if step % 120 == 0:
        for player in players:
            o = player['o']
            print(f"frame {message['f']}: slot {player['s']} money {o[1] * 5000:.0f} power {o[2] * 40:.0f}/{o[3] * 40:.0f} "
                  f"counts {[round(x * 5) for x in o[5:16]]} army {o[35] * 20:.0f} values {player['v']} "
                  f"mask {''.join(str(m) for m in player['m'])}", flush=True)
    env.send(actions)
    message = env.read()
    step += 1
print('end:', message, flush=True)
for i in range(2):
    print(f'slot {i} actions:', {ACTIONS[a]: n for a, n in enumerate(taken[i]) if n})
print(f'{step} decisions, {message["f"]} frames in {time.time() - start:.1f} s')
env.close()
