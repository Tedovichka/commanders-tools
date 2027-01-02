#!/bin/bash
# On the host: tours of many armies one after the other, each in their engine alone and in a match of our server, and a
# report of what differs (compare.py).
#   sweep-remote.sh <label> "<tour>[:seconds[:option=value,...]] ..." "<army>[:enemy] ..."
# The exit is 0 when nothing differs. The two run at once. The reference is kept while the page and the scripts are the same. JOBS=2 runs two pairs at a time.
# AGAIN=1: a pair that differs is played once more, and what differs in one of the two alone is chance.
set -u; L=$HOME/commanders-host/zhr/lab; cd "$L" || exit 2
export PAGE=${PAGE:-$L/page}; LABEL=$1; TOURS=$2; ARMIES=$3; REPORT=$L/out/$LABEL.txt; : > "$REPORT"; : > "$REPORT.pairs"
declare -A FOE=([2]=4 [3]=2 [4]=3 [5]=8 [6]=10 [7]=12 [8]=5 [9]=11 [10]=6 [11]=9 [12]=7 [13]=2)
one() {	# tour army enemy seconds options slot
	local key ref=out/$1-$2-reference
	key=$(cat "$PAGE/commanders-mt.wasm" "$PAGE/engine-worker.js" run.mjs lab-remote.sh armies.mjs lab.mjs "tour-$1.mjs" 2>/dev/null | sha256sum | cut -c1-16)-$3-$4-$5
	if [ "$(cat "$ref/key" 2>/dev/null)" != "$key" ] || [ ! -s "$ref/lab.json" ]; then
		{ SLOT=$(($6 * 2)) bash lab-remote.sh reference "$1" "$2" "$3" "$4" ${5//,/ }; [ -s "$ref/lab.json" ] && echo "$key" > "$ref/key"; } &
	fi
	SLOT=$(($6 * 2 + 1)) bash lab-remote.sh server "$1" "$2" "$3" "$4" ${5//,/ }
	wait
	if [ -n "${AGAIN:-}" ] && ! python3 -I compare.py "out/$1-$2" | grep -q "^== .* 0 differences"; then
		TAG=-again SLOT=$(($6 * 2)) bash lab-remote.sh reference "$1" "$2" "$3" "$4" ${5//,/ } &
		TAG=-again SLOT=$(($6 * 2 + 1)) bash lab-remote.sh server "$1" "$2" "$3" "$4" ${5//,/ }
		wait
		python3 -I compare.py --again=-again "out/$1-$2" | grep -v "^sounds\|^particles\|^drawn" | tee -a "$REPORT"
	else
		python3 -I compare.py "out/$1-$2" | grep -v "^sounds\|^particles\|^drawn" | tee -a "$REPORT"
	fi
	echo "out/$1-$2" >> "$REPORT.pairs"
}
jobs=0
for t in $TOURS; do
	IFS=: read -r tour seconds options <<< "$t"
	for a in $ARMIES; do
		army=${a%:*}; enemy=${a#*:}; [ "$enemy" = "$a" ] && enemy=${FOE[$army]}
		one "$tour" "$army" "$enemy" "${seconds:-90}" "${options:-}" "$jobs" &
		jobs=$((jobs + 1)); [ $jobs -lt "${JOBS:-1}" ] || { wait; jobs=0; }
	done
done
wait
python3 -I compare.py $(cat "$REPORT.pairs") | grep "^sounds\|^particles\|^drawn" | tee -a "$REPORT"; rm -f "$REPORT.pairs"
echo "sweep $LABEL: $(grep -c '^==' "$REPORT") pairs, $(grep -c '^==.* 0 differences' "$REPORT") without a difference"
[ "$(grep -c "^==" "$REPORT")" -gt 0 ] && ! grep -v "^== .* 0 differences" "$REPORT" | grep -q .
