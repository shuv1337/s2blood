#!/bin/sh
# Builds the server into a folder that runs on its own: ./build.sh ORIGINAL [OUT]
# ORIGINAL is the original T3 Code's server, built or installed: the folder with dist/client in it, or an unpacked release
# (t3-VERSION-linux-arm64.tar.gz), which has no parts for formulas in HTML and Cursor agents. The web client and
# the few JavaScript packages that some features still need are copied from there. OUT is build/t3b-app unless given.
set -e
case "${BLOOD:-}" in
  /*) ;;
  */*) BLOOD=$PWD/$BLOOD ;;
esac
cd "$(dirname "$0")"
O=$1; OUT=${2:-build/t3b-app}; D=$O/dist; [ -d "$D" ] || D=$O
[ -f "$D/client/index.html" ] || { echo "usage: ./build.sh ORIGINAL [OUT]   (no web client in $D/client)" >&2; exit 1; }
if [ -z "${BLOOD:-}" ]; then
  BLOOD=blood
  for version in 0.0.28 0.0.26; do
    candidate=$HOME/.blood/toolchains/v$version/blood
    if [ -x "$candidate" ]; then BLOOD=$candidate; break; fi
  done
fi
# On Linux SQLite goes into the program, so that the folder needs nothing but the C library.
if [ "$(uname)" = Linux ]; then A=$(${CC:-clang} -print-file-name=libsqlite3.a); [ ! -f "$A" ] || { mkdir -p build/lib; ln -sf "$A" build/lib/; }; fi
"$BLOOD" build --release -o build/t3b
# Without this right macOS runs JavaScriptCore without its compiler: speech is encoded and formulas are read ten times slower.
[ "$(uname)" != Darwin ] || codesign -s - -f --entitlements harness/voice/jit.plist build/t3b
# Everything is put together beside OUT and moved there at the end, so OUT is never half a program.
NEW=$OUT.new; rm -rf "$NEW"; mkdir -p "$NEW/node_modules"
cp build/t3b README.md "$NEW/"
cp -R "$D/client" "$NEW/client"
# Where a package lies: beside the server or in a folder above it.
package() { at=$(cd "$O" && pwd); while [ ! -d "$at/node_modules/$1" ]; do [ "$at" != / ] || return 1; at=$(dirname "$at"); done; echo "$at/node_modules/$1"; }
take() { from=$(package "$1") || { echo "left out: $1 ($2)"; return 0; }; mkdir -p "$(dirname "$NEW/node_modules/$1")"; cp -RL "$from" "$NEW/node_modules/$1"; }
take speech-rule-engine "formulas are read as TeX"; take @xmldom/xmldom formulas; take wicked-good-xpath formulas
take @breezystack/lamejs "speech is not compressed"
case "$(uname -sm)" in "Darwin arm64") T=darwin-arm64-metal ;; Darwin*) T=darwin-x64 ;; *aarch64) T=linux-arm64-cpu-vulkan CURSOR=@cursor/sdk-linux-arm64 ;; *) T=linux-x64-cpu-vulkan CURSOR=@cursor/sdk-linux-x64 ;; esac
take @transcribe-cpp/$T "no speech recognition on this machine"
take onnxruntime-node "dictation is tidied by a word list"
cp "$D"/katex-*.mjs "$NEW/" 2>/dev/null || true
# Cursor's agent only exists as a Node package: its worker, with the files it loads.
if W=$(cd "$D" && ls CursorAgentSdkWorker-*.mjs 2>/dev/null) && N=$(cd "$D" && grep -l 'as layer}' NodeServices-*.mjs | head -1); then
  mkdir "$NEW/cursor"; TODO="$W $N"
  while [ -n "$TODO" ]; do
    MORE=
    for f in $TODO; do
      [ -f "$NEW/cursor/$f" ] || { cp "$D/$f" "$NEW/cursor/$f"; MORE="$MORE $(grep -oE '["`]\./[A-Za-z0-9_.-]+\.mjs["`]' "$D/$f" | tr -d '"`' | sed 's|^\./||' | sort -u)"; }
    done
    TODO=$(for f in $MORE; do [ -f "$NEW/cursor/$f" ] || [ ! -f "$D/$f" ] || echo "$f"; done | sort -u)
  done
  printf 'import { layer } from "./cursor/%s";\nimport { runCursorSdkWorker } from "./cursor/%s";\nif (process.argv[2] === "__cursor-sdk-worker") await runCursorSdkWorker(layer);\n' "$N" "$W" > "$NEW/bin.mjs"
  for p in @cursor/sdk ${CURSOR:-} @statsig/js-client @statsig/client-core zod; do take $p "Cursor agents"; done
fi
rm -rf "$OUT"; mv "$NEW" "$OUT"
echo "built $OUT ($(du -sh "$OUT" | cut -f1)): $OUT/t3b serve"
