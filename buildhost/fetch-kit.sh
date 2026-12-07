#!/usr/bin/env bash
# Copies a kit of the build host and its symbols into <work>/test-kits here, for a deploy: a copy of files, no build.
#   ./fetch-kit.sh [kit name, the newest by default]
set -euo pipefail
. "$(dirname "$0")/common.sh"
KIT="${1:-$("${SSH[@]}" 'ls -t ~/commanders-kits/commanders-online-server-*.tar.xz | head -1 | xargs basename')}"
KIT="${KIT%.tar.xz}"
mkdir -p "$HOME/work/test-kits"
scp -q -i "$KEY" -o IdentitiesOnly=yes "$HOST:commanders-kits/$KIT.tar.xz" "$HOST:commanders-kits/$KIT.debug" "$HOME/work/test-kits/"
ls -la "$HOME/work/test-kits/$KIT.tar.xz" "$HOME/work/test-kits/$KIT.debug"
