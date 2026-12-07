#!/usr/bin/env bash
# Builds the protocol probe for macOS: ./build.sh, then ./probe <port> <token hex> <seconds>
set -euo pipefail
export DEVELOPER_DIR=/Library/Developer/CommandLineTools
HERE="$(cd "$(dirname "$0")" && pwd -P)"
L="$HOME/work/GeneralsGameCode/Core/Libraries/Source/NetAuthority"
clang++ -std=c++17 -O2 -Wall -I"$L" "$L"/*.cpp "$HERE/probe.cpp" -o "$HERE/probe"
