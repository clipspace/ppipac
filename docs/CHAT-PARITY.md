# WhatsApp chat parity: what to build before the phone app can be deleted

Status: research artifact, `beta` working tree, 2026-12-13 (HEAD `e790ddd`, with
in-flight work on top — see "Citation policy"). This document compares
**WhatsApp messaging as real clients implement it** against **ppipac today**,
picks the best implementation variant from the reference clients, and proposes a
shipping order.

> **Update (2026-12-23, `beta` @ `a2a4670`).** This document is the
> 2026-12-13 research snapshot below; it is kept for the reference analysis.
> Current per-client status is in [CLIENT-PARITY.md](CLIENT-PARITY.md). Since
> this snapshot: native WhatsApp poll voting shipped with capability gating and
> anonymous-poll voter names (rows 19–21 and 6 partially addressed); `@all`
> shipped on mobile + server/bridge, web still lacks a composer picker (row
> 28 partially); per-chat notification levels `all`/`mentions`/`none` with
> server gating and bridge mute routes shipped on mobile, web/desktop still
> binary mute (row 29 partially); **in-chat pinned messages shipped 2026-12-26
> (row 10, `bc494cd`, `f17be75`, `f87fa8d`, `d9909e8`, `78c9b4a`, `e46d8e5`:
> WhatsApp only via `capabilities.pin`, 24 h/7 d/30 d timed pins up to 3 per
> chat, pinned banner on mobile/web/desktop; code complete, deploy/OTA
> scheduled and live WhatsApp validation still pending)**; unified directory
> search / New chat direct
> start shipped across bridges (mobile UI; web/desktop backlog); view-once
> stub/label fixes, group all-read ticks, partial "Seen by" readers, LID merge
> and send-retry hardening shipped. Still open research items unless a later
> batch closes them: WhatsApp markdown (row 1), caption edit/2-day delete gates
> (rows 3–5), manual forward UI, disappearing policy/timer
> control (rows 22–23), web mention picker (row 28), history backfill (row 35),
> full group admin actions (row 37). The "What ppipac should not copy" section
> remains a design decision record.

Scope: text, replies, edits, deletes, reactions, polls, receipts, presence,
typing, media, view-once, disappearing messages, voice notes, stickers,
forwarding, starred, pinning, archive, mute, search, mentions, group actions.
Calls, status, channels and business messaging are covered only in the
"do not copy" section, which explains why.

This is not a claim that WhatsApp's own app can be rebuilt from these sources.
The official client is closed; layout details below are marked `(app UX)` where
they come from the product rather than from a repo.

---

## 1. Sources actually read

| Ref | What it is | Commit / date | Files used here |
| --- | --- | --- | --- |
| `MX` | `mautrix/whatsapp` — the Beeper-lineage Go bridge on `whatsmeow` | `48fd7c5`, 2026-12-11 | `pkg/connector/capabilities.go`, `pkg/connector/handlematrix.go`, `pkg/connector/handlewhatsapp.go`, `pkg/connector/wamsgtype.go`, `pkg/connector/backfill.go`, `pkg/msgconv/from-whatsapp.go`, `pkg/msgconv/wa-text.go`, `pkg/msgconv/wa-poll.go`, `pkg/msgconv/wa-misc.go`, `pkg/msgconv/matrixpoll.go` |
| `BL` | `WhiskeySockets/Baileys` — the protocol library ppipac already links | `9841cdb`, 2026-12-12 | `packages/baileys/src/Types/Message.ts`, `src/Types/Chat.ts`, `src/Socket/messages-send.ts`, `src/Socket/messages-recv.ts`, `src/Socket/chats.ts`, `Example/example.ts` |
| `WPP` | `wppconnect-team/wppconnect` — WhatsApp Web automation wrapper | `4e16d35`, 2026-12-12 | `src/api/layers/sender.layer.ts`, `src/api/layers/controls.layer.ts`, `src/api/layers/group.layer.ts`, `src/api/layers/status.layer.ts` |
| `PP` | this repo | `e790ddd` + worktree | per-row citations |

All three clones were shallow, lived outside the repo under `/tmp/opencode/refs`,
and are **not vendored**: nothing from them is in this tree or in any commit.
No reference repo was unavailable, so there are no "could not check" gaps below.

`whatsapp-web.js` was not read: it wraps the same Web protocol Baileys speaks
and adds no messaging semantics the other three do not already show. That is a
scope decision, not a finding.

### Citation policy

- **Reference repos are frozen commits**, so their citations carry exact line
  numbers (`MX pkg/connector/capabilities.go:62`) and were read with `grep -n` /
  `sed -n` from the clone.
- **ppipac citations name the file and the symbol** (`Srv/api/mod.rs::edit_message`),
  not a line number. This tree was being edited by another process while this
  document was written (`services/whatsapp-bridge/src/whatsapp/baileys.ts` grew
  by 99 lines and `apps/server/src/api/mod.rs` shifted by ~15 lines between two
  reads, and both files are modified in the worktree). A line number here would
  be wrong by the next commit; the symbol survives.
- `WhatsApp`'s own client layout is marked `(app UX)` and is not sourced from a
  repo. Everything else is.

### Citation prefixes

| Prefix | Path |
| --- | --- |
| `Srv` | `apps/server/src` |
| `Web` | `apps/web` |
| `Mob` | `apps/mobile` |
| `WA` | `services/whatsapp-bridge/src` |
| `MX`, `BL`, `WPP` | as in the table above |

---

## 2. The one-screen answer

WhatsApp's bridge in this repo is **more complete than its clients show**, and
several features are lost at exactly two seams: the bridge→server event structs,
and the client capability gates.

Already working end to end but hidden or discarded one layer up:

1. **Native poll voting** — the ballot crypto and relay exist
   (`WA/whatsapp/poll-vote.ts::buildPollVoteMessage`, `WA/whatsapp/baileys.ts::vote`),
   yet both clients refuse to render a vote control
   (`Web/components/poll-card.tsx::PollCard`, `Mob/lib/beta.ts::canVoteInPoll`).
2. **Mentions** — work on mobile (`Mob/components/composer.tsx::insertMention`),
   absent on web.
3. **Forwarding** — `Srv/api/mod.rs::forward_message` exists; no client calls it.
4. **Chat pin and mute from the phone** are applied (`muted_until`, effective
   mute); **archive is still received and dropped** (`Srv/api/mod.rs::ChatEvent`
   vs `WA/whatsapp/extras.ts::chatExtras`).
5. **Disappearing messages** are detected, flattened into `raw_metadata`, and
   never expire or display as anything (`Srv/api/mod.rs::BridgeMessage`,
   `Web/components/message-item.tsx::MessageItem`).
6. **`starred` and per-message `ephemeral` flags** the bridge sends are not in
   the server's event struct, so they are silently ignored.

The genuinely missing work is smaller than it looks: **group administration**,
**history backfill**, **manual forwarding**, **in-chat pinning**, and a
**disappearing-message policy**. Everything else is a fix, a gate, or a port
from a reference.

---

## 3. Feature rows

Priorities are "what blocks deleting WhatsApp", not effort:

- **P0** — you will hit this in the first week with the phone app gone.
- **P1** — you will hit this in the first month, or it makes ppipac lie.
- **P2** — real, but you can live without it; or it is a deliberate deviation.

Rows marked **done** have no blocking gap; they are listed so nobody regresses
them.

### 3.1 Message lifecycle

| # | Feature | What WhatsApp does | ppipac today | Gap | Best variant and why |
| --- | --- | --- | --- | --- | --- |
| 1 | Text + WhatsApp markdown | `*bold*`, `_italic_`, `~strike~`, triple-backtick code, `> quote`, `* ` and `1. ` lists are rendered as formatting, not punctuation (`MX pkg/msgconv/wa-text.go`, `parseWAFormattingToHTML`). | Bridge extracts text verbatim (`WA/whatsapp/normalize.ts::extractText`); clients render it as plain text plus `@name` highlighting (`Web/lib/format.ts::splitMentions`). | A WhatsApp user typing `*done*` sees asterisks in ppipac. | **Port `MX`'s parser** (`wa-text.go`, regex table and list/quote handling): a pure function, already the shape `lib/format.ts` uses. Render client-side so search still indexes raw text. **P1** |
| 2 | Reply / quote | Quoted sender + snippet sits above the bubble in the same message, and tapping it scrolls to the parent `(app UX)`. On the wire: `contextInfo.stanzaId` + `participant` (`MX pkg/msgconv/from-whatsapp.go:301-326`). | Preview above the bubble with sender label and snippet (`Web/components/message-item.tsx::MessageItem`); parent resolved from the loaded page (`Web/components/conversation.tsx::messageById`); cancelable reply bar in the composer (`Web/components/composer.tsx::Composer`); `Srv/api/mod.rs::message_context` can fetch neighbours. | The preview is a `<div>`, not a control: no jump to the parent. Unloaded parents read "This reply points to a message outside the loaded history." | Keep ppipac's model; turn the preview into a button that uses `messageById` and falls back to `message_context`. `MX` has no jump either — its only extra is a text fallback we already have. **P2** |
| 3 | Edit text | Edits allowed for **15 minutes** (`MX pkg/connector/capabilities.go:62,197-198`); the bubble is marked "Edited" `(app UX)`. | `Srv/api/mod.rs::edit_message` accepts any outgoing text row with no age check; the bridge sends a protocol edit (`WA/whatsapp/baileys.ts::edit`); the bubble shows "Edited" (`Web/components/message-item.tsx::MessageItem`). | No window. After 15 minutes WhatsApp rejects the edit, the bridge errors, and the user gets a generic failure after typing. | **Adopt `MX`'s limit** (`capabilities.go:62`, `EditMaxAge`): hide Edit after the window and return a typed `unsupported_capability` from the server instead of a network error. **P1** |
| 4 | Edit a media caption | Caption editing uses the same window; the protocol models it as `Editable` on all media content (`BL src/Types/Message.ts:167,252`). | `Srv/api/mod.rs::edit_message` rejects anything but `kind == Text`. | Changing a caption is impossible; you delete and resend. | **Baileys approach**: `{ text, edit }` works for media content too (`WA/whatsapp/baileys.ts::buildMediaContent`); allow the server edit path for media rows whose new text replaces only the caption. One path, no new message. **P1** |
| 5 | Delete for me / for everyone | Two outcomes: local hide, or a revoke that leaves "This message was deleted" for everyone `(app UX)`. Revokes older than **2 days** are refused (`MX capabilities.go:199-201`); `DeleteForMe` is not a network op (`:200`). | Both offered (`Web/components/message-item.tsx::MessageItem`, delete modal); revoke reaches the bridge (`WA/whatsapp/baileys.ts::delete`); tombstone with owner reveal (`Web/components/message-item.tsx::MessageItem`). | No 2-day gate, so the button is offered where the network will fail. Tombstone copy is good and should stay. | Keep the two-button flow and archived copy (better than WhatsApp); add `DeleteMaxAge` from `MX capabilities.go:201` to the capability limits so the button disappears instead of failing. **P2** |
| 6 | Reactions | One per person; reacting again replaces it; tapping the chip lists who reacted `(app UX)`. `MX` models exactly one (`capabilities.go:202-203`) and clears by sending empty text (`handlematrix.go:226-253`). | Chips with emoji + count, own highlighted, tap to toggle (`Web/components/message-item.tsx::MessageItem`); one row per sender enforced in `Srv/api/mod.rs::handle_reaction`; the 7-emoji picker matches WhatsApp's set (`Web/components/reaction-picker.tsx::EMOJIS`). | No "who reacted" list, though `Reaction.sender_id` is stored (`Srv/models/mod.rs::Reaction`). | Add a reactor sheet resolved against `ChatParticipant` (`Srv/models/mod.rs::ChatParticipant`). `WPP` exposes only send/remove (`src/api/layers/sender.layer.ts:1514`), so the list is app-only — we can do better with data we already have. **P2** |
| 7 | React to your **own** message | The reaction key must carry the correct `fromMe` (`BL src/Types/Message.ts:491`). | `WA/whatsapp/baileys.ts::messageKey` falls back to `{ fromMe: false }` when the target is not in the 2 000-message cache (`MESSAGE_CACHE_LIMIT`). | Reacting to your own older message can silently do nothing or land wrong. | Fix the fallback to take direction from the stored message. `MX` avoids this by keeping full message metadata in its DB (`pkg/waid`). **P2** |
| 8 | Forward | The recipient sees a "Forwarded" marker; the content is preserved but authorship is not (`MX pkg/msgconv/from-whatsapp.go:328-341` renders exactly that notice). | `Srv/api/mod.rs::forward_message` copies text/media into another chat and records `forwarded_from` in `raw_metadata`; **no client calls it**, and no forward flag is sent. A rules-engine forward action exists (`Mob/app/(app)/rules.tsx`), which is automation, not manual forwarding. | No way to forward in the UI; when wired, the recipient cannot tell it was forwarded. | Use the endpoint and set the protocol flag: `BL` supports `{ forward: WAMessage, force }` (`Message.ts:394-398`) or a raw `contextInfo.isForwarded`. **Baileys approach** because "Forwarded" is a protocol field, not a local badge. **P1** |
| 9 | Starred messages | WhatsApp's star list lives in app state and syncs (`BL src/Socket/chats.ts:1004-1017`). | `starred` is a local flag, documented as never touching the network (`Srv/api/mod.rs::list_saved_messages`); a saved screen exists (`Web/app/app/saved/page.tsx`); incoming `starred` is dropped (`Srv/api/mod.rs::BridgeMessage` vs `WA/whatsapp/baileys.ts::buildMessageEvent`). | WhatsApp's existing star list will not arrive, and ppipac's saved list will not appear on the phone. | **Keep local** and label it "Saved (ppipac)". Two-way star sync needs app-state patches (`BL chats.ts:1004`) and buys nothing once the phone is gone. Document the deviation instead of faking sync. **P2** |
| 10 | Pin a message inside the chat | Pinned messages show in a banner for 24 h / 7 d / 30 d `(app UX)`; the wire carries `pin` + `type` + `time` (`BL src/Types/Message.ts:373-381`). `MX` only logs a notice (`wa-misc.go:340-361`). | **Implemented 2026-12-26 (WhatsApp; code complete, deploy/OTA scheduled, live validation pending):** contract/server `bc494cd`/`e46d8e5` (`Capabilities.pin` WA-only, `Message.pinned_at/until/by`, `Chat.pinned_messages` summaries, `POST/DELETE /api/v1/messages/{id}/pin`, 24 h/7 d default/30 d, `409 pin_limit` max 3 active, inbound `message_pin` event with 425 retry/dedupe/clamp/LID merge, expiry + broadcasts); bridge `f17be75`/`f87fa8d` sends `pinInChatMessage` (`type` 1\|2, `time`; unpin no time), extracts inbound pins before system drop, maps admin refusal to 403 `forbidden`; clients `d9909e8`/`78c9b4a` show Pin/Unpin action, 24 h/7 d/30 d duration chooser, pinned banner (active filter, 1/3 cycle, tap jump, close unpins) and WS sync on mobile/web/desktop. | In-chat pin gap closed in code; remaining live validation: real WA group pin/unpin (admin vs member permission/error, key participant/LID, other member sees banner, history pin state), cross-device WS banner refresh, `409 pin_limit`/403 copy in running UI, desktop jump/`pinned_by` polish, web hardcoded English labels. | **Baileys approach** as proposed (send `pin` `Message.ts:373`, store pin fields on message + chat summaries, render dismissible banner) — shipped across all three clients. **P1** |
| 11 | Keep in chat | When a disappearing message is about to vanish, the recipient can keep it; the sender sees "Kept a message" (`MX wa-misc.go:382-395`). | Skipped as a system message. | Only matters once row 22 is fixed. | Mirror `MX`: timeline notice plus a `kept_at` flag on the message. **P2** |

### 3.2 Media

| # | Feature | What WhatsApp does | ppipac today | Gap | Best variant and why |
| --- | --- | --- | --- | --- | --- |
| 12 | Photo/video + caption | Caption is part of the media message and appears under the media `(app UX)`. | One media per message, caption sent as the message text (`WA/whatsapp/baileys.ts::send`, `::buildMediaContent`); received captions land in `text` (`WA/whatsapp/normalize.ts::extractText`); web renders media then text (`Web/components/media-view.tsx::MediaView`). | None blocking; the single-attachment rule is enforced on purpose (`Srv/api/mod.rs::send_message`). | Keep. WhatsApp itself is one media per message; grouping is the album feature (row 13). **done** |
| 13 | Albums (multi-photo) | Up to 30 photos arrive as one grid; `BL` models it as `album` + `association: { type: 'MEDIA_ALBUM' }` (`src/Types/Message.ts:199-205,259`). | Mobile stages up to 10 photos and sends them as N separate messages, explained in a comment (`Mob/components/composer.tsx::buildBodies`, `MAX_PHOTOS`); web is single-attachment. | No grid; a five-photo send becomes five bubbles and five notifications. | **Baileys album**: one `albumMessage` with `expectedImageCount` plus children keyed to it (`Message.ts:199-205`); on receive, group by `messageContextInfo.messageAssociation.parentMessageKey` (`Message.ts:259`). Needs a `group_id` in `raw_metadata`; no schema change. **P2** |
| 14 | Voice notes | Push-to-talk bubble with waveform, duration, seek, playback speed; the sender's presence reads "recording audio…" `(app UX, row 26)`. | Record in the browser (`Web/components/composer.tsx::startVoiceRecording`), send as `ptt` with duration (`WA/whatsapp/baileys.ts::buildMediaContent`), receive waveform peaks from the wire (`WA/whatsapp/media.ts::waveformPeaks`) and store them (`Srv/models/mod.rs::MediaRef.waveform`). Web plays with seek + speed (`Web/components/media-view.tsx::VoicePlayer`). | Web never draws `media.waveform`; mobile draws a **synthetic** waveform derived from the media id (`Mob/lib/beta.ts::waveformBars`, `Mob/components/voice-note.tsx`). | Render the stored peaks in both clients and delete `waveformBars`. The bridge already ships real peaks and re-attaches them after upload (`WA/whatsapp/media.ts::uploadIncomingMedia`) — a fake waveform is the only dishonest pixel in the app. **P1** |
| 15 | View-once | One open, then "Opened"; no screenshot protection `(app UX)`. | Detected across all wrapper generations (`WA/whatsapp/normalize.ts::detectViewOnce`); media archived on receipt; first view works, second returns `410`, owner can reveal (`Srv/api/mod.rs::download_media`, `Web/components/media-view.tsx::openOnce`). | None. Deliberately *stronger* than WhatsApp; a documented differentiator. | Keep; do not "fix" it into WhatsApp's one-shot behaviour. Label the reveal so it is never mistaken for the sender's grant. **done** |
| 16 | Stickers, GIFs, video notes | Stickers render as stickers (not file cards), GIFs autoplay muted, video notes are round `ptv` clips; `BL` has all three (`src/Types/Message.ts:234-250`). | Sticker is a first-class kind and renders inline as an image (`Web/components/media-view.tsx::MediaView`); `ptv` and `gifPlayback` are never set on send (`WA/whatsapp/baileys.ts::buildMediaContent`). | No sticker tray, no GIF search, no round video note; an incoming `ptvMessage` is normalized to plain video (`WA/whatsapp/normalize.ts::extractMediaInfo`). | **Baileys options**: `sticker` + `isAnimated` + `sound` (`Message.ts:246-250`), `ptv: true` (`Message.ts:234`), `gifPlayback` (`Message.ts:228`). Start with the two booleans; a sticker tray needs pack storage and is P2 on its own. **P2** |
| 17 | Documents | Filename, caption, download; 2 GB ceiling in `MX` (`capabilities.go:65,174-180`). | Send/receive with filename + caption (`WA/whatsapp/baileys.ts::buildMediaContent`); download link in web (`Web/components/media-view.tsx::MediaView`). | None blocking. | Keep. **done** |
| 18 | Location, contact cards, business payloads | Location renders a map card, contacts a vCard, business messages buttons/lists/templates `(app UX)`. | All become `system` and are dropped (`WA/whatsapp/normalize.ts::messageKindFromContent`, `WA/whatsapp/baileys.ts::buildMessageEvent`). | A shared location or contact silently disappears — worse than an ugly card. | `MX` converts them to readable text/files (`pkg/msgconv/wa-location.go`, `wa-contact.go`, `wa-business.go`). Copy the **conversion** as a `kind: "location"` / `"contact"` card; do not build a map or a button runtime. **P2** |

### 3.3 Polls

| # | Feature | What WhatsApp does | ppipac today | Gap | Best variant and why |
| --- | --- | --- | --- | --- | --- |
| 19 | Create a poll | 2–12 options, option ≤100 chars, single or multiple, **always anonymous**, results visible; no expiry field `(protocol: MX capabilities.go:190-195)`. | Native send with `selectableCount` (`WA/whatsapp/baileys.ts::sendPoll`); `anonymous` forced true with a comment; server accepts 2–10 options / 200 chars / optional expiry (`Srv/api/mod.rs::parse_poll_draft`). | UI offers an "anonymous" toggle and an expiry the wire ignores (`Web/components/poll-composer.tsx`); a 150-char option passes ppipac and fails on WhatsApp. | **Adopt `MX`'s limit table** (`capabilities.go:194-195`) as per-source limits, hide the two dead controls for WhatsApp, keep the 10-option UI cap. One validation source, honest UI. **P1** |
| 20 | Vote on a native poll | Tap options, see totals and your own vote; one ballot per voter, replacing the previous `(app UX)`. | Ballot encryption implemented and tested: `pollUpdateMessage` sealed with the poll's `messageSecret` (`WA/whatsapp/poll-vote.ts::buildPollVoteMessage`), relayed via `relayMessage` (`WA/whatsapp/baileys.ts::vote`), forwarded by the server when the source can vote (`Srv/api/mod.rs::vote_message`), totals applied on incoming ballots (`WA/whatsapp/baileys.ts::applyBallot`). | **Both clients hide the control**: `canVote = !poll.native` (`Web/components/poll-card.tsx::PollCard`) and `if (poll.native) return false` (`Mob/lib/beta.ts::canVoteInPoll`). The card even prints "WhatsApp reports the totals; ppipac does not invent voters". | **Keep ppipac's relay** — of the three references, only `MX` can vote from a bridge at all (`pkg/msgconv/matrixpoll.go:109-149`, via `EncryptPollVote`), and ppipac already has the equivalent without a whatsmeow dependency. The fix is a one-line client gate per platform. **P0** |
| 21 | Close a native poll | The author can close in WhatsApp; **a linked device cannot** (`WA/whatsapp/baileys.ts::closePoll` returns `unsupported_capability`; `MX capabilities.go:191` marks `PollEnd` unsupported). | The close button appears whenever the poll is outgoing (`Web/components/message-item.tsx::MessageItem`, `Web/components/poll-card.tsx::PollCard`) and throws a 409 toast. | A dead button that fails on every native poll. | Hide close when `poll.native` (mobile already has a careful `canClosePoll`, `Mob/lib/beta.ts::canClosePoll`). **P1** |

### 3.4 Ephemeral

| # | Feature | What WhatsApp does | ppipac today | Gap | Best variant and why |
| --- | --- | --- | --- | --- | --- |
| 22 | Disappearing messages | Timer badge on the chat (24 h / 7 d / 90 d, `MX capabilities.go:44-50`); messages vanish for both sides; "Keep in chat" is the escape hatch `(app UX)`. | Bridge detects the ephemeral wrapper and per-message timer (`WA/whatsapp/normalize.ts::extractEphemeralInfo`) and puts `ephemeral` + `expires_at` on the message and `ephemeral_seconds` in `raw_metadata` (`WA/whatsapp/baileys.ts::buildMessageEvent`). | `Srv/api/mod.rs::BridgeMessage` has no `ephemeral`/`expires_at`, so they are dropped; nothing expires; the web "Disappearing" label reads `raw_metadata.expires_at`, a key the bridge never writes (`Web/components/message-item.tsx::MessageItem`). Today a disappearing message stays visible forever with no timer. | **`MX`'s model**: `DisappearingTypeAfterSend` + timer from `contextInfo.expiration` (`from-whatsapp.go:288-299`). Policy: show the timer, hide the body at `expires_at`, keep the row archived with owner reveal — the retention differentiator, stated in the UI. Do not silently keep it visible. **P0** |
| 23 | Change the timer | Group admins and DM participants set/clear it; a system notice records it `(app UX)`; `BL` exposes `updateDefaultDisappearingMode` (`src/Socket/chats.ts:281`) and `disappearingMessagesInChat` (`Message.ts:403-405`). | Read-only and partial (row 22). No setting, no notice. | You cannot turn a timer on or off from ppipac. | `MX`'s `HandleMatrixDisappearingTimer` (`handlematrix.go:403-430`) plus the 24 h/7 d/90 d table; the bridge route is small. P2 because it is a group-admin setting, not daily use. **P2** |

### 3.5 Live state

| # | Feature | What WhatsApp does | ppipac today | Gap | Best variant and why |
| --- | --- | --- | --- | --- | --- |
| 24 | Read receipts / ticks | One grey tick sent, two grey delivered, two blue read `(app UX)`; disabling receipts also stops you seeing others' `(app UX)`. | `sent`/`delivered`/`read` mapped (`WA/whatsapp/baileys.ts::handleReceipts`), stored (`Srv/api/mod.rs::handle_receipt`), rendered as check/double-check **plus a word** (`Web/components/message-item.tsx::STATUS_COPY`); preference in `Srv/prefs.rs::read_receipts_enabled`. | Delivered and read share the same double-check icon; only the label differs. | Use the accent colour for `read` (`Web/lib/appearance.ts` already defines the accent for this) and keep the word for accessibility. WhatsApp's blue tick is the most-recognised status affordance. **P1** |
| 25 | Group "Message info" | Tap a group message to see who read it and when `(app UX)`. | One aggregate status per message (`Srv/models/mod.rs::Message.status`); the bridge discards the receipt's sender when grouping (`WA/whatsapp/baileys.ts::handleReceipts`), and `Srv/api/mod.rs::ReceiptEvent` has no sender field. | "Did Anna see it?" is unanswerable. | **`MX` per-sender receipts** (`handlewhatsapp.go:537-600` maps `ReceiptTypeRead`/`Delivered` with `MessageSender`): add `sender_remote_id` to the bridge event and a `message_receipts` table keyed `(message_id, sender_id)`. **P2** |
| 26 | Typing / recording | "typing…" while composing, "recording audio…" while holding the mic; a different chat-presence value (`MX handlematrix.go:370-399`, `ChatPresenceMediaAudio`). | Send `composing`/`paused` (`WA/whatsapp/baileys.ts::typing`), receive both and render "typing…" (`Web/components/conversation.tsx::Conversation`). | Incoming `recording` is collapsed into typing (`WA/whatsapp/baileys.ts::handlePresence`); outgoing always says typing. | Copy `MX`'s `mediaPresence` split (`handlematrix.go:378-387`) — one extra argument on the existing route. **P2** |
| 27 | Presence / last seen | "online" dot, or "last seen today at 14:02" when shared `(app UX)`. | Bridge maps `available`/`unavailable` and keeps the `lastSeen` timestamp (`WA/whatsapp/baileys.ts::handlePresence`); web shows an online dot (`Web/components/workspace.tsx`, presence state + details drawer). | No last-seen text; WhatsApp's privacy switch is invisible. | Show "last seen …" from the event timestamp when offline; `MX` sets `AggressiveUpdateInfo` (`capabilities.go:22`) because this is a phone-driven signal, so treat it as best-effort. **P2** |
| 28 | Mentions | Typing `@` lists group members, inserts `@Name`, sends the member JIDs; `@all` for admins; the recipient sees a highlighted, tappable name `(app UX)`. | Server validates that mentioned ids are members and still present in the text (`Srv/api/mod.rs::send_message`, `::localize_mentions`); bridge sends `mentions` (`WA/whatsapp/baileys.ts::send`); mobile has a working picker (`Mob/components/composer.tsx::insertMention`); both clients highlight `@name` (`Web/lib/format.ts::splitMentions`). | **Web composer has no picker**: mentions are API-only there. `@all` is not modelled. | Port the mobile picker to web; adopt `MX`'s two rules — a mention must still appear in the text (`from-whatsapp.go:101-122`) and non-JID mentions mean `@room` (`:281-283`). **P0** |
| 29 | Pin / archive / mute / label / draft / snooze | Pin floats a chat; archive hides until a new message; mute is **8 h / 1 week / always**; labels and drafts exist `(app UX)`. These are app-state patches (`BL src/Types/Chat.ts:95-118`). | `archived`, `muted` (ppipac's own flag), `muted_until` (the network's deadline), `pinned`, `labels`, `draft`, `snoozed_until` (`Srv/models/mod.rs::Chat`); UI in `Web/components/details-drawer.tsx`; pin and mute from the phone are applied (`Srv/api/mod.rs::upsert_chat_event`, effective mute = `muted` OR unexpired `muted_until`); a mute set here is pushed to WhatsApp (`POST /sessions/:userId/chats/mute`). | `archived` is still **sent by the bridge and dropped** (`WA/whatsapp/extras.ts::chatExtras` vs `Srv/api/mod.rs::ChatEvent`); mute has no duration picker (ppipac mutes indefinitely, the bridge sends a far-future instant). | Adopt `archived` like `muted_until`; add a duration menu for the three WhatsApp options; keep local state authoritative for labels/drafts/snooze (no WhatsApp equivalent). **P1** |
| 30 | Mark unread | Long-press a read chat, mark unread, badge returns `(app UX)`. | Unread is derived from `unread_count`; no action (`Srv/api/mod.rs::router` has no unread route). | You cannot flag a chat to return to. | **Baileys app patch** `{ markRead: false }` (`src/Types/Chat.ts:118`) plus a local override so it works for every source. **P2** |
| 31 | Clear chat / delete chat | "Clear chat" wipes the thread, keeps the contact; "Delete chat" removes it `(app UX)`; both app-state operations (`BL src/Types/Chat.ts:95,105`). | Nothing; deleting is per message (`Web/components/message-item.tsx::MessageItem`), and `/chats/{id}` has no DELETE (`Srv/api/mod.rs::router`). | A 3 000-message thread must be cleaned one bubble at a time. | **Baileys patch** (`clear` / `deleteChat`) + bulk "clear" that soft-deletes server-side so the archive promise survives. Prefer `clear` in the UI. **P2** |
| 32 | Block a contact | Block stops messages and calls, hides the profile `(app UX)`. `MX` exposes `BlockUser` for DMs (`capabilities.go:215`). | No block anywhere in the API (`Srv/api/mod.rs::router`). | Spam has no answer once WhatsApp is gone. | `updateBlockStatus` via Baileys (`WPP` exposes the same surface); gate on a new `block` capability and keep it DM-only like `MX` (`:215-216`). **P2** |
| 33 | Search | Full-text search across chats with source/kind/date filters and jump-to-message `(app UX)`. | Indexed search with source/account/chat/kind/media/starred/group/date filters (`Srv/api/mod.rs::SearchQuery`), palette with filters and recents (`Web/components/command-palette.tsx`), jump via `?message=` (`Web/components/workspace.tsx`). | None blocking. Better than WhatsApp's (filters, and captions are searchable because they live in `text`). | Keep. **done** |
| 34 | Contact sync / names / avatars | Address-book names win; avatars come from the profile `(app UX)`. | Contacts events repair direct-chat titles (`Srv/api/mod.rs::upsert_contacts_event`); avatars proxied per chat and sender (`Srv/api/mod.rs::router`). | None blocking. | Keep; `rename_direct_chat` is the right path when a contact renames. **done** |
| 35 | History import / older messages | A newly linked companion gets a history sync; WhatsApp Web also serves older messages on demand (`BL fetchMessageHistory`, `src/Socket/messages-recv.ts:389-411`). | Only `messaging-history.set` is consumed (`WA/whatsapp/baileys.ts::handleHistory`); pagination beyond the loaded page is local (`Srv/api/mod.rs::list_messages`). | **No on-demand backfill.** If the initial chunk is partial, that history is gone the moment the phone is wiped. | **`MX`'s paged backfill** (`pkg/connector/backfill.go:39,731-780`) over `fetchMessageHistory` (`messages-recv.ts:389`), with a per-chat cursor and visible "imported N of M" state. The only gap that causes permanent data loss. **P0** |

### 3.6 Groups and threads

| # | Feature | What WhatsApp does | ppipac today | Gap | Best variant and why |
| --- | --- | --- | --- | --- | --- |
| 36 | Group metadata (read) | Subject, description, avatar, members with admin roles, invite link `(app UX)`. | Subject + participants with `admin` ingested (`WA/whatsapp/baileys.ts::handleGroups`, `::handleGroupParticipants`); stored (`Srv/models/mod.rs::ChatParticipant`); exposed by `Srv/api/mod.rs::list_chat_participants`. | Description and invite link are not modelled. | Keep; add description only if a client needs it. Reading is not the problem. **done** |
| 37 | Group admin actions | Add/remove members, promote/demote, leave, create, rename, change description/avatar, invite `(app UX)`. | **Read-only.** The bridge has no outbound group route (`services/whatsapp-bridge/README.md`, route table); only membership *events* are handled (`WA/whatsapp/baileys.ts::handleGroupParticipants`). | You cannot manage a group you own. The largest true feature gap. | **`WPP`'s action list is the complete one** (`src/api/layers/group.layer.ts:40,139,153-207,278`): create/leave/add/remove/promote/demote/setSubject. Implement each as a Baileys group call, gate by the stored `admin` field, and mirror `MX`'s `UpdateGroupParticipants` error mapping (`handlematrix.go:432-498`, including the privacy 403). Ship in two steps: rename/subject/avatar, then membership. **P0** |
| 38 | Join requests | Admin approves or rejects an invite-link request `(app UX)`. | The bridge emits them (`WA/whatsapp/baileys.ts::handleGroupJoinRequest`); the server **explicitly ignores** them (`Srv/api/mod.rs::bridge_events`, `Some("join_request") => {}`). | Invite-link groups cannot be administered. | Add `pending_join_requests` to the chat DTO and approve/reject using the same group API as row 37. **P2** |
| 39 | System notices in the timeline | "Anna changed the subject", "Messages disappear after 7 days", "You joined via invite link" appear as centred notices `(app UX)`. | Membership changes update the participant list but add no timeline row (`Srv/api/mod.rs::bridge_events`); keep/timer notices are `system` and skipped (`WA/whatsapp/baileys.ts::buildMessageEvent`), while pin addons are extracted before the system drop and stored as `message_pin` state (row 10). | The timeline jumps from before to after with no explanation. | **`MX`'s notice conversion** (`wa-misc.go:340-395`): insert a `kind: "system"` message with actor and change. Cheap, and it makes row 37 auditable. **P2** |
| 40 | Threads / quote-threading | WhatsApp has **no** threads; replies are quotes in one timeline. | Correct: WhatsApp advertises `threads: false` (`Srv/models/mod.rs::Source::capabilities`), the client hides the thread affordance (`Web/components/message-item.tsx::MessageItem`), Discord/Slack/Matrix keep theirs. | None. The gap would be inventing threads. | **Do not add.** `MX` marks `Thread` unsupported for WhatsApp except community announcement groups (`capabilities.go:225-229`), which ppipac does not model. **done** |

---

## 4. Proposed implementation order

Batches are sized to ship and be tested together. Each leaves the product
honest: no control appears that cannot act.

### Batch A — "stop lying" (6 items, mostly gates)

1. Row 20 — unlock native poll voting (web + mobile).
2. Row 21 — hide poll close on native polls.
3. Row 19 — WhatsApp poll limits + hide the dead anonymity/expiry controls.
4. Row 24 — distinguish read from delivered (accent double check).
5. Row 22 (part 1) — carry `ephemeral`/`expires_at` through the server and show
   the timer; policy lands in batch C.
6. Row 7 — fix the `fromMe` reaction key fallback.

Why first: each is a client gate, a field addition, or a two-line fix, and each
removes a place where ppipac shows something untrue.

### Batch B — "the missing verbs" (6 items)

7. Row 28 — web mention picker (port from mobile).
8. Row 8 — manual forward UI + `isForwarded` on the wire.
9. Row 10 — in-chat pinned message (send, store, banner) — **shipped
   2026-12-26 across server/bridge/mobile/web/desktop (code complete;
   deploy/OTA scheduled, live WhatsApp validation pending)**.
10. Row 3 — edit window from the capability limits.
11. Row 4 — caption editing.
12. Row 1 — WhatsApp markdown in the shared formatter.

Why together: all composer/message-action work in the same components, so it
shares review and QA.

### Batch C — "the promise" (5 items)

13. Row 22 (part 2) — disappearing policy: hide at expiry, keep archived, owner
    reveal, explicit copy in the details drawer.
14. Row 14 — render stored voice waveform, delete the synthetic one.
15. Row 26 — "recording audio…" presence.
16. Row 11 — keep-in-chat notice (depends on 13).
17. Row 29 — apply `archived` from the phone; mute duration menu
    8 h / 1 week / always (the mute itself, both directions, is done).

Why together: privacy semantics and the state that goes with them. Row 29 is
here because mute is the user-facing "stop notifying me" and must not be a
boolean that silently means forever.

### Batch D — "can I live here" (6 items)

18. Row 35 — history backfill with a per-chat cursor and progress.
19. Row 37 (part 1) — group rename / subject / avatar.
20. Row 37 (part 2) — add / remove / promote / demote / leave / create.
21. Row 25 — per-sender receipts + message-info sheet.
22. Row 30 — mark unread.
23. Row 31 — clear chat (soft delete, archive preserved).

Why last: the first batch with schema changes and new bridge routes, and the
batch that makes deleting the phone safe. Do not delete WhatsApp before 18 and
20 land.

### Batch E — "polish, or deliberately not" (5 items)

24. Row 13 — albums.
25. Row 16 — `ptv` / GIF flags (sticker tray later, if at all).
26. Row 18 — location/contact cards as text.
27. Row 38 — join requests.
28. Row 39 — system notices.

Row 32 (block), row 23 (timer control) and row 6 (reactor list) are unscheduled:
real, but nothing blocks on them. Row 32 is the only one that changes a security
posture — choose it consciously, not by backlog accident.

---

## 5. What ppipac should deliberately not copy

| Not copied | Why | Possible, or blocked? |
| --- | --- | --- |
| **Voice/video calls** | A linked device receives call *signalling* only; the bridge cannot carry audio (`services/whatsapp-bridge/README.md`, "linked device, not a call client"; `WA/whatsapp/baileys.ts::handleCalls`). | Blocked by the protocol. Do not show a call button. |
| **Status / stories** | A separate broadcast surface with its own audience model, not a conversation. `WPP` exposes `sendTextStatus` (`src/api/layers/status.layer.ts:156`); the bridge touches status broadcast only to skip it (`WA/whatsapp/normalize.ts::isStatusBroadcast`). | Possible, out of scope. It would double the media retention surface for a feature people use monthly. |
| **Channels / newsletters** | One-way broadcast with subscriber counts; half-recognised already (`WA/whatsapp/baileys.ts::handleNewsletterReaction`, chat kind `channel`) but with no follow/unfollow. `MX` gates it behind a config flag and restricts membership to "leave" (`handlematrix.go:446-454`). | Possible read-only. Not worth it until channels are someone's primary inbox, which they are not. |
| **Communities / announcement groups** | Needs thread semantics ppipac does not model on WhatsApp, plus an admin model on top of row 37. `MX` has a separate capability set (`capabilities.go:225-229`). | Possible later. |
| **Business messaging: buttons, lists, templates, payments, catalog** | Requires a business account and (for Meta) App Review; `MX` converts them to plain text on purpose (`pkg/msgconv/wa-business.go`). | Blocked for a personal account. Convert to text (row 18) and stop there. |
| **Sticker store / sticker packs** | Copyright and moderation surface for user-supplied packs; the protocol supports `stickerPackMessage` (`BL src/Types/Message.ts:112`). | Possible. Send/receive single stickers (row 16) is enough. |
| **Meta AI / bot chats** | `MX` special-cases Meta's AI JID (`handlewhatsapp.go:369-379`). A vendor surface, not a messaging feature. | Not copied. |
| **Read-receipt reciprocity tricks** | WhatsApp hides *your* receipts when you disable theirs. ppipac keeps local read state advancing so badges never lie (`Srv/api/mod.rs::read_chat`). | Deliberately better: one switch, one meaning. |
| **Screenshot-blocking view-once** | It was never DRM; screenshots always worked. ppipac's archive + explicit reveal is the honest version (row 15). | Deliberately different, and documented in the UI. |
| **Disappearing timers as a deletion guarantee** | The peer's copy can already be gone or kept. ppipac hides at expiry and keeps the archive (row 22) instead of promising deletion it cannot enforce. | Deliberately different; state it in the drawer. |
| **WhatsApp's 15-minute edit window as a "nicety"** | That one is copied, as a *limit* (row 3): pretending an edit succeeded when the network dropped it is worse than hiding the button. | n/a |

---

## 6. Capability-contract corrections found by this study

Each is a place where a capability says `true` but the layer below disagrees.

| What is advertised | Where | What actually happens | Fix |
| --- | --- | --- | --- |
| `native_polls: true` for WhatsApp | `Srv/models/mod.rs::Source::capabilities` | Clients forbid voting on native polls | rows 19–21 |
| `edits: true` | same | Captions rejected; no age limit | rows 3–4 |
| `mentions: true` | same | Web has no composer picker | row 28 |
| `presence: true` | same | Only an online dot; `lastSeen` discarded | row 27 |
| `voice: true` | same | Waveform stored but not drawn; mobile draws a fake one | row 14 |
| `mute` as a boolean | `Srv/models/mod.rs::Chat` | Effective mute is `muted` OR unexpired `muted_until`; no 8 h / 1 week / always menu | row 29 |
| `archived` / `muted_until` chat extras | `WA/whatsapp/extras.ts::chatExtras` | `muted_until` is applied (always sent, `null` when unmuted); `archived` is still ignored, and `ChatEvent` only otherwise reads `pinned` | row 29 |
| message `ephemeral` / `expires_at` / `starred` | `WA/whatsapp/baileys.ts::buildMessageEvent` | Absent from `Srv/api/mod.rs::BridgeMessage`; silently ignored | row 22 |
| "Disappearing" label | `Web/components/message-item.tsx::MessageItem` | Checks `raw_metadata.expires_at`; bridge writes `ephemeral_seconds` | row 22 |
| Poll option max 200 chars | `Srv/api/mod.rs::parse_poll_draft` | WhatsApp allows 100 (`MX capabilities.go:195`) | row 19 |
| `close poll` on outgoing | `Web/components/message-item.tsx::MessageItem` | Native close is unsupported (`WA/whatsapp/baileys.ts::closePoll`) | row 21 |

Two smaller correctness notes, both in the bridge:

- `quotedMessage` fabricates `{ conversation: "" }` when the parent is not in the
  2 000-message cache (`WA/whatsapp/baileys.ts::quotedMessage`), so a reply to an
  old message can arrive with an empty quote. Either fetch the parent text from
  the server or send no quote instead of a blank one.
- `messageKey` guesses `fromMe: false` for anything uncached
  (`WA/whatsapp/baileys.ts::messageKey`), which is wrong for your own messages
  (row 7).

---

## 7. How this was verified

- Reference behaviour: every `MX`/`BL`/`WPP` claim cites a file and line read
  from a shallow clone at the commit named in section 1.
- ppipac claims: `rg` over `apps/` and `services/`, plus `git status` to
  separate committed code from in-flight work. The worktree had 117 uncommitted
  files while this was written, including mobile mentions and multi-photo
  staging (`Mob/components/composer.tsx`), which is why row 28 says "web only".
  Because those files kept changing during the study, ppipac citations use
  symbols rather than line numbers (see "Citation policy").
- Every central finding in section 2 was re-checked against the tree *after* the
  concurrent edits (the server's `ChatEvent` and `BridgeMessage`, the web
  "Disappearing" condition, and the native-poll gates).
- Nothing here was run against a real WhatsApp account. Official-client layout
  and wording is marked `(app UX)` and is not sourced from a repo.

<!-- Co-created by ai DeepSeek V4.1 Flash 1017 -->
