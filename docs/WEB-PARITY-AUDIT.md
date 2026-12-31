# Web ↔ mobile feature/UX parity audit

> **Resolution note (2026-12-31, historical snapshot):** this snapshot
> (`5c53ad3e..cf1ad401`) is superseded by `docs/WEB-PARITY-REAUDIT.md` and the
> 2026-12-31 batch (`cc573a79..64c0375b` + mobile/desktop commits). Landed after
> this audit: web/desktop Beeper poll card + directory, mobile accounts
> `OfflineBanner` + poll `directory` (`4c165763`), web/desktop offline unlock +
> encrypted cache, desktop backup gate/offline cache/auto-update, web seen-by
> readers, web link previews/gating, web private reply and full-history search
> wiring, YORD restyle + i18n + security/cache F1/F2/G. Current remaining gaps
> and explicit skips (user OK pending) are tracked in `docs/CLIENT-PARITY.md`
> §2–§3 and `TODO.md`.

Date: 2026-12-30 · branch `beta` · audit snapshot: `5c53ad3e` through
`cf1ad401` (web restyle commits landing in parallel). Read-only audit for
restyle/parity agents. Visual/CSS
findings are owned by the separate visual audit; this document covers routes,
screens, capabilities, interaction patterns and user-facing states.

Severity: **P0** = breaks core parity / privacy / trust; **P1** = user-visible
missing capability or degraded flow; **P2** = design/IA polish or small gap.
Type: **F** = functionality missing/partial; **D** = design/interaction only;
**N/A** = platform-native, must be explicitly skipped and recorded.

Line references are from the working tree at audit time; parallel restyle
edits under `apps/web/**` can shift them (web line numbers were rechecked
after the `5c53ad3e..cf1ad401` restyle commits where cited). `docs/CLIENT-PARITY.md` currently
confirms several of these as open mandatory-parity gaps (poll card redesign,
mobile accounts `OfflineBanner`, `directory` prop, reaction/seen-by details).

---

## 1. Top priorities

1. **Offline mode on web** — offline startup works with a cached session, but
   web cannot unlock offline and has no persisted chat/message cache (only the
   outbox). Mobile has both.
2. **Poll card parity** — port mobile Beeper-like poll card (square multi /
   round single, voter avatars + votes sheet, `directory` lookup) and keep
   web's arbitrary expiry picker.
3. **Conversation details parity** — members, media, group admin, leave
   group, contact/call, labels editing, star/mark-read, per-chat wallpaper.
4. **Chat/message capability gaps** — seen-by readers, link previews, full
   in-chat history search, private reply, reaction people/gallery, call log +
   call action, media lightbox/zoom/share.
5. **WhatsApp pairing** — web is QR-only; add mobile's phone-number pairing
   code flow (API/WS support already exists server-side).
6. **Gen Z mode is a silent no-op on web** — the toggle saves a preference but
   no web code reads it (no Gen Z reaction palette, single-emoji memes or
   first-login prompt).
7. **Settings parity** — Chats/sync section, general Feedback, Automations
   hub, Appearance reset, custom-emoji editor, data-saver prefs enforcement,
   searchable grouped index; keep web-only Instance/Language/Legal/sound.
8. **Inbox parity** — starred filter, row action sheet, mark-all-read,
   muted-chat preview privacy, clip pal entry, full search chat hits.
9. **Localization** — replace hardcoded English in web chat/details/rules/
   saved/scheduled/thread/dialogs with the existing i18n keys.

---

## Verification

An independent read-only spot-check verified the offline, poll, chat capability,
Gen Z, WhatsApp pairing, settings, accounts-banner and web-only claims against
the code; its corrections (API.md pairing lines, contact-directory line,
settings section count, toast wording, mobile filter wording, duplicate
notification-sound preference row, advertised `private_reply` capability) are
incorporated above. Visual/CSS parity remains in `docs/WEB-DESIGN-AUDIT.md`.

---

## 2. Route / screen map

| Mobile screen | Mobile ref | Web equivalent | State |
|---|---|---|---|
| Inbox / chat list | `apps/mobile/app/(app)/index.tsx:151-1220` | `apps/web/app/app/page.tsx:6-12` → `components/workspace.tsx` + `components/chat-list.tsx:190-599` | Partial (gaps §3) |
| Chat | `apps/mobile/app/(app)/chat/[id].tsx:425-4566` | `apps/web/components/workspace.tsx:2627-2678` + `components/conversation.tsx:93-818` | Partial (gaps §4) |
| Search | `apps/mobile/app/(app)/search.tsx:158-392` | `apps/web/components/command-palette.tsx:132-537` (⌘K only) | Partial (web has filters/recent; ignores chat hits) |
| New chat | `apps/mobile/app/(app)/new-chat.tsx:389-910` | `apps/web/components/new-chat-dialog.tsx:296-600` | Parity except device contacts |
| Accounts / sources | `apps/mobile/app/(app)/accounts.tsx:150-2179`, `connect.tsx:80-880` | `apps/web/app/app/sources/page.tsx:13-52`, `components/connections-panel.tsx:80-1460`, `whatsapp-panel.tsx:63-363` | Partial (WA phone pairing, native login sheets, mobile OfflineBanner gap) |
| Rules | `apps/mobile/app/(app)/rules.tsx:314-1014` | `apps/web/app/app/rules/page.tsx:264-1000` | Parity (web English-only) |
| Saved | `apps/mobile/app/(app)/saved.tsx:32-220` | `apps/web/app/app/saved/page.tsx:35-227` | Parity (web English-only) |
| Scheduled | `apps/mobile/app/(app)/scheduled.tsx:38-248` | `apps/web/components/scheduled-panel.tsx:36-367` (panel tab) | Partial (no route) |
| Reminders | `apps/mobile/app/(app)/reminders.tsx:20-204` | `apps/web/components/scheduled-panel.tsx:282-367` (panel tab) + `details-drawer.tsx:473-539` | Partial (no route) |
| clip pal (assistant) | `apps/mobile/app/(app)/assistant.tsx:25-87`, `components/app-dock.tsx:200-228`, `lib/assistant.ts` | none | Missing (web has no entry or `api.openAssistantChat`) |
| Settings | `apps/mobile/app/(app)/settings.tsx:58-246`, `settings/[section].tsx:34-95` | `apps/web/app/app/settings/page.tsx:40-285` | Partial (single page, missing sections — §5) |
| Auth: login/register/unlock | `apps/mobile/app/(auth)/login.tsx`, `register.tsx`, `unlock.tsx` | `apps/web/app/login/page.tsx`, `register/page.tsx`, `unlock/page.tsx` | Partial (no quick/offline unlock — §7) |
| Welcome / onboarding design picker | `apps/mobile/app/(auth)/welcome.tsx:43-140`, `lib/onboarding.ts`, `components/gen-z-prompt.tsx:22-95` | none (`apps/web` has no `/welcome`) | Missing (D, plus Gen Z prompt F) |
| Setup | `apps/mobile/app/setup.tsx:33-212` (server URL + health) | `apps/web/app/setup/page.tsx:20-386` (first-run instance + owner) | Different semantics; keep both |
| Camera | `apps/mobile/app/(app)/camera.tsx:1-1712` | none (file input) | N/A |
| Picker (gallery) | `apps/mobile/app/(app)/picker.tsx:1-160` | none (file input) | N/A |
| Share intent | `apps/mobile/app/share.tsx:65-404` | none (no Web Share Target) | N/A |
| SMS setup/new | `apps/mobile/app/(app)/sms-setup.tsx`, `sms-new.tsx` | none (gateway phone-only; web sends text SMS via composer/new-chat) | N/A |
| Experimental feed / IG / TikTok chats | `apps/mobile/app/(app)/experimental/*.tsx` | none | N/A (documented mobile-only; settings skip not recorded) |

---

## 3. Inbox / chat list / search / new chat gaps

| ID | Feature | Mobile ref | Web current state | Sev | Type |
|---|---|---|---|---|---|
| I1 | Starred filter | `apps/mobile/app/(app)/index.tsx:91-99,687-720,838-852` | `apps/web/components/chat-list.tsx:33-41,259-282` only all/unread/snoozed/archived (starred only inside palette search) | P1 | F |
| I2 | Per-row action sheet (open, pin, notifications, snooze, scheduled, reminders, leave group) | `apps/mobile/app/(app)/index.tsx:1004-1169` | `apps/web/components/chat-list.tsx:522-583` only notification menu + unsnooze; pin/archive/snooze only in details drawer | P1 | F/D |
| I3 | Mark all as read (with confirmation) | `apps/mobile/app/(app)/index.tsx:542-573,899` | none in web (no `api.markAllRead` usage) | P1 | F |
| I4 | Muted-chat row privacy + draft/label/pin/star affordances | `apps/mobile/components/chat-row.tsx:37-40,80-133,236-333` hides preview/unread for muted chats, shows "Muted", draft prefix, labels/pin/star | `apps/web/components/chat-list.tsx:479-518` still shows raw preview + unread count for muted rows; no draft/labels/pin/star row display | P1 | F/D |
| I5 | Leave group from inbox | `apps/mobile/app/(app)/index.tsx:1138-1164`, `lib/leave-group.ts` | none (`apps/web/components/details-drawer.tsx`/`conversation.tsx` have no leave action; `api.ts` lacks `leaveGroup`) | P1 | F |
| I6 | Account/source filtering controls on mobile inbox | `apps/mobile/components/source-rail.tsx:49-117` is **dead code** (never imported); mobile inbox has all/unread/starred/archived/snoozed chips (`index.tsx:687-720`) but no account/source filter controls | `apps/web/components/chat-list.tsx:283-342` has account `<select>` + source chips | P2 | F (mobile behind; preserve web) |
| I7 | Search: server chat hits + paging + index/scanned meta | `apps/mobile/app/(app)/search.tsx:201-231,322-375`, `lib/search-controller.ts:3-11` | `apps/web/components/command-palette.tsx:255-267` renders only `results.messages`; server `results.chats` ignored; has recent searches + source/kind/starred filters (web-only) | P1 | F |
| I8 | Dedicated search screen (mobile UX) vs command palette | `apps/mobile/app/(app)/search.tsx:280-392` | `apps/web/components/command-palette.tsx:132-537` overlay; web has more filters, mobile has chat hits/paging | P2 | D |
| I9 | Chat previews: group sender prefix / You prefix / receipt glyph | `apps/mobile/components/chat-row.tsx:108-150,286-315`, `lib/chat-preview.ts` | `apps/web/components/chat-list.tsx:513-518` uses generic `chatPreview` only | P2 | D |
| I10 | Device address-book contacts merged into new chat (SMS rows) | `apps/mobile/app/(app)/new-chat.tsx:482-526`, `lib/new-chat.ts:291-388` | `apps/web/components/new-chat-dialog.tsx:108,400-597` directory + SMS/local quick actions only | P2 | N/A (browser cannot read contacts; record skip) |
| I11 | Mention suggestions from device contacts | `apps/mobile/components/composer.tsx:741-803,851` | `apps/web/components/composer.tsx:285-337` participants only | P2 | N/A/partial |
| I12 | Inbox connection notices (WA reconnecting/pairing/error + account error with action) | `apps/mobile/app/(app)/index.tsx:723-767` | State lives in `status-spine.tsx`/`status-sheet` and `/app/sources`; no inbox banner | P2 | D |
| I13 | FAB speed dial (clip pal, new chat, connect source, mark all read, reels) | `apps/mobile/app/(app)/index.tsx:870-923`, `components/fab-menu.tsx:50-154` | Web has "+ New chat" button (`chat-list.tsx:249-256`) and status/spine actions; no FAB | P2 | D (clip pal itself is I14/P1 F) |
| I14 | clip pal entry | `apps/mobile/app/(app)/assistant.tsx:25-87`, `app-dock.tsx:200-228`, `index.tsx:870-880`, `lib/assistant.ts`, `api.ts:869-875` | No web route/link/API helper (`POST /assistant/chat` not in web `lib/api.ts`) | P1 | F |
| I15 | Inbox offline empty state ("Continue offline", cached copy) | `apps/mobile/app/(app)/index.tsx:770-827`, `lib/offline.ts:200-210` | Web shows unreachable/loading state from API; no cached inbox (see W1) | P1 | F |
| I16 | Tab swipe between Messages/Account/Settings/Feed | `apps/mobile/components/tab-swipe.tsx`, `lib/app-dock.ts:9-30` | Web uses status spine + mobile bar + new `shell-dock.tsx` (restyle in progress) | P2 | D |

---

## 4. Conversation / chat screen gaps

| ID | Feature | Mobile ref | Web current state | Sev | Type |
|---|---|---|---|---|---|
| C1 | In-chat full-history search | `apps/mobile/app/(app)/chat/[id].tsx:1048-1105,4016-4046` (debounced server `api.search({chat_id})`, merges local) | `apps/web/components/conversation.tsx:264-278,554-656` filters loaded messages only; UI says "Search loaded messages" | P0 | F |
| C2 | Details: Members tab + member list/roles + member sheet + add/remove | `apps/mobile/components/details-sheet.tsx:68,322-330,560-702`, `components/member-sheet.tsx` | `apps/web/components/details-drawer.tsx:245-657` has no members/media tabs; `conversation.tsx:144-198` fetches participants only for composer mentions; no member sheet | P0 | F |
| C3 | Details: Media tab (7 filter kinds, jump to message) | `apps/mobile/components/details-sheet.tsx:704-709`, `components/chat-media-tab.tsx:4-6` | no media tab/component in web details | P0 | F |
| C4 | Details: group admin (subject, description, announcement, locked, approve-new, add/remove member, leave) | `apps/mobile/components/details-sheet.tsx:210-250,371-491,713-800`, `lib/api.ts:1312-1378` | `apps/web/lib/api.ts` has no `/chats/{id}/group*` or `/leave`; no UI | P0 | F |
| C5 | Details: chat star/unstar, mark read, labels editing | `apps/mobile/components/details-sheet.tsx:941-1027` | `apps/web/components/details-drawer.tsx:331-337` labels read-only; no star/unstar/mark-read action | P1 | F |
| C6 | Details: per-chat wallpaper pick/clear | `apps/mobile/components/details-sheet.tsx:1029-1062`, `components/chat-wallpaper.tsx:65-67`, `lib/appearance-extras.ts` | Web only global wallpaper: `components/appearance-picker.tsx:601-665`, `appearance-provider.tsx:242-246`; `lib/appearance-choices.ts:273-278` `wallpaperFor(chatId)` unused | P1 | F |
| C7 | Details: contact info + WhatsApp call + copy phone | `apps/mobile/components/details-sheet.tsx:817-835`, `components/contact-profile-sheet.tsx:45-197`, `lib/whatsapp-call.ts` | `apps/web/components/details-drawer.tsx:278-335` shows account/source only; no call/copy/profile | P1 | F |
| C8 | Seen-by / who-read list (group read receipts, tappable "Seen by" + readers sheet) | `apps/mobile/components/message-row.tsx:1688-1700,1791-1800,2469-2480`, `components/seen-by-sheet.tsx:19-93`, `lib/seen-by.ts`, `app/(app)/chat/[id].tsx:1208-1214,4299-4305` | `apps/web/components/message-item.tsx:509-560` shows status/ticks only; no sheet/names | P0 | F |
| C9 | Link previews (OG/title/favicon cards, Instagram reel preview, bare-domain/IDN linkify) | `apps/mobile/components/message-row.tsx:160-162,1210-1219,2321-2332`, `components/link-preview-card.tsx`, `lib/link-preview*.ts`; server endpoints `docs/API.md:583-584` | `apps/web/components/message-item.tsx:402-432` plain linkify only; no link-preview lib/component/API call | P0 | F |
| C10 | Reaction details (who reacted, per emoji) + full emoji gallery search (~900) + double-tap heart burst | `apps/mobile/components/reactions-sheet.tsx:19-100`, `components/reaction-gallery.tsx:120-340`, `components/message-actions-sheet.tsx:512-560`, `components/message-row.tsx:759-940,1044-1055`, `components/reaction-burst.tsx`, `app/(app)/_layout.tsx:182` | `apps/web/components/reaction-picker.tsx:14,21-119` only 7 defaults + custom max 14, no search/gallery; `message-item.tsx:436-493` count-only chips with title, no people sheet/burst | P1 | F/D |
| C11 | Private reply (group message → direct chat with quoted draft) | `apps/mobile/components/message-actions-sheet.tsx:282-285,594-608`, `app/(app)/chat/[id].tsx:1684-1727`, `lib/private-reply.ts`, `api.ts:861-865` (`POST /chats/direct/from-message`) | `apps/web/components/message-item.tsx:626-799` action menu has no private reply; web `lib/api.ts` lacks `openDirectChatFromMessage` even though `lib/capabilities.ts:32-53,76` advertises `private_reply` for WhatsApp (stale capability surface) | P1 | F |
| C12 | Call-log message cards (missed/declined/started/ended/video) + header call button | `apps/mobile/components/message-row.tsx:49-52,359-397,1621-1627`, `lib/call-message.ts`, `chat/[id].tsx:1032-1046,3983-3989` | `apps/web/components/message-item.tsx:153-164` no call renderer; no `lib/call-message`; no header call button | P1 | F |
| C13 | Contact profile from group sender avatar/name | `apps/mobile/components/message-row.tsx:238-239`, `app/(app)/chat/[id].tsx:3558,3670,4314-4322`, `components/contact-profile-sheet.tsx` | `apps/web/components/conversation.tsx:698-711` sender avatar/name static; `Avatar` opens photo only | P1 | F |
| C14 | Media viewer: fullscreen modal, pinch/double-tap zoom, swipe gallery queue, video controls, save-to-photos/share, blurred view-once poster | `apps/mobile/components/media-view.tsx:114-116,635-738,1058-1075,1712-1713,1798,1917-1990,2355-2594` | `apps/web/components/media-view.tsx:463-535` inline `<img>/<video>/<audio>` only; `:433-447` document download; `:320-370` functional Open once/Reveal cards | P0 | F/D |
| C15 | Media auto-download policy + data saver (`media.auto_download`, `media.save_to_device`, 512px/1280 preview variants, auto-save) | `apps/mobile/components/media-view.tsx:45-60,852,1388-1401,1608-1612`, `lib/data-saver.ts:121-230`, `lib/use-auto-download.ts:173-188` | `apps/web/components/media-view.tsx:146-172` auto-loads every media unconditionally; no data-saver/variant wiring; prefs disabled on web (see S6) | P1 | F |
| C16 | Multi-photo albums (consecutive photos folded into one grid row, per-album message actions) | `apps/mobile/lib/conversation.ts:224-250`, `components/message-row.tsx:2643-2750`, `app/(app)/chat/[id].tsx:3537-3545` | `apps/web/components/conversation.tsx:720-778` renders each message individually; no album folding (Instagram media+caption pairing exists in `lib/media-group.ts`) | P1 | F/D |
| C17 | Jump-to-latest pill when scrolled up | `apps/mobile/app/(app)/chat/[id].tsx:4216-4240` | `apps/web/components/conversation.tsx:288-313` auto-scroll on send/near-bottom only | P2 | D |
| C18 | Header: group member count, pulsing typing dots, presence subtitle | `apps/mobile/app/(app)/chat/[id].tsx:798-835,3957-3979`, `components/typing-dots.tsx` | `apps/web/components/conversation.tsx:397-452` shows source/account + "online" text; typing inline text only | P2 | D |
| C19 | Message entrance animation, sender colour identity, haptics, reaction chip pop, flying like | `apps/mobile/components/message-row.tsx:130-138,359-456,545-558,759-940`, `lib/sender-color.ts`, `lib/haptics.ts`, `components/flying-like-overlay.tsx` | Web has almost no motion (`apps/web/components/**` grep: only spinners/progress/animate-pulse); no sender colours | P2 | D |
| C20 | Export loaded conversation as plaintext text via OS Share (clipboard fallback) | `apps/mobile/app/(app)/chat/[id].tsx:3483-3508` | `apps/web/components/workspace.tsx:2238-2278` JSON download (richer structured; keep) + no Web Share/copy text | P2 | D |
| C21 | Poll card Beeper-like redesign: square multi / round single, voter avatars + votes sheet, directory lookup, ballot rollback | `apps/mobile/components/poll-card.tsx:47,72-93,101-148,168-264,324-380`, `components/poll-composer.tsx:196-269`, `app/(app)/chat/[id].tsx:766-768,3638` | `apps/web/components/poll-card.tsx:29-40,77-108,191-341` checkbox/radio + inline names only, no votes sheet/avatar stack/`directory`; `poll-composer.tsx:223-271` has arbitrary datetime expiry (keep, richer) | P0 | F/D |
| C22 | Composer: mobile-style attachment tiles (camera/gallery/existing photos/file/audio) + staged preview strip/progress + clipboard image paste | `apps/mobile/components/composer.tsx:298-335,1161-1221,1228-1299,1751-1899`, `components/queued-attachment.tsx`, `components/media-picker.tsx` | `apps/web/components/composer.tsx:886-951` single file input + attach/voice/sticker/poll buttons; no camera/gallery tiles (N/A native camera, but gallery/file UI differs); no clipboard image paste path | P1 | F/D |
| C23 | View-once composer toggle + blurred unopened preview, kept-copy gating | `apps/mobile/components/composer.tsx:2238-2250`, `components/media-view.tsx:291-307,2270-2295` | `apps/web/components/composer.tsx:737` toggle present; `media-view.tsx:320-370` functional cards, inline not blurred/lightbox | P2 | D |
| C24 | Mobile poll card `directory` prop not wired in message-row (known mobile bug) | `apps/mobile/components/message-row.tsx:2336-2347` passes `chatId` but no `directory`; `chat/[id].tsx:779-780` builds contact directory | n/a (mobile fix; wire once poll card parity lands) | P2 | F |
| C25 | Web thread panel is richer than mobile (full composer/MessageItem vs mobile text-only ThreadSheet) | `apps/mobile/components/thread-sheet.tsx:15-35,92-151` | `apps/web/components/thread-panel.tsx:173-229` full composer + message items | P2 | reverse gap (preserve web, consider mobile upgrade) |
| C26 | Mobile lacks archive action and details snooze (web has both) | `apps/mobile/components/details-sheet.tsx` no archive; snooze in inbox sheet `index.tsx:1085-1111` | `apps/web/components/details-drawer.tsx:353-438` pin/archive/snooze/export | P2 | reverse gap (record) |

---

## 5. Settings gaps

| ID | Feature | Mobile ref | Web current state | Sev | Type |
|---|---|---|---|---|---|
| S1 | Gen Z mode behavior | `apps/mobile/components/settings/appearance-options.tsx:138-161`, `emoji-section.tsx:113-115`, `lib/gen-z.ts:89-134`, `gen-z-mode.ts`, `reaction-emoji.ts:83-101` | Toggle rendered via `apps/web/components/preferences-panel.tsx:271-432` (key not pending in `packages/contracts/src/index.ts:165-174`), but nothing in `apps/web` consumes `messaging.gen_z_mode` (`lib/preferences.ts:66` only lists the key in `PREFERENCE_GROUPS`) — silent no-op | P0 | F |
| S2 | Gen Z single-emoji meme treatment + first-login Gen-Z prompt | `apps/mobile/components/settings/emoji-section.tsx:30-57`, `components/gen-z-prompt.tsx:22-95`, `components/message-row.tsx:1336-1342,2245-2247`, `lib/gen-z.ts:126` | no web state/component/memes/prompt | P1 | F/D |
| S3 | Custom emoji palette editor (catalog grid, search, quick row, picker group, limits, delete confirm) | `apps/mobile/components/settings/emoji-section.tsx:60-102`, `emoji-palette-editor.tsx:193-620`, `lib/custom-emoji-palette-store.ts` | `apps/web/components/preferences-panel.tsx:50-130,282-311` raw space/comma text inputs + Save only (functional persistence, weak UX) | P1 | F/D |
| S4 | Appearance reset to defaults (YORD/graphite/system/no wallpaper/no GenZ/custom palette, confirm) | `apps/mobile/components/settings/appearance-section.tsx:99-130,242-251` | no web reset (`components/appearance-picker.tsx` has only house-palette unset `:236-248` + custom cancel `:486-500`; provider has no reset) | P1 | F |
| S5 | Design picker onboarding + replay from Appearance | `apps/mobile/app/(auth)/welcome.tsx:43-140`, `components/settings/appearance-section.tsx:227-241`, `lib/onboarding.ts` | no `/welcome`, no picker/replay; web setup is server setup (`apps/web/app/setup/page.tsx`) | P2 | D |
| S6 | Media/data-saver preferences active on mobile, locked on web | `apps/mobile/lib/preferences.ts:118-124` exempts `media.auto_download`/`media.save_to_device`; enforced `lib/use-auto-download.ts:173-188` | Both keys still in `PREFERENCE_PENDING` (`packages/contracts/src/index.ts:165-174`); `apps/web/components/preferences-panel.tsx:324-350` renders them disabled with "0.5.0"; no enforcement | P1 | F |
| S7 | Chats section (WA link, account count, Sync now, last-sync timestamp, account errors) | `apps/mobile/components/settings/chats-section.tsx:31-86`, `lib/settings-sections.ts:65-70` | `apps/web/app/app/settings/page.tsx:223-236` only Sources link + compact `ConnectionsPanel`; no sync-now/last-sync/errors in settings | P1 | F |
| S8 | Automation hub linking Rules/Saved/Scheduled/Reminders | `apps/mobile/components/settings/automation-section.tsx:13-30`, `lib/settings-sections.ts:89-94` | No settings section; `/app/rules` + `/app/saved` via spine; scheduled/reminders panel only (`workspace.tsx:2750`) | P2 | D/F |
| S9 | General Feedback section (message, app/platform context, mailto, copy fallback, errors) | `apps/mobile/components/settings/feedback-section.tsx:116-195`, `lib/feedback-mailto.ts` | Only `TranslationFeedback` in Language (`settings/page.tsx:187`, `components/translation-feedback.tsx:25`) and auth shell; no general feedback flow | P1 | F |
| S10 | Experimental section + feed settings/routes | `apps/mobile/components/settings/experimental-section.tsx:179-493`, `lib/device-prefs.ts`, `lib/tiktok-feed.ts` | Nothing in web; feed/Reels/TikTok routes documented mobile-only (`docs/CLIENT-PARITY.md:356-357`) but settings-level skip not recorded | P2 | N/A (needs explicit recorded skip + user OK) |
| S11 | Device/About: language, server/setup link, version/build, diagnostics; native haptics/app icon/pinch/OTA | `apps/mobile/components/settings/device-section.tsx:499-708`, `lib/settings-sections.ts:238-245` | Language only (`settings/page.tsx:175-192`); system prefs in PreferencesPanel; no About/version/server link/diagnostics; `/setup` unlinked | P2 | D/F (native parts N/A) |
| S12 | Settings index: grouped searchable list with live current-value rows + per-section screens | `apps/mobile/app/(app)/settings.tsx:128-244`, `settings/[section].tsx:34-95`, `lib/settings-sections.ts:43-120`, `lib/settings-search.ts` | Single scrolling page of 12 top-level sections (`settings/page.tsx:47-262`), no search/index/summary values (anchors exist; keep them) | P2 | D |
| S13 | Notifications dedicated section/summary value | `apps/mobile/components/settings/notifications-section.tsx:24-46`, `lib/settings-sections.ts:77-82,201-208` | Notifications fieldset inside PreferencesPanel (`preferences-panel.tsx:271-432`); sound toggle separate (`notification-sound-toggle.tsx:25-118`, `settings/page.tsx:121-132`) | P2 | D |
| S14 | Quick unlock preferences (auto unlock, quick PIN, biometric/device) | `apps/mobile/components/settings/account-section.tsx:242-364`, `lib/quick-unlock.ts` | none in web; browser has no device keystore/biometrics (`app/unlock/page.tsx`) | P2 | N/A (record skip) |
| S15 | Owner-only Instance settings | absent on mobile | `apps/web/components/instance-settings.tsx:21-243`, mounted `settings/page.tsx:134`; `api.updateInstance` | P2 | reverse gap (preserve web; mobile behind) |
| S16 | Account metadata + legal links + storage explainers + vault section + UnsentWarning logout | partial on mobile | `settings/page.tsx:57-93,136-155,194-221,238-246,267-283` | P2 | web-only pieces to preserve |
| S17 | Web notification sound toggle with preview works; mobile shows sound/vibration preference pending | `apps/mobile/lib/preferences.ts:72` + contracts pending `notifications.sound/vibration`; mobile push uses default system channel (`lib/push.ts:97-108`) | `apps/web/components/notification-sound-toggle.tsx:25-118`, `lib/notification-sound.ts:72`, `workspace.tsx:2389-2398`; note PreferencesPanel also renders `notifications.sound` pending-disabled from `PREFERENCE_PENDING` — conflicting with the working toggle | P2 | reverse gap (preserve web; fix duplicate row) |
| S18 | Secret/password+PIN, display name, language, Drive backup/restore/offload/media/privacy, server backup gate, export JSON, logout, per-chat notification level | parity confirmed (`secret-settings` vs `account-section`, `drive-*` vs `mobile settings/drive-*`, `server-backup-*` vs `backup-section`) | web export has extra `includeMedia` toggle (`export-backup.tsx:27,85-99`), mobile lacks it — preserve web/consider mobile parity | — | parity |

---

## 6. Sources / connections / accounts gaps

| ID | Feature | Mobile ref | Web current state | Sev | Type |
|---|---|---|---|---|---|
| R1 | WhatsApp phone-number pairing code as primary flow (country picker, auto-copy code, code notification, "Open WhatsApp", auto-refresh before expiry, failure copy, abandon on leave) | `apps/mobile/app/(app)/connect.tsx:80-880` (phone flow `564-637,716-774`; QR `662-714`; country `779-818`; unlink `412-438`), `lib/pairing.ts`, `lib/pairing-notice.ts`, `lib/pairing-deeplink.ts`, `lib/phone.ts` | `apps/web/components/whatsapp-panel.tsx:254-325` QR-only; `apps/web/lib/api.ts:1688-1690` `startWhatsApp()` sends no body; `realtime-provider.tsx` has no `whatsapp.pairing_code` handler; server endpoint/WS exist (`docs/API.md:672,679,838,1260-1270,1706`) | P0 | F |
| R2 | Guided in-app browser login capture for Instagram / Snapchat / Slack / Discord (WebView cookie/token harvest) | `apps/mobile/components/instagram-login-sheet.tsx`, `snapchat-login-sheet.tsx`, `slack-login-sheet.tsx`, `discord-login-sheet.tsx`, `captcha-sheet.tsx`, `lib/captcha.ts`; `accounts.tsx:616-1064` | `apps/web/components/connections-panel.tsx:1169-1264` credential forms + pasted cookies/tokens + Discord QR (`864-980`, Snapchat cookies `998-1067`) | P1 | N/A for WebView capture (documented skip `docs/CLIENT-PARITY.md:324-325,376-377`); web keeps manual forms |
| R3 | SMS gateway pairing/import/new SMS (native Android) | `apps/mobile/app/(app)/sms-setup.tsx:41-375`, `sms-new.tsx`, `lib/sms-native.ts`, `modules/sms` | `apps/web/components/connections-panel.tsx:238-271` explains phone-only; web can view/send text-only SMS through composer/new-chat | P2 | N/A (documented) |
| R4 | Full source login coverage (WA/IG/Snapchat/Slack/Discord/Telegram/Matrix/Facebook/SMS) | `apps/mobile/app/(app)/accounts.tsx:150-2179`, `components/add-apps.tsx:45-328`, `lib/sources.ts` | `apps/web/lib/sources.ts:19-390`, `connections-panel.tsx:514-1264`; add/rename/delete/start/logout, capability list, source list fallback | parity | — |
| R5 | Accounts screen offline banner (mobile is behind web) | `apps/mobile/app/(app)/accounts.tsx` imports no `OfflineBanner`; component `components/offline-banner.tsx:27-147`; banner only on `index.tsx:679` + `chat/[id].tsx:4003` | `/app/sources` inside `ControlRoom` gets offline/outbox banner (`control-room.tsx:145-194`) | P1 (mobile fix) | F (mobile behind; preserve web) |
| R6 | Accounts screen organization (WhatsApp section, add-apps launcher, per-account cards, sign-in-again flows, account sync) | `apps/mobile/app/(app)/accounts.tsx:1780-2085` | `apps/web/app/app/sources/page.tsx:13-52`, `connections-panel.tsx:154-300` source sections + add buttons + account rows | P2 | D |
| R7 | Web queue banner names stuck chat/reason | `apps/mobile/components/offline-banner.tsx:96-105` names reason + chat | `apps/web/components/control-room.tsx:145-194` counts/retry only; `TODO.md:93-94` notes reason not yet on web | P2 | D |

---

## 7. Auth / unlock / offline / notifications gaps

| ID | Feature | Mobile ref | Web current state | Sev | Type |
|---|---|---|---|---|---|
| W1 | Offline startup + local offline unlock | `apps/mobile/lib/auth.tsx:624-625,847-851,1150-1153`, `app/(auth)/unlock.tsx:290-292`, `app/index.tsx:42-92`, `lib/offline.ts:94-126` | `apps/web/components/providers.tsx:505-529` restores cached session offline, but `unlock` requires `api.unlock` (`providers.tsx:724-777`, `lib/api.ts:687`) → offline unlock fails; no offline unlock notice/controls (`app/unlock/page.tsx:29-139`) | P0 | F |
| W2 | Offline persisted chat/message cache | `apps/mobile/lib/query.ts:2-21,65-135`, `lib/message-cache.ts`, `lib/cache-persist.ts`, `lib/cache-sanitize.ts` | No persisted query/message cache in web; `workspace.tsx:343-467` loads chats/sync from API. Web persists session/vault, prefs, appearance, recent searches and outbox (localStorage/IndexedDB `lib/outbox-store.ts`), but not chats/messages | P0 | F |
| W3 | Offline banner in chat + inbox with queued/locked counts + Send now + reason | `apps/mobile/components/offline-banner.tsx:27-147`, `index.tsx:679`, `chat/[id].tsx:4003`, `lib/offline.ts:160-206` | Global `ControlRoom` banner (`control-room.tsx:120-194`) with counts/paused/unlock/Send now (no reason/chat name R7); no in-chat banner but global covers | P1 | F/D |
| W4 | Quick unlock (quick PIN / biometrics / device unlock) | `apps/mobile/app/(auth)/unlock.tsx:25-313`, `lib/quick-unlock.ts`, `components/settings/account-section.tsx:242-364` | Web unlock password/vault-PIN only (`app/unlock/page.tsx`) | P2 | N/A (record skip; WebAuthn possible future) |
| W5 | Gen-Z first-login prompt | `apps/mobile/components/gen-z-prompt.tsx:22-95`, `app/(app)/index.tsx:928` | No web prompt | P1 | F (tied S1/S2) |
| W6 | Push notifications, inline reply, notification avatars, mark-all-read OS action | `apps/mobile/lib/push.ts:55-149`, `components/push-bridge.tsx:175-520`, `lib/notification-actions.ts`, `lib/reply-confirmation.ts`, `modules/notification-reply`, `plugins/with-message-notifications.js` | N/A on web (in-app toast + sound exists: `workspace.tsx:2369-2398`, `notification-sound-toggle.tsx`); no OS push action surface, no Service Worker (`app/manifest.ts` is manifest only) | P2 | N/A (documented `docs/CLIENT-PARITY.md:371-385`) |
| W7 | In-app foreground notice (avatar, resolved chat title/sender, tap-to-open, swipe dismiss) | `apps/mobile/components/in-app-notice.tsx:1-150`, `lib/notice-copy.ts` | Web uses generic toasts `pushToast({message: chat.title: snippet, action: Open conversation})` (`workspace.tsx:2369-2380`) with no avatar, no whole-toast tap, no swipe dismiss; sound works | P2 | D/F |
| W8 | Notifications preference enforcement (`notifications.mode`, sound, vibration) | `apps/mobile/lib/notification-level.ts`, `lib/preferences.ts:71-72`; sound/vibration pending-disabled on mobile | `apps/web/components/preferences-panel.tsx:271-432` renders group (mode enforced in `lib/notification-level.ts`, `lib/preferences.ts`); `notifications.sound` enforced by `lib/notification-sound.ts` + toggle, but PreferencesPanel renders the same key pending-disabled from `PREFERENCE_PENDING`; vibration is a no-op pending | P2 | reverse gap / preserve + fix duplicate row |
| W9 | Login/register UX polish (step progress, expandable error details, password show/hide, username pre-check) | `apps/mobile/app/(auth)/login.tsx:37-69,121-131,135-168`, `register.tsx:47-58` | `apps/web/app/login/page.tsx:29-118`, `register/page.tsx:64-78`: pre-check exists, no step/error details/password reveal | P2 | D |
| W10 | Auth shell, auto-lock on inactivity, session restore, multi-tab lock | `apps/mobile/components/auto-lock.tsx`, `lib/auto-lock.ts`, auth shell | Web `components/auto-lock.tsx:30`, `lib/auto-lock.ts`, `app/unlock/page.tsx`, `components/auth/*` | parity | — |

---

## 8. Localization / copy gap

Mobile routes all user-facing text through `lib/i18n` (19 locales). Web has a
full i18n stack (`apps/web/lib/i18n/*`, 19 locales, `useI18n`) used in
settings/chat/polls/connections, **but several screens/components still use
hardcoded English**:

- Details drawer: `apps/web/components/details-drawer.tsx:40-60,272-335,354-462,540-633`
  (only 3 `t()` calls).
- Scheduled/reminders panel: `apps/web/components/scheduled-panel.tsx:21-30,101-367`
  (0 `t()` calls).
- Saved page: `apps/web/app/app/saved/page.tsx:111-218` (0 `t()` calls).
- Rules page: `apps/web/app/app/rules/page.tsx:26-65,155-224,466-993` (1 `t()` call).
- Conversation search/header: `apps/web/components/conversation.tsx:385-450,554-656`
  ("Search loaded messages", "Details", etc.).
- Thread panel: `apps/web/components/thread-panel.tsx:103-229`.
- Chat list partial literals (`chat-list.tsx:235-256` etc.), media-view status
  copy (`components/media-view.tsx:268-535`), workspace toasts
  (`workspace.tsx:1569-1894` etc.), connections/whatsapp panels
  (`whatsapp-panel.tsx:25-361`, `connections-panel.tsx:154-1264`), rules/saved.

Mobile has strings/keys for most of these areas (`apps/mobile/lib/i18n/locales/en.ts`,
e.g. `details.*` `:1602-...,` `thread.*` `:1422-1430`, `reminders.*` `:1714+`,
`scheduled.*` `:1727+`, `saved.*`, `chat.action.*`, `search.*`). Web locales
already include `poll.*`, `composer.*`, `prefs.*`, `connections.*`,
`settings.backupDrive.*`; add missing keys across all 19 locales when porting.

Severity P1 (language setting does not cover major screens); Type F/D.

---

## 9. Web-only features / routes to preserve

**Routes:** `/` resolver (`apps/web/app/page.tsx:10-22`), `/setup`
(first-run instance + owner, `app/setup/page.tsx`), `/login`
(`app/login/page.tsx`), `/register` (`app/register/page.tsx`), `/unlock`
(`app/unlock/page.tsx`), `/app` (`app/app/page.tsx`), `/app/chat/[id]`
(`?message=` jump), `/app/sources`, `/app/saved`, `/app/rules`,
`/app/settings`, `/legal`, `/legal/[slug]`, installer redirects `/i`, `/i.sh`,
`/i.ps1` (`lib/install.ts:19-39`), `/manifest.webmanifest` (`app/manifest.ts`),
`error.tsx`, `not-found.tsx`.

**Shell/UX:** StatusSpine circuits + StatusSheet + MobileBar
(`components/status-spine.tsx`), ControlRoom offline/outbox banner + WhatsApp
panel mount (`control-room.tsx`), ShellDock mobile PWA dock (new restyle file
`components/shell-dock.tsx`, verify against restyle agent), command palette
⌘K with recent searches + source/kind/starred search filters
(`command-palette.tsx`), chat-list account/source filters
(`chat-list.tsx:283-342`), rich web thread panel with full composer +
MessageItem (`thread-panel.tsx:173-229`), voice-note playback speed + inline
seek (`components/media-view.tsx:556,580-584,640-661`), JSON conversation
export (`workspace.tsx:2238-2278`), details drawer reminders list + capability
limitations + vault/danger sections (`details-drawer.tsx:471-633`),
translation-feedback UI (`translation-feedback.tsx`, wired in settings + auth
shell; mobile component unused), owner-only Instance settings
(`instance-settings.tsx`), server-backup notice/gate/actions
(`server-backup-actions.tsx`), export `includeMedia` option
(`export-backup.tsx:27,85-99`), Drive backup/restore/offload/media/privacy UI
(`drive-*.tsx`), notification sound toggle + preview (`notification-sound-toggle.tsx`),
automatic UnsentWarning on logout (`unsent-warning.tsx` +
`settings/page.tsx:278`), palette "house palette" reset + native colour picker
(`appearance-picker.tsx:236-248,343-505`), chat-list account/source filters and
search filters, legal links, account ID/session note,
storage-mode explainers, auto-lock, PWA metadata/OG icons.

**PWA:** `app/manifest.ts` (standalone, icons, theme) and `app/layout.tsx`
metadata/viewport (`:59-113`) — no service worker; preserve if adding offline
cache (see W2 testing note).

---

## 10. Mobile-only / N/A (record explicit skip + user OK)

These exist on mobile but are genuinely platform-native; per the mandatory
parity rule each needs an explicit recorded reason in `TODO.md` +
`docs/CLIENT-PARITY.md` and user acknowledgment (existing entries already
cover several):

- Camera/ultra-wide capture (`apps/mobile/app/(app)/camera.tsx`,
  `lib/camera.ts`), in-app gallery picker (`picker.tsx`) → web uses file input.
- Share-intent target (`app/share.tsx`, `modules/share-intent`) → web file
  input/drop; optional Web Share Target later.
- Native push notifications/inline reply/notification avatars/OS actions
  (`lib/push.ts`, `push-bridge.tsx`, `modules/notification-reply`) → web has
  in-app toasts + sound; browser Notification API possible future.
- Alternate app icon (`lib/app-icon.ts`, `device-section.tsx:521-566`),
  haptics (`lib/haptics.ts`), pinch-zoom device pref, OTA/APK self-update
  (`components/update-gate.tsx`, `lib/update-*.ts`, `modules/update-installer`).
- Quick unlock/biometrics/device SecureStore (`lib/quick-unlock.ts`) —
  WebAuthn could be a future web equivalent but not required for parity now.
- Native SMS gateway pairing/import (`sms-setup.tsx`, `sms-new.tsx`,
  `modules/sms`) → web shows text-only SMS chats and sends text.
- Slack/Discord/Instagram/Snapchat in-app browser-capture login sheets
  (documented; web keeps credential/cookie/QR forms).
- Experimental feed/Reels/TikTok chats/Instagram Stories/GIF comments
  (`app/(app)/experimental/*`, `components/experimental/*`, feed comments) —
  documented mobile-only (`docs/CLIENT-PARITY.md:356-357`); add explicit skip
  for the **settings** Experimental section if keeping it mobile-only.
- Device address-book contacts merge (new chat/mentions) — browser cannot read
  contacts; record skip.
- Gen Z local store uses mobile kv (`lib/gen-z.ts`); web equivalent should use
  localStorage + server preference, not a skip (behavior gap S1/S2).

---

## 11. Prioritized checklist for restyle/parity agents

### P0 — ship first
- [ ] **Offline (W1/W2/W3/I15):** add offline unlock path (verify PIN/password
  locally via `lib/crypto.ts unlockVault`, defer `api.unlock` server check,
  show "unlocked offline" notice, retry on reconnect); persist chat list +
  message cache per user (localStorage/IndexedDB, pruned on logout, encrypted
  cache metadata when vault locked) so inbox/chat render while offline; keep
  existing outbox sync. Tests: offline startup, wrong PIN offline, reconnect
  confirmation, cache purge/logout, locked-vault cache privacy.
- [ ] **Polls (C21/C24):** port mobile `poll-card.tsx` presentation
  (square checkbox multi / round radio single, selected highlight, voter
  avatar stack + "N votes" sheet, `SenderAvatar` + names, ballot rollback,
  directory prop wired from `message-row` on mobile, `PollCard` accepts
  `directory`/`chatId` on web) while keeping web poll composer's arbitrary
  expiry; wire directory from chat contacts. Tests: existing `lib/polls.test.ts`
  + new votes-sheet/unit tests; update `docs/CLIENT-PARITY.md` gap.
- [ ] **Conversation details (C2–C7):** add Members / Info / Media tabs,
  member sheet/profile, group admin calls + UI, leave group, contact/call,
  star/unstar, mark read, label editing, per-chat wallpaper. Add web API
  helpers (`chatGroup`, `updateGroupSubject/Description/Participants/Settings`,
  `leaveGroup`, `openDirectChatFromMessage`, `openAssistantChat`) mirroring
  `apps/mobile/lib/api.ts:1312-1378`. Tests for helpers + details UI.
- [ ] **Seen-by (C8):** render group read-receipt summary on newest outgoing
  message and tappable readers sheet (`seen-by-sheet` equivalent), using
  `message.reads`; tests for summary/labels.
- [ ] **Link previews (C9):** add `lib/link-preview` client/cache (or shared
  package) + card component + server-proxy image URLs; respect muted/
  archived/snoozed disable and privacy gating; tests.
- [ ] **In-chat full-history search (C1):** call `api.search({q, chat_id,
  limit})` debounced, merge local+server hits; show loading/full-history
  result list and jump behavior; tests.
- [ ] **Media viewer (C14/C15/C16):** fullscreen lightbox (zoom, swipe gallery
  queue across chat media, video controls, save/share via download/Web Share,
  open-once/reveal parity), auto-download policy + data saver (S6) and
  multi-photo album grid; tests.
- [ ] **WhatsApp phone pairing (R1):** extend web `api.startWhatsApp({phoneNumber,
  restart})` + abandon endpoint, handle `whatsapp.pairing_code` WS event,
  add phone-number flow UI (country picker, code copy/auto-refresh countdown,
  "Open WhatsApp", failure copy, unlink) with QR fallback; tests.
- [ ] **Gen Z behavior (S1/S2/W5):** implement web Gen Z mode (reactive local
  store synced to `messaging.gen_z_mode`, Gen Z quick-reaction palette,
  single-emoji meme treatment or honest disabled control; first-login prompt
  optional). Do **not** leave a working-looking no-op toggle; tests.

### P1 — next batch
- [ ] **Message actions:** private reply (C11), call log cards + header call
  (C12), reaction people sheet + searchable emoji gallery + double-tap heart
  burst (C10). Add API helpers/tests.
- [ ] **Inbox:** starred filter (I1), row action sheet (I2/I5), mark all read
  (I3), muted-row preview privacy + draft/labels/pin/star (I4), clip pal entry
  (I14), search chat hits in palette (I7) while keeping web filters.
- [ ] **Settings:** Chats/sync section (S7), general Feedback (S9), Automation
  hub (S8), Appearance reset (S4), custom emoji palette editor (S3),
  data-saver enforcement + unlock prefs (S6), localized copy (§8).
- [ ] **Account/sources:** mobile accounts `OfflineBanner` (R5, mobile fix);
  decide/record explicit skip for in-app browser capture & SMS setup (R2/R3).
- [ ] **Web queue banner reason** (R7) and in-app notice polish with avatar/tap
  (W7) — design restyle may cover; keep behavior.
- [ ] **Web Setup vs mobile setup** clarify links: settings About/server link (S11).

### P2 — polish / parity cleanup
- [ ] Settings index/search + section routing (S12/S13), Device/About (S11),
  onboarding/welcome+design picker (S5), chat-list previews (I9), inbox notices
  (I12), FAB/dock (I13/I16), jump-to-latest (C17), header typing/member count
  (C18), motion/haptics/sender colours (C19), export share text (C20),
  view-once blur (C23), composer attachment tiles (C22), login polish (W9).
- [ ] Reverse gaps to record and consider for mobile: web thread panel richer
  (C25), archive/snooze details (C26), voice-note speed (web-only), Instance
  settings (S15), translation feedback (S19), sound toggle (S17), palette
  colour picker/reset (S15/S16).
- [ ] Docs: update `TODO.md`, `DONE.md`, `docs/CLIENT-PARITY.md` in the same
  batch for every shipped item and every N/A skip (with user OK).

---

## 12. Deploy & testing notes (web)

**Workspace:** `pp apps/web` (or `npm ... --workspace @ppipac/web` from repo
root). Node engine `>=20.19 <21`.

**Commands**
- Typecheck: `npm run typecheck` (`tsc --noEmit`).
- Tests: `npm test` (`vitest run`, node env, `lib/**/*.test.ts` only).
  Baseline at audit snapshot: 50 files / 600 tests; `lib/appearance.test.ts`
  can time out under parallel load — run with
  `npx vitest run --testTimeout=0` (or targeted file) when full-suite flake.
- Production build: `npm run build` (`next build`); clean with `npm run clean`.
- Browser UI script: `node scripts/ui-test.mjs` (Playwright 1.65.2 devDep;
  env `PPIPAC_WEB` default `http://localhost:3100`, `PPIPAC_API` default
  `http://localhost:18085/api/v1`, optional `PPIPAC_INTERNAL`, `BRIDGE_TOKEN`,
  `PPIPAC_SHOTS`). No committed browser E2E yet (`docs/CLIENT-PARITY.md`
  open gap) — add tests for new flows where possible (unit tests for pure
  helpers at minimum).
- Docker: `apps/web/Dockerfile` builds contracts then web, needs `docs/legal`
  available next to workspace (`Dockerfile:14-15`); `next start` on port 3000
  (`HOSTNAME=0.0.0.0`).

**Env vars:** `NEXT_PUBLIC_API_URL` (API base when cross-origin; `lib/api.ts:121-125`,
`lib/ws.ts:21`, layout metadata), `NEXT_PUBLIC_SITE_URL` (metadata base),
`NEXT_PUBLIC_APP_VERSION` (feedback version, default 0.1.0),
`NEXT_TELEMETRY_DISABLED=1`. Build needs `docs/legal/*.md` present (read at
build time by `lib/legal.ts:36-44`).

**Routes to smoke-test:** `/` (resolver), `/setup`, `/login`, `/register`,
`/unlock`, `/app` (inbox), `/app/chat/[id]` (incl. `?message=` jump),
`/app/sources`, `/app/saved`, `/app/rules`, `/app/settings`, `/legal`,
`/legal/[slug]`, `/i` `/i.sh` `/i.ps1` (302), `/manifest.webmanifest`.

**Parity process for every mobile-originated change (now mandatory):**
functional parity on mobile + desktop + web, UX/design-language parity,
tests for every touched client + shared suites, docs updated in same batch
(`TODO.md`, `DONE.md`, `docs/CLIENT-PARITY.md` with gap/skip + explicit user
acknowledgment for any skip), release/build per client (mobile OTA/APK via
`node scripts/preflight-release.mjs`, desktop version/tag, web build/deploy).
Keep `deploy/.env` secrets uncommitted.

**Open unknowns / validation:** real offline-network web test (cache +
local unlock), real WhatsApp phone-pairing code on web (server/WS route
already exists), real Google Drive restore/offload, real Snapchat/Instagram
accounts, browser notification permission/audio autoplay behaviour, and live
poll votes/seen-by across clients. Visual parity remains with the separate
visual audit/restyle batch (parallel edits currently in `apps/web/**`).
