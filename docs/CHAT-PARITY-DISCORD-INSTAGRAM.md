# CHAT-PARITY: Discord and Instagram (messages only)

#Co-created by ai DeepSeek V4.1 Flash 1017

> **Update (2026-12-23, `beta` @ `a2a4670`).** This is the 2026-12-13 research
> snapshot; see [CLIENT-PARITY.md](CLIENT-PARITY.md) for the current
> mobile/web/desktop matrix. Shipped since: directory/mute routes and Telegram
> entity filtering/FloodWait + Matrix direct-room dedupe (`42f4963`, `a42b5b5`),
> Instagram DM polls read/vote, replies/quotes, reactions and mute
> (`3698be0`, `bbbbfd6`, `8f875bf`), plus the 2026-12-22/23 global directory
> search/direct-start endpoints. The narrow per-network gaps below remain
> research notes where they still match the tree.

Status: research snapshot, 2026-12-13, `beta` @ `e790ddd`. This is the
per-network detail for item 1 of `TODO.md` ("chat parity with the real
clients"); the cross-network summary belongs in `docs/CHAT-PARITY.md`.

Scope is **messages only**: text, media, replies, reactions, edits, deletes,
threads, mentions, typing, read state, polls. No calls, no stories/feeds, no
presence work beyond what already exists.

Read this with [FEATURE-PARITY.md](FEATURE-PARITY.md) and
[USER-SESSIONS.md](USER-SESSIONS.md). Where this document says "the real
client", it means the code paths cited in the row, not a memory of using the
app.

## Method and sources

Everything below was read from a checkout, at these commits:

| Role | Source | Commit / date |
| --- | --- | --- |
| ppipac | this tree | `e790ddd`, branch `beta` |
| Discord client mod | [Vencord](https://github.com/Vencord/Vencord) | `7d6d15f`, 2026-12-12 |
| Discord Android model | [Aliucord](https://github.com/Aliucord/Aliucord) | `2e9a2cc`, 2026-11-26 |
| Discord user-token API | [discord.py-self](https://github.com/dolfies/discord.py-self) | `f3301d9`, 2026-12-08 |
| Discord object shapes | [discord-api-types](https://github.com/discordjs/discord-api-types) | `7fd1ca8`, 2026-12-13 |
| Discord policy | <https://docs.discord.com/developers/topics/oauth2> and [rate-limits](https://docs.discord.com/developers/topics/rate-limits) | fetched 2026-12-13 |
| Instagram private API | [dilame/instagram-private-api](https://github.com/dilame/instagram-private-api) `1.46.1` (the version pinned in `services/bridge-meta/package.json`) | `3a153c4`, 2024-03-08 |
| Instagram real bridge | [mautrix/instagram](https://github.com/mautrix/instagram) | `d3a3a10`, 2024-03-02 |

Clones lived in `/tmp/opencode/refs` and were deleted after this was written.

Two corrections to the brief, because they change the conclusions:

- **ppipac does not use `discord.js`.** `services/bridge-chat` has no Discord
  dependency at all (`services/bridge-chat/package.json`), the adapter is a
  hand-rolled REST client plus a raw gateway loop (`discord.ts:1-2, 258-305,
  439-534`). `discord.js` would therefore be a rewrite, not an upgrade; I used
  `discord-api-types` for object shapes and `discord.py-self` for the user-token
  routes instead.
- **Vencord, Equicord and Aliucord are not independent clients.** They patch
  Discord's own bundle (Vencord: `src/plugins/*/index.tsx` are webpack regex
  patches; Aliucord: `patches/src/**/*.patch` are smali patches). They are
  still the best evidence for *behaviour* ("the real client shows X, and a
  plugin had to dig it out of a store") but they contain no message pipeline of
  their own. Where I needed a from-scratch implementation I used
  `discord.py-self` and for Instagram `mautrix/instagram`.

## Account safety, because it changes the ranking

**Discord user mode is the only way to carry DMs at all.** A bot cannot have
friends and cannot be added to group DMs
(<https://docs.discord.com/developers/topics/oauth2>, "Bot vs User Accounts",
points 1-2), and the OAuth2 scope that would expose DMs
(`dm_channels.read`) is "only available to approved partners" (same page,
scope table). The same page: *"Developers must abide by the terms of service,
which includes refraining from automating standard user accounts (generally
called 'self-bots')"*. So:

- Any Discord DM feature in ppipac rides on a ToS violation that can end in a
  permanent ban. The UI must keep saying so before credentials are stored
  (`discord.ts:331-340` already does).
- Therefore the account-safety rows are **P0, above every feature row**: it
  does not matter how good the message pipeline is if the account is banned.
  Rate limits are keyed to the authentication (a user token gets its own
  buckets, per route and globally), and more than 10,000 invalid responses
  (401/403/429) per 10 minutes gets the IP temporarily banned
  (<https://docs.discord.com/developers/topics/rate-limits>). `discord.py-self`
  opens its README with the same warning (`README.rst:20`) and still ships an
  elaborate header/identify impersonation because enforcement is behavioural
  (`discord/tracking.py:250-260`).
- Recommendation: keep bot mode for servers/channels, use user mode only for
  DMs, make the risk text impossible to miss, and prefer the *honest* subset of
  impersonation (see "Do not copy").

**Instagram user mode has no official DM API for personal accounts.** The
official path is Graph/Instagram Messaging for professional accounts only
(`services/bridge-meta/src/meta/capabilities.ts:55-59` says so in-tree), so
personal DMs also ride on an unofficial API. The concrete limits we can see:

- The pinned library does **not retry** (`src/core/request.ts:39-41`,
  `maxAttempts: 1`) and has first-class errors for enforced blocks:
  `IgActionSpamError` with `feedback_required` and an expiry date
  (`src/errors/ig-action-spam.error.ts`), `IgRequestsLimitError`, checkpoint
  and login-required errors. None of those are handled specially by ppipac's
  poller (`instagram-user/session.ts:451-479`), so an enforced pause is retried
  like a flaky network, which is exactly what lengthens a block.
- The load matters more than the risk text: defaults poll the inbox every 5 s
  (`session.ts:396-406`, `INSTAGRAM_POLL_INTERVAL_MS` default 5000 in
  `services/bridge-meta/src/config.ts:238-243`) and each cycle may fetch up to
  three inbox pages (`session.ts:485-500`) — roughly **2,160 requests/hour**,
  each of which is a full inbox page (`src/feeds/direct-inbox.feed.ts:20-36`,
  `limit: 20`, `thread_message_limit: 10`). That is the single most dangerous
  thing in this document.
- Recommendation: the transport row is P0, and it should be prioritised over
  every Instagram *feature* row. Polling less is not a fix; a persistent
  connection is.

## Discord

Real-client evidence is cited as `repo file:line`. "Today" is ppipac.

| P | Feature | What the real client does | What ppipac does today | Gap | Best variant — why |
| --- | --- | --- | --- | --- | --- |
| P0 | DM / group-DM list at startup | READY carries `private_channels` (+ `lazy_private_channels`) and the library ingests both (`dpself discord/state.py:1967`); a fresh list is `GET /users/@me/channels` (`discord/http.py:1336-1337`) | Caches guild channels only (`discord.ts:573-583, 660-682`); DM channels are resolved lazily, one `GET /channels/{id}` per new chat (`discord.ts:684-699`) | Inbox is empty until somebody writes to you; no chat names, no avatars | Read `READY.private_channels` and emit a `chat` per channel. Zero extra requests, instant inbox — the same data the official client uses. |
| P0 | Backlog / history on open | `GET /channels/{id}/messages` with `before`/`limit` paging (`dpself discord/http.py:1616`) when a channel is opened | No history path at all; only live gateway events (`discord.ts:564-658`). The server already accepts a `history` event (`apps/server/src/api/mod.rs:5998-6001`) and Slack uses it (`slack.ts:676-690`) | Everything older than the moment the account was connected is invisible | Copy Slack's shape: page 50 at a time, emit `history` with `historical: true`. Reuses the server path that already exists. |
| P0 | Rate limiting (per user token) | Parses `X-RateLimit-Bucket`/`Remaining`/`Reset-After` and `retry_after`; limits are per user, and 10k invalid responses per 10 min is a temporary ban (<https://docs.discord.com/developers/topics/rate-limits>) | `DiscordApi.call` throws on any non-2xx with no header parsing and no retry (`discord.ts:269-304`); the only retry in the tree is the bridge→server hop (`events.ts:196-210`) | A burst of reactions/typing during a poll or an edit storm turns into a 429 storm and then a ban | Small bucket queue inside `DiscordApi` (key by route + `retry_after`). It is the official client's behaviour and the only thing that keeps a user token alive. |
| P0 | Own messages from another device | The user gateway delivers `MESSAGE_CREATE` for your own sends; the client renders them inline | Drops every message whose author is yourself (`discord.ts:704-706`) | Anything typed in the phone app never appears in ppipac — the archive is silently incomplete | Emit with `direction: "outgoing"`, dedupe by `remote_id` (Instagram already does exactly this, `instagram-user/session.ts:573-597`). |
| P0 | Multiple attachments | `attachments` is an array; the client lays the images out as a grid (`api-types payloads/v10/message.ts:105`) | Keeps `attachments[0]` only (`discord.ts:176-196`), and the wire message has a single `media` (`types.ts:327-352`) | The second photo of a pair disappears without a trace | Widen the contract to a media list / album before Discord DMs matter. It is the same fix WhatsApp photo batches will need, so it pays twice. |
| P0 | User-mode IDENTIFY shape | A real user client sends `capabilities`, real build `properties`, `client_state.guild_versions`, `presence`, and **no** `intents` (`dpself discord/gateway.py:539-551`; capability set in `discord/flags.py:467-480`) | Sends `intents` and bot-shaped `properties: {os, browser:"ppipac-bridge-chat", device:"ppipac-bridge-chat"}` (`discord.ts:472-486`) | The most detectable bot marker we control; `intents` is a bot-style field the real client never sends | Mirror the identify *shape* from dpself (capabilities + client_state, no intents, no product name in properties). Keep the browser UA that is already there (`discord.ts:38-39`). |
| P1 | Unread state on connect | READY `read_state.entries` gives last-read id, `mention_count`, `badge_count` (`dpself discord/state.py:1848-1852`) | Ignores `read_state`; `chat` events carry only `last_message_at` (`discord.ts:595-601`) although the contract has `unread_count` (`types.ts:363`) | No badges, no "new messages" divider — the inbox cannot show what is new | Emit the ack position from READY and set `unread_count`. One field, no requests. |
| P1 | Ack payload | `POST /channels/{c}/messages/{m}/ack` with `token`, optional `mention_count`, `flags`, `last_viewed` (`dpself discord/http.py:1406-1431`) | Acks a bare message id; refuses timestamp-based reads (`discord.ts:885-899`) | Mention badges do not clear; acking by timestamp is impossible (server sends ids, so mostly fine) | Send the same parameters the real client sends; keep the simple path when no token is available. |
| P1 | Reply preview content | `referenced_message` is inlined on `REPLY`/`THREAD_STARTER` messages (`api-types payloads/v10/message.ts:187`); Vencord has to re-add the timestamp of that preview (`replyTimestamp/index.tsx:31-56`) | Stores `reply_to_remote_id` only (`discord.ts:216-219`); the UI resolves the quote from the local DB (`apps/mobile/components/message-row.tsx:316`) | Replies to anything older than ppipac's start show an empty quote | Snapshot `referenced_message` (sender + text) on ingest. Cheap, and it is exactly what the API hands us. |
| P1 | Reply pings | Replying pings the author by default; shift+reply suppresses it (`Vencord noReplyMention/index.tsx:60-70`, `inverseShiftReply`) | Sends `message_reference` with no `allowed_mentions` (`discord.ts:824-828, 853-858`) | Every reply pings; there is no way to reply quietly | `allowed_mentions: {replied_user: false}` by default + a per-send "ping" flag in the compose bar. |
| P1 | Embeds / link previews | `embeds[]` rendered as cards (`api-types payloads/v10/message.ts:117`); the unfurl arrives later as `MESSAGE_UPDATE` | Never reads `embeds` (`discord.ts:159-243`); `MESSAGE_UPDATE` handles text + poll only (`discord.ts:742-765`) | A URL-only DM is a bare link; bot/rich messages are blank rows | Store one flattened embed (provider, title, description, url, image) and render a preview card. The WhatsApp/Slack bridges already flatten previews, so the UI pattern exists. |
| P1 | System message types | `type` picks the row: `Call(3)`, `RecipientAdd(1)`, `RecipientRemove(2)`, `ChannelPinnedMessage(6)`, `ThreadCreated(18)`, `PollResult(46)` (`api-types payloads/v10/message.ts:291-330`) | Ignores `type` entirely; those normalize to `kind:"text"` with `text: null` | Empty bubbles where "Missed call" / "X added Y" belong — calls are out of scope but the row is not | Map type → localised system text; drop `PollResult` (the poll itself is already rendered). |
| P1 | Sticker format | `sticker_items[].format_type` = PNG/APNG/Lottie/GIF (`api-types payloads/v10/sticker.ts:89-99`); the client renders each | Hardcodes `https://media.discordapp.net/stickers/{id}.png` (`discord.ts:198-210`) | Animated stickers freeze; Lottie stickers 404 | Pick the extension from `format_type`, keep png as the fallback. |
| P1 | Reaction counts already on the message | Message object carries `reactions[]` with `count`/`me`/`emoji` (`api-types payloads/v10/message.ts:123, 541-563`), plus `MESSAGE_REACTION_REMOVE_EMOJI`/`_REMOVE_ALL` (Vencord patches both: `messageLogger/index.tsx:482-503`) | Only `ADD`/`REMOVE` are handled (`discord.ts:625-629`); `reactions` on the message is ignored | Reactions on already-old messages never appear; "removed all ❤" leaves a stale chip | Seed chips from `reactions[]` at ingest and handle the two bulk events. |
| P1 | Group DM kind | Type 1 = DM, 3 = group DM, rendered as a group with a member stack (`api-types payloads/v10/channel.ts:430-447`) | Maps both 1 and 3 to `direct` (`discord.ts:60-76`) although `ChatKind` has `group` (`types.ts:314`) | Group DMs look 1:1 and are titled with the first recipient | `3 → "group"`, title from `recipients` (already cached, `discord.ts:671-681`). |
| P2 | Role/channel mentions | Role and channel mentions render as chips; Aliucord has to add the `mentionChannels` field to the Android model (`patches/src/com/discord/models/message/Message.patch:18`) | Only `<@!?id>` user mentions are extracted (`util.ts:133-140`) | `<@&role>` and `<#channel>` render as raw markup | Parse both; channel names need the channel cache, which exists. |
| P2 | Forwarded messages | `message_snapshots` carries the forwarded content (`api-types payloads/v10/message.ts:256`; Aliucord adds the field, `Message.patch:35`) | Nothing — no type or snapshot handling | A forward renders as its own text with no "Forwarded from" | Snapshot text + author, same shape as the reply snapshot. |
| P2 | @silent | The client prepends `@silent ` and the API strips it (`Vencord silentMessageToggle/index.tsx:83`) | No toggle; everything notifies | No quiet send from ppipac | Prepend `@silent ` (or `SUPPRESS_NOTIFICATIONS` flag) behind a compose toggle. |
| P2 | Attachment metadata | `description` (alt text), `spoiler`, `placeholder` thumbhash, `title` (`api-types payloads/v10/message.ts:1046-1089`) | Keeps url/type/size only (`discord.ts:181-195`) | No alt text, no spoiler blur, no pre-download placeholder | Carry `description` + `spoiler`; thumbhash is optional polish. |
| P2 | Mark unread | `DELETE /channels/{c}/messages/ack` with a read-state type (`dpself discord/http.py:1458-1461`) | No reverse operation | Cannot mark a chat unread from ppipac | Add one bridge call; useful for "I'll answer later". |
| P2 | Typing cooldown metadata | `POST typing` returns `message_send_cooldown_ms` / `thread_create_cooldown_ms` for user tokens (`dpself discord/message.py:312-314`) | Discards the body (`discord.ts:901-904`) | Slowmode is invisible | Read the two numbers and disable the composer while they run. |
| P2 | Poll vote / early close | Neither library can vote — dpself exposes only `voters` and `expire` (`discord/http.py:4885-4914`) | Both marked unsupported (`discord.ts:917-926`) | Cannot vote or close; native polls still work | Keep unsupported and keep native polls. Do **not** paper over it with a local poll on Discord. |
| P2 | Edit history | Real clients keep previous revisions (Vencord stores `editHistory`, `messageLogger/index.tsx:502-503`) | Server overwrites the text (`apps/server/src/api/mod.rs:6353-6360`) | "Edited" loses the old text | Store 1-3 revisions; it costs one table and is a differentiator vs. the official app. |
| P2 | Event ordering | Single ordered pipeline per channel | `void this.handleMessage(data)` (`discord.ts:605-607`) while `handleMessage` awaits `channelInfo` and the media download (`discord.ts:710-727`) | Two messages in a new channel can land swapped | Per-session promise chain, or emit first and follow up with `message_media` (server handler already exists, `api/mod.rs:6375+`). |
| P2 | Thread starter link | The starter message carries `thread` and `position` (`api-types payloads/v10/message.ts:201, 231`); the client shows a thread pane | `thread_id` is only set when the *channel* is a thread (`discord.ts:731-733`); archived threads are never listed; `ThreadCreated` chats only appear when the gateway event fires (`discord.ts:590-604`) | The "Open thread" affordance the mobile UI already renders (`message-row.tsx:453`) never appears; threads older than the session are invisible | Set `thread_id` from `message.thread` and fetch active threads once per guild on connect. |

Verified at parity on Discord (no action, listed so nobody "fixes" them):

- Voice messages: flag `8192`, `duration_secs`, base64 waveform decode/encode
  (`discord.ts:78-86, 929-951`) match the attachment object
  (`api-types payloads/v10/message.ts:1031-1090`).
- Send/edit/delete/reaction/typing calls address the same routes the real
  client uses (`discord.ts:789-915`).
- Reconnect/resume: `RESUME`, op 7/9 handling and heartbeat accounting
  (`discord.ts:469-533, 543-557`) is the documented protocol.

## Instagram

"Today" is `services/bridge-meta/src/instagram-user/session.ts` unless stated.
`igapi` = `instagram-private-api` 1.46.1, `mautrix` = mautrix/instagram.

| P | Feature | What the real client does | What ppipac does today | Gap | Best variant — why |
| --- | --- | --- | --- | --- | --- |
| P0 | Transport / realtime | mautrix holds an MQTT (Thrift) connection and sends every command over the `SEND_MESSAGE` topic (`mautrix mauigpapi/mqtt/conn.py:774-808`); `igapi` has no realtime at all — MQTT/FBNS ships only in the paid 3.x line (`igapi README.md:20-30`), and `src/` has no such module | Polls `direct_v2/inbox` every 5 s, up to 3 pages per cycle (`session.ts:396-406, 451-479, 485-500`) → ~2,160 requests/hour | 5-30 s latency on every message, and the request volume is what gets accounts limited or blocked | MQTT for receive + commands, HTTP only for uploads. It is also the prerequisite for reactions, typing and cheap seen receipts. |
| P0 | New attachment item types | Modern clients send `photo_attachment` / `video_attachment` items; mautrix handles both explicitly (`mautrix mauigpapi/types/thread_item.py:38-85`, `mautrix_instagram/portal.py:438, 501`) | `mediaCandidate` only reads `media`, `visual_media.media`, `voice_media.media` (`session.ts:117-163`); anything else falls to `[<type> message]` (`session.ts:722-732`) | Photos from a current app build can render as a text placeholder — this is the "why are my photos missing" bug | Add the attachment shapes, keep the old paths as fallback. Verify against a real account before believing any of it. |
| P0 | Backlog / history | A thread is paged by `GET /api/v1/direct_v2/threads/{id}/?...&limit=10&cursor=oldest_cursor` (`igapi src/feeds/direct-thread.feed.ts:20-33`); the inbox page carries only `thread_message_limit: 10` (`src/feeds/direct-inbox.feed.ts:28`) | Only inbox pages, capped at 3 (`session.ts:496-499`); never pages a thread | A busy chat shows the newest ~10 items; nothing before account start | Page the thread feed once on chat open and emit `history` (server accepts it, `apps/server/src/api/mod.rs:5998-6001`). |
| P0 | Rate-limit / spam-block handling | Enforced pauses surface as `feedback_required`/429 (`igapi src/errors/ig-action-spam.error.ts`, `src/errors/ig-requests-limit.error.ts`); the library itself does not retry (`src/core/request.ts:39-41`) | Multiplies the poll interval up to 6× and keeps going (`session.ts:477-478`); `IG_ACTION_SPAM` is not recognised anywhere | A temporary block is treated as a network blip and hammered until it grows | Detect the block, stop polling for the advertised window, surface it in account status. One error class, big safety win. |
| P0 | Message requests (pending inbox) | Non-follower DMs sit in `direct_v2/pending_inbox` (`igapi src/feeds/direct-pending.feed.ts`) behind a request screen | Never reads it | DMs from people you do not follow are invisible; you would miss them by dropping the app | Poll pending alongside inbox and tag the chat as a request. |
| P1 | Replies (quoting) | Every send accepts `replied_to_item_id` + `replied_to_client_context` (`mautrix mauigpapi/mqtt/conn.py:953-985`; `mautrix_instagram/portal.py:564-572`); incoming items carry the same fields | `SendRequest.reply_to` is ignored (`session.ts:287-339`), `replies: false` (`meta/capabilities.ts:41`), and ingest never reads the reply fields | The most used DM gesture is silently dropped in both directions | Pass the two form fields through the existing raw `broadcast` (`igapi src/repositories/direct-thread.repository.ts:204-231` accepts arbitrary `form`). No protocol work. |
| P1 | Reactions (send) | mautrix sends them with `reaction_type:"like"`, `target_item_type`, `emoji`, `item_id` (`mautrix mauigpapi/mqtt/conn.py:905-931`) and renders both directions (`mautrix_instagram/portal.py:682-717, 1842-1876`) | Throws `unsupported` (`session.ts:374-378`), `reactions: false` (`capabilities.ts:40`) — but already *receives* reactions (`session.ts:579-588`) | One-way reactions: you can see a heart and cannot return one | Try `POST .../broadcast/reaction/` with mautrix's exact fields over HTTP; fall back to MQTT. **Unverified over HTTP** — mautrix only sends this over MQTT. |
| P1 | Typing | `indicate_activity` with `activity_status` (`mautrix mauigpapi/mqtt/conn.py:1000-1012`; enum in `mautrix mauigpapi/types/mqtt.py:35-40, 48-52`), wired to Matrix typing (`mautrix_instagram/portal.py:791-807`) and read back (`mautrix_instagram/user.py:1185-1187`) | Throws `unsupported` (`session.ts:368-372`), `typing: false` (`capabilities.ts:48`) | ppipac looks dead while you type | Only after the MQTT transport lands. Do not fake it locally. |
| P1 | Read receipts (policy + cost) | `mark_seen` exists (`mautrix mauigpapi/mqtt/conn.py:980`) but mautrix deliberately leaves the Matrix→IG call commented out (`mautrix_instagram/portal.py:152`) | Fires up to 50 sequential `markItemSeen` POSTs per read (`session.ts:352-366`) and mirrors `last_seen_at` the other way (`session.ts:901-927`) | 50 requests is slow and a perfect spam signal; auto-marking read is also a product decision | One batched call per thread (MQTT or the newest item only), plus an account setting "send read receipts" — mirror Beeper, but cheaply. |
| P1 | GIF / animated media | The app sends `animated_media` items and mautrix can push giphy (`mautrix_instagram/portal.py` `_handle_matrix_giphy`, type in `mauigpapi/types/thread_item.py:38-85`) | `send()` only covers image/sticker/video/audio (`session.ts:299-314`), and `sticker` is sent as a **photo** (`session.ts:301-303`) | Sending a GIF or sticker sends a still image | Raw broadcast `item: "animated_media"` (unwrapped in 1.46.1 — unverified); until then disable the GIF/sticker affordance instead of degrading it. |
| P1 | XMA shares (post/reel/story links) | `xma_media_share`, `xma_reel_share`, `xma_clip` with a layout payload (`mautrix mauigpapi/types/thread_item.py:81-85, 533-567`) | Falls through to `[xma message]` (`session.ts:722-732`), though the older `reel_share`/`story_share` are handled (`session.ts:694-703`) | Sharing a reel — the most common Instagram DM — renders as raw text | Parse the xma preview (title/url/thumbnail) into the existing link-style message. |
| P1 | Group link previews | mautrix refuses URL previews in IG groups because `client_context` dedupe breaks (`mautrix_instagram/portal.py:594-598`) | `broadcastText` auto-converts URLs into `link` items in every thread (`igapi src/entities/direct-thread.entity.ts:33-46`) | Group sends containing a URL can duplicate or fail | Pass `skipLinkCheck = true` for group threads (already a parameter). One boolean. |
| P2 | Mentions | `mentioned_user_ids` on the text send (`mautrix mauigpapi/mqtt/conn.py:968-973`) | `mentions: false` (`capabilities.ts:52`), never parses `@` | @name goes out as plain text, no chips | Low value for DMs; add when the compose bar grows mention support. |
| P2 | Ephemeral / disappearing | Every send has `shh_mode` (`mautrix mauigpapi/mqtt/conn.py:953+`); expired items arrive as `placeholder` | Handles the placeholder (`session.ts:670-683`) but cannot send ephemeral (`ephemeral` flag is never set) | Cannot start a disappearing thread | Leave off; hiding the mode is more honest than a mode that only half works. |
| P2 | Polls | No create or vote in either reference — only a `poll_vote` item type (`mautrix mauigpapi/types/thread_item.py:70`) | Refuses (`session.ts:320-324, 380-386`), hides local polls (`capabilities.ts:46`) | None: the honest answer is already implemented | Keep as-is. This row is a "verified, do not touch". |
| P2 | Edits | No edit endpoint in `igapi`; `session.ts` throws (`session.ts:341-343`) | `edits: false` (`capabilities.ts:42`) | None today | Keep. Note for later: mautrix's item enum has `history_edit` (`thread_item.py:53`) — **unverified** whether that is a real edit or a disappearing-mode marker. |
| P2 | View-once media | Raven media is one-shot; mautrix treats it separately | Downloads it and sets `view_once` (`session.ts:595, 735-771`) | Archiving is ppipac's differentiator, but it may burn the sender's one-time view on fetch — **unverified** | Keep archiving, label it clearly, and test on a real account before claiming it is safe. |
| P2 | Reactions on already-fetched items | Items carry `reactions` (`likes_count`, `likes`, `emojis`; `mautrix mauigpapi/types/thread_item.py:417-431`) | Only new `like`/`reaction` items are turned into events (`session.ts:579-588`) | A thread opened later loses the hearts that were already there | Read `item.reactions` during ingest. |
| P2 | Voice waveform | `igapi` invents a sine wave when none is supplied (`src/entities/direct-thread.entity.ts:180-186`) | Sends no waveform | Outgoing voice notes look flat | Send a real waveform (ppipac already computes one for WhatsApp) or none — never the library's fake one. |
| P2 | Thread mute/hide/leave | `igapi` exposes `mute/unmute/hide/leave` (`src/entities/direct-thread.entity.ts:223-237`) | No bridge call | Inbox keeps chats you muted or hidden in the app | Out of scope for messages-only; do not build it now. |
| P2 | Profile / location / hashtag shares | The app renders each as a card | Profile and location flatten to text (`session.ts:704-721`); hashtag hits the `[... message]` fallback | Hashtag shares look broken | Add the missing string; the three existing ones are fine. |

Verified at parity on Instagram (no action):

- Incoming text, link, `media`, `raven_media`, `voice_media`, `animated_media`,
  `placeholder`, `action_log`, `reel_share`/`story_share` (`session.ts:605-733`)
  cover the item types the library actually parses.
- Login/2FA/checkpoint handling is already actionable copy with the right
  recoveries (`instagram-user/login.ts:66-79`,
  `instagram-user/session.ts:1033-1048`). Do not "simplify" it.
- Sending own messages is visible as `outgoing` and receipted via
  `last_seen_at` (`session.ts:573-597, 901-927`).
- `read()` is bounded (50 ids) and tolerant of single failures
  (`session.ts:352-366`), which is the right shape even if the count is wrong.

## Things I could not verify

- Discord: whether a user token can vote in a native poll through an
  undocumented route. Neither library has it; `discord.py-self` ships only
  `voters` and `expire` (`discord/http.py:4885-4914`).
- Discord: whether the gateway actually rejects `intents` on a user token. The
  evidence is only that a real client omits them
  (`dpself discord/gateway.py:539-551`).
- Discord: that a user gateway emits `MESSAGE_CREATE` for your own sends from
  another device. I inferred it from how multi-device sync and the P0 "own
  messages" row must work and from Vencord rendering every `MESSAGE_CREATE`;
  no line of code in the references asserts it. Worth a 2-minute test with two
  clients before building on it.
- Discord: `MESSAGE_DELETE_BULK` is patched by Vencord
  (`messageLogger/index.tsx:492-493`) but is absent from `discord.py-self`'s
  event table, so its availability on a user session is unconfirmed.
- Instagram: whether `broadcast/reaction/` and an HTTP `indicate_activity`
  exist. mautrix sends both over MQTT only.
- Instagram: whether `photo_attachment`/`video_attachment` items actually
  arrive for this account, and whether fetching a raven-media CDN URL consumes
  the one-time view. Both need a real account and a second device.
- Instagram: `history_edit` — real edit, or a disappearing-mode marker?

## Proposed order of implementation

Split into two tracks because they share no code, ordered so the safety work
lands before the feature work.

1. **Discord: identify + rate-limit queue.** (P0 safety.) Account survival
   first; nothing else matters if the token is banned.
2. **Instagram: MQTT transport**, behind a flag, with the HTTP poller kept as
   fallback. This is the single biggest win: it removes ~2,160 requests/hour,
   gives sub-second delivery and unlocks rows for reactions, typing and cheap
   seen receipts.
3. **Both: `history` on chat open** (Discord `GET /channels/{id}/messages`,
   Instagram thread feed). Without a backlog neither app can replace the
   official one, and the server already accepts `history`.
4. **Discord: `READY.private_channels` + `read_state`** → inbox and badges at
   startup. The last "empty app on first launch" problem.
5. **Contract: media list / album.** Unblocks Discord's multi-attachment row
   and pays for itself on WhatsApp/Telegram photo batches.
6. **Instagram: attachment item types + xma shares + pending inbox.** The
   "I cannot see my messages" set.
7. **Replies on both.** Discord snapshots `referenced_message`; Instagram
   passes `replied_to_item_id`. Cheap, high-frequency, no protocol work.
8. **Reactions/typing/system rows.** Instagram reaction send (HTTP attempt,
   then MQTT), Discord system types, sticker formats, embeds, group-DM kind.
9. **Polish:** read-receipt batching and policy, typing cooldowns, edit
   history, reaction seeding, mark-unread, ordering/media follow-ups.

## Deliberately not copying

- **Discord client impersonation beyond the identify shape.** dpself fetches a
  real build's super-properties and experiment populations from Discord's own
  endpoints (`discord/tracking.py:308-330, 424, 505`) and warns that configuring
  a custom header context "may lead to account termination by anti-abuse
  systems" (`tracking.py:250-260`). Copying the *shape* (capabilities, no
  intents, no product name) is honest protocol use; spoofing a specific build
  and rotating fingerprints to dodge enforcement is not, and it makes the ban
  risk worse, not better.
- **`/read-states/ack-bulk` on connect** (`dpself discord/http.py:1451-1454`).
  Acking everything at startup would mark the person's DMs read on their real
  account and clear the badge on their phone. Ack only the chat the user opens.
- **Vencord/Equicord plugin territory**: client bundle patching, CSS hacks,
  fake Nitro, reviewDB, `_core` patches. None of it is a message feature and
  none of it survives a Discord release.
- **Aliucord/Bunny smali patching.** Same reason; we do not ship in their app.
- **mautrix's Matrix-bridge model**: puppets, relay mode, multi-user double
  puppeting. ppipac is one person's archive; a per-sender puppet layer would be
  pure complexity.
- **`instagram-private-api`'s fake voice waveform** (`entity:180-186`) and its
  `maxAttempts: 1` (`core/request.ts:39-41`). The first is a lie in the UI; the
  second means *we* own retry/backoff, and we currently do not.
- **Blanket URL→link conversion in Instagram groups**
  (`igapi entity:33-46` vs. mautrix's group opt-out, `portal.py:594-598`).
- **Local polls on Discord.** Native polls work there; a local poll would be a
  downgrade. And no poll hacks on Instagram — the honest "cannot" is already
  implemented and documented.
- **Trying to make Instagram edits or Discord poll votes work by inventing a
  client-side illusion.** Both are absent from every implementation I read;
  show the real limit instead.
