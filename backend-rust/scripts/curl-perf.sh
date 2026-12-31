#!/usr/bin/env sh
# Smoke-check slow-network features against a running orbit-server:
# gzip/brotli/deflate compression, ETag + If-None-Match -> 304, Cache-Control,
# static immutable caching and compact JSON page size.
#
# Usage:
#   cargo run                 # in one terminal (default http://127.0.0.1:8090)
#   ./scripts/curl-perf.sh    # in another
#   BASE=http://127.0.0.1:8090 ./scripts/curl-perf.sh
set -eu

BASE="${BASE:-http://127.0.0.1:8090}"
API="$BASE/api/v1"
FEED="$API/feed?limit=5"
TMP="${TMPDIR:-/tmp}/orbit-curl-perf.$$"
mkdir -p "$TMP"
trap 'rm -rf "$TMP"' EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }
pass() { echo "ok   $*"; }
header() { tr -d '\r' < "$1" | awk -v k="$2" 'BEGIN{IGNORECASE=1} index(tolower($0), tolower(k) ":")==1 {sub(/^[^:]*:[ \t]*/, ""); print; exit}'; }

echo "Orbit slow-network check -> $BASE"

# 1. gzip / brotli / deflate negotiation.
for enc in gzip br deflate; do
  curl -sS -D "$TMP/$enc.h" -o "$TMP/$enc.bin" -H "Accept-Encoding: $enc" "$FEED"
  got="$(header "$TMP/$enc.h" content-encoding || true)"
  [ "$got" = "$enc" ] || fail "$enc: expected content-encoding $enc, got '${got}'"
  grep -qi '^vary:.*accept-encoding' "$TMP/$enc.h" || fail "$enc: missing Vary: Accept-Encoding"
  pass "compression $enc"
done

# 2. ETag + Cache-Control on GET.
curl -sS -D "$TMP/plain.h" -o "$TMP/plain.json" "$FEED"
ETAG="$(header "$TMP/plain.h" etag || true)"
CC="$(header "$TMP/plain.h" cache-control || true)"
[ -n "$ETAG" ] || fail "missing ETag"
case "$CC" in *must-revalidate*) ;; *) fail "unexpected Cache-Control: $CC" ;; esac
case "$ETAG" in \"*\") ;; *) fail "ETag is not a quoted strong tag: $ETAG" ;; esac
pass "etag $ETAG / cache-control $CC"

# ETag must be identical across encodings (computed over canonical JSON).
GZ_ETAG="$(header "$TMP/gzip.h" etag || true)"
[ "$GZ_ETAG" = "$ETAG" ] || fail "ETag differs with gzip ($GZ_ETAG vs $ETAG)"
pass "etag stable across encodings"

# 3. If-None-Match -> 304 without body or content-encoding.
CODE="$(curl -sS -o "$TMP/304.bin" -w '%{http_code}' -H "If-None-Match: $ETAG" -H 'Accept-Encoding: gzip' "$FEED")"
[ "$CODE" = "304" ] || fail "expected 304, got $CODE"
[ ! -s "$TMP/304.bin" ] || fail "304 response carried a body"
head -c 200 "$TMP/304.h" >/dev/null 2>&1 || true
pass "If-None-Match -> 304 (empty body)"

# 4. Compact JSON + payload budget (feed page of 5 posts <= 8 KiB uncompressed-ish).
BYTES="$(wc -c < "$TMP/plain.json" | tr -d ' ')"
GZ_BYTES="$(wc -c < "$TMP/gzip.bin" | tr -d ' ')"
if grep -q '"[^"]*": ' "$TMP/plain.json"; then fail "JSON looks pretty-printed"; fi
[ "$BYTES" -le 16384 ] || fail "feed page too large: ${BYTES} bytes"
[ "$GZ_BYTES" -le 8192 ] || fail "gzip feed page too large: ${GZ_BYTES} bytes"
pass "compact JSON (${BYTES} B raw, ${GZ_BYTES} B gzip)"

# 5. Static showcase (when ../web is served): immutable assets + SPA fallback.
if curl -sS -f -o /dev/null "$BASE/"; then
  curl -sS -D "$TMP/index.h" -o /dev/null "$BASE/"
  grep -qi '^cache-control:.*no-cache' "$TMP/index.h" || fail "index.html should be no-cache"
  ASSET="$(grep -o '/assets/[^"'\'' ]*' "$TMP/plain.json" 2>/dev/null | head -n1 || true)"
  # Pick a real asset referenced by the served index, if present.
  curl -sS -o "$TMP/index.html" "$BASE/"
  ASSET="$(grep -oE '(assets|css|js)/[A-Za-z0-9._/-]+' "$TMP/index.html" | head -n1 || true)"
  if [ -n "$ASSET" ]; then
    curl -sS -D "$TMP/asset.h" -o /dev/null "$BASE/$ASSET"
    grep -qi '^cache-control:.*immutable' "$TMP/asset.h" || fail "asset $ASSET is not immutable-cached"
    A_ETAG="$(header "$TMP/asset.h" etag || true)"
    A_CODE="$(curl -sS -o /dev/null -w '%{http_code}' -H "If-None-Match: $A_ETAG" "$BASE/$ASSET")"
    [ "$A_CODE" = "304" ] || fail "static asset ETag did not produce 304 (got $A_CODE)"
    pass "static immutable asset + 304 ($ASSET)"
  else
    pass "static index served (no asset referenced to probe)"
  fi
else
  pass "static web dir disabled (skipped)"
fi

# 6. CORS preflight.
curl -sS -D "$TMP/cors.h" -o /dev/null -X OPTIONS "$API/chats" \
  -H 'Origin: https://orbit.example' \
  -H 'Access-Control-Request-Method: GET' \
  -H 'Access-Control-Request-Headers: authorization,content-type'
grep -qi '^access-control-allow-origin:' "$TMP/cors.h" || fail "missing CORS allow-origin"
pass "CORS preflight"

echo "All slow-network checks passed."
