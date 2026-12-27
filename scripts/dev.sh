#!/usr/bin/env bash
# Run the server, WhatsApp bridge, and web app together for local development.
# Set START_BETA_BRIDGES=1 to also run the Telegram/Discord/Slack/Matrix,
# Instagram/Facebook and Snapchat bridges. Loads .env when present. Stop with
# Ctrl+C.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

# Scoped bridge tokens must differ from BRIDGE_TOKEN. Derive local development
# defaults so the beta bridges work without extra .env entries.
BRIDGE_TOKEN_CHAT="${BRIDGE_TOKEN_CHAT:-${BRIDGE_TOKEN:-dev-only-insecure-token}-chat}"
BRIDGE_TOKEN_META="${BRIDGE_TOKEN_META:-${BRIDGE_TOKEN:-dev-only-insecure-token}-meta}"
BRIDGE_TOKEN_SNAPCHAT="${BRIDGE_TOKEN_SNAPCHAT:-${BRIDGE_TOKEN:-dev-only-insecure-token}-snapchat}"
export BRIDGE_TOKEN_CHAT BRIDGE_TOKEN_META BRIDGE_TOKEN_SNAPCHAT

if [[ ! -d node_modules ]]; then
  echo "node_modules is missing. Run: npm install" >&2
  exit 1
fi

if ! command -v cargo >/dev/null 2>&1; then
  if [[ -f "$HOME/.cargo/env" ]]; then
    # shellcheck disable=SC1091
    source "$HOME/.cargo/env"
  else
    echo "cargo is not available. Install Rust 1.100 first." >&2
    exit 1
  fi
fi

pids=()
cleanup() {
  trap - INT TERM EXIT
  for pid in "${pids[@]}"; do
    kill "$pid" 2>/dev/null || true
  done
  wait 2>/dev/null || true
}
trap cleanup INT TERM EXIT

echo "Starting server on :${PORT:-8080}"
cargo run -p ppipac-server &
pids+=("$!")

echo "Starting WhatsApp bridge on :${BRIDGE_PORT:-3001}"
npm run dev:bridge &
pids+=("$!")

if [[ "${START_BETA_BRIDGES:-0}" == "1" ]]; then
  echo "Starting chat bridge on :${BRIDGE_CHAT_PORT:-3101}"
  (
    cd services/bridge-chat
    BRIDGE_PORT="${BRIDGE_CHAT_PORT:-3101}" \
    BRIDGE_BIND_ADDR=127.0.0.1 \
    BRIDGE_TOKEN="${BRIDGE_TOKEN_CHAT}" \
    INTERNAL_URL="${INTERNAL_URL:-http://127.0.0.1:${PORT:-8080}}" \
    npm run dev
  ) &
  pids+=("$!")

  echo "Starting Meta bridge on :${BRIDGE_META_PORT:-3102}"
  (
    cd services/bridge-meta
    BRIDGE_PORT="${BRIDGE_META_PORT:-3102}" \
    BRIDGE_BIND_ADDR=127.0.0.1 \
    BRIDGE_TOKEN="${BRIDGE_TOKEN_META}" \
    INTERNAL_URL="${INTERNAL_URL:-http://127.0.0.1:${PORT:-8080}}" \
    npm run dev
  ) &
  pids+=("$!")

  if [[ -d services/snapchat-bridge ]]; then
    echo "Starting Snapchat bridge on :${BRIDGE_SNAPCHAT_PORT:-18103}"
    (
      cd services/snapchat-bridge
      BRIDGE_PORT="${BRIDGE_SNAPCHAT_PORT:-18103}" \
      BRIDGE_BIND_ADDR=127.0.0.1 \
      BRIDGE_TOKEN="${BRIDGE_TOKEN_SNAPCHAT}" \
      INTERNAL_URL="${INTERNAL_URL:-http://127.0.0.1:${PORT:-8080}}" \
      npm run dev
    ) &
    pids+=("$!")
  fi
fi

echo "Starting web on :${PORT_WEB:-3000} (Next.js default)"
# The dev web server and the API are on different ports, so point the browser
# at the API explicitly. A deployed instance uses same-origin `/api/*` and does
# not need this variable.
NEXT_PUBLIC_API_URL="${NEXT_PUBLIC_API_URL:-http://127.0.0.1:${PORT:-8080}}" \
  PORT="${PORT_WEB:-3000}" npm run dev:web &
pids+=("$!")

wait -n
