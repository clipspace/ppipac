# API

The authoritative public contract is
[`packages/contracts/openapi.yaml`](../packages/contracts/openapi.yaml). This
page is the working map: endpoints, events, examples, and the **internal**
bridge protocol (not part of the public API).

- Base URL: `http://localhost:8080` (dev), `/api/v1` prefix.
- Content type: `application/json`, except media upload/download.
- Auth: `Authorization: Bearer <token>`; only `GET /instance`, `POST /setup`,
  `register`, `login`, `health`, and the WebSocket handshake are unauthenticated.
  `PATCH /instance` is owner-only.
- Timestamps: RFC 3339. Ids: UUID strings.
- Errors: `{ "error": { "code": "…", "message": "…" } }`.

## Endpoint map

> **Recent additions (Dec 21–26 batch, updated 2026-12-26).** The
> [OpenAPI spec](../packages/contracts/openapi.yaml) remains authoritative. New
> routes since this page was first written:
> - `GET /api/v1/directory/search` and `POST /api/v1/chats/direct/start`
>   (cross-source contact lookup + direct chat creation; also
>   `POST /api/v1/chats/direct/from-message` for WhatsApp private reply).
> - `GET /api/v1/chats/resolve?remote_id=…&account_id=…` finds the chat a
>   locked-vault notification was about (`423` while locked, `404` unknown).
>   `POST /api/v1/push/tokens` accepts an optional `locale`.
> - SMS gateway: `POST /api/v1/sms/devices`, `GET /api/v1/sms/status`,
>   `POST /api/v1/sms/devices/revoke`, `POST /api/v1/sms/chats`,
>   `POST /api/v1/sms/heartbeat`, `GET/POST /api/v1/sms/commands[/claim|/ack]`
>   and `POST /api/v1/sms/inbound` (device-token auth for the phone gateway).
> - `notification_level` (`all` | `mentions` | `none`) on chat updates;
>   mute expiry/rules gating and mention-all handling.
> - `GET /api/v1/tiktok/oembed` and Instagram feed/media like/save endpoints
>   behind the mobile experimental feed.
> - Sync/message `compact` + `limit` params, raw_metadata compact allowlist,
>   media/avatar size variants (avatars also take `size=full`; a reply with
>   `X-Avatar-Variant: thumbnail` could not get the original right now), `Range` and `ETag`/conditional caching, EXIF
>   orientation normalization.
> - Media thumbnail variants: `GET /api/v1/media/{id}/thumbnail?w=128|256|512|1280`
>   (1280 JPEG q85 generated from the encrypted original; see
>   [Thumbnails](#thumbnails); the OpenAPI `w` enum currently lists only
>   128/256/512).
> - Accounts: Meta auto-resume on unlock and lazy send self-heal
>   (`SEND_SELF_HEAL_TIMEOUT_MS`, default 15000 ms, range 100..19000; internal
>   `user_disconnected` flag not in the public payload), plus Meta start
>   `last_error_code`; see [Beta multi-source API](#beta-multi-source-api) and
>   [Internal bridge protocol](#internal-bridge-protocol).
> - Google Drive encrypted per-user backups (`/api/v1/backup/drive/*`), added
>   2026-12-24 (server `7af7925`); see [Drive backups](#drive-encrypted-backups).
> - Pin messages to chat (WhatsApp only, `bc494cd`/`e46d8e5`):
>   `POST /api/v1/messages/{id}/pin` (`{pinned?, duration_seconds?}`) and
>   `DELETE /api/v1/messages/{id}/pin`; `Capabilities.pin`,
>   `Message.pinned_at/pinned_until/pinned_by`, `Chat.pinned_messages`
>   summaries, `message_pin` bridge event, `message.updated` + `chat.updated`
>   broadcasts; see [Pinned messages](#pinned-messages).
> - Experimental Snapchat source (`snapchat`, `e0f9d29`/`9c2d019`/`72142a7`):
>   `services/snapchat-bridge` sidecar on loopback `18103`
>   (`BRIDGE_SNAPCHAT_URL`, `BRIDGE_TOKEN_SNAPCHAT`), interactive browser login
>   (`POST /api/v1/accounts/{id}/login/start|verify`), text/media/quote replies
>   only, no read/view receipts; self-authored `message` events may carry
>   `direction:"outgoing"`; unmatched `receipt` events are buffered (120 s /
>   512 per account). See [Beta multi-source API](#beta-multi-source-api) and
>   [Internal bridge protocol](#internal-bridge-protocol).
> - Safe `client_id` send idempotency across bridges (`78bac86`/`9b7dd8e`
>   bridge-meta, `58ab64d`/`51a53a0` bridge-chat, server `f94a720`): optional
>   `client_id` (≤200 codepoints) is forwarded through API send/forwards/poll/
>   caption split/rule engine/scheduler; per-account idempotency maps key
>   `JSON([remote_id, client_id])` (TTL 10 min / 2000 entries, in-flight
>   coalesce, rejections not cached); Instagram derives stable numeric
>   `client_context`/`mutation_token`/`offline_threading_id` tokens from
>   `client_id`; backend deployed live 2026-12-28 00:01 CET. Known gap:
>   bridge-meta's session layer uses the stable token for reactions/votes, but
>   server `ReactInput`/`VoteInput` + `ReactRequest`/`VoteRequest` don't carry
>   `client_id` to the bridge; scheduled/poll creation use `client_id: None`.
>   See [Send a message](#send-a-message) and
>   [Internal bridge protocol](#internal-bridge-protocol). Client-side offline
>   outbox is implemented in mobile/web/desktop and deployed live 2026-12-28
>   with no API shape change.
> - Avatar prewarm on `GET /api/v1/chats/{id}` and
>   `GET /api/v1/chats/{id}/messages` (`f027dfd`/`1c3095e`, hardened
>   `3b73043`/`7ef5820`/`7944de0`): last 20 distinct incoming senders warmed
>   with bounded concurrency, stale refresh survives failed refreshes/backoff;
>   see [Internal bridge protocol](#internal-bridge-protocol).
> - Media filename normalization (`174aca5`), link-preview bare domains/IDN
>   (`d33444e`/`fb5ca7f`/`0957ec7`), inbox search no longer matching account
>   `display_name`/source labels + NFD/diacritic ranking + directory drop
>   (`36ab26c`/`0957ec7`), contact-name validation/precedence/LID-PN alias merge
>   + backfill migration on user DB open (`2876ab6`/`0a22dab`/`0957ec7`/
>   `8a6cc10`/`6cf72ca6`/`bb14ad8`), history batch ingest + WA creds/queue caps,
>   WA view-once video neutral stub/quote privacy (`73fba544`/`174aca5`/
>   `a59194a`). Deployed live 2026-12-28 03:47 CET; see
>   [Search](#beta-multi-source-api)/[Internal bridge protocol](#internal-bridge-protocol).
> - 2026-12-30 0.9.4/Drive-merge batch: Google-only backups + legacy server
>   backup move/delete (`/api/v1/backup/server/{status,move,delete}`, export
>   `409 server_backup_pending`), Drive restore B + offload C, `Message.reply`/
>   `raw_metadata.quoted_snapshot`, `gif_url`, `Contact.alias_ids`/`name_source`
>   (see [Google-only backups](#google-only-backups-and-legacy-server-backups),
>   [Quoted replies/GIF/aliases](#quoted-replies-gif-comments-and-contact-aliases)).
>   Deployed live 2026-12-30 06:03 CET; mobile 0.9.4/64 released.
> - 2026-12-30 later batch (deployed 13:28 CET; OTA `c8552e46`): queue-first
>   sending/reclaim (`Message.dispatch_uncertain`, `claim_pending_retry`/
>   `claim_failed_retry`, single-flight per `(chat_id, client_id)`), WhatsApp
>   pairing `replace:true`/`already linked`, `reconnecting` state with
>   monotonic `sequence` + grace, `WA_DEVICE_NAME` (`Android (ppipac)`), mobile
>   poll redesign. See [Send a message](#send-a-message), [WhatsApp](#whatsapp).
> - 2026-12-31 batch (mobile 0.9.5/65 + runtime 0.9.4 OTA `927a8b55`, web
>   deploy `5e3VNuDHYzo_434RWFB8B`): server push banners now include media
>   metadata for non-view-once messages (view-once omitted; see
>   [Android notifications](#android-notifications-native-contract)); outgoing
>   `POST /api/v1/chats/{id}/messages` returns `status:"sent"` as soon as the
>   bridge accepts with a remote id (see [Send a message](#send-a-message));
>   backup endpoints/Drive restore/offload are unchanged and already documented
>   below; web offline chat/outbox cache format is client-local with **no API
>   change**; scheduled messages still do not carry `mentions`/`mention_all`
>   (known gap below).
> - 2026-12-31 second batch (later): voice-note transcription (`POST
>   /api/v1/messages/{id}/transcribe`, `GET /api/v1/messages/{id}/transcript`;
>   providers whisper/gemini/google/mock/none; see [Voice
>   transcription](#voice-transcription)); Instagram feed/reel media stream
>   proxy (`GET /api/v1/instagram/media/stream`, Bearer or signed token, Range
>   206/416, SSRF allowlist; feed/reels/stories media gains `stream_url`/
>   `media_proxy_url`, feed/reel items also gain `shortcode`/`media_id`/
>   `permalink`; see [Instagram media
>   stream proxy](#instagram-media-stream-proxy)); source-aware poll close/
>   expiry (`ea616e21`: WhatsApp never closes/expires, close requires
>   source/owner + bridge success else 409, create/send reject unsupported
>   expiry); notification avatars on all push paths with signed
>   `avatar`/`sender_avatar`, ETag/Cache-Control/304 (`b28d3010`).
> - 2027-01-01 final batch: recoverable WhatsApp pairing
>   (`GET /api/v1/whatsapp/pairing`, `POST /pairing/{refresh,subscribe,
>   abandon}`, WS replay `whatsapp.pairing_state`+`whatsapp.pairing_code`,
>   Android (ppipac) identity via Baileys patch), native private replies
>   (`private_reply_message_id` on send/scheduled, encrypted
>   `quoted_snapshot.private_reply`, `409 private_reply_unsupported` details
>   `fallback:"text_prefix"`), encrypted-only storage
>   (`POST /api/v1/auth/migrate-storage`, `400 encrypted_required` legacy
>   plain login/session `403 plain_migration_required`), clippal server-managed
>   encrypted vault + `/internal/agent/{clip-pal/*,users,gen-z}` loopback
>   `AGENT_TOKEN` routes. See sections below.
>
> Check the OpenAPI file for exact request/response shapes.

### System and auth

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/health` | no | Liveness; `{status,version}` |
| GET | `/api/v1/instance` | no | First-run state, public URL, account cap, registration availability |
| POST | `/api/v1/setup` | no | First-run setup; creates the owner and stores instance settings |
| PATCH | `/api/v1/instance` | owner | Change `public_url` and/or `max_users` (`0` = unlimited) |
| POST | `/api/v1/auth/register` | no | Create account; requires a client-generated encrypted vault (`400 encrypted_required` for plain) |
| POST | `/api/v1/auth/username` | no | Is this name free, and is the instance still open? Call before the vault KDF |
| POST | `/api/v1/auth/migrate-storage` | no | One-time conversion of a legacy plain account (`username`, `password`, encrypted `vault`, `dek_b64`); `409 already_encrypted`, `409 vault_mismatch`, `403 plain_migration_required` on the legacy account's normal login/session until migrated |
| POST | `/api/v1/auth/login` | no | Password login; returns user, token, and vault |
| POST | `/api/v1/auth/unlock` | yes | Send DEK over TLS; verifies and caches it in memory |
| POST | `/api/v1/auth/password` | yes | Change the account password (`current_password`, `new_password`, and `vault` re-wrapped with the new password when it unlocks the vault); ends every other session. `403 wrong_password`, `400 vault_required` |
| PUT | `/api/v1/auth/vault` | yes + unlocked | Replace the wrapped vault after the client re-wraps its DEK with a new KDF cost |
| PATCH | `/api/v1/auth/profile` | yes | Choose the name other people see (`display_name`, 1-40 characters; `null` or blank shows the username again). Returns `{user}` and broadcasts `user.updated`. `400 invalid_display_name`, `409 reserved_display_name` (reads as Clip Pal or as another username). In return a new username may not read as somebody's display name; two people may share a display name |
| POST | `/api/v1/auth/lock` | yes | Zeroize the in-memory DEK immediately |
| POST | `/api/v1/auth/logout` | yes | Revoke token and lock vault |
| GET | `/api/v1/auth/session` | yes | Current user, token expiry, lock state |

### Chats and messages

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/bootstrap` | yes | One-request client snapshot (chats, last messages, contacts, WhatsApp) |
| GET | `/api/v1/sync?since=` | yes | Delta sync since an RFC 3339 cursor |
| GET | `/api/v1/chats` | yes | List chats by recent activity |
| POST | `/api/v1/chats/direct` | yes | Open/reuse a 1:1 ppipac room `{username}`; text, media, typing, receipts, edits, deletes and reactions stay on-instance |
| GET | `/api/v1/chats/:id` | yes | Single chat |
| GET | `/api/v1/chats/:id/messages` | yes | Page messages (`before`, `limit`, `include_deleted=1`, `thread_id`) |
| POST | `/api/v1/chats/:id/messages` | yes | Send text and/or media |
| POST | `/api/v1/chats/:id/read` | yes | Clear unread and acknowledge via bridge |
| POST | `/api/v1/chats/:id/typing` | yes | Forward a typing indicator to the bridge, or relay it to the peer in a local 1:1 room |
| PATCH | `/api/v1/messages/:id` | yes | Edit outgoing text |
| DELETE | `/api/v1/messages/:id` | yes | Soft delete; `for_everyone=true` revokes on WhatsApp |
| POST | `/api/v1/messages/:id/reveal` | yes | Owner reveal of deleted/view-once content |
| POST | `/api/v1/messages/:id/viewed` | yes | Record view-once consumption |
| POST | `/api/v1/messages/:id/react` | yes | Add or remove a reaction; body `{emoji, remove?}` |
| POST | `/api/v1/messages/:id/pin` | yes | Pin or unpin a message; JSON body `{pinned?, duration_seconds?}` required even when `{}` (see [Pinned messages](#pinned-messages)) |
| DELETE | `/api/v1/messages/:id/pin` | yes | Unpin a message (alias of `POST` with `pinned:false`) |
| GET | `/api/v1/chats/:id/export?format=json\|html` | yes | Export one of your chats; `include_deleted=1` keeps the archive |
| GET | `/api/v1/export` | yes | Whole-account JSON backup (`include_deleted=0` to skip retained rows, `include_media=1` for base64 bytes) |

### Backup

`GET /api/v1/export` is scoped to the bearer token: it reads only that
account's vault, so every user can call it (there is no cross-user owner
backdoor). The JSON shape is:

```json
{
  "format": "ppipac-backup",
  "version": 1,
  "exported_at": "2026-12-07T00:00:00Z",
  "user": {"id": "…", "username": "alice", "role": "owner", "created_at": "…"},
  "preferences": {"privacy.read_receipts": true, "…": "…"},
  "include_deleted": true,
  "include_media": false,
  "chats": [{"chat": {…}, "messages": [{…}]}],
  "media": []
}
```

Deleted messages are included by default because the archive is part of the
account; pass `include_deleted=0` to omit them. Attachment metadata is always
present. `include_media=1` adds `{"id", "mime_type", "file_name",
"size_bytes", "sha256", "bytes_base64"}` entries, which makes the file much
larger. The response is decrypted plaintext with
`Content-Disposition: attachment` and `Cache-Control: no-store`. **This export
cannot be imported**; a restore works from the
[Drive backups](#restore-from-google-drive).

### Google-only backups and legacy server backups

Google Drive is the only backup destination (`f62b30fa`): server-side
`messages.db` backups/restore snapshots were removed (`backup_messages_db`,
`prune_messages_backups`, `MESSAGES_BACKUPS_KEPT`, `report.backup`; LID merge
no longer takes snapshots) and restore keeps replaced data only in transient
staging during the switch (no 7-day `previous` retention). Old
`messages.db.bak-*` files still found in a user's data dir must be moved to
Drive or deleted; the server exposes legacy routes for the forced client gate:

| Method | Path | Auth | Body / response |
| --- | --- | --- | --- |
| GET | `/api/v1/backup/server/status` | yes | Pending legacy server backup state (legacy `.bak` files; also `404`/`405` on servers without the route; clients fall back gracefully) |
| POST | `/api/v1/backup/server/move` | yes | Move a fresh verified archive to Drive, then delete legacy files. `409 vault_locked`, `drive_not_configured`, `drive_not_connected`, `no_pending_backup`; `502 upload_failed`, `verify_failed`; single-flight; fresh archive verified (Drive metadata SHA/size + `drive_backups` row) before delete |
| POST | `/api/v1/backup/server/delete` | yes | `{"confirm":true}` deletes legacy server backups; `400 confirm_required` without confirm |

While a legacy backup is pending, `GET /api/v1/export` returns `409
server_backup_pending` (clients block export and show the forced server-backup
modal: web `639aa025`, mobile `3ee3f40d`; desktop 0.2.7 added the gate/status/
move/delete UI `65fb38fc`/`e8af3698`; auto-move runs after unlock/first
verified archive; full Drive restore/offload/retention/media UI remains
mobile/web). `GET /api/v1/backup/drive/status` and the
Drive restore/offload endpoints below are the primary backup/restore surface.

### Drive encrypted backups

Per-user encrypted vault archives uploaded to each user's own Google Drive
(server `7af7925`). No backup archives are stored on the server; the server DB
keeps only the encrypted OAuth refresh token, Drive account/settings and Drive
backup metadata, plus transient temp files (0700 dirs / 0600 files) removed
when the upload finishes.

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/backup/drive/status` | yes | Configured/connected state, Google email, auto/media/retention settings, backup count, last error (`reconnect_required` when the refresh token is invalid) |
| POST | `/api/v1/backup/drive/connect` | yes | Start Google OAuth (`drive.file` scope, `openid email`); returns authorization URL + state |
| GET | `/api/v1/backup/drive/callback` | no (state) | Public OAuth redirect; exchanges code, stores the encrypted refresh token, 302 to an allowlisted return URL (`?drive=connected` or `?drive=error&reason=<code>`); invalid state `400`, unconfigured `503` |
| POST | `/api/v1/backup/drive/disconnect` | yes | Remove the stored Google token; Drive files stay. Body `{"remove_files": true}` first deletes this account's files on Drive in the background (`disconnecting: true` until done) |
| POST | `/api/v1/backup/drive/run` | yes | Trigger an immediate backup (`202`; unfiltered by debounce; vault must be unlocked) |
| GET | `/api/v1/backup/drive/backups` | yes | List encrypted backups in the user's `ppipac-backups` Drive folder |
| PATCH | `/api/v1/backup/drive/settings` | yes | Update `auto_enabled`, `media_enabled` (default `true`; old name `include_media`), `retention_keep` (default `10`, max `100`) |
| POST | `/api/v1/backup/drive/media/pause`, `/resume`, `/retry` | yes | Steer the file upload; `retry` puts failed files back in the queue |
| GET | `/api/v1/backup/drive/media/errors` | yes | Up to 100 files that failed for good: `media_id`, `size`, `code`, `at` |
| POST | `/api/v1/backup/drive/prompt/dismiss` | yes | Remember "Not now" on the invitation card for this account |

Errors: servers without Google OAuth config return `503 drive_not_configured`;
missing token returns `409 drive_not_connected`; locked vault `423`; Drive
failures map to `drive_unavailable` / stored last error.

**Archive format (`.ppbak`, magic `PPIPACBK`):** `gzip` container encrypted in
streaming chunks with `XChaCha20-Poly1305` under the user's vault DEK; the
plaintext header carries `version`, `username`, `created_at`, `cipher`,
`chunk_size`, KDF info and the `wrapped_dek_b64` (AAD binds header hash and
chunk index). Contents: `vault.json` (without `verifier_b64`), a consistent
`messages.db` snapshot via `VACUUM INTO`, `whatsapp/creds.enc` and per-account
`accounts/<id>/credentials.enc`. Media files are never in the archive. The
snapshot has no content of view-once and disappearing messages; messages that
were deleted but are kept by the app stay in it. Names on Drive are random and
the properties carry an opaque owner tag; older archives carry the username.
Avatars, caches, WAL/SHM and `*.bak-*` files are excluded. Manual restore steps
(derive KEK from header KDF, unwrap DEK, decrypt chunks, unpack into
`DATA/users/<username>/`, recreate verifier) are documented in
`apps/server/src/backup/archive.rs`.

**Environment:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
`GOOGLE_REDIRECT_URI` (default `{PUBLIC_URL}/api/v1/backup/drive/callback`),
`BACKUP_TOKEN_KEY` (base64 32-byte key encrypting refresh tokens at rest; `openssl
rand -base64 32`), `DRIVE_MEDIA_BYTES_PER_SEC` (file upload speed for the whole
server, default `1000000`, `0` for no limit), `DRIVE_CACHE_MAX_BYTES` (space for
files opened from Drive, default `536870912`). Live instance: redirect
`https://ppipac.solta.tech/api/v1/backup/drive/callback`, scopes
`openid email drive.file`.

**Schedule/limits:** worker scans user dirs every 5 s (mtime + digest) and
marks dirty; auto backup debounces 60 s after the last change with a 5 min max
wait, skips while locked and resumes on unlock; per-user mutex; Drive folder
`ppipac-backups`; multipart/resumable upload with retries; retention keeps the
newest `retention_keep` archives, one per day for 7 days and one per week for 4
weeks, and never prunes much richer archives or anything on the day the message
database shrank or was created anew (`apps/server/src/backup/retention.rs`).

**Media files** are uploaded one by one, newest first, to
`ppipac-backups/media`, each only once (`apps/server/src/backup/media.rs`).
Every file is encrypted before it leaves the server with a key derived from the
vault DEK (`media_crypto.rs` documents the format); names on Drive are keyed
hashes and sizes are padded, so Google sees no content, name, type or exact
size. The worker needs an unlocked vault and never extends the unlock window.
View-once, expiring and disappearing content is never uploaded, also not when
it was forwarded. A copy is deleted when its last message is deleted, and only
with a record of that deletion: files that are just missing in the database
stay on Drive.

`status.media` has `state` (`off`, `idle`, `running`, `waiting`, `paused`,
`blocked`, `done`), `reason` (`vault_locked`, `offline`, `rate_limited`,
`drive_full`, `access_revoked`), `retry_at`, and file and byte counts for
total, done, pending and failed.

### Restore from Google Drive

Everything lives under `/api/v1/backup/drive/restore`. The account must be
encrypted, linked to Google Drive (same OAuth flow as for the backup) and, for
the list, start and retry, **unlocked**.

**Trust model.** Unchanged: the PIN or password never leaves the client. The
client unwraps the key (DEK) of the backup on the device and sends only the
DEK, exactly like `POST /auth/unlock`.

**Which secret opens the account afterwards: the one that opens it now.** The
client wraps the backup's DEK again with the secret of the account on *this*
server. The old PIN or password is needed once, during the restore, and is not
needed any more (older archives on Drive still open only with the secret they
were made with). The sign-in password does not change either.

**The username must be the same.** Every record is bound to it. A backup of
another username is listed with `problem: "other_username"` and cannot be
started; tell the user to create the account under `backup.username`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/restore/backups` | Backups found on Drive, newest first, and what is in this account |
| POST | `/restore/start` | Start (`202`) |
| GET | `/restore/status` | Progress; poll every 2 s while `restore.active` |
| POST | `/restore/cancel` | Stop |
| POST | `/restore/retry` | Continue a cancelled restore or try failed files again |

`GET /restore/backups` → `200`

```json
{
  "current_vault": { "version": 1, "mode": "encrypted", "kdf": {"…": "…"},
                     "wrapped_dek_b64": "…", "verifier_b64": "…" },
  "account": { "empty": false, "chats": 3, "messages": 120, "files": 8 },
  "backups": [{
    "id": "drive-file-id",
    "created_at": "2026-12-28T18:00:00Z",
    "size": 1234567,
    "username": "alice",
    "made_by_current_vault": false,
    "problem": null,
    "vault": { "version": 1, "mode": "encrypted",
               "kdf": { "algo": "argon2id", "kek_source": "password", "salt_b64": "…",
                        "m_cost": 19456, "t_cost": 2, "p_cost": 1 },
               "wrapped_dek_b64": "…" }
  }]
}
```

- `problem`: `null` (can be restored), `other_username`, `unreadable`
  (damaged or not an archive), `unsupported` (made by a newer ppipac). With a
  problem `vault` is `null`; `username` is `null` when it cannot be read.
- `made_by_current_vault`: `true` when this very account made it, `false` when
  another one did, `null` when unknown (old archives). A new account that was
  linked a while ago may already have uploaded its own almost empty archive as
  the newest one, so **preselect the newest backup without a problem whose
  `made_by_current_vault` is not `true`**, else the newest without a problem.
- `backups[].vault` has **no `verifier_b64`**: `unlockVault` therefore cannot be
  used on it as it is.
- `vault.kdf.kek_source` tells what to ask for: `"password"` = the account
  password of that time, `"pin"` or missing = the vault PIN of that time.
- `account.empty` is `messages == 0 && files == 0`.

`POST /restore/start`

```json
{ "backup_id": "drive-file-id", "dek_b64": "…32 bytes…",
  "vault": { "…": "complete encrypted vault, see below" },
  "replace_existing": false }
```

What the client does before the request (all functions exist in
`packages/client-core/src/vault.ts` except the first):

1. `backupDek = openBackupKey(backup.vault, oldSecret, username)`: **new
   function**, the same as `unlockVault` without its last step (the comparison
   with `verifier_b64`). KEK = Argon2id(secret, salt, cost), then
   XChaCha20-Poly1305 decryption of `wrapped_dek_b64` (nonce 24 bytes first)
   with AAD `vaultAad(username)`. A decryption error means a wrong password or
   PIN (`wrong_pin`); nothing has been sent or changed yet.
2. `currentDek = unlockVault(current_vault, currentSecret, username)`: checks
   the secret of this account, then `zeroize(currentDek)`. Which secret:
   `vaultKekSource(current_vault)`. Try `oldSecret` first; ask only when it
   does not fit.
3. `vault = rewrapVault({ ...current_vault, verifier_b64:
   bytesToBase64(computeVerifier(backupDek, username)) }, backupDek, username,
   currentSecret)`, then `unlockVault(vault, currentSecret, username)` once as
   a self-check. The server can check `verifier_b64`, but not whether the
   secret really opens the vault.
4. Send `dek_b64 = bytesToBase64(backupDek)`, then `zeroize(backupDek)`.

`202` answers like `GET /restore/status`. Checks run in this order; on any error
nothing was changed:

| Status and code | Meaning |
| --- | --- |
| `503 drive_not_configured`, `409 drive_not_connected`, `409 drive_disconnecting` | as for the backup |
| `423 locked` | unlock the account first |
| `400 bad_request` | malformed body or DEK |
| `400 vault_mismatch` | `vault` does not belong to `dek_b64`, or its `kek_source` differs from `current_vault` |
| `409 restore_in_progress` | one is running already |
| `404 backup_not_found` | not on this Drive (any more) |
| `409 backup_other_username`, `409 backup_unreadable`, `409 backup_unsupported` | see `problem` |
| `403 backup_key_wrong` | the DEK does not open the backup, or the backup is damaged (never `401`, which means signed out) |
| `409 account_not_empty` | ask for confirmation, then repeat with `replace_existing: true`; the error object has `"details": {"chats": 3, "messages": 120, "files": 8}` |
| `502 reconnect_required`, `drive_auth_failed`, `drive_rate_limited`, `drive_unavailable` | Google; the list uses these too |

`GET /restore/status` → `200` (works with a locked vault)

```json
{ "restore": {
  "id": "uuid", "active": true,
  "state": "running", "phase": "files", "reason": null, "retry_at": null,
  "backup_id": "…", "backup_created_at": "…", "replace_existing": true,
  "started_at": "…", "messages_restored_at": "…", "finished_at": null,
  "download": { "done_bytes": 1234567, "total_bytes": 1234567 },
  "chats": 42, "messages": 15000,
  "files": { "total": 900, "done": 120, "pending": 778, "failed": 2,
             "missing": 1, "damaged": 1,
             "total_bytes": 123456789, "done_bytes": 2345678,
             "never_backed_up": 3 },
  "previous_copy_until": null
} }
```

`{"restore": null}` when there never was one. After it ends, the last one stays
visible.

- `phase`: `downloading` → `checking` → `switching` → `files`. Until `switching`
  the account is untouched. `switching` takes seconds; data routes may answer
  `423` meanwhile, so do not show the unlock screen while the phase is
  `switching`.
- **`messages_restored_at` becomes set: the messages are here.** Drop every
  local cache of this account (chats, messages, sync cursors, search, drafts,
  a stored vault or quick-unlock copy of the old DEK), store the `vault` that
  was sent as the current one, and load `/bootstrap` anew. The session of the
  client that started the restore stays signed in and unlocked with the new
  DEK; all other sessions are signed out. The app is fully usable from here on
  while files keep arriving, newest first.
- `state` and `reason`:

| `state` | `reason` | Meaning |
| --- | --- | --- |
| `running` | `null` | working |
| `waiting` | `vault_locked` | phase `files` only: continues after unlocking |
| `waiting` | `offline`, `rate_limited` | tries again by itself at `retry_at` |
| `waiting` | `server_disk_full` | the server has no space left; tries again at `retry_at` |
| `blocked` | `access_revoked`, `drive_not_connected` | connect Google Drive again; continues by itself |
| `blocked` | `other_google_account` | connect the account the backup is in |
| `done` | `null` | finished; `files.failed` may be above 0 |
| `failed` | see below | ended before the messages were replaced; **the account is as it was**; start again |
| `cancelled` | `null` | with `messages_restored_at`: messages stay, the remaining files were not fetched. Without: nothing changed |

  Reasons of `failed`: `interrupted` (server restart), `vault_locked` (locked
  before the messages were ready), `backup_damaged`, `backup_gone`,
  `account_not_empty` (messages arrived meanwhile and replacing was not
  confirmed), `vault_changed` (password or PIN changed meanwhile),
  `access_revoked`, `offline` (gave up), `server_disk_full`, `busy` (try again),
  `internal`.
- `files`: only files that should be on Drive. `failed` = `missing` (no copy on
  Drive) + `damaged`. `never_backed_up` counts view-once and disappearing
  content, which is never uploaded; it is not an error.
- `previous_copy_until`: legacy field (kept null); restore keeps replaced data
  only in transient staging during the switch — the former 7-day `previous`
  retention was removed (`f62b30fa`), so replaced data is not kept for
  post-restore rollback (see `docs/DEPLOYMENT.md`).

`POST /restore/cancel` → `200` status. `409 restore_not_active` when nothing
runs, `409 restore_switching` in the short phase `switching`.

`POST /restore/retry` → `200` status. Puts failed files back in the queue and
continues a cancelled restore in phase `files`. `409 restore_not_active` when
the messages were never restored (start again) or nothing is left to do.

While a file has not arrived, `GET /media/:id` answers `404 media_restoring`;
if it will not come, `404 media_missing`. Show "still being restored" or "not
available", not a broken picture.

WebSocket: `{"type": "backup.restore", "data": {"restore": {…}}}`, the status
object, is sent on every change of state or phase, not for every file.

During a restore the automatic archive, retention, file upload and all
deletions on Drive are suspended; `POST /backup/drive/run` and `disconnect`
with `remove_files` answer `409 restore_in_progress`, and
`GET /backup/drive/status` has `"restoring": true`.

**Not restored:** sign-ins of WhatsApp and other networks (two servers using one
session would break it; link them again. What is linked on this server now stays
linked), preferences, scheduled messages and reminders. When the backup has
another key, scheduled messages and reminders of the replaced account are
removed with it.

Archives made before a restore are not pruned for 30 days after it, whatever
`retention_keep` says.

**Limitation:** with the `drive.file` permission an app sees only files created
by the same Google OAuth client. A new server must use the same Google project
credentials (`GOOGLE_CLIENT_ID`) as the old one, otherwise the list is empty.

### Files only on Google Drive

Old files can be removed from the server once their copy on Drive is proven
good. **Off by default; only the user turns it on.** Everything lives under
`/api/v1/backup/drive`.

| Method | Path | Purpose |
| --- | --- | --- |
| PATCH | `/settings` `{"keep_old_only_on_drive": true}` | Turn it on or off. Off stops further removal and brings nothing back by itself: offer fetching back |
| GET | `/status` | Has `offload`, see below |
| POST | `/offload/fetch-back` `{"disconnect": false, "remove_files": false}` | Bring all files back to the server in the background (`202`, answers with the status). Turns the setting off. With `disconnect` Drive is unlinked after the last file was verified here, with `remove_files` as well after its files on Drive were deleted |
| POST | `/offload/fetch-back/cancel` | Stop bringing back; what is here stays here |
| POST | `/offload/resume` | Go on after `stopped` |
| GET | `/offload/lost` | `{"files": [{"media_id": "…", "size": 1, "since": "…"}]}`, up to 100 |

```json
"offload": {
  "enabled": false, "older_than_days": 30,
  "state": "off", "reason": null,
  "files": 0, "bytes": 0, "lost_files": 0, "lost_bytes": 0,
  "fetch_back": null
}
```

- `files`, `bytes`: files that are only on Drive, and the space that frees on
  the server. They may be above 0 while `enabled` is `false`.
- `state`: `off`; `running` (looking for files to remove); `idle` (all done for
  now); `waiting` with `reason` `vault_locked`, `offline`, `rate_limited`,
  `access_revoked`, `paused` (the file backup is paused or off), `restoring`, or
  `no_recent_archive` (removal needs a message backup of the last 7 days);
  `stopped` with `reason` `sample_failed`: a trial download was not what it
  should be, so nothing more is removed until the user calls `/offload/resume`.
- `lost_files`: files whose only copy is not on Drive any more (somebody deleted
  it there). Show this; it is never repaired silently, but a copy that turns up
  again is noticed.
- `fetch_back` while it is active:

```json
{ "then": "disconnect", "remove_files": false,
  "state": "running", "reason": null, "retry_at": null,
  "done_files": 3, "total_files": 10, "done_bytes": 123, "total_bytes": 456,
  "needed_bytes": 333, "free_bytes": 99999999 }
```

  `state` is `running`, `waiting` (`vault_locked`, `offline`, `rate_limited`,
  `server_disk_full`) or `blocked` (`access_revoked`, `drive_not_connected`,
  `files_lost`: the rest is here, but some files are neither here nor on Drive;
  the user has to disconnect with `discard_offloaded` or cancel). It survives a
  restart and ends as `null`.

Errors of `fetch-back`: `409 nothing_to_fetch`, `409 drive_not_connected`,
`409 restore_in_progress`, `409 drive_disconnecting`, `409 server_disk_full`
with `details {"needed_bytes", "free_bytes"}`.
`PATCH /settings` with `true` answers `409 fetch_back_in_progress` during one.

**Disconnecting.** `POST /disconnect` answers `409 files_only_on_drive` with
`details {"files": 10, "bytes": 456, "lost_files": 0}` while files are only on
Drive. Then offer:

1. bring them back first: `POST /offload/fetch-back {"disconnect": true,
   "remove_files": <as the user chose>}` (recommended);
2. disconnect anyway: `{"remove_files": …, "discard_offloaded": true}`. Without
   `remove_files` the files cannot be opened until **the same** Google account
   is linked again; with it they are **lost for good**. Say so clearly.

Disconnecting turns `keep_old_only_on_drive` off; after linking again the user
has to choose it anew.

**Another Google account.** While files are only on Drive, linking an account
that does not have them is refused: the redirect has
`reason=other_google_account`. `POST /connect {"allow_other_account": true}`
permits it; the files then count as lost until the first account is back.

**Opening a file.** Nothing changes for clients: `GET /media/:id` (also with
`Range`), forwarding and export work as before, only slower the first time; the
server keeps opened files for up to a day. Thumbnails always stay on the server.
When the file cannot be had, `GET /media/:id` answers one of these, never a
short or empty file. Show a text, not a broken picture:

| Status and code | Meaning |
| --- | --- |
| `503 media_drive_unreachable` | Google does not answer or asks to wait (`Retry-After`, `retry_after_ms`); offer "try again" |
| `503 media_drive_access` | Drive is not linked, or the permission is gone: connect it again |
| `404 media_lost` | the copy is not on Drive any more |
| `502 media_damaged` | the copy is not what it should be |
| `404 media_missing`, `404 media_restoring` | as after a restore |

An account export with media lists files it could not get in `media_errors`:
`[{"id": "…", "code": "media_drive_unreachable"}]`.

Deleting a message deletes the copy on Drive as before. When the app keeps the
content of deleted messages, the file is brought back to the server first.
After a cancelled restore files that are on Drive count as "only on Drive": they
open on demand, and `/restore/retry` still brings all of them.

### Media

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| POST | `/api/v1/media` | yes | Multipart upload (`file`, optional `kind`, `view_once`; for voice notes optional `waveform` JSON array + `duration_ms`; clients send ≤64 normalized 0–100 peaks, server parses `Vec<u32>` without length/range validation) |
| GET | `/api/v1/media/:id` | yes | Download bytes; view-once rules apply |
| GET | `/api/v1/media/:id/thumbnail` | yes | Download a generated thumbnail (base 512×512; optional `?w=128\|256\|512\|1280`, see [Thumbnails](#thumbnails)) |
| POST | `/api/v1/messages/:id/transcribe` | yes | Start or read a voice-note transcription (`202` pending / `200` cached; see [Voice transcription](#voice-transcription)) |
| GET | `/api/v1/messages/:id/transcript` | yes | Current transcript state `{message_id,status,text,language,error}` |
| GET | `/api/v1/instagram/media/stream` | yes / signed | Authenticated proxy for Instagram feed/reel/story CDN media with Range support (see [Instagram media stream proxy](#instagram-media-stream-proxy)) |

### Voice transcription

Voice-note transcription (`26d8fd99` + `6124dc8a`; UI on mobile `263e0a58`,
web `386ff99b`, desktop `deeeb438`) is asynchronous, single-flight per media
and opt-in per message. Only audio/voice messages are accepted
(`is_transcribable_audio`: `MediaKind::Audio`, message kind `voice`/`audio`,
or MIME `audio/*`).

| Method | Path | Auth | Response |
| --- | --- | --- | --- |
| POST | `/api/v1/messages/{id}/transcribe` | Bearer | `200` cached ready transcript; `202` `{status:"pending"}` when queued or already in flight; retry allowed for `failed`/`unavailable` |
| GET | `/api/v1/messages/{id}/transcript` | Bearer | `200` `{message_id,status,text,language,error}` |

- **Status values:** `none` (never requested), `pending`, `ready` (decrypted
  `text`, optional `language`), `failed` (friendly `error` code, retryable),
  `unavailable` (no STT provider configured). A `pending` row whose job is no
  longer in flight (restart/lock) settles to `failed`
  `transcription_interrupted` on `GET`.
- **Errors:** `423` `vault_locked` while locked; `400` `not_audio` for
  non-audio; `400` `transient_media` for message-level view-once, ephemeral,
  expired or deleted media (hidden/deleted media state or left chat returns
  `404 message not found`); `413` `audio_too_large` (> `PPIPAC_STT_MAX_BYTES`,
  default 20 MiB); `400` `audio_too_long` (> `PPIPAC_STT_MAX_DURATION_MS`,
  default 5 min); `404` for unknown message. Google Speech V1 has stricter
  provider-specific effective caps: 10 MiB and 60 s. Provider errors map to
  stable friendly codes (for example `audio_too_large`, `audio_too_long`,
  `transcription_interrupted`).
- **Provider config:** `PPIPAC_STT_PROVIDER=whisper|gemini|google|mock|none`;
  auto selects local whisper when `WHISPER_BIN` + `WHISPER_MODEL` are set,
  else Gemini when `GEMINI_API_KEY` is set,
  else Google Speech (`GOOGLE_SPEECH_API_KEY` or
  `GOOGLE_APPLICATION_CREDENTIALS`), else disabled. `STT_LANGUAGE`
  (BCP-47-ish hint, empty = auto), `WHISPER_THREADS`,
  `GEMINI_STT_MODEL=gemini-transcribe-1`, `PPIPAC_STT_TIMEOUT_MS=120000`,
  `PPIPAC_STT_MAX_BYTES=20971520`, `PPIPAC_STT_MAX_DURATION_MS=300000`,
  `PPIPAC_STT_CONCURRENCY=2`. Live server logs
  `provider=whisper ready=true`; Gemini free tier is 30 RPM / 300 RPD and may
  use free-tier data to improve products; Google Cloud Speech V1 has 60
  min/month free. Audio bytes, transcripts and API keys are never logged.
- **Media fields:** `Media` gains `waveform` (JSON array of unsigned ints;
  clients send ≤64 normalized 0–100 peaks, server stores as provided without
  length/range validation, or null), `transcription` (decrypted text when ready),
  `transcription_status` (`none|pending|ready|failed|unavailable`),
  `transcription_language`, `transcription_error` (stable friendly code).
- **Privacy/storage:** ffmpeg decodes to 16 kHz mono 16-bit PCM WAV in private
  temp files (mode `0600`, removed immediately); transcript is encrypted at
  rest in encrypted vaults in `transcription_enc` with AAD
  `media.transcription:<media_id>`; legacy plaintext rows auto-encrypt on
  unlock; backup archive includes `transcription_enc` flag; completion
  broadcasts WebSocket `message.updated`.

### Instagram media stream proxy

`GET /api/v1/instagram/media/stream` (`7d843f23`) gives mobile feed/reels an
authenticated stable URL that resolves/fetches Meta's expiring signed CDN URLs
server-side (fixes carrier `UnknownHostException` and stale cached feed URLs).

- **Auth:** `Authorization: Bearer <token>` **or** query signed token
  `account_id`, `user_id`, `token` (`<expires_hex>.<hmac>`: HMAC-SHA256 keyed
  by `BRIDGE_TOKEN` over domain `ppipac-instagram-media-v1` + user id +
  account id + length-prefixed resource key + expiry ms, truncated to 16 bytes
  / 32 hex chars, 24 h TTL) plus the media target (`url`, or
  `shortcode`/`media_id`, optional `index`/`media_index` for carousel items).
  Missing/invalid auth is `401` `invalid_media_token` / `missing bearer
  token`; an expired signed token is `401` `media_token_expired`.
- **Request/response:** forwards optional `Range` (including `206 Partial
  Content` / `416 Range Not Satisfiable` with `Content-Range`/
  `Accept-Ranges`), sends upstream `Accept-Encoding: identity`, caps media at
  512 MiB, connect timeout 5 s / read timeout 20 s, redirects max 3 with DNS
  revalidation per hop. Errors: `400 invalid_media_url` (not allowlisted),
  `502 upstream_expired` (expired signed URL and no bridge refresh),
  `502 upstream_unavailable`, `502 upstream_invalid_response`,
  `502 upstream_too_large`, `403 blocked_media_url`, bridge auth/session
  errors (`instagram_session_expired`, `rate_limited`).
- **SSRF guard:** production requires HTTPS on allowlisted Meta CDN hosts
  (`*.fbcdn.net`, `*.cdninstagram.com`, `*.fbsbx.com`), no URL credentials/odd
  ports, rejects private/loopback literals and DNS answers, revalidates each
  redirect hop; test-only private/loopback HTTP mocks gated by
  `avatar_allow_private_network`.
- **Refresh:** if the upstream URL is expired/transport-failing and
  `shortcode` is present, the server refreshes through the bridge
  `GET /accounts/{id}/instagram/media?shortcode=` (10 min in-memory cache, 256
  entries) and retries once; refresh failure returns `502 upstream_expired`
  unless bridge reports session/rate-limit error.
- **Feed/reels/stories payload enrichment:** all five types
  (`InstagramFeedItem`, `InstagramFeedMedia`, `InstagramPostMedia`,
  `InstagramReelItem`, `InstagramStoryItem`) gain optional `stream_url` +
  alias `media_proxy_url` (absolute
  `<PUBLIC_URL>/api/v1/instagram/media/stream?...` signed URLs). Only
  feed/reel top-level items also gain `shortcode`/`media_id`/`permalink`
  (`https://www.instagram.com/p|reel/<shortcode>/`); stories and media entries
  do not carry `shortcode`/`media_id`/`permalink`. Root media URL fields
  remain as fallback. `Cache-Control: private, max-age=3600, no-transform`.
  Note: `packages/contracts/openapi.yaml` and `packages/contracts/src/index.ts`
  do not yet include the new stream route or these Instagram fields
  (`7d843f23` server-only change); this section documents the current server
  contract.

### Link previews

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/link-preview?url=` | yes | Server-side OpenGraph/Twitter/title metadata and favicon for an absolute `http(s)` URL (JSON; honest error messages) |
| GET | `/api/v1/link-preview/image?url=` | yes | Proxy a preview image or favicon through the server (allowlisted `image/jpeg`, `image/png`, `image/webp`, `image/gif`, `image/x-icon`; `nosniff`; `Cache-Control: private, max-age=1800`) |

Both routes fetch server-side with a strict SSRF guard: only public
`http(s)` targets, no URL credentials, at most 3 redirects (each hop
revalidated, including DNS answers), 5 s timeout, 1 MiB HTML / 2 MiB image
streaming caps, and proxies disabled. Preview images and favicons must be
requested through the image route with the bearer token so the phone never
contacts the third-party host directly. Successful results are cached in memory
for 30 minutes; cache hits are free, misses are rate limited per account.
Since `d33444e`/`fb5ca7f`/`0957ec7`, bare domains without a scheme are accepted
and normalized to `https://` by `parse_request_url` (SSRF validation still
applies); clients linkify the same bare domains and IDN hosts with Unicode-aware
boundaries (punycode for `münich.com`/`české.cz`/`žluťoučký.cz`, no partial
`nich.com` match).

### Rules

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/rules` | yes | List rules in evaluation order |
| POST | `/api/v1/rules` | yes | Create a rule (`name`, `enabled?`, `conditions`, `actions`) |
| GET | `/api/v1/rules/:id` | yes | One rule |
| PATCH | `/api/v1/rules/:id` | yes | Update any rule field |
| DELETE | `/api/v1/rules/:id` | yes | Delete the rule and its run history |
| POST | `/api/v1/rules/:id/enable` | yes | `{enabled}` toggle |
| POST | `/api/v1/rules/reorder` | yes | `{ids}` replaces positions with `0..n` |
| POST | `/api/v1/rules/preview` | yes | Dry-run `conditions` over up to 200 recent messages |
| GET | `/api/v1/rules/:id/runs` | yes | Recent matched runs (`limit`, default 50, max 200) |

Rules evaluate on every ingested message — bridge events, historical imports,
and messages sent from the local UI. Conditions are a versioned JSON group; use
`all` or `any` at each level and an optional `not`:

```json
{"version": 1, "all": [
  {"field": "source", "op": "eq", "value": "telegram"},
  {"field": "text", "op": "contains", "value": "invoice"}
], "not": {"all": [
  {"field": "chat_id", "op": "eq", "value": "…"}
]}}
```

Fields: `source`, `account_id`, `chat_id`, `sender`, `text`, `kind`,
`has_media`, `is_group`, `time_window`. Operators: `eq`, `neq`, `contains`,
`prefix`, `in`, `gt`, `lt`. Matching is linear string/bool/time comparison —
there is no regex, scripting, or network access. `time_window` is UTC `HH:MM` or
`HH:MM-HH:MM` and may wrap midnight.

Actions are ordered:

```json
{"version": 1, "actions": [
  {"type": "add_label", "label": "Finance"},
  {"type": "pin"},
  {"type": "forward", "chat_id": "…"},
  {"type": "webhook", "url": "https://example.test/hook", "secret": "…"}
]}
```

Supported types: `add_label`, `remove_label`, `archive`, `mute`, `pin`, `star`,
`mark_read`, `forward`, `webhook`, `supersede` (mute plus a label). A forward
needs a local destination and the source's send capability; otherwise the run
records `unsupported`. Each action is audited by description (for example
`add_label:Finance`) and never by message text.

`rule_runs` stores only matched runs, at most once per `(rule_id, message_id)`.
Failed actions do not roll back earlier actions; the run keeps an `error` code
and only the failed actions are retried up to three times in the background, so
a retried webhook cannot replay a forward. A forwarded copy carries
`raw_metadata.rule_origin = <rule id>` so the same rule cannot re-trigger on it.

Webhooks are opt-in and short-lived. The request body is JSON with `version`,
`rule`, `message`, and audit `actions`. Every request carries
`X-Ppipac-Timestamp` and `X-Ppipac-Signature: sha256=<hex>`, an HMAC-SHA256 over
`<timestamp>.<body>` with the rule's `secret`. Verify the timestamp freshness
and signature before trusting the payload; the server abandons the call after a
few seconds. Webhook targets must be public `http(s)` URLs: loopback, private,
link-local and single-label hosts are rejected at save time, and redirects are
not followed.

In encrypted mode `conditions` and `actions` are encrypted at rest under
`rule.conditions` / `rule.actions`; the rule `name` stays plaintext for listing.
All rule routes return `423` while the vault is locked.

### WhatsApp

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/whatsapp/pairing` | yes | Recoverable pairing state for the authenticated user (`WhatsAppPairing`, `Cache-Control: no-store`) |
| POST | `/api/v1/whatsapp/session` | yes | Start/resume pairing; optional `{ "phone_number": "420777123456" }` asks for a code instead of a QR; idempotent for same-number active code |
| GET | `/api/v1/whatsapp/status` | yes | Connection state |
| POST | `/api/v1/whatsapp/pairing/refresh` | yes | Explicitly request a fresh code/QR (`phone_number?`, `replace?`); `409 already_linked` without explicit `replace:true`, `429 rate_limited` during cooldown |
| POST | `/api/v1/whatsapp/pairing/subscribe` | yes | Re-emit `whatsapp.pairing_state` + valid `whatsapp.pairing_code` to the authenticated user's WS subscribers and return current state |
| POST | `/api/v1/whatsapp/pairing/abandon` | yes | Abandon unfinished pairing and clear code (alias of `/whatsapp/stop`; connected/reconnecting untouched) |
| POST | `/api/v1/whatsapp/stop` | yes | Abandon an unfinished pairing attempt (never stops a connected account) |
| POST | `/api/v1/whatsapp/logout` | yes | Unlink and delete credentials |
| GET | `/api/v1/whatsapp/contacts` | yes | Synced contacts |

Pairing state is recoverable per user (`bd419f93`). `WhatsAppPairing` carries
`phase` (`idle|starting|code_ready|qr|linked|expired|failed|abandoned|
unavailable`), `active`, `code` (only while `code_ready` and unexpired; never
persisted while expired/invalid and never logged), `phone_number`,
`expires_at`, `retryable`, `error`, `error_code` (`pairing_expired`,
`pairing_timeout`, `already_linked`, `unsupported`, `pairing_rate_limited`,
`pairing_wrong_number`, `pairing_rejected`, `pairing_unavailable`,
`device_removed`, `logged_out`, `network`, …), `device_name`,
`linked_device_name` (real server-provided label, never invented), and
`updated_at`. `POST /api/v1/whatsapp/session` returns
`{status, pairing}`; a same-number active code is not stopped/restarted.
WS replays `whatsapp.pairing_state` and `whatsapp.pairing_code` on subscribe/
reconnect (fields `code`, `phone_number`, `expires_at`, optional `phase`,
`retryable`, `device_name`, `linked_device_name`). Expiry becomes
`phase:"expired"` / `pairing_expired`; timeout/401 wipe creds and surface
`last_error_code`; stop/abandon clears the code; restart reconciliation
reports `unavailable`/retryable. Code is short-lived (`PAIRING_CODE_TTL_MS`,
about a minute in the bridge; clients keep the full TTL, show countdown and
offer explicit refresh rather than silently wiping a live socket).

Pairing semantics (`9253b1a4`): explicit refresh/phone pairing or QR restart
may send `replace:true`, which wipes old registered credentials only on that
explicit action and issues a fresh code/QR; a direct pair without `replace`
when creds are already linked returns `409 already_linked`; automatic reconnect
never wipes credentials. Connection states include `reconnecting` for transient
auto-reconnect/start of registered accounts (`pairing` only unregistered,
`disconnected` only explicit stop/logout; terminal 401/`device_removed`/
`logged_out` become `error` with code and wipe). `GET /status` and status
events carry `last_error_code`, `updated_at` and monotonic `sequence`; the
server drops stale events by sequence and transitions transient
`disconnected`→`reconnecting` then `disconnected` after
`WHATSAPP_DISCONNECT_GRACE_MS` (default 15000 ms), terminal errors immediately.
`start` is idempotent/live-aware, `stop` protects live connected/reconnecting
sessions, `resume` uses the live bridge or stored connected/reconnecting
respecting `logged_out`. Device identity (`1defb6ce`, fixed `6d7823d9`):
`WA_DEVICE_NAME` defaults to `ppipac` (1–32 chars `[A-Za-z0-9 ._-]`, invalid
fails android startup; web pairing unchanged); the WhatsApp bridge sends a
plain tuple `["ppipac","Android","13"]` plus the Baileys 7.2.3 patch
(`services/whatsapp-bridge/patches/baileys+7.2.3.patch`, applied postinstall/
prebuild and copied before `npm ci` in Docker) announcing
`companion_platform_id="1"` and
`companion_platform_display="Android (ppipac)"`; QR uses Android pairing index
9 and DeviceProps `os=ppipac`/ANDROID_PHONE/Android UA. With the web fallback
(`WA_BROWSER=web`) Chrome/Ubuntu iteration is preserved. Existing linked pairs
keep their old label (e.g. Chrome) until a fresh unlink + re-pair; live
WhatsApp acceptance of the Android (ppipac) label is pending device QA.

### Self-update downloads

The API serves the beta client's update feed itself, so it works on whatever
address the client already uses (LAN, Tailscale, tunnel or the public domain):

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/downloads/latest.json` | no | Manifest: `version`, `versionCode`, `apk_url`, `sha256`, `notes`, `required` |
| GET | `/downloads/{file}.apk` | no | Release APK, streamed |

Files come from `DOWNLOAD_DIR` (default `./downloads`). Only `latest.json` and
conservative `*.apk` names are served; directory traversal and other files are
`404`. Responses set `Content-Length`; `latest.json` is
`no-cache`, release APKs are cached briefly. The Android client checks the
manifest at launch and on foreground, then downloads and installs a newer
`versionCode` by itself. `required` defaults to `true`; `false` turns the block
into an Install/Later prompt. `apk_url` may be a relative path such as
`/downloads/app.apk`; the client resolves it against the server that served the
manifest, and verifies `sha256` before opening the installer. Live manifest
(2026-12-30): `0.9.4` / versionCode `64`, `required: false`, APK
`ppipac-mobile-0.9.4-beta.apk` 47,299,470 B, SHA-256
`86a43321e6714e97e1086ddf9357a78647dc5aa52101ddb4c287b5b4741bab46`
(previous 0.9.3 / 63, APK 46,399,658 B, SHA-256
`087ff2df8b2ae9148053c5387e1920abb76a082d4c03e5fbbf8c3b60a43e51b7`; fixes the
0.9.2 Android in-app camera-open crash; no APK change for the OTA republishes).

### JavaScript updates (expo-updates protocol v1)

Releases that change only React code, copy or styles ship as a JavaScript
bundle instead of an APK. The app is built with `expo-updates` and asks:

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/v1/updates/manifest` | no | Protocol v1 manifest for `Expo-Platform` + `Expo-Runtime-Version`; `204` when there is nothing newer |

The response is `multipart/mixed` with a `manifest` part and an empty
`extensions` part, as defined by the
[Expo Updates specification](https://docs.expo.dev/technical-specs/expo-updates-1/).
`runtimeVersion` is the APK's `runtimeVersion` (currently the app version), so
a bundle is only offered to the build that can run it. `Expo-Current-Update-ID`
is honoured: the manifest the client already runs is answered with `204`.
Manifest `5xx` responses are treated as transient by clients (mobile
`80d62aea`); the client does not prompt a same-build reinstall. Current OTA
releases (2026-12-30 later): runtime `0.9.4` serves
`c8552e46-9530-5198-aa16-e232669f1d82` (42 assets, bundle 12,099,322 B,
sha256-b64url `tIRwBKoCuaH4pdP3TLc6fjiUEAnikD73n6FysiHah2g`, created
2026-12-30T12:32:23.256Z; queue-first sending/uncertain retries, poll
redesign, auto-offline + offline unlock, WA reconnecting state; markers
`message.queued`, poll symbols, `decideRestoreFailure`, `offline.unlockLocal`,
`Reconnecting…`, `hasSenderIdentity`, `backup.server`, `offline.outboxSendNow`;
backup `/tmp/opencode/ota-0.9.4-android-backup-pre-offline-poll`). Prior
`0.9.4` OTA `e2b32709-9eed-5ba8-a12d-1c5cf9b47c03` (createdAt
2026-12-30T04:44:01.262Z, bundle 12,070,017 B, sha256-b64url
`pPGGD_RXCYY3CD0mDBQRbV2uc7wnlXu4d0MJQ5TC0Q4`; notifications/replies/quotes/
photo progress/Reels preload/GIF comments/Wookie aliases/Google-only backups/
Drive restore+offload) and earlier `b0fca453…`. Earlier runtime `0.9.3` served
`182f39ff-2dd3-55e5-a0f7-6c1db9aae1d0` (42 assets, bundle 11,609,069 B,
sha256-b64url `LvHXIaVAeF1Coxh9IARzlFln6z7QelMWZIXfHa4VD_M`, created
2026-12-28T20:50:36.711Z, built from `127e9c88`; Instagram feed fixes 1-6 +
Google Drive file backup card; no APK/`latest.json` change; backup
`/home/jachym/ppipac-handoff/zaloha-ota-20261228-215054`; replaces
`b130cff3-60fe-583f-ad27-7c13000cd609`, created 2026-12-28T02:45:34.623Z).
Earlier 0.9.3 record (2026-12-26):
`95d7355e-3f04-57bb-a465-6435dc0cdd7c` (42 assets, bundle 11,205,657 B,
sha256-b64url `Mo-1BGuloKyA0Tfqg6a55ek8D6Tj2MsIVgCUGgGAKLI`, created
2026-12-26T21:52:06.172Z; Pin to chat + flat action sheet — contains
`PinDurationSheet`, `pinMessage`, `pin_limit`, `pinned_messages`,
`pinned_until`, and no `moreOpen`/`overflowOpen`/`hasOverflowActions`/`canMore`;
no APK/`latest.json` change: 0.9.3 / 63 APK 46,399,658 B, `latest.json` sha
prefix `8b99d15f…`; backup
`/tmp/opencode/ota-0.9.3-android-backup-pre-pin`; replaces
`5d509f61-c67f-536d-a7f9-150d3a0ef43a` — 42 assets, bundle 11,156,113 B,
sha256-b64url `OohD8V0GfPP4mw-DToD2ugiWdvl3LZNFQv5YNW5IKvk`, created
2026-12-26T14:15:14.692Z, heart clamp helpers and no `pickCameraPictureSize`,
old backup `/tmp/opencode/ota-0.9.3-android-backup-pre-heart-camera` — which
replaced `90091c39-3e1e-588c-a3ac-3a0edcbbe917` with Snapchat login/source UI —
`snapchat-login`, `snapchat-session`, `signInWithSnapchat`, 42 assets, bundle
11,157,091 B, sha256-b64url
`epv-TRuatN7AtOuogtS9A7-PlhaKZPGezm7Vzy9ZRr0`, created
2026-12-26T00:43:09.338Z — and the earlier 0.9.3 manifest
`a2c61ffc-520f-51ac-a05d-2cf4a3f1ea90`; old 0.9.2/0.9.1 manifests still serve
200); runtime `0.9.2` serves `8dfcb3a7-222f-58c8-a5f9-65de2a32402e`; runtime
`0.9.1` serves `6bce6741-cac2-5443-a762-b8ca1162c09f`; runtime `0.9.0` serves
`ab1e32bb-f601-5941-a947-87810d191219`. APK 63 is required for native changes
in 0.9.3 (hardened patched `expo-camera` Android camera-open path; 0.9.2 added
ultra-wide support); no APK/`latest.json` change for the Snapchat UI/heart/
camera/pin OTA republishes; runtime 0.8.0 OTA `40d08070-6970-5840-a486-883b2ee42619`
remains untouched.

Files live in `DOWNLOAD_DIR/ota/<runtime>/<platform>/`; the bundle and assets
are ordinary immutable files served from `/downloads/ota/...`. Publish with:

```sh
DOWNLOAD_DIR=/home/jachym/web/site/downloads \
  node apps/mobile/scripts/publish-ota.mjs
```

The client downloads the ~11 MB bundle in the background and applies it on the
next launch; Android never shows an installer prompt. Native
changes still need a new APK (bump `versionCode` **and** `runtimeVersion` so
the old bundle stops matching), published through `latest.json`.

## WebSocket

`GET /api/v1/ws?token=<session-token>` → `101 Switching Protocols`.

Browsers cannot set an `Authorization` header on a WebSocket handshake, hence
the query token. Keep session lifetimes short and redact the query from proxy
logs.

#### Subscribable events

The WebSocket event stream includes the following event types. Clients should
handle unknown event types gracefully and rely on `/sync` for a durable log.

| Type | Data | Meaning |
| --- | --- | --- |
| `ready` | `version`, `protocol` | Connection accepted |
| `message.new` | `message` | New incoming/outgoing message |
| `message.updated` | `message` | Edit, status, reaction, or pin change |
| `message.deleted` | `message_id`, `chat_id`, `deleted_at`, `deleted_reason` | Soft delete |
| `chat.updated` | `chat` | Title, unread count, last activity, or `pinned_messages` |
| `chat.deleted` | `chat_id` | Chat removed (for example with its bridge account) |
| `account.updated` | `account` | Bridge account connection state change |
| `connection` | `account_id`, `source`, `status` (`connected\|reconnecting\|pairing\|disconnected\|error`), `connected`, `last_error`, `last_error_code`, `updated_at`, `sequence`, `remote_account_id`, `qr`, `expires_at` | Per-account connection state change (including WhatsApp `reconnecting`; stale events dropped by monotonic `sequence`) |
| `poll.updated` | `message_id`, `chat_id`, `poll` | Poll state change |
| `receipt` | `chat_id`, `message_ids[]`, `status`, `timestamp` | Sent/delivered/read, or `failed` when the bridge's send was rejected |
| `presence` | `chat_id`, `user_id`, `status`, `timestamp` | Online/offline |
| `typing` | `chat_id`, `user_id`, `is_typing`, `timestamp` | Typing indicator |
| `whatsapp.qr` | `qr`, `expires_at` | Pairing QR payload |
| `whatsapp.pairing_code` | `code`, `phone_number`, `expires_at`, optional `phase`, `retryable`, `device_name`, `linked_device_name` | 8-character code for "Link with phone number" (replayed while valid) |
| `whatsapp.pairing_state` | `WhatsAppPairing` | Pairing phase/state change or WS replay after connect/subscribe (`phase`, `active`, `code`, `phone_number`, `expires_at`, `retryable`, `error`, `error_code`, `device_name`, `linked_device_name`, `updated_at`) |
| `whatsapp.status` | WhatsApp status object | Bridge connection changed |
| `vault.locked` | `{}` | DEK dropped; data routes return `423` until unlocked |
| `vault.unlocked` | `{}` | DEK available again |
| `scheduled.updated` | `id`, `status`, `send_at`, `last_error` | Queue state changed (no text) |
| `reminder.due` | `id`, `message_id`, `chat_id`, `due_at` | A reminder is due; nothing is sent |
| `user.updated` | `user_id`, `username`, `display_name` | A person changed their display name; sent to them and to people whose open vault holds a ppipac chat with them (a locked one catches up at unlock) |
| `error` | `code`, `message`, `request_id` | Recoverable stream error |

## Beta multi-source API

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/sources` | yes | List source metadata (id, label, capabilities, credential fields, docs URL) |
| GET | `/api/v1/accounts` | yes | List the user's bridge accounts |
| POST | `/api/v1/accounts` | yes | Create a new bridge account; validate and encrypt credentials |
| PATCH | `/api/v1/accounts/{id}` | yes | Update account display name |
| DELETE | `/api/v1/accounts/{id}` | yes | Stop and delete a bridge account; removes its chats, messages and media |
| POST | `/api/v1/accounts/{id}/start` | yes | Start a bridge account |
| POST | `/api/v1/accounts/{id}/stop` | yes | Stop a bridge account |
| POST | `/api/v1/accounts/{id}/login/start` | yes | Start interactive sign-in (Telegram/Discord/Instagram/Snapchat); Snapchat returns `browser_required` + `login_url`, `user_agent`, `cookie_domains` |
| POST | `/api/v1/accounts/{id}/login/verify` | yes | Finish interactive sign-in; Snapchat accepts `cookies`/`user_agent`/`storage_state` (or `credentials`), validates them in a throwaway Chromium context and stores the encrypted session |
| POST | `/api/v1/accounts/{id}/logout` | yes | Log out of a bridge account |
| POST | `/api/v1/chats/{id}/polls` | yes | Create a poll in a chat |
| GET | `/api/v1/chats/{id}/participants` | yes | List group members for `@` mentions |
| GET | `/api/v1/messages/{id}/poll` | yes | Get current poll state of a message |
| POST | `/api/v1/messages/{id}/vote` | yes | Vote on a poll |
| POST | `/api/v1/messages/{id}/poll/close` | yes | Close a poll on a message |
| GET | `/api/v1/messages/starred` | yes | List saved (starred) messages |
| GET | `/api/v1/messages/{id}/context?before=25&after=25` | yes | Load a message with older/newer neighbours for jump-to-message |
| POST | `/api/v1/chats/direct/from-message` | yes | Open or reuse a 1:1 direct chat with a group message's sender `{message_id}` |
| POST | `/api/v1/messages/{id}/star` | yes | Save/unsave a message; omit `starred` to toggle |
| POST | `/api/v1/messages/{id}/pin` | yes | Pin a message (24 h / 7 d default / 30 d) or unpin with `{pinned:false}`; see [Pinned messages](#pinned-messages) |
| DELETE | `/api/v1/messages/{id}/pin` | yes | Unpin a message (alias) |
| GET | `/api/v1/search?q=…` | yes | Search the authenticated user's messages |
| POST | `/api/v1/chats/{id}/snooze` | yes | Hide a chat until a time `{until}` |
| DELETE | `/api/v1/chats/{id}/snooze` | yes | Return a snoozed chat to the inbox |
| POST | `/api/v1/chats/{id}/leave` | yes | Leave a group on the source network and tombstone it locally |
| GET | `/api/v1/scheduled?status=` | yes | List queued messages (owner, decrypted) |
| POST | `/api/v1/scheduled` | yes | Queue a message for later delivery |
| PATCH | `/api/v1/scheduled/{id}` | yes | Move a pending message to another time |
| DELETE | `/api/v1/scheduled/{id}` | yes | Cancel a pending message |
| POST | `/api/v1/scheduled/{id}/retry` | yes | Re-queue a failed message immediately |
| POST | `/api/v1/messages/{id}/remind` | yes | Create a reminder `{at,note?}` |
| GET | `/api/v1/reminders?include_done=1` | yes | List reminders |
| PATCH | `/api/v1/reminders/{id}` | yes | Reschedule, annotate, or complete a reminder |
| DELETE | `/api/v1/reminders/{id}` | yes | Delete a reminder |

Chat/list query filters: `source`, `account_id`, `thread_id`, `include_snoozed`
(`1` also returns chats whose snooze is still in the future; `/bootstrap` always
includes them).

Account session lifecycle: `POST /api/v1/accounts/{id}/stop` and `/logout` are
explicit user actions; they mark the account user-disconnected under the
per-account session lock, which is held across the bridge call so a late
`connection: connected` event cannot revive the row. `POST
/api/v1/accounts/{id}/start` and a successful interactive login clear that
marker. Failed starts expose `last_error_code`; Meta starts now populate it
(`login_required`, `rate_limited`, `temporarily_unavailable`, `bridge_error`).
On vault unlock, Meta accounts with stored credentials auto-resume even from
a legacy `disconnected` state unless the user explicitly stopped them;
transient start failures are retried on the next unlock while permanent
auth/config failures stay stopped. For sends (`POST /api/v1/chats/{id}/messages`
and the scheduler), an explicit inactive-session rejection from the account
bridge (for example `Meta account session is not active`) triggers a
single-flight lazy session start, waits for connected status and retries the
same stored request/row/`client_id` at most once; the total wait is bounded by
`SEND_SELF_HEAL_TIMEOUT_MS` (default `15000`, allowed `100..19000` ms). It
never overrides an explicit user stop and never inserts a duplicate message
row. The internal `bridge_accounts.user_disconnected` column/flag is not part
of the public account payload. Rules-engine forward/caption sends do not use
this lazy self-heal yet.

Source-aware poll capabilities (`ea616e21`, 2026-12-31): `Source::poll_capabilities`
and `Poll::normalize_for_source` define which sources can close/expire native
polls and whether the provider reports closed/expiry. WhatsApp polls are
always open/votable (`can_close=false`, `can_expire=false`,
`provider_closed=false`, `provider_expiry=false`); Telegram supports
close+expiry (user-mode MTProto accounts cannot close native polls — only bot
accounts); Discord has `can_close=false`, `can_expire=true`,
`provider_closed=true`, `provider_expiry=true`; Slack has `provider_closed=true`
(no close/expiry); Matrix has `can_close=true` + `provider_closed=true` (no
expiry); Instagram has `provider_closed=true` + `provider_expiry=true` (no
close/expiry); Facebook/Snapchat/SMS/local have none. `POST
/api/v1/messages/{id}/poll/close` requires the source/owner and a successful
bridge close; unsupported/denied closes return `409` (or bridge error) with
**no local state mutation**; `POST /api/v1/chats/{id}/polls` and message send
reject unsupported `expires_at`; merge no longer ORs stale closed/expiry flags;
`heal_stale_polls` repairs stored stale closed/expired rows on unlock/startup
(re-encrypt safe) and broadcasts `message.updated`.

### Pinned messages

Pinning messages inside a chat shipped in `bc494cd` and was hardened in
`e46d8e5`. Only sources advertising `capabilities.pin` support it (WhatsApp
only today). Fields:

- `Capabilities.pin: boolean` — false for other sources and local rooms.
- `Message.pinned_at`, `Message.pinned_until`, `Message.pinned_by` — each
  `RFC3339 | null`; `pinned_by` is the local user id for client pins or the
  network actor id/name for inbound pins.
- `Chat.pinned_messages: PinnedMessageSummary[]` — active pins only, newest
  first, at most 3 (`[]` when none):
  `{id, sender_id?, sender_name?, snippet, kind, pinned_at, pinned_until,
  pinned_by?}`. `snippet` is text/caption truncated to ~120 chars or a media
  kind label; view-once captions are never exposed (generic "View-once
  photo/video" style labels). Pin columns are additive DB columns.

`POST /api/v1/messages/{id}/pin` requires a JSON body (send `{}` even for
defaults):

```json
{ "pinned": true, "duration_seconds": 604800 }
```

`pinned` defaults to `true`; `duration_seconds` is `86400`, `604800` (default)
or `2592000`, and is ignored when unpinning. `DELETE
/api/v1/messages/{id}/pin` is the unpin alias. Both return the updated
`Message` and broadcast `message.updated` + `chat.updated`. Errors:
`400 bad_request` (deleted/system message, invalid duration, unsent message or
missing chat remote id), `401 unauthorized`, `409 unsupported_capability`
(capability false), `409 pin_limit` (max 3 active pins per chat; pin count →
bridge → store is serialized per chat), and bridge failures mapped as `403
forbidden` / `pin_failed`, `400`, `404`, `409`, `423`, `429` or `502`. The
server sends `{remote_id, message_remote_id, pinned, duration_seconds,
sender_remote_id?, from_me}` to the WhatsApp bridge and stores the pin only
after the bridge accepts it. Expired pins (`pinned_until <= now`) are cleared
by the scheduler tick and on bootstrap/sync/chat reads, bumping `updated_at`
and broadcasting `message.updated` + `chat.updated`. Compact sync responses
keep the pin fields and `pinned_messages` summaries.

### Quoted replies, GIF comments and contact aliases

- **Quoted reply previews (`585b5e8e`, `ae94eff4`):** messages gain
  `reply?: MessageReplyPreview` hydrated in batches of 100, same-chat, across
  list/context/sync/bootstrap/starred/search/export/get_message/broadcasts:

```ts
MessageReplyPreview {
  id?: uuid
  direction?: "incoming" | "outgoing"
  sender_id?: string | null
  sender_name?: string | null
  kind?: MessageKind
  text?: string | null          // capped ~200 chars
  media?: { kind: string; mime_type?: string | null; width?: number | null; height?: number | null }
  deleted: boolean
  created_at?: string | null
}
```

  Deleted/hidden quoted messages become `{id, deleted:true}`; view-once
  content is redacted. `raw_metadata.quoted_snapshot` (and
  `reply_to_remote_id`) are accepted/stored from bridges (WhatsApp
  `extractQuotedSnapshot` unwraps ephemeral/view-once, keeps media kind/MIME
  only), included in the compact allowlist and OpenAPI; clients prefer the
  snapshot and fall back to lazy `messageContext(id,0,0)` resolution.
- **GIF comments (`169d6d38`):** `Message.gif_url?: string|null` (or comment
  payload where applicable) from bridge-meta `giphy_media_info` (prefers
  `first_party_cdn_proxied_images.fixed_height.url`, falls back to static,
  https-only, trimmed, 4096 cap; text-only comments have `null`). Rendered by
  mobile comments sheet; composer GIF upload is unsupported; web/desktop have
  no comments UI.
- **Contacts/names (`039bc4d0`, `33f6ddce`, `0f435416`):** contacts gain
  `alias_ids?: string[]` from `chat_aliases` plus `name_source` (`saved` /
  `verified` / `notify`), `saved_name`, `verified_name`, `notify_name`;
  precedence `saved > verified > notify`, never overwrite saved with notify,
  never display `username`/opaque tokens; saved/verified updates refresh
  contact/direct chat title (unless `title_custom`) and existing
  `messages.sender_name` (broadcasts `contact.updated`, `chat.updated`,
  `message.updated`); idempotent backfill repairs names. Bridge app-state
  contact sync failure clears only `app-state-sync-version` for the collection
  + resyncs fresh snapshot up to 5 retries/backoff.

### Snapchat experimental source

`snapchat` (`e0f9d29`, `9c2d019`, `72142a7`) is an experimental, opt-in source
served by `services/snapchat-bridge` on loopback `18103`
(`BRIDGE_SNAPCHAT_URL`, `BRIDGE_TOKEN_SNAPCHAT`, `BRIDGE_SNAPCHAT_PORT`).
`GET /api/v1/sources` advertises `Snapchat` with text, media (images/videos)
and quote replies only: `attachments`, `reactions`, `threads`, `edits`,
`deletes`, `native_polls`/`native_poll_create`, `local_polls`,
`read_receipts`, `typing`, `presence`, `voice`, `stickers`, `mentions` and
`private_reply` are `false`.

Credentials are optional and stored encrypted by the server as
`{cookies, user_agent, storage_state?}`. Cookie input accepts a cookie object
array, a `name -> value` map, a raw `Cookie` header string or a
`storage_state.cookies` list; non-Snapchat cookies are rejected and host-only
`__Host-*` cookies keep bare hosts (`__Host-sc-a-auth-session` is pinned to
`accounts.snapchat.com`, parent cookies stay `.snapchat.com`). `POST
/api/v1/accounts` accepts an empty `credentials: {}` so a browser sign-in can
finish the account:

1. `POST /api/v1/accounts/{id}/login/start` returns
   `state:"browser_required"` with `detail`, `login_url`
   (`https://accounts.snapchat.com/v2/login`), a desktop Chrome `user_agent`,
   and `cookie_domains` (for example `accounts.snapchat.com`,
   `web.snapchat.com`, `.snapchat.com`, `www.snapchat.com`). Server timeout is
   30 s (`BRIDGE_LOGIN_TIMEOUT`).
2. The client signs in through Snapchat Web (mobile WebView; web/desktop paste
   the signed-in browser cookies or storage state) and sends `POST
   /api/v1/accounts/{id}/login/verify` with `cookies`, optional `user_agent` and
   `storage_state` (a full `credentials` object is also accepted). The sidecar
   validates them in a throwaway Chromium context on `web.snapchat.com`,
   extracts the Snapchat user id and returns the vaultable
   `{mode:"user", cookies, user_agent, storage_state?}` blob. Empty/missing
   cookies return `400`; a rejected session returns HTTP 200 with
   `state:"error"` and `code:"login_rejected"`; browser failures return a
   retryable `state:"error"` with `code:"browser_unavailable"` (transport
   failures map to `502 bridge_unavailable`). Server timeout is 75 s
   (`BRIDGE_LOGIN_VERIFY_TIMEOUT`). On `state:"error"` the account row moves to
   `error` (`login_failed`, or `temporarily_unavailable` for retryable
   browser/session-launch codes) so Reconnect is not left pretending progress.
   On `state:"connected"` the server stores the encrypted credentials, clears
   any user-disconnected marker and starts the bridge in the background; the
   public login response never contains the stored credentials blob.
3. `POST /api/v1/accounts/{id}/logout` clears credentials and stops the
   account as usual.

Inbound Snapchat `message` events use the standard chat/message shape with
`source:"snapchat"`: text, saved chat media and snaps map to `image`/`video`
(snaps carry `view_once:true`); `raw_metadata.snapchat` carries `content_type`,
`decrypted`, `from_me` and placeholder markers (`placeholder:true`, `reason`)
when a payload-less mobile-only snap or decrypt/download/upload failure cannot
produce media. Payload-less snaps become placeholder text events that keep
`view_once:true`, never fake media. Self-authored messages sent from another
device arrive as `message` events with `direction:"outgoing"`,
`sender_remote_id` equal to the account's own user id (`remote_account_id` /
`raw_metadata.snapchat.from_me:true`) and `status:"sent"`; the server stores
them as outgoing rows without duplicating the local send or incrementing
unread/notifications. The bridge emits only local delivery `receipt` events
(`status:"sent"`) for confirmed own sends (never read/view receipts). The
server buffers unmatched `receipt` events per account for 120 s (512 entries
max) and applies them when the message row gains the remote id (send response,
self echo, scheduler, caption split or rule-forward via the shared registry);
status promotion is idempotent, forward-only, and out-of-order receipts keep
the furthest status.

Snapchat v1 limits: no stories; no reactions, edits, deletes, polls, typing,
presence, mentions, voice/stickers/attachments, view-once sending or new
conversations; messages while the bridge is offline are missed (restart
re-baselines, no persistent cursor); `client_id` send idempotency is in-memory
only (10-minute TTL / 2000 entries, lost on restart); outgoing media replies
carry the quote only through a non-empty caption follow-up (`sendMediaMessage`
has no quote argument). The sidecar does not mark snaps viewed (Cloakchat
tests observed no `openedBy` change, though Snapchat may still server-block or
return payload-less snaps).

`GET /messages/starred` accepts `limit` (1–200, default 50) and `offset`.
`has_more` is exact (the server fetches one extra row) and `next_offset` is the
offset for the next page.

`GET /search` accepts `q` (required), `source`, `account_id`, `chat_id`,
`kind`, `has_media`, `starred`, `is_group`, `since`, `until`, `limit`
(1–200, default 50), `offset`, and `include_deleted=1`. `since`/`until` accept
RFC 3339 or epoch milliseconds, inclusive. Results are scoped to the
authenticated user's storage for every role; there is no owner-only backdoor.

The server keeps a per-user in-memory FTS5 trigram index, built after unlock and
dropped on lock, logout, or shutdown. It is never written to disk and never
contains ciphertext. Queries of three or more characters use the index; shorter
queries and index failures fall back to the bounded decrypt scan (newest 5,000
rows). A response carries `mode` (`index` or `scan`) and
`indexed_messages` so clients can be honest about coverage.

`messages` is the backwards-compatible result list, ranked by exactness, then
match count, then recency. `snippets` maps message id to plain text around the
match, with `\u0001`/`\u0002` around the highlighted span — never HTML. `chats`
maps chat id to `{id,title,kind,source,account_id}` so results render without a
separate chat list. `has_more` and `next_offset` support paging. Since
`0957ec7` query ranking folds NFD and special diacritics to ASCII equivalents
(mobile/web mirror it via `foldSearchText`), and the inbox no longer matches
account `display_name` or source labels (an Instagram account display name
previously matched every Instagram chat); `/directory/search` drops
non-matching bridge results instead of appending them. Desktop search folding
and contact-name/contact-map parity remain gaps.

An empty `q` is `400`. A filtered query with no hits returns empty maps/lists.
A locked vault returns `423`. While the index is still building the server
returns `409 index_building` with `error.retry_after_ms` and a `Retry-After`
header; retry the same request after that delay.

`GET /messages/{id}/context` returns `{message, before, after,
has_more_before, has_more_after}`. Neighbours are oldest-first and hide deleted
content; `before` and `after` are capped at 200.

### Private replies

`POST /api/v1/chats/direct/from-message` `{message_id}` opens or reuses a 1:1
direct chat with the sender of an incoming group message. It requires the source
to advertise `private_reply` (currently only WhatsApp), loads the message and
chat from the caller's own vault, and rejects other users' messages (404),
deleted or outgoing messages, direct/channel chats (400), unresolvable senders
(`400 cannot_open_direct`) and sources/accounts without the capability
(`409 unsupported_capability`). The sender JID is normalized (device suffix
dropped, legacy `@c.us` mapped to `@s.whatsapp.net`) and matched against
existing direct chats through LID/PN aliases in both directions; when none
exists a direct chat is created with the contact/participant name, push name,
phone or numeric user-part fallback as its title, and `chat.updated` is
broadcast. Repeated calls return the same chat. The response is the chat DTO.
Known limitation: a DM whose stored remote id is still LID-only is not resolved
to its phone JID before sending through the bridge.

Native cross-chat quoting is supported (`c38b114f`, `2c47fbcd`, `ab66ea4e`):
send `private_reply_message_id` (the id of the incoming group message in
another group chat) on `POST /api/v1/chats/{id}/messages` or
`POST /api/v1/scheduled` in the direct chat with that sender. It is mutually
exclusive with `reply_to` (`400 invalid_private_reply` when combined or when
the source message/chat is missing, deleted, hidden, left, lacks a network id,
or the DM has no peer). The server validates the target is a direct chat of
the same WhatsApp account, the source is an incoming group message in another
group, the sender is not you, and the DM peer matches the source sender through
LID/PN aliases; errors are `private_reply_not_direct`,
`private_reply_not_group`, `private_reply_self` (400) and
`private_reply_peer_mismatch` (403), and `invalid_private_reply` (400, also for
combined `reply_to`, missing/deleted/hidden/left source, missing network id, or
target/source belonging to different accounts). Sources/accounts without
`capabilities.private_reply` or cross-network capability return `409
private_reply_unsupported` with `details: {"source":"…","fallback":
"text_prefix"}` so clients can fall back once to a clean localized plain-text
quote prefix without a raw `> Sender:` block. On success the stored message has
a real cross-chat `reply_to` plus encrypted `raw_metadata.quoted_snapshot`
carrying `private_reply:true`, bounded `source_chat_id`/`source_chat_title`,
`source_sender_id`/`source_sender_name`, `source_message_id`/
`source_remote_id`/`source_kind`/`source_text_snapshot` and media/view-once/
deleted flags (view-once/deleted content redacted; sender/group/text capped).
Hydration allows the flagged cross-chat target and exposes flat reply source
fields; same-chat replies are unchanged. The bridge payload carries
`reply_to_chat_remote_id`, `reply_to_participant` and sanitized
`reply_to_snapshot`; the WhatsApp bridge builds explicit `contextInfo`
(`stanzaId`, source `remoteJid`, `participant`, sanitized `quotedMessage`),
prefers cache hits and falls back to the snapshot on cache miss (including
synthetic poll quote keys), with view-once/deleted/media-safe snapshots. Web,
mobile and desktop render native quote cards with source sender·group and
tap-to-jump; legacy stored `> ...` messages render as a styled blockquote.
Desktop has no scheduled `private_reply_message_id` flow yet; real-device QA is
pending. Clients persist the same `client_id` when retrying a private reply so
a 409 fallback is sent once.

### Snooze, send later, reminders

Snooze is local chat state: `POST /chats/{id}/snooze` `{"until"}` sets
`snoozed_until` and the chat leaves the default inbox until that time;
`DELETE /chats/{id}/snooze` returns it immediately. `/bootstrap` always includes
snoozed chats so a reload does not lose them.

`POST /chats/{id}/leave` leaves a group on the source network (WhatsApp
`groupLeave`, Instagram thread leave, Discord group-DM delete; local rooms are
only hidden) and records `left_at` on the chat. A refused bridge call leaves the
chat in place and returns its reason; after success the chat is omitted from
`/chats`, `/bootstrap` and `/sync`, and a reconnect event cannot resurrect it.

Scheduled messages are queued server-side. `POST /scheduled`
`{chat_id,text?,media_ids?,reply_to?,private_reply_message_id?,thread_id?,
send_at,idempotency_key?}` returns `201`; `private_reply_message_id` is the
native cross-chat quote source (see [Private replies](#private-replies); same
validation/409 fallback as direct send, mutually exclusive with `reply_to`,
and stored encrypted in the scheduled row). The key is scoped to the user, so replaying it returns the same
row. `send_at` must be in the future and within one year. `PATCH` moves a
pending row; `DELETE` cancels it; `POST /scheduled/{id}/retry` re-queues a
failed row. The worker sends through the normal bridge path, then stores the
message with the scheduled id (so a crash between local insert and bridge send
does not duplicate the local row) and emits `message.new` plus
`scheduled.updated`. Bridge errors become `failed` with a short code. Delivery
is at-least-once: a transport timeout retry can duplicate remotely.

Encrypted users keep scheduled text and reminder notes encrypted at rest; the
worker only reads them while the vault is unlocked and never extends the unlock
window. A locked vault parks the row as `blocked_locked` ("will send when
unlocked") and unlock wakes the worker. The operator can still see
`user_id`, `chat_id`, and `send_at` metadata. `GET /scheduled` returns `423`
while an encrypted vault is locked.

Known gap (2026-12-31): scheduled rows do not persist or forward mentions;
`POST /scheduled` / `PATCH` bodies and the scheduler build
`mentions: []`, `mention_all: false` (`apps/server/src/scheduler.rs`), so a
scheduled group message that referenced `@user`/`@all` is delivered as plain
text without mention metadata.

Reminders never send anything: `POST /messages/{id}/remind` `{at,note?}` fires
`reminder.due` when due (`GET /reminders`; `PATCH` reschedules, annotates, or
completes; `DELETE` removes). Moving the due time or reopening a reminder
clears `fired_at`, so it can notify again. A scheduled row with a transient
error is requeued for up to five attempts before it is marked failed; a
periodic recovery pass reclaims rows stranded in `sending` by a crash.

A fresh database starts with `setup_complete = false`, `user_count = 0`, and
`registration_open = true`. The web app calls the public endpoint first:

```http
GET /api/v1/instance
```

```json
{
  "setup_complete": false,
  "public_url": "http://127.0.0.1:8080",
  "max_users": 0,
  "user_count": 0,
  "registration_open": true,
  "version": "0.1.0"
}
```

`GET /api/v1/instance` is public and contains no secrets. `max_users` is an
optional account cap; `0` means unlimited. `registration_open` is `true` when
`max_users` is `0` or `user_count < max_users`. `PUBLIC_URL` seeds `public_url`
before setup; `MAX_USERS` seeds the optional cap (default `0`, unlimited; any
positive `u32` is an explicit cap). Once setup runs, the database values win.

When `setup_complete` is false and no users exist, the web app posts:

```http
POST /api/v1/setup
Content-Type: application/json

{
  "public_url": "https://chat.example.com",
  "max_users": 0,
  "username": "admin",
  "password": "…",
  "storage_mode": "encrypted",
  "vault": { "…": "same client-generated vault as /auth/register" }
}
```

`201` returns the normal auth shape, with `"role": "owner"` on the user and a
session token. The first account is always the owner.

- `public_url` must be an absolute `http` or `https` URL with a host. It must
  not contain credentials, a query, or a fragment; trailing slashes are trimmed
  before it is stored. It is the address people use for display and links.
- `max_users` is optional: omitted or `null` keeps the seeded `MAX_USERS` value
  (default `0`, unlimited); `0` sets unlimited; a positive integer (up to
  `u32::MAX`) sets an optional cap.
- Setup can run only once. A second call returns `409` with
  `error.code = "already_setup"`.

The owner changes settings later:

```http
PATCH /api/v1/instance
Authorization: Bearer pp_…

{ "max_users": 3 }
```

Both fields are optional; omitted fields (or `null`) keep their value. Use
`"max_users": 0` to remove the cap (unlimited). Non-owners get `403`. The response is the same
shape as `GET /api/v1/instance`.

### Registration limit

Desktop and mobile clients keep using `POST /api/v1/auth/register`; they do not
need `/setup`. The web app uses `/setup` because it also needs to collect the
domain and optional user limit.

The server enforces an explicit cap on every registration:

- `user_count == 0`: the first account is created as `owner`.
- `max_users > 0` and `user_count >= max_users`: `403` with
  `error.code = "registration_closed"` and a message telling the user to ask
  the owner to raise or remove the limit. No user row or directory is created.
- Otherwise (including any `max_users == 0`): the account is created as `user`.

`max_users = 0` is the default and means unlimited accounts. The owner can set
a positive cap, raise it, or set it back to `0` from the web settings or
`PATCH /api/v1/instance`.

### Public URL vs internal URL

`public_url` is the address people use (for example
`https://chat.example.com`). It is stored per instance and exposed by
`GET /api/v1/instance`.

`INTERNAL_URL` is a server-only setting for the WhatsApp bridge
(`http://127.0.0.1:8080` locally, `http://server:8080` in Docker Compose). The
bridge must call the server directly because reverse proxies block
`/internal/*`; it must never use `public_url`. `POST /api/v1/whatsapp/session`
sends `{INTERNAL_URL}/internal/bridge/events` and `INTERNAL_URL` to the bridge.

The pairing code is requested on the first `qr` update; see [WhatsApp](#whatsapp)
for the recoverable pairing state/endpoints. `POST /whatsapp/session` with
`phone_number` returns `202` `{status, pairing}` and pushes the code while
valid. `{"restart": true}` requests an explicit fresh attempt (idempotent for
an already active same-number code); a request carrying `phone_number` starts
or refreshes that phone pairing. Neither the server nor the bridge guesses a
country code: the mobile app resolves a locally typed number (for example
`792 266 256` in Czechia) against the device locale and sends the digits with
the prefix.

The bridge asks for the code on the first `qr` update, not right after
`makeWASocket`: Baileys can only send that node once the WhatsApp handshake is
done, so an eager call fails with `Connection Closed`. While a code is pending
the bridge does not forward QR images; if the handshake never reaches that
point it reports `last_error` after 30 seconds/`pairing_timeout`.

Baileys writes the phone into the credentials before it sends the pairing
request, so a request that fails leaves a half-paired identity behind. The
bridge drops `me`/`pairingCode` whenever it loads unregistered credentials or
the socket closes, and a `loggedOut` disconnect deletes the stored credentials
(`DELETE /internal/users/{id}/whatsapp/creds`) so pairing can start clean.

## Examples

### Register (encrypted mode)

The client generates everything key-related. The PIN and KEK never leave it.

```http
POST /api/v1/auth/register
Content-Type: application/json

{
  "username": "alice",
  "password": "correct horse battery staple",
  "storage_mode": "encrypted",
  "vault": {
    "version": 1,
    "mode": "encrypted",
    "kdf": {
      "algo": "argon2id",
      "salt_b64": "c2FsdHktc2FsdA==",
      "m_cost": 65536,
      "t_cost": 3,
      "p_cost": 1
    },
    "wrapped_dek_b64": "…",
    "verifier_b64": "…"
  }
}
```

```json
{
  "user": {
    "id": "2f1c…",
    "username": "alice",
    "storage_mode": "encrypted",
    "role": "owner",
    "created_at": "2026-12-02T18:00:00Z"
  },
  "token": "pp_…"
}
```

Plain storage mode has been removed (`2d668da2`): only
`"storage_mode":"encrypted"` with an encrypted `vault` is accepted (omitting
storage_mode also requires an encrypted vault). Sending plain or omitting the
vault returns `400 encrypted_required`; the UI no longer offers an unencrypted
choice. Legacy plain rows from older databases are flagged and cannot log in:
normal login/session returns `403 plain_migration_required` until the client
completes one-time `POST /api/v1/auth/migrate-storage` with the account
password, a new encrypted vault and the raw DEK matching its verifier (`409
already_encrypted` if already migrated, `409 vault_mismatch` if a different
migration vault was already written). The migration encrypts existing plaintext
storage with that DEK and clears the flag.

### Login and unlock

```http
POST /api/v1/auth/login
{ "username": "alice", "password": "…" }
```

```json
{
  "user": { "…": "…" },
  "token": "pp_…",
  "vault": { "version": 1, "mode": "encrypted", "kdf": { "…": "…" }, "wrapped_dek_b64": "…", "verifier_b64": "…" }
}
```

The client derives the KEK from the PIN, unwraps the DEK, then:

```http
POST /api/v1/auth/unlock
Authorization: Bearer pp_…
Content-Type: application/json

{ "dek_b64": "base64 of 32 raw bytes" }
```

`200 { "unlocked": true }`. Wrong DEK → `401`. The DEK is held in memory and
auto-zeroized after the account's `system.auto_lock_minutes` idle window
(`0` disables the idle lock; the `UNLOCK_IDLE_MINUTES` env only seeds the
default at registration). Never send it over plain HTTP.

A client that opened an older vault may re-wrap the same DEK with today's
Argon2id cost and store the result:

```http
PUT /api/v1/auth/vault
Authorization: Bearer pp_…
Content-Type: application/json

{ "vault": { "version": 1, "mode": "encrypted", "kdf": { "…": "…" }, "wrapped_dek_b64": "…", "verifier_b64": "…" } }
```

`200 { "vault": { … } }`. The vault must currently be unlocked, the verifier
(HMAC of the DEK) must be unchanged, and `kdf.kek_source` cannot switch, so a
stolen session token alone cannot replace the vault or lock the owner out.
`423` when locked, `400` for any other mismatch.

### Send a message

```http
POST /api/v1/chats/8b2…/messages
Authorization: Bearer pp_…
Content-Type: application/json

{
  "text": "See you at 18:00",
  "media_ids": [],
  "reply_to": null,
  "view_once": false,
  "client_id": "local-outbox-entry-123"
}
```

Response `201` is the stored `Message`. For WhatsApp chats the server forwards
it synchronously: when the bridge accepts the send with a non-empty remote id
(or for local/Snapchat local-sent rows) the row is promoted to `status:"sent"`
immediately (`accepted_send_status`, `82adaba2`; receipts later promote to
delivered/read) and the response/WS carries no `dispatch_uncertain`. A bridge
that returns no remote id leaves the row `pending` with `dispatch_uncertain:
true` until a receipt or the scheduler's unconfirmed expiry settles it; bridge
unavailable returns `status:"failed"` (UI offers retry). Local chats are
always `sent`. In a local 1:1
room `media_ids` is accepted (one attachment): the attachment is copied into the
peer's vault as a fresh media id, and the peer can download it with their own
token. The local lobby stays text-only. Later delivery updates arrive as
WebSocket `receipt` / `message.updated` events.

`client_id` is an optional client-generated idempotency key (string, at most
200 Unicode codepoints). Clients should reuse the same `client_id` when
retrying a failed/queued send; it is echoed to the bridge so a retry cannot
double-deliver remotely (server row merge plus in-memory bridge
`SendIdempotency`, see [Internal bridge protocol](#internal-bridge-protocol)).
The server serializes `client_id` for API sends, rule forwards, poll sends,
Instagram caption split rows and scheduled sends. Known gap: scheduled/poll
creation paths pass `client_id: None` today; bridge-meta's session layer
supports the stable token for reactions/votes, but server `ReactInput`/
`VoteInput` + `ReactRequest`/`VoteRequest` don't carry `client_id` to the
bridge.

Note for offline clients: a `201` response whose stored message has
`status: "failed"` with a retryable error (for example bridge unavailable) is
still a stored row and should be reconciled/kept queued rather than inserted
again; retrying with the same `client_id` is safe. `Message.dispatch_uncertain:
boolean` (derived, contracts/OpenAPI) is `true` for outgoing non-SMS/non-local
messages without a bridge remote id that are `pending` or failed
`unconfirmed` — clients treat these as uncertain (keep queued, retry the same
`client_id` with backoff, reconcile on sent/WS/sync). Server `bb420e0c`
reclaims them safely: a per-`(chat_id, client_id)` single-flight gate spans
lookup/claim/dispatch; `pending`/no-remote rows are reclaimed atomically via
`claim_pending_retry` (`updated_at` CAS) and redispatched with the same
`client_id`; failed/no-remote rows via `claim_failed_retry` which clears
`send_error`; concurrent retries share one result; SMS is excluded. Clients
should persist the send locally before/independent of the network call; 201
`pending` rows are uncertain, not failed.

In a local 1:1 room `POST /api/v1/chats/:id/typing` never calls a bridge: it
broadcasts the standard `typing` WebSocket event to the peer with the peer's own
`chat_id`. The lobby rejects typing and media with `409 unsupported_capability`.

### React to a message

```http
POST /api/v1/messages/4a9…/react
Authorization: Bearer pp_…
Content-Type: application/json

{
  "emoji": "👍"
}
```

Omit `remove` to add the reaction, set `remove: true` to remove it. If the
user already has the given emoji reaction, omitting `remove` will remove it
(toggling). Requires `reactions` capability. Returns the updated `Message`
and emits `message.updated` via WebSocket.

```http
POST /api/v1/messages/4a9…/react
Authorization: Bearer pp_…
Content-Type: application/json

{
  "emoji": "👍",
  "remove": true
}
```

Response `200` is the updated `Message` with the reaction added or removed.

### Message history

```http
GET /api/v1/chats/8b2…/messages?limit=50&before=4a9…
```

```json
{
  "messages": [],
  "has_more": false,
  "next_cursor": null
}
```

`before` is an opaque cursor (message id). `limit` defaults to 50, max 200.
Messages are newest-first.

Deleted content:

- `deleted: true` and `deleted_at` are always set once deleted.
- `text` and `media` are `null` unless `include_deleted=1` or the owner used
  `POST /messages/:id/reveal`.
- `include_deleted=1` is owner-only.
- Physical deletion is not part of phase 1; content stays encrypted at rest.

View-once:

- Media is archived at receipt.
- `POST /messages/:id/viewed` records `viewed_at`.
- The media endpoint serves view-once content once after viewing; then `410 Gone`
  unless the owner explicitly reveals it.
- Screenshots cannot be prevented.

### Upload media

```http
POST /api/v1/media
Authorization: Bearer pp_…
Content-Type: multipart/form-data; boundary=…

--boundary
Content-Disposition: form-data; name="file"; filename="photo.jpg"
Content-Type: image/jpeg

<binary>
--boundary
Content-Disposition: form-data; name="kind"

image
--boundary--
```

`201 { "media": { "id": "…", "kind": "image", "mime_type": "image/jpeg", … } }`.
The id is used in `media_ids` when sending. If `file_name` is null, `"file"` or
extensionless, the server derives a filename from the MIME type
(`resolveDownloadFileName`/`extensionForMime`, e.g. `photo.jpg`); `to_ref` and
`parse_upload` normalize stored names and bridge uploaders send MIME-based
filenames (`174aca5`). Downloads set `Content-Disposition` with that normalized
name.

### Bootstrap and delta sync

Fresh clients should call `GET /api/v1/bootstrap` once instead of a chat-list
request followed by an N+1 last-message fetch:

```http
GET /api/v1/bootstrap
Authorization: Bearer pp_…
```

```json
{
  "user": { "id": "2f1c…", "username": "alice", "storage_mode": "encrypted", "created_at": "…" },
  "chats": [
    {
      "chat": { "id": "8b2c…", "title": "Bob", "source": "whatsapp", "last_message_preview": "hi", "…": "…" },
      "last_message": { "id": "4a9…", "text": "hi", "…": "…" }
    }
  ],
  "contacts": [],
  "whatsapp": { "state": "connected", "connected": true, "…": "…" },
  "cursor": "2026-12-02T18:00:00.123Z",
  "server_time": "2026-12-02T18:00:00.123Z"
}
```

- `chats` is the first page, capped at 500, newest activity first. Use
  `GET /chats` if a client needs every chat.
- `last_message` already has deleted content hidden, matching the chat preview.
- `cursor` is the server time with milliseconds. The client stores it and uses
  it for its first `/sync` after reconnecting.
- Encrypted accounts must unlock first; otherwise bootstrap and sync return
  `423 Locked`.

After a reconnect, or when the WebSocket was not connected, call:

```http
GET /api/v1/sync?since=2026-12-02T18:00:00.123Z
Authorization: Bearer pp_…
```

```json
{
  "chats": [],
  "messages": [],
  "contacts": [],
  "whatsapp": { "state": "connected", "connected": true, "…": "…" },
  "cursor": "2026-12-02T18:00:00.123Z",
  "has_more": false
}
```

- `since` is required and must be RFC 3339. Anything else is `400`.
- Chats, messages, and contacts with an internal `updated_at >= since` are
  returned. `updated_at` itself is not exposed on `Chat` or `Message`; use
  `cursor`.
- Messages are oldest first and capped at 500. When the cap is hit,
  `has_more: true`, and `cursor` is the newest returned message's `updated_at`.
  Call the endpoint again with `since=<cursor>` until `has_more` is false.
- When nothing changed, `cursor` echoes `since`.
- Deleted messages are tombstones: `deleted: true`, `text: null`, `media: null`,
  plus `deleted_at` and `deleted_reason`.
- The comparison is `>=` on purpose. A row updated in the same millisecond as
  the cursor can be returned again. **Merge idempotently by `id`**: replacing a
  local row with the returned row is safe.
- WebSocket events remain hints. Use `/sync` to fill any gap after a dropped
  connection; do not treat the event stream as a durable log.

### Thumbnails

On upload, raster `image/*` media gets a base thumbnail that fits within
512×512. SVG and non-image uploads are skipped. The thumbnail is generated once
and reports `thumbnail_available: true` on the returned `MediaRef`; existing
non-image media stays `false`.

```http
GET /api/v1/media/8b2c…/thumbnail?w=1280
Authorization: Bearer pp_…
```

- Optional `w` must be `128`, `256`, `512`, or `1280`; any other value is
  `400` (`w must be 128, 256, 512, or 1280`). An omitted/empty `w` and
  `w=512` serve the base thumbnail. (Server `0fd303b`, `cd79b6e`, `3048b13`.)
- `w=128`/`w=256` are cached downscaled variants of the base thumbnail.
  `w=1280` is generated from the encrypted original image as JPEG quality 85
  with longest edge ≤1280, never upscaled; originals up to 64 MiB and 8192 px
  longest edge are allowed (metadata plus actual on-disk file length checked,
  decode limits capped, max alloc 64 MiB). Corrupt/oversized sources and
  videos/non-images fall back to the base poster without failing the request.
- Variants are cached as `.thumb.w<w>` encrypted at rest with the same per-user
  DEK and a `media.thumbnail` AAD bound to `<id>.w<width>`. Generation is
  single-flight per `(media, width)`; a 30 s lock timeout falls back to the
  base bytes and idle lock entries are released. Concurrent requests coalesce.
  Since `174aca5` a 1280 cache hit skips the base thumbnail/DB lookup and
  generation runs under a global semaphore of 2 to keep photo-heavy chats from
  starving the server; mobile requests responsive buckets
  `{128,256,512,1280}` (`thumbnailWidthFor`, no `w=800`, no 512→1280 double
  fetch via `shouldUpgradeThumbnail`).
- Requires an unlocked vault for encrypted accounts (`423`). Same auth,
  view-once and conditional caching rules as the base thumbnail: unopened
  incoming view-once media returns `403`, a spent view-once request returns
  `410` unless `archive.keep_view_once` is on, and missing thumbnails return
  `404`.
- `200` with `Content-Type: image/jpeg` for `w=1280` (smaller variants keep the
  base image MIME; PNG stays PNG), `Cache-Control: private, max-age=86400`, a
  strong `ETag`, and `If-None-Match` → `304` (HEAD/conditional GET supported).
- Thumbnails are encrypted at rest with a `media.thumbnail` AAD binding and are
  not double-compressed by the HTTP compression layer.

### Fast transport

- HTTP responses are compressed with gzip, Brotli, or deflate when the client
  sends `Accept-Encoding`. Media and thumbnail responses use image content
  types, so `tower-http` leaves their bytes untouched.
- Default CORS origins:
  - web: `http://localhost:3000`, `http://127.0.0.1:3000`
  - Tauri dev: `http://localhost:1420`, `http://127.0.0.1:1420`
  - Tauri production: `tauri://localhost`, `http://tauri.localhost`
  - Expo dev: `http://localhost:8081`, `http://127.0.0.1:8081`

  Override the whole list with `WEB_ORIGIN` (comma-separated).

### Android notifications (native contract)

The Android notification pipeline (FCM payload → pending store → native
ThreadLine) exposes these fields/methods (Kotlin `9fd5f48b`, `7b926ae9`,
`9c87d0e3`, `63238ca9`; JS `a8571bbd`, `9c87d0e3`):

- **Pending push payload store** (cap 50 / TTL 24 h / dedupe): fields
  `chat_id`, `message_id`, `text`, `body`, `sender_name`, `sender_id`, `kind`,
  `timestamp`, `source`, `picture`, `avatar`, `sender_avatar`, `title`,
  `is_group`, `unread`, `received_at`; `peekPendingMessages()` /
  `consumePendingMessages()`; JS `notification-pending.ts` persists locked
  payloads and seeds them on unlock/foreground; `lib/notification-seed.ts`
  extracts full nested/queued FCM data into pending BetaMessage/synthetic
  id/media meta and updates chat preview/unread/order/title.
- **Native methods:** `appendSentMessage(chatId,text,clientId,messageId,
  timestamp)`, `clearChatNotification(chatId)`, `peekPendingMessages()`,
  `consumePendingMessages()`, `clearAllNotifications()` (logout/account/
  server/restore-adopt clears `ppipac.notifications` threads + pending
  payloads + cancels notifications). ThreadLine carries direction/status/
  clientId/replyToken (dedupe, max 5, TTL 2 h); inline reply appends pending
  "You" row with deterministic clientId and rotates replyToken after an
  accepted reply (same-action replays reuse, identical repeated replies get
  unique client_id); `finishReply` keeps full MessagingStyle/actions/
  contentIntent.
- **Push media metadata (server `2468044e`, Android native `1733f686`,
  2026-12-31):** non-view-once message push data includes `media_id` (the real
  media row id), `media_kind`, `media_mime_type`, `media_size_bytes`,
  `thumbnail_available` (`"true"`/`"false"`) and, when present, `media_width`,
  `media_height`, `media_duration_ms`, `media_file_name` (all strings in the
  FCM data map). View-once media is never described: the server omits the
  media block (`push_media_meta` returns `None` when the message's own
  `view_once` is true), so notification seeds cannot fetch/describe view-once
  content. Android `NotificationStore`/`NotificationLogic` retains these
  fields in the pending payload store so notification-seeded photos/videos
  download by the real media id instead of showing a placeholder. Older
  Android builds ignore the extra keys.
- **Sender avatars (`b28d3010`, `730e295b`, `516efa9d`, 2026-12-31):** every
  notification push path (including locked-vault and call pushes) includes
  signed `avatar` + `sender_avatar` URLs on lock-safe routes; avatar responses
  serve `ETag`/`Cache-Control` and `304` (UA `ppipac-notifications` plus
  native/JS callers), verified live. Android `renderBanner` loads missing
  avatars with bounded backoff retries (408/425/429/5xx, 4 workers), persists
  and reuses per-sender URLs, repairs rows from the latest push, never uses
  the chat icon as a group sender photo, sets shortcut Person icon + summary
  icon, calls `setImportant(true)`, relaxes repost gating and falls back to
  1:1 avatar; per-sender last-good bitmap cache (`sender-<sha>` disk+memory,
  seeded on URL cache hit, prune), negative cache cleared on new push. JS
  canonicalizes signed `sender_avatar`/`avatar` to API routes + aliases,
  preserves/merges on seed eviction, falls back
  sender→participant→API→last-good→direct chat, and never uses the group
  composite. Native needs APK 0.9.6/66; JS `appendSentNotificationForMessage`
  wired for direct/retry/thread/poll/outbox sent/share/feed sends (preview
  sanitized/truncated 200/localized media labels/view-once hidden); clear on
  chat focus/foreground/mark-read/mark-all-read and expo dismiss fallback.

## WebSocket events

Envelope:

```json
{ "type": "message.new", "data": { "message": { "…": "…" } } }
```

First event after connecting:

```json
{ "type": "ready", "data": { "version": "0.1.0", "protocol": 1, "user_id": "2f1c…" } }
```

| Type | Data | Meaning |
| --- | --- | --- |
| `ready` | `version`, `protocol` | Connection accepted |
| `message.new` | `message` | New incoming/outgoing message |
| `message.updated` | `message` | Edit, status, reaction, or pin change |
| `message.deleted` | `message_id`, `chat_id`, `deleted_at`, `deleted_reason` | Soft delete |
| `chat.updated` | `chat` | Title, unread count, last activity, or `pinned_messages` |
| `chat.participants` | `chat_id`, `participants[]` | Group membership changed; the full current list |
| `receipt` | `chat_id`, `message_ids[]`, `status`, `timestamp` | Sent/delivered/read, or `failed` when the bridge's send was rejected |
| `presence` | `chat_id`, `user_id`, `status`, `timestamp` | Online/offline |
| `typing` | `chat_id`, `user_id`, `is_typing`, `timestamp` | Typing indicator |
| `whatsapp.qr` | `qr`, `expires_at` | Pairing QR payload |
| `whatsapp.pairing_code` | `code`, `phone_number`, `expires_at`, optional `phase`, `retryable`, `device_name`, `linked_device_name` | 8-character code for "Link with phone number" (replayed while valid) |
| `whatsapp.pairing_state` | `WhatsAppPairing` | Pairing phase/state change or WS replay after connect/subscribe (`phase`, `active`, `code`, `phone_number`, `expires_at`, `retryable`, `error`, `error_code`, `device_name`, `linked_device_name`, `updated_at`) |
| `whatsapp.status` | WhatsApp status object | Bridge connection changed |
| `vault.locked` | `{}` | DEK dropped; data routes return `423` until unlocked |
| `vault.unlocked` | `{}` | DEK available again |
| `scheduled.updated` | `id`, `status`, `send_at`, `last_error` | Queue state changed (no text) |
| `reminder.due` | `id`, `message_id`, `chat_id`, `due_at` | A reminder is due; nothing is sent |
| `user.updated` | `user_id`, `username`, `display_name` | A person changed their display name; sent to them and to people whose open vault holds a ppipac chat with them (a locked one catches up at unlock) |
| `error` | `code`, `message`, `request_id` | Recoverable stream error |

Rules:

- Events are **hints, not a durable log**. After a reconnect, call
  `/api/v1/sync?since=<cursor>` (or `/bootstrap` on a cold start); there is no
  replay guarantee.
- Clients may send `{"type":"ping"}`; the server replies `{"type":"pong"}`.
  Transport-level ping/pong is used too.
- Slow consumers are dropped rather than allowed to block the bridge pipeline.
- Do not assume ordering across chats. Within a chat, `timestamp` plus message
  id is the tiebreaker.

## Internal bridge protocol

**Not public.** Never expose `/internal/*` or the bridge port through a reverse
proxy. The bridge binds loopback only and is trusted to handle plaintext while a
session is active. Full rationale in `SECURITY.md`.

### Server → bridge

Base URL: `BRIDGE_URL` (default `http://127.0.0.1:3001`).
Every request: `x-bridge-token: $BRIDGE_TOKEN`. JSON bodies. The server uses a
10 second timeout per call.

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/health` | — | `{status,service,version}` (no token) |
| POST | `/sessions/:userId/start` | `StartSessionRequest` | `BridgeStatus` |
| POST | `/sessions/:userId/stop` | `{}` | any 2xx |
| GET | `/sessions/:userId/status` | — | `BridgeStatus` |
| GET | `/sessions/:userId/pairing` | — | Pairing snapshot (`phase`, `code?`, `phone_number?`, `issued_at?`, `expires_at?`, `last_error?`, `error_code?`, `can_refresh?`, `updated_at`) |
| POST | `/sessions/:userId/pairing/refresh` | `{phone_number?, replace?}` | Pairing snapshot (fresh code/QR) |
| POST | `/sessions/:userId/pairing/replay` | `{}` | Pairing snapshot/event replay (`replayPairing`) |
| POST | `/sessions/:userId/pairing/abandon` | `{}` | Pairing snapshot (clears unfinished pairing) |
| POST | `/sessions/:userId/send` | `SendRequest` | `SendResult` |
| POST | `/sessions/:userId/messages/edit` | `EditRequest` | any 2xx |
| POST | `/sessions/:userId/messages/delete` | `DeleteRequest` | any 2xx |
| POST | `/sessions/:userId/messages/read` | `ReadRequest` | any 2xx |
| POST | `/sessions/:userId/messages/pin` | `PinRequest` | `PinResult` |
| POST | `/sessions/:userId/typing` | `TypingRequest` | any 2xx |
| POST | `/sessions/:userId/chats/mute` | `MuteRequest` | any 2xx |
| POST | `/sessions/:userId/logout` | `{}` | any 2xx |
| POST | `/accounts/:accountId/start` | `AccountStartRequest` | `BridgeStatus` |
| POST | `/accounts/:accountId/stop` | `{}` | any 2xx |
| GET | `/accounts/:accountId/status` | — | `BridgeStatus` |
| POST | `/accounts/:accountId/send` | `SendRequest` | `SendResult` |
| POST | `/accounts/:accountId/login/start` | `AccountLoginStartRequest` | `AccountLoginResponse` (`browser_required` + `login_url` for Snapchat) |
| POST | `/accounts/:accountId/login/verify` | `AccountLoginVerifyRequest` | `AccountLoginResponse` (`connected` + vaulted credentials for Snapchat) |
| POST | `/accounts/:accountId/messages/edit` | `EditRequest` | any 2xx |
| POST | `/accounts/:accountId/messages/delete` | `DeleteRequest` | any 2xx |
| POST | `/accounts/:accountId/messages/read` | `ReadRequest` | any 2xx |
| POST | `/accounts/:accountId/pin` | `PinRequest` | `PinResult` (alias `/accounts/:accountId/messages/pin`; WhatsApp only) |
| POST | `/accounts/:accountId/typing` | `TypingRequest` | any 2xx |
| POST | `/accounts/:accountId/vote` | `VoteRequest` | any 2xx |
| POST | `/accounts/:accountId/polls/close` | `PollCloseRequest` | any 2xx |
| POST | `/accounts/:accountId/logout` | `{}` | any 2xx |

`userId` and `accountId` are the server's UUIDs, not usernames. User-scoped
routes are the legacy WhatsApp bridge; chat, Meta and Snapchat bridges use
account-scoped routes with their own token groups (`BRIDGE_TOKEN_CHAT` /
`BRIDGE_TOKEN_META` / `BRIDGE_TOKEN_SNAPCHAT`).

Snapchat browser login bridge calls (`9c2d019`, `72142a7`):

```json
// POST /accounts/:accountId/login/start (server timeout 30 s)
{ "source": "snapchat", "credentials": {} }
// → { "state": "browser_required", "detail": "…",
//     "login_url": "https://accounts.snapchat.com/v2/login",
//     "user_agent": "Mozilla/5.0 …", "cookie_domains": ["accounts.snapchat.com", ".snapchat.com"] }

// POST /accounts/:accountId/login/verify (server timeout 75 s)
{ "source": "snapchat", "credentials": {},
  "cookies": [{ "name": "__Host-sc-a-auth-session", "value": "…", "domain": "accounts.snapchat.com" }],
  "user_agent": "Mozilla/5.0 …", "storage_state": { "cookies": [], "origins": [] } }
// → { "state": "connected", "detail": "…",
//     "credentials": { "mode": "user", "cookies": [...], "user_agent": "…", "storage_state": {...} } }
// or { "state": "error", "detail": "…", "code": "login_rejected" | "browser_unavailable" }
```

Timeouts are `BRIDGE_LOGIN_TIMEOUT` 30 s for `login/start` and
`BRIDGE_LOGIN_VERIFY_TIMEOUT` 75 s for `login/verify`; the Snapchat sidecar's
default worst-case browser verification is 24 s (launch 8 s + navigation 8 s +
identity wait 8 s, configurable up to 45 s), so the server bound stays above it
and can map failures to structured errors.

```json
// StartSessionRequest
{
  "event_url": "http://127.0.0.1:8080/internal/bridge/events",
  "internal_base_url": "http://127.0.0.1:8080"
}

// AccountStartRequest
{
  "user_id": "2f1c…",
  "source": "telegram",
  "event_url": "http://127.0.0.1:8080/internal/bridge/events",
  "internal_base_url": "http://127.0.0.1:8080",
  "credentials": { "bot_token": "…" }
}

// SendRequest
{
  "remote_id": "1203…@s.whatsapp.net",
  "text": "hello",
  "reply_to_remote_id": null,
  "reply_to_chat_remote_id": null,
  "reply_to_participant": null,
  "reply_to_snapshot": null,
  "view_once": false,
  "client_id": "local-outbox-entry-123",
  "media": {
    "id": "8b2c…",
    "kind": "image",
    "mime_type": "image/jpeg",
    "file_name": "photo.jpg",
    "view_once": false
  }
}

// SendResult
{ "remote_message_id": "3EB0…", "timestamp": "2026-12-02T18:00:00Z" }
```

For a native private reply the server resolves `private_reply_message_id` on
send/scheduled rows and forwards `reply_to_chat_remote_id`,
`reply_to_participant` and a sanitized `reply_to_snapshot` (same-chat replies
keep `reply_to_remote_id`). WhatsApp builds explicit `contextInfo` (`stanzaId`,
source `remoteJid`, `participant`, sanitized `quotedMessage`), prefers its
quoted-message cache and falls back to the snapshot on cache miss (including a
synthetic quoted key for polls); normal/same-chat sends are unchanged, and
view-once/deleted/media snapshots are redacted/safe.

`client_id` is optional (≤200 codepoints). Bridge-meta and bridge-chat keep a
per-account in-memory `SendIdempotency` map keyed `JSON([remote_id, client_id])`
(TTL 10 min, max 2000 entries): concurrent duplicates coalesce in flight,
completed results are replayed for the same key, and rejected sends are not
cached. Bridge-meta derives a stable numeric token for Instagram
`client_context`/`mutation_token`/`offline_threading_id` from `client_id`:
`10^15 + (first8BytesBE(sha256(client_id)) & (2^63-1)) mod (2^63-10^15)`
(random numeric token when `client_id` is absent), applied across text, reply,
first-contact, photo, video, voice, reactions and votes; the same `client_id`
reused across chats therefore shares the same IG token (server idempotency keys
are unique per chat), and provider-side stable-token dedupe is unverified live.
Maps live per bridge process and are lost on restart. Bridge-meta's session
layer uses the stable token for reactions/votes; the gap is that server
`ReactInput`/`VoteInput` + `ReactRequest`/`VoteRequest` don't carry `client_id`
to the bridge, and scheduled/poll creation pass `client_id: None`. WhatsApp and
Snapchat bridges keep their own in-memory `client_id` dedupe (10 min / 2000
entries).

```json
// EditRequest
{ "remote_id": "…", "message_remote_id": "…", "text": "edited" }

// DeleteRequest
{ "remote_id": "…", "message_remote_id": "…", "for_everyone": true }

// ReadRequest
{ "remote_id": "…", "message_remote_ids": ["…", "…"] }

// TypingRequest
{ "remote_id": "…", "is_typing": true }

// PinRequest — WhatsApp only. remote_id is the chat JID; duration_seconds
// defaults to 604800 (7 days) when pinning and is one of 86400/604800/2592000.
// sender_remote_id/from_me address the target message key in groups.
{ "remote_id": "1203…@g.us", "message_remote_id": "3EB0…", "pinned": true,
  "duration_seconds": 604800, "sender_remote_id": "1555…@s.whatsapp.net",
  "from_me": false }

// PinResult
{ "status": "ok", "remote_id": "1203…@g.us", "message_remote_id": "3EB0…", "pinned": true }

// WhatsApp pin refusals: forbidden/403 returns HTTP 403
// {"error":{"code":"forbidden","message":"Only group admins can pin messages in this group."}};
// 401 maps to unauthorized, bad input to 400.

// MuteRequest — `chat_id` is the remote JID. `seconds` is the duration; omit it
// for an indefinite mute (WhatsApp has no "forever" flag, so the bridge sends a
// far-future instant). `muted: false` unmutes and rejects `seconds`.
{ "chat_id": "1203…@g.us", "muted": true, "seconds": 28800 }

// BridgeStatus (WhatsApp and account bridges)
{
  "state": "connected",
  "connected": true,
  "phone_number": "+15551234567",
  "remote_account_id": "bot-42",
  "display_name": "Support bot",
  "capabilities": { "text": true, "media": true, "native_polls": false },
  "last_error": null,
  "last_error_code": null,
  "updated_at": "2026-12-02T18:00:00Z"
}
```

Meta start failures populate `last_error_code` (`login_required`,
`rate_limited`, `temporarily_unavailable`, `bridge_error`); the server uses
that code plus the safe bridge message (permanent Graph OAuth 401/403/codes
190/102, missing token vs transient 5xx/429/423/shutdown) to decide which
failed accounts retry on the next vault unlock. An account send rejected
before dispatch because the session is not active (`Meta account session is
not active`) is the explicit signal the server uses for its single-flight
lazy self-heal described under [Beta multi-source API](#beta-multi-source-api).

The bridge loads credentials with
`GET /internal/users/:userId/whatsapp/creds`. The server returns plaintext JSON
to the loopback bridge (no DEK is sent over HTTP); the bridge stores updated
state with `PUT` and discards credentials with `DELETE`. If the vault is locked
the server answers `423` and must not start a session.

Media is uploaded by the bridge before the `message` event:
`POST /internal/users/:userId/media` (WhatsApp) or
`POST /internal/accounts/:accountId/media` (chat/Meta/Snapchat) returns a `MediaRef`
whose `id` is then used in the event and in `SendRequest.media`. The bridge
downloads existing media with the matching `GET …/media/:mediaId`. All media
routes require an unlocked vault and the token group of the bridge; an
account-scoped fetch only serves media already attached to that account.

### Bridge → server

Base URL: the server sends `INTERNAL_URL` in `StartSessionRequest`
(`http://127.0.0.1:8080` locally, `http://server:8080` in Compose). It must
point directly at the server and is deliberately not the public internet
origin; the reverse proxy must block `/internal/*` from outside. Broadcast
events:

```http
POST /internal/bridge/events
Authorization: Bearer $BRIDGE_TOKEN
Content-Type: application/json

{
  "type": "message",
  "user_id": "2f1c…",
  "event_id": "01J…",
  "timestamp": "2026-12-02T18:00:00Z",
  "data": { "…": "…" }
}
```

Event types and data:

| Type | Data |
| --- | --- |
| `qr` | `qr`, `expires_at` |
| `connection` | `state` (`disconnected\|reconnecting\|pairing\|connected\|error`), `phone_number?`, `remote_account_id?`, `display_name?`, `capabilities?`, `last_error?`, `last_error_code?`, `updated_at?`, `sequence?` |
| `chat` | `remote_id`, `title`, `kind` |
| `message` | `chat` (`remote_id`, `title`, `kind`), `message` (`remote_id`, `sender_remote_id`, `sender_name`, `timestamp`, `direction`, `kind`, `text?`, `media?`, `view_once`, `reply_to_remote_id?`, `status?`, `historical?`), `raw_metadata?`; top-level `participant?` carries the group history author JID (server treats it as sender context; masked placeholders are rejected/ignored) |
| `message_update` | `chat_remote_id`, `message_remote_id`, `text?`, `edited_at?`, `status?`, `reactions?` |
| `message_delete` | `chat_remote_id`, `message_remote_id`, `deleted_at`, `reason?` |
| `message_pin` | `chat_remote_id`, `message_remote_id`, `pinned`, `pinned_at`, `duration_seconds?`, `expires_at?`, `actor_remote_id?`, `actor_name?`, `from_me?` |
| `reaction` | `chat_remote_id`, `message_remote_id`, `emoji`, `sender_remote_id`, `timestamp`, `remove?` |
| `receipt` | `chat_remote_id`, `message_remote_ids[]`, `status` (`sent\|delivered\|read\|failed`), `timestamp` |
| `presence` | `chat_remote_id`, `sender_remote_id`, `status` (`online\|offline`), `timestamp` |
| `typing` | `chat_remote_id`, `sender_remote_id`, `is_typing`, `timestamp` |
| `contacts` | `contacts[]` (`remote_id`, `name?`, `phone_number?`, `avatar_url?`); placeholder/phone-only/JID/LID/generic names rejected, non-person JIDs dropped |
| `history` | `chats[]`, `contacts[]`; message batches accepted by `174aca5` (chunks of 100, one transaction/dedupe, single `chat.updated` + `sync(reason:history)` per chat) |

Requirements:

- Verify the bearer token in constant time before reading the body.
- Apply a body limit; reject unknown types. WhatsApp events are user-scoped and
  must carry a valid `user_id`. Account events carry `account_id` and `source`;
  the server resolves the owner from the authenticated account and ignores the
  envelope `user_id` (bridges should still echo the owner from the start
  request).
- Events are at-least-once. `event_id` is the idempotency key; the server must
  deduplicate.
- Delivered event ids are recorded in `bridge_events`; replays are acknowledged
  without applying the event twice.
- The bridge must never log message content, credentials, DEK, or token.
- `message_pin` events carry WhatsApp in-chat pin/unpin addons. If the target
  message is not stored yet the server answers `425 retry_later`; `event_id`
  dedupe applies. `duration_seconds` is clamped to a 2592000 max with a 604800
  fallback, more than 3 pins are still kept for WhatsApp accuracy, and LID
  duplicate merge unions pin fields.
- **History/media/contact hardening (`174aca5`, `bb14ad8`, `0957ec7`):** history
  ingest is batched in chunks of 100 inside one transaction with dedupe and one
  `chat.updated` + `sync(reason:history)` per chat; WhatsApp credentials limit
  is 16 MiB with compaction on save (`processedHistoryMessages=200`,
  message-secret=1000, retry backoff 1→60 s, warn once), and the bridge event
  queue is 5000 with critical-event protection, low-priority eviction and
  throttled logs (live failed-media stays critical/retries bounded). History
  media pauses after 25 failures. WhatsApp view-once video/unknown media emits
  a neutral stub `{kind:"system", view_once:true, text:"View-once media",
  raw_metadata:{view_once_unavailable:true|media_unavailable:true}}`, and
  quotes for live/stub view-once carry `{conversation:"View-once media"}` with
  no inner media/caption; `video/3gpp` and `video/3g2` are accepted as video.
  Contact validation rejects masked/placeholder names (`∙•*●▪…`), phone-only/
  JID/LID/generic tokens; precedence is saved contact > verifiedName >
  notify/push > username with custom `title_custom` preserved (legacy
  `title_custom=0` one-time rename policy), LID/PN merge copies nickname and
  maintains `chat_aliases`; the backfill migration runs on user DB open after
  vault unlock (idempotent transaction repairing titles and masked
  `sender_name`).

Internal endpoint summary:

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| POST | `/internal/bridge/events` | event envelope | `{ok:true}` (or `{ok:true,duplicate:true}`) |
| GET | `/internal/users/:userId/whatsapp/creds` | — | `{creds, updated_at}` |
| PUT | `/internal/users/:userId/whatsapp/creds` | `{creds}` | `{saved:true}` |
| DELETE | `/internal/users/:userId/whatsapp/creds` | — | `{ok:true}` |
| GET | `/internal/users/:userId/media/:mediaId` | — | raw bytes |
| POST | `/internal/users/:userId/media` | multipart `file`, `kind`, `mime_type`, `file_name`, `width`, `height`, `duration_ms`, `view_once` | `201 {media: MediaRef}` |
| GET | `/internal/accounts/:accountId/media/:mediaId` | — | raw bytes |
| POST | `/internal/accounts/:accountId/media` | same multipart as user media | `201 {media: MediaRef}` |
| GET | `/internal/users/:userId/profile-picture?remote_id=…` | — | `{remote_id,url}` (explicit no-photo `url:null`; `429 rate_limited`; `502 bridge_unavailable`; `400 invalid_request` for malformed JID) |
| GET | `/internal/accounts/:accountId/profile-picture?remote_id=…` | — | same contract, account-scoped |
| GET | `/internal/accounts/:accountId/instagram/credentials` | — | `{session, credentials_version}` (423 when locked) |
| PUT | `/internal/accounts/:accountId/instagram/credentials` | `{session, base_version}` | `{updated:true, credentials_version}` or `{updated:false, reason, credentials_version}` (423 when locked) |
| POST | `/internal/agent/notify` | `{user?, text, idempotency_key?}` (`x-agent-token` or bearer) | `{delivered, chat_id, message_id}` |
| POST | `/internal/agent/typing` | `{user?, is_typing}` (`x-agent-token` or bearer) | `{ok:true}` |
| POST | `/internal/agent/clip-pal/messages` | `{since_rowid?, limit?}` (`x-agent-token` or bearer) | decrypted incoming clip-pal DM rows |
| POST | `/internal/agent/clip-pal/context` | `{chat_id, limit?}` | decrypted recent chat rows |
| GET | `/internal/agent/clip-pal/media/{media_id}` | — | decrypted media bytes |
| GET | `/internal/agent/users` | — | `{users:[{id,username}]}` |
| POST | `/internal/agent/gen-z` | `{username}` | `{enabled}` |

The `/internal/agent/*` routes use the separate `AGENT_TOKEN` (never a bridge
token, empty fails closed) and are reachable only from loopback when the
listener binds beyond loopback (non-loopback peers get 403 even with the token).
`notify` posts a DM from clip pal with push notification; `typing` broadcasts a
`typing` WebSocket event to the target's assistant DM and ignores a locked or
missing target chat. Clip-pal scripts (`scripts/lib/clip-pal-server.mjs`) fetch
messages/context/media/users through these authenticated loopback routes only —
they no longer read the clippal SQLite DB or media files directly; `--db`/
`--server-db` were removed and the server must be running. The token is never
logged. `clippal` is a reserved instance account (cannot be registered or
signed into with a password) whose vault is server-managed: `data/assistant.key`
is a 0600 base64 32-byte master key, Argon2id-derived KEK wraps the DEK
(`kek_source:"server"`), and the server unlocks it internally at startup so
assistant/engine/scheduler work without a PIN. Back up that key with the
clippal data; losing it loses clippal history.

Profile-picture lookups are contract-sensitive: an explicit no-photo is
`200 {"remote_id":"…","url":null}` (empty/non-http(s) URLs also normalize to
`null`); WhatsApp rate limits return `429 rate_limited`, while timeouts,
disconnects and transient failures return `502 bridge_unavailable`, and
present-but-malformed `remote_id` values return `400 invalid_request`. The
WhatsApp bridge bounds the whole lookup at 8 seconds and validates the JID shape.
The server distinguishes stable explicit misses (`NoAvatar`) from transient
failures (short TTL), so a rate limit or timeout never becomes a permanently
missing avatar; on ingest it may prewarm a bounded composite group avatar from
member/recent-sender photos. Since `f027dfd`/`1c3095e` it also prewarms sender
profile pictures on `GET /chats/:id/messages` and `GET /chats/:id` for the last
20 distinct incoming senders (including legacy WhatsApp groups with
`account_id=None`): bounded 4 concurrent lookups per user/source/account,
in-flight dedupe, 20 s batch / 8 s per-sender timeout; fresh entries keep a 7 d
TTL, stale entries are served immediately and refreshed in the background up
to 30 d, transient failures get a 90 s TTL with no stale fallback (after
`3b73043`/`7ef5820` a stale avatar stays servable during the 90 s refresh
backoff, the sidecar is written before mtime touch, stale bytes are
recovered/served across failed refresh windows with backoff restarts; `7944de0`
drives the backoff clock from sidecar mtime and never resurrects/extends a
>30-day base), variants `?s=64|128|256`, negative markers unchanged.

Incoming Instagram voice notes: bridge-meta treats `audio.duration` as
milliseconds (preferring `duration_ms`, falling back to `duration` numeric or
string, clamped to 1 hour) and sniffs the audio container
(Ogg/WAV/MP3/MP4/WebM) before uploading with an audio MIME, because Instagram
CDNs often declare `video/mp4` or `application/octet-stream`. This is internal
bridge behavior; there is no public API shape change (clients read the existing
`duration_ms`/`voice_note` fields).

Instagram user-session credentials carry a server-managed monotonic
`credentials_version`, incremented on every interactive login and persisted
session rotation. `PUT .../instagram/credentials` is a compare-and-swap:
`base_version` must equal the stored version or the server answers
`{updated:false, reason:"stale_version", credentials_version}` without touching
the newer login; the same session is a no-op (`reason:"unchanged"`). The bridge
refetches via `GET` after a stale answer. A locked vault returns `423`; the
bridge keeps the serialized rotated state in a 0600 pending file under its state
directory and replays it on the next start unless a higher generation supersedes
it.

`creds` is WhatsApp auth-state JSON, at most 2 MiB. Storage is encrypted-only:
the server encrypts it with the user's DEK and AAD bound to the user +
`whatsapp.creds` before writing `whatsapp/creds.enc` (plain mode was removed;
legacy accounts must migrate via `POST /api/v1/auth/migrate-storage`).
`404` when no credentials exist and `423` while the vault is locked. The bridge
must validate the user id as a UUID and the blob size before using it.

Snapchat sidecar specifics (`services/snapchat-bridge`, account routes on
`BRIDGE_SNAPCHAT_URL` default `http://127.0.0.1:18103`, token group
`BRIDGE_TOKEN_SNAPCHAT`): `GET /health`,
`POST /accounts/:id/start|stop|send|read|typing|logout|login/start|login/verify`,
`GET /accounts/:id/status`,
`GET /accounts/:id/directory/search`, `POST /accounts/:id/chats/direct`;
`/read` and `/typing` are deliberate no-ops, `capabilities.read_receipts` is
`false`, and unsupported actions return `501 unsupported` or
`unsupported_capability`. Events posted by the bridge are `connection`,
`message` (incoming, or outgoing self events from another device with
`direction:"outgoing"` / `raw_metadata.snapchat.from_me:true` and
`status:"sent"`) and local `receipt` (`status:"sent"` only after a confirmed
remote id; never read/view receipts and never `displayedMessages`,
`mark_viewed`, readreceipt viewhistory, screenshot/replay updates or
`UpdateContentMessage`). `message` data carries `chat` and `message` (`remote_id`,
`sender_remote_id`, `sender_name`, `timestamp`, `direction`, `kind`, `text`,
`media`, `view_once`, `reply_to_remote_id`, `historical`) plus
`raw_metadata.snapchat` (`content_type`, `decrypted`, `from_me`, placeholder
markers); message ids are deterministic
`snapchat:<accountId>:msg:<sha256(conversationId:messageId)[:40]>`. Media uses
the account-scoped media routes; `send` accepts `client_id` (in-memory
idempotency 10 min / 2000 entries), returns `{remote_message_id, timestamp}`
with a store-correlated id when confirmed, or an empty `remote_message_id`
local-sent marker when correlation fails (no receipt needed). Unmatched
receipts are buffered by the server (120 s TTL, 512 per account) and applied
when the send response, self echo, scheduler, caption split or rule-forward
assigns the remote id (status promotion is forward-only). Inbound payload-less/
decrypt-failed snaps emit placeholder text events
(`raw_metadata.snapchat.placeholder:true`) instead of fake media. Logout drains
the sidecar event dispatcher, and event emit propagates queue rejection so the
store observer retries instead of silently dropping.

### Internal errors

Same envelope as public errors. Codes: `unauthorized`, `bad_request`,
`not_found`, `conflict`, `bridge_unavailable`, `internal_error`. The public API
maps bridge failures to `502` with `bad_gateway`.
