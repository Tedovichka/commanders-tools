#!/bin/bash
# fight.sh <label> [options of match.sh]: the frame rates of a fight of 440 objects at step 10, and which programs had the GPU.
# AB=<name>: the page kept in zhr/web/ab/<name> on the build host in place of the last build. Nothing else may draw meanwhile.
D="$(cd "$(dirname "$0")" && pwd)"; A="${OUT:-$(mktemp -d)}"; L=$1; shift; U="${U-chrome=--disable-frame-rate-limit --disable-gpu-vsync}"
export SCENARIO=${SCENARIO:-$D/fight.txt} MAP="alpine assault"
TAIL=400 bash "$D"/match.sh $L ${SECS:-60} 8 play=${PLAY:-play-fight} "$U" "$@" > $A/$L.out 2>&1
grep "a second" $A/$L.out | sed 's/ bind groups made.*//; s/0.0 compute dispatches, //' | cut -c1-260; grep -o "WebGPU errors.*" $A/$L.out
scp -q buildhost:commanders-host/zhr/web/out/$L/pmon.txt $A/$L-pmon.txt; python3 "$D"/others.py $A/$L-pmon.txt
