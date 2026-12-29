# Common to the scripts of this folder, which build and test on the Linux build host from the editing machine: the
# editing machine keeps the worktrees and git, all builds run there (README.md). Sourced, not run.
# <work> in the usage lines is the work folder that holds the worktrees.
[ -f "$HOME/.config/commanders/local.env" ] && . "$HOME/.config/commanders/local.env"
HOST="${BUILDHOST_HOST:?BUILDHOST_HOST=user@address of the build host, in ~/.config/commanders/local.env}"
KEY="${BUILDHOST_KEY:-$HOME/.ssh/commanders_buildhost}"
SSH=(ssh -i "$KEY" -o IdentitiesOnly=yes "$HOST")
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
INFRA=commanders-host/build-infra
BIN="$INFRA/bin"
# tar of macOS: without the resource forks and extended attributes, which come out as ._ files on Linux.
export COPYFILE_DISABLE=1
# What the sync of a tree leaves where it is there: the builds of the game, the web port and the lobby.
PROTECT="--filter='P /.source' --filter='P /build*/' --filter='P /publish/' --filter='P /deploy/site/app/' --filter='P node_modules/' \
--filter='P bin/' --filter='P obj/' --filter='P /*.log'"
# The variables that the scripts there take, passed on when set here.
PASS_ON=(CPUS_BUILD BUILD_JOBS RELEASE KIT_VERSION WEB_BUILD ENGINE_PATH TESTS KITS STAGING_DIR STAGING_PORT MODS MOD_LINKS KIT_XZ TEST_GAMES MAX_GAMES PROTOCOL OLD_APPS)

# install_remote: the scripts of remote/ into ~/commanders-host/build-infra/bin there, with the README.
install_remote() {
	# The old bin goes only once the new one is there (a tar that found nothing, from a wrong HERE, left no bin at all), and
	# aside, not away: a suite run in it keeps its scripts and its working folder; a day later it is removed.
	tar --no-xattrs -C "$HERE" -cf - remote README.md | "${SSH[@]}" "mkdir -p $INFRA && rm -rf $INFRA/remote && tar -xf - -C $INFRA \
		&& [ -f $INFRA/remote/run-slot.sh ] && find $INFRA -maxdepth 1 -name 'bin.old.*' -mmin +1440 -exec rm -rf {} + \
		&& { [ ! -e $BIN ] || mv $BIN $BIN.old.\$(date +%s); } && mv $INFRA/remote $BIN && chmod +x $BIN/*.sh"
}

# remote <script> [arguments]: runs a script of remote/ there, with the variables of PASS_ON that are set.
remote() {
	local vars="" var
	for var in "${PASS_ON[@]}"; do
		[ -n "${!var+set}" ] && vars+="$var=$(printf %q "${!var}") "
	done
	"${SSH[@]}" "${vars}$BIN/$(printf '%q ' "$@")"
}

# sync_tree <worktree> <commit or WORKTREE> <folder there>: a clean checkout of the commit (git archive) into the
# folder there. rsync there brings only the files that changed, so that the builds stay incremental, and keeps
# the outputs of the builds (PROTECT; git archive leaves .gitignore out). WORKTREE takes the files of the worktree as they are, with
# uncommitted changes, only when asked for. The folder gets .source, the commit for the version lines of the
# builds (load_source in remote/env.sh). A fourth argument names the branch of the commit for them, when more than one
# branch has it (git name-rev takes the nearest); the branch must hold the commit.
sync_tree() {
	local tree="$1" commit="${2:-HEAD}" dest="$3" named="${4:-}" sha branch dirty=false
	tree="$(cd "$tree" && pwd -P)"
	if [ "$commit" = WORKTREE ]; then
		sha="$(git -C "$tree" rev-parse HEAD)"
		git -C "$tree" diff --quiet HEAD || dirty=true
	else
		sha="$(git -C "$tree" rev-parse "$commit^{commit}")" || return 1
	fi
	if [ -n "$named" ]; then
		git -C "$tree" merge-base --is-ancestor "$sha" "refs/heads/$named" || { echo "branch $named does not hold ${sha:0:8}" >&2; return 1; }
		branch="$named"
	elif [ "$sha" = "$(git -C "$tree" rev-parse HEAD)" ]; then
		branch="$(git -C "$tree" rev-parse --abbrev-ref HEAD)"
	else
		branch="$(git -C "$tree" name-rev --name-only --refs='refs/heads/*' "$sha" 2>/dev/null | sed 's/[~^].*//')"
	fi
	[ -n "$branch" ] && [ "$branch" != undefined ] || branch="(no branch)"
	local source
	source="SOURCE_SHA=$sha
SOURCE_SHORT=${sha:0:8}
SOURCE_BRANCH=$(printf %q "$branch")
SOURCE_DATE=$(printf %q "$(git -C "$tree" log -1 --format=%cd --date=format:'%Y-%m-%d %H:%M:%S %z' "$sha")")
SOURCE_STAMP=$(git -C "$tree" log -1 --format=%ct "$sha")
SOURCE_COUNT=$(git -C "$tree" rev-list --count "$sha")
SOURCE_DIRTY=$dirty
SOURCE_TREE=$(basename "$tree")"
	{
		if [ "$commit" = WORKTREE ]; then
			git -C "$tree" ls-files -z --cached --others --exclude-standard | tar --no-xattrs -C "$tree" --null -T - -cf -
		else
			git -C "$tree" archive --format=tar "$sha"
		fi
	} | "${SSH[@]}" "set -e; T=\$(mktemp -d); tar -xf - -C \$T; mkdir -p $dest; rsync -rlpD --checksum --delete $PROTECT \$T/ $dest/; rm -rf \$T; printf '%s\n' $(printf %q "$source") > $dest/.source"
	echo "$dest: ${sha:0:8} on $branch$([ "$dirty" = true ] && echo ', with the uncommitted changes')"
}
