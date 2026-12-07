#!/usr/bin/env bash
# The lobby of a tree of the Lobby repo, with .NET and Node of the toolchain folder (TOOLCHAIN in env.sh):
#   lobby.sh publish <tree> [folder]   Lobby.Server for linux-x64, self-contained in one file, as make-kits.sh
#                                      does; by default into <tree>/publish/linux-x64
#   lobby.sh test <tree> [filter]      the tests of tests/Lobby.Tests
#   lobby.sh web <tree>                the web lobby (npm ci, npm run build) into <tree>/deploy/site/app, with
#                                      ENGINE_PATH (default /engine/index.html) and RELEASE (default dev)
set -euo pipefail
. "$(dirname "$0")/env.sh"
WHAT="$1"
TREE="$(cd "$2" && pwd -P)"
load_source "$TREE"
DOTNET="export DOTNET_ROOT='$TOOLCHAIN/dotnet' PATH='$TOOLCHAIN/dotnet:$TOOLCHAIN/node/bin':\$PATH DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1"
case "$WHAT" in
	publish)
		OUT="${3:-$TREE/publish/linux-x64}"
		in_box "$WEB_BOX" "$DOTNET; cd '$TREE' && rm -rf '$OUT' && dotnet publish src/Lobby.Server -c Release -r linux-x64 --self-contained \
			-p:PublishSingleFile=true -p:DebugType=none -p:IncludeNativeLibrariesForSelfExtract=true -o '$OUT' > '$TREE/publish.log' 2>&1 \
			|| { tail -30 '$TREE/publish.log' >&2; exit 1; }; rm -f '$OUT'/*.pdb '$OUT/appsettings.Development.json'"
		echo "$OUT: Lobby.Server of commit $SOURCE_SHORT on branch $SOURCE_BRANCH"
		;;
	test)
		FILTER=""
		[ -n "${3:-}" ] && FILTER="--filter '$3'"
		# The names and messages of failed tests too, not only the last lines: a flaky failure must say which test it was.
		# in_box runs under set -e and pipefail: the exit of dotnet is kept, and a grep that finds no failed test is no error.
		in_box "$WEB_BOX" "$DOTNET; cd '$TREE' && dotnet test tests/Lobby.Tests $FILTER --nologo -v q --logger 'console;verbosity=normal' > '$TREE/lobby-test.log' 2>&1 && rc=0 || rc=\$?; \
			{ grep -E '^\s+Failed [A-Za-z0-9_.]+ \[|^\s+Error Message:' -A3 '$TREE/lobby-test.log' || true; } | head -40; tail -15 '$TREE/lobby-test.log'; exit \$rc"
		;;
	web)
		in_box "$WEB_BOX" "$DOTNET; export ENGINE_PATH='${ENGINE_PATH:-/engine/index.html}' RELEASE='${RELEASE:-}' KIT_VERSION='${KIT_VERSION:-}'; cd '$TREE/web' \
			&& npm ci --no-audit --no-fund > '$TREE/web-npm.log' 2>&1 && npm run -s build > '$TREE/web-build.log' 2>&1 \
			|| { tail -n 30 '$TREE'/web-*.log >&2; exit 1; }"
		echo "$TREE/deploy/site/app: the web lobby of commit $SOURCE_SHORT, engine at ${ENGINE_PATH:-/engine/index.html}"
		;;
	*)
		echo "lobby.sh publish|test|web <tree>" >&2
		exit 2
		;;
esac
