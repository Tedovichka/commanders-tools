#!/usr/bin/env bash
# The repos on GitHub get public snapshots only, never the local history: see publish/publish.sh.
#   tools/push-github.sh ["message"]
exec "$(dirname "$0")/publish/publish.sh" "${1:-Commanders Online}"
