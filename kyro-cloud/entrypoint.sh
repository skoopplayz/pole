#!/usr/bin/env bash
# Starts Tor (for Ottaplay signup exit rotation), the malq temporary mail API and
# the Kyro Node server in one container. Used by the Docker image and Northflank.
set -uo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TORRC="${KYRO_TORRC:-$APP_DIR/torrc}"
TOR_COOKIE="${OTTA_TOR_COOKIE:-/var/lib/kyro-tor/control_auth_cookie}"
TOR_DATA="$(dirname "$TOR_COOKIE")"
MAIL_DIR="${KYRO_MAIL_DIR:-$APP_DIR/malq}"
PORT="${OTTA_PORT:-${KYRO_PORT:-${PORT:-3012}}}"
HOST="${OTTA_HOST:-${KYRO_HOST:-${HOST:-0.0.0.0}}}"

export PORT HOST
export OTTA_PORT="$PORT"
export OTTA_HOST="$HOST"
export OTTA_TOR_COOKIE="$TOR_COOKIE"
export OTTA_TOR_SOCKS="${OTTA_TOR_SOCKS:-socks5://127.0.0.1:9050}"
export OTTA_TOR_SOCKS_CURL="${OTTA_TOR_SOCKS_CURL:-127.0.0.1:9050}"
export OTTA_TOR_CONTROL_PORT="${OTTA_TOR_CONTROL_PORT:-9051}"
export OTTA_MAIL_HOST="${OTTA_MAIL_HOST:-http://127.0.0.1:4400}"

log() { printf '[kyro-start] %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

# Writable directory for the games cache. Fall back to /tmp when a mounted
# volume is not writable by the container user so the cache still works.
DATA_DIR="${KYRO_DATA_DIR:-/data}"
if mkdir -p "$DATA_DIR" 2>/dev/null && touch "$DATA_DIR/.write-test" 2>/dev/null; then
  rm -f "$DATA_DIR/.write-test"
else
  log "cannot write to $DATA_DIR; using /tmp/kyro-data for the games cache"
  DATA_DIR="/tmp/kyro-data"
  mkdir -p "$DATA_DIR" 2>/dev/null || true
fi
export KYRO_DATA_DIR="$DATA_DIR"

mkdir -p "$TOR_DATA" 2>/dev/null || true
chmod 700 "$TOR_DATA" 2>/dev/null || true

PIDS=()

# Tor runs in a restart loop.
(
  child=""
  trap '[ -n "$child" ] && kill -TERM "$child" 2>/dev/null; exit 0' TERM INT
  while true; do
    log "starting tor (SOCKS 127.0.0.1:9050, control 127.0.0.1:9051)"
    tor -f "$TORRC" &
    child=$!
    wait "$child"
    code=$?
    child=""
    log "tor exited with code $code; restarting in 2s"
    sleep 2
  done
) &
PIDS+=("$!")

# The malq temporary mail API runs in a restart loop.
(
  child=""
  trap '[ -n "$child" ] && kill -TERM "$child" 2>/dev/null; exit 0' TERM INT
  while true; do
    log "starting malq temporary mail API on 127.0.0.1:4400"
    ( cd "$MAIL_DIR" && exec bun src/main.ts ) &
    child=$!
    wait "$child"
    code=$?
    child=""
    log "malq exited with code $code; restarting in 3s"
    sleep 3
  done
) &
PIDS+=("$!")

# Report when Tor is ready to serve signup traffic.
(
  trap 'exit 0' TERM INT
  for _ in $(seq 1 90); do
    if [ -s "$TOR_COOKIE" ] && (echo > /dev/tcp/127.0.0.1/9050) 2>/dev/null; then
      log "tor is ready"
      exit 0
    fi
    sleep 1
  done
  log "tor is not ready after 90s; account signup will retry while Tor bootstraps"
) &
PIDS+=("$!")

# The Kyro server runs in a restart loop so the container keeps running games
# after a crash. A stop signal ends the loop through finish().
(
  child=""
  trap '[ -n "$child" ] && kill -TERM "$child" 2>/dev/null; exit 0' TERM INT
  while true; do
    log "starting kyro server on ${HOST}:${PORT} (mail: ${OTTA_MAIL_HOST}, cache: ${KYRO_DATA_DIR})"
    node "$APP_DIR/server.js" &
    child=$!
    wait "$child"
    code=$?
    child=""
    log "kyro server exited with code $code; restarting in 3s"
    sleep 3
  done
) &
NODE_PID=$!

finish() {
  local code="$1"
  trap - TERM INT
  kill -TERM "$NODE_PID" "${PIDS[@]}" 2>/dev/null || true
  for _ in $(seq 1 16); do
    kill -0 "$NODE_PID" 2>/dev/null || break
    sleep 0.5
  done
  kill -KILL "$NODE_PID" "${PIDS[@]}" 2>/dev/null || true
  exit "$code"
}
trap 'finish 0' TERM INT

wait "$NODE_PID"
code=$?
log "kyro supervisor exited with code $code"
finish "$code"
