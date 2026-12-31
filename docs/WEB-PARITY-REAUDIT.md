# Web / Desktop parity re-audit (Wave 3, agent 06/15)

> **Historical status note (2026-12-31 second batch):** this audit snapshot
> `c3f746da` predates the later 2026-12-31 batches; many findings here were
> subsequently addressed (`ea616e21`/`797815bd`/`b4565e37`/`b0f6ac8e`
> source-aware polls, `f87ce043`/`5d02d9e3`/`7f3b6d44` placeholder heal +
> media retry, `931923ce`/`b7e47e71`/`ec7a2eba` typing, `827a7e9a`/`03427ecc`/
> `338b3012` voice recording/playback, `263e0a58`/`386ff99b`/`deeeb438`
> transcription, `00d677a7`/`7b599a12`/`7d843f23`/`9ad9af83` reels unmute +
> proxy, `b28d3010`/`730e295b`/`516efa9d` notification avatars). Remaining
> gaps/skips are tracked in `TODO.md` and `docs/CLIENT-PARITY.md`; desktop
> Drive restore/offload UI etc. and explicit skips (desktop mic recording,
> Android-only OS notification avatars, web/desktop feed/reels surface) still
> await user OK where applicable.

Date: 2026-12-31 · branch `beta` · snapshot `c3f746da` (audited `52440beb`,
`4cec3019`; earlier `c1296a3f`, `c6ddcf4d`) and **in-progress working-tree
edits** by parallel agents (desktop `polls.rs`/`sender.rs`/`models.rs`/`view.rs`/
`theme.rs`/`mod.rs` uncommitted; other wave outputs may land during final docs
work). Read-only audit; no app code changed here. References are current HEAD /
working tree; line numbers can shift.

Status: **parity** = functional parity; **partial** = works with a documented
piece missing; **gap** = missing capability; **N/A** = platform-native (needs
recorded skip + user OK); **in-progress** = uncommitted/parallel work. Severity:
**P0** breaks core parity/privacy/trust; **P1** user-visible missing capability;
**P2** polish/IA/docs. Owner shorthand: W=web, D=desktop, M=mobile,
DOC=docs/release.

## 1. Feature parity matrix (mobile vs web vs desktop)

| Area | Mobile ref | Web state / ref | Desktop state / ref | Status W/D | Sev | Remaining fix / owner |
|---|---|---|---|---|---|---|
| Inbox: starred filter, mark-all-read, row action sheet, clip pal | `index.tsx:91-99,542-573,1004-1169,870-923`, `fab-menu.tsx` | `chat-list.tsx:45,325` filters all/unread/snoozed/archived only; row menu notification/unsnooze only; `api.markAllRead`/`openAssistantChat` unused stubs; local composer draft not published to rows (`composer.tsx:209-230`, `chat-list.tsx:536`) | inbox local filter/start only; no clip pal/starred/mark-all/row sheet found | W gap / D gap | P1 | W: add starred tab, mark-all-read, row sheet (pin/archive/snooze/leave), clip pal entry, local draft/offline pin-star-labels; D same parity. W/D |
| Global search + in-chat full-history search | `search.tsx:201-231,322-375`, `chat/[id].tsx:1048-1105,4016-4046` | palette handles server `results.chats` + filters; full-history helper `lib/chat-search.ts:594` **not wired**; `conversation.tsx:659-768` still "Search loaded messages" | local SQLite `LIKE` only, max 40, no server search, no diacritic folding (`core/cache.rs:956-986`) | W partial / D gap | **P0** | W: wire debounced `api.search({q,chat_id})` merge/jump; D: server search + fold. W/D |
| New chat / directory / SMS | `new-chat.tsx:482-526`, `lib/new-chat.ts` | parity directory/start/SMS/ppipac quick actions (`new-chat-dialog.tsx`); device contacts N/A | directory/start, strict E.164, `thread_id` parity (`mod.rs:5979-6046`) | parity / parity | — | DOC: record address-book N/A skip + user OK |
| Conversation bubbles, composer, voice, attachments, polls composer, view-once | `message-row.tsx:2819-2930`, `composer.tsx`, `poll-composer.tsx` | bubbles/compact CSS, quote, seen-by, paste/drop/stage single file, voice record/stop, view-once toggle, poll expiry (`composer.tsx:652-699,1151-1394`); **missing** multi-file staged strip/caption split/multi-paste, voice pause-resume, view-once save/share policy (`media-actions` equivalent), native-WA poll expiry gating (`poll-composer.tsx:300-320`) | file-path attach only; no voice record/playback; compact metrics legacy 7/12/12 Fill (`view.rs:2243-2272`); quote no jump | W partial / D partial | P1 | W: multi-stage composer, voice pause/resume, view-once policy, poll expiry gating; D: port media/voice attach + compact 79%/16px/9-6-8 + quote jump. W/D |
| Beeper poll card (square multi/round single, avatars, votes sheet, directory) | `poll-card.tsx` (`90fd4cd7`); `message-row.tsx:2336-2345` still omits `directory` | parity card/votes sheet/directory wired (`poll-card.tsx:47,63,94,281-454`, `poll-votes-sheet.tsx`, `conversation.tsx:222,889`) | old `●/○` rows/progress/plain names in committed view (`view.rs:2359-2590`); **uncommitted** `core/src/polls.rs` + `view.rs`/`theme.rs` wiring in progress (unverified) | W parity / D in-progress | P1 | M: pass `directory`; D: finish/verify card/votes view + tests. M/D |
| Threads + reaction details/gallery/burst | `thread-sheet.tsx`, `reactions-sheet.tsx`, `reaction-gallery.tsx`, `message-row.tsx:759-940` | thread panel richer (full composer/items; reply sender uses hardcoded `chat.title` `thread-panel.tsx:303`); reaction chips count-only no people sheet/no searchable emoji gallery (`message-item.tsx:810-869`); double-bubble design regression | basic inline thread (`view.rs:1711-1888`); count-only chips, no people sheet/gallery; no burst | W partial / D gap | P1 | W: long-press people sheet, searchable gallery, burst; D same + thread composer; design fixes thread bubble. W/D |
| Call log cards + header call + sender contact profile | `message-row.tsx:359-397,1621-1627`, `lib/call-message.ts`, `contact-profile-sheet.tsx` | no call message renderer/header call; details has Call button only; sender avatar opens photo only | no call renderer/profile/call header | W gap / D gap | P2 | W/D: render call kind + header call + profile sheet. W/D |
| Private reply + flat message actions | `message-actions-sheet.tsx:282-285,594-608`, `lib/private-reply.ts` | flat menu Reply/Thread/Save/Pin/Remind/Copy/Edit/Delete/Reveal; `api.openDirectChatFromMessage` exists (`api.ts:906-908`) but no private-reply action | flat actions, no private reply | W gap / D gap | P1 | W: wire private reply to composer draft quote; D add action. W/D |
| Media viewer/lightbox/zoom/gallery/albums/view-once/data saver | `media-view.tsx:114-116,635-738,1917-1990`, `chat-media-tab.tsx`, `data-saver.ts` | lightbox zoom/swipe/queue/video/reveal (`media-lightbox.tsx`), `media-album.tsx` exists but **unwired**; data saver keys pending/locked (`contracts:165-174`), no `w=1280` | inline image/sticker only; video/doc placeholders; no lightbox/zoom/gallery/video; no data saver/`w=1280`; bounded placeholder fixed `bffe8c1d` | W partial / D gap | P1 | W: wire album grid, exempt/enforce media prefs + variants; D: media viewer + variants. W/D |
| Details: members/media/links/group admin/leave/contact/call/star/mark-read/labels/wallpaper | `details-sheet.tsx:68,322-330,560-800,941-1062`, `chat-media-tab.tsx` | parity Members/Info/Media+Links tabs, member sheet/add-remove, group admin/leave, contact/call/copy, star/mark read/labels (`details-drawer.tsx`, `details-*.tsx`, `details-api.ts`); per-chat wallpaper missing (global only `appearance-picker.tsx:601-665`) | details only identity/vault/copy-title/notify level/pin/archive/labels/export (`view.rs:5631-5909`); no members/media/links/admin/wallpaper/contact/call | W partial / D gap | P1 | W: per-chat wallpaper picker/clear; D: tabs/admin/media/links/wallpaper/contact. W/D |
| Settings: appearance + Gen Z + reset/design picker/prompt | `appearance-section.tsx:99-130,227-251`, `lib/gen-z.ts`, `gen-z-prompt.tsx` | YORD modes/palette/wallpaper/avatar/emoji-only + GenZ runtime/palette/single-emoji CSS (`settings-gen-z.tsx`, `reaction-picker.tsx:65-100`); missing reset, `/welcome` design picker, first-login prompt, curated GenZ emoji set; duplicate row hidden by CSS `:has` | YORD modes/appearance settings + palette editor (`theme.rs:429-507`, `view.rs:4555-4748`); no preview/reset/GenZ | W partial / D gap | P1 | W: reset, welcome/prompt, shared emoji module; D: GenZ/preview. W/D |
| Settings: preferences + notifications + data saver | `preferences.ts`, `notifications-section.tsx`, `appearance-section.tsx` | enforced prefs present (`preferences-panel.tsx`); notifications.sound works (`notification-sound-toggle.tsx`) **and** renders pending-disabled duplicate from `PREFERENCE_PENDING`; media auto-download/save pending; notifications IA split | notification sound applied; pending prefs lock media/data saver; settings groups not matching mobile | W partial / D partial | P1 | W: fix contracts/duplicate row + media data-saver enforcement; D: enforcement + settings IA. W/D |
| Settings: backup/Drive/server gate/restore/offload/privacy/policy | `drive-backup-section.tsx`, `server-backup-*`, `drive-*` | parity Drive encrypted backup/media/retention/policy/offload/restore/disconnect guard/privacy + forced server-backup gate (`drive-*.tsx`, `server-backup-actions.tsx:32-355`, `control-room.tsx:223`) | **no Drive API/UI, restore, offload or forced server-backup gate** (`core/api.rs:148-746`, `view.rs:4552-4750`); docs mark skipped but no user OK | W parity / D gap | **P0** | D: port Drive/gate or record explicit skip + user OK; DOC record. D/DOC |
| Settings: Chats/sync + Feedback | `chats-section.tsx:31-86`, `feedback-section.tsx:116-195` | parity WA link/count/sync/last-sync/account errors (`settings-chats-sync.tsx`), feedback mailto/copy/context (`settings-feedback.tsx:110-250`) | no chats/sync or feedback section | W parity / D gap | P2 | D: add sections or recorded skip; DOC. D |
| Settings: automation/device/about/experimental/display name/language/danger | `settings-sections.tsx`, `automation-section.tsx`, `device-section.tsx`, `account-section.tsx` | automation hub only Rules+Saved (no scheduled/reminders route/links); no Device/About/version/server/diagnostics; no Experimental; no web update check/SW; display name/language/danger present; many hardcoded English strings (`settings/page.tsx:228-862`, `rules`, `saved`, `scheduled-panel`, `thread-panel`, `conversation`, `sources`, `whatsapp-panel`, `connections-panel`, `message-item`) | missing rules/automation editor, display name/language/device/sessions/experimental/automation; danger limited; English-only labels; auto-update parity landed `92b327de`. **I18n:** locale key files have 0 missing keys vs en, but screens skip `t()` | W partial / D gap | P1 | W: add Device/About + automation rows, i18n sweep, record web auto-update/experimental skip; D: settings parity; DOC keys/skips. W/D/DOC |
| Settings index/search + custom emoji editor | `lib/settings-sections.ts:43-120`, `lib/settings-search.ts`, `emoji-palette-editor.tsx:193-620` | grouped scroll page + sticky chips + title/keyword search only (no live values/section routes); custom emoji editor raw text inputs (`preferences-panel.tsx:49-133`); labels/search copy English | basic settings list; palette editor exists, fewer sections | W partial / D partial | P2 | W: row-value search/section IA, port grid/search/quick/delete-confirm editor into Appearance; D parity. W/D |
| Sources/connections/WhatsApp pairing + reconnecting | `connect.tsx:80-880`, `lib/pairing.ts`, `lib/whatsapp-status.ts` | parity phone+country+QR/copy/Open WhatsApp/auto-refresh/abandon/`replace` + reconnecting monotonic (`whatsapp-panel.tsx:84-335,563-737`, `whatsapp-status.ts`, `api.ts:1881-1911`); residual English literals, no pairing-code system notice | sources/forms/QR/Snapchat + reconnecting monotonic/sequence filter; no `replace:true` re-pair flow | W parity (P2) / D partial | P2 | W: literals/pairing notice; D: replace re-pair; DOC: login-sheets/SMS skips. W/D/DOC |
| Rules + saved | `rules.tsx:314-1014`, `saved.tsx:32-220` | parity rule builder/actions/toggles + saved load-older/remove/routes; hardcoded English (above) | saved view/load-older/remove parity; **no rules editor** (pref toggle only `view.rs:5294-5308`) | W parity / D gap | P1 | D: rules/automation editor; W: i18n. D/W |
| Accounts/offline banner | `accounts.tsx` imports **no** `OfflineBanner` (only `index.tsx:679` + `chat/[id].tsx:4003`) | sources inside `ControlRoom` gets offline/outbox banner; workspace banner with stuck-chat/reason (`offline-banner.tsx:65-83`, `workspace.tsx:2885`) | accounts has tiny online label/sync circuit only; no OfflineBanner | M gap / D partial | P1 | M: mount `OfflineBanner` in accounts; D: banner; DOC update gap. M/D |
| Offline startup + local unlock + encrypted cache | `lib/auth.tsx:624-1153`, `unlock.tsx`, `query.ts`, `message-cache.ts` | parity local offline unlock (`providers.tsx:658-1050`, `app/unlock/page.tsx:118-180`), encrypted persisted chat + active message cache (`message-store.ts:214-462`, `storage.ts:166-271`, `workspace.tsx:350-441`), purge on lock/logout; only active chat messages cached | **gap:** boot Loading requires `api.session` then falls to Login, unlock requires server `api.unlock`; no offline hydrate/auto-continue; SQLite cache not sealed with DEK (`mod.rs:1081-1110,1262-1279,1760-1800`) | W parity / D gap | **P0** | D: offline restore + local unlock + encrypted cache; W: cache opened chats (P2). D/W |
| Outbox/send states: queue-first, uncertain/unconfirmed, accepted `remote_id`, quiet UI | `outbox.ts`, `message-send-state.ts`, `outbox-runtime.ts` (`12e26b99`, `ea4516f6`) | parity classification/FIFO/backoff/paused/auto-requeue/accepted-send quiet (`outbox.ts`, `workspace.tsx`, `message-item.tsx:215,491`); caption retry still direct API | parity classification/FIFO/backoff/paused/accepted-send (`core/outbox.rs`, `sync.rs`, `mod.rs:2130-2150`); offline attach uploads before queue; linked-caption/poll manual retry | parity / parity (limits) | P2 | W: queue caption retry; D: offline attach queue; keep limits documented. W/D |
| Link previews | `message-row.tsx:2321-2332`, `link-preview-card.tsx`, `lib/link-preview*.ts` | parity fetch/cache/proxy/fallback (`lib/link-preview.ts`, `link-preview-card.tsx`, `message-item.tsx:297-310,786-792`; `34ea1b90`, `52440beb`); privacy helper unwired in conversation | none: plain text labels, no URL detect/preview/linkify hardening | W partial / D gap | P1 | W: wire `chatAllowsLinkPreviews` in `conversation.tsx` (muted/archived/snoozed privacy leak now, `lib/link-preview.ts:474`), add data-saver gate; D: port linkify + preview card (respect gating) or recorded skip. W/D |
| Seen-by / receipts | `seen-by-sheet.tsx`, `lib/seen-by.ts`, `message-row.tsx:1688-1700,2469-2480` | parity summary + tappable readers sheet with directory labels (`message-readers-sheet.tsx`, `message-item.tsx:260-267,550,882-887,1100`, `conversation.tsx:239-241`) | aggregate ticks only; no partial reader names/sheet | W parity / D partial | P1 | D: reader summary/sheet. D |
| Contact names / Wookie aliases | `lib/contact-names.ts`, `realtime.tsx:524-545`, `sync.ts` (`33f6ddce`) | no `alias_ids` consumer, no masked/placeholder name filter, no `contact.updated` handling (`lib/beta.ts`, `chat-list.tsx:526`, `conversation.tsx:233`) | no `alias_ids`/resolver/`contact.updated`; **uncommitted** `core/src/sender.rs` rules + `view.rs` initials-avatar wiring in progress (no photo fetch yet, unverified) | W gap / D in-progress | P1 | W/D: port contact alias/name validation + realtime event; wire/verify desktop sender module. W/D |
| Notification-seed media/placeholder + friendly errors | `notification-seed.ts`, `media.ts`, `message-cache.ts:131-148,413-425` (`cf1ad401`, `7fdcd8f9`, `1733f686`) | parity placeholder/blocked fake IDs/friendly `mediaErrorMessage` + canonical head heal (`media.ts:173-235,344-430`, `message-store.ts:508-576`, `workspace.tsx:539`, `media-view.tsx:696`) | placeholder card bounded (`bffe8c1d`) but renders raw `detail` (`view.rs:6861-6865`) and `MediaState::Failed` never retries (`mod.rs:6883-6944`); no notification seeding (N/A) | W parity (errors/layout) / D partial; web no seed builder (skip) | P2 | D: hide/whitelist detail copy + retry Failed; DOC: if web PWA push seeds out of scope record skip; web placeholder/cache heal done. D/DOC |
| Auto-update / releases / bootstrap | OTA runtime 0.9.4; `1733f686` native needs 0.9.5 APK; `cf1ad401` JS missing from current OTA manifest | on-disk build not deployed since `82adaba2`; live web has ~45 restyle commits pending; no service worker | 0.2.6 in Cargo/tag `bb3f59d8`, **no GitHub release**; auto-update parity `92b327de`; latest published 0.2.5 | in-progress / in-progress | P1 | Release agent: OTA republish 0.9.4, APK 0.9.5 preflight, desktop release, deploy web; DOC counts. release/DOC |
| Accessibility / responsive / design language | YORD mobile spec; `docs/WEB-A11Y-AUDIT.md` | `4cec3019` committed Field aria wiring, Modal/Details inert, composer mention keyboard, control-edge tokens; residual QR countdown in `aria-live` (`whatsapp-panel.tsx:672`, `connections-panel.tsx:713`), radiogroups no roving arrows, touch targets <44, palette shortcut over modal, no runtime 320/360/390 pass; design review (`docs/WEB-DESIGN-REVIEW.md`, WIP) P1: square YORD tail corners, nested thread bubbles, floating 20px panes, dock missing on saved/rules/sources/settings, settings card wall | no a11y roles/announcements; iced has no a11y feature; keyboard shortcuts only | W partial / D gap | P1 | W: fix residual a11y + design P1; D: a11y layer; DOC merge reviews. W/D |
| Mobile-only / N/A features | camera/gallery picker, share intent, push/inline reply/avatars, quick unlock/biometrics/SecureStore, app icon/haptics/pinch, OTA/APK self-update, SMS gateway, Slack/Discord/IG/Snapchat WebView capture, experimental feed/Reels/Stories + GIF comments + experimental settings, address book | no equivalent (file input/blur; web in-app toast+sound; no comments/feed) | no equivalent (file input; no OS notifications; no comments/feed) | N/A / N/A | P2 | DOC: add missing explicit skip entries (settings Experimental, address book, push/OS actions, quick unlock, app icon/haptics/pinch, OTA/self-update, share intent/gallery, WebView captures, GIF comments) + mark user OK pending. DOC |

## 2. Today's mobile fixes parity (post-`63238ca9` / 0.9.4)

| Fix | Mobile ref | Web | Desktop | Status / Sev / fix |
|---|---|---|---|---|
| Notification-seed media, placeholder errors, friendly errors | `cf1ad401`, `7fdcd8f9`, `1733f686` | parity (`media.ts:173-235,344-430`, `message-store.ts:508-576`, `media-view.tsx:696`; `media.test.ts`) | partial: raw `detail` in unavailable card, Failed media never heals (`view.rs:6861`); seed N/A | W parity / D partial P2; sanitize copy + retry Failed (D) |
| Accepted-send `remote_id` lean UI / quiet outbox | `ea4516f6` | parity `7d3af735` (`outbox.ts`, `workspace.tsx`, `message-item.tsx:215,491`; tests) | parity `7d3af735` + `82adaba2` server (`outbox.rs`, `sync.rs`, `view.rs:1905,2013`; tests) | parity / parity — none |
| Compact bubble metrics (79%, 16px, pad 9/6/8, line 20) | `lib/variant.ts:104-120`, `bubble-meta.ts` (`ea4516f6`) | parity `globals.css:205-214` + `message-item.tsx:566,667,781`; `design-language.test.ts` guard | gap `view.rs:2243-2272` (7/12/12, radius 2, Fill); meta always stacked | W parity / D gap P2; port metrics/meta placement (D) |
| Photo placeholder layout + cache heal | `bubble-meta.ts`, `message-cache.ts:131-148`, `d0409a45` | parity layout `a2c721b8` + `needsCanonicalHeal`/`healStaleHead` (`message-store.ts:508-576`, `workspace.tsx:539`) | layout fixed `bffe8c1d` (`view.rs:6772-6797`); no cache heal/Failed retry; photo auto-download+progress mobile-only | W parity / D partial P2; Failed retry + record auto-download skip (D/DOC) |
| Quote/reply snapshots hydrated `Message.reply` | `1e74dd1b`, `lib/reply-quote.ts` | parity `74568b07` (`lib/reply-quote.ts`, `message-item.tsx:384-445`; 30+ tests) | parity `74568b07` (`reply_quote.rs`, `view.rs:1837-1856`, `models.rs:828`) except static quote ignores target tap/jump | W parity / D partial P2; add quote jump (D) |
| GIF comments | `169d6d38`, `feed/comments-sheet.tsx`, `lib/instagram-comments.ts` | N/A: no feed/comments surface | N/A: no feed/comments surface | N/A skip needs explicit entry + user OK (DOC) |
| Wookie names / contact aliases | `33f6ddce`, `0f435416`, `039bc4d0`; `lib/contact-names.ts`, `realtime.tsx:524-545` | gap: no `alias_ids`/`contact.updated`/name validation | gap: no alias resolver; uncommitted `core/src/sender.rs` pure rules only | W gap P1 / D in-progress P2; port resolver + event (W/D) |
| Poll Beeper card | `90fd4cd7`; `message-row.tsx:2336-2345` omits `directory` | parity `6b2484d1`/`85f4baba` (`poll-card.tsx`, `poll-votes-sheet.tsx`, `directory` wired) | gap: old card in committed tree (`view.rs:2359-2590`); uncommitted `polls.rs` + `view.rs`/`theme.rs` wiring in progress, tests unrun | W parity / D in-progress P1; wire directory (M), finish/verify desktop card (D) |
| WhatsApp `reconnecting` state | `1f76f666`, `lib/whatsapp-status.ts` | parity (`whatsapp-status.ts:44-46,402,447`, `whatsapp-panel.tsx:113,534`) | parity (`models.rs:1734-1768`, `view.rs:3526`, test) | parity / parity — none |
| Backup policy / Google-only backup / restore / offload | `f62b30fa`, `3ee3f40d`, `63238ca9` | parity `639aa025`/`6ebd6305` (Drive settings, offload, restore, server gate, force modal, tests) | gap: no Drive/backup UI/API/gate/restore/offload (`api.rs`, `view.rs:4552-4750`); docs skip lacks user OK | W parity / D gap P0; port or explicit skip + OK (D/DOC) |
| Auto-update parity (`80d62aea` → desktop `92b327de`) | OTA manifest 0.9.4 stale (missing `cf1ad401`), native 0.9.5 pending | web is deploy-only, no SW/update check; on-disk build stale (live `82adaba2`) | 0.2.6 tagged `bb3f59d8`, no GitHub release; auto-update + fixture tests present | ops in-progress P1; release runbook + web rebuild/deploy (release/DOC) |

## 3. `docs/CLIENT-PARITY.md` verification + exact updates for final docs agent

Current matrix is **stale** versus HEAD/working tree; header still says
`origin/beta=5f138815`, web 50 files/600 tests (now **61** `lib/*.test.ts` files,
re-run for count), desktop 0.2.5 (now 0.2.6 tag at `bb3f59d8`, no GitHub
release), and `DONE.md` has no 2026-12-31 web/desktop batch.

- **Header (lines 10-18):** remove "web/desktop poll card redesign not ported" →
  desktop only; web poll card is ported (`poll-card.tsx`, votes sheet, directory);
  keep desktop sender avatars, mobile accounts `OfflineBanner`, mobile poll
  `directory` unwired (still true).
- **Poll voters row (line 315):** change web to **Yes** (Beeper card, square
  multi/round single, voter stack, votes sheet, directory wired; composer keeps
  expiry); desktop **No** (old card; `polls.rs` rules uncommitted/in-progress);
  mobile `directory` prop still unwired. Remove old "web/desktop poll UI
  untouched" claim and §3 line 431 web claim.
- **Offline startup + local unlock (line 321):** web **No → Yes** (local offline
  unlock `providers.tsx:658-1050`, `/unlock`; encrypted chat/message cache
  `message-store.ts:214-462`, `storage.ts:166-271`, `workspace.tsx:350-441`;
  commits `4d81c1fe`, `76a3e95b`, `c6ddcf4d`); desktop stays **No** (P0) and add
  unsealed SQLite cache; mobile accounts `OfflineBanner` still gap.
- **Offline outbox (line 323):** web stuck-chat/reason banner is now implemented
  (`offline-banner.tsx:65-83`; remove "web reason text open" and stale TODO
  line 588); add accepted-send/quiet UI `7d3af735` web+desktop (`82adaba2`
  server); keep web caption-retry direct-API and desktop attach/linked-caption
  limit notes. 
- **Seen-by (line 330):** web **Partial → Yes** (`message-readers-sheet.tsx`,
  `message-item.tsx:260-267,550,882-887,1100`, `conversation.tsx:239-241`);
  desktop remains **Partial** (aggregate ticks only).
- **Link previews (line 341):** web **Yes** (full fetch/cache/proxy/privacy
  gating `lib/link-preview.ts`, `link-preview-card.tsx`, `message-item.tsx`;
  `34ea1b90`, `52440beb`); desktop **No/partial** (plain labels, no preview).
- **Contact names/Wookie (line 336):** web and desktop still lack `alias_ids`,
  `contact.updated`, placeholder/name validation (`contact-names.ts` mobile
  only); add web gap P1, desktop in-progress (uncommitted `sender.rs` rules only).
- **YORD appearance (line 349):** add web YORD restyle range
  `cc573a79..4cec3019` (incl. `52440beb`), PWA manifest `d244a402`, screenshot
  harness `150bd15f`; browser E2E still absent; reference `docs/WEB-DESIGN-REVIEW.md`.
- **Data saver (line 358):** still true on web/desktop: `media.auto_download`/
  `save_to_device` pending in `packages/contracts/src/index.ts:165-174`,
  no web/desktop `w=1280` variants; keep gap.
- **Backup rows (350-354):** web Yes; desktop **No** (Drive UI/restore/offload/
  forced gate skipped — must be explicit skip + user OK, not silently listed as
  "gap §3"); update `92b327de` desktop auto-update parity and 0.2.6 release state.
- **Reaction details (line 362):** still true both: web count-only chips/no people
  sheet/no searchable gallery (`reaction-picker.tsx:14-100`); desktop count-only.
- **Backlog §3 (lines 406-436):** remove web poll/seen-by/link-preview items;
  add web full-history search wiring, per-chat wallpaper, custom emoji editor,
  appearance reset, Gen Z prompt/curated set, data-saver enforcement, album
  wiring, private reply action, call/profile cards, CSS/dock/design P1s, i18n
  sweep, contact alias map, browser E2E; desktop add offline unlock/encrypted
  cache, poll card, seen-by, reaction sheet, link previews, local search folding,
  rules editor, settings parity, backup/Drive (or recorded skip), contact aliases,
  a11y; both add `w=1280`/size variants and cross-client QA.
- **Verification §4 (lines 614-882):** update counts after re-run (web 61 test
  files, desktop 0.2.6/HEAD, mobile 238 files; current live/on-disk build state
  from `docs/RELEASE-READINESS-20261231.md`); docs currently cite 50/600.
- **Skipped-platform log §2 (lines 367-404) + `TODO.md:1361-1390`:** missing
  explicit entries for experimental **settings** section, device address-book
  contacts, OS push/inline reply/avatars, quick unlock/biometrics/SecureStore,
  alternate app icon/haptics/pinch, OTA/APK self-update, share intent/gallery
  picker, IG/Snapchat/Slack/Discord WebView capture, GIF comments; mark **user OK
  pending** everywhere (no user acknowledgment is recorded).
- **`TODO.md` / `DONE.md`:** prepend 2026-12-31 web batch (`150bd15f..4cec3019`
  + `52440beb`), desktop 0.2.6/`92b327de`/`bffe8c1d`, accepted-sends `7d3af735`;
  remove web poll/seen-by/old reason gaps; keep desktop poll/avatars/offline/
  backup, mobile OfflineBanner/directory; update test counts; add skip entries.
- **Other web docs:** mark `docs/WEB-PARITY-AUDIT.md` superseded (snapshot
  `5c53ad3e..cf1ad401`; several P0/P1 now landed; C1 remains open); update
  `docs/WEB-A11Y-AUDIT.md` statuses for `4cec3019` fixed vs residual; merge
  `docs/WEB-DESIGN-REVIEW.md` (`c3f746da`) and keep design residuals.

## 4. Remaining priorities / gap counts

- **Counts (rows in §1; §2 repeats fixes, no new gaps):** Web **15** code
  gaps/partials **+ 1 release/deploy in progress**; Desktop **24** (incl. 2 P0)
  **+ 0.2.6 GitHub release pending**; Mobile **2 code** (accounts `OfflineBanner`,
  poll `directory`) **+ stale 0.9.4 OTA manifest**; docs/skip cleanup separate.
- **P0:** Web in-chat full-history search wiring; Desktop offline
  startup/local-unlock/encrypted cache; Desktop Drive backup/restore/offload/
  forced server-backup gate (or explicit recorded skip + user OK). Web P1
  privacy: link previews not disabled on muted/archived/snoozed chats.
- **Top P1:** Desktop poll Beeper card, details/group admin/media/links/wallpaper,
  seen-by readers, link previews, rules editor, settings parity, call/profile
  cards, Wookie aliases, a11y; Web private reply, reaction people/gallery,
  per-chat wallpaper, data saver, custom emoji editor/appearance reset, i18n,
  Wookie aliases, design/a11y residuals; Mobile accounts `OfflineBanner`, poll
  `directory`; release: republish OTA with `cf1ad401`, build APK 0.9.5, desktop
  release 0.2.6, web rebuild/deploy.
- **Validation not re-run here:** web/desktop/mobile full suites and browser
  runtime pass (no Playwright); real device/WA/Drive live QA remain open.
