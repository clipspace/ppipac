# Server-local ppipac messaging

*Co-created by ai DeepSeek V4.1 Flash 1017*

A server-local room is a conversation that exists only inside one ppipac
instance. It has no bridge account, no remote network, and no traffic to the
public internet. The shared **ppipac lobby** is the first such room.

This page describes what is implemented today, what the wire shape looks like,
and where the edges are. It is intentionally narrower than the bridge
documentation: local messaging is text-only for now.

## What it is

- The lobby is one `group` chat titled `ppipac lobby` that is created lazily for
  every account on the instance.
- Every account can read every message in the lobby. There are no membership
  controls, private rooms, or per-account visibility rules yet.
- A message is **copied** into each account's own storage. Each copy is
  encrypted with that account's own vault key, exactly like a bridged message.
- The sender keeps the original `outgoing` message; other accounts receive an
  `incoming` copy with the sender's username attached.

The server-side implementation lives in
[`apps/server/src/local.rs`](../apps/server/src/local.rs). Chat source reporting
happens in `ChatDto` in
[`apps/server/src/api/mod.rs`](../apps/server/src/api/mod.rs).

## Wire shape

### Chat

| Field        | Value                                                        |
| ------------ | ------------------------------------------------------------ |
| `title`      | `ppipac lobby`                                               |
| `kind`       | `group`                                                      |
| `source`     | `local` (reported by `ChatDto`, see note below)              |
| `account_id` | `null`                                                       |

`remote_id` is **not** exposed on the wire. The server stores the lobby with
`remote_id = ppipac:lobby` internally and uses it to match chat rows.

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
| `kind`         | `text`                                     |
| `direction`    | `incoming`                                 |
| `sender_id`    | the sender's user UUID as a string         |
| `sender_name`  | the sender's username                      |
| `status`       | `sent`                                     |
| `text`         | the original text, or `[attachment]`       |
| `account_id`   | `null`                                     |
| `reply_to`     | `null`                                     |
| `thread_id`    | `null`                                     |
| `poll`         | `null`                                     |

The copy is stored with the internal dedupe key
`remote_id = ppipac:msg:<original-message-uuid>`. Like the chat's `remote_id`,
this key is not serialized to clients.

The sender's own row keeps its original direction, media reference, poll, reply
and thread fields. Those extras are **not** copied to other accounts.

Known gap: the current server still serializes a local copy's `message.source`
as `whatsapp`, because the underlying row uses the legacy `Source::Whatsapp`
enum. Use the parent chat's `source` for capability decisions. Do not branch on
`message.source` to decide whether a room is local.

## Encryption and delivery semantics

- **Per-account copies.** Fan-out writes a separate row into every other
  account's `UserStorage`, so each copy is encrypted with that account's vault
  key. The server never writes one shared plaintext thread.
- **At-least-once, deduplicated.** A copy carries
  `remote_id = ppipac:msg:<id>`. Replaying the same message upserts on that
  `remote_id` instead of creating a duplicate. Delivery is therefore
  at-least-once rather than exactly-once, and clients can safely re-sync.
- **Locked vaults.** If an account's vault is locked (or not opened yet),
  `storage_for()` fails and the copy is held in an in-memory `LocalQueue`.
  It is flushed on the account's next unlock. Pending copies are never written
  as plaintext.
- **Bounded hold queue.** The queue keeps at most **500** pending copies per
  account. Further copies are silently dropped for that account. This is a
  bound on an offline stretch, not durable storage.
- **Lost on restart.** The hold queue is in memory only. If the process
  restarts while a vault is still locked, copies waiting for that vault are
  lost. Unlocked accounts already have their copies in storage and are
  unaffected.
- **Ordering.** Copies keep the original message timestamp, but delivery time
  can differ per account. The queue preserves insertion order per account.
  There is no global ordering guarantee across accounts.

## What is not supported

These are deliberately off in the client capability matrix
(`local` advertises `text: true` and nothing else). Do not present them as
working:

- **Attachments and media.** Other accounts receive the literal text
  `[attachment]`; the file itself stays with the sender. Local capabilities
  report `media: false` and `attachments: false`.
- **Reactions, replies and threads.** Not fanned out. `replies` and `threads`
  are `false`; replies are dropped, not copied as quoted text.
- **Local polls.** A local poll is currently stored for the sender only. The
  fan-out copy has `kind: text` and no poll summary, so other accounts do not
  receive a usable poll. `local_polls` is `false`.
- **Edits and deletes.** Editing or deleting a message affects only the acting
  account's copy. There is no edit/delete fan-out, so `edits` and `deletes` are
  `false`.
- **Read receipts and typing/presence.** There is no cross-account receipt or
  presence channel. `read_receipts`, `typing` and `presence` are `false`.
- **Direct 1:1 rooms.** Only the shared lobby is implemented.
- **Server-side capability enforcement.** `chat_capabilities()` still reports
  the stored `whatsapp` capability set for a local chat, so a hand-crafted API
  request could attach media or create a poll. Clients must gate the UI from
  the reported chat source, not rely on the server rejecting the request. Fixing
  this is a follow-up.

## Client behavior

- The web client shows a glasses-style **ppipac** badge where source badges
  appear; mobile and desktop label the source **ppipac**.
- The web and mobile conversation header states: "Messages here never leave this
  server. Every account on this instance can read them."
- The composer shows a "Stays on this server" note and hides attachment,
  reaction, reply, poll, edit and delete affordances because the capability
  matrix is text-only.
- The lobby empty state explains that the first message is readable by every
  account on the instance.

## Design sketch: direct messages

A future 1:1 local DM can reuse the same delivery path with a stable room id:

```
ppipac:dm:<uuid-a>:<uuid-b>
```

- Sort the two account UUIDs and join them, so both participants derive the
  same `remote_id` without a lookup table.
- Create the chat lazily for both accounts, with `kind: direct`,
  `account_id: null`.
- Fan out to exactly the two participant ids instead of every account. The
  existing `deliver_room_message` loop needs a recipient set rather than
  `list_users()`.
- Keep per-account encrypted copies and the same
  `ppipac:msg:<id>` dedupe key.
- Extend capabilities only when fan-out actually carries the feature. Media
  needs a server-side blob reference that both accounts can fetch; replies,
  reactions, edits and receipts need explicit fan-out and tombstones.
- Decide whether DMs should skip the shared lobby index entirely. Today
  `index_message` is per-account, so this is a policy choice, not a schema
  blocker.

The important invariant: the room id must not reveal more than the two
participant UUIDs, and neither participant may be able to enumerate other
rooms.
