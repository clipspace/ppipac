# Beta multi-bridge contract

Status: experimental `beta` branch. The `main` branch stays the WhatsApp-first MVP.
This document is the shared contract for the beta agents. The foundation agent may
refine it, but every client/bridge must agree on the shapes below.

## Goal

Turn ppipac from a WhatsApp client into a unified, self-hosted inbox for:

- WhatsApp (existing bridge)
- Telegram
- Discord
- Slack
- Matrix
- Instagram (professional accounts, Meta Graph API; plus user mode)
- Facebook Messenger (Pages, Meta Graph API)
- Snapchat (experimental opt-in Snapchat Web sidecar; text/media/replies only)
- SMS (server-owned text-only Android phone gateway; not a bridge account)

"All possible features" means a **capability matrix**, not pretending every
network supports everything. The UI shows only actions a source advertises.
Per-client parity (mobile/web/desktop) is tracked in
[CLIENT-PARITY.md](CLIENT-PARITY.md).

## Source capability matrix

`yes` = implemented in beta; `partial` = API-limited, document the limit;
`no` = not exposed by the network/API.

| Feature | WhatsApp | Telegram | Discord | Slack | Matrix | Instagram | Facebook | Snapchat |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| text | yes | yes | yes | yes | yes | yes | yes | yes |
| media | yes | yes | yes | yes | yes | yes | yes | yes |
| attachments | yes | yes | yes | yes | yes | partial | partial | no |
| reactions | yes | partial | yes | yes | yes | partial | yes | no |
| replies | yes | yes | yes | yes | yes | partial | partial | yes |
| threads | no | no | yes | yes | yes | no | no | no |
| edits | yes | yes | yes | yes | yes | no | no | no |
| deletes | yes | yes | yes | yes | yes | partial | partial | no |
| native polls | yes | yes | yes | no (Block Kit) | yes (MSC3381) | no | no | no |
| local polls | yes | yes | yes | yes | yes | yes | yes | no |
| read receipts | yes | no | partial | partial | yes | yes | yes | no |
| typing | yes | yes | yes | no | yes | yes | yes | no |
| presence | partial | no | yes | yes | yes | no | no | no |
| voice notes | yes | yes | partial | partial | yes | partial | partial | no |
| stickers | yes | yes | yes | no | yes | no | no | no |
| mentions | yes | yes | yes | yes | yes | partial | partial | no |
| private reply | yes | no | no | no | no | no | no | no |
| pin | yes | no | no | no | no | no | no | no |

`local polls` are ppipac-owned polls rendered as a normal message on networks
without a poll API; votes are stored in ppipac and the bridge posts a readable
summary. `snapchat` is an experimental opt-in source served by the Snapchat Web
sidecar (`services/snapchat-bridge`): text, media (images/videos) and quote
replies only; it reports no read/view receipts, attachments, reactions, edits,
deletes, polls, typing, presence, mentions, voice, stickers or private reply.
`sms` is a special server-owned source (not in the bridge table above):
text-only capabilities, no bridge account, paired Android gateway. See
`docs/API.md` for the `/sms/*` routes. `native polls` use the network's poll object and receive votes from the
network where the API allows it. A bot usually cannot vote as a human; the UI
must not imply otherwise. Native WhatsApp polls set `counts_partial: true` when
the totals only cover votes this device has seen (votes cast while the bridge
was offline are unrecoverable); `false` or absent means the tally is complete,
and local polls always compute it from stored votes. `private reply` opens or
reuses a 1:1 direct chat with a group message's sender via
`POST /api/v1/chats/direct/from-message`; only WhatsApp can address a peer JID
directly today. Other bridges need a provider-specific "open DM" call (for
example a Discord DM channel or Matrix room) before they can advertise it, so
they report `private_reply: false`. `pin` exposes timed in-chat message pins
(`POST/DELETE /api/v1/messages/:id/pin`); WhatsApp is the only source that
advertises it today, other sources report `pin: false` and clients hide the
action.

## Data model

```text
Source = whatsapp | telegram | discord | slack | matrix | instagram | facebook | snapchat | sms

BridgeAccount {
  id: uuid
  source: Source
  display_name: string
  remote_account_id: string | null
  status: disconnected | connecting | connected | error
  last_error: string | null
  capabilities: Capabilities
  created_at, updated_at
}

Capabilities {
  text, media, attachments, reactions, replies, threads, edits, deletes,
  native_polls, local_polls, read_receipts, typing, presence, voice, stickers,
  mentions, private_reply, pin: boolean
}

Poll {
  id: uuid
  question: string
  options: [{ id: string, text: string }]
  multiple: boolean
  anonymous: boolean
  expires_at: string | null
  closed: boolean
  native: boolean
  votes: [{ option_id, voter_id, voter_name?, at }]
  totals: [{ option_id, count }]
  counts_partial?: boolean
}

Message additions:
  kind includes "poll"
  poll: Poll | null
  thread_id: string | null
  source: Source (denormalized for the UI)
  account_id: uuid | null
  pinned_at: string | null        // RFC 3339; null when not pinned
  pinned_until: string | null     // RFC 3339; null when not pinned
  pinned_by: string | null        // local user id or network actor id/name
  status: pending | sent | delivered | read | failed
  dispatch_uncertain?: boolean    // derived: outgoing non-SMS/non-local, no remote id, pending/failed unconfirmed
  send_error: string | null       // short error code for failed sends

Chat additions:
  source: Source
  account_id: uuid | null
  snoozed_until: string | null
  pinned_messages: PinnedMessageSummary[]  // active only, newest first, max 3

PinnedMessageSummary {
  id: uuid
  sender_id?: string | null
  sender_name?: string | null
  snippet: string | null          // ~120-char text/caption or media label; no view-once captions
  kind: MessageKind
  pinned_at: string
  pinned_until: string | null
  pinned_by?: string | null
}

ScheduledMessage {
  id: uuid
  chat_id: uuid
  text: string | null            // decrypted for the owner only
  media_ids: [uuid]
  reply_to: uuid | null
  private_reply_message_id?: uuid | null  // cross-chat group quote source
  thread_id: string | null
  send_at: string
  status: pending | sending | blocked_locked | sent | failed | canceled
  attempts: integer
  idempotency_key: string | null
  message_id: uuid | null
  last_error: string | null
  created_at, sent_at: string | null
}

Reminder {
  id: uuid
  message_id: uuid
  chat_id: uuid
  note: string | null            // decrypted for the owner only
  due_at: string
  done_at: string | null
  fired_at: string | null
  created_at: string
}
```

Existing WhatsApp chats keep `source: "whatsapp"` and `account_id: null` until
migrated. New sources always have an account.

## Public API (additive; do not break `/whatsapp/*`)

- `GET /api/v1/sources` — static source metadata: id, label, capabilities,
  credential fields (names/types/required, no secrets), docs URL.
- `GET /api/v1/accounts` — the user's bridge accounts (never credentials).
- `POST /api/v1/accounts` `{ source, display_name, credentials }` — validate,
  store credentials encrypted at rest, start the bridge; return the account.
- `POST /api/v1/accounts/:id/start|stop|logout`
- `PATCH /api/v1/accounts/:id` `{ display_name? }`
- `DELETE /api/v1/accounts/:id` — stop and delete credentials.
- `GET /api/v1/chats?source=&account_id=` — filter the unified inbox.
- `GET /api/v1/chats/:id/messages?thread_id=` — page one network thread. The
  source must advertise `threads`; blank or oversized ids are rejected.
- `POST /api/v1/chats/:id/polls` `{ question, options: string[], multiple,
  anonymous, expires_at? }` — create a native or local poll depending on source
  capability; returns the stored message with `poll`.
- `GET /api/v1/chats/:id/participants` — group members (`id`, `name`,
  `phone_number`, `admin`) as reported by the network; empty for direct chats
  and sources without the `mentions` capability. Membership arrives through the
  bridge `group` event and is also pushed as `chat.participants`.
- `POST /api/v1/messages/:id/vote` `{ option_ids: string[] }` — vote on a local
  poll; for native polls this is `409` unless the source supports bot voting.
- `POST /api/v1/messages/:id/poll/close` — close a local poll / native poll
  where supported (source/owner + bridge success required; unsupported/denied
  returns `409` with no local mutation).
- Voice-note transcription (`26d8fd99` + `6124dc8a`, 2026-12-31):
  `POST /api/v1/messages/:id/transcribe` (`202` pending / `200` cached ready /
  `423 vault_locked` / `400 not_audio` / `413 audio_too_large` / `400
  audio_too_long` / `400 transient_media`) and `GET
  /api/v1/messages/:id/transcript` `{message_id,status,text,language,error}`
  with `status none|pending|ready|failed|unavailable`; see
  [Voice-note transcription](#voice-note-transcription) below.
- Instagram media stream proxy (`7d843f23`, 2026-12-31):
  `GET /api/v1/instagram/media/stream` (Bearer or signed token, Range
  206/416, SSRF allowlist, bridge refresh); feed/reels/stories media gains
  `stream_url`/`media_proxy_url`, feed/reel items also gain
  `shortcode`/`media_id`/`permalink`; see [Instagram media stream proxy](#instagram-media-stream-proxy) below.
- `GET /api/v1/messages/:id/poll` — current poll state (or use message fetch).
- `POST /api/v1/messages/:id/react` `{ emoji, remove? }` — add, remove, or toggle
  the current user's reaction; returns the updated message and emits
  `message.updated`. Requires the source `reactions` capability.
- `POST /api/v1/messages/:id/pin` `{ pinned?, duration_seconds? }` — pin or
  unpin (JSON body required even `{}`; `duration_seconds` is `86400`, `604800`
  default or `2592000`); `DELETE /api/v1/messages/:id/pin` is the unpin alias.
  Both return the updated message, broadcast `message.updated` + `chat.updated`
  and require `capabilities.pin` (WhatsApp only). Max 3 active pins per chat
  (`409 pin_limit`), unsupported sources `409 unsupported_capability`, deleted/
  system/unsent messages or bad durations `400 bad_request`, bridge denial
  `403 forbidden`/`pin_failed`. `Chat.pinned_messages` carries the ≤3 active
  `PinnedMessageSummary` items (`[]` when empty); view-once captions are never
  exposed through snippets. Expired pins are cleared by the scheduler tick and
  on bootstrap/sync/chat reads.
- Message send gains optional `poll` (same shape as create), `thread_id`, and
  `mentions: [ChatParticipant.id]`. A mention is only delivered when the text
  still contains `@Name`; the server rewrites it to the token the network
  expects (`@420…` for WhatsApp) and passes the ids to the bridge.
- Message send also accepts optional `client_id` (string, ≤200 Unicode
  codepoints) as an idempotency key for safe retries. The server serializes it
  through API send, rule forwards, poll sends, Instagram caption split rows and
  scheduled sends; clients should reuse the same `client_id` when retrying a
  failed/queued send. Stored rows are reconciled by `client_id` and the bridge
  dedupes repeats in-memory (see "Internal bridge protocol"). Known gaps:
  scheduled/poll creation currently pass `client_id: None`; bridge-meta's
  session layer uses the stable token for reactions/votes, but server
  `ReactInput`/`VoteInput` + `ReactRequest`/`VoteRequest` don't carry
  `client_id` to the bridge. 2026-12-31 outgoing-status note (`82adaba2`): the
  server returns `status: "sent"` immediately when the bridge accepts a send
  with a non-empty remote id (and for local/Snapchat local-sent rows); a
  bridge returning no remote id leaves the row `pending` with
  `dispatch_uncertain: true` until a receipt or the scheduler's unconfirmed
  expiry settles it (`accepted_send_status`).
- Push media metadata (`2468044e`, 2026-12-31): message push banners for
  non-view-once messages include `media_id`, `media_kind`, `media_mime_type`,
  `media_size_bytes`, `thumbnail_available` (`"true"`/`"false"`) and optional
  `media_width`, `media_height`, `media_duration_ms`, `media_file_name` (FCM
  data map strings) so Android notification seeds fetch the real media row
  instead of a placeholder (`1733f686` retains them in the pending store);
  view-once messages omit the whole media block (`push_media_meta` returns
  `None`). No OpenAPI shape change; backups endpoints/Drive restore/offload
  are unchanged and documented in `docs/API.md`; web offline cache/outbox
  format is client-local (no API change).
- Known gap for scheduled messages (2026-12-31): `POST /scheduled`/`PATCH` bodies and
  the scheduler do not persist/forward `mentions` or `mention_all` — the
  bridge request is built with empty vectors, so scheduled group messages
  arrive without mention metadata. Tracked in TODO/CLIENT-PARITY.
- Contacts/messages naming rules (`2876ab6`, `0a22dab`, `0957ec7`,
  `8a6cc10`, `6cf72ca6`, `bb14ad8`): placeholder/masked names
  (`∙•*●▪…`, phone-only/JID/LID/generic tokens) are rejected; display-name
  precedence is saved contact > verifiedName > notify/push > username, custom
  `title_custom` is preserved (legacy `title_custom=0` one-time rename policy),
  LID/PN merge copies nickname and maintains `chat_aliases`, non-person JIDs
  are dropped from contacts; all of contacts/participants/notifications/
  mentions/search emit valid names. A backfill migration runs on user DB open
  after vault unlock (idempotent transaction repairing titles/masked
  `sender_name`/drops/merges). 2026-12-30 (`039bc4d0`, `0f435416`, `33f6ddce`):
  bridge enforces priority `saved>verified>notify` and emits `name_source`
  (`saved`/`verified`/`notify`), `saved_name`, `verified_name`, `notify_name`;
  never overwrite a saved name with notify, never display `username`/opaque
  tokens; on app-state `critical_unblock_low` contactAction decrypt failure
  clear only `app-state-sync-version` for the collection and run
  `resyncAppState` (fresh snapshot, backoff up to 5, retry on connect); server
  updates contact/direct chat title (except `title_custom`) and existing
  `messages.sender_name` on saved/verified priority, broadcasts
  `contact.updated`/`chat.updated`/`message.updated`, exposes
  `Contact.alias_ids` from `chat_aliases` plus `name_source/saved_name/
  verified_name/notify_name`, and pushes prewarmed sender avatars at group
  ingest (`f0ac37c6`, legacy WA incl `account_id=NULL`, 4-way sem, 8 s/20 s
  timeouts, backoff; absolute signed `sender_avatar`; LID/JID/opaque sender
  names rejected in notification/resolved paths). Known limit: 5,501 old
  history group messages keep empty sender until history replay; live 717
  messages "Damian Losos" become "Wookie" after successful app-state sync
  (may need re-pair if keys invalid).
- Quoted reply snapshot (`585b5e8e`, `ae94eff4`): `Message.reply?:
  MessageReplyPreview { id?, direction?, sender_id?, sender_name?, kind?,
  text?, media?: {kind,mime_type?,width?,height?}, deleted, created_at? }`
  hydrated in chunks of 100 same-chat; deleted/hidden → `{id,deleted:true}`,
  view-once redacted. `raw_metadata.quoted_snapshot` + `reply_to_remote_id`
  accepted/stored from bridges (WhatsApp `extractQuotedSnapshot` unwraps
  ephemeral/view-once contextInfo, text cap 200, media kind/MIME only) and in
  compact allowlist/OpenAPI.
- GIF comments (`169d6d38`): bridge-meta emits `gif_url?: string|null`
  extracted from `giphy_media_info` (`first_party_cdn_proxied_images.
  fixed_height.url` preferred, static fallback, https-only/trimmed/4096 cap;
  text-only `null`) on comment data; server/contracts/OpenAPI forward it;
  mobile renders bounded GIF; composer GIF upload unsupported, web/desktop no
  comments UI.
- Search: inbox search no longer matches account `display_name`/source labels;
  `GET /api/v1/search` ranks with NFD + special diacritic folding (mobile/web
  mirror via `foldSearchText`), and directory search drops non-matching bridge
  results instead of appending them (`36ab26c`, `0957ec7`). Desktop search
  folding/contact-name parity is still a gap.
- Media filenames (`174aca5`): uploads with null/`"file"`/extensionless
  `file_name` get a MIME-derived filename (`resolveDownloadFileName`,
  `extensionForMime`), normalized by server `to_ref`/`parse_upload`; bridge
  uploaders send MIME filenames.
- 2026-12-30 later batch: queue-first sending / uncertain + unconfirmed
  retries (`12e26b99` mobile, `bb420e0c` server, `e2b6451f` web+desktop):
  clients persist sends locally first; `201` with `status:"pending"` (no
  remote id) is uncertain — keep queued, retry the same `client_id` with
  backoff, reconcile on `sent`/WS/sync; failed/unconfirmed retryable rows
  auto-requeue; status-0 `aborted` and network/timeout/5xx are retryable.
  Server derives `dispatch_uncertain: true` on outgoing non-SMS/non-local
  messages without a bridge remote id that are `pending` or failed
  `unconfirmed`; per-`(chat_id, client_id)` single-flight gate spans lookup/
  claim/dispatch; `claim_pending_retry` (`updated_at` CAS) atomically reclaims
  pending/no-remote rows and redispatches the same `client_id`;
  `claim_failed_retry` clears `send_error` before retrying failed/no-remote
  rows; concurrent retries share one result; SMS excluded. Linked-caption
  auto-requeue is skipped (manual caption retry enqueues via media `client_id`).
- 2026-12-30 later batch WhatsApp connection/pairing/device name (`9253b1a4`,
  `1f76f666`, `1defb6ce`): challenge/pairing restart (`POST
  /api/v1/whatsapp/session` or bridge start/pair) with explicit `replace:true`
  wipes old registered credentials only on that explicit action and issues a
  fresh code/QR; direct pair without `replace` when creds exist returns `409
  already_linked`; automatic reconnect never wipes creds. Connection states:
  `reconnecting` for transient auto-reconnect/start of registered accounts,
  `pairing` only unregistered, `disconnected` only explicit stop/logout, and
  terminal 401/`device_removed`/`logged_out` → `error` with code + wipe.
  Connection events carry `updated_at` + monotonic `sequence`, dispatcher
  coalesces stale connection retries; server persists `reconnecting` +
  `last_error_code`/`sequence`, drops stale events, transient
  disconnected→reconnecting then disconnected after
  `WHATSAPP_DISCONNECT_GRACE_MS` (default 15000 ms), terminal immediate;
  `start` idempotent/live-aware, `stop` protects live connected/reconnecting,
  `resume` uses live bridge or stored connected/reconnecting respecting
  `logged_out`. Clients mobile/web/desktop show subtle "Reconnecting…" (not
  alarm/link-device; composer/outbox usable), filter monotonic
  timestamp/sequence (camelCase aliases, sequence tie-break, missing timestamp
  compat), pairing copy `pairing.fail.networkBody` en/cs retry guidance, 4
  keys × 19 locales. Device name: `WA_DEVICE_NAME` defaults to `ppipac`
  (`[A-Za-z0-9 ._-]` 1–32 chars; invalid fails android startup; web unchanged);
  `WA_BROWSER=android` tuple `[deviceName,"Android",androidVersion]`,
  DeviceProps.os/browser[1]="Android", WhatsApp label `Android (ppipac)`,
  Chrome/Ubuntu iteration preserved (`companion_platform_id=1`, view-once
  classification intact); existing pairs keep old label until fresh re-pair.
  Bridge `socketLogger` forwards pino `.level` (fixes Baileys WASM Noise crash).
- `GET /api/v1/search` is now index-backed per user and accepts extra filters
  (`chat_id`, `kind`, `has_media`, `starred`, `is_group`, `since`, `until`,
  `offset`). `messages` stays for compatibility; `snippets`, `chats`, `mode`,
  `indexed_messages`, `has_more`, and `next_offset` are additive. Snippets use
  `\u0001`/`\u0002` markers, never HTML. `409 index_building` carries
  `retry_after_ms`. `GET /api/v1/messages/:id/context?before=&after=` returns
  a message with ordered neighbours for jump-to-message.
- `POST /api/v1/chats/:id/snooze` `{ until }` / `DELETE /api/v1/chats/:id/snooze`
  — local inbox state; `GET /chats?include_snoozed=1` also returns hidden chats.
- `POST /api/v1/scheduled` `{ chat_id, text?, media_ids?, reply_to?, thread_id?,
  send_at, idempotency_key? }` — queue a message for later delivery; the key is
  scoped to the user. `GET /scheduled?status=`, `PATCH/DELETE /scheduled/:id`,
  `POST /scheduled/:id/retry`. Known gap: `mentions`/`mention_all` are not
  persisted/forwarded by the scheduler today.
- `POST /api/v1/messages/:id/remind` `{ at, note? }` — create a reminder that
  fires `reminder.due` and never sends. `GET /reminders?include_done=1`,
  `PATCH/DELETE /reminders/:id`. A `PATCH` that moves `due_at` or reopens the
  reminder clears `fired_at` so it can fire again; clients show fired but
  undone entries as missed.
- WS events add: `account.updated`, `poll.updated`, `chat.participants` (full
  member list), `connection` (per account), `qr` (WhatsApp only),
  `scheduled.updated` (queue state, no text) and `reminder.due` (ids only).
  Existing events keep working.

Errors: same envelope. New codes: `unsupported_capability`, `account_not_found`,
`bridge_unavailable`, `poll_closed`, `already_voted` (legacy: current servers
replace a ballot instead of refusing it — see below).

## 2027-01-01 final batch addenda

- **Encrypted-only storage (`2d668da2`, `5458d36a`, `834407d1`, `df329981`):**
  `StorageMode` is only `"encrypted"`; plain vaults/enum/branches are removed.
  `/auth/register` and `/setup` require `{storage_mode:"encrypted", vault:
  EncryptedVault}` (`400 encrypted_required` for plain/missing vault). Legacy
  plain accounts get `403 plain_migration_required` on login/session until
  one-time `POST /api/v1/auth/migrate-storage` (`{username, password,
  storage_mode:"encrypted", vault, dek_b64}`; `409 already_encrypted`,
  `409 vault_mismatch` if a different migration vault exists). DB users are
  rebuilt with `CHECK(storage_mode='encrypted')` + `legacy_plain`. Clients show
  a migration message/guidance and never delete old plain files/cache; caches/
  outboxes must be sealed (web rejects unsealed cache/plaintext outbox
  envelopes/media; desktop always seals; mobile local cache/outbox/notification
  payload sealing remains a separate gap). `/api/v1/export` stays decrypted JSON
  pending product decision.
- **WhatsApp pairing recovery + Android (ppipac) identity (`6d7823d9`,
  `bd419f93`, `e18c3802`, `ec45ea8d`, `2275385a`):** public contract adds
  `GET /api/v1/whatsapp/pairing` returning the authenticated user's no-store
  `WhatsAppPairing {phase,active,code,phone_number,expires_at,retryable,error,
  error_code,device_name,linked_device_name,updated_at}` and `POST
  /pairing/{refresh,subscribe,abandon}` (refresh accepts `phone_number?`,
  `replace?`; `409 already_linked` without explicit `replace:true`, `429
  rate_limited` in cooldown; abandon aliases `/whatsapp/stop` and leaves
  connected accounts untouched). `POST /whatsapp/session` returns
  `{status,pairing}` and is idempotent for a same-number active valid code.
  WS events add `whatsapp.pairing_state` (same `WhatsAppPairing`) and extend
  `whatsapp.pairing_code` with optional `phase`/`retryable`/`device_name`/
  `linked_device_name`; `pairing/subscribe` replays state plus valid code.
  Phases: `idle|starting|code_ready|qr|linked|expired|failed|abandoned|
  unavailable`; errors include `pairing_expired`, `pairing_timeout`,
  `already_linked`, `unsupported`, `pairing_rate_limited`,
  `pairing_wrong_number`, `pairing_rejected`, `pairing_unavailable`,
  `device_removed`, `logged_out`, `network`. DB persists only active valid
  code and never logs it; expiry `expired`/`pairing_expired`; timeout/401 wipe;
  restart reconciles `unavailable`/retryable; per-user isolation/cooldown.
  Bridge `GET /sessions/:user/pairing` + `POST /sessions/:user/pairing/
  {refresh,replay,abandon}` (subscribe replay is an in-process manager API,
  not a bridge HTTP route), `getPairingState`/`subscribePairing`/
  `replayPairing`/
  `refreshPairing`/`abandonPairing`; `browser.ts` plain tuple
  `["ppipac","Android","13"]` + Baileys 7.2.3 patch
  (`patches/baileys+7.2.3.patch`, postinstall/prebuild, copied before `npm
  ci` in Docker) sends `companion_platform_id="1"` /
  `companion_platform_display="Android (ppipac)"`; QR Android index 9;
  DeviceProps `os=ppipac`/ANDROID_PHONE/Android UA; existing linked sessions
  keep old label until fresh unlink+re-pair; live WhatsApp acceptance pending
  device QA; fallback `WA_BROWSER=web`. Clients never silent-refresh/wipe:
  explicit Get new code/Stop, phone input preserved, GET+subscribe/WS replay
  recovery, label from server `linked_device_name` (no invented Android).
- **Native private replies (`c38b114f`, `2c47fbcd`, `ab66ea4e`, `cfaff485`,
  `f715a89a`, `898ca704`):** `POST /chats/{id}/messages` and `POST /scheduled`
  accept `private_reply_message_id` (id of an incoming group message in
  another group; mutually exclusive with `reply_to`). Server validates direct
  target + group source + same account/source + peer via LID/PN aliases; errors
  `private_reply_not_direct`/`private_reply_not_group`/`private_reply_self`
  (400), `private_reply_peer_mismatch` (403), `invalid_private_reply`
  (400), and for sources without native cross-chat quoting `409
  private_reply_unsupported` with `details {"source":"…","fallback":
  "text_prefix"}`. Success stores real cross-chat `reply_to` and encrypted
  `raw_metadata.quoted_snapshot` with `private_reply:true`, bounded
  `source_chat_id`/`source_chat_title`, `source_sender_id`/
  `source_sender_name`, `source_message_id`/`source_remote_id`/`source_kind`/
  `source_text_snapshot`, media flags, view-once/deleted redacted; hydration
  accepts flagged cross-chat target and flat reply source fields. Bridge send
  carries `reply_to_chat_remote_id`, `reply_to_participant`, sanitized
  `reply_to_snapshot`; WhatsApp emits explicit `contextInfo` (`stanzaId`,
  source `remoteJid`, `participant`, sanitized `quotedMessage`), cache hit
  preferred/cache-miss snapshot fallback, synthetic poll quote key, same-chat
  unchanged, view-once/deleted/media safe. Web/mobile/desktop open/reuse DM via
  `POST /chats/direct/from-message`, show composer quote state and native quote
  cards with jump + legacy blockquote fallback; 409/legacy falls back once to
  clean localized text prefix with same `client_id`. Desktop has no scheduled
  `private_reply_message_id` flow; real-device QA pending.
- **Clippal vault + internal agent routes (`2d668da2`):** reserved `clippal`
  account (cannot register/sign in) uses a server-managed encrypted vault:
  `data/assistant.key` (0600 base64 32-byte master, never logged) derives the
  Argon2id KEK, vault has `kdf.kek_source="server"`, server auto-unlocks in
  memory at startup and idempotently migrates legacy plaintext storage
  (`encryption_migrated_v1`; 206 rows/26 media at deploy). **Keep
  `data/assistant.key` backed up; loss = clippal history loss.** Clip-pal
  scripts use loopback `AGENT_TOKEN` routes `POST /internal/agent/clip-pal/
  {messages,context}`, `GET /internal/agent/clip-pal/media/{id}`, `GET
  /internal/agent/users`, `POST /internal/agent/gen-z` (plus existing
  `notify`/`typing`); token never logged, loopback enforced when bound beyond
  loopback; `scripts/lib/clip-pal-server.mjs` is the only client, no direct DB/
  media reads, `--db`/`--server-db` removed and server must run.
- **Web/mobile parity + quiet loading (`e1dd2c9e`, `8fdbe642`, `8ae5c9ef`,
  `9b67623d`, `2ed37f58`, `170ee058`, rule `63105d5f`):** web shell/inbox/dock/
  conversation/bubbles/composer/auth/unlock/settings follow mobile V1–V3 with
  desktop preserved; all clients show logo-only breathing spectacles loading
  per `docs/UI-GUIDELINES.md`. Web quick-PIN/biometric absence and boxed
  register/setup fields remain recorded caveats; desktop host self-update
  pending.

## Polls: one ballot per voter, replaceable

`POST /api/v1/messages/:id/vote` carries the voter's **full new selection** in
`option_ids` and returns the freshly stored `Poll`. A second call replaces the
caller's previous ballot (WhatsApp moves a vote when another option is tapped),
and an empty `option_ids` takes the vote back. Invalid input is still refused:
an unknown option, a closed/expired poll, or more selections than the poll
allows. Native polls whose tally the bridge could not count come back with
`counts_partial: true`; with every count at zero that means the tally is
*unknown*, and clients must not render it as `0 votes`.

Source-aware close/expiry (`ea616e21`, 2026-12-31): `Source::poll_capabilities`
and `Poll::normalize_for_source` are the source of truth used by merge, create/
send, close and reads. WhatsApp has no provider close/expiry and never reports
a provider-finalized state, so its polls always stay open/votable; Telegram
supports close+expiry (user-mode MTProto accounts cannot close native polls;
only bot accounts can); Discord has expiry + provider closed
(`provider_expiry=true`); Slack has `provider_closed=true` (no close/expiry);
Matrix has close + `provider_closed=true` (no expiry); Instagram has provider
closed/expiry only (no close/expiry); Facebook/Snapchat/SMS/local none. `POST /api/v1/messages/:id/poll/close` requires
the source/owner and a successful bridge close; if the bridge rejects/errors,
the server returns `409` (or the bridge error) and does **not** mutate local
state. Creating/sending a poll with an unsupported `expires_at` is rejected;
incoming merge no longer ORs closed/expiry flags; `heal_stale_polls` repairs
stale stored closed/expired rows on unlock/startup (re-encrypt safe) and
broadcasts `message.updated`. Client composers hide/omit expiry for sources
without expiry; mobile/web/desktop helpers respect the same matrix.

## Rules engine (v1)

Rules are per-user automations evaluated on the server after a message is
inserted. The JSON is versioned and validated before storage:

```json
{"version": 1, "all": [
  {"field": "source", "op": "eq", "value": "slack"},
  {"field": "text", "op": "contains", "value": "invoice"}
]}
```

- Fields: `source`, `account_id`, `chat_id`, `sender`, `text`, `kind`,
  `has_media`, `is_group`, `time_window`. Ops: `eq`, `neq`, `contains`,
  `prefix`, `in`, `gt`, `lt`. Groups combine with `all`/`any` and may add one
  nested `not`. No regex or scripts.
- Actions are ordered: `add_label`, `remove_label`, `archive`, `mute`, `pin`,
  `star`, `mark_read`, `forward` (local chat plus source send capability, else
  `unsupported`), `webhook` (explicit opt-in, HMAC-signed, short timeout), and
  `supersede` (mute + label).
- Rules run for all ingested messages, including historical imports and local
  sends. Only matched runs are stored, at most once per `(rule, message)`; the
  unique index is the duplicate guard.
- Loop safety: a forwarded/copied message records
  `raw_metadata.rule_origin = <rule id>`; that rule skips the copy.
- Encrypted users: `conditions`/`actions` are encrypted at rest and decrypted
  into a memory-only cache cleared on lock/logout. Rule `name` remains
  plaintext. A locked vault returns `423` for rule routes and aborts bridge
  ingest before storing anything.
- Several actions can fail independently: earlier actions stay applied, the
  first failure is recorded as a stable code in `rule_runs.error`, and a bounded
  background queue retries up to three times while the vault stays unlocked.

Routes: `GET/POST /rules`, `GET/PATCH/DELETE /rules/{id}`,
`POST /rules/{id}/enable`, `POST /rules/reorder`, `POST /rules/preview`,
`GET /rules/{id}/runs`. Preview is read-only and samples the newest messages.

## Voice-note transcription

Shipped `26d8fd99` + `6124dc8a` (server) with mobile `263e0a58`, web
`386ff99b`, desktop `deeeb438` UI. Contract details in `docs/API.md` §Voice
transcription; shared rules every client/bridge relies on:

- **Endpoints:** `POST /api/v1/messages/:id/transcribe` starts/reads a
  transcription (returns `200` cached `ready`, `202` pending when queued or in
  flight, retry allowed for `failed`/`unavailable`); `GET
  /api/v1/messages/:id/transcript` returns
  `{message_id,status,text,language,error}` with `status`
  `none|pending|ready|failed|unavailable`.
- **Errors:** `423 vault_locked` while locked; `400 not_audio`; `400
  transient_media` for message-level view-once/ephemeral/expired/deleted media
  (hidden/deleted media state or left chat returns `404 message not found`);
  `413 audio_too_large` (> 20 MiB default; Google Speech V1 effective cap
  10 MiB); `400 audio_too_long` (> 5 min default; Google Speech V1 effective
  cap 60 s); `404` for missing message. Friendly failure codes include
  `transcription_interrupted` (stale pending settled on read).
- **Providers/env:** `PPIPAC_STT_PROVIDER=whisper|gemini|google|mock|none`
  (auto whisper→gemini→google→disabled); local `whisper-cli` b5907 +
  `ggml-base.bin` in gitignored `.tools/whisper/` (privacy-safe default;
  live log `provider=whisper ready=true`), Gemini `gemini-transcribe-1` free
  tier (30 RPM / 300 RPD, free-tier data may be used) or Google Cloud Speech
  V1 (60 min/month free), deterministic mock for tests. `WHISPER_BIN`,
  `WHISPER_MODEL`, `WHISPER_THREADS`, `STT_LANGUAGE`, `GEMINI_API_KEY`,
  `GEMINI_STT_MODEL`, `GOOGLE_SPEECH_API_KEY`,
  `GOOGLE_APPLICATION_CREDENTIALS`, `PPIPAC_STT_TIMEOUT_MS=120000`,
  `PPIPAC_STT_MAX_BYTES=20971520`, `PPIPAC_STT_MAX_DURATION_MS=300000`,
  `PPIPAC_STT_CONCURRENCY=2`.
- **Media fields:** `waveform` (JSON array of unsigned ints; clients send ≤64
  normalized 0–100 peaks, server stores as provided without length/range
  validation; mobile live 32 bars / web 28 bars), `transcription`,
  `transcription_status`, `transcription_language`, `transcription_error`;
  upload accepts optional `waveform` JSON + `duration_ms`.
- **Privacy/storage/lifecycle:** ffmpeg decodes to 16 kHz mono 16-bit PCM WAV
  in private mode `0600` temp files removed immediately; audio bytes,
  transcripts and API keys never logged; transcript encrypted at rest in
  encrypted vaults (`transcription_enc`, AAD
  `media.transcription:<media_id>`) + legacy plaintext auto-encrypted at
  unlock, backup archive carries the flag; transient media never decrypted or
  persisted; single-flight per media, semaphore 2, 120 s job timeout; WS
  `message.updated` broadcast on state changes. Clients poll (mobile 1.75 s
  ×60 s, web 1.75 s ×30 s) + merge WS updates. Desktop surfaces `501
  unsupported` if the server lacks transcription.

## Instagram media stream proxy

Shipped `7d843f23` (server) + mobile `9ad9af83` OTA; contract details in
`docs/API.md` §Instagram media stream proxy.

- **Endpoint/auth:** `GET /api/v1/instagram/media/stream` accepts Bearer auth
  **or** query signed token (`account_id`, `user_id`, `token` =
  `<expires_hex>.<hmac>`, 24 h TTL: HMAC-SHA256 keyed by `BRIDGE_TOKEN` over
  domain `ppipac-instagram-media-v1` + user id + account id + length-prefixed
  resource + expiry ms, truncated to 16 bytes) plus `url` or
  `shortcode`/`media_id` (+ `index`/`media_index`). Invalid/missing auth
  `401 invalid_media_token`; expired token `401 media_token_expired`.
- **Range/limits:** forwards `Range` with `206`/`416` + `Content-Range`/
  `Accept-Ranges`; upstream `Accept-Encoding: identity`; 512 MiB cap; connect
  5 s / read 20 s; redirects max 3 with DNS revalidation per hop.
- **SSRF:** production HTTPS only on `*.fbcdn.net`, `*.cdninstagram.com`,
  `*.fbsbx.com`; no credentials/odd ports; reject private/loopback literals
  and DNS answers; blocked redirect `403 blocked_media_url`; invalid source
  `400 invalid_media_url`; test-only private/loopback HTTP mock gated by
  `avatar_allow_private_network`.
- **Refresh/errors:** expired/transport failure with `shortcode` refreshes via
  bridge `GET /accounts/{id}/instagram/media?shortcode=` (10 min cache, 256
  entries), retries once; else `502 upstream_expired` (`upstream_unavailable`/
  `upstream_invalid_response`/`upstream_too_large`), session/rate-limit errors
  passed through.
- **Payload fields:** feed/reels/stories media gain optional `stream_url` +
  alias `media_proxy_url` (absolute signed proxy URL); only feed/reel
  top-level items also gain `shortcode`/`media_id`/`permalink`
  (`https://www.instagram.com/p|reel/<shortcode>/`); stories and media entries
  do not carry `shortcode`/`media_id`/`permalink`. Direct CDN URL fields
  remain fallback. `packages/contracts/openapi.yaml` /
  `packages/contracts/src/index.ts` do not yet include the stream route or
  these Instagram fields (`7d843f23` server-only). Web and desktop have no
  feed/reels UI (recorded skip); proxy is shared for future clients.

## Internal bridge protocol

The server routes by source:

- WhatsApp: existing `services/whatsapp-bridge` on `BRIDGE_URL` (3001).
- Chat sources (Telegram/Discord/Slack/Matrix): `services/bridge-chat` on
  `BRIDGE_CHAT_URL` (3101).
- Meta sources (Instagram/Facebook): `services/bridge-meta` on
  `BRIDGE_META_URL` (3102).
- Snapchat: experimental `services/snapchat-bridge` on
  `BRIDGE_SNAPCHAT_URL` (18103, loopback only).

All use the same authenticated protocol (`x-bridge-token`):

- `POST /accounts/:accountId/start` `{ source, event_url, internal_base_url,
  credentials }` — credentials are plaintext over loopback, never logged.
- `POST /accounts/:accountId/stop`
- `GET /accounts/:accountId/status`
- `POST /accounts/:accountId/send` `{ remote_id, kind, text?, media?, poll?,
  reply_to?, thread_id?, client_id? }` — `client_id` is optional (≤200
  codepoints). Bridge-meta (`78bac86`/`9b7dd8e`) and bridge-chat
  (`58ab64d`/`51a53a0`) keep a per-account in-memory `SendIdempotency` map keyed
  `JSON([remote_id, client_id])` (TTL 10 min, 2000 entries): in-flight
  duplicates coalesce, completed results replay, rejections are not cached.
  Bridge-meta derives a stable Instagram numeric token for
  `client_context`/`mutation_token`/`offline_threading_id` from `client_id`:
  `10^15 + (first8BytesBE(sha256(client_id)) & (2^63-1)) mod (2^63-10^15)`
  (random numeric when absent), applied across text/reply/first-contact/photo/
  video/voice and reactions/votes at session layer. Same
  `client_id` across chats shares the IG token
  (server idempotency key is per chat); provider-side IG dedupe is unverified
  live; maps are per bridge process. Server `ReactInput`/`VoteInput` +
  `ReactRequest`/`VoteRequest` don't carry `client_id` to the bridge and
  scheduled/poll creation use `client_id: None` (follow-ups).
- History/media/contact bridge hardening (`174aca5`, `bb14ad8`): `history`
  events may carry message batches (chunks of 100 accepted in one transaction
  with dedupe, one `chat.updated` + `sync(reason:history)` per chat); WhatsApp
  credentials cap is 16 MiB with compaction on save
  (`processedHistoryMessages=200`, message-secret=1000, retry backoff 1→60 s);
  bridge event queue cap 5000 with critical protection/low-priority eviction
  (live failed-media stays critical); history media pauses after 25 failures.
  WhatsApp view-once video/unavailable media emits neutral stub
  `{kind:"system", view_once:true, text:"View-once media",
  raw_metadata:{view_once_unavailable:true|media_unavailable:true}}`, quotes
  for live/stub view-once use `{conversation:"View-once media"}` with no inner
  media/caption, `video/3gpp`/`video/3g2` are accepted as video, and group
  history authors may arrive in the top-level `message.participant` field.
  Quoted replies may carry `raw_metadata.quoted_snapshot` (text cap 200, media
  kind/MIME only, ephemeral/view-once unwrapped; see quoted reply snapshot
  above). GIF comments may carry `gif_url` (https-only, trimmed, ≤4096 chars).
  Contact/name payloads may carry `name_source`/`saved_name`/`verified_name`/
  `notify_name` and `alias_ids`; bridge app-state contact sync failure resets
  only the collection's `app-state-sync-version` and resyncs fresh snapshots up
  to 5 retries with backoff.
- `POST /accounts/:accountId/login/start` and
  `POST /accounts/:accountId/login/verify` (interactive login; Snapchat
  browser/cookie handshake, see below)
- `POST /accounts/:accountId/edit|delete|leave|read|typing|react|vote|poll/close`
- `POST /accounts/:accountId/pin` (alias `/accounts/:accountId/messages/pin`)
  and `POST /sessions/:userId/messages/pin` for WhatsApp — pin/unpin an
  in-chat message (see "Pin to chat" below)
- `POST /accounts/:accountId/logout`

Bridge → server events:

```json
{ "type": "message", "user_id": "...", "account_id": "...", "source": "discord",
  "event_id": "...", "timestamp": "...", "data": { ... } }
```

Event types: `connection`, `qr`, `chat`, `group`, `message`, `message_update`,
`message_delete`, `message_pin`, `reaction`, `receipt`, `presence`, `typing`, `poll`,
`poll_update`, `contacts`, `history`. The server deduplicates by `event_id`.

WhatsApp "Pin to chat" (`f17be75`, `f87fa8d`; server `bc494cd`, `e46d8e5`):

- Bridge routes `POST /sessions/:userId/messages/pin`, `POST
  /accounts/:accountId/messages/pin` and alias `POST /accounts/:accountId/pin`.
  Request JSON: `{ remote_id, message_remote_id, pinned, duration_seconds?,
  sender_remote_id?, from_me? }` (`remote_id` is the chat JID;
  `duration_seconds` ∈ `86400|604800|2592000`, defaults to 7 days when pinning;
  `sender_remote_id`/`from_me` address the target message key in groups). It
  validates JIDs, boolean and durations and responds `{"status":"ok",
  "remote_id","message_remote_id","pinned"}`. Baileys sends
  `sock.sendMessage(jid, {pin: key, type: 1|2, time})` (`pinInChatMessage` +
  `messageAddOnDurationInSecs`; unpin type 2 has no time) with key
  `{remoteJid, id, fromMe, participant?}` and LID→PN resolution. Permission
  refusal/403 returns HTTP 403 `{"error":{"code":"forbidden","message":"Only
  group admins can pin messages in this group."}}`; bridge 401 → `401
  unauthorized`; bad input → `400`. A mock echo is supported for tests.
- Inbound `message_pin` event data: `{chat_remote_id, message_remote_id,
  pinned, pinned_at, duration_seconds?, expires_at?, actor_remote_id?,
  actor_name?, from_me?}`. The bridge extracts it from `messages.upsert`
  before the system-message drop (unwraps ephemeral wrappers; skips history
  outer `pinInChat`). The server answers `425 retry_later` when the target is
  not stored yet, dedupes by `event_id`, clamps duration at 2592000 with a
  604800 fallback, keeps >3 pins for WhatsApp accuracy, and LID duplicate
  merge unions pin fields. Delivered pins broadcast `message.updated` +
  `chat.updated`.

Media: legacy WhatsApp uses `POST /internal/users/:userId/media` and
`GET /internal/users/:userId/media/:id`. Account-scoped bridges use
`POST /internal/accounts/:accountId/media` and
`GET /internal/accounts/:accountId/media/:id`; the token group must match the
account source and a message from another account is rejected. Credentials are
stored encrypted at rest by the server and passed to the bridge at start.

Bridge tokens are scoped: `BRIDGE_TOKEN` (WhatsApp), `BRIDGE_TOKEN_CHAT`
(Telegram/Discord/Slack/Matrix), `BRIDGE_TOKEN_META` (Instagram/Facebook) and
`BRIDGE_TOKEN_SNAPCHAT` (Snapchat). The values must be distinct; the server
refuses to start when a scoped token equals `BRIDGE_TOKEN` or another scoped
token, because a shared token cannot be authorized for one group only. A
bridge event whose `source` or `account_id` does not belong to the token's
group is rejected with `403`.

Snapchat sidecar conformance (`e0f9d29`, `9c2d019`, `72142a7`; sidecar
`4e15751`, `54bd090`, `fc09804`, `f2b5b85`): credentials are vaulted as
`{mode:"user", cookies, user_agent, storage_state?}` (cookies accept an object
array, name/value map, `Cookie` header or storage state; non-Snapchat cookies
are rejected; `__Host-sc-a-auth-session` stays host-only on
`accounts.snapchat.com`). Interactive login: `login/start` returns
`{state:"browser_required", detail, login_url, user_agent, cookie_domains}`
and `login/verify` validates cookies in a throwaway Chromium context, returning
the vaultable credentials blob only when authenticated (`login_rejected` /
`browser_unavailable` errors; server timeouts 30 s start / 75 s verify). Events
are `connection`, `message` and local `receipt`: `message` carries standard
chat/message fields (`view_once`, `media`, `reply_to_remote_id`, `direction`,
`raw_metadata.snapchat` with `content_type`/`decrypted`/`from_me`/placeholder
markers); inbound snaps map to `image`/`video` with `view_once:true` (or
placeholder text when payload-less/decrypt-failed); self-authored messages
from another device arrive as outgoing `message` events with
`direction:"outgoing"` and `raw_metadata.snapchat.from_me:true`, stored without
duplicate/unread/notification; `receipt` is local `status:"sent"` only after a
confirmed remote id (no read/view receipts, `/read` and `/typing` are no-ops,
`capabilities.read_receipts:false`, never `displayedMessages`/`mark_viewed`/
readreceipt viewhistory/screenshot/replay/`UpdateContentMessage`). Sends accept
`client_id` (in-memory idempotency 10 min) and return a confirmed remote id or
an empty local-sent marker. The server buffers unmatched receipts per account
(120 s TTL, 512 max) and applies them when the send response, self echo,
scheduler, caption split or rule-forward assigns the remote id; status
promotion is forward-only.

Reaction events include `from_me` when the bridge account itself sent the
reaction. Account bridges that omit it are still deduplicated when
`sender_remote_id` matches the account's `remote_account_id`. A removal with
an empty `emoji` (WhatsApp sends this) clears every reaction from that sender.

`Poll.id` must be a UUID. Bridges that identify polls by network ids derive a
stable v5-style UUID from the id (WhatsApp, chat and Meta bridges all do) so
poll updates keep matching the original poll.

Account start requests include `user_id`, the owner of the account. The server
does not trust the `user_id` in inbound account events: it resolves the owner
from the authenticated `account_id` (and still checks the source and token
group). A bridge that echoes the account id in `user_id` therefore cannot lose
events or cross users.

Account-scoped bridges must upload and fetch media through
`/internal/accounts/:accountId/media`; the user-scoped media routes are
WhatsApp-only. Attachments are attached to a message before the account-scoped
fetch route will serve them.

Deleting a bridge account deletes its chats, messages, and the media rows and
files that only those chats referenced. Credentials and the account row are
removed in the same request; if the vault is locked the request fails without
changing anything. The server broadcasts `chat.deleted` (`data.chat_id`) for
every removed conversation so open clients drop it immediately.

A user can rename an account with `PATCH /accounts/{id}`. The stored name is
only replaced by a bridge-reported `display_name` while it is still the source
default, so a reconnect never reverts a custom name.

`connection` events may include `display_name`, `remote_account_id` and a full
`capabilities` object. The server persists the last reported values, so a
bridge can advertise narrower capabilities than the static source matrix
(for example Instagram has no mentions). Start and status responses may carry
the same fields.

## Credentials

Each account stores a JSON credential blob encrypted with the user's DEK under
`data/users/<username>/accounts/<account_id>/credentials.enc` (AAD binds user,
account, source). The public API never returns credentials. The bridge receives
them only over loopback at start; no logging. Tokens must be revocable from the
UI (`logout`/delete).

## Google Drive backup

- Bridges mark content that is meant to vanish (`view_once`, `ephemeral`,
  `ephemeral_seconds`, `expires_at`, Meta's `raven_media` with `view_mode`) in
  the message or its `raw_metadata`. The server keeps such content out of the
  archive and off Drive; a mark that only arrives with a replay or an edit
  removes a copy that was made already.
- The clients' API is in `docs/API.md` ("Drive encrypted backups", "Restore
  from Google Drive" and "Files only on Google Drive"), setup and limits in
  `docs/DEPLOYMENT.md`. Mobile and web have full backup/restore/offload UI;
  desktop 0.2.7 adds backup status/connect/run + legacy server-backup gate
  (`65fb38fc`/`e8af3698`), while full Drive restore/offload/retention/media UI
  remains a recorded desktop gap.
- An attachment may be only on the user's Drive. `GET` of a file, also by a
  bridge, may therefore take longer or answer `503 media_drive_unreachable`
  (try again after `Retry-After`), `503 media_drive_access`, `404 media_lost` or
  `502 media_damaged`, but never with part of a file.

## UI requirements (web is the beta reference)

- Unified inbox: source rail/filter, account switcher, source badges, unread,
  search; WhatsApp remains one source among many.
- Connect accounts: one flow per source, credential fields driven by
  `GET /sources`; test/start; status; error; delete.
- Capability-aware composer and message actions: only show poll, reaction,
  thread, edit, delete, voice, sticker, pin when the source supports it.
- Polls: create (question, 2–10 options, multiple, anonymous, expiry), render
  native/local state, vote, close, show totals and who voted where the API
  allows. Do not imply bot voting on networks where it is impossible.
- Threads: thread view/reply for Discord/Slack/Matrix.
- Reactions: picker and chips; counts; who reacted where available.
- Account status: per-account connection state, reconnect, logout, error text.
- Honest limits: Instagram/Facebook need Meta apps/permissions/app review;
  Discord/Slack/Telegram need bot/app tokens; Matrix needs a homeserver token.
  No fake "connected" states; a mock mode is clearly labelled.
- Design: follow `docs/DESIGN.md`, `apps/web/DESIGN-NOTES.md`, and the
  `frontend-design` skill. The brand agent provides a logo/design language in
  `brand/` and `apps/web/public/brand/`; the UI agent may use it.

## Agent ownership (avoid conflicts)

- Foundation: `apps/server/**`, `packages/contracts/**`, `docs/API.md`,
  root `Cargo.toml/lock`.
- Chat bridges: `services/bridge-chat/**` only.
- Meta bridges: `services/bridge-meta/**` only.
- WhatsApp: `services/whatsapp-bridge/**` only.
- Snapchat: `services/snapchat-bridge/**` only.
- Web UI: `apps/web/**` only.
- Brand/design: `brand/**`, `apps/web/public/brand/**`,
  `docs/DESIGN-LANGUAGE.md` only.
- Desktop: `apps/desktop/**` only.
- Mobile: `apps/mobile/**` only.
- DevOps/docs: root `README.md`, `docker-compose.yml`, `.env.example`,
  `docs/BRIDGES.md`, `scripts/**` only.
- Security: `docs/SECURITY-REVIEW.md` only (read-only review).

No agent runs `git`. No agent edits files outside its scope. Bridge services are
standalone packages; do not edit the root `package.json`/lock from a bridge
agent. The final integration run will reconcile dependencies.
