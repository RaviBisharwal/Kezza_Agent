#!/usr/bin/env bash
# Prepares a new Ubuntu 24.04 server for Kezza. Safe to run again. `deploy/deploy.sh setup` runs it as root.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[[ $EUID -eq 0 ]] || { echo "Run this as root." >&2; exit 1; }
. /etc/os-release
[[ "$ID" == ubuntu && "$VERSION_ID" == 24.04 ]] || { echo "This needs Ubuntu 24.04, not $PRETTY_NAME." >&2; exit 1; }

export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get upgrade -yq
apt-get install -yq ca-certificates curl gnupg python3-venv rsync ufw unattended-upgrades postgresql-client-16

# Caddy's own package repository: https://caddyserver.com/docs/install
if [[ ! -s /etc/apt/sources.list.d/caddy-stable.list ]]; then
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt -o /etc/apt/sources.list.d/caddy-stable.list
  chmod 644 /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q
fi
apt-get install -yq caddy

id kezza >/dev/null 2>&1 || adduser --system --group --no-create-home --home /nonexistent kezza
install -d -m 755 /srv/kezza /srv/kezza/releases /srv/kezza/venvs
install -d -m 750 -o root -g kezza /etc/kezza
install -d -m 700 /var/backups/kezza

install -m 755 "$here/kezza.py" /usr/local/sbin/kezza
install -d -m 755 /usr/local/share/kezza
install -m 644 "$here/Caddyfile" /usr/local/share/kezza/Caddyfile
install -m 644 "$here"/kezza-api.service "$here"/kezza-backup.service "$here"/kezza-backup.timer /etc/systemd/system/
systemctl daemon-reload

# Only SSH and the web are reachable from outside. The API listens on this machine alone.
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443
ufw --force enable

# Passwords over SSH are turned off only when a key is already in place, so nobody is locked out.
if [[ -s /root/.ssh/authorized_keys ]]; then
  printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\n' > /etc/ssh/sshd_config.d/00-kezza.conf
  sshd -t && systemctl reload ssh
else
  echo "No SSH key is installed for root, so SSH passwords stay on. Add a key and run this again." >&2
fi

echo "The server is ready. Next: kezza configure"
