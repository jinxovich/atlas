#!/usr/bin/env bash
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "Run as root" >&2; exit 2; }
getent group trip_jinx >/dev/null
source_dir=$(cd "$(dirname "$0")" && pwd)
target=/opt/trip-jinx-browser
install -d -m 0755 "$target"

export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y --no-install-recommends python3-venv apparmor
if [[ ! -x "$target/.venv/bin/python" ]]; then
    /usr/bin/python3 -m venv "$target/.venv"
fi
"$target/.venv/bin/python" -m pip install 'playwright==1.65.3'
PLAYWRIGHT_BROWSERS_PATH="$target/engines" \
    "$target/.venv/bin/python" -m playwright install --with-deps --only-shell chromium

if [[ $(sysctl -n kernel.apparmor_restrict_unprivileged_userns 2>/dev/null || true) == 1 ]]; then
    chromium=$(find "$target/engines" -type f \( -name chrome-headless-shell -o -name headless_shell \) -print -quit)
    [[ -n $chromium ]]
    printf 'profile trip-jinx-headless "%s" flags=(unconfined) {\n  userns,\n}\n' "$chromium" \
        > /etc/apparmor.d/trip-jinx-headless
    apparmor_parser -r /etc/apparmor.d/trip-jinx-headless
fi

# The host uses a local DNS stub. Give only the browser service a public resolver.
# The firewall check fails closed if systemd cannot apply IP rules on this host.
/usr/bin/python3 - "$target/resolv.conf" <<'PY'
from ipaddress import ip_address
from pathlib import Path
import sys

upstream = Path("/run/systemd/resolve/resolv.conf")
servers = []
if upstream.exists():
    for line in upstream.read_text().splitlines():
        if line.startswith("nameserver "):
            try:
                address = ip_address(line.split()[1])
            except (IndexError, ValueError):
                continue
            if address.version == 4 and address.is_global:
                servers.append(str(address))
Path(sys.argv[1]).write_text(
    "".join(f"nameserver {address}\n" for address in (servers[:3] or ["1.1.1.1", "1.0.0.1"]))
)
PY

/usr/bin/python3 -c 'import socket; socket.create_connection(("127.0.0.1", 8716), timeout=2).close()'
systemd-run --quiet --wait --pipe --collect --property=IPAddressDeny=localhost \
    /usr/bin/python3 -c '
import errno
import socket

try:
    with socket.create_connection(("127.0.0.1", 8716), timeout=2):
        raise SystemExit("Local API was reachable from the restricted service")
except TimeoutError:
    pass
except OSError as error:
    if error.errno not in (errno.EPERM, errno.EACCES):
        raise
print("Browser service network restriction verified")
'

install -m 0644 "$source_dir/browser_worker.py" "$target/browser_worker.py"
install -m 0644 "$source_dir/trip-jinx-browser.socket" /etc/systemd/system/
install -m 0644 "$source_dir/trip-jinx-browser@.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now trip-jinx-browser.socket
