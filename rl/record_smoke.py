"""One game of two computer players with their decisions recorded: what the labels look like.
    python3 record_smoke.py <server> <patch> <zh> <work> [frames] [difficulties, ai-hard:ai-hard]
"""
import collections
import sys
import time

from env_full import FullGameEnv

server, patch, zh, work = sys.argv[1:5]
frames = int(sys.argv[5]) if len(sys.argv) > 5 else 18000
pair = sys.argv[6] if len(sys.argv) > 6 else 'ai-hard:ai-hard'
env = FullGameEnv(97, server, patch, zh, work, '16-17', frames=frames)
start = time.time()
message = env.reset(seed=777, opponent='record:' + pair)
steps = 0
labels = collections.Counter()
groups = collections.Counter()
examples = []
while not message['end']:
    for player in message['p']:
        for action in player.get('a', []):
            subject, group, verb, lx, ly, target = action
            labels['science' if subject == 0 else f'verb{verb}' if verb < 7 else 'button'] += 1
            groups[group] += 1
            if len(examples) < 12:
                examples.append((message['f'], player['s'], action))
    steps += 1
    message = env.read()
print('end:', message['f'], message.get('why'), [(p['s'], p['won'], p['lost'], p['v']) for p in message['p']])
print('labels:', dict(labels), 'groups:', dict(groups))
print('examples:', examples)
print(f'{steps} frames sent in {time.time() - start:.1f} s')
env.close()
