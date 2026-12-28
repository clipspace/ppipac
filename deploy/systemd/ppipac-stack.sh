#!/usr/bin/env bash
# Foreground runner for the ppipac stack under a systemd user unit.
# Starts the already-built artifacts (run deploy/run.sh to build them), keeps
# all children in one service cgroup, and tears them down cleanly on SIGTERM.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

if [[ ! -f deploy/.env ]]; then
  echo "deploy/.env is missing; copy deploy/.env.example and set BRIDGE_TOKEN" >&2
  exit 1
fi

set -a
# shellcheck disable=SC1091
source deploy/.env
set +a

# Mirrors deploy/run.sh: the server rejects scoped tokens equal to BRIDGE_TOKEN.
BRIDGE_TOKEN_CHAT="${BRIDGE_TOKEN_CHAT:-${BRIDGE_TOKEN}-chat}"
BRIDGE_TOKEN_META="${BRIDGE_TOKEN_META:-${BRIDGE_TOKEN}-meta}"
BRIDGE_TOKEN_SNAPCHAT="${BRIDGE_TOKEN_SNAPCHAT:-${BRIDGE_TOKEN}-snapchat}"
export BRIDGE_TOKEN_CHAT BRIDGE_TOKEN_META BRIDGE_TOKEN_SNAPCHAT

mkdir -p data .run
# clip pal coder mode spawns `opencode`. Pin its exact path instead of
# prepending ~/.opencode/bin to every stack child's PATH; an explicit
# CLIP_PAL_OPENCODE_BIN from deploy/.env still wins.
export CLIP_PAL_OPENCODE_BIN="${CLIP_PAL_OPENCODE_BIN:-$HOME/.opencode/bin/opencode}"

rotate_log() {
  local log="$1" keep="${2:-3}" i
  [[ -f "$log" ]] || return 0
  for ((i = keep - 1; i >= 2; i--)); do
    if [[ -f "$log.$((i - 1))" ]]; then
      mv -f "$log.$((i - 1))" "$log.$i"
    fi
  done
  mv -f "$log" "$log.1"
}

for bin in \
  ./target/release/ppipac-server \
  services/whatsapp-bridge/dist/index.js \
  services/bridge-chat/dist/index.js \
  services/bridge-meta/dist/index.js; do
  if [[ ! -e "$bin" ]]; then
    echo "missing $bin; build first with deploy/run.sh" >&2
    exit 1
  fi
done

PIDS=()
shutdown() {
  local code="${1:-0}" pid
  trap - TERM INT
  echo "ppipac-stack: shutting down" >&2
  for pid in "${PIDS[@]}"; do
    kill -TERM "$pid" 2>/dev/null || true
  done
  for _ in $(seq 1 15); do
    local alive=0
    for pid in "${PIDS[@]}"; do
      kill -0 "$pid" 2>/dev/null && alive=1
    done
    (( alive == 0 )) && break
    sleep 0.5
  done
  for pid in "${PIDS[@]}"; do
    kill -KILL "$pid" 2>/dev/null || true
  done
  wait 2>/dev/null || true
  exit "$code"
}
trap 'shutdown 0' TERM INT

echo "ppipac-stack: starting server on 127.0.0.1:$PORT"
rotate_log .run/server.log
./target/release/ppipac-server > .run/server.log 2>&1 &
PIDS+=($!); echo "${PIDS[-1]}" > .run/server.pid

echo "ppipac-stack: starting bridge on 127.0.0.1:$BRIDGE_PORT"
rotate_log .run/bridge.log
node services/whatsapp-bridge/dist/index.js > .run/bridge.log 2>&1 &
PIDS+=($!); echo "${PIDS[-1]}" > .run/bridge.pid

echo "ppipac-stack: starting chat bridge on 127.0.0.1:${BRIDGE_CHAT_PORT:-18101}"
rotate_log .run/bridge-chat.log
BRIDGE_PORT="${BRIDGE_CHAT_PORT:-18101}" \
BRIDGE_BIND_ADDR=127.0.0.1 \
BRIDGE_TOKEN="$BRIDGE_TOKEN_CHAT" \
INTERNAL_URL="$INTERNAL_URL" \
BRIDGE_ALLOWED_ORIGINS="$INTERNAL_URL" \
BRIDGE_ALLOW_LOOPBACK_SERVER_URLS=0 \
MOCK_BRIDGES="${MOCK_BRIDGES:-0}" \
node services/bridge-chat/dist/index.js > .run/bridge-chat.log 2>&1 &
PIDS+=($!); echo "${PIDS[-1]}" > .run/bridge-chat.pid

echo "ppipac-stack: starting Meta bridge on 127.0.0.1:${BRIDGE_META_PORT:-18102}"
rotate_log .run/bridge-meta.log
BRIDGE_PORT="${BRIDGE_META_PORT:-18102}" \
BRIDGE_BIND_ADDR=127.0.0.1 \
BRIDGE_TOKEN="$BRIDGE_TOKEN_META" \
INTERNAL_URL="$INTERNAL_URL" \
BRIDGE_ALLOWED_ORIGINS="$INTERNAL_URL" \
MOCK_BRIDGES="${MOCK_BRIDGES:-0}" \
node services/bridge-meta/dist/index.js > .run/bridge-meta.log 2>&1 &
PIDS+=($!); echo "${PIDS[-1]}" > .run/bridge-meta.pid

if [[ -f services/snapchat-bridge/dist/index.js ]]; then
  echo "ppipac-stack: starting Snapchat bridge on 127.0.0.1:${BRIDGE_SNAPCHAT_PORT:-18103}"
  rotate_log .run/snapchat-bridge.log
  BRIDGE_PORT="${BRIDGE_SNAPCHAT_PORT:-18103}" \
  BRIDGE_BIND_ADDR=127.0.0.1 \
  BRIDGE_TOKEN="$BRIDGE_TOKEN_SNAPCHAT" \
  INTERNAL_URL="$INTERNAL_URL" \
  BRIDGE_ALLOWED_ORIGINS="$INTERNAL_URL" \
  BRIDGE_ALLOW_LOOPBACK_SERVER_URLS=0 \
  MOCK_BRIDGES="${MOCK_BRIDGES:-0}" \
  node services/snapchat-bridge/dist/index.js > .run/snapchat-bridge.log 2>&1 &
  PIDS+=($!); echo "${PIDS[-1]}" > .run/snapchat-bridge.pid
fi

echo "ppipac-stack: starting web on 127.0.0.1:$WEB_PORT"
rotate_log .run/web.log
(
  cd apps/web
  exec ../../node_modules/.bin/next start -H 127.0.0.1 -p "$WEB_PORT"
) > .run/web.log 2>&1 &
PIDS+=($!); echo "${PIDS[-1]}" > .run/web.pid

if [[ "${CLIP_PAL_AGENT:-1}" != "0" ]]; then
  echo "ppipac-stack: starting clip pal agent"
  rotate_log .run/clip-pal-agent.log
  # Restarted on its own: a crash or a manual kill of the agent must not take
  # the server down with it, because that locks every vault.
  (
    trap 'kill "$child" 2>/dev/null; exit 0' TERM INT
    while :; do
      flock -F -w 20 .run/clip-pal-agent.lock sh -c \
        'echo $$ > .run/clip-pal-agent.pid; exec node scripts/clip-pal-agent.mjs' \
        < /dev/null >> .run/clip-pal-agent.log 2>&1 &
      child=$!
      wait "$child" || true
      sleep 5
    done
  ) &
  PIDS+=($!)
fi

echo "ppipac-stack: all components started (pids: ${PIDS[*]})"
wait -n "${PIDS[@]}" || status=$?
echo "ppipac-stack: a child exited (status ${status:-0}); restarting stack" >&2
shutdown 1
