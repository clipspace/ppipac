# @ppipac/bridge-meta

Standalone sidecar that owns the Meta connections for ppipac:

- Facebook Messenger Pages (official Graph API)
- Instagram Messaging for professional accounts linked to a Facebook Page
  (official Graph API)
- Instagram DMs for a person's own account (private mobile API, `mode: "user"`)

It speaks the beta internal protocol from `docs/BETA-CONTRACT.md` over loopback
HTTP and is never exposed to browsers. Meta reaches only the `/webhook` route
through a reverse proxy; user-mode accounts do not use webhooks at all.

- Runtime: Node.js 20.19, TypeScript strict, Fastify 5
- Default port: `3102` (`BRIDGE_META_URL`)
- Auth: every `/accounts/*` route requires `x-bridge-token: $BRIDGE_TOKEN`
- Webhooks: `X-Hub-Signature-256` HMAC over the exact raw body, verified before
  JSON parsing
- Mock mode: `MOCK_BRIDGES=1` uses in-process adapters and makes no Meta calls

---

## What is covered

| Area | Facebook Messenger Pages | Instagram professional accounts |
| --- | --- | --- |
| Start/stop/status/logout | yes | yes |
| Receive text | yes | yes |
| Receive media/attachments | yes, archived immediately | yes, archived immediately |
| Receive reactions | yes | yes |
| Receive read receipts | yes | yes |
| Receive delivery receipts | yes | yes |
| Receive typing | not delivered by Meta; defensive mapping only | same |
| Send text | yes | yes |
| Send media/audio | yes (attachment upload) | yes where the API version permits |
| Send reactions | named Messenger reactions only | emoji where the API permits |
| Send quick replies | yes | yes |
| Send templates | yes (generic/button/list/etc.) | no (Messenger-only) |
| Sender actions | `typing_on`, `typing_off`, `mark_seen`, `react` | same |
| Replies to a message | partial (`reply_to.mid`, API-version dependent) | partial |
| Delete/unsend | partial; only where Meta accepts it | partial |
| Edit messages | no | no |
| Threads | no | no |
| Native polls | no | no |
| Local ppipac polls | yes | yes |
| Presence | no | no |
| Stickers | no | no |
| Mentions | no | no |

Capabilities advertised to the server: `text`, `media`, `attachments`,
`reactions`, `replies`, `read_receipts`, `typing`, `deletes` (partial),
`voice` (as audio attachments), `local_polls`. Explicitly false:
`threads`, `edits`, `native_polls`, `presence`, `stickers`, `mentions`,
`private_reply`.

---

## Meta app setup

### 1. Create the app

1. Open <https://developers.facebook.com/apps> and create a **Business** app.
2. Add the **Messenger** product.
3. Add the **Instagram** product if you need Instagram Messaging.
4. Note the **App ID** and **App secret** from *App settings → Basic*.

### 2. Facebook Page

1. Connect the Page in *Messenger → Settings*.
2. Generate a **Page access token** for the Page (or use a System User token
   with the Page assigned).
3. Note the **Page ID**.
4. The bridge verifies the token against `GET /{page-id}?fields=id,name` at
   start, so a token without access to that Page fails with status `error`.

### 3. Instagram professional account

1. Convert the Instagram account to a **professional** account.
2. Link it to the Facebook Page in the Instagram app or Meta Business Suite.
3. Add the Instagram product and connect the Page.
4. Get the **Instagram professional account ID** (`ig_user_id`). If omitted,
   the bridge resolves it from the Page with
   `GET /{page-id}?fields=instagram_business_account{id,username,name}`.
5. Use a token that has `instagram_manage_messages` access.

> **This section is the professional/Graph path only.** Personal Instagram DMs
> are not available through the official API, so they use
> `mode: "user"` instead (see below). The two paths coexist: Graph accounts
> receive webhooks, user sessions poll.

### 3b. Personal Instagram (user session)

No Meta app is needed. Store `{"mode":"user","username":"…","password":"…"}` as
the account credentials and either start the account (the bridge signs in) or
call `login/start` to handle 2FA interactively. Capabilities differ from the
Graph path:

| Feature | User session |
| --- | --- |
| Text, photos, videos, voice notes | yes |
| Delete for everyone | yes |
| Read receipts | yes |
| Reactions, edits, typing, polls, threads | no |
| Realtime | no — inbox polled every 5 s |
| Ban risk | the private API is unofficial and can trigger a checkpoint |

`INSTAGRAM_POLL_INTERVAL_MS` (2 000–60 000, default 5 000) controls latency and
request volume.

### 4. Webhook

Expose exactly one public route:

```text
https://your-domain.example/webhook  ->  bridge-meta:3102 /webhook
```

Do **not** publish the bridge port itself. Put the bridge on loopback (or a
private container network) and reverse-proxy only `/webhook`:

```caddyfile
handle /webhook* {
    reverse_proxy 127.0.0.1:3102
}
```

In the Meta app dashboard:

- Callback URL: `https://your-domain.example/webhook`
- Verify token: the same value stored in the account credentials
  (`verify_token`)
- Subscribe to these Page fields:
  `messages`, `messaging_postbacks`, `message_reactions`, `message_reads`,
  `message_deliveries`, `message_echoes`
- Subscribe to these Instagram fields:
  `messages`, `messaging_postbacks`, `message_reactions`, `message_reads`

The GET verification endpoint checks `hub.mode=subscribe`, compares
`hub.verify_token` in constant time, and returns `hub.challenge` as plain text.
The POST endpoint verifies `X-Hub-Signature-256` over the raw body before JSON
parsing and rejects missing/malformed/tampered signatures with `401`.

### 5. Permissions and app review

Request these permissions for the relevant flows:

Facebook Messenger:

- `pages_show_list`
- `pages_read_engagement`
- `pages_manage_metadata`
- `pages_messaging`
- `business_management`

Instagram Messaging:

- `instagram_basic`
- `instagram_manage_messages`
- `pages_show_list`
- `pages_manage_metadata`
- `pages_messaging`
- `business_management`

Production requires **Advanced Access** and **App Review** for the messaging
permissions, plus Business Verification. In Development Mode only app admins,
developers, and testers can message the Page/IG account. Instagram Messaging
also requires the professional-account link above.

---

## Credentials

The server passes credentials in plaintext over loopback at start. The bridge
keeps them only in memory and never logs or writes them.

Facebook Messenger:

```json
{
  "app_id": "1234567890",
  "app_secret": "…",
  "verify_token": "…",
  "page_id": "111222333444555",
  "page_access_token": "EAAG…",
  "display_name": "Support Page",
  "resolve_profiles": true
}
```

Instagram professional account (`mode: "bot"`, the default):

```json
{
  "mode": "bot",
  "app_id": "1234567890",
  "app_secret": "…",
  "verify_token": "…",
  "page_id": "111222333444555",
  "ig_user_id": "17841400000000000",
  "access_token": "EAAG…",
  "display_name": "Support Instagram",
  "resolve_profiles": true
}
```

Instagram user session (`mode: "user"`, like signing in on a phone):

```json
{
  "mode": "user",
  "username": "yourhandle",
  "password": "…",
  "session": "{\"cookies\":[…]}"
}
```

`session` is the `ig.state.serialize()` blob. It is absent until the first
interactive sign-in (`POST /accounts/:id/login/start|verify`), which uses the
password and returns a new serialized session for the server to store. A
normal start only deserializes that session: the bridge deliberately does not
sign in with the password behind your back, because it could not persist the
result and every lock/unlock would look like a new device to Instagram. The
password stays in the server vault so the sign-in step can be repeated when the
session expires. User mode never uses Graph tokens, `verify_token` or webhooks:
incoming DMs are polled from the direct inbox (`INSTAGRAM_POLL_INTERVAL_MS`,
default 5 s).

Optional fields:

- `graph_api_version` — default `v23.0`
- `graph_base_url` — must be in `GRAPH_API_ALLOWED_ORIGINS`
- `user_id` — ppipac user UUID; a top-level `user_id` on `/start` wins
- `display_name` — human label for status
- `resolve_profiles` — fetch names/avatars from Graph (default true)

If `META_APP_SECRET` is set on the bridge, `app_secret` may be omitted from
individual accounts and the instance secret is used. This is the preferred
single-app deployment. For strict tenant isolation, give each tenant its own
Meta app and therefore its own app secret.

---

## Start / protocol

```http
POST /accounts/:accountId/start
x-bridge-token: $BRIDGE_TOKEN
content-type: application/json

{
  "source": "facebook",
  "user_id": "2f1c…",
  "event_url": "http://127.0.0.1:8080/internal/bridge/events",
  "internal_base_url": "http://127.0.0.1:8080",
  "credentials": { "...": "..." }
}
```

Both URLs **must match an exact allowed origin** (`scheme://host:port`) from
`BRIDGE_ALLOWED_ORIGINS`. This prevents a bridge caller from redirecting the
bearer token or message events to an arbitrary host.

Routes:

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Open liveness probe |
| GET | `/sources` | Static source metadata/capabilities (no secrets) |
| GET | `/webhook` | Meta verification challenge |
| POST | `/webhook` | Signed Meta webhook ingress |
| POST | `/accounts/:accountId/start` | Start/resume a Meta account |
| POST | `/accounts/:accountId/stop` | Stop, keep credentials on server |
| GET | `/accounts/:accountId/status` | Connection status/capabilities |
| POST | `/accounts/:accountId/send` | Text, media, poll card, template |
| POST | `/accounts/:accountId/edit` | Always `unsupported_capability` |
| POST | `/accounts/:accountId/delete` | Partial unsend |
| POST | `/accounts/:accountId/read` | `mark_seen` sender action |
| POST | `/accounts/:accountId/typing` | `typing_on` / `typing_off` |
| POST | `/accounts/:accountId/react` | Add/remove reaction |
| POST | `/accounts/:accountId/vote` | Local poll no-op (`synced_to_meta:false`) |
| POST | `/accounts/:accountId/poll/close` | Close the local bridge poll |
| GET | `/accounts/:accountId/directory/search` | Search cached direct peers/contacts |
| POST | `/accounts/:accountId/chats/direct` | Resolve or create a direct chat |
| POST | `/accounts/:accountId/login/start` | Start an Instagram user sign-in |
| POST | `/accounts/:accountId/login/verify` | Submit a 2FA code or checkpoint code |
| POST | `/accounts/:accountId/logout` | Stop and drop in-memory credentials |
| GET | `/accounts/:accountId/instagram/stories` | Read-only followed-user story tray (or one user with `?user_pk=<numeric>`) |

### Instagram browsing and stories

Read-only Instagram browse routes (`/instagram/feed`, `/instagram/reels`,
`/instagram/media`, `/instagram/stories`) require a personal Instagram user
session; Facebook and Graph `mode: "bot"` accounts answer `409
unsupported_capability`. They never call `media.seen` or mark stories as seen.

Media actions (`/instagram/media/like`, `/save`, `/comments`, `/seen`) also need
a personal session; other accounts answer `501 unsupported_source`:

- `GET /instagram/media/comments?media_id=&cursor=` returns
  `{ items, next_cursor, comment_count }`; `GET
  /instagram/media/comments/replies?media_id=&comment_id=&cursor=` returns
  `{ items, next_cursor }`. Cursors are opaque.
- `POST /instagram/media/comments` `{ media_id, text, reply_to_comment_id? }`
  publishes one comment and is never retried.
- `POST /instagram/media/seen` `{ media_ids }` (1 to 50) reports watched reels.
  A refusal never changes the session state. The upstream endpoint has not been
  checked against a live account.

`GET /accounts/:accountId/instagram/stories` fetches the private
`POST /api/v1/feed/reels_tray/` tray and returns:

```json
{
  "status": "ok",
  "tray": [
    {
      "user": { "pk": "77", "username": "erin", "full_name": "Erin E", "avatar_url": "https://…" },
      "latest_taken_at": 1700002000,
      "expiring_at": 1700088400,
      "media_count": 1,
      "seen_count": 0,
      "items": [
        {
          "id": "6001_77",
          "pk": "6001",
          "media_type": "video",
          "url": "https://…/clip.mp4",
          "thumbnail_url": "https://…/thumb.jpg",
          "width": 1080,
          "height": 1920,
          "duration_ms": 3400,
          "taken_at": 1700002000,
          "expiring_at": 1700088400,
          "has_audio": true
        }
      ]
    }
  ],
  "fetched_at": "2026-12-23T20:00:00.000Z"
}
```

Tray order follows Instagram's ranking; duplicate user pks are merged. Entries
whose `items` were omitted get a bounded per-user fallback
(`GET /api/v1/feed/user/<pk>/story/`, max 12 users, concurrency 2, 5 s
timeout); entries with no usable items are dropped. Media URLs must be
`https://`. Story CDN URLs and the tray are short-lived and expire.

`?user_pk=<numeric>` fetches one user's active story reel and returns
`{ "status": "ok", "reel": <same shape as a tray item>, "fetched_at": "…" }`,
or `404 not_found` when there is no active story; a malformed `user_pk` is
`400 bad_request`. Errors map like the other browse routes: expired session
`401 unauthorized`, rate limit `429 bridge_unavailable`, other failures
`502 bridge_unavailable` (`Instagram stories are unavailable right now.`).

### Directory and direct chats

Only Instagram user sessions implement directory search today; Graph sources
return `contacts: []` and `501 unsupported_source` for `/chats/direct`.
`DirectoryContact.remote_id` is the peer pk. When `existing_chat` is true and
the thread id is known, `thread_id` carries the real Instagram thread id;
otherwise call `POST /chats/direct` to obtain the canonical `chat.remote_id`
for sending. `POST /chats/direct` requires one of `remote_id`, `user_id`,
`username`, or `phone`; `phone` cannot be combined with the other three
identifiers (`400 invalid_request`), while `title` may accompany any of them.

The `login/*` routes take `{ "source": "instagram", "credentials": {…} }` and
reply with `{ "state": "code_sent" | "connected" | "code_invalid" | "error",
"detail": "…" }`. On `connected` the body also carries a replacement
`credentials` blob with the serialized session. They return `409
login_not_supported` for Facebook, or for Instagram `bot` accounts.

Errors use `{ "error": { "code": "…", "message": "…" } }`. New code:
`unsupported_capability` (`409`). All account routes fail closed when
`BRIDGE_TOKEN` is empty.

---

## Events

Events are posted to the configured `event_url`:

```json
{
  "type": "message",
  "user_id": "2f1c…",
  "account_id": "9a3e…",
  "source": "facebook",
  "event_id": "meta:…",
  "timestamp": "2026-12-03T18:00:00.000Z",
  "data": { "...": "..." }
}
```

Emitted: `connection`, `message`, `message_delete`, `reaction`, `receipt`,
`typing`, `poll_update`. `event_id` is deterministic for webhook deduplication;
the server must deduplicate it.

`poll_update` data (the server should apply votes to its stored poll):

```json
{
  "chat_remote_id": "psid…",
  "message_remote_id": "mid…",
  "poll": {
    "id": "local-…",
    "question": "Lunch?",
    "options": [{ "id": "opt-1", "text": "Pizza" }],
    "multiple": false,
    "anonymous": false,
    "expires_at": null,
    "closed": false,
    "native": false,
    "votes": [{ "option_id": "opt-1", "voter_id": "psid…", "at": "…" }],
    "totals": [{ "option_id": "opt-1", "count": 1 }]
  }
}
```

Incoming media is downloaded immediately and uploaded to
`POST /internal/users/:userId/media`; outgoing media is fetched from
`GET /internal/users/:userId/media/:id` and uploaded to Meta's attachment API.
Media downloads are restricted to Meta CDN host suffixes and a byte cap.

---

## Local ppipac polls

Meta has **no native DM poll API** for Messenger or Instagram. The bridge
advertises `native_polls: false` and `local_polls: true` and never sends a vote
to Meta.

Sending `{ "poll": { ... } }` posts a readable card:

```text
📊 ppipac local poll
Lunch?

1. Pizza
2. Sushi

Reply to this message with a number to vote (e.g. 1, or 1,2 for multiple).
React with 1️⃣ 2️⃣ … to vote.

Votes are recorded by ppipac. This is a local poll, not a native
Facebook/Instagram poll; votes are never synced to Meta.
```

The card also carries quick replies (`ppipac-poll:<poll-id>:<option-id>`) so
tapping an option records a vote without typing. The bridge parses:

- replies to the poll card (`1`, `1,3`, `option 2`, `A`, or the exact option
  text);
- `/vote 2` style text in the same chat;
- quick-reply payloads;
- keycap/regional-indicator reactions (`1️⃣`, `🇦`) and removes votes on
  unreact.

Votes are kept in an in-memory table in the bridge and emitted as
`poll_update`. The ppipac server remains the durable source of truth. A bridge
restart loses the in-memory table, so votes on old cards cannot be parsed until
the server rehydrates poll state (deferred; see below).

---

## Ephemeral / view-once

The official Messenger/Instagram webhook does not expose disappearing-message
or view-once events. The bridge:

- downloads every incoming attachment **immediately** before Meta CDN URLs
  expire, and uploads it to the server;
- maps `is_ephemeral`, `ephemeral`, `view_once`, and `is_view_once` when a
  payload/API version does provide them, setting `view_once` on the message and
  media row;
- rejects outgoing `view_once` media with `unsupported_capability` instead of
  silently sending a normal message.

Treat incoming disappearing-message support as **best-effort/defensive**, not
an official feature.

---

## Exact API limits and deferred work

- **Instagram personal DMs**: unavailable. Only professional accounts linked to
  a Facebook Page.
- **Native polls**: unavailable for both sources.
- **Edits**: Graph API has no Messenger/Instagram message-edit endpoint.
- **Threads**: Meta DMs are two-party conversations; no thread model.
- **Deletes**: only partial unsend; Meta rejects many message types. Rejections
  surface as `unsupported_capability`.
- **Inbound typing**: Meta does not deliver typing indicators. Outbound
  `typing_on`/`typing_off` is supported; inbound `typing` is normalized only if
  a payload contains it.
- **Read receipts**: `mark_seen` marks the conversation's latest message. The
  bridge maps read/delivery watermarks only to messages it sent since the
  session started; older outgoing messages are not tracked.
- **Replies**: `reply_to.mid` is included where possible, but Meta support
  varies by API version and message type; treat as partial.
- **Reactions**: Messenger accepts a fixed set (`like`, `love`, `smile`,
  `wow`, `sad`, `angry`, `dislike`). Unknown emoji are rejected, not mapped to
  a fake reaction. Instagram uses emoji where the API permits.
- **Attachments**: Meta controls accepted MIME types/sizes. Sticker sends are
  not supported. Instagram file/audio support varies by API version.
- **Templates**: Messenger-only. Instagram returns `unsupported_capability`.
- **Ephemeral/view-once**: not officially exposed; see above.
- **Rate limits**: Graph API rate limits are not queued or retried per account;
  a rejected Graph call surfaces as `bridge_unavailable`/`unsupported`.
- **Webhook timestamp window / replay cache**: the bridge emits deterministic
  event ids and relies on the server for deduplication and timestamp-window
  enforcement. The bridge does not keep a replay cache.
- **Poll persistence**: in-memory only; the server should rehydrate poll cards
  or accept that votes on pre-restart cards are not parsed.
- **Profile names**: optional Graph lookup with a 1-hour cache; failures fall
  back to the page-scoped user id.
- **Media scanning/transcoding**: inbound media is archived byte-for-byte; the
  bridge does not decode or sanitize it. The server must enforce media limits
  and MIME policy.

---

## Security configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `BRIDGE_TOKEN` | empty (fail closed) | Required on every `/accounts/*` request |
| `BRIDGE_ALLOWED_ORIGINS` | `http://127.0.0.1:8080`, `http://localhost:8080`, `http://[::1]:8080`, `http://server:8080` | Exact origins allowed for start `event_url` / `internal_base_url` |
| `GRAPH_API_ALLOWED_ORIGINS` | `https://graph.facebook.com`, `https://graph.instagram.com` | Exact origins allowed for `graph_base_url` |
| `MEDIA_ALLOWED_HOSTS` | `fbsbx.com`, `fbcdn.net`, `cdninstagram.com` | Hostname suffixes allowed for incoming attachment downloads |
| `META_APP_SECRET` | empty | Optional instance-level app secret; avoids per-account secrets |
| `MOCK_BRIDGES` | `0` | Use in-process mock adapters |
| `BRIDGE_META_STATE_DIR` | `.run` | Directory for durable per-account Instagram sync state and locked-session pending files (0600); empty keeps it in memory only |

Additional hardening:

- HMAC is verified over the exact raw bytes **before** Fastify parses JSON.
- A valid signature returns the set of account ids whose app secret matched;
  entries are routed only to those accounts. A signature for tenant A cannot
  authorize an event claiming tenant B's page/IG id.
- The bridge verifies Page/IG ownership with Graph at start.
- Tokens are sent only in the Graph `Authorization` header, never in URLs.
- Logs contain routing metadata and safe error codes only; no tokens,
  credentials, message text, media URLs, or event payloads.
- Bodies are limited to 2 MiB; webhook bodies are capped again during raw
  pre-parse.
- Redirects are rejected on event delivery, internal server calls, Graph calls,
  and media downloads. A redirect cannot bounce the bridge token or media fetch
  to another host.

For strict multi-tenant isolation use a distinct Meta app (and app secret) per
account, or an instance-level `META_APP_SECRET` owned by the instance operator.
Accounts that intentionally share an app secret are in the same trust domain.

---

## Configuration

```sh
BRIDGE_PORT=3102
BRIDGE_BIND_ADDR=127.0.0.1
BRIDGE_TOKEN=change-me
BRIDGE_ALLOWED_ORIGINS=http://127.0.0.1:8080
GRAPH_API_VERSION=v23.0
GRAPH_API_BASE=https://graph.facebook.com
META_APP_SECRET=
MEDIA_ALLOWED_HOSTS=fbsbx.com,fbcdn.net,cdninstagram.com
LOG_LEVEL=info
MOCK_BRIDGES=0
```

Optional tuning: `EVENT_RETRY_ATTEMPTS`, `EVENT_CONCURRENCY`,
`EVENT_QUEUE_LIMIT`, `SERVER_REQUEST_TIMEOUT_MS`, `EVENT_REQUEST_TIMEOUT_MS`,
`GRAPH_REQUEST_TIMEOUT_MS`, `MEDIA_DOWNLOAD_TIMEOUT_MS`, `MAX_MEDIA_BYTES`,
`PROFILE_CACHE_TTL_MS`, `RESOLVE_PROFILES`, `INSTAGRAM_POLL_INTERVAL_MS`
(user-mode inbox poll, default 5 000 ms), `BRIDGE_META_STATE_DIR`
(per-account Instagram sync cursors/reply contexts on disk, default `.run`;
set to empty to keep state in memory only).

---

## Mock mode

```sh
MOCK_BRIDGES=1 BRIDGE_TOKEN=dev-token npm run dev
```

The mock accepts the same start body and webhook signatures. It reports
`connected` immediately, echoes sent text after 50 ms, and echoes a poll card
with a reply `1` so local vote parsing and `poll_update` can be exercised
without Graph credentials. It still requires `app_secret`/`verify_token` unless
`META_APP_SECRET` is set.

---

## Scripts

Run inside `services/bridge-meta` (this is a standalone package with its own
lockfile; do not add it to the root workspace):

```sh
npm install
npm run build
npm run typecheck
npm test
```

Tests cover:

- webhook GET verification, wrong token, malformed request;
- missing/wrong/tampered signatures, signature rejection before JSON parsing;
- cross-tenant signature/page-id forgery rejection;
- URL allowlist rejection for `event_url`, `internal_base_url`, and
  `graph_base_url`;
- incoming media host allowlist;
- Facebook/Instagram normalization of messages, attachments, echoes,
  reactions, reads, deliveries, and ephemeral flags;
- send text/media/quick replies/templates/reactions/sender actions/deletes;
- local poll card rendering and reply/reaction vote parsing;
- mock start/status/stop and end-to-end `poll_update`.
