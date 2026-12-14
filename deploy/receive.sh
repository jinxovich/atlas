#!/usr/bin/env bash
set -euo pipefail

command=${SSH_ORIGINAL_COMMAND:-}
if [[ ! $command =~ ^docker:([0-9a-f]{40})$ ]]; then
    echo "Expected a Docker release identifier" >&2
    exit 2
fi

exec sudo -n /usr/local/lib/trip-jinx/container-release "${BASH_REMATCH[1]}"
