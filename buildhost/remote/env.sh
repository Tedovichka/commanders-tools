# The settings of the build scripts on the build host, which the scripts of tools/buildhost on the editing machine
# copy into ~/commanders-host/build-infra/bin and start over ssh. Sourced, not run.
#   CPUS_BUILD   the cores of the builds (default below): away from the cores of a game node on the same host;
#                the measuring runs announce theirs
#   BUILD_JOBS   the parallel jobs of a build, one per core
TOOLCHAIN="$HOME/work/toolchain"
INFRA="$HOME/commanders-host/build-infra"
KITS="${KITS:-$HOME/commanders-kits}"   # KITS=~/commanders-kits-test for a trial kit, with its own counter and inputs
CPUS_BUILD="${CPUS_BUILD:-16-21}"
BUILD_JOBS="${BUILD_JOBS:-6}"
GAME_BOX=commanders-build      # The C++ builds of the game server, with the deps in ~/src/deps
WEB_BOX=commanders-webbuild    # Emscripten, .NET and Node from $TOOLCHAIN

# in_box <box> <command line>: runs a command line of bash in a distrobox, pinned and niced.
# The box's own tools go before ~/.local/bin of the host: a cmake that pip put there for the host's python
# is no module in the box's python, and took the place of the box's cmake.
in_box() {
	local box="$1"
	shift
	distrobox enter "$box" -- taskset -c "$CPUS_BUILD" nice -n 10 bash -c "set -euo pipefail; export PATH=/usr/local/bin:/usr/bin:\$PATH; $*"
}

# load_source <tree>: the commit that the editing machine synced into the tree, see sync_tree in common.sh there.
load_source() {
	[ -f "$1/.source" ] || { echo "no $1/.source: sync the tree from the editing machine first" >&2; exit 1; }
	# shellcheck disable=SC1091
	. "$1/.source"
}
