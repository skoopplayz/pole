#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DOMAIN="${KYRO_DOMAIN:-}"

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this script as root." >&2
  exit 1
fi

if ! command -v apt-get >/dev/null 2>&1; then
  echo "This installer supports Ubuntu and Debian." >&2
  exit 1
fi

if [ -n "$DOMAIN" ] && ! printf '%s' "$DOMAIN" | grep -qE '^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$'; then
  echo "Invalid KYRO_DOMAIN: $DOMAIN" >&2
  exit 1
fi

apt-get update
apt-get install -y curl ca-certificates git unzip gnupg

if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'Number(process.versions.node.split(".")[0])')" -lt 18 ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi

cd "$SCRIPT_DIR"
npm install --omit=dev --no-audit --no-fund

"$SCRIPT_DIR/node_modules/.bin/playwright-core" install chromium
"$SCRIPT_DIR/node_modules/.bin/playwright-core" install-deps chromium

bash "$SCRIPT_DIR/setup-tor.sh"
bash "$SCRIPT_DIR/setup-mail.sh"

NODE_BIN="$(command -v node)"
cat > /etc/systemd/system/kyro.service <<EOF
[Unit]
Description=Kyro cloud gaming launcher
After=network.target tor@default.service kyro-mail.service
Wants=kyro-mail.service

[Service]
Type=simple
WorkingDirectory=$SCRIPT_DIR
Environment=HOME=$HOME
Environment=OTTA_HOST=127.0.0.1
Environment=OTTA_PORT=3012
Environment=OTTA_MAIL_HOST=http://127.0.0.1:4400
Environment=OTTA_QUALITY=10
Environment=OTTA_ACCOUNT_POOL=1
ExecStart=$NODE_BIN $SCRIPT_DIR/server.js
Restart=always
RestartSec=3
User=root

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable kyro.service >/dev/null 2>&1 || true
systemctl restart kyro.service

HEALTH=""
for _ in $(seq 1 30); do
  HEALTH="$(curl -s -m 2 http://127.0.0.1:3012/otta/v1/health || true)"
  if printf '%s' "$HEALTH" | grep -q '"ok":true'; then
    break
  fi
  sleep 1
done

if ! printf '%s' "$HEALTH" | grep -q '"ok":true'; then
  echo "Kyro did not start." >&2
  echo "Check the logs: journalctl -u kyro -n 100 --no-pager" >&2
  exit 1
fi

echo "Kyro health: $HEALTH"

if [ -n "$DOMAIN" ]; then
  CADDY_INSTALLED_NOW=0
  if ! command -v caddy >/dev/null 2>&1; then
    apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
    apt-get update
    apt-get install -y caddy
    CADDY_INSTALLED_NOW=1
  fi

  if [ "$CADDY_INSTALLED_NOW" = "1" ] || [ ! -s /etc/caddy/Caddyfile ]; then
    if [ -s /etc/caddy/Caddyfile ]; then
      cp -a /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak-$(date +%s)"
    fi
    sed "s/launcher.example.com/$DOMAIN/" "$SCRIPT_DIR/Caddyfile" > /etc/caddy/Caddyfile
    caddy validate --config /etc/caddy/Caddyfile >/dev/null
    systemctl enable caddy >/dev/null 2>&1 || true
    systemctl reload caddy 2>/dev/null || systemctl restart caddy
    echo "Open https://$DOMAIN/kyro/launcher.html"
  elif grep -q "$DOMAIN" /etc/caddy/Caddyfile; then
    systemctl reload caddy 2>/dev/null || systemctl restart caddy
    echo "Open https://$DOMAIN/kyro/launcher.html"
  else
    echo "Caddy is already configured. Add this site block to /etc/caddy/Caddyfile:"
    sed "s/launcher.example.com/$DOMAIN/" "$SCRIPT_DIR/Caddyfile"
  fi
else
  echo "Kyro is running on http://127.0.0.1:3012/kyro/launcher.html."
  echo "Set KYRO_DOMAIN and run the Caddy step in README.md to open it on the internet."
fi
