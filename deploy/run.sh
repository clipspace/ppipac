#!/usr/bin/env bash
# Test deployment for pipac.solta.tech. For a persistent install use Docker
# Compose or a systemd unit; this script is intentionally small and restartable.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ ! -f deploy/.env ]]; then
  echo "deploy/.env is missing; copy deploy/.env.example and set BRIDGE_TOKEN" >&2
  exit 1
fi

set -a
# shellcheck disable=SC1091
source deploy/.env
set +a

mkdir -p data .run
# shellcheck disable=SC1091
source "$HOME/.cargo/env" 2>/dev/null || true

echo "building…"
cargo build -q
npm run build --workspace @ppipac/contracts >/dev/null
npm run build --workspace @ppipac/client-core >/dev/null
NEXT_PUBLIC_API_URL="$PUBLIC_URL" npm run build --workspace @ppipac/web >/dev/null
npm run build --workspace @ppipac/whatsapp-bridge >/dev/null

for pidfile in .run/server.pid .run/bridge.pid .run/web.pid; do
  if [[ -f "$pidfile" ]]; then
    kill "$(cat "$pidfile")" 2>/dev/null || true
    rm -f "$pidfile"
  fi
done
sleep 1

echo "starting server on 127.0.0.1:$PORT"
nohup ./target/debug/ppipac-server > .run/server.log 2>&1 &
echo $! > .run/server.pid

echo "starting bridge on 127.0.0.1:$BRIDGE_PORT (MOCK_WHATSAPP=$MOCK_WHATSAPP)"
nohup node services/whatsapp-bridge/dist/index.js > .run/bridge.log 2>&1 &
echo $! > .run/bridge.pid

echo "starting web on 127.0.0.1:$WEB_PORT"
(
  cd apps/web
  nohup ../../node_modules/.bin/next start -p "$WEB_PORT" > ../../.run/web.log 2>&1 &
  echo $! > ../../.run/web.pid
)

sleep 2
curl -fsS "http://127.0.0.1:$PORT/api/v1/health" && echo
curl -fsS "http://127.0.0.1:$WEB_PORT/" >/dev/null && echo "web ok"
echo "logs: .run/server.log .run/bridge.log .run/web.log"
