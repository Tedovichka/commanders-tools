#!/usr/bin/env bash
# Pushes the work to the project's GitHub repositories (commanders-*, the remote "github"), after each merge and
# deploy: every local branch of the engine and of the lobby, and the commits of the tools. It commits nothing itself:
# other sessions keep work in progress in the tools, which goes up once they commit it. It never forces: a branch that
# someone rewrote stays as it is on GitHub and is named at the end.
#   tools/push-github.sh
set -uo pipefail
W="$HOME/work"
failed=()
# The resolver of macOS now and then answers git with "Could not resolve host: github.com" while host(1) finds it: then git
# gets GitHub's address from host(1), TLS checked as always.
if ! git -C "$W/tools" ls-remote -q github HEAD > /dev/null 2>&1; then
	ip="$(host github.com 2> /dev/null | awk '/has address/ { print $4; exit }')"
	if [ -n "$ip" ]; then
		export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.curloptResolve GIT_CONFIG_VALUE_0="github.com:443:$ip"
		echo "(github.com through $ip: the system resolver did not find it)"
	fi
fi

push_all() {
	local name="$1" dir="$2"
	echo "== $name"
	git -C "$dir" push github --all > "$W/.push-$name.log" 2>&1 || failed+=("$name: $(grep -m1 -E 'fatal|error' "$W/.push-$name.log")")
	grep -v -E '^(To |Everything up-to-date)' "$W/.push-$name.log"
	# A branch that GitHub refused (not a fast-forward) is told, not forced.
	local refused
	refused=$(git -C "$dir" push --dry-run --porcelain github --all 2>/dev/null | awk -F'\t' '$1 == "!" { print $2 }')
	[ -n "$refused" ] && failed+=("$name: $refused")
}

push_all engine "$W/GeneralsGameCode"
push_all lobby "$W/Lobby"

echo "== tools"
git -C "$W/tools" push -q github main > "$W/.push-tools.log" 2>&1 || failed+=("tools: $(grep -m1 -E 'fatal|error' "$W/.push-tools.log")")
grep -v '^To ' "$W/.push-tools.log"
uncommitted=$(git -C "$W/tools" status --porcelain | wc -l | tr -d ' ')
[ "$uncommitted" -gt 0 ] && echo "($uncommitted files of the tools are not committed and stay local)"

if [ ${#failed[@]} -gt 0 ]; then
	printf 'Not pushed:\n'
	printf '  %s\n' "${failed[@]}"
	exit 1
fi
echo "All pushed."
