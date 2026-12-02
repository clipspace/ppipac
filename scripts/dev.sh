#!/usr/bin/env bash
# Run the server, WhatsApp bridge, and web app together for local development.
# Loads .env when present. Stop everything with Ctrl+C.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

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

echo "Starting web on :${PORT_WEB:-3000} (Next.js default)"
PORT="${PORT_WEB:-3000}" npm run dev:web &
pids+=("$!")

wait -n
