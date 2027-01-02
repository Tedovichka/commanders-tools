#!/usr/bin/env bash
# The quick way from a worktree of the engine to a picture of the mod's match, with no kit made (on the editing machine):
#   dev.sh build <worktree> [web] [server]        sync the worktree as it is and build it on the build host (errors only)
#   dev.sh kit <worktree>                         the mod folder by make-mod.py, its data checked, and a kit for the stands
#   dev.sh shot <worktree> <label> <army...>      a match on a stand of that kit; its pictures and logs into $DEV_OUT/<label>
#   dev.sh all <worktree> <label> <army...>       the three, one after the other
# shot takes the variables of talents-check.sh: BATTLE, SCENARIO (a file here), TALENTS, ENGINE_PARAMS, BATTLE_PAGE, GPU, CLICKS, PAGE_SHOTS.
# MAKE_MOD=<folder> takes make-mod.py and mod.ini from there (a try of its own). Each worktree has a tree, a kit and stands of
# its own there, so that several of them work at once.
set -euo pipefail
ZHR="$(cd "$(dirname "$0")" && pwd -P)"
. "$ZHR/../buildhost/common.sh"
FORK="${FORK:-$(cd "$ZHR/../.." && pwd -P)/mods-src/zh-reforged/repo}"
LOBBY_TREE="${LOBBY_TREE:-$HOME/work/Lobby-fix6}"
[ $# -ge 2 ] || { sed -n 2,9p "$0" >&2; exit 2; }
WHAT="$1"; TREE="$(cd "$2" && pwd -P)"; shift 2
NAME="$(basename "$TREE" | sed 's/^GeneralsGameCode-//')"
OUT="${DEV_OUT:-${TMPDIR:-/tmp}/zhr-dev/$NAME}"
R=commanders-host/zhr/dev
install_dev() {
	tar --no-xattrs -cf - -C "$ZHR" dev-remote.sh check.sh -C "$LOBBY_TREE/tools/mods" make-mod-index.py \
		| "${SSH[@]}" "mkdir -p $R/in/$NAME && tar -xf - -C $R"
}
build() { sync_tree "$TREE" WORKTREE "buildroot/zhr/$NAME"; install_dev; "${SSH[@]}" "bash $R/dev-remote.sh build $NAME $*" < /dev/null; }
kit() {
	local mod; mod="$(mktemp -d)"
	python3 -I "${MAKE_MOD:-$ZHR}/make-mod.py" "$mod/mod" "$FORK" | tail -1
	install_dev
	tar --no-xattrs -cf - -C "$mod" mod | "${SSH[@]}" "rm -rf $R/in/$NAME/mod && tar -xf - -C $R/in/$NAME"
	rm -rf "${mod:?}"
	"${SSH[@]}" "bash $R/dev-remote.sh kit $NAME ~/$R/in/$NAME/mod" < /dev/null
}
shot() {
	local label="${1:?a label}" vars="" v rc=0; shift
	install_dev
	if [ -n "${SCENARIO:-}" ]; then
		"${SSH[@]}" "cat > $R/in/$NAME/$label.scenario.txt" < "$SCENARIO"
		vars="SCENARIO=\$HOME/$R/in/$NAME/$label.scenario.txt "
	fi
	for v in BATTLE TALENTS ENGINE_PARAMS BATTLE_PAGE GPU GAME CLICKS PAGE_SHOTS; do [ -n "${!v+set}" ] && vars+="$v=$(printf %q "${!v}") "; done
	"${SSH[@]}" "$vars bash $R/dev-remote.sh shot $NAME $label $*" < /dev/null || rc=$?
	mkdir -p "$OUT"; rm -rf "${OUT:?}/${label:?}"; mkdir "$OUT/$label"
	"${SSH[@]}" "cd $R/out/$NAME/$label && tar -cf - --exclude=node_modules --exclude=profile --exclude='*.mjs' ." < /dev/null | tar -xf - -C "$OUT/$label"
	find "$OUT/$label" -name '*.png' | sort
	return $rc
}
case "$WHAT" in
	build) build "$@" ;;
	kit) kit ;;
	shot) shot "$@" ;;
	all) build; kit; shot "$@" ;;
	*) sed -n 2,9p "$0" >&2; exit 2 ;;
esac
