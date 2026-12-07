#!/usr/bin/env bash
# Publishes the public snapshots of the three repos to GitHub (Tedovichka/commanders-engine, -lobby, -tools): one
# branch main per repo, one commit per publish, no other history. publish.py builds each snapshot and refuses it
# while personal or machine information is in it.
#   tools/publish/publish.sh [--dry-run] ["message"]
# --dry-run builds and checks the snapshots and commits them locally, without pushing.
set -euo pipefail
W="${WORK_DIR:-$HOME/work}"
HERE="$(cd "$(dirname "$0")" && pwd)"
PUB="$W/publish"
DRY=0; [ "${1:-}" = --dry-run ] && { DRY=1; shift; }
MSG="${1:-Commanders Online snapshot}"
NAME=Tedovichka; EMAIL=tedovichka@users.noreply.github.com
mkdir -p "$PUB"
failed=0
publish() {
	local name="$1" repo="$2" ref="$3" base="${4:-}"
	local out="$PUB/$name" git="$PUB/$name.git"
	echo "== $name ($ref)"
	if ! UPSTREAM_BASE="$base" python3 -I "$HERE/publish.py" "$repo" "$ref" "$out"; then
		sed 's/^/  /' "$out/hits.txt" | head -40
		failed=1; return
	fi
	[ -d "$git" ] || git init -q --bare -b main "$git"
	export GIT_DIR="$git" GIT_WORK_TREE="$out/tree"
	git add -A
	if git rev-parse -q --verify main >/dev/null && git diff --cached --quiet main; then
		echo "  nothing changed"
	else
		GIT_AUTHOR_NAME=$NAME GIT_AUTHOR_EMAIL=$EMAIL GIT_COMMITTER_NAME=$NAME GIT_COMMITTER_EMAIL=$EMAIL \
			git commit -q -m "$MSG" && echo "  committed $(git rev-parse --short main)"
	fi
	if [ $DRY = 0 ]; then
		git push -q "https://github.com/Tedovichka/commanders-$name.git" main:main && echo "  pushed"
	fi
	unset GIT_DIR GIT_WORK_TREE
}
publish engine "$W/GeneralsGameCode" commanders/main "$(git -C "$W/GeneralsGameCode" merge-base commanders/main origin/main)"
publish lobby "$W/Lobby" release/next
publish tools "$W/tools" main
[ $failed = 0 ] || { echo "Refused: personal or machine information is still in the snapshots above." >&2; exit 1; }
