#!/bin/sh
set -eu

if [ -r /run/trip-jinx.env ]; then
    set -a
    . /run/trip-jinx.env
    set +a
    if [ -n "${BROWSER_SOCKET:-}" ] && [ -n "${ATLAS_BROWSER_SOCKET:-}" ]; then
        export BROWSER_SOCKET="$ATLAS_BROWSER_SOCKET"
    fi
fi

exec "$@"
