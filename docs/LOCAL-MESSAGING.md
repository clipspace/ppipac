# Server-local ppipac messaging

*Co-created by ai DeepSeek V4.1 Flash 1017*

A server-local room is a conversation that exists only inside one ppipac
instance. It has no bridge account, no remote network, and no traffic to the
public internet. Two shapes exist today: the shared **ppipac lobby**, and
**1:1 direct rooms** between two accounts.

This page describes what is implemented today, what the wire shape looks like,
and where the edges are. It is intentionally narrower than the bridge
documentation: the shared lobby is text-only, while a 1:1 direct room also
fans out typing indicators and attached media (photos, videos, audio, files)
into the peer's own vault.

## What it is

- The lobby is one `group` chat titled `ppipac lobby` that is created lazily for
  every account on the instance.
- Every account can read every message in the lobby. There are no membership
  controls or per-account visibility rules.
- A 1:1 room is created with `POST /api/v1/chats/direct` and a `username`. Both
  sides derive the same internal room id from the sorted account UUIDs, so no
  lookup table is needed. The peer's copy of the chat appears when the first
  message is delivered, not when the room is opened.
- A message is **copied** into each recipient's own storage. Each copy is
  encrypted with that account's own vault key, exactly like a bridged message.
- The sender keeps the original `outgoing` message; other accounts receive an
  `incoming` copy with the sender's shown name attached.

The server-side implementation lives in
[`apps/server/src/local.rs`](../apps/server/src/local.rs). Chat source reporting
happens in `ChatDto` in
[`apps/server/src/api/mod.rs`](../apps/server/src/api/mod.rs).

## Wire shape

### Chat

| Field        | Lobby                          | 1:1 room                       |
| ------------ | ------------------------------ | ------------------------------ |
| `title`      | `ppipac lobby`                 | the other account's shown name |
| `kind`       | `group`                        | `direct`                       |
| `source`     | `local` (reported by `ChatDto`) | `local`                        |
| `account_id` | `null`                         | `null`                         |

`remote_id` is **not** exposed on the wire. The server stores the lobby with
`remote_id = ppipac:lobby` and a 1:1 room with
`ppipac:dm:<uuid-a>:<uuid-b>` (UUIDs sorted) internally, and uses those to match
chat rows. Each participant's row can carry a different title, because the
title is the other person's name.

The chat row is stored with `source = whatsapp` and `account_id = null` for
compatibility with pre-beta rows. `ChatDto` reports `source: "local"` when the
chat has no account and either no internal `remote_id` or one starting with
`ppipac:`. Clients should trust the reported `source`; they cannot and should
not infer it from a raw row.

Any future local room should use the same internal prefix. `is_local_chat()`
treats a chat as local when `account_id` is `null` and `remote_id` starts with
`ppipac:`.

### Message

A fan-out copy is inserted with:

| Field          | Value                                      |
| -------------- | ------------------------------------------ |
| `kind`         | `text`, or the media kind (`image`, `video`, `audio`, `sticker`, `document`) for a copied attachment |
| `direction`    | `incoming`                                 |
| `sender_id`    | the sender's user UUID as a string         |
| `sender_name`  | the sender's display name, or username     |
| `status`       | `sent`                                     |
| `text`         | the original text/caption; `null` for a captionless attachment when its media was copied, or `[attachment]` only when the media could not be copied |
| `media`        | a reference to the recipient's own copied `Media` row (fresh id) |
| `account_id`   | `null`                                     |
| `reply_to`     | `null`                                     |
| `thread_id`    | `null`                                     |
| `poll`         | `null`                                     |

The copy is stored with the internal dedupe key
`remote_id = ppipac:msg:<original-message-uuid>`. Like the chat's `remote_id`,
this key is not serialized to clients.

The sender's own row keeps its original direction, media reference, poll, reply
and thread fields. Polls, replies and threads are still **not** copied to other
accounts; a 1:1 room copies the media attachment itself.

Local copies use `Source::Local`, so both the parent chat and the message
serialize their `source` as `local` (`message.source` is `local`, not
`whatsapp`).

## Encryption and delivery semantics

- **Per-account copies.** Fan-out writes a separate row into every other
  account's `UserStorage`, so each copy is encrypted with that account's vault
  key. The server never writes one shared plaintext thread.
- **At-least-once, deduplicated.** A copy carries
  `remote_id = ppipac:msg:<id>`. Replaying the same message upserts on that
  `remote_id` instead of creating a duplicate. Delivery is therefore
  at-least-once rather than exactly-once, and clients can safely re-sync.
- **Locked vaults.** If an account's vault is locked (or not opened yet),
  `storage_for()` fails and the copy is held in a `LocalQueue`.
  It is flushed on the account's next unlock. Pending copies are never written
  as plaintext. For media, the plaintext bytes are read from the sender's vault
  at fan-out time and held in that same queue; on unlock they are
  encrypted with the recipient's own vault key as a fresh `Media` row.
- **Media copies.** Every recipient gets an independent media row with a new
  UUID and their own bytes (plain for the assistant, encrypted with the
  recipient's DEK for people). The sender's media id/path is never exposed to
  the recipient and cannot be fetched through their token. Thumbnails are
  regenerated in the recipient's vault. Copied media is always a normal,
  persistent attachment: the sender's view-once, ephemeral and expiry flags are
  reset and not propagated. Only one attachment per message is supported,
  matching `POST /api/v1/chats/{id}/messages`. If the sender's media bytes
  cannot be read, the copy falls back to a `[attachment]` text marker instead
  of failing delivery.
- **Bounded hold queue.** The queue keeps at most **500** pending copies per
  account. At capacity the oldest queued copy is dropped with a warning log
  (newest copies win). Queued media bytes also have a per-account budget of
  **32 MiB**: when adding an attachment would exceed it, its bytes are not
  retained and the queued copy degrades to a `[attachment]` text marker (with a
  warning logged once per locked stretch). This is a bound on an offline
  stretch, not an archive.
- **Survives a restart.** Every queued copy, follow-up action and bridge event
  is also written to `vault_inbox` in `server.db`, sealed with the recipient's
  public inbox key (X25519 + XChaCha20-Poly1305). The secret half is derived
  from the DEK, so only an unlocked vault can open a row; the row is deleted
  after delivery. The public key is published on unlock: an account that has
  not unlocked since this was introduced still waits in memory only.
- **Notification of a locked vault.** The push carries `locked`, `chat_ref` and
  `chat_ref_account` instead of a chat id and ends with an "unlock to read"
  line. After the unlock the phone calls `GET /api/v1/chats/resolve`, which
  stores the waiting messages before it answers.
- **Ordering.** Copies keep the original message timestamp, but delivery time
  can differ per account. The queue preserves insertion order per account.
  There is no global ordering guarantee across accounts.

## What is not supported

The client capability matrix starts from `Capabilities::TEXT_ONLY` (the
`local` source advertises `text: true` and nothing else) and the server enforces
the same matrix, so a hand-crafted request fails with
`unsupported_capability` instead of storing a sender-only copy. The **shared
lobby** uses `TEXT_ONLY`; a **1:1 room** advertises `Capabilities::local_dm()`,
which adds the actions that only touch its two participants — receipts, edits,
deletes, reactions, mentions, typing and media — and still refuses everything
below.

- **Attachments and media (1:1 only).** A local send with `media_ids` succeeds
  in a 1:1 room (`media: true`, `attachments: true`), and the attachment is
  copied into the peer's vault as described above. The lobby rejects it with
  `409 unsupported_capability` and keeps `media: false`/`attachments: false`.
  Only one media item per message is accepted (albums are not supported).
  View-once stays unavailable (it is a WhatsApp-only flag); sender media that
  carried a view-once/ephemeral flag or expiry arrives at the recipient as a
  normal persistent photo.
- **Replies and threads.** Rejected server-side. `replies` and `threads` are
  `false`; replies are not copied as quoted text.
- **Private replies.** `private_reply` is `false`: a local room has no network
  peer identity to resolve into a direct chat.
- **Local polls.** Rejected server-side: the fan-out copy would have no usable
  poll, so `local_polls` is `false`.
- **Reactions.** In a 1:1 room a reaction is written into the other account's
  own copy and broadcast there; `reactions` is `true` only for a direct room,
  never for the shared lobby.
- **Edits and deletes.** In a 1:1 room an edit or a delete-for-everyone is
  mirrored into the other account's own copy. A plain local delete still
  affects only the acting account, and the lobby accepts neither.
- **Read receipts.** In a 1:1 room, opening the conversation writes a read
  receipt into the sender's own copy and broadcasts it there, gated by the
  reader's `privacy.read_receipts` switch. The lobby has no single peer, so it
  stays receipt-free.
- **Typing (1:1 only).** `POST /api/v1/chats/{id}/typing` in a 1:1 room never
  calls a bridge: it broadcasts a `typing` WS event
  (`{chat_id, user_id, is_typing, timestamp}`) to the peer with the peer's own
  chat id and the sender's user UUID as `user_id`. It is gated by the sender's
  `privacy.typing_indicators` switch (off returns `{ok:true, sent:false}`
  without broadcasting). The peer's chat row is only updated if it already
  exists, and a locked peer vault or missing room is ignored. The lobby stays
  `typing: false` and rejects typing with `409 unsupported_capability`.
  `POST /internal/agent/typing` (`x-agent-token`, `{user?, is_typing}`) sends
  the same event as clip pal into the target's assistant DM and returns
  `{ok:true}`. `presence` stays `false` in every local room.
- **Voice notes / stickers.** `voice` and `stickers` remain `false`. An uploaded
  audio/document file can still be attached through the generic media upload
  flow; the capability flags only hide the dedicated recording/sticker UI.
- **Group management.** A 1:1 room is always exactly two accounts; the server
  derives the room from their UUIDs and does not support adding a third.
- **Directory listing.** There is no account list. A room is opened by exact
  username, and an unknown name returns `404`.

## Client behavior

- The web client shows a glasses-style **ppipac** badge where source badges
  appear; mobile and desktop label the source **ppipac**.
- The web chat list has a **New ppipac message** form under the search field;
  mobile has a chat icon at the end of the inbox search row that opens the same
  username sheet; desktop has a username field under its conversation search.
- The web and mobile conversation header states: "Messages here never leave this
  server. Every account on this instance can read them." (lobby only)
- The composer shows a "Stays on this server" note. In a 1:1 room it enables
  the attachment picker and typing indicator; the shared lobby hides
  attachment, reaction, reply, poll, edit and delete affordances because its
  capability matrix stays text-only.
- The lobby empty state explains that the first message is readable by every
  account on the instance.

## Direct rooms: implementation notes

- The room id is `ppipac:dm:<uuid-a>:<uuid-b>` with the two account UUIDs
  sorted, so both participants derive the same value without a lookup table.
- `POST /api/v1/chats/direct` accepts `{ "username": "…" }`, resolves the peer,
  rejects self-addressing, and upserts only the caller's row. The peer's row is
  created lazily when the first message is delivered, so opening a conversation
  does not leave an empty chat in someone else's inbox.
- Fan-out goes to exactly the two participants; a room id naming anyone else is
  ignored. Per-account encrypted copies keep the same
  `ppipac:msg:<id>` dedupe key as the lobby.
- `index_message` stays per-account, so a DM is searchable only for the account
  that holds a copy.

The important invariant: the room id must not reveal more than the two
participant UUIDs, and neither participant may be able to enumerate other
rooms.
