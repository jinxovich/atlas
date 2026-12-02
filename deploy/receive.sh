#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

root=/var/lib/trip-jinx
sha=${SSH_ORIGINAL_COMMAND:-${1:-}}
[[ $sha =~ ^[0-9a-f]{40}$ ]] || { echo "Expected a commit SHA" >&2; exit 2; }
uv="$root/.local/bin/uv"
export UV_NO_MANAGED_PYTHON=1

exec 9>"$root/deploy.lock"
flock -w 180 9
incoming=$(mktemp -d "$root/incoming.XXXXXX")
trap 'rm -rf -- "$incoming"' EXIT
head -c 104857601 > "$incoming/release.tgz"
[[ $(stat -c '%s' "$incoming/release.tgz") -le 104857600 ]]
mkdir "$incoming/unpacked"
python3 - "$incoming" <<'PY'
from pathlib import Path
import sys
import tarfile

root = Path(sys.argv[1])
with tarfile.open(root / "release.tgz", "r:gz") as archive:
    archive.extractall(root / "unpacked", filter="data")
PY
test -f "$incoming/unpacked/web/dist/index.html"
test -s "$incoming/unpacked/data/geography/places.jsonl.gz"
release="$root/releases/$sha"
if [[ ! -d $release ]]; then
    mv -- "$incoming/unpacked" "$release"
fi
cd "$release"
"$uv" sync --locked --no-dev
set -a
source "$root/runtime.env"
set +a
"$uv" run --no-sync alembic upgrade head

catalog_checksum=$(sha256sum data/geography/places.jsonl.gz | cut -d ' ' -f 1)
if [[ $catalog_checksum != "$(cat "$root/catalog.sha256" 2>/dev/null || true)" ]]; then
    "$uv" run --no-sync python -m trip_jinx.load_catalog data/geography/places.jsonl.gz
    printf '%s\n' "$catalog_checksum" > "$root/catalog.sha256"
fi

previous=$(readlink "$root/current" || true)
ln -s -- "$release" "$incoming/current"
mv -Tf -- "$incoming/current" "$root/current"

if sudo -n /usr/bin/systemctl restart trip-jinx.service; then
    for _ in {1..25}; do
        if curl --max-time 2 -fsS localhost:8716/api/health 2>/dev/null | grep -q '"catalog":true'; then
            printf 'Deployed %s\n' "$sha"
            exit 0
        fi
        sleep 1
    done
fi

if [[ -n $previous ]]; then
    ln -s -- "$previous" "$incoming/rollback"
    mv -Tf -- "$incoming/rollback" "$root/current"
    sudo -n /usr/bin/systemctl restart trip-jinx.service
else
    unlink "$root/current"
fi
echo "Release health check failed" >&2
exit 1
