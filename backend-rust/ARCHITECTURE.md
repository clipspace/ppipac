# Orbit backend architecture (`orbit-server`)

Standalone Rust + Axum service for the Orbit "Soft Signal" showcase. No
database, no external services, no frontend framework coupling: one process
holds an in-memory store seeded on boot, serves `/api/v1` REST, a WebSocket /
SSE realtime bus and optionally the static `../web` showcase.

## Runtime stack

- **axum 0.8** (HTTP, routing, `ws`, `multipart`) on **tokio**
- **serde / serde_json** compact JSON contract types
- **tower-http 0.6** — `CompressionLayer` (gzip, brotli, deflate), `CorsLayer`,
  `ServeDir`/`ServeFile`, `TimeoutLayer`, `TraceLayer`, `DefaultBodyLimit`
- **chrono** timestamps, **uuid** ids, **sha2** demo password hashing + ETags,
  **image** 512px JPEG upload thumbnails
- **tracing** structured logs

All dependencies are permissively licensed (MIT / Apache-2.0 / BSD-3-Clause).
`Cargo.lock` is committed for reproducible builds.

## Module map (`src/`)

| Module | Responsibility |
| --- | --- |
| `routes.rs` | Canonical route table, `/api/v1` + `/api` nests, static fallback, middleware stack |
| `state.rs` | `AppState`: `Arc<RwLock<Store>>`, broadcast event bus, bounded replay log, presence counters, auth resolution |
| `store.rs` | `Store` data + mutation helpers: users, sessions, chats, channels, messages, polls, locations, media, calls, settings, unread/mention counters, view builders |
| `fixtures.rs` | Single seeded showcase dataset: 8 users, 6 chats, 4 channels, 8 story groups, 6 posts, 5 reels, 6 call logs, 12-vote poll, media/waveform fixtures, TTL + location fixtures |
| `error.rs` | Uniform `{error:{code,message,retryable}}` envelope, `ApiJson` extractor (128 KiB cap, JSON content-type check) |
| `cache.rs` | ETag hashing, `If-None-Match` comparison, `Cache-Control` policy middleware |
| `config.rs` | Env config (`ORBIT_HOST`, `ORBIT_PORT`/`PORT`, `ORBIT_REQUIRE_AUTH`, `ORBIT_WEB_DIR`) and limits |
| `auth.rs` | `Actor` (Bearer or demo fallback) / `StrictActor` extractors + re-exported auth handlers |
| `handlers/auth.rs` | register, login, refresh token rotation, logout, ws-ticket, demo-users |
| `users.rs` | Contacts directory, vCard-like `ContactCard`, QR payload/URL + SVG image |
| `settings.rs` | Per-user settings read/patch (re-exported from profile handlers) |
| `handlers/profile.rs` | `/me`, profile patch, user lookup, follow/unfollow, settings implementation |
| `chats.rs` | Re-export of chat + conversation message handlers |
| `handlers/chats.rs` | Chat list/create/patch, message send/edit/delete/react/read, shared by chats & channels |
| `messages.rs` | Forward, pin, save, saved messages, channel pins, mentions inbox |
| `threads.rs` | Thread root + cursor-paginated replies, `POST /messages/{id}/replies` |
| `typing.rs` | Typing body parsing, 5s TTL, REST/WS envelope publishing |
| `channels.rs` | Channel list/create/get/patch, join/leave, unread/mention counters |
| `feed.rs`, `handlers/feed.rs` | Feed/posts/comments/likes/saves/shares; saved posts/reels |
| `stories.rs`, `reels.rs` | Story and reel endpoints re-exported from feed handlers |
| `polls.rs`, `handlers/polls.rs` | Poll list/create/get/vote/early close + capability gate |
| `media.rs`, `handlers/media.rs` | SVG avatars/covers/QR, waveform generation, gallery, multipart upload + thumbnails, byte serving |
| `location.rs` | Static + live location share, move, stop, expiry/active view |
| `calls.rs`, `handlers/calls.rs` | Mock call log, call create/get/end, STUN/TURN placeholder |
| `search.rs` | `GET /search?q=&types=` across people, chats, channels, posts, reels, messages |
| `ws.rs`, `handlers/ws.rs` | `/ws` WebSocket (ticket/token/demo identity, replay `?since=`, typing frames), `/events` SSE fallback, `/sync` |
| `models.rs` | Contract structs/enums matching the Orbit JSON shapes |

`handlers/health.rs` exposes the health payload.

## State, locking and realtime

- One `RwLock<Store>` behind `Arc`. Handlers take a short read/write guard,
  build owned response structs and drop the guard before publishing events.
- `Store` is seeded once in `AppState::new`; restarts reset state. No DB.
- Every mutation emits a `RealtimeEvent {seq, type, ts, chatId?, data}`:
  `message.new|updated|deleted`, `reaction.updated`, `receipt.read`,
  `typing`, `poll.updated`, `presence`, `call.incoming|call.state`,
  `location.updated`, `story.seen`.
- Events go to a `tokio::sync::broadcast` channel (live WS/SSE subscribers) and
  a bounded replay deque (1000 events) for `?since=` resume and `/sync`.
  Replay and live delivery filter by conversation membership.
- WebSocket `/ws` (alias `/api/v1/ws`) authenticates via short-lived
  `POST /auth/ws-ticket`, Bearer token, `?token=`, or `?userId=` in open demo
  mode. Clients can send `{"type":"typing","chatId":...,"isTyping":...}` and
  `{"type":"ping"}`. REST `POST /chats|channels/{id}/typing` publishes the
  same `typing` envelope (expires after 5s).
- Idempotent message sends: `(chatId, senderId, clientId)` returns the stored
  message without re-broadcasting. Same for forwarding and thread replies.

## Auth model

- Demo showcase mode (`ORBIT_REQUIRE_AUTH` unset): content endpoints fall back
  to `usr_mira` when no `Authorization` header is sent; a present header is
  strictly validated. `StrictActor` endpoints (`/auth/logout`,
  `/auth/ws-ticket`) always need a real access token.
- Demo accounts share password `demo1234` (published by `/auth/demo-users`).
  Passwords use a deterministic SHA-256 showcase hash — **not** production
  credential storage. Tokens are opaque random strings held in memory:
  access 15 minutes, refresh 30 days (single-use rotation), logout revokes.

## Slow-network / lightweight design

- **Compression**: tower-http `CompressionLayer` with gzip, brotli and deflate
  negotiated from `Accept-Encoding`; adds `Vary: Accept-Encoding`.
- **Caching**: `cache_middleware` runs inside compression, hashes the canonical
  uncompressed body into a strong quoted ETag, honours `If-None-Match` (weak
  comparison, lists, `*`) with `304 Not Modified`, and sets:
  - API JSON: `Cache-Control: private, max-age=0, must-revalidate`
  - media/avatar/QR responses: `public, max-age=...` (immutable for QR/static)
  - static HTML: `no-cache`; static assets: `public, max-age=31536000, immutable`
  - SSE (`/events`) is never buffered by the cache middleware.
- **Compact JSON / small pages**: `serde_json` compact serialization, optional
  `None`/empty fields omitted, per-section list limits default 10–20 (40 for
  messages, 20 threads), global cap 100 via `normalize_limit`, opaque/keyset
  cursors `{items, nextCursor}` with `limit` validation.
- **Limits**: `ApiJson` enforces `128 KiB` JSON bodies (`413` envelope),
  multipart upload cap 10 MiB, global `DefaultBodyLimit` 10 MiB + 64 KiB,
  60s request timeout (`TimeoutLayer` -> 408), server parse limits keep memory
  predictable.
- **Static**: optional `../web` (`ORBIT_WEB_DIR`) served by `ServeDir` with
  `ServeFile(index.html)` SPA fallback; immutable asset caching + ETag/304.
- **CORS**: permissive origin for the showcase frontend with explicit
  methods and wildcard headers, `ETag`/headers exposed.
- **WebSocket**: JSON envelopes only, replay log bounded, per-chat membership
  filtering. Permessage-deflate is not negotiated by axum 0.8's WS upgrade
  (events are tiny JSON hints; REST pages carry the compressed bulk).

## Request pipeline (outer → inner)

`TraceLayer` → `CorsLayer` → `TimeoutLayer` → `CompressionLayer` →
`cache_middleware` → `DefaultBodyLimit` → routes / static fallback.

Compression sits outside caching so ETags hash the uncompressed
representation and stay identical across encodings; 304s skip compression.

## Contract & fixtures

`fixtures.rs` is the single seeded source: one DM with text, reply, reaction,
album, reel card, voice note with 28-bar waveform + duration, open 4-option
poll with 12 votes, edited + deleted messages; 6 chats (3 unread, 1 pinned,
1 muted, 1 group with `poll=false`), 1 chat with `call=false` and 24h
disappearing TTL, one read disappearing-DM with static location, one live
location share; 4 channels (`design`, `general`, `reading-club`, public
`launch` Mira has not joined); 8 story groups; 6 posts; 5 reels; 6 call logs
(1 missed). Server-side unread/mention counts are computed from read markers.

## Testing

- Unit: `cache.rs` ETag/If-None-Match, `fixtures.rs` fixture shape.
- Integration (`tests/rest.rs`): health/errors/limits/auth, feed/stories/reels/
  media upload/gallery/waveform, chat cursor pagination/idempotency/edit/
  delete/forward/reaction/pin/save/TTL, polls vote/close/capability, channels/
  threads/replies/mentions/pins/search, locations/contacts/QR/calls/settings,
  gzip/brotli/deflate, ETag/304, Cache-Control, static immutable + SPA, CORS.
- Realtime (`tests/ws.rs`): real WebSocket server, typing WS frame, REST typing
  broadcast, `message.new` broadcast, membership privacy, ping/pong, ws-ticket,
  `/sync`.
- `cargo fmt --all -- --check`, `cargo clippy --all-targets -- -D warnings`,
  `cargo test`, `scripts/curl-perf.sh` against a running server.
