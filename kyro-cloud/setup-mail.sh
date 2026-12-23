#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MAIL_DIR="$SCRIPT_DIR/malq"
REPO="https://github.com/VillainsRule/malq.git"
COMMIT="20f36cbd30678fdf93d9812a3c447eb776e56faa"
PATCH="$SCRIPT_DIR/malq.patch"
SERVICE_FILE="/etc/systemd/system/kyro-mail.service"

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this script as root." >&2
  exit 1
fi

if ! command -v git >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1 || ! command -v unzip >/dev/null 2>&1; then
  apt-get update
  apt-get install -y git curl unzip ca-certificates
fi

export BUN_INSTALL="${BUN_INSTALL:-$HOME/.bun}"
if [ ! -x "$BUN_INSTALL/bin/bun" ] && ! command -v bun >/dev/null 2>&1; then
  curl -fsSL https://bun.sh/install | bash
fi

if [ -x "$BUN_INSTALL/bin/bun" ]; then
  BUN_BIN="$BUN_INSTALL/bin/bun"
else
  BUN_BIN="$(command -v bun || true)"
fi

if [ -z "$BUN_BIN" ] || [ ! -x "$BUN_BIN" ]; then
  echo "Bun was not installed. See https://bun.sh." >&2
  exit 1
fi

if [ ! -d "$MAIL_DIR/.git" ]; then
  git clone "$REPO" "$MAIL_DIR"
fi

if ! git -C "$MAIL_DIR" checkout -q -f "$COMMIT" 2>/dev/null; then
  echo "Could not check out malq commit $COMMIT." >&2
  echo "The upstream malq repository may have changed." >&2
  exit 1
fi

if git -C "$MAIL_DIR" apply --reverse --check "$PATCH" >/dev/null 2>&1; then
  echo "Mail patch is already applied."
else
  git -C "$MAIL_DIR" apply "$PATCH"
fi

cd "$MAIL_DIR"
"$BUN_BIN" install

BUN_DIR="$(dirname "$BUN_BIN")"
if command -v systemctl >/dev/null 2>&1; then
  cat > "$SERVICE_FILE" <<EOF
[Unit]
Description=Kyro temporary mail API (malq)
After=network.target

[Service]
Type=simple
WorkingDirectory=$MAIL_DIR
Environment=HOME=$HOME
Environment=PATH=$BUN_DIR:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
ExecStart=$BUN_BIN $MAIL_DIR/src/main.ts
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

  systemctl daemon-reload
  systemctl enable kyro-mail.service >/dev/null 2>&1 || true
  systemctl restart kyro-mail.service

  READY=0
  for _ in $(seq 1 90); do
    if curl -s -m 2 -o /dev/null http://127.0.0.1:4400/robots.txt; then
      READY=1
      break
    fi
    sleep 1
  done

  if [ "$READY" -ne 1 ]; then
    echo "The temporary mail API did not start." >&2
    echo "Check the logs: journalctl -u kyro-mail -n 100 --no-pager" >&2
    exit 1
  fi

  echo "Temporary mail API is running on 127.0.0.1:4400."
else
  echo "Start the temporary mail API manually:"
  echo "cd $MAIL_DIR && $BUN_BIN src/main.ts"
fi
