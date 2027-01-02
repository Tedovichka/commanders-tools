#!/usr/bin/env bash
# One case of qa.mjs on a stand of the suite (stand.sh), its logs and result.json in the out folder:
#   run-case.sh <case> <stand folder> <out folder>
# The browser runs in the box commanders-web on CPUS at nice NICE (never 16-21). What the case needs around it:
# - bot-lose: its scenario (no money) armed as the next game of the stand, and the stand's own put back after;
# - network-*, wait-*: the page of the last player behind net-proxy.mjs on the stand's proxy port, cut by its file;
# - node-away: a game node of the stand (stand.sh node-up), killed by the case, cleaned up after.
# Pass: qa.mjs ends with 0 and no FINDING. Screenshots only with a finding (QA_SHOTS=all for every one).
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
. "$HERE/../lib/common.sh"
CASE="$1"; STAND="$(readlink -f "$2")"; OUT="$3"
mkdir -p "$OUT"
OUT="$(readlink -f "$OUT")"
URL="$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["url"])' "$STAND/stand.json")"
PROXY_PORT="$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["proxyPort"])' "$STAND/stand.json")"
T0=$(date +%s.%N)
NEXT="$STAND/data/matches/next-game-scenario.txt"
SAVED=""
if [ -f "$NEXT" ]; then SAVED="$OUT/stand-scenario.txt"; cp "$NEXT" "$SAVED"; fi
case "$CASE" in
	bot-lose) mkdir -p "$STAND/data/matches"; printf 'money 0\n' > "$NEXT" ;;
	# Two Combat Cycles, a Rebel and Jarmen Kell at the start of the GLA player, from the start towards the middle.
	# object <template> x y z angle health veterancy construction id container upgrades
	rider-select) mkdir -p "$STAND/data/matches"; printf '%s\n' 'origin start' 'money 10000' \
		'object GLACommandCenter -220 0 0 0 1 0 -1 1 0 -' \
		'object GLAVehicleCombatBike 110 -90 0 0 1 0 -1 2 0 -' \
		'object GLAVehicleCombatBike 110 90 0 0 1 0 -1 3 0 -' \
		'object GLAInfantryRebel 30 -90 0 0 1 0 -1 4 0 -' \
		'object GLAInfantryJarmenKell 30 90 0 0 1 0 -1 5 0 -' > "$NEXT" ;;
	# The Tedovichka Patch: the GLA player's command center, two Technicals (5 seats each), a Battle Bus (8) and nine
	# Rebels at its start, which its button boards evenly (3 in each), and the command center whose queue it locks.
	tpatch-buttons) mkdir -p "$STAND/data/matches"; printf '%s\n' 'origin start' 'money 10000' \
		'object GLACommandCenter -260 0 0 0 1 0 -1 1 0 -' \
		'object GLAVehicleTechnicalChassisOne 60 -120 0 0 1 0 -1 2 0 -' \
		'object GLAVehicleTechnicalChassisOne 60 0 0 0 1 0 -1 3 0 -' \
		'object GLAVehicleBattleBus 60 120 0 0 1 0 -1 4 0 -' \
		'object GLAInfantryRebel -60 -80 0 0 1 0 -1 5 0 -' \
		'object GLAInfantryRebel -60 -40 0 0 1 0 -1 6 0 -' \
		'object GLAInfantryRebel -60 0 0 0 1 0 -1 7 0 -' \
		'object GLAInfantryRebel -60 40 0 0 1 0 -1 8 0 -' \
		'object GLAInfantryRebel -60 80 0 0 1 0 -1 9 0 -' \
		'object GLAInfantryRebel -100 -60 0 0 1 0 -1 10 0 -' \
		'object GLAInfantryRebel -100 -20 0 0 1 0 -1 11 0 -' \
		'object GLAInfantryRebel -100 20 0 0 1 0 -1 12 0 -' \
		'object GLAInfantryRebel -100 60 0 0 1 0 -1 13 0 -' \
		'object GLABarracks -160 -330 0 0 1 0 -1 14 0 -' \
		'object GLABarracks -160 330 0 0 1 0 -1 15 0 -' \
		'object StanApartment01 440 -110 0 0 1 0 -1 16 0 -' \
		'object StanApartment01 440 0 0 0 1 0 -1 17 0 -' \
		'object StanApartment01 440 110 0 0 1 0 -1 18 0 -' \
		'object GLAInfantryTunnelDefender 220 -50 0 0 1 0 -1 19 0 -' \
		'object GLAInfantryTunnelDefender 220 -20 0 0 1 0 -1 20 0 -' \
		'object GLAInfantryTunnelDefender 220 10 0 0 1 0 -1 21 0 -' \
		'object GLAInfantryTunnelDefender 250 -50 0 0 1 0 -1 22 0 -' \
		'object GLAInfantryTunnelDefender 250 -20 0 0 1 0 -1 23 0 -' \
		'object GLAInfantryTunnelDefender 250 10 0 0 1 0 -1 24 0 -' > "$NEXT" ;;
	# Three laser Crusaders of the Laser General, powered by a cold fusion plant, 120-135 from a command center that they
	# attack (ClientTrace forceattack of the case): a beam every 2 s from each.
	laser-beams|laser-beams-webgpu) mkdir -p "$STAND/data/matches"; printf '%s\n' 'origin start' 'money 10000' \
		'object Lazr_AmericaCommandCenter -120 0 0 0 1 0 -1 1 0 -' \
		'object Lazr_AmericaPowerPlant -120 160 0 0 1 0 -1 2 0 -' \
		'object Lazr_AmericaTankCrusader 0 -60 0 0 1 0 -1 3 0 -' \
		'object Lazr_AmericaTankCrusader 0 0 0 0 1 0 -1 4 0 -' \
		'object Lazr_AmericaTankCrusader 0 60 0 0 1 0 -1 5 0 -' > "$NEXT" ;;
	# hud-spectator: sixteen players on Casino Resurrection 16, each with two power plants and one or two superweapons behind its
	# start, for the list of the players of a spectator and the timers of the superweapons.
	hud-spectator) mkdir -p "$STAND/data/matches"; {
		SW=(AmericaParticleCannonUplink ChinaNuclearMissileLauncher GLAScudStorm); ID=1
		for S in $(seq 0 15); do
			printf '%s\n' "slot $S" 'origin start' 'money 20000' 'rank 3'
			printf 'object AmericaPowerPlant -160 -110 0 0 1 0 -1 %d 0 -\n' "$ID"; ID=$((ID + 1))
			printf 'object AmericaPowerPlant -160 110 0 0 1 0 -1 %d 0 -\n' "$ID"; ID=$((ID + 1))
			printf 'object %s -280 0 0 0 1 0 -1 %d 0 -\n' "${SW[$((S % 3))]}" "$ID"; ID=$((ID + 1))
			if [ $((S % 2)) -eq 0 ]; then printf 'object %s -280 200 0 0 1 0 -1 %d 0 -\n' "${SW[$(((S + 1) % 3))]}" "$ID"; ID=$((ID + 1)); fi
		done; } > "$NEXT" ;;
	# The USA player's command center at its start, and the Paradrop, whose shared timer starts ready with the science.
	paradrop) mkdir -p "$STAND/data/matches"; printf '%s\n' 'origin start' 'money 10000' 'rank 1' 'science SCIENCE_Paradrop1' \
		'object AmericaCommandCenter -220 0 0 0 1 0 -1 1 0 -' > "$NEXT" ;;
	# The USA player's command center at its start, a Hellfire Drone without a master, as the scripts of a Casino map give
	# one, and a Humvee with the upgrade of its Battle Drone, which the Humvee keeps.
	drone-select) mkdir -p "$STAND/data/matches"; printf '%s\n' 'origin start' 'money 10000' \
		'object AmericaCommandCenter -220 0 0 0 1 0 -1 1 0 -' \
		'object AmericaVehicleHellfireDrone 40 -80 0 0 1 0 -1 2 0 -' \
		'object AmericaVehicleHumvee 40 80 0 0 1 0 -1 3 0 Upgrade_AmericaBattleDrone' > "$NEXT" ;;
	# The USA player's command center at its start, and 4 s into the game the script action of a popup message, which asks
	# for a pause, as the Casino maps' "PLAYER 1 HAS WON AURORA!".
	popup-ok) mkdir -p "$STAND/data/matches"; printf '%s\n' 'origin start' 'money 10000' \
		'object AmericaCommandCenter -220 0 0 0 1 0 -1 1 0 -' 'popup 4 GUI:Ok' > "$NEXT" ;;
	# Tournament Desert (two starts, MID = 760 from each to the middle, which the server logs): Jarmen Kell and a Rebel at the start of the GLA player;
	# the bot's part from its own start, so 2*MID - 200 puts its Ambulance 200 from the player's start towards the bot.
	unmanned-enter) mkdir -p "$STAND/data/matches"; MID=760; printf '%s\n' 'origin start' 'money 10000' \
		'object GLACommandCenter -220 0 0 0 1 0 -1 1 0 -' \
		'object GLAInfantryRebel -40 -60 0 0 1 0 -1 2 0 -' \
		'object GLAInfantryJarmenKell 40 40 0 0 1 0 -1 3 0 -' \
		'slot 1' 'origin start' \
		'object AmericaCommandCenter -150 0 0 0 1 0 -1 4 0 -' \
		'object AmericaVehicleDozer -60 120 0 0 1 0 -1 6 0 -' \
		"object AmericaVehicleMedic $((2 * MID - 200)) 0 0 0 1 0 -1 5 0 -" > "$NEXT" ;;
	# The same map and the same Ambulance of the bot, 200 from the player's start, which the GLA player's Hijacker takes.
	# Tournament Desert: the China player's Nuke Cannon and Hacker at its start; the bot's highrise 240 from the player's
	# start towards the bot, at a tenth of its health, which one shell of the cannon (228 away, its range is 150 to 350)
	# brings down.
	looks) mkdir -p "$STAND/data/matches"; MID=760; printf '%s\n' 'origin start' 'money 10000' \
		'object ChinaCommandCenter -220 0 0 0 1 0 -1 1 0 -' \
		'object ChinaVehicleNukeLauncher 20 -60 0 0 1 0 -1 2 0 -' \
		'object ChinaInfantryHacker 0 80 0 0 1 0 -1 3 0 -' \
		'slot 1' 'origin start' \
		'object AmericaCommandCenter -150 0 0 0 1 0 -1 4 0 -' \
		"object CivilianHighrise01 $((2 * MID - 240)) 0 0 0 0.1 0 -1 5 0 -" > "$NEXT" ;;
	# Contra X: the Cybernetic General's command center and its Widow at the player's start, the Widow 60 from the start.
	contra-widow-jump) mkdir -p "$STAND/data/matches"; printf '%s\n' 'origin start' 'money 10000' \
		'object Cybr_AmericaCommandCenter -220 0 0 0 1 0 -1 1 0 -' \
		'object Cybr_AmericaVehicleWidow 60 0 0 0 1 0 -1 2 0 -' > "$NEXT" ;;
	# Contra X: the Laser General's command center at the player's start, rank 3 and the first laser fence of its
	# promotions, whose shared timer starts ready with the science.
	contra-laser-fence) mkdir -p "$STAND/data/matches"; printf '%s\n' 'origin start' 'money 10000' 'rank 3' \
		'science SCIENCE_LaserFenceSupport1' \
		'object Lazr_AmericaCommandCenter -220 0 0 0 1 0 -1 1 0 -' > "$NEXT" ;;
	# Tournament Desert: a Humvee drives from the start of the USA player past a barracks of the bot 560 away and back, and
	# three Missile Defenders stand at the start for a group of Ctrl and a number.
	save-vision|save-vision-shroud|save-vision-off) mkdir -p "$STAND/data/matches"; MID=760; printf '%s\n' 'origin start' 'money 10000' \
		'object AmericaCommandCenter -220 0 0 0 1 0 -1 1 0 -' \
		'object AmericaInfantryMissileDefender 60 -60 0 0 1 0 -1 2 0 -' \
		'object AmericaInfantryMissileDefender 60 0 0 0 1 0 -1 3 0 -' \
		'object AmericaInfantryMissileDefender 60 60 0 0 1 0 -1 4 0 -' \
		'object AmericaVehicleHumvee 120 40 0 0 1 0 -1 5 0 -' \
		'move 5 AmericaVehicleHumvee 440 0' \
		'move 25 AmericaVehicleHumvee 120 40' \
		> "$NEXT"
		[ "$CASE" != save-vision-shroud ] || echo 'shroud 2' >> "$NEXT"
		[ "$CASE" = save-vision-off ] || printf '%s\n' 'slot 1' 'origin start' \
			'object ChinaCommandCenter -150 0 0 0 1 0 -1 6 0 -' \
			"object ChinaBarracks $((2 * MID - 560)) 0 0 0 1 0 -1 7 0 -" >> "$NEXT" ;;
	# Three Missile Defenders and two Humvees, which are faster, for a formation (Ctrl+F).
	formation) mkdir -p "$STAND/data/matches"; printf '%s\n' 'origin start' 'money 10000' \
		'object AmericaCommandCenter -220 0 0 0 1 0 -1 1 0 -' \
		'object AmericaInfantryMissileDefender 60 -60 0 0 1 0 -1 2 0 -' \
		'object AmericaInfantryMissileDefender 60 0 0 0 1 0 -1 3 0 -' \
		'object AmericaInfantryMissileDefender 60 60 0 0 1 0 -1 4 0 -' \
		'object AmericaVehicleHumvee 10 -40 0 0 1 0 -1 5 0 -' \
		'object AmericaVehicleHumvee 10 40 0 0 1 0 -1 6 0 -' > "$NEXT" ;;
	hijack) mkdir -p "$STAND/data/matches"; MID=760; printf '%s\n' 'origin start' 'money 10000' \
		'object GLACommandCenter -220 0 0 0 1 0 -1 1 0 -' \
		'object GLAInfantryHijacker 40 40 0 0 1 0 -1 2 0 -' \
		'slot 1' 'origin start' \
		'object AmericaCommandCenter -150 0 0 0 1 0 -1 4 0 -' \
		'object AmericaVehicleDozer -60 120 0 0 1 0 -1 6 0 -' \
		"object AmericaVehicleMedic $((2 * MID - 200)) 0 0 0 1 0 -1 5 0 -" > "$NEXT" ;;
esac
LOBBY_LINES=$(wc -l < "$STAND/lobby.log")
cp "$HERE/qa.mjs" "$OUT/qa.mjs"
ln -sfn "$PW_MODULES" "$OUT/node_modules"
BOX=(distrobox enter commanders-web --)
ENV=(QA_STAND="$STAND" QA_KILL_MATCH="$HERE/kill-match.sh" QA_RESTART_LOBBY="$HERE/restart-lobby.sh")
for name in QA_SHOTS QA_IDLE_MS QA_CUT_SECONDS QA_ESC_MATCHES QA_FRAME_WINDOW QA_GUEST_WAITS QA_CAMERA QA_ZH QA_PARADROP_CLICK QA_BORDER_MAP QA_EXPLORE_FRAMES QA_GAME QA_GPU QA_BROWSER_ARGS QA_BENCH_GAMES QA_BENCH_AGAIN QA_BENCH_WAIT; do
	[ -n "${!name:-}" ] && ENV+=("$name=${!name}")
done
case "$CASE" in
	network-*|wait-*)
		cp "$HERE/net-proxy.mjs" "$OUT/net-proxy.mjs"
		"${BOX[@]}" nice -n "$NICE" taskset -c "$CPUS" node "$OUT/net-proxy.mjs" "$PROXY_PORT" "${URL##*:}" "$OUT/cut" > "$OUT/net-proxy.out" 2>&1 &
		for _ in $(seq 40); do grep -q "proxy 127.0.0.1" "$OUT/net-proxy.out" 2>/dev/null && break; sleep 0.25; done
		ENV+=(QA_PROXY_PORT="$PROXY_PORT" QA_CUT_FILE="$OUT/cut") ;;
	node-away)
		NODE_PID="$(bash "$HERE/../stand.sh" node-up "$STAND" 2>> "$OUT/node-up.out")" || { echo "the node did not start" >> "$OUT/node-up.out"; }
		ENV+=(QA_NODE_PID="${NODE_PID:-0}" QA_NODE_DATA="$STAND/node" QA_NODE_AWAY="$HERE/node-away.sh") ;;
esac
# QA_CPUS: the browser on cores of its own, apart from the stand's (CPUS), as a benchmark of the client wants: a game
# server that shares the browser's cores plays its battle faster or slower from run to run.
"${BOX[@]}" env "${ENV[@]}" nice -n "$NICE" taskset -c "${QA_CPUS:-$CPUS}" node "$OUT/qa.mjs" "$CASE" "$URL" "$OUT" > "$OUT/qa.out" 2>&1
RC=$?
# The proxy of this case, by its own script's path among the arguments of its processes.
for pid in $(pgrep -f "$OUT/net-proxy.mjs"); do
	tr '\0' '\n' < "/proc/$pid/cmdline" 2>/dev/null | grep -qx "$OUT/net-proxy.mjs" && kill "$pid" 2>/dev/null
done
if [ -n "${NODE_PID:-}" ] && [ "$NODE_PID" != 0 ]; then
	bash "$HERE/node-away.sh" "$NODE_PID" "$STAND/node" > "$OUT/node-cleanup.out" 2>&1
fi
if [ -n "$SAVED" ]; then cp "$SAVED" "$NEXT"; else rm -f "$NEXT"; fi
tail -n +"$((LOBBY_LINES + 1))" "$STAND/lobby.log" > "$OUT/lobby.log"
for id in $(python3 -I -c 'import json,sys; r=json.load(open(sys.argv[1])); print(" ".join(m.replace("-","") for k,v in r.items() if k.endswith("MatchIds") for m in v if m))' "$OUT/record.json" 2>/dev/null); do
	for f in server.cfg server.cfg.log; do
		[ -f "$STAND/data/matches/$id/$f" ] && cp "$STAND/data/matches/$id/$f" "$OUT/server-$id.${f#server.}"
	done
done
python3 -I "$HERE/../lib/result.py" "$OUT" "$CASE" "$RC" "$(python3 -c "import time; print(round(time.time() - $T0, 1))")" --record "$OUT/record.json" --log "$OUT/qa.out"
