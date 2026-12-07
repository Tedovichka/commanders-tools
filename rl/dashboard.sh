#!/usr/bin/env bash
# (Re)starts the dashboard of the training runs on 127.0.0.1:8765 of the build host (dashboard.py), in the background.
HERE="$(cd "$(dirname "$0")" && pwd -P)"
for pid in $(pgrep -f "python3 $HERE/dashboard.py"); do
	kill "$pid"
done
sleep 1
setsid nohup python3 "$HERE/dashboard.py" /srv/games/commanders/rl 8765 > /srv/games/commanders/rl/dashboard.log 2>&1 < /dev/null &
sleep 2
curl -s http://127.0.0.1:8765/data | head -c 80
echo
