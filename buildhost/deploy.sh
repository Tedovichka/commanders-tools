#!/usr/bin/env bash
# Deploys a kit of the build host to the live site with only the parts that changed. Run it only on an explicit release decision.
# STAGING=1 deploys to the staging stand instead (staging.commanders-online.net, remote/staging-vm), as freely as a test.
#   ./deploy.sh <kit: vNNN, its name or its .tar.xz in ~/commanders-kits> [site|node|both]
#
# The parts are chosen by the kit's VERSION.txt against the place's. Nothing is hashed or compared file by file: the
# git history already says what changed. remote/deploy-parts.py says which.
# - The game's commit changed: the game server; the site gets the engine page and the apps too, and the lobby's app,
#   which names the engine that the page and the native client load.
# - The lobby's commit changed: the lobby service; the site gets its pages too.
# - The patch's changed: game/patch and site/patch.
# - A mod's version changed: that mod.
# - The custom maps' names, sizes or contents changed: custom-maps.
# The parts go from the kit as the suite unpacked it (test-kits; unpacked once if not there), as a tar:
# - site: the VPS, ~/commanders-server. They go into ~/commanders-server/.incoming/<kit> while the lobby runs, then
#   into place in a moment as hard links (cp -alf puts a new file in place of the old one, so the running lobby keeps its
#   own), and the lobby restarts at once, in the same call, its database copied first; its matches go on. Until it is up
#   again, the lobby of before serves the new site and sends the pages of before that connect away, but for a player
#   whose match starts or runs (LobbyHub, SiteBuild): the shorter, the better. The engine pages, the
#   patch (site/patch/<version>, kits of after 10 Nov 2026) and the mods (site/mods/<id>/<version>) of before stay on
#   the site beside the new, for the matches that play them.
#   A small node beside the lobby (remote/local-node-setup.sh), which takes the games first, follows the lobby: once the lobby
#   restarted, its next color starts from the lobby's kit, and the other drains (local_node).
# - node: the game node, /srv/commanders-node, which serves no site.
#   With its colors (remote/node-release.sh; the services of install-node-colors.sh of the kits of after 10 Nov 2026):
#   the kit goes into releases/<kit>, hard links of the current release with the parts over them, and the color that is
#   not current starts from it beside the other. Once the lobby restarted with the kit, the new color is current and the
#   old one drains: it finishes its games, gets no new one, and stops by itself. Nothing waits for the matches: a match
#   plays on with the versions it started with (hot update). A color that still drains the games of a kit before is
#   waited for (WAIT_MIN) before it takes the next kit.
#   Without them (the setup before): the node is stopped for the files and started again, so a deploy waits for no
#   match, and so does the restart of the lobby.
#
# The variables:
#   PLAN=1             shows what would go and changes nothing
#   BWLIMIT=bytes/s    the rate to the VPS, over an uplink that the live matches of the node may share (4 MB/s)
#   WAIT_MIN=n         how long it waits for no live match, or for a color that drains (default 30)
#   KEEP_MAPS=1        leaves the place's custom maps as they are: the kit's may hold maps of work not released yet
#                      (v205 carried the bots' builds of the casino maps and a new Destruction Station 32)
#   FORCE=1            does not wait: a restart of the lobby keeps the matches (lobby-restart), one of a node without
#                      colors ends its own; with colors it stops a color that still drains, and deploys the site or the
#                      node alone where their game servers then differ (the node drains, and new matches find none)
#   STAGING=1          the staging stand: its lobby and node in one machine on the build host (remote/staging-vm), open as
#                      the live site is, no uplink to share (STAGING_BWLIMIT, 200 MB/s)
#   COLORS=1           sets up the colors of the node once, with the deploy of a kit that has them: it waits for no match,
#                      moves the kit of /srv/commanders-node to releases/<kit>, installs the services of the colors with
#                      the settings of commanders-node.service, which is disabled, and starts blue
set -euo pipefail
. "$(dirname "$0")/common.sh"
KIT_ARG="${1:?./deploy.sh <kit> [site|node|both]}"
WHERE="${2:-both}"
case "$WHERE" in site|node|both) ;; *) echo "where: site, node or both" >&2; exit 2 ;; esac
BWLIMIT="${BWLIMIT:-4000000}"
# Keepalives on the long calls to the build host: without them deploys to the stand broke with "Connection reset by peer".
SSH=(ssh -i "$KEY" -o IdentitiesOnly=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=8 "$HOST")
WAIT_MIN="${WAIT_MIN:-30}"
SITE=https://play.commanders-online.net
VPS=(ssh -i "$HOME/.ssh/commanders_vps2" -o IdentitiesOnly=yes "commanders@${VPS_HOST:?VPS_HOST=address of the VPS, in ~/.config/commanders/local.env}")
VM='ssh -i ~/.ssh/commanders_vm -p 2222 -o UserKnownHostsFile=~/.ssh/known_hosts_vm commanders@127.0.0.1'
# KEEP.<place> in ~/commanders-kits: the kits that are live there, which prune-kits.sh keeps.
KEEP_SITE=KEEP.site
KEEP_NODE=KEEP.node
if [ "${STAGING:-}" = 1 ]; then
	# The staging stand: its lobby and its node in one machine on the build host, reached by ssh through it.
	# The lobby is in ~/commanders-server and is the user service commanders-lobby, as on the VPS, and the node is in
	# /srv/commanders-node with its colors, as on the live node: the rest of the deploy is the same.
	SITE=https://staging.commanders-online.net
	VPS=(ssh -i "$KEY" -o IdentitiesOnly=yes -o "ProxyCommand=ssh -i $KEY -o IdentitiesOnly=yes -W %h:%p $HOST" \
		-o UserKnownHostsFile="$HOME/.ssh/known_hosts_staging_vm" -o StrictHostKeyChecking=accept-new -p 2223 commanders@127.0.0.1)
	VM='ssh -i ~/.ssh/commanders_vm -p 2223 -o UserKnownHostsFile=~/.ssh/known_hosts_staging_vm commanders@127.0.0.1'
	KEEP_SITE=KEEP.staging-site
	KEEP_NODE=KEEP.staging-node
	BWLIMIT="${STAGING_BWLIMIT:-200000000}"
fi
PARTS="~/$BIN/deploy-parts.py"
LT=commanders-host

install_remote >/dev/null
KIT="$("${SSH[@]}" ". ~/$LT/test/lib/common.sh && kit_path '$KIT_ARG'")"
NAME="$(basename "$KIT" .tar.xz)"
# The parts for the site come in here on the VPS, beside the folder that the lobby serves (site/).
STAGE="\$HOME/commanders-server/.incoming/$NAME"
# The kit unpacked, as the suite has it.
KDIR="$("${SSH[@]}" ". ~/$LT/test/lib/common.sh && kit_dir '$KIT' | tail -1")"
VER="$(echo "$NAME" | grep -o 'v[0-9]*-' | tr -d -)"
echo "kit: $NAME ($KDIR)"

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

games() {
	curl -s --max-time 10 "$SITE/api/status" | python3 -c 'import json, sys; print(json.load(sys.stdin)["games"])' 2>/dev/null || echo "?"
}

# wait_quiet <what>: until no match runs on the site, WAIT_MIN at most; FORCE=1 does not wait.
wait_quiet() {
	local waited=0 n
	while n="$(games)"; [ "$n" != 0 ]; do
		[ "${FORCE:-}" = 1 ] && { echo "$n matches run: $1 anyway (FORCE=1)"; return 0; }
		[ "$waited" -ge $((WAIT_MIN * 60)) ] && { echo "$n matches still run after $WAIT_MIN min: $1 not done (FORCE=1 does it)" >&2; return 1; }
		[ "$waited" = 0 ] && echo "$n matches run: $1 waits for them (WAIT_MIN=$WAIT_MIN)"
		sleep 30; waited=$((waited + 30))
	done
}

# vm <command>: runs a command on the game node, from the build host.
vm() { "${SSH[@]}" "$VM $(printf %q "$1")"; }

# plan <site|node> <the place's VERSION.txt> <its maps signature>: the paths, into $TMP/<place>.paths, and onto
# the build host as /tmp/deploy-<place>.paths for the tar there.
plan() {
	"${SSH[@]}" "cat > /tmp/deploy-$1-VERSION.txt && python3 $PARTS paths '$KDIR' /tmp/deploy-$1-VERSION.txt $1 '$3' > /tmp/deploy-$1.paths && cat /tmp/deploy-$1.paths" \
		< "$2" > "$TMP/$1.paths"
	echo "  $(wc -l < "$TMP/$1.paths" | tr -d ' ') paths: $(tr '\n' ' ' < "$TMP/$1.paths" | cut -c1-220)"
}

game_of() { sed -n 's/^Game: commit \([0-9a-f]*\).*/\1/p' "$1" | head -1; }

# What there is: the kit, the site, the node and its colors.
"${SSH[@]}" "cat '$KDIR/VERSION.txt'" > "$TMP/kit.VERSION.txt"
"${VPS[@]}" 'cat $HOME/commanders-server/VERSION.txt' > "$TMP/site.VERSION.txt"
# node_state: what node-release.sh says of the node, the script on stdin: PLAN=1 writes nothing anywhere.
node_state() { "${SSH[@]}" "$VM 'bash -s state'" < "$HERE/remote/node-release.sh"; }
NODE_STATE="$(node_state)"
nstate() { sed -n "s/.* $1=\([^ ]*\).*/\1/p" <<<" $NODE_STATE"; }
KIT_COLORS="$("${SSH[@]}" "[ -f '$KDIR/install-node-colors.sh' ] && echo yes || echo no")"
NODE_DIR=/srv/commanders-node
[ "$(nstate colors)" = yes ] && NODE_DIR=/srv/commanders-node/current
"${SSH[@]}" "$VM 'cat $NODE_DIR/VERSION.txt'" > "$TMP/node.VERSION.txt"
# hot: the node has its colors, and the kit's lobby and node know them; migrate: COLORS=1 sets them up now; old: neither.
MODE=old
if [ "$(nstate colors)" = yes ]; then
	if [ "$KIT_COLORS" != yes ] && [ "${FORCE:-}" != 1 ]; then
		echo "the node runs as colors, and $NAME is a kit of before them (no install-node-colors.sh): its node would take all the" \
			"ports of the node under one name. Deploy a newer kit (FORCE=1 deploys it anyway)." >&2
		exit 1
	fi
	MODE=hot
	echo "node: colors, current $(nstate current) ($(nstate "$(nstate current)")), $(nstate idle) $(nstate "active_$(nstate idle)") ($(nstate "$(nstate idle)"))"
elif [ "${COLORS:-}" = 1 ] && [ "$WHERE" != site ]; then
	[ "$KIT_COLORS" = yes ] || { echo "COLORS=1: $NAME has no install-node-colors.sh, a kit of a lobby of before 10 Nov 2026" >&2; exit 1; }
	MODE=migrate
	echo "node: the kit in its folder ($(nstate flat)); COLORS=1 sets up its colors with this deploy"
fi
# With colors, the site and the node must keep one game server: a node of another than the lobby's drains, and so would
# the color that the deploy replaced, so that new matches would find no node.
if [ "$MODE" = hot ]; then
	SITE_GAME="$(game_of "$TMP/site.VERSION.txt")"
	NODE_GAME="$(game_of "$TMP/node.VERSION.txt")"
	[ "$WHERE" = node ] || SITE_GAME="$(game_of "$TMP/kit.VERSION.txt")"
	[ "$WHERE" = site ] || NODE_GAME="$(game_of "$TMP/kit.VERSION.txt")"
	if [ "$SITE_GAME" != "$NODE_GAME" ] && [ "${FORCE:-}" != 1 ]; then
		echo "the lobby would run the game server $SITE_GAME and the node $NODE_GAME: deploy both (FORCE=1 deploys $WHERE alone)" >&2
		exit 1
	fi
fi

if [ "$WHERE" != node ]; then
	echo "== site (VPS)"
	MAPS="$("${VPS[@]}" 'python3 - maps $HOME/commanders-server' < "$HERE/remote/deploy-parts.py")"
	[ "${KEEP_MAPS:-}" = 1 ] && MAPS=keep
	plan site "$TMP/site.VERSION.txt" "$MAPS"
fi
NODE_SKIP=""
if [ "$WHERE" != site ]; then
	echo "== node"
	MAPS="$("${SSH[@]}" "$VM 'python3 - maps $NODE_DIR'" < "$HERE/remote/deploy-parts.py")"
	[ "${KEEP_MAPS:-}" = 1 ] && MAPS=keep
	plan node "$TMP/node.VERSION.txt" "$MAPS"
	if [ "$MODE" = hot ] && [ "$(nstate "$(nstate current)")" = "$NAME" ]; then
		NODE_SKIP="the current color runs $NAME already"
		echo "  $NODE_SKIP"
	fi
fi
echo "mode: $MODE"
[ "${PLAN:-}" = 1 ] && exit 0
# The script of the releases into the VM, for the calls that change the node.
[ "$MODE" = old ] || "${SSH[@]}" "$VM 'cat > ~/node-release.sh'" < "$HERE/remote/node-release.sh"

# site_upload: the parts into the stage, the lobby running on.
site_upload() {
	"${VPS[@]}" "rm -rf $STAGE && mkdir -p $STAGE"
	if [ "${STAGING:-}" = 1 ]; then
		# The stand's machine is on the build host: the parts go there from the kit straight, not through the editing
		# machine (that way broke after 10 minutes, "Connection reset by peer").
		"${SSH[@]}" "cd '$KDIR' && tar -cf - -T /tmp/deploy-site.paths | $VM 'tar -C ~/commanders-server/.incoming/$NAME -xf - && head -1 ~/commanders-server/.incoming/$NAME/VERSION.txt | grep -qF \"($VER)\"'" \
			|| { echo "the parts of $NAME did not arrive whole on the stand: nothing changed there" >&2; exit 1; }
		return
	fi
	# Nothing but the tar on stdout (on 4 Nov an ls into this pipe spoiled the archive).
	"${SSH[@]}" "cd '$KDIR' && tar -cf - -T /tmp/deploy-site.paths | python3 $PARTS throttle $BWLIMIT" \
		| "${VPS[@]}" "tar -C $STAGE -xf - && head -1 $STAGE/VERSION.txt | grep -qF '($VER)'" \
		|| { echo "the parts of $NAME did not arrive whole on the VPS: nothing changed there" >&2; exit 1; }
}

# site_swap: the parts into place in a moment, as hard links, and the lobby restarted with them in the same call to the
# VPS, its database copied before: between the two the lobby of before serves the new site (see the top). A site that did
# not take the kit keeps the lobby running. It waits for no match unless the node has no colors, before anything changes.
site_swap() {
	[ "$MODE" = hot ] || wait_quiet "the restart of the lobby"
	"${VPS[@]}" "cp -a \$HOME/commanders-server/data/lobby.db \$HOME/lobby.db.bak-$NAME-\$(date -u +%Y%m%d-%H%M) \
		&& cd $STAGE && cp -alf . \$HOME/commanders-server/ && cd \$HOME && rm -rf $STAGE && echo $NAME > \$HOME/commanders-server/.deployed-kit \
		&& { head -1 \$HOME/commanders-server/VERSION.txt | grep -qF '($VER)' || { echo 'the site did not take $NAME: its VERSION.txt is not of it; the lobby was not restarted' >&2; exit 1; }; } \
		&& systemctl --user restart commanders-lobby"
}

# site_restart: until the lobby that site_swap restarted answers, then the rest of the site that may wait.
site_restart() {
	for i in $(seq 1 60); do
		[ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$SITE/api/ping")" = 204 ] && { echo "lobby up after $i s"; break; }
		sleep 1
	done
	# The players' Linux bundles of the kits before go: each has its version in its name (make-kit.sh, after v220), and
	# a deploy leaves the old ones. Only the one that index.json names stays, and only when it is there.
	"${VPS[@]}" 'cd $HOME/commanders-server/site/download 2>/dev/null || exit 0; keep=$(python3 -I -c "import json; i = json.load(open(\"index.json\")); print((i.get(\"linux-app\") or i[\"linux\"])[\"file\"])" 2>/dev/null); [ -n "$keep" ] && [ -f "$keep" ] || exit 0; for f in commanders-online-linux-x86_64*.tar.gz; do [ "$f" = "$keep" ] || { rm -f -- "$f"; echo "removed the old bundle $f"; }; done'
	"${VPS[@]}" 'head -1 $HOME/commanders-server/VERSION.txt'
	"${SSH[@]}" "echo $NAME > ~/commanders-kits/$KEEP_SITE"
}

# node_hot: the kit as a release, and the color that is not current started from it, once that color is free.
node_hot() {
	local idle waited=0
	idle="$(nstate idle)"
	while [ "$(nstate "active_$idle")" = active ] && [ "$(nstate "$idle")" != "$NAME" ]; do
		if [ "${FORCE:-}" = 1 ]; then
			echo "commanders-node@$idle still drains the games of $(nstate "$idle"): stopped (FORCE=1), its games end"
			vm "sudo systemctl stop commanders-node@$idle"
			break
		fi
		[ "$waited" -ge $((WAIT_MIN * 60)) ] && { echo "commanders-node@$idle still drains the games of $(nstate "$idle") after $WAIT_MIN min: the node was not deployed (FORCE=1 stops it)" >&2; exit 1; }
		[ "$waited" = 0 ] && echo "commanders-node@$idle still drains the games of $(nstate "$idle"): the deploy waits for it (WAIT_MIN=$WAIT_MIN)"
		sleep 30; waited=$((waited + 30))
		NODE_STATE="$(node_state)"
	done
	"${SSH[@]}" "cd '$KDIR' && tar -cf - -T /tmp/deploy-node.paths | $VM 'bash ~/node-release.sh unpack $NAME'"
	vm "bash ~/node-release.sh start $NAME"
	# It says hello to the lobby that runs now, which takes it as current or as of another build.
	for i in $(seq 1 30); do
		"${VPS[@]}" "journalctl --user -u commanders-lobby --since '-2 min' --no-pager | grep -q 'Node [a-z0-9-]*-$idle connected'" \
			&& { echo "commanders-node@$idle connected to the lobby after $((i * 2)) s"; return 0; }
		sleep 2
	done
	echo "commanders-node@$idle did not connect to the lobby in 60 s: see journalctl -u commanders-node@$idle in the VM" >&2
	exit 1
}

# node_old: the node stopped for the files and started again, with no match.
node_old() {
	wait_quiet "the restart of the node"
	"${SSH[@]}" "cd '$KDIR' && tar -cf - -T /tmp/deploy-node.paths | $VM 'sudo systemctl stop commanders-node && sudo -u commanders-node tar -C /srv/commanders-node -xUf - 2>&1 | grep -v \"Directory not empty\|Exiting with failure\" | head -3 >&2; sudo -u commanders-node rm -f /srv/commanders-node/.deployed-kit; echo $NAME | sudo -u commanders-node tee /srv/commanders-node/.deployed-kit >/dev/null; sudo systemctl start commanders-node; sleep 3; systemctl is-active commanders-node; head -1 /srv/commanders-node/VERSION.txt'"
}

# node_migrate: COLORS=1, with no match: the kit of the folder to releases/<kit>, the colors, blue started.
node_migrate() {
	wait_quiet "the setup of the colors of the node"
	"${SSH[@]}" "cd '$KDIR' && tar -cf - -T /tmp/deploy-node.paths | $VM 'sudo systemctl stop commanders-node && bash ~/node-release.sh migrate $NAME'"
}

# local_node: the small node beside the lobby (remote/local-node-setup.sh), where there is one: its idle color starts from
# the kit that the lobby runs now, hard links on the same disk, once the lobby restarted with it; then the other color
# drains. A color that still drains the games of a kit before is waited for (WAIT_MIN), as on the node.
LOCAL_NODE='NODE_ROOT=/srv/commanders-local-node NODE_UNIT=commanders-local-node'
local_node() {
	local waited=0 code state cur idle name
	"${VPS[@]}" '[ -L /srv/commanders-local-node/current ]' || return 0
	echo "== local node"
	"${VPS[@]}" 'cat > ~/node-release.sh' < "$HERE/remote/node-release.sh"
	state=" $("${VPS[@]}" "$LOCAL_NODE bash ~/node-release.sh state")"
	cur="$(sed -n 's/.* current=\([a-z]*\).*/\1/p' <<<"$state")"
	idle="$(sed -n 's/.* idle=\([a-z]*\).*/\1/p' <<<"$state")"
	[ "$(sed -n "s/.* $cur=\([^ ]*\).*/\1/p" <<<"$state")" = "$NAME" ] && { echo "  it runs $NAME already"; return 0; }
	"${VPS[@]}" "$LOCAL_NODE bash ~/node-release.sh copy $NAME \$HOME/commanders-server"
	while :; do
		code=0
		"${VPS[@]}" "$LOCAL_NODE bash ~/node-release.sh start $NAME" || code=$?
		[ "$code" = 0 ] && break
		[ "$code" = 3 ] && [ "$waited" -lt $((WAIT_MIN * 60)) ] || { echo "the local node did not start $NAME: it keeps the kit before, and drains" >&2; return 1; }
		sleep 30; waited=$((waited + 30))
	done
	name="$("${VPS[@]}" 'sed -n "s/^NODE_NAME=//p" /srv/commanders-local-node/node.env | tail -1')"
	for i in $(seq 1 30); do
		if "${VPS[@]}" "journalctl --user -u commanders-lobby --since '-2 min' --no-pager | grep -q 'Node $name-$idle connected'"; then
			echo "$name-$idle connected to the lobby after $((i * 2)) s"
			"${VPS[@]}" "$LOCAL_NODE bash ~/node-release.sh switch && $LOCAL_NODE bash ~/node-release.sh gc 2"
			return 0
		fi
		sleep 2
	done
	echo "$name-$idle did not connect to the lobby in 60 s: see journalctl -u commanders-local-node@$idle" >&2
	return 1
}

node_lines() {
	sleep 8
	"${VPS[@]}" "journalctl --user -u commanders-lobby --since '-2 min' --no-pager | grep -o 'Node [a-z0-9-]* \(connected.*build [0-9a-f]*\|drains.*\|runs the game server.*\)' | tail -4"
}

case "$WHERE:$MODE" in
	site:*)
		site_upload; site_swap; site_restart; local_node || true ;;
	both:hot)
		site_upload
		[ -n "$NODE_SKIP" ] || node_hot
		site_swap; site_restart
		[ -n "$NODE_SKIP" ] || vm 'bash ~/node-release.sh switch'
		"${SSH[@]}" "echo $NAME > ~/commanders-kits/$KEEP_NODE"
		local_node || true
		node_lines ;;
	node:hot)
		[ -n "$NODE_SKIP" ] || { node_hot; vm 'bash ~/node-release.sh switch'; }
		"${SSH[@]}" "echo $NAME > ~/commanders-kits/$KEEP_NODE"
		node_lines ;;
	both:migrate)
		site_upload; site_swap; site_restart; local_node || true
		node_migrate
		"${SSH[@]}" "echo $NAME > ~/commanders-kits/$KEEP_NODE"
		node_lines ;;
	node:migrate)
		node_migrate
		"${SSH[@]}" "echo $NAME > ~/commanders-kits/$KEEP_NODE"
		node_lines ;;
	both:old)
		site_upload; site_swap; site_restart; local_node || true
		node_old
		"${SSH[@]}" "echo $NAME > ~/commanders-kits/$KEEP_NODE"
		node_lines ;;
	node:old)
		node_old
		"${SSH[@]}" "echo $NAME > ~/commanders-kits/$KEEP_NODE"
		node_lines ;;
esac
# The releases of the node that no color names and no process runs from, but the newest 3: a rollback deploys one of them.
[ "$MODE" = old ] || [ "$WHERE" = site ] || vm 'bash ~/node-release.sh gc' || true
"${SSH[@]}" "$BIN/prune-kits.sh" || true
