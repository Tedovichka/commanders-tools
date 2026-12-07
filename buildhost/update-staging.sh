#!/usr/bin/env bash
# Puts a kit of the build host on the staging lobby there (~/commanders-host/staging, TCP 8880, UDP 8887-8899)
# and starts it again; games that run end:
#   ./update-staging.sh [kit name or .tar.xz in ~/commanders-kits, the newest by default]
set -euo pipefail
. "$(dirname "$0")/common.sh"
install_remote
remote update-staging.sh ${1:+"$1"}
