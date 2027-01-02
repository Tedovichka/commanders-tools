#!/usr/bin/env bash
# Runs a build of the client on the build host with no window, in a folder of its own, and keeps its log and pictures.
#   run-client.sh <build folder> <label> <seconds> <arguments of the game...>
# The game folder is a view of links (read only use); the user data are in <out>/home. One program that draws at a time.
set -uo pipefail
. "$HOME/commanders-host/test/lib/common.sh"
B="$(readlink -f "$1")"; LABEL="$2"; SECONDS_MAX="$3"; shift 3
OUT="$LT/zhr/client/${LABEL:?}"
[ -d "$OUT" ] && mv "$OUT" "$OUT.$(date +%H%M%S)"
mkdir -p "$OUT/home" "$LT/zhr/dev"
zh_view "$OUT/zh"
# The preset of the picture: Ultra (step 10 of the quality slider) unless OPTIONS_INI names a file.
DATA="$OUT/home/.local/share/Command and Conquer Generals Zero Hour Data"; mkdir -p "$DATA"
if [ -n "${OPTIONS_INI:-}" ]; then cp "$OPTIONS_INI" "$DATA/Options.ini"
else printf 'IdealStaticGameLOD = Ultra\nStaticGameLOD = Ultra\nGraphicsQuality = 10\n' > "$DATA/Options.ini"; fi
# AUDIO=1: the game mixes its sounds, and they go to a device that throws them away; nothing is heard.
SOUND=()
if [ -n "${AUDIO:-}" ]; then
	printf 'pcm.!default { type null }\nctl.!default { type null }\n' > "$OUT/asound.conf"
	SOUND=(ZH_ALLOW_AUDIO=1 ALSA_CONFIG_PATH="$OUT/asound.conf" PULSE_SERVER=unix:/nonexistent PULSE_RUNTIME_PATH=/nonexistent PIPEWIRE_REMOTE=nonexistent JACK_NO_START_SERVER=1)
fi
[ -n "${DRAW_TURN:-}" ] || { exec 7> "$LT/zhr/dev/shot.lock"; flock -w 1800 7 || exit 4; }
flock -s "$LT/gpu.lock" distrobox enter commanders-native -- env HOME="$OUT/home" XDG_DATA_HOME="$OUT/home/.local/share" XDG_CONFIG_HOME="$OUT/home/.config" \
	VK_DRIVER_FILES="$HOME/src/deps/zhr/icd/nvidia.json" ${SOUND[@]+"${SOUND[@]}"} ${CLIENT_ENV:+$CLIENT_ENV} bash -c 'cd "$1"; B=$2; T=$3; C=$4; shift 4; ulimit -c 0; exec nice -n 10 taskset -c "$C" timeout -k 5 "$T" "$B/generals" -root "$1/zh" -overlay "$B/overlay" -multiInstance "${@:2}"' _ "$OUT" "$B" "$SECONDS_MAX" "${CORES:-0-7}" "$OUT" "$@" > "$OUT/out.txt" 2>&1 7>&-
echo "exit $?"
tail -${TAIL:-25} "$OUT/out.txt" | cut -c1-300
find "$OUT" -path "$OUT/zh" -prune -o -type f -printf '%s %P\n' | sort -k2 | head -60
