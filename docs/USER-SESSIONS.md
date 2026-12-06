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
- **Instagram / Facebook** — private mobile API (`i.instagram.com`,
  `graph.facebook.com` mobile endpoints). Needs a real public IPv4 webhook.

## Status in ppipac

| Source | `user` mode | Notes |
| --- | --- | --- |
| WhatsApp | shipped | QR pairing, already a user session |
| Telegram | shipped | MTProto via `telegram` (gramjs); needs your own `api_id`/`api_hash` |
| Slack | shipped | `xoxc-` token + `d` cookie; Socket Mode is bot-only, user mode uses RTM |
| Discord | shipped | self-bot token; ban risk shown in the UI |
| Matrix | shipped | password login → access token, then normal sync |
| Instagram / Facebook | not yet | private API + public IPv4 webhook, see TODO |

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

When the bridge returns `connected` it may include a replacement credential
blob (the MTProto session key). The server encrypts and stores it, then starts
the account so it appears as connected.

Non-interactive sources answer `409 login_not_supported`; their `user` mode is
just different credential fields.

## Credential fields per mode

| Source | `bot` | `user` |
| --- | --- | --- |
| Telegram | `bot_token` | `phone`, `api_id`, `api_hash`; the bridge stores `session` after login |
| Slack | `bot_token`, optional `app_token`, `signing_secret` | `user_token` (`xoxc-`), `cookie` (`d=`) |
| Discord | `bot_token` | `user_token` |
| Matrix | `homeserver_url`, `access_token`, optional `user_id` | `homeserver_url`, `username`, `password` |
| Instagram/Facebook | Graph API token + ids | — |

Credentials are encrypted at rest with the user's vault key
(`accounts/<id>/credentials.enc`, AAD bound to user, account and source) and are
only decrypted while the vault is unlocked.

## Lifecycle

- Creating a `user` account stores the credentials and starts the bridge. If it
  still needs a login code, the account stays `connecting` with a hint instead
  of failing.
- When the vault unlocks, the server **reconnects every account the user had not
  stopped** (`resume_accounts`). Nothing reconnects while the vault is locked.
- Stopping an account sets `disconnected`, which is also the “do not resume”
  marker. `logout` also deletes the stored credentials.
- Bridge sessions never outlive the vault: locking stops the bridge session and
  drops the decrypted credentials.

## Risks and honesty

- Discord, Slack `xoxc` and the Meta private APIs are **not official**. They can
  break without notice; Discord self-bots can be banned. The UI says so and
  asks for confirmation before using them.
- Telegram user sessions see everything your account sees, and so does the
  server operator while the vault is unlocked. That is the same trust model as
  Beeper self-hosting.
- We do not ship a shared Telegram `api_id`/`api_hash`: register your own app at
  <https://my.telegram.org> so the rate limits and the account are yours.
