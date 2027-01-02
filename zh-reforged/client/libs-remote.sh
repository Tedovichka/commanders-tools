#!/bin/bash
# Puts the third-party sources of the Zero Hour Reforged client into its tree, on the build host.
# Usage: libs-remote.sh <tree> <glslang source> [<spirv-tools source> <spirv-headers source>]
# SDL3, miniaudio and FreeType are downloaded once, at the versions that the project's own Tools/vendor.sh pins, and
# kept in ~/src/deps/zhr; zlib, lzhl and the GameSpy headers are the copies that the build host has already. What the
# client does not need is left out: FFmpeg, mbedTLS, SPIRV-Cross, SDL_shadercross and the upscaled art.
set -euo pipefail
T=${1:?tree}; GL=${2:?glslang}
KEEP=$HOME/src/deps/zhr; L=$T/GeneralsMD/Code/Libraries
mkdir -p "$KEEP"
get() { # name url
	[ -s "$KEEP/$1" ] && return 0
	curl -fsSL --retry 3 --connect-timeout 20 "$2" -o "$KEEP/$1.part"
	unzip -tqq "$KEEP/$1.part"
	mv "$KEEP/$1.part" "$KEEP/$1"
	(cd "$KEEP" && sha256sum "$1" | tee -a SHA256SUMS; ls -l "$1" | awk '{print $5, $9}')
}
unpack() { # name folder
	[ -e "$KEEP/$2" ] && return 0
	mkdir -p "$KEEP/$2.part"
	unzip -qo "$KEEP/$1" -d "$KEEP/$2.part"
	mv "$KEEP/$2.part"/* "$KEEP/$2"
	rmdir "$KEEP/$2.part"
}
get SDL3-3.4.16.zip https://github.com/libsdl-org/SDL/archive/fa2c02bb6e21974a89ea9824bc53c9932abe5f9c.zip
get miniaudio-0.11.25.zip https://github.com/mackron/miniaudio/archive/9634bedb5b5a2ca38c1ee7108a9358a4e233f14d.zip
get freetype-2.14.3.zip https://github.com/freetype/freetype/archive/0a0221a1347e2f1e07c395263540026e9a0aa7c7.zip
unpack SDL3-3.4.16.zip SDL3
unpack miniaudio-0.11.25.zip miniaudio
unpack freetype-2.14.3.zip freetype
put() { # source destination
	mkdir -p "$2"
	rsync -a --exclude .git --exclude .gitignore "$1/" "$2/"
}
put "$KEEP/SDL3" "$L/Source/SDL3"
mkdir -p "$L/Source/miniaudio"
cp -u "$KEEP"/miniaudio/miniaudio.[ch] "$KEEP/miniaudio/LICENSE" "$L/Source/miniaudio/"
put "$KEEP/freetype" "$L/Source/freetype"
put "$GL" "$L/Source/glslang"
# The copies of the build host: zlib 1.1.4, LZH-Light and the GameSpy SDK (its headers and types; no service of it lives).
Z=$L/Source/Compression/ZLib; mkdir -p "$Z"
for f in "$HOME"/src/deps/zlib-1.1.4-src/ZLib/*.[ch]; do
	case "$f" in */maketree.c) ;; *) cp -u "$f" "$Z/";; esac
done
H=$L/Source/Compression/LZHCompress; mkdir -p "$H/CompLibHeader" "$H/CompLibSource"
Q=$HOME/src/deps/lzhl-src/CompLibHeader
cp -u "$Q"/*.h "$H/CompLibHeader/"
for f in "$Q"/*.cpp "$Q"/*.tbl; do
	[ -e "$f" ] || continue
	case "$f" in */Lzhl_tcp.cpp|*/Test.c) ;; *) cp -u "$f" "$H/CompLibSource/";; esac
done
[ -e "$L/Source/GameSpy/CMakeLists.txt" ] || put "$HOME/src/deps/gamespy-src" "$L/Source/GameSpy"
patch_once() { # folder patch marker file
	grep -q "$3" "$1/$4" 2>/dev/null && return 0
	GIT_CEILING_DIRECTORIES="$L/Source" git -C "$1" -c core.autocrlf=false apply "$L/Source/$2"
	grep -q "$3" "$1/$4" || { echo "$2 did not apply" >&2; exit 1; }
}
patch_once "$H/CompLibHeader" lzhl-clear-history.patch 'Zero Hour Reforged: altered' _lz.h
patch_once "$L/Source/GameSpy" gamespy-strlwr-c-only.patch 'Zero Hour Reforged: C only' include/gamespy/gsplatform.h
patch_once "$L/Source/GameSpy" gamespy-gsi-unix.patch 'Zero Hour Reforged: GSI_UNIX' include/gamespy/gsplatform.h
echo "libraries in $L"
