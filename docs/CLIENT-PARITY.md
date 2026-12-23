# Client parity matrix — mobile · web · desktop

Status: refreshed 2026-12-23 on `beta` @ `a2a4670` (batch `511376d..a2a4670`,
108 commits). Policy lives in [AGENTS.md](../AGENTS.md#repo-conventions):
**mobile is primary until the current app release is done; every chat-facing
change must be mirrored to web and desktop where sensible; skipped platforms
are recorded in [TODO.md](../TODO.md) and updated in the same batch.**

This file tracks **functional client parity**, not the visual reference
parity in [PARITY.md](PARITY.md) or the network/API ceilings in
[FEATURE-PARITY.md](FEATURE-PARITY.md). A server-side change that all clients
inherit is marked `Server`; it needs no per-client port.

Legend:

- **Yes** — shipped in the client on `beta` (tests in the named commits).
- **Partial** — some path works, but a documented piece is missing.
- **No** — not implemented in the client yet (backlog).
- **Mobile-only** — deliberately skipped on web/desktop; rationale below.
- **Server** — shared server/bridge behaviour; no client work required.

## 1. Matrix

| Feature | Mobile | Web | Desktop | Sensible on all? | Status / notes |
| --- | --- | --- | --- | --- | --- |
| Per-chat notification levels (`all` / `mentions` / `none`) | **Yes** | **No** | **No** | Yes | Server model, expiry, rules propagation and mention gating in `fc4384e`, `af372d7`; bridges in `8f875bf`, `42f4963`, `404905f`. Mobile 3-choice sheet, in-app gating, hints in `a28d4d6`, `ecdfd68`, `b2bc51a`. Web/desktop still use the binary `muted` toggle (`details-drawer.tsx`). |
| Server-side notification gating / rules / mute expiry | **Server** | **Server** | **Server** | n/a | Push/in-app suppression honours `notification_level`, mention-all and mute expiry; all clients read the same chat fields. |
| Unified **New chat** / directory search (`/directory/search`, `/chats/direct/start`) | **Yes** | **No** | **No** | Yes | Server `f1f66a5`, `cfd0d19`; bridges for WhatsApp/meta/chat across WhatsApp, Telegram, Discord, Slack, Matrix, Instagram (`1dae74e`, `ccf322b`, `73a9fc4`, `4f5165b`, `a42b5b5`, `8d496ab`). Mobile search across sources + SMS row/device contacts + ppipac fallback (`97906c2`, `59c34cd`, `2e11448`, `6ef6389`). |
| `@all` in WhatsApp groups | **Yes** | **No** | **No** | Yes | Server/bridge/contracts `592c441`, `a80629a`; mobile virtualized mention list + `@all` row (`7281ce1`, `36feb4d`, `6b4ca14`). Web highlights `@name` tokens but has no composer picker; desktop has no mention tokenizer. |
| Poll voters, including anonymous polls | **Yes** | **Yes** | **Yes** | Yes | Server/bridge keeps/names voters (`0f52715`, `a80629a`); mobile `3f951aa`, `36feb4d`; web `poll-card.tsx`/`polls.ts` + tests; desktop `Poll::voter_names_for_option` + view labels. |
| Instagram DM polls (read/vote; create unsupported) | **Yes** | **Partial** | **Partial** | Yes | Bridge ingest/vote + numeric expiry `3698be0`, `d80e116`, `6d02941`; mobile capability gating (`8150098`, `3bcf040`). Web/desktop render poll cards/voters, but their native-vote gate still only whitelists WhatsApp, so Instagram native voting needs a parity follow-up. |
| Custom emoji reaction palette | **Yes** | **Partial** | **Partial** | Yes | Mobile editor/store/apply (`1d0c4f9`, `aebc680`, `4a6f63d`); server pref validate `8ea9f9f`. Web/desktop only mirror the preference key in their registries (`0c08a9b`) — no editor/apply UI yet. |
| WhatsApp LID merge, alias registration and deleted-chat sync hardening | **Server** | **Server** | **Server** | n/a | `5071120`, `0924b50`, `1867481`, `254d3bf`; also WhatsApp bridge no longer treats LID digits as phone numbers. LID-only DM send fallback remains a documented limit. |
| Send latch, idempotent `client_id`, failed-send retry/delete tombstones | **Yes** | **Partial** | **Partial** | Yes | Server idempotent `client_id` existed; mobile hardened duplicate sends, status/retry, saved-row merges and delete tombstones (`557bf2f`, `0deda98`, `a0e5c88`, `582d88f`). Web has optimistic send + `retryMessage`; desktop has optimistic send + failed-row error; neither has the new mobile latch/tombstone treatment. |
| View-once unavailable stubs / false view-once labels | **Yes** | **Partial** | **Partial** | Yes | Server/mobile fix `dc11418`; web/desktop keep their existing viewer/reveal paths and inherit the clearer server metadata — device/UI check still open. |
| WhatsApp group all-read ticks + honest partial readers ("Seen by") | **Yes** | **No** | **No** | Yes | Server only marks a group message read when everyone read (`377e766`), recovers delivered on partial read (`f9a8c10`), mobile shows partial reader names (`859ab01`). Web/desktop show aggregate message status only. |
| Notification inline reply (Android) | **Yes** | **Mobile-only** | **Mobile-only** | No | Native `NotificationReply` module, headless/token generation, confirmation only after send result, empty-action drop (`d1488eb`, `250e1b2`, `703fec0`). No web/desktop OS-notification reply surface exists. |
| Custom in-app camera (photo/video) | **Yes** | **Mobile-only** | **Mobile-only** | No | `expo-camera` screen, permissions, size limits, recording abort/duration/temp cleanup (`c4d5c89`, `28c4780`, `4dcbfe5`). Web/desktop use files/pickers; native capture is a phone surface. |
| SMS source (`sms`) | **Yes** (gateway + UI) | **Partial** (text-only) | **Partial** (text-only) | Gateway mobile-only | Server gateway/queue + contracts (`0741e85`, `254d3bf`); Android native SMS module + setup/import/new-SMS (`94ae948`, `e7e5c0a`, `b2bc51a`). Web/desktop know the text-only source, show its chats and can send text through the generic composer (`bd7722b`); pairing/SIM/import is Android-only by design. Needs a new APK. |
| Instagram caption grouping (media + linked caption rows) | **Yes** | **No** | **No** | Yes | Server `caption_split` linked rows, retries/races and forward/rules/scheduler/retry handling (`d80e116`, `940cd93`); bridge/media upload (`3698be0`, `dd7860c`); mobile `mediaGroup` pairing + JPEG conversion (`8150098`, `3bcf040`, `8431dfa`). Web/desktop do not group the split pair yet. |
| Safe, localized send-error display (`raw_metadata.send_error`) | **Yes** | **No** | **No** | Yes | Server records a safe error code/message in `raw_metadata.send_error` (`8150098` contract change); mobile maps codes to fixed strings (`send-error.ts`, `e5e3997`) and never renders provider text verbatim. Web/desktop still show generic error/send state. |
| Instagram shared post/reel preview + carousel viewer | **Yes** | **No** | **No** | Yes | Shared post/reel media resolution server/bridge (`3698be0`, `d80e116`); mobile carousel viewer + hardened preview (`c5f258a`, `78a9869`). Inline web/desktop post carousel is backlog. |
| Profile photos, initials fallback, composite Instagram group avatars | **Yes** | **Yes** | **No** | Yes | Bridge avatar refresh/composite avatars + honest misses (`3698be0`, `d80e116`, `bbbbfd6`, `1fbcdcb`, `1867481`); mobile cache-bust/retry (`8150098`, `3bcf040`, `582d88f`); web profile photos + initials fallback (`b466e07`). Desktop carries `avatar_url` in models but does not render avatars yet. |
| YORD default appearance + appearance settings | **Yes** | **Yes** | **Yes** | Yes | Mobile default/migration/splash canvas (`a658591`, `e814bfb`, `3603396`); web YORD default + full appearance settings parity + boot/contrast fixes (`bb2d34e`, `02db981`); desktop YORD default, migration and light contrast (`a892e46`, `a59a6e8`). Desktop full settings parity vs web is partial; raster PNG icon/splash assets are still old palette. |
| Experimental multi-platform feed (Instagram + TikTok) + TikTok chats WebView fallback | **Yes** | **Mobile-only** | **Mobile-only** | Not now | Mobile P1–P5 feed/mix/actions/gestures/cache/save (`c6e3eb2`, `ee582ff`, `e6d5956`, `f0ab7f4`, fixes `b186f7d`, `02e578b`, `b0750db`, `a2a4670`); server Instagram like/save endpoints (`1659020`), TikTok oEmbed (`cfd0d19`). Web/desktop deliberately skipped: gesture-first phone surface; server APIs are reusable later. |
| Data saver: compact/limit sync, size variants, Range/ETag, EXIF, cache GC, boot speed | **Yes** | **No** | **No** | Mostly server + mobile | Server `63f47eb`, `d334c83` (compact raw_metadata allowlist, sync cursor tie-break, size variants, conditional caching/range safety, EXIF orientation); mobile `e89f5dd`, `56fc947`, `fe32d5e`, `9ad01d4` wire compact/limit params, auto-download/save prefs, cache GC and faster boot. Web/desktop still use full payloads/variants; opt-in later. |
| Custom emoji palette preference key in web/desktop registries | **Yes** | **Partial** | **Partial** | Yes | `0c08a9b` mirrors key validation only; UI row above. |
| WhatsApp LID-only DM send fallback / provider open-DM APIs | **Server** | **Server** | **Server** | n/a | Directory/direct-start APIs now let bridges resolve peers; `private_reply` remains WhatsApp-only until other bridges expose a safe open-DM route. |
| Reaction/like animation polish | **Yes** | **Mobile-only** | **Mobile-only** | No | Mobile Reanimated polish (`3c3e57d`, `599409d`, `a0e5c88`); web/desktop use their existing lightweight UI. No semantic gap. |
| License FSL + adaptive `/i` `/i.ps1` installers + desktop 0.1.3 | **n/a** | **n/a** | **n/a** | n/a | `06915b3`, `cc7e1d9`, `53396bf`; cross-platform release/docs, not a chat parity item. |

## 2. Skipped-platform log (mobile-only rationale)

These are intentionally recorded in [TODO.md](../TODO.md) as skipped/backlog:

- **Notification inline reply**, **custom camera**, **SMS gateway pairing/import**
  and **experimental feed / TikTok chats** are phone/native surfaces. The server
  side (SMS gateway queue and directory, feed like/save and TikTok oEmbed) is
  shared so web/desktop can opt in later.
- **Reaction/like animation polish** is visual polish, not chat semantics.
- Web/desktop **are not required** to reproduce mobile-only gesture surfaces
  before the current mobile release is done; they remain listed under the
  web/desktop parity backlog below.

## 3. Web/desktop parity backlog (from this batch)

1. Per-chat notification levels (`all` / `mentions` / `none`) UI + in-app
   gating on web and desktop (server already stores/propagates the field).
2. Unified **New chat** screen using `/directory/search` + `/chats/direct/start`
   on web and desktop.
3. `@all` mention picker/insertion on web (and desktop if mentions are added).
4. Instagram caption grouping (`media_group` pair), localized safe send-error
   copy, and shared post/reel carousel viewer on web and desktop.
5. Custom emoji palette editor + apply path on web and desktop (key is already
   validated and mirrored).
6. Instagram native-poll voting gate on web/desktop (currently only WhatsApp
   native voting is whitelisted).
7. Honest partial group "Seen by" readers on web/desktop (aggregate status
   only today).
8. Data-saver wiring on web/desktop (compact/limit sync params, size variants)
   and desktop profile-photo rendering.

## 4. Verification notes

- Client status was checked against the `beta` tree at `a2a4670` and the
  commits named in the matrix; release `3f91812` (0.7.0 / versionCode 58 /
  runtime 0.7.0) is published as APK `ppipac-mobile-0.7.0-beta.apk`
  (SHA-256 `8f2f98e8995f1b147b1a048bd4127f56d7fb579b695142c9a288c5a874c87007`,
  debug cert matching prior releases) + OTA
  `247a3299-c2ee-5091-a087-edd72bc744d2`, with public `latest.json` serving
  0.7.0 / 58 and 0.6.0 OTA `96326b8b` intact; stack deployed 2026-12-23
  08:03 CET from HEAD before docs (`a2a4670` + docs), vault locked awaiting
  user PIN unlock. Devices on 0.6.28 need manual APK install (no OTA across
  runtime). See [DONE.md](../DONE.md).
- Device-only checks (SMS module, camera, inline reply, mute propagation,
  New chat, experimental feed/WebView, YORD splash/icon) remain in
  [TODO.md](../TODO.md).
