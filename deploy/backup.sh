#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

destination=/var/lib/trip-jinx/backups
archive="$destination/journal-$(date -u +%Y-%m-%dT%H%M%SZ).pgdump"
temporary=$(mktemp "$destination/partial.XXXXXX")
trap 'rm -f -- "$temporary"' EXIT
pg_dump --format=custom --no-owner --file="$temporary" trip_jinx
pg_restore --list "$temporary" >/dev/null
mv -- "$temporary" "$archive"
find "$destination" -maxdepth 1 -type f -name 'journal-*.pgdump' -mtime +14 -delete
