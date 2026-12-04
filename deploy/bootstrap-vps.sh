#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

[[ $EUID -eq 0 ]] || { echo "Run as root" >&2; exit 2; }
domain=${1:?Pass the deployment hostname}
[[ $domain =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]] || exit 2
read -r deploy_key
[[ $deploy_key =~ ^ssh-ed25519\ [A-Za-z0-9+/=]+$ ]] || { echo "Expected an Ed25519 public key" >&2; exit 2; }

source_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
root=/var/lib/trip-jinx
lib=/usr/local/lib/trip-jinx
if ! id trip_jinx >/dev/null 2>&1; then
    useradd --system --user-group --home-dir "$root" --shell /bin/bash trip_jinx
fi
[[ $(getent passwd trip_jinx | cut -d: -f6) == "$root" ]]
install -d -m 0750 -o trip_jinx -g trip_jinx "$root" "$root/releases" "$root/backups"
install -d -m 0700 -o trip_jinx -g trip_jinx "$root/.ssh"
key_line="restrict,command=\"$lib/receive\" $deploy_key"
touch "$root/.ssh/authorized_keys"
grep -Fxq -- "$key_line" "$root/.ssh/authorized_keys" || printf '%s\n' "$key_line" >> "$root/.ssh/authorized_keys"
chown trip_jinx:trip_jinx "$root/.ssh/authorized_keys"
chmod 0600 "$root/.ssh/authorized_keys"

install -d -m 0755 "$lib" /var/www/trip-jinx-acme
install -m 0755 "$source_dir/receive.sh" "$lib/receive"
install -m 0755 "$source_dir/backup.sh" "$lib/backup"
install -m 0644 "$source_dir/"*.service "$source_dir/trip-jinx-backup.timer" /etc/systemd/system/
printf 'trip_jinx ALL=(root) NOPASSWD: /usr/bin/systemctl restart trip-jinx.service\n' > "$source_dir/sudoers"
visudo -cf "$source_dir/sudoers"
install -m 0440 "$source_dir/sudoers" /etc/sudoers.d/trip-jinx

if ! runuser -u postgres -- psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='trip_jinx'" | grep -qx 1; then
    runuser -u postgres -- createuser --no-createdb --no-createrole --no-superuser trip_jinx
fi
if ! runuser -u postgres -- psql -tAc "SELECT 1 FROM pg_database WHERE datname='trip_jinx'" | grep -qx 1; then
    runuser -u postgres -- createdb --owner=trip_jinx trip_jinx
fi

uv="$root/.local/bin/uv"
cd "$root"
if [[ ! -x $uv ]]; then
    curl -fsSL https://astral.sh/uv/install.sh | runuser -u trip_jinx -- env UV_INSTALL_DIR="$root/.local/bin" UV_NO_MODIFY_PATH=1 sh
fi
if [[ ! -e $root/runtime.env ]]; then
    password=$(openssl rand -hex 18)
    hash=$(printf '%s' "$password" | runuser -u trip_jinx -- env UV_NO_MANAGED_PYTHON=1 "$uv" \
        run --no-project --with argon2-cffi python3 -c \
        'from argon2 import PasswordHasher; import sys; print(PasswordHasher().hash(sys.stdin.read()))')
    owner_username=${OWNER_USERNAME:-owner}
    [[ $owner_username =~ ^[a-zA-Z0-9._-]{1,80}$ ]] || { echo "Invalid initial owner username" >&2; exit 2; }
    printf 'OWNER_USERNAME=%s\nOWNER_PASSWORD_HASH=%s\n' "$owner_username" "'$hash'" > "$root/runtime.env"
    printf 'DATABASE_URL=postgresql+psycopg:///trip_jinx\nPUBLIC_ORIGIN=https://%s\nCOOKIE_SECURE=true\n' "$domain" >> "$root/runtime.env"
    chown root:trip_jinx "$root/runtime.env"
    chmod 0640 "$root/runtime.env"
    printf 'URL=https://%s\nЛогин=%s\nПароль=%s\n' "$domain" "$owner_username" "$password" > "$root/initial-owner"
fi

systemctl daemon-reload
systemctl enable trip-jinx.service
systemctl enable --now trip-jinx-backup.timer

nginx_config=/etc/nginx/conf.d/trip-jinx.conf
if [[ ! -e $nginx_config ]]; then
    sed "s/@DOMAIN@/$domain/g" "$source_dir/nginx-http.conf" > "$nginx_config"
    if ! nginx -t; then
        rm -- "$nginx_config"
        exit 1
    fi
    systemctl reload nginx
fi
