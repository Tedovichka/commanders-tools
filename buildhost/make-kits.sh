#!/usr/bin/env bash
# The server kit of Commanders Online, built and packed on the build host (remote/make-kit.sh), with the
# layout and names of make-kits.sh of tools/. The kit stays in ~/commanders-kits there;
# FETCH=1 copies it here into <work>/test-kits too (fetch-kit.sh does it later).
#   RELEASE="Beta" ./make-kits.sh
# The trees and their commits, clean checkouts of each:
#   SERVER_TREE=<work>/GeneralsGameCode-linux (feature/linux-server; GeneralsGameCode-release for the players)
#   WEB_TREE=<work>/GeneralsGameCode-web    LOBBY_TREE=<work>/Lobby
#   SERVER_COMMIT, WEB_COMMIT, LOBBY_COMMIT: HEAD of each by default, WORKTREE for the uncommitted state
#   SERVER_BRANCH, WEB_BRANCH, LOBBY_BRANCH: the branch the build stamps name, when more than one has the commit
#   WEB_BUILD=0 keeps the engine page that the web tree there has built
# One commit of commanders/main for the game server, the engine page and the native client's engine:
#   GAME_COMMIT=<commit> [GAME_TREE=<work>/GeneralsGameCode-unify] [LOBBY_TREE=<work>/Lobby-unify] ./make-kits.sh
#   GAME_COMMIT builds the three by the tree's tools/build-all (into all/<commit> of the build folder there, incrementally,
#   from one checkout), and the kit names that commit for all; SERVER_* and WEB_* are then not used. The lobby is then
#   that of unify/native by default (<work>/Lobby-unify), which finds the native shell at run time.
#   The apps for macOS and Android are built for that commit too (make-apps.sh). OLD_APPS=1 takes those of before, for a kit
#   that no player gets.
# Mods: each build of ~/commanders-kits/inputs/mods/<id> there (the lobby's tools/mods/build-mod.sh) goes into the kit when
# the lobby has the games of mods (tools/mods/make-mod-index.py), in both modes; MODS="contra" names them, MODS="" none:
#   GAME_COMMIT=<commanders/main> LOBBY_TREE=<work>/Lobby-games LOBBY_BRANCH=games/next MODS=contra ./make-kits.sh
set -euo pipefail
. "$(dirname "$0")/common.sh"
SERVER_TREE="${SERVER_TREE:-$HOME/work/GeneralsGameCode-linux}"
WEB_TREE="${WEB_TREE:-$HOME/work/GeneralsGameCode-web}"
if [ -n "${GAME_COMMIT:-}" ]; then
	LOBBY_TREE="${LOBBY_TREE:-$HOME/work/Lobby-unify}"
fi
LOBBY_TREE="${LOBBY_TREE:-$HOME/work/Lobby}"
name() { basename "$(cd "$1" && pwd -P)"; }
SERVER_DEST="buildroot/game/$(name "$SERVER_TREE")"
WEB_DEST="buildroot/web/$(name "$WEB_TREE")"
LOBBY_DEST="buildroot/lobby/$(name "$LOBBY_TREE")"
install_remote
if [ -n "${GAME_COMMIT:-}" ]; then
	GAME_TREE="${GAME_TREE:-$HOME/work/GeneralsGameCode-unify}"
	# The apps for macOS and Android, which carry an engine of their own, for the same commit (make-apps.sh), while the rest
	# builds. A kit of WORKTREE takes those of before (OLD_APPS, make-kit.sh): it is not for the players.
	APPS_PID=""
	if [ "$GAME_COMMIT" = WORKTREE ]; then
		OLD_APPS="${OLD_APPS:-1}"
	elif [ "${OLD_APPS:-0}" != 1 ]; then
		APPS_LOG="$(mktemp)"
		NEXT="v$(( $("${SSH[@]}" "cat ${KITS:-commanders-kits}/version.txt") + 1 ))"
		GAME_TREE="$GAME_TREE" "$HERE/make-apps.sh" "$GAME_COMMIT" "$NEXT" > "$APPS_LOG" 2>&1 & APPS_PID=$!
	fi
	export OLD_APPS="${OLD_APPS:-0}"
	# Its last line is the folder of the build there.
	BUILT="$(BRANCH="${GAME_BRANCH:-}" "$GAME_TREE/tools/build-all/build-all.sh" "$GAME_COMMIT" server web windows shell shell-linux | tee /dev/stderr | tail -1)"
	# The protocol of the commit: the kit takes the recordings of the benchmark of that protocol (make-kit.sh).
	if [ "$GAME_COMMIT" = WORKTREE ]; then
		PROTOCOL_H="$(cat "$GAME_TREE/Core/Libraries/Source/NetAuthority/Protocol.h")"
	else
		PROTOCOL_H="$(git -C "$GAME_TREE" show "$GAME_COMMIT:Core/Libraries/Source/NetAuthority/Protocol.h")"
	fi
	PROTOCOL="${PROTOCOL:-$(sed -n 's/.*PROTOCOL_VERSION = \([0-9]*\);.*/\1/p' <<< "$PROTOCOL_H" | head -1)}"
	sync_tree "$LOBBY_TREE" "${LOBBY_COMMIT:-HEAD}" "$LOBBY_DEST" "${LOBBY_BRANCH:-}"
	# GPL-3.0: the exact source of the engine of this kit goes on the site beside the apps (make-kit.sh puts it in
	# site/download/source/). It is the public snapshot of the commit (tools/publish/publish.py), checked as GitHub's is.
	if [ "$GAME_COMMIT" != WORKTREE ]; then
		C="$(git -C "$GAME_TREE" rev-parse --short=8 "$GAME_COMMIT")"
		S="$(mktemp -d)"
		UPSTREAM_BASE="$(git -C "$GAME_TREE" merge-base "$GAME_COMMIT" origin/main)" \
			python3 -I "$HERE/../publish/publish.py" "$GAME_TREE" "$GAME_COMMIT" "$S/out" \
			|| { sed 's/^/  /' "$S/out/hits.txt" >&2; echo "the source of $C does not pass the check of tools/publish: no kit" >&2; exit 1; }
		mv "$S/out/tree" "$S/commanders-engine-$C"
		tar -C "$S" -czf "$S/commanders-engine-$C-source.tar.gz" "commanders-engine-$C"
		"${SSH[@]}" "mkdir -p ~/commanders-kits/inputs/source"
		scp -q -i "$KEY" -o IdentitiesOnly=yes "$S/commanders-engine-$C-source.tar.gz" "$HOST:commanders-kits/inputs/source/"
		rm -rf "$S"
	else
		echo "WARNING: a kit of WORKTREE has no published source: not for the site (GPL-3.0)." >&2
	fi
	if [ -n "$APPS_PID" ]; then
		wait "$APPS_PID" || { cat "$APPS_LOG" >&2; exit 1; }
		cat "$APPS_LOG" >&2
		rm -f "$APPS_LOG"
	fi
	KIT="$(remote make-kit.sh --built "$BUILT" "$LOBBY_DEST" | tee /dev/stderr | tail -1)"
else
	sync_tree "$SERVER_TREE" "${SERVER_COMMIT:-HEAD}" "$SERVER_DEST" "${SERVER_BRANCH:-}"
	sync_tree "$WEB_TREE" "${WEB_COMMIT:-HEAD}" "$WEB_DEST" "${WEB_BRANCH:-}"
	sync_tree "$LOBBY_TREE" "${LOBBY_COMMIT:-HEAD}" "$LOBBY_DEST" "${LOBBY_BRANCH:-}"
	KIT="$(remote make-kit.sh "$SERVER_DEST" "$WEB_DEST" "$LOBBY_DEST" | tee /dev/stderr | tail -1)"
fi
echo "the kit on the build host: $KIT"
# The newest kits and the live ones stay; older ones go (remote/prune-kits.sh): the disk filled on 4 Nov.
remote prune-kits.sh || true
[ -n "${FETCH:-}" ] && "$HERE/fetch-kit.sh" "$(basename "$KIT")"
exit 0
