#!/bin/bash
# cycle.sh: builds the page of the client and sends it with the stand
cd "$(dirname "$0")/.."; CLIENT_TREE=${CLIENT_TREE:-$HOME/work/ZeroHourReforged-web} CLIENT_NAME=web JOBS=20 CORES=0-15 ./build.sh web 2>&1 | grep "error\|web:" ; lab/lab.sh push
