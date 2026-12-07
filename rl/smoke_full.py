"""One game of full control: random legal actions on both slots, or slot 0 against the game's AI.
    python3 smoke_full.py <server> <patch> <zh> <work> [frames] [opponent: self|ai-easy]
"""
import collections
import sys
import time

from env_full import FullGameEnv, random_action

server, patch, zh, work = sys.argv[1:5]
frames = int(sys.argv[5]) if len(sys.argv) > 5 else 9000
opponent = sys.argv[6] if len(sys.argv) > 6 else 'self'
env = FullGameEnv(98, server, patch, zh, work, '16-17', frames=frames)
start = time.time()
message = env.reset(seed=4242, opponent=opponent)
step = 0
verbs = collections.Counter()
while not message['end']:
    actions = []
    for player in message['p']:
        action = random_action(player['obs'], player['n'])
        verbs[action[2]] += 1
        actions.append(action)
    if step % 200 == 0:
        for player in message['p']:
            o = player['obs']
            print(f"frame {message['f']}: slot {player['s']} objects {player['n']} money {o['scalars'][1] * 5000:.0f} "
                  f"values {player['v']} verbs avail {int(o['verbs'][:player['n'], 1:].sum())} "
                  f"buttons avail {int(o['verbs'][:player['n'], 7:].sum())}", flush=True)
    env.send(actions)
    message = env.read()
    step += 1
print('end:', {k: message[k] for k in ('f', 'end', 'why')}, [(p['s'], p['won'], p['lost'], p['v']) for p in message['p']])
print('verbs used:', dict(sorted(verbs.items())))
print(f'{step} decisions in {time.time() - start:.1f} s')
env.close()
