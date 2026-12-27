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

# The beta bridges get their own token groups. Derive stable defaults when the
# .env predates BRIDGE_TOKEN_CHAT / BRIDGE_TOKEN_META / BRIDGE_TOKEN_SNAPCHAT;
# the server rejects scoped tokens equal to BRIDGE_TOKEN, so these must differ.
BRIDGE_TOKEN_CHAT="${BRIDGE_TOKEN_CHAT:-${BRIDGE_TOKEN}-chat}"
BRIDGE_TOKEN_META="${BRIDGE_TOKEN_META:-${BRIDGE_TOKEN}-meta}"
BRIDGE_TOKEN_SNAPCHAT="${BRIDGE_TOKEN_SNAPCHAT:-${BRIDGE_TOKEN}-snapchat}"
export BRIDGE_TOKEN_CHAT BRIDGE_TOKEN_META BRIDGE_TOKEN_SNAPCHAT

mkdir -p data .run
# clip pal coder mode spawns `opencode`. Pin its exact path instead of
# prepending ~/.opencode/bin to every stack child's PATH; an explicit
# CLIP_PAL_OPENCODE_BIN from deploy/.env still wins.
export CLIP_PAL_OPENCODE_BIN="${CLIP_PAL_OPENCODE_BIN:-$HOME/.opencode/bin/opencode}"

# Keep a few old logs instead of truncating: the reason a media archive failed
# is only in the bridge log, and it used to be wiped on every restart.
# `keep` counts the current log plus its rotated copies.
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
# shellcheck disable=SC1091
source "$HOME/.cargo/env" 2>/dev/null || true

echo "building…"
cargo build --release -q
npm run build --workspace @ppipac/contracts >/dev/null
npm run build --workspace @ppipac/client-core >/dev/null
NEXT_PUBLIC_API_URL="$PUBLIC_URL" npm run build --workspace @ppipac/web >/dev/null
npm run build --workspace @ppipac/whatsapp-bridge >/dev/null
npm --prefix services/bridge-chat run build >/dev/null
npm --prefix services/bridge-meta run build >/dev/null
if [[ -f services/snapchat-bridge/package.json ]]; then
  npm --prefix services/snapchat-bridge run build >/dev/null
fi

for pidfile in .run/server.pid .run/bridge.pid .run/bridge-chat.pid .run/bridge-meta.pid .run/snapchat-bridge.pid .run/web.pid .run/clip-pal-agent.pid; do
  if [[ -f "$pidfile" ]]; then
    kill "$(cat "$pidfile")" 2>/dev/null || true
    rm -f "$pidfile"
  fi
done
sleep 1

echo "starting server on 127.0.0.1:$PORT"
rotate_log .run/server.log
nohup ./target/release/ppipac-server > .run/server.log 2>&1 &
echo $! > .run/server.pid

echo "starting bridge on 127.0.0.1:$BRIDGE_PORT (MOCK_WHATSAPP=$MOCK_WHATSAPP)"
rotate_log .run/bridge.log
nohup node services/whatsapp-bridge/dist/index.js > .run/bridge.log 2>&1 &
echo $! > .run/bridge.pid

echo "starting chat bridge on 127.0.0.1:${BRIDGE_CHAT_PORT:-18101} (MOCK_BRIDGES=${MOCK_BRIDGES:-0})"
rotate_log .run/bridge-chat.log
BRIDGE_PORT="${BRIDGE_CHAT_PORT:-18101}" \
BRIDGE_BIND_ADDR=127.0.0.1 \
BRIDGE_TOKEN="$BRIDGE_TOKEN_CHAT" \
INTERNAL_URL="$INTERNAL_URL" \
BRIDGE_ALLOWED_ORIGINS="$INTERNAL_URL" \
BRIDGE_ALLOW_LOOPBACK_SERVER_URLS=0 \
MOCK_BRIDGES="${MOCK_BRIDGES:-0}" \
nohup node services/bridge-chat/dist/index.js > .run/bridge-chat.log 2>&1 &
echo $! > .run/bridge-chat.pid

echo "starting Meta bridge on 127.0.0.1:${BRIDGE_META_PORT:-18102}"
rotate_log .run/bridge-meta.log
BRIDGE_PORT="${BRIDGE_META_PORT:-18102}" \
BRIDGE_BIND_ADDR=127.0.0.1 \
BRIDGE_TOKEN="$BRIDGE_TOKEN_META" \
INTERNAL_URL="$INTERNAL_URL" \
BRIDGE_ALLOWED_ORIGINS="$INTERNAL_URL" \
MOCK_BRIDGES="${MOCK_BRIDGES:-0}" \
nohup node services/bridge-meta/dist/index.js > .run/bridge-meta.log 2>&1 &
echo $! > .run/bridge-meta.pid

if [[ -f services/snapchat-bridge/dist/index.js ]]; then
  echo "starting Snapchat bridge on 127.0.0.1:${BRIDGE_SNAPCHAT_PORT:-18103}"
  rotate_log .run/snapchat-bridge.log
  BRIDGE_PORT="${BRIDGE_SNAPCHAT_PORT:-18103}" \
  BRIDGE_BIND_ADDR=127.0.0.1 \
  BRIDGE_TOKEN="$BRIDGE_TOKEN_SNAPCHAT" \
  INTERNAL_URL="$INTERNAL_URL" \
  BRIDGE_ALLOWED_ORIGINS="$INTERNAL_URL" \
  BRIDGE_ALLOW_LOOPBACK_SERVER_URLS=0 \
  MOCK_BRIDGES="${MOCK_BRIDGES:-0}" \
  nohup node services/snapchat-bridge/dist/index.js > .run/snapchat-bridge.log 2>&1 &
  echo $! > .run/snapchat-bridge.pid
fi

echo "starting web on 127.0.0.1:$WEB_PORT"
(
  cd apps/web
  rotate_log ../../.run/web.log
  nohup ../../node_modules/.bin/next start -H 127.0.0.1 -p "$WEB_PORT" > ../../.run/web.log 2>&1 &
  echo $! > ../../.run/web.pid
)

# clip pal answers its DMs through opencode's model chain (the same primary
# model and fallback order as the main session; its profile has no tools).
# CLIP_PAL_AGENT=0 keeps the account but stops the replies.
if [[ "${CLIP_PAL_AGENT:-1}" != "0" ]]; then
  echo "starting clip pal agent"
  rotate_log .run/clip-pal-agent.log
  # flock(1) is the single-instance guard; node has no flock binding. The inner
  # shell records node's pid after exec, so the pidfile names the loop itself.
  # -w, not -n: the previous instance can still hold the lock while it finishes
  # its current message and shuts down, and a non-blocking start used to lose
  # that race silently.
  nohup flock -w 20 .run/clip-pal-agent.lock sh -c \
    'echo $$ > .run/clip-pal-agent.pid; exec node scripts/clip-pal-agent.mjs' \
    < /dev/null >> .run/clip-pal-agent.log 2>&1 &
fi

sleep 2
curl -fsS "http://127.0.0.1:$PORT/api/v1/health" && echo
curl -fsS "http://127.0.0.1:${BRIDGE_CHAT_PORT:-18101}/health" >/dev/null && echo "chat bridge ok"
curl -fsS "http://127.0.0.1:${BRIDGE_META_PORT:-18102}/health" >/dev/null && echo "Meta bridge ok"
if [[ -f .run/snapchat-bridge.pid ]]; then
  curl -fsS "http://127.0.0.1:${BRIDGE_SNAPCHAT_PORT:-18103}/health" >/dev/null && echo "Snapchat bridge ok"
fi
curl -fsS "http://127.0.0.1:$WEB_PORT/" >/dev/null && echo "web ok"
# Health is simply "the loop is alive". The pid must be validated first:
# `kill -0 0` signals the caller's own process group and succeeds, which is how
# this check once reported "ok" for a dead agent. A queued start can also be
# waiting on the previous instance's lock, so give it a few seconds.
clip_pal_agent_healthy() {
  local pid=
  pid="$(cat .run/clip-pal-agent.pid 2>/dev/null || true)"
  case "$pid" in
    '' | *[!0-9]*) return 1 ;;
  esac
  (( pid > 1 )) || return 1
  kill -0 "$pid" 2>/dev/null
}
if [[ "${CLIP_PAL_AGENT:-1}" != "0" ]]; then
  for _ in 1 2 3 4 5; do
    clip_pal_agent_healthy && break
    sleep 1
  done
  if clip_pal_agent_healthy; then
    echo "clip pal agent ok"
  else
    echo "clip pal agent not running (see .run/clip-pal-agent.log)" >&2
    exit 1
  fi
fi
echo "logs: .run/server.log .run/bridge.log .run/bridge-chat.log .run/bridge-meta.log .run/snapchat-bridge.log .run/web.log .run/clip-pal-agent.log"
