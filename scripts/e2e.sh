#!/usr/bin/env bash
# Run the full server + WhatsApp bridge (mock mode) end-to-end smoke test.
#
# Usage:
#   scripts/e2e.sh
#   PPIPAC_E2E_PORT=18082 PPIPAC_E2E_BRIDGE_PORT=3002 scripts/e2e.sh
#
# Requires: cargo, node, curl. Uses a throwaway data directory and removes it
# on exit. The bridge runs with MOCK_WHATSAPP=1, so no phone is needed.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PPIPAC_E2E_PORT:-18081}"
BRIDGE_PORT="${PPIPAC_E2E_BRIDGE_PORT:-3001}"
TOKEN="${BRIDGE_TOKEN:-ppipac-e2e-token}"
DATA_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ppipac-e2e.XXXXXX")"
SERVER_PID=""
BRIDGE_PID=""

cleanup() {
  if [[ -n "$SERVER_PID" ]]; then kill "$SERVER_PID" 2>/dev/null || true; fi
  if [[ -n "$BRIDGE_PID" ]]; then kill "$BRIDGE_PID" 2>/dev/null || true; fi
  if [[ "${PPIPAC_E2E_KEEP:-0}" == "1" ]]; then
    echo "kept logs in $DATA_DIR" >&2
  else
    rm -rf "$DATA_DIR"
  fi
}
trap cleanup EXIT

cd "$ROOT"

if curl -fsS "http://127.0.0.1:$PORT/api/v1/health" >/dev/null 2>&1; then
  echo "port $PORT is already serving; set PPIPAC_E2E_PORT to a free port" >&2
  exit 1
fi
if curl -fsS "http://127.0.0.1:$BRIDGE_PORT/health" >/dev/null 2>&1; then
  echo "bridge port $BRIDGE_PORT is already serving; set PPIPAC_E2E_BRIDGE_PORT to a free port" >&2
  exit 1
fi

# shellcheck disable=SC1091
source "$HOME/.cargo/env" 2>/dev/null || true

echo "building server and bridge…"
cargo build -q
npm run build --workspace @ppipac/whatsapp-bridge --silent

echo "starting server on 127.0.0.1:$PORT and bridge on 127.0.0.1:$BRIDGE_PORT…"
DATA_DIR="$DATA_DIR" \
BIND_ADDR=127.0.0.1 \
PORT="$PORT" \
PUBLIC_URL="http://127.0.0.1:$PORT" \
BRIDGE_URL="http://127.0.0.1:$BRIDGE_PORT" \
BRIDGE_TOKEN="$TOKEN" \
RUST_LOG="${RUST_LOG:-warn}" \
  ./target/debug/ppipac-server >"$DATA_DIR/server.log" 2>&1 &
SERVER_PID=$!

BRIDGE_PORT="$BRIDGE_PORT" \
BRIDGE_BIND_ADDR=127.0.0.1 \
BRIDGE_TOKEN="$TOKEN" \
MOCK_WHATSAPP=1 \
BRIDGE_LOG_LEVEL=warn \
LOG_LEVEL=warn \
  node services/whatsapp-bridge/dist/index.js >"$DATA_DIR/bridge.log" 2>&1 &
BRIDGE_PID=$!

if ! kill -0 "$SERVER_PID" 2>/dev/null; then
  echo "server exited during startup" >&2
  cat "$DATA_DIR/server.log" >&2 || true
  exit 1
fi
if ! kill -0 "$BRIDGE_PID" 2>/dev/null; then
  echo "bridge exited during startup" >&2
  cat "$DATA_DIR/bridge.log" >&2 || true
  exit 1
fi

ready=0
for _ in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:$PORT/api/v1/health" >/dev/null 2>&1 &&
     curl -fsS "http://127.0.0.1:$BRIDGE_PORT/health" >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 0.25
done

if [[ "$ready" -ne 1 ]]; then
  echo "stack did not become healthy" >&2
  echo "--- server ---" >&2; cat "$DATA_DIR/server.log" >&2 || true
  echo "--- bridge ---" >&2; cat "$DATA_DIR/bridge.log" >&2 || true
  exit 1
fi

PPIPAC_E2E_BASE="http://127.0.0.1:$PORT" BRIDGE_TOKEN="$TOKEN" node scripts/e2e.mjs
