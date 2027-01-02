#!/usr/bin/env bash
# Puts the suite on the build host, ~/commanders-host/test (from the editing machine, where it is only edited):
#   ./sync.sh                 the scripts of the suite
#   ./sync.sh --sources [kit] also the source trees of the kit's commits (newest kit by default) for the unit tier:
#                             the game server's into game/test-server, the lobby's into lobby/test-lobby of the build folder,
#                             from the worktrees of the work folder that have them (git archive, as tools/buildhost does)
# Then on the build host: ~/commanders-host/test/suite.sh <tier> --kit <kit>.
set -euo pipefail
SUITE_DIR="$(cd "$(dirname "$0")" && pwd -P)"
. "$SUITE_DIR/../buildhost/common.sh"   # its HERE is tools/buildhost
DEST=commanders-host/test
tar --no-xattrs -C "$SUITE_DIR" --exclude .DS_Store -cf - . | "${SSH[@]}" "rm -rf $DEST.new && mkdir -p $DEST.new && tar -xf - -C $DEST.new \
	&& chmod +x $DEST.new/*.sh $DEST.new/*/*.sh && find \$(dirname $DEST) -maxdepth 1 -name \"\$(basename $DEST).old.*\" -mmin +1440 -exec rm -rf {} + \
	&& { [ ! -e $DEST ] || mv $DEST $DEST.old.\$(date +%s); } && mv $DEST.new $DEST && echo installed \$HOME/$DEST"
# the stand that zhr-tour runs; the scripts that serve the page and take the match are in the client's own tree
LAB="$SUITE_DIR/../zh-reforged/client/lab"
CLIENT_TREE="${CLIENT_TREE:-$HOME/work/ZeroHourReforged-web}" "$LAB/lab.sh" scripts
if [ "${1:-}" = --sources ]; then
	install_remote
	INFO="$("${SSH[@]}" ". \$HOME/$DEST/lib/common.sh; k=\$(kit_path ${2:-newest}); d=\$(kit_dir \"\$k\"); echo \$k; kit_info \"\$d\"")"
	echo "$INFO" | head -1
	SERVER="$(echo "$INFO" | sed -n 's/^server=//p')"; LOBBY="$(echo "$INFO" | sed -n 's/^lobby=//p')"
	find_tree() {
		local t
		for t in "$HOME"/work/"$1"*; do
			[ -d "$t/.git" ] || [ -f "$t/.git" ] || continue
			git -C "$t" cat-file -e "$2^{commit}" 2>/dev/null && { echo "$t"; return 0; }
		done
		return 1
	}
	T="$(find_tree GeneralsGameCode "$SERVER")" || { echo "no worktree has $SERVER" >&2; exit 1; }
	sync_tree "$T" "$SERVER" buildroot/game/test-server
	T="$(find_tree Lobby "$LOBBY")" || { echo "no worktree has $LOBBY" >&2; exit 1; }
	sync_tree "$T" "$LOBBY" buildroot/lobby/test-lobby
fi
