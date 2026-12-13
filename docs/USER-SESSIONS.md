# User sessions (Beeper-style accounts)

#Co-created by ai DeepSeek V4.1 Flash 1017

ppipac supports two ways to attach a network:

| Mode | What it is | Who it acts as |
| --- | --- | --- |
| `bot` | Official bot/OAuth integration | A bot account, not you |
| `user` | Sign in with your own account (the Beeper model) | You |

`mode` is a credential field (`"bot"` or `"user"`; missing means `bot`).
`GET /sources` tags every credential field with `when: "bot" | "user" | null`,
so clients can render the right form for the selected mode.

## What Beeper actually does

Beeper does not use magic “login tokens”. Its bridges are the mautrix family
(`mautrix-telegram`, `mautrix-slack`, `mautrix-discord`, `mautrix-whatsapp`,
`mautrix-meta`, …) and they authenticate **as the user**:

- **Telegram** — MTProto user login: phone number, login code, optional 2FA
  password, then a long-lived session key. This is an official API.
- **Slack** — the web client's `xoxc-` session token plus the `d` cookie.
  Undocumented but widely used; it is a session, not a bot.
- **Discord** — a user token over the normal REST + gateway API. Undocumented
  self-bot; using it can get the account banned.
- **WhatsApp** — multi-device QR pairing (ppipac already does this).
- **Matrix** — ordinary `/login` with a password or access token.
- **Instagram** — private mobile API (`i.instagram.com`): username, password,
  optional 2FA or security checkpoint, then a serialized session. Beeper uses
  `mautrix-meta`'s Instagram half for this.
- **Facebook** — the same family, but the public forks of the unofficial
  Facebook client leak the password to a third-party server. Beeper runs the
  unmodified `mautrix-meta` Facebook bridge; ppipac does not ship one yet.

## Status in ppipac

| Source | `user` mode | Notes |
| --- | --- | --- |
| WhatsApp | shipped | QR pairing, already a user session |
| Telegram | shipped | MTProto via `telegram` (gramjs); needs your own `api_id`/`api_hash` |
| Slack | shipped | `xoxc-` token + `d` cookie; Socket Mode is bot-only, user mode uses RTM |
| Discord | shipped | username + password with the 6-digit 2FA code, or a QR code scanned in the phone app |
| Matrix | shipped | password login → access token, then normal sync |
| Instagram | shipped | private mobile API: username + password + optional 2FA; incoming DMs are polled |
| Facebook | not yet | no vetted client; see “Facebook user sessions” below |

## Interactive login API

Networks that need a code use two extra endpoints. They are user-authenticated
and require an unlocked vault.

```http
POST /api/v1/accounts/{id}/login/start
Content-Type: application/json

{}
```

```json
{ "state": "code_sent", "detail": "Telegram sent a code to +420…" }
```

```http
POST /api/v1/accounts/{id}/login/verify

{ "code": "12345" }
```

```json
{ "state": "password_required", "detail": "Two-step verification is on." }
```

States: `code_sent`, `password_required`, `connected`, `code_invalid`,
`error`. `password_required` means call `login/verify` again with `password`.

Instagram uses the same two calls. `login/start` tries the username/password
from the stored credentials and returns:

- `connected` when Instagram lets the sign-in through;
- `code_sent` when Instagram asks for a 2FA code (the `detail` says where it
  was sent, usually the obfuscated phone number) or demands a security
  checkpoint (the `detail` tells you to approve the login in the app);
- `error` for a wrong password, an unknown username or a hard block.

`login/verify` finishes the 2FA or challenge step. The resulting credential
blob carries `session` (serialized cookies and device), `ig_user_id` and
`display_name`; the password stays stored so a new session can be requested
after a restart.

When the bridge returns `connected` it may include a replacement credential
blob (the MTProto session key or the Instagram serialized session). The server
encrypts and stores it, then starts the account so it appears as connected.

Non-interactive sources answer `409 login_not_supported`; their `user` mode is
just different credential fields. Graph/`bot` Instagram accounts and Facebook
answer the same `409`.

### Discord: password or QR code

Discord signs in the same way the official client does. The account can be
created empty and finished through either flow.

```http
POST /api/v1/accounts/{id}/login/start
```

```json
{ "state": "code_sent", "detail": "Discord wants your 6-digit 2FA code." }
```

`login/start` uses `username` and `password` from the credentials. Discord
answers with a token directly, or with a 2FA challenge; `login/verify` with
`{ "code": "123456" }` finishes it. When Discord demands a captcha the response
is an honest `error` telling the user to use the QR code instead — a server
cannot solve one.

The QR flow is two calls on the same path:

```http
POST /api/v1/accounts/{id}/login/qr

{ "state": "pending", "qr": "https://discord.com/ra/<ticket>", "expires_in": 120 }
```

Render `qr` as a QR code and poll:

```http
GET /api/v1/accounts/{id}/login/qr

{ "state": "pending", "detail": "open the QR code in the Discord phone app to confirm" }
```

States: `pending`, `connected`, `expired`, `error`. Nothing is stored until
`connected`; then the server persists the user token, broadcasts the account and
starts the session. The code lives for about two minutes and a new `POST`
replaces it.

## Credential fields per mode

| Source | `bot` | `user` |
| --- | --- | --- |
| Telegram | `bot_token` | `phone`, `api_id`, `api_hash`; the bridge stores `session` after login |
| Slack | `bot_token`, optional `app_token`, `signing_secret` | `user_token` (`xoxc-`), `cookie` (`d=`) |
| Discord | `bot_token` | `username`, `password`, optional `user_token`; the bridge stores `user_token` after login |
| Matrix | `homeserver_url`, `access_token`, optional `user_id` | `homeserver_url`, `username`, `password` |
| Instagram | `access_token`, `ig_user_id`, optional `app_secret` | `username`, `password`; the bridge stores `session` after login |
| Facebook | `page_access_token`, `page_id`, optional `app_secret` | — (not shipped) |

Credentials are encrypted at rest with the user's vault key
(`accounts/<id>/credentials.enc`, AAD bound to user, account and source) and are
only decrypted while the vault is unlocked.

## Lifecycle

- Creating a `user` account stores the credentials and starts the bridge. If it
  still needs a login code, the account stays `connecting` with a hint instead
  of failing.
- The first Instagram start always shows the sign-in step: the bridge will not
  perform a silent password login at start, because that session could not be
  handed back to the server and would be lost on the next lock. Pressing
  **Sign in** runs `login/start`, and the serialized session it returns is
  persisted. Later starts and unlocks resume from that session.
- When the vault unlocks, the server **reconnects every account the user had not
  stopped** (`resume_accounts`). Nothing reconnects while the vault is locked.
- Stopping an account sets `disconnected`, which is also the “do not resume”
  marker. `logout` also deletes the stored credentials.
- Bridge sessions never outlive the vault: locking stops the bridge session and
  drops the decrypted credentials.

## Risks and honesty

- Discord, Slack `xoxc` and the Meta private APIs are **not official**. They can
  break without notice. Discord sign-in uses the same endpoints as the official
  client (password + 2FA, or the QR code), so there is no separate warning step
  in the flow.
- Telegram user sessions see everything your account sees, and so does the
  server operator while the vault is unlocked. That is the same trust model as
  Beeper self-hosting.
- We do not ship a shared Telegram `api_id`/`api_hash`: register your own app at
  <https://my.telegram.org> so the rate limits and the account are yours.

## Instagram user sessions: what actually works

`instagram-private-api@1.46.1` exposes the mobile app's own endpoints, which is
what Beeper's `mautrix-meta` Instagram bridge speaks. The bridge signs in with
the username and password, stores the serialized session, and then:

| Feature | Works | Notes |
| --- | --- | --- |
| Text DMs | yes | `direct_v2` broadcast |
| Photos, videos, voice notes | yes | uploaded to the server first, then broadcast |
| Delete for everyone | yes | `deleteItem` |
| Read receipts | yes | outgoing items are compared with each thread's `last_seen_at` |
| View-once media | partial | archived when the poll sees it; already-opened items arrive as placeholders |
| Reactions | no | the private API has no DM react endpoint in this version |
| Edits | no | no DM edit endpoint |
| Typing indicator | no | not exposed |
| Group DM details | read-only | titles render, but adding/removing members is not implemented |
| Native polls | no | no endpoint; local polls would be unvoteable, so the UI hides them |
| Realtime | **no** | the inbox is polled every `INSTAGRAM_POLL_INTERVAL_MS` (default 5 s). Messages can lag by one interval; there is no MQTT/WebSocket path in this library version. |

Polling fetches the direct inbox, which already includes the last ~10 messages
of each thread, plus up to three older pages on the first sync. Items are
deduplicated by `item_id`, so a repeated page does not create duplicate
messages. A private API change can break the poller at any time; that is the
same maintenance risk Beeper accepts.

### Why Facebook is not shipped with a password login

The maintained Facebook client forks (`@dongdev/fca-unofficial` and friends)
authenticate by POSTing the user's Facebook password to a third-party relay
(`minhdong.site`) before talking to Meta. Shipping that would hand every
ppipac user's Facebook password to an unrelated service — the opposite of a
self-hosted hub. Rather than fake it, Facebook stays on the official Graph
`bot` path for now. The honest options for self-hosters are documented in the
Facebook source card in the UI:

1. Give the Graph webhook path a real public IPv4 (or a stable Cloudflare
   named tunnel) and use the official Page integration.
2. Run `mautrix-meta`'s Facebook bridge next to ppipac and point it at the
   same homeserver/relay, so the unmodified client talks to Meta directly.

A password field that silently relays credentials is not offered.
