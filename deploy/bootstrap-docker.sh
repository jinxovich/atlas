#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

[[ $EUID == 0 ]] || { echo "Run as root" >&2; exit 2; }
domain=$1
[[ $domain =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]] || exit 2
docker info >/dev/null
source_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
lib=/usr/local/lib/trip-jinx
state=/var/lib/atlas-container
upstream=/etc/nginx/conf.d/00-atlas-upstream.conf
install -d -m 0755 "$lib"
install -d -m 0700 "$state"
install -d -m 0755 "$state/browser"
printf '%s\n' "$domain" > "$state/hostname"
if [[ ! -e $state/catalog.sha256 ]]; then
    runuser -u trip_jinx -- cat /var/lib/trip-jinx/catalog.sha256 > "$state/catalog.sha256" 2>/dev/null || true
fi

if [[ ! -e $upstream ]]; then
    printf 'upstream trip_jinx_atlas {\n    server 127.0.0.1:8716;\n}\n' > "$upstream"
fi
for vhost in /etc/nginx/conf.d/"$domain".conf /etc/nginx/conf.d/trip-jinx.conf; do
    if [[ -f $vhost ]] && grep -Fq "server_name $domain;" "$vhost" \
        && grep -Fq 'proxy_pass http://127.0.0.1:8716;' "$vhost"; then
        cp -n -- "$vhost" "$state/$(basename "$vhost").native"
        sed 's|proxy_pass http://127.0.0.1:8716;|proxy_pass http://trip_jinx_atlas;|' \
            "$vhost" > "$vhost.next"
        chmod --reference="$vhost" "$vhost.next"
        mv -Tf -- "$vhost.next" "$vhost"
        if ! nginx -t; then
            cp -- "$state/$(basename "$vhost").native" "$vhost"
            exit 1
        fi
    fi
done
nginx -t
systemctl reload nginx

install -d -m 0755 /etc/systemd/system/trip-jinx-browser.socket.d
browser=/etc/systemd/system/trip-jinx-browser.socket.d/50-docker.conf
if [[ ! -e $browser ]]; then
    printf '[Socket]\nListenStream=%s/browser/worker.sock\n' "$state" > "$browser"
    systemctl daemon-reload
    if systemctl is-active --quiet trip-jinx-browser.socket; then
        systemctl restart trip-jinx-browser.socket
    fi
fi

sudoers=$(mktemp "$state/sudoers.XXXXXX")
trap 'rm -f -- "$sudoers"' EXIT
printf '%s\n' 'trip_jinx ALL=(root) NOPASSWD: /usr/local/lib/trip-jinx/container-release ^[a-f0-9]{40}$' > "$sudoers"
visudo -cf "$sudoers"
install -m 0755 "$source_dir/container-release.sh" "$lib/container-release"
install -m 0440 "$sudoers" /etc/sudoers.d/trip-jinx
install -m 0755 "$source_dir/receive.sh" "$lib/receive"
