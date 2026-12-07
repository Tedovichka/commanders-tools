#!/usr/bin/env bash
# The one entry point of the tests of Commanders Online, on the build host (README.md):
#   suite.sh <unit|server|smoke|full|bench> --kit <kit .tar.xz | vN | newest> [--cases a,b] [--jobs N] [--mods] [--native]
# Results: ~/commanders-host/test-runs/<UTC time>-<kit>-<tier>/ (summary.md, summary.json, a folder per case).
# Exit 0 only when every case passed.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
exec python3 -I "$HERE/lib/suite.py" "$@"
