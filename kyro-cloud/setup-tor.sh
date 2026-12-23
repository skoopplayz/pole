#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TORRC_SRC="$SCRIPT_DIR/torrc"
TORRC_DST="/etc/tor/torrc"
COOKIE="/var/lib/tor/otta_control_auth_cookie"

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this script as root." >&2
  exit 1
fi

if ! command -v tor >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1; then
  apt-get update
  apt-get install -y tor curl ca-certificates
fi

mkdir -p /var/lib/tor
if getent passwd debian-tor >/dev/null 2>&1; then
  chown debian-tor:debian-tor /var/lib/tor
  chmod 700 /var/lib/tor
fi

touch "$TORRC_DST"
while IFS= read -r line; do
  [ -z "$line" ] && continue
  grep -qxF "$line" "$TORRC_DST" || printf '%s\n' "$line" >> "$TORRC_DST"
done < "$TORRC_SRC"

if systemctl cat tor@default.service >/dev/null 2>&1; then
  systemctl enable tor@default >/dev/null 2>&1 || true
  systemctl restart tor@default
else
  systemctl enable tor >/dev/null 2>&1 || true
  systemctl restart tor
fi

for _ in $(seq 1 30); do
  if [ -s "$COOKIE" ] && (echo >/dev/tcp/127.0.0.1/9050) 2>/dev/null; then
    break
  fi
  sleep 1
done

if [ ! -s "$COOKIE" ]; then
  echo "Tor control cookie was not created: $COOKIE" >&2
  exit 1
fi

echo "Tor SOCKS: 127.0.0.1:9050"
echo "Tor control: 127.0.0.1:9051"
echo "Tor cookie: $COOKIE"
curl -s --max-time 25 --socks5-hostname 127.0.0.1:9050 https://check.torproject.org/api/ip || true
echo
