# Orbit server (`orbit-server`)

Standalone Rust + Axum backend for the Orbit "Soft Signal" showcase: demo auth,
chats + channels + threads, a photo feed with stories and reels, polls,
locations, contacts/QR, media uploads/gallery, mock calls, settings, search and
a WebSocket realtime bus. In-memory store seeded with Orbit fixtures (`fixtures.rs`)
— no database and no external services.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the module map, state model,
realtime design and slow-network rationale.

## Run

```sh
cd backend-rust
cargo run
# Orbit showcase backend listening on http://127.0.0.1:8090
```

Defaults: bind `127.0.0.1:8090`, API base `/api/v1` (plus `/api` alias),
WebSocket `/ws` (canonical `/api/v1/ws`), optional static serving of `../web`.
Open demo mode is on by default: requests without an `Authorization` header act
as demo user Mira (`usr_mira`); demo password for all seeded accounts is
`demo1234`.

Environment:

| Variable | Default | Meaning |
| --- | --- | --- |
| `ORBIT_HOST` | `127.0.0.1` | bind address |
| `ORBIT_PORT` / `PORT` | `8090` | bind port |
| `ORBIT_REQUIRE_AUTH` | off | `1/true` requires Bearer token on content endpoints |
| `ORBIT_WEB_DIR` | `<crate>/../web` | static showcase dir; empty string disables |

## Slow-network smoke check

```sh
cargo run                         # terminal 1
./scripts/curl-perf.sh            # terminal 2 (BASE=http://127.0.0.1:8090)
```

It verifies gzip/brotli/deflate negotiation, stable ETag, `If-None-Match` → 304,
`Cache-Control`, compact payload budgets, static immutable caching + 304 and
CORS preflight. The same behaviour is covered by `cargo test`.

## API cheat sheet (base `/api/v1`)

All JSON is compact. Errors are `{ "error": { "code", "message", "retryable" } }`.
List endpoints accept `?limit=&cursor=` and return `{ "items": [...], "nextCursor": ... }`.
`limit` defaults to 10–20 (40 for messages, 20 for threads) and is capped at 100.

### Auth, profile, contacts

```sh
curl -s localhost:8090/api/v1/health
curl -s localhost:8090/api/v1/auth/demo-users
TOKEN=$(curl -s -X POST localhost:8090/api/v1/auth/login \
  -H 'content-type: application/json' \
  -d '{"identifier":"mira","password":"demo1234"}' | jq -r .accessToken)
curl -s localhost:8090/api/v1/me -H "Authorization: Bearer $TOKEN"
curl -s localhost:8090/api/v1/contacts
curl -s localhost:8090/api/v1/me/qr
curl -s localhost:8090/api/v1/users/tomas/qr
```

`POST /auth/register {name,handle,email,password}`, `POST /auth/login`,
`POST /auth/refresh {refreshToken}`, `POST /auth/logout`, `POST /auth/ws-ticket`,
`GET/PATCH /me`, `GET /users`, `GET /users/{handle}`, `POST|DELETE /users/{handle}/follow`,
`GET /contacts`, `GET /contacts/{handle}`, `GET /me/qr`, `GET /users/{handle}/qr`,
`GET /media/qr/{handle}.svg`, `GET/PATCH /settings` (and `/me/settings`).

### Chats & messages

```sh
curl -s 'localhost:8090/api/v1/chats?filter=unread'
curl -s 'localhost:8090/api/v1/chats/chat_mira_tomas/messages?limit=10'
curl -s -X POST localhost:8090/api/v1/chats/chat_mira_tomas/messages \
  -H 'content-type: application/json' \
  -d '{"clientId":"c-1","kind":"text","body":"Hello @tomas"}'
curl -s -X POST localhost:8090/api/v1/chats/chat_mira_tomas/typing \
  -H 'content-type: application/json' -d '{"isTyping":true}'
curl -s -X PUT localhost:8090/api/v1/messages/msg_rt_01/reactions \
  -H 'content-type: application/json' -d '{"emoji":"🔥"}'
curl -s -X PATCH localhost:8090/api/v1/chats/chat_mira_tomas \
  -H 'content-type: application/json' -d '{"disappearingTtlSeconds":3600}'
```

`GET /chats?filter=all|unread|groups|archived&q=`, `GET /chats/{id}`,
`PATCH /chats/{id} {pinned,muted,archived,unread,disappearingTtlSeconds}`,
`POST /chats {kind,memberIds,title?}`, `GET/POST /chats/{id}/messages`
(idempotent on `clientId`; kinds `text|image|album|reel|video|voice|poll|story_reply|location|contact|file`;
optional `replyTo`, `threadRootId`, `mediaIds`, `poll`, `location`, `contact`, `storyId`),
`PATCH/DELETE /messages/{id}` (`?for=me|all`), `PUT /messages/{id}/reactions`,
`POST /messages/{id}/forward {chatId,clientId?}`, `POST /messages/{id}/pin`,
`POST /messages/{id}/save`, `GET /saved/messages`, `GET /mentions`,
`POST /chats/{id}/read {upTo?}`, `POST /chats/{id}/typing`.

### Channels & threads

```sh
curl -s 'localhost:8090/api/v1/channels?joined=true'
curl -s -X POST localhost:8090/api/v1/channels \
  -H 'content-type: application/json' -d '{"name":"rust","topic":"Backend","memberIds":["tomas"]}'
curl -s localhost:8090/api/v1/channels/chan_design/messages
curl -s localhost:8090/api/v1/channels/chan_design/pins
curl -s localhost:8090/api/v1/messages/ch_design_1/thread
curl -s -X POST localhost:8090/api/v1/messages/ch_design_1/replies \
  -H 'content-type: application/json' -d '{"body":"Reply in thread"}'
curl -s 'localhost:8090/api/v1/mentions?unreadOnly=true'
```

`GET/POST /channels`, `GET/PATCH /channels/{id}`, `POST /channels/{id}/join|leave`,
`GET/POST /channels/{id}/messages`, `POST /channels/{id}/read|typing`,
`GET /channels/{id}/pins`, `POST /channels/{id}/location`,
`GET /messages/{id}/thread?limit=&cursor=`, `POST /messages/{id}/replies`,
`GET /saved/messages`, `GET /mentions?limit=&cursor=&channelId=&unreadOnly=`.

### Feed, stories, reels, search, saved

```sh
curl -s 'localhost:8090/api/v1/feed?tab=for_you&limit=5'
curl -s -X POST localhost:8090/api/v1/posts/post_1/like
curl -s -X POST localhost:8090/api/v1/posts/post_1/share
curl -s localhost:8090/api/v1/posts/post_1/comments
curl -s localhost:8090/api/v1/stories
curl -s -X POST localhost:8090/api/v1/stories/story_usr_anna/seen \
  -H 'content-type: application/json' -d '{"itemId":"story_item_anna_1"}'
curl -s 'localhost:8090/api/v1/reels?limit=2'
curl -s 'localhost:8090/api/v1/search?q=design&types=people,channels,messages'
curl -s 'localhost:8090/api/v1/saved?type=posts'
```

`GET /feed`, `GET/POST /posts`, `GET /posts/{id}`, `POST /posts/{id}/like|save|share`,
`GET/POST /posts/{id}/comments`, `GET/POST /stories`, `POST /stories/{id}/seen`,
`GET/POST /reels`, `GET /reels/{id}`, `POST /reels/{id}/like|save|share`,
`GET/POST /reels/{id}/comments`, `GET /saved?type=posts|reels`, `GET /saved/messages`,
`GET /search?q=&types=people,chats,channels,posts,reels,messages&limit=`.

### Polls

```sh
curl -s localhost:8090/api/v1/polls
curl -s -X POST localhost:8090/api/v1/polls \
  -H 'content-type: application/json' \
  -d '{"chatId":"chat_mira_tomas","question":"Coffee or tea?","options":["Coffee","Tea"]}'
curl -s -X POST localhost:8090/api/v1/polls/poll_books/votes \
  -H 'content-type: application/json' -d '{"optionIds":["opt_books_glass"]}'
curl -s -X POST localhost:8090/api/v1/polls/poll_books/close
```

`GET/POST /polls`, `GET /polls/{id}`, `POST /polls/{id}/votes`,
`POST /polls/{id}/close` (creator only, idempotent). Polls respect
`capabilities.poll` (the seeded `chat_klub` rejects poll creation).

### Media, voice waveform, gallery

```sh
curl -s localhost:8090/api/v1/media/gallery?limit=12
curl -s localhost:8090/api/v1/media/media_chat_voice_1/meta   # durMs + 28-bar waveform
curl -s -F durMs=2500 -F waveform=10,40,80,60 -F file=@note.wav localhost:8090/api/v1/media
```

`GET /media?kind=`, `POST /media` (multipart `file`, optional `durMs`, `waveform`;
images get a 512px JPEG thumbnail; audio gets duration + waveform metadata),
`GET /media/gallery?kind=&chatId=&limit=&cursor=`, `GET /media/{id}`,
`GET /media/{id}/meta`, `GET /media/{id}/thumb`, `GET /media/avatar/{file}`,
`GET /media/cover/{file}`.

### Locations

```sh
curl -s -X POST localhost:8090/api/v1/chats/chat_mira_tomas/location \
  -H 'content-type: application/json' \
  -d '{"lat":49.2,"lng":16.6,"label":"Café","live":false}'
# live share with durationMinutes (default 30, clamped 1..480)
curl -s -X POST localhost:8090/api/v1/chats/chat_mira_tomas/location \
  -H 'content-type: application/json' \
  -d '{"lat":49.2,"lng":16.6,"label":"On the move","live":true,"durationMinutes":15}'
curl -s -X PATCH localhost:8090/api/v1/locations/<sharingId> \
  -H 'content-type: application/json' -d '{"lat":49.21,"lng":16.61}'
curl -s -X POST localhost:8090/api/v1/locations/<sharingId>/stop
```

`POST /chats/{id}/location` (also `/channels/{id}/location`),
`GET/PATCH /locations/{id}`, `POST /locations/{id}/stop`. Static shares have
`live=false, active=false`; live shares expire and report `active=false`.

### Calls & settings

```sh
curl -s localhost:8090/api/v1/calls
curl -s -X POST localhost:8090/api/v1/calls \
  -H 'content-type: application/json' -d '{"chatId":"chat_mira_petra"}'
curl -s localhost:8090/api/v1/calls/ice
curl -s -X PATCH localhost:8090/api/v1/settings \
  -H 'content-type: application/json' -d '{"theme":"dark","bubbleDensity":"compact"}'
```

`GET/POST /calls`, `GET /calls/ice`, `GET /calls/{id}`, `POST /calls/{id}/end`
(requires `capabilities.call`), `GET/PATCH /settings` or `/me/settings`.

## Realtime

WebSocket: `ws://localhost:8090/api/v1/ws` (alias `/ws`), SSE fallback
`GET /api/v1/events`, replay truth `GET /api/v1/sync?since=<seq>`.

```sh
# Open demo mode can identify with ?userId=<handle|id>; production uses ws-ticket.
node -e '
const ws = new WebSocket("ws://localhost:8090/ws?userId=usr_tomas&since=0");
ws.onopen = () => ws.send(JSON.stringify({type:"typing",chatId:"chat_mira_tomas",isTyping:true}));
ws.onmessage = e => console.log(e.data);
'
# REST typing/send publish the same events:
curl -s -X POST localhost:8090/api/v1/chats/chat_mira_tomas/typing \
  -H 'content-type: application/json' -d '{"isTyping":true}'
```

Auth order: `?ticket=` (from `POST /auth/ws-ticket`), `?token=`/Bearer,
`?userId=` (open demo mode only), default demo user. Client frames:
`{"type":"typing","chatId":...,"isTyping":true|false}` and `{"type":"ping"}` →
`{"type":"pong","timestamp":...}`. Envelopes are
`{seq, type, ts, chatId?, data}` with `message.new|updated|deleted`,
`reaction.updated`, `receipt.read`, `typing`, `poll.updated`, `presence`,
`call.incoming|call.state`, `location.updated`, `story.seen`, `sync.required`.
Reconnect with `?since=<lastSeq>` (or `Last-Event-ID` on SSE).

## Tests & checks

```sh
cargo fmt --all -- --check
cargo test
cargo clippy --all-targets -- -D warnings
```

- 3 unit tests: ETag/If-None-Match + fixture shape.
- 9 REST integration tests covering routes, auth, feed/stories/reels/media,
  chats/messages/typing/polls/pagination/channels/threads/search, locations/
  contacts/QR/calls/settings, gzip+brotli+deflate compression, ETag/304,
  Cache-Control, static immutable caching + SPA fallback and CORS.
- 1 real WebSocket integration test covering typing + message broadcasts,
  ping/pong, membership privacy, ws-ticket and `/sync`.

## Caveats

- Showcase-only: one process, in-memory store reset on restart; no SQLite /
  Postgres persistence (the contract is ready to swap `Store` for `sqlx`).
- Demo auth uses a deterministic SHA-256 password hash and in-memory opaque
  tokens — not production credentials. `ORBIT_REQUIRE_AUTH=1` hardens access.
- Mock media: seeded assets are generated local SVGs, QR is an illustrative
  deterministic matrix (not error-corrected), there is no real WebRTC transport
  (calls are state-machine placeholders + `/calls/ice`).
- axum 0.8's WebSocket upgrade does not negotiate permessage-deflate, so WS
  JSON hint frames are uncompressed; REST pages/media are compressed and cached.
- Uploaded media lives in memory (`10 MiB` per file cap) and resets on restart.
