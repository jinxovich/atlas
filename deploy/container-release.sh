#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin

[[ $EUID == 0 && $# == 1 && $1 =~ ^[0-9a-f]{40}$ ]] || exit 2
sha=$1
app=/var/lib/trip-jinx
state=/var/lib/atlas-container
upstream=/etc/nginx/conf.d/00-atlas-upstream.conf
origin=$(<"$state/hostname")
image="trip-jinx:$sha"
uid=$(id -u trip_jinx)
gid=$(id -g trip_jinx)

exec 9>"$state/deploy.lock"
flock -w 180 9
previous=$(sed -nE 's/^    server 127\.0\.0\.1:(8716|8717|8718);$/\1/p' "$upstream")
case "$previous" in
    8716|8718) port=8717 ;;
    8717) port=8718 ;;
    *) echo "Unknown active Atlas upstream" >&2; exit 1 ;;
esac
candidate="atlas-$port"
incoming=$(mktemp -d "$state/incoming.XXXXXXXX")
cp -- "$upstream" "$incoming/upstream.before"
started=false
switched=false
live=false

cleanup() {
    local rc=$?
    trap - EXIT
    if ! $live; then
        if $switched; then
            cp -- "$incoming/upstream.before" "$upstream.next"
            mv -Tf -- "$upstream.next" "$upstream"
            if ! nginx -t || ! systemctl reload nginx; then
                echo "Could not restore the previous upstream; both backends are retained" >&2
                started=false
            fi
        fi
        if $started; then docker rm -f "$candidate" >/dev/null || true; fi
    fi
    rm -rf -- "$incoming"
    exit "$rc"
}
trap cleanup EXIT

head -c 536870913 > "$incoming/image.tar.gz"
size=$(stat -c '%s' "$incoming/image.tar.gz")
[[ $size -gt 0 && $size -le 536870912 ]] || { echo "Invalid image archive size" >&2; exit 2; }
docker load -i "$incoming/image.tar.gz"
[[ $(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$image") == "$sha" ]]

runtime=(
    --pull never --network host --user "$uid:$gid" --read-only
    --security-opt no-new-privileges --cap-drop ALL --init
    --tmpfs /tmp:rw,nosuid,nodev,mode=1777
    --mount "type=bind,src=$app/runtime.env,dst=/run/trip-jinx.env,readonly"
    --mount type=bind,src=/run/postgresql,dst=/run/postgresql,readonly
    --mount "type=bind,src=$state/browser,dst=/run/atlas-browser,readonly"
    --env PGUSER=trip_jinx --env ATLAS_BROWSER_SOCKET=/run/atlas-browser/worker.sock
)
docker run --rm "${runtime[@]}" "$image" alembic upgrade head
checksum=$(docker run --rm "${runtime[@]}" "$image" sha256sum data/geography/places.jsonl.gz | cut -d ' ' -f 1)
if [[ $checksum != "$(cat "$state/catalog.sha256" 2>/dev/null || true)" ]]; then
    docker run --rm "${runtime[@]}" "$image" python -m trip_jinx.load_catalog data/geography/places.jsonl.gz
    printf '%s\n' "$checksum" > "$state/catalog.sha256"
fi

has_requests() {
    [[ -n $(ss -Htn state established "sport = :$1") ]]
}

if docker container inspect "$candidate" >/dev/null 2>&1; then
    [[ $(docker container inspect -f '{{ index .Config.Labels "app.jinxovich.role" }}' "$candidate") == atlas ]]
    if has_requests "$port"; then
        echo "The inactive slot still has requests from the previous release" >&2
        exit 1
    fi
    docker stop --time 20 "$candidate" >/dev/null
    docker rm "$candidate" >/dev/null
fi

started=true
docker run -d --name "$candidate" --label app.jinxovich.role=atlas \
    --restart unless-stopped --log-opt max-size=10m --log-opt max-file=3 \
    "${runtime[@]}" "$image" \
    python -m uvicorn trip_jinx.main:app --host 127.0.0.1 --port "$port" \
    --proxy-headers --forwarded-allow-ips=127.0.0.1 >/dev/null

healthy() {
    curl -fsS --max-time 3 "$@" | python3 -c \
        'import json, sys; assert json.load(sys.stdin) == {"status": "ok", "catalog": True}'
}
wait_until_healthy() {
    for _ in {1..25}; do
        if healthy "$@" 2>/dev/null; then return 0; fi
        sleep 1
    done
    healthy "$@"
}
wait_until_healthy "http://127.0.0.1:$port/api/health"
test "$(curl -sS --max-time 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/api/journal")" = 401
python3 - "$port" <<'PY'
from html.parser import HTMLParser
import sys
from urllib.request import urlopen

class Assets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.refs = {}

    def handle_starttag(self, tag, pairs):
        attrs = dict(pairs)
        if tag == "script" and attrs.get("src", "").startswith("/assets/"):
            self.refs[attrs["src"]] = {"application/javascript", "text/javascript"}
        if tag == "link" and attrs.get("rel") == "stylesheet" and attrs.get("href", "").startswith("/assets/"):
            self.refs[attrs["href"]] = {"text/css"}

origin = "http://127.0.0.1:" + sys.argv[1]
assets = Assets()
with urlopen(origin + "/", timeout=5) as page:
    assets.feed(page.read().decode())
types = set().union(*assets.refs.values())
if not {"text/css", "text/javascript"} <= types:
    raise SystemExit("Missing JavaScript or stylesheet references")
for path, expected in assets.refs.items():
    with urlopen(origin + path, timeout=8) as resource:
        if resource.headers.get_content_type() not in expected or not resource.read(1):
            raise SystemExit(f"Could not serve {path}")
PY

printf 'upstream trip_jinx_atlas {\n    server 127.0.0.1:%s;\n}\n' "$port" > "$upstream.next"
switched=true
mv -Tf -- "$upstream.next" "$upstream"
nginx -t
systemctl reload nginx
wait_until_healthy --resolve "$origin:443:127.0.0.1" "https://$origin/api/health"
test "$(curl -sS --max-time 3 --resolve "$origin:443:127.0.0.1" -o /dev/null -w '%{http_code}' \
    "https://$origin/api/journal")" = 401
live=true

if [[ $previous == 8716 ]] && systemctl cat trip-jinx.service >/dev/null 2>&1; then
    systemctl disable trip-jinx.service
fi
for _ in {1..45}; do
    if ! has_requests "$previous"; then break; fi
    sleep 1
done
if has_requests "$previous"; then
    echo "The previous backend is finishing active requests on port $previous" >&2
elif [[ $previous == 8716 ]]; then
    if systemctl is-active --quiet trip-jinx.service; then systemctl stop trip-jinx.service; fi
elif [[ $(docker container inspect -f '{{ index .Config.Labels "app.jinxovich.role" }}' "atlas-$previous" 2>/dev/null) == atlas ]]; then
    docker stop --time 20 "atlas-$previous" >/dev/null
fi
printf 'Atlas %s is live in %s on port %s\n' "$sha" "$candidate" "$port"
