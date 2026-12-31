#!/bin/sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

if [ "$(uname -s)" = Linux ] && [ -z "${BLOOD_CC+x}" ]; then
    export BLOOD_CC="$SCRIPT_DIR/tools/wgpu-clang"
fi

if [ -z "${BLOOD:-}" ]; then
    BLOOD=blood
    for version in 0.0.28 0.0.26; do
        candidate=$HOME/.blood/toolchains/v$version/blood
        if [ -x "$candidate" ]; then BLOOD=$candidate; break; fi
    done
fi
case "$BLOOD" in
    /*) ;;
    */*) BLOOD=$PWD/$BLOOD ;;
esac

command=build
case "${1:-}" in
    build|test|check) command=$1; shift ;;
esac
cd "$SCRIPT_DIR"
exec "$BLOOD" "$command" "$@"
