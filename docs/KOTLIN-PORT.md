# Kotlin port — state and sync protocol

This branch (`kotlin`) is a **parallel native Android port** of ppipac in Kotlin +
Compose. It is not the shipping client. `beta` (Expo / React Native,
`apps/mobile`) remains the shipping client and keeps moving; this branch follows
it, one slice at a time.

- Worktree: `/home/jachym/ai_slop/ppipac-kotlin`
- Branch: `kotlin` (single branch name; the old `kotlin-spike` was deleted)
- Source of truth for behaviour: `beta` at the commit recorded below
- A background worker runs on a schedule, may commit and push **only** to
  `kotlin` in this worktree, and must never touch `beta` or the main checkout.
- Machine-readable twin: `apps/android/port-status.json`. It is updated in the
  same commit as this file. **If they ever disagree, this Markdown wins** — fix
  the JSON in the next commit.

## Sync state

```yaml
last_synced_beta: b32e8d427ed92c33f65dff9280c8e8d78db61a0e
synced_at: 2026-12-28T05:19:21+01:00
branch_synced: origin/beta
```

Produced by, in the worktree:

```sh
git -C /home/jachym/ai_slop/ppipac-kotlin fetch origin
git -C /home/jachym/ai_slop/ppipac-kotlin rev-parse origin/beta
```

At the time of writing `origin/beta` is
`06abc700c989e1adc764f962b315a81d26133451`; the main checkout's local `beta`
branch is 7 commits ahead at `2876ab665a3fa36e1e66b927531a9137bfd953cc`
— *fix(mobile): resolve contact names and reject masked placeholders* — and
was merged into `kotlin` cleanly by merge commit `f92d979` (the newer client
commits are not pushed to `origin/beta` yet, so the intake follows the local
`beta` branch as the user/protocol requested; shared files took the beta side,
no conflicts touched `apps/android/**` or the port docs). The forty-second run's
intake maps the 7 commits between `06abc70` and `2876ab6` (no contract change).
The forty-third run merged `origin/beta` at `bb14ad8e` cleanly (merge
`db8304ba`; shared files took the beta side, no conflict touched
`apps/android/**` or the port docs) and its intake maps the 7 commits since
`2876ab6` (no `packages/contracts` / `BETA-CONTRACT.md` / `client-core` change).
The forty-fourth run merged `origin/beta` at `b32e8d42` cleanly (merge
`2a5f29ac`; docs only, shared files took the beta side, no conflict touched
`apps/android/**` or the port docs) and its intake maps the single docs commit
since `bb14ad8e` (no `apps/mobile` / `packages/contracts` / `client-core` /
`apps/server` / `services` change; `docs/BETA-CONTRACT.md` and `docs/API.md`
document behaviour from the already-mapped `174aca5`, `2876ab6`, `0a22dab`,
`0957ec7`, `8a6cc10`, `6cf72ca6`, `bb14ad8`, `36ab26c`, `0957ec7` commits,
including server-side contact backfill/`title_custom`/`chat_aliases` and
`message.participant` history authors — no new client request/response shape;
rows stay as they are).
The fortieth run's intake maps the 228 beta commits since `f3aa069ef1bf32132f7ce0de8fbbe0acc97982f4`: stale flips for
rows 1, 16, 17, 19, 21, 29 and 31 (rows 4/5 were already stale), new rows
69–88, and contract changes around Snapchat/SMS sources, pins, notification
levels, directory/New chat, offline outbox/client_id, Drive backup, Stories,
TikTok and the compact sync queries. The mapping and the re-sync are recorded
in the latest run-log section below.

## Inventory

Status values:

| Status | Meaning |
| --- | --- |
| `ported` | The Kotlin code genuinely implements it; commit given. |
| `in progress` | Work has started but the slice is not complete. |
| `stale` | Was ported, but `beta` changed the relevant files after `last_synced_beta`. |
| `not started` | No Kotlin implementation yet. |
| `blocked (<reason>)` | Cannot proceed until the reason is resolved. |
| `skipped (<reason>)` | Deliberately not ported. |

Only behaviour the spike actually ships is `ported`. The seed set is
connect/login + unlock, inbox, chat (send/receive/ticks, day separators, read
marking, unread badges), the realtime socket, and vault unlock.

### Screens

| # | Screen | Status | Evidence / notes |
| --- | --- | --- | --- |
| 1 | Connect / login | `ported` · 873294a, this commit | Beta 06abc70 flipped this row stale (`lib/auth.tsx`/`startup.ts` parallel boot auth + DEK prefetch disposal `56fc947`/`fe32d5e`, SMS gateway teardown `254d3bf`, emoji-palette/feed/avatar cache resets on account/server change `4a6f63d`/`02e578b`/`7ecca2a`; login copy unchanged). Re-synced in this commit: `Startup.kt` carries `gatherBootAuth` (parallel quick-unlock/server-url/session reads; URL/session failures read as absent, quick-unlock failure propagates) and `prefetchValue`/`PrefetchScope` (take-once, dispose-ready zeroizes immediately, late resolution after dispose/take is disposed on arrival), unit-tested in `StartupTest`. The port still stores no session or keystore DEK, so these helpers are present but unused by the current sign-in flow; SMS teardown stays row 76 and the cache resets for unported link-preview/emoji/feed/avatar caches stay rows 63/74/79/84 (media purge already exists). Historical notes: `ConnectScreen.kt`, `Api.login()`; `GET /health`, `POST /auth/login`. Flipped by beta cc1442f/e356fe9: new `lib/sign-in.ts` carries the sign-in step labels/progress and the vault/server failure copy with a Details line, `lib/auth.tsx` attaches the login token before `POST /auth/unlock` (a fresh sign-in used to call it unauthorized) and keeps a server-unlock failure on a locked session, and `login.tsx` draws the step label with a thin 3 dp progress bar plus an expandable Details. The port already sets the token in `Api.login()` before `api.unlock()`, so the authorization bug never existed here; the step progress, the Details line and the new vault/server error mapping are the re-sync. Re-synced in this commit: `SignIn.kt` carries `lib/sign-in.ts` (the three step labels and their 0..1 progress, the vault/server failure copy, the `Details` line with a UTC stamp, RN's 401/409 login mapping), `ConnectScreen.kt` draws the step label and a 3 dp progress rule below the busy button and folds a new failure's Details closed, and the port's `wrong_secret` is the password equivalent of RN's `wrong_pin`. The token was already attached before `api.unlock()`, so the authorization fix had nothing to port. Beta 45bb72d rewrites session restore: `lib/startup.ts` gives the restore a deadline (a slow vault read no longer holds the launch forever), `lib/auth-route.ts` is one route-decision table shared by the entry, auth and workspace layouts, and `auth.tsx` stops re-restoring on every foreground and retries a failed restore. The port keeps no session on disk yet, so only the route/error copy is re-syncable. Beta 04b9787 adds `lib/auth-route.ts` boot states and an `error-boundary.tsx` so the app never sits on an empty green window; the route/error copy is still the re-syncable part. Re-synced in this commit: `AuthRoute.kt` carries `auth-route.ts` (the six statuses, the three surfaces, the decision table and the redirect copy) and `Startup.kt` carries `startup.ts` (the 4 s boot and 10 s restore deadlines, `resolveBoot`, a non-cancelling `settleWithin` over a `Job`, the epoch guard and the resume-retry rule), both unit-tested. The port keeps no session on disk, so there is no restore to time out and no locked/restore-failed surface to route yet; Compose has no error-boundary equivalent, so the boundary copy is not drawn. Flipped to `stale` by beta e74ee04: `lib/auth.tsx`'s `signIn` now decides whether the locally verified vault key survives a failed `POST /auth/unlock` (`decideUnlockKey`: network failure keeps the DEK and the session unlocked with a pending server check that `confirmPendingServerUnlock` retries on reconnect; any server answer zeroizes it and reports the server failure), `api.unlock` is wrapped in `guarded`, and the unlock 401 is suppressed from the global sign-out. The port has no stored session or locked screen, so the pending-check/lock half is re-synced with row 2; the sign-in failure copy itself is unchanged. Beta 80ac3e4 adds `redirectAlreadyAt` to `lib/auth-route.ts` (route-group-aware destination check) and `resolveBootSurface`/`BOOT_FALLBACK_TEXT` to `lib/startup.ts`, so the root window paints "Opening the workspace…" instead of null while boot is pending. Re-synced in this commit and `ported` again: `AuthRoute.kt` carries `redirectAlreadyAt` (route groups, query and hash stripped; the shared `/` target never counts as already there) and `Startup.kt` carries `BOOT_FALLBACK_TEXT` and `resolveBootSurface`, both unit-tested. The port keeps no session on disk and draws no Compose boot fallback surface; the biometric prompt timeout and `resultWithin`/`quick-unlock.ts` changes stay with row 44. Beta 57669ce mounts `pendingShareNotice` on `login.tsx` (row 52), and adds `app/+native-intent.ts` to route the synthetic share link to `/` so the auth gate decides; the sign-in form and error copy are unchanged, so this row stays `ported`. Flipped to `stale` by beta 99147d4: `lib/auth-route.ts` gains a `pending-share` decision, an options argument on `decideAuthRoute`, `isSharePathname`, `shouldIssueAuthRedirect`, `focusedRouteChain`/`focusedPathFromRouteChain`, `isAuthFormPath`/`isRootPath` and the rules that keep a hidden entry/auth group quiet under `/share` or the workspace; the entry/auth/workspace layouts and `AuthRedirect` use them at mount and resume. Re-synced in this commit and `ported` again: `AuthRoute.kt` carries the pending-share decision and precedence, `AuthRouteOptions`, `isAuthFormPath`/`isRootPath`, `isSharePathname`, `shouldIssueAuthRedirect`, `focusedRouteChain`/`focusedPathFromRouteChain` over typed route-state models, and the quiet hidden entry/auth rules, unit-tested in `AuthRouteTest`; the port still has no share route or navigation container, so the layouts/AuthRedirect live-route call sites are not drawn and the pending-share boot copy stays with row 52. Beta 99014ca's `lib/auth.tsx` clears link-preview and media caches on logout/account/server change; the port has no stored session or link-preview cache, and the media purge rides with row 19. Beta ef95be1/31ede01 localize the auth/account/connect copy through `lib/i18n` keys (`login.tsx`'s step label moves from `lib/sign-in.ts` to the `auth.step*` keys, `auth.tsx` error strings through `translateCurrent`); the English copy and sign-in behaviour are unchanged, so this row stays `ported` (row 35 owns localization). |
| 2 | Unlock (vault) | `ported` · 873294a, this commit | `VaultCrypto.kt`, `POST /auth/unlock`; Argon2id → XChaCha20-Poly1305, tested against client-core vectors. Beta cc1442f moves the unlock-failure message and its Details into `lib/sign-in.ts` (row 1's re-sync) and keeps a failed server unlock on a locked session; the KDF, the endpoint and the vault payload are unchanged, and the port has no stored session to keep, so this row stays `ported`. Flipped to `stale` by beta e74ee04 and re-synced in this commit: `Offline.kt` carries `decideUnlockKey` (`Unlock`/`Keep`/`Zeroize`, from `lib/offline.ts`), the password sign-in path keeps the locally verified DEK when `/auth/unlock` is unreachable (`serverCheckPending` on `UiState`, the DEK zeroized on success, on a server rejection, on sign-out and on `vault.locked`) and continues into the app, `confirmPendingServerUnlock` retries the unlock on the next contact and locks (clears session and message bodies, returns to Connect) if the server then rejects the key, and a non-network unlock failure still zeroizes the key and shows the server failure. The unlock 401 is already not routed to a global sign-out in the port. The port has no stored session, separate unlock screen, PIN/quick-unlock mode or device key, so `unlock.tsx`'s offline-disabled button/auto-bio guard and the quick-PIN/quick-device `decideUnlockKey` callers are not drawn; those remain with row 44 (auto-lock / quick unlock). `api.unlock` already reports outcomes through `request()` as `guarded` does. Beta 80ac3e4 touches the quick-unlock/biometric path (`isCancel` recognizes Android `ERROR_CANCELED` code 5, `resultWithin` bounds the biometric prompt with `BIO_PROMPT_TIMEOUT_MS` = 20 s, `unlock.tsx` starts in quick mode without auto-prompting); the port has no quick-unlock/PIN/biometric path, so the vault KDF and server unlock are unchanged and this row stays `ported`. Beta 57669ce mounts `pendingShareNotice` on `unlock.tsx` (row 52); vault unlock and its failure copy are unchanged, so this row stays `ported`. Beta 99014ca's `auth.tsx` clears sensitive caches on logout/account/server change; the vault KDF, server unlock and offline-key rule are unchanged, so this row stays `ported`. Beta ef95be1 localizes `unlock.tsx`/`auth.tsx` labels and error strings through i18n keys with the same English copy, and beta 3925c10 lowers only the quick-PIN wrap minimum (`QUICK_PIN_MIN_LENGTH` 4 in `client-core/src/vault.ts`; quick unlock is row 44); the password unlock KDF/endpoint and this row stay `ported`. |
| 3 | Register | `not started` | `app/(auth)/register.tsx`; server `/auth/register` flow not wired. Beta e149811 makes `max_users` min 0/default 0 mean unlimited (`registration_open` true when 0 or under cap) and updates registration-closed copy in all locales; setup/registration remain unported. Beta 7e7a400 cleans up the unlimited-user setup flow: `InstancePatch.max_users` and `SetupRequestBase.max_users` are `number \| null` (omitted/null keeps the current value; 0 unlimited; max u32::MAX), `POST /auth/username` reports `registration_open: false` at the cap and `POST /auth/register` stays the enforcer; web setup copy changes only. No Kotlin setup/register path exists yet. |
| 4 | Inbox | `ported` · 873294a, 351a4df, this commit | `InboxScreen.kt`, `GET /bootstrap`; chat rows, unread badges, muted chip. Filters/accounts/search are separate rows. Re-synced to beta ab1dc9d: `previewOf()` is `messageSnippet()` (deleted copy, system rows, the WhatsApp placeholder as "Message hasn't arrived", `Poll: …`, `View-once …`, `Photo: caption`, `Message` fallback), `chatPreview()` prefers the message snippet over the server's stored preview and rejects an old reaction-only preview, and `Mentions.kt` carries the preview half of `lib/mentions.ts` (persisted `mentions` resolve to names, a multi-word `@Jakub Sixta` stays one run, an unknown numeric token is shortened). The `chat-row.tsx` group sender prefix is `row.senderPrefix`-gated, which is `false` in ppipac dark. Flipped by beta 44f99eb: the new `lib/chat-preview.ts` adds a preview glyph (image/video/audio/document/sticker/poll) and a sent/read receipt before the preview, `chat-row.tsx` moved the unread badge (placement variants, 6 dp radius, `raised` fill) and dropped the WhatsApp source glyph, and the row pitch is 72 dp. Beta 4d0da30 gates the row entrance on `row.entrance` (on in ppipac), adds a WhatsApp-only "You:" prefix and FAB/chrome overrides, and routes the source tag through `showsSourceBadge`. Re-synced to beta 1ba8ffd: the frame is `rowFrame` (72 dp row, 48 dp avatar, 16 dp inset, 12 dp padding, 16/13.5/11 sp), the preview draws `previewSemantics` (glyph then receipt in the non-WhatsApp order), the entrance is the shared 260 ms stagger (index capped at 8, 10 dp rise), the divider is inset 71 dp on the left only, the time is `formatRelativeTime`, and the avatar is `initials` on `colorForKey(chatId)`. Still with other rows: drafts (18), pin/star/snooze marks (28), the source tag (43), profile photos (38), the WhatsApp-only chrome and "You:" prefix (34). Beta c139c30 gates the source tag with `showsSourceTag` and gives WhatsApp its brand mark on a green pill; that tag belongs to row 43, so this row stays `ported`. Beta cc1442f takes the avatar shape from the appearance extras (circle by default, so ppipac's drawn result is unchanged); the shape setting is row 34 and the viewer radius is row 46. Beta 5f11826 adds mark-all-read from the inbox header (`lib/mark-all-read.ts`), sender-coloured names (`lib/sender-color.ts`), the in-app notice (row 55) and a forward-only receipt patch for the row's preview (`applyReceiptToChats` in `lib/message-cache.ts`) so the inbox tick no longer waits for a refetch. Beta e0cc470 removes the mute bell from the chat row (a muted chat keeps only its "Muted" accessibility label); re-synced in this commit: `InboxScreen.kt` no longer draws a bell beside the title, and the `MutedBell` composable is gone. Beta 2d28ffc/2af68a8/56b4174 add the bottom dock (`app-dock.tsx`, `lib/app-dock.ts`) to the inbox layout, beta a3bdb7e gives clip pal its own avatar there, beta 5f11826 adds "Mark all as read" to the compose menu (row 26) and sender-coloured group names (row 5), and beta fdab978 makes a tapped quote jump to its message (row 23). The dock is its own row (56); this row's open items are unchanged. Beta 3c378f8 makes a muted chat reveal nothing missed: `chat-row.tsx` draws the quiet "Muted" preview, drops the unread badge/styling, sender prefix and preview semantics, and `index.tsx` leaves muted chats out of the unread total and unread filter and blanks their search haystack. The quiet preview, dropped marks and unread gate were shipped with row 31; the inbox total/filter/search half and sender prefix stay here. Beta 9fe2edc's `applyMessageToChats` replay guard is row 17. Beta c336eb0 adds "Leave group" to the inbox conversation sheet (`lib/leave-group.ts`, `POST /chats/{id}/leave`, row 59). Beta 4061e5c draws real source brand marks on the row's tag (row 43). Beta c73c878 counts chats with unread > 0 for the inbox total instead of summing messages (muted/snoozed skipped), and the inbox header total stays here. Beta 87a5cb2 mounts the Gen Z first-login prompt in the inbox (row 60), and beta 40549f7 enables profile photos for Instagram chats too (`lib/avatars.ts`, row 38). Beta 639aa19 makes `messageSnippet` read "View-once media" when a view-once message has no media (the server preview never exposes a caption either); row 4 stays stale for its earlier items. Beta 4217b19 extracts the inbox search pill into the shared `components/ui/search-field.tsx` with no visual change (the share screen's chat picker uses the same field, row 52). Beta f779eae/909ce80 are server/bridge poll fixes and the 0.6.27 release with no inbox change. Beta 99014ca/055bb44/e4eb145/7bf684c/ef99627 touch media/auth/composer/chat/message-row/settings, not the inbox; row 4 stays `stale` for its earlier items. Re-synced in this commit, partially: `InboxFilter.kt` carries `index.tsx`'s inbox filter/search rules (five filters, unread total counted per chat with muted/snoozed skipped, snoozed total, snoozed chats only under Snoozed, pinned-first then newest-activity order, a case-insensitive search over title/preview/newest text/source/account/labels with a muted chat's text blanked, the per-filter empty copy and Clear action), `Chat` parses the contract's `archived`/`pinned`/`snoozed_until`/`account_id` and keeps the newest message's text (cache v7 persists them plus `source`), and `InboxScreen` draws the ppipac search pill (long-press keeps the inset HUD), the chip row with unread/snoozed badges, the 30 s snooze tick and the filtered empty state with its reset button; unit-tested in `InboxFilterTest`. Still open here: the sender prefix (`row.senderPrefix` is off in ppipac and belongs with WhatsApp mode, row 34), local starred/pin/label prefs and the accounts map (rows 28/9), the search-all-messages and settings header actions (rows 10/8) and the spike-only connection line the RN header no longer has. Beta d33444e/36ab26c/2876ab6 touch the inbox surface: `index.tsx` search excludes source/connected-account names and folds diacritics; `chat-row.tsx` resolves titles/sender labels through `lib/contact-names.ts` (`resolveChatTitle`, `ContactDirectory`). Row 4 stays stale. Beta a59194ab/0a22dab4 update shared contact-names validation (mask glyphs, bare-LID phone rejection, 200-char names, senderDisplayName, validPhoneNumberForIdentity) and 0a22dab4 phoneFromIdentity; row 4 stays stale. Re-synced in this commit (row 4 back to ported): `ContactNames.kt` is the full current `lib/contact-names.ts` (mask glyphs incl. ●▪…, broadcast JIDs, name-signal letters only, expanded fallback names, 200-char cap, bare-LID phone rejection, `validPhoneNumberForIdentity`, `senderDisplayName`, LID/PN/phone alias union `buildContactDirectory` with saved-name scoring, `resolveChatTitle`/`contactForChat`/`participantDisplayName`); `SearchFold.kt` carries `foldSearchText` (NFD + Slavic/Latin special folds); `ContactSearch.kt` carries `chatMatchesQuery`/`contactMatchesQuery`/`filterChatsByQuery` (title/identity/remote id, linked contact names/nicknames/phones, server chat + local labels/nicknames, optional device-contact names, phone-digit query >=4, muted previews hidden, connected account names and source labels deliberately excluded); `Chat` parses `remote_id`/`labels` (cache v13); `InboxFilter` uses contact search and newest-of(chat/last_message) activity ordering; `InboxScreen` resolves each row title through the contact directory with the `Conversation` fallback; unit-tested in `ContactNamesTest` and `InboxFilterTest`. Local prefs/accounts (rows 28/9), search-all-messages/settings header actions (rows 10/8), sender prefix/WhatsApp chrome (row 34) and device-address-book loading (row 49/78) stay with their rows. |
| 5 | Chat | `ported` · 873294a, 84066de, 62eada8, 34e89ec, this commit | `ChatScreen.kt`; message pages, send, ticks, day separators, bottom-anchored reverse list, IME insets. Follow rules re-synced to beta 5186234 in `ChatScroll.kt`. Re-synced to beta fea896e: `SenderLabel.kt` carries `lib/sender-label.ts` (`UNKNOWN_MEMBER`, `senderLabel`, `senderKey`), grouping is keyed by the resolved author instead of the stored id, the name sits on the oldest row of a block (RN `showMeta`) and only in group chats, and a stored WhatsApp placeholder draws the "A message hasn't arrived from WhatsApp" system rule instead of a bubble. Still open: reply quotes (row 23), mentions (row 49), appearance-variant bubble/row tokens (row 34) and `lib/bubble-meta.ts` last-line timestamp. Flipped by beta 44f99eb: `lib/conversation.ts` now keeps reply/media/poll rows in one bubble group and folds consecutive photos/clips into an `album` grid item (`AlbumRow`), `lib/bubble-meta.ts` gains the media box (`mediaBoxWidth`, `fitMediaBox`), a measure cache and `metaReserve`, `message-row.tsx` uses the cache, reserves the meta box, draws album cells with their own ticks, and reads `bubbleTokens` link/chip/sender inks plus a variant separator for system notices, and `chat/[id].tsx` adds the header subtitle (members / presence / typing), the album renderer and a rules/chip/text day separator. Beta 4d0da30 decides the bubble entrance once per mount (`isFresh` in `lib/message-fresh.ts`), replaces the one-shot tail pin with a 600 ms deadline (`nextTailPin` in `lib/chat-scroll.ts`), eases the IME padding, mounts `ChatWallpaper` only for wallpapered modes (WhatsApp), and moves the reveal/delete confirms to the shared dialog. Beta c139c30 reorders the sender label (member name, stored push name, phone, placeholder) and adds `participantPhones`, `senderPhone`/`senderProfile`, the contact profile sheet (row 53), sender-avatar taps and sheet snap points. Re-synced in this commit, partially: the meta row is stamped once per run, hugs a provably empty last-line corner (`BubbleMeta.kt`; a latched single line reserves the meta box) and a tombstone always stands alone. Also in this commit: the 600 ms deadline tail pin (`ChatScroll.kt`, `nextTailPin`/`tailPinActive`, wired in `ChatScreen.kt`; a 50 ms tick re-asserts the newest row, content keeps an armed pin, only a drag past the slack clears it). `listBottomInset` does not apply: the port's composer sits in a Column below the list instead of being docked over it. Still open: the album grid, the header subtitle, bubble tokens and the variant separator, the wall layer. Beta cc1442f mounts the wall layer unconditionally (`ChatWallpaper` returns null when there is nothing to paint), draws an emoji-only message with a transparent bubble fill by default (`emojiOnlyBackground` defaults true in the appearance extras) and makes the row transparent over a wallpaper image. Re-synced in this commit to beta 0e196f6: `MessageEntrance.kt` carries the list-level `planMessageEntrance` (4 s fresh window from `MessageFresh.kt`'s `isFresh`, baseline/oldest-at/optimistic-replacement rules, empty snapshot keeps state) and `ChatScreen` keeps a per-chat plan that clears the ids after 260 ms; the bubble plays the 200 ms opacity + 10 dp rise + 0.96→1 scale entrance only for a planned id, keyed by message id, and optimistic ids use RN's `local:` prefix. Unit-tested in `MessageEntranceTest`; the old per-mount 220 ms `FreshEntrance` wrapper is gone (`MessageFresh.kt` keeps `isFresh`). The emoji-only fill is ported: `Emoji.kt` carries `isEmojiOnly`/`emojiOnlyBackground` from `lib/appearance-choices.ts` (the emoji ranges, the modifier set, the keycap rule and JavaScript whitespace) and `Bubble` drops the fill for an emoji-only text message with no media and no tombstone, keeping its box, padding and radius; the preference is row 34 and defaults to on, which is what the port draws. The measure cache is ported: `MeasureCache` in `BubbleMeta.kt` is RN's 60-entry LRU keyed by message id, `ChatScreen.kt` holds it at module scope as RN does, a bubble seeds its measured state from it once per message id, writes through only after the text box has a width, and drops the one-line latch when the text box changes width (rotation). Beta 5f11826 adds `anchorDisabledAtTail()` to `lib/chat-scroll.ts` (maintainVisibleContentPosition off at the tail), spends a reply banner on send (`lib/composer-reply.ts`, `replyReducer`), and moves the in-app notice out of the chat (row 55); the anchor prop has no Compose equivalent (the list is already reverse-laid-out and pinned) and replies are row 23. The poll card (row 21) also renders inside this bubble now. Beta fdab978 adds a tap on a quote that scrolls to the original message (`jumpToMessage` in `lib/chat-scroll.ts`, `chat/[id].tsx`); the quote UI itself is row 23, and the chat row's sender-name ink now comes from `lib/sender-color.ts` (beta 5f11826). Beta 1190232 makes `chatKeyboardPadding` the single owner of the IME offset and beta a582f1c adds the seen-by line and reader sheet to the row (row 29). Beta dfdf47c touches only the gallery picker and `lib/media.ts` save/camera paths, not chat. Re-synced in this commit, partially: the header subtitle is `chatSubtitle` in `ChatHeader.kt`, which is `headerSubtitle` from `chat/[id].tsx` (a group says `N members`, singular at one; a 1:1 says typing, then online/offline from presence; RN's source-label fallback is the connection line until row 43), `ChatParticipant` parses the contract's member row and `Api.participants()` reads `GET /chats/:id/participants` once when a group opens, the `presence` frame keeps one flag per chat id and `chat.participants` replaces the open chat's list, and the subtitle is the muted micro line RN draws (no accent for typing). The capability gate is assumed on (WhatsApp advertises presence; row 43 owns the matrix). Also in this commit: `SenderColor.kt` carries `lib/sender-color.ts` (both scheme palettes, the shared FNV-1a slot index, the fallback for an empty id) and the group sender label draws the author's stable ink instead of the accent token. Still open: the album grid, bubble tokens and the variant separator, the wall layer. Beta 9fe2edc adds `nextTimeRowDecision` and `timeRowWrapped` to `lib/bubble-meta.ts` (a pre-reserve one-line measurement is only a trial; if the reserve wraps the text the row stays stacked at that width), lowers the Latest pill threshold to 96, reacts to the newest incoming message (follow the tail when already at it, else show the Latest pill), refreshes the newest page on focus/resume, and sets the day-label colour to `colors.muted`. Beta e4e0651 adds `timePlacementFor` with `hasQuote`: a quoted reply's meta always sits on its own footer row (replies are row 23). Beta 05a2323 adds the YORD look but ppipac's bubble/variant tokens are unchanged. Beta f2fc10e computes `latestSeenByMessageId` once per thread from the merged log and enables the participants query for every chat, not only groups; the seen-by line itself is row 29. Beta 4061e5c drops the reactions capability gate and its "Reactions are not available on this server." copy from `message-row.tsx` (row 22). Beta c73c878 adds device-contact mention suggestions to the composer (row 49). Beta b00a142 adds the reaction gallery entry from chat (row 22). Beta 0e196f6 replaces the per-mount fresh entrance with a list-level entrance plan (`lib/message-entrance.ts`: the first non-empty snapshot is a baseline, a later unseen id animates only when fresh and not older than the oldest loaded message, a `local:*` replacement does not replay, the planned ids clear after 260 ms, 200 ms rise with a 0.96→1 scale) and the composer's `sending` guard against a double send; the tick transition is row 29. Beta 40549f7 adds optional `Message.sender_avatar` and gates sender avatars on `sourceHasProfilePhotos` (rows 38/53). Beta 639aa19 patches `viewed_at` locally before the offline check in `chat/[id].tsx` (the view-once half is row 19). Beta 3581c3e mounts `MediaViewerQueueProvider` around the chat list so the full-screen viewer can swipe between photos/clips (the viewer is row 46); chat rows are unchanged. Beta f779eae is server/bridge only for polls/notifications: it resolves poll voter names and real bridge totals server-side and adds `Poll: …` to the server preview; the list-level chat rules and RN sources did not change (the port already produced `Poll: …` from `messageSnippet`). Re-synced in this commit, partially: `Conversation.kt` carries `lib/conversation.ts`'s `sameConversationGroup`, `albumEligible`, `sameAlbum` and `findAlbums` (consecutive photos/clips from one resolved author inside the 5-minute same-day group window become one album run; a sticker, view-once item, caption, reply-like text or poll stays its own bubble), plus `mediaBoxWidth` and `albumCellSize` from `lib/bubble-meta.ts` (82 % column, 340 dp cap, 2 dp grid gap, 0.8 tile ratio with a 64 dp floor), unit-tested in `ConversationTest`. `ChatScreen` turns each album run into one `Album` row (key `album-<oldest id>`, sender label on the oldest group photo, 2-column grid in a 4 dp inset bubble with a 10 dp cell radius, time and ticks of the newest photo) instead of separate bubbles; no entrance animation is applied to album rows, as RN. Each cell still draws the attachment card because the port has no image loader yet (row 38). Still open: bubble tokens and the variant separator, the wall layer. Beta 7b54695/917bd0e add jumbo emoji tiers and Gen Z single-emoji meme stickers (`lib/emoji-size.ts`, `lib/emoji-memes.ts`, `message-row.tsx`; new row 65), beta c9b5095 gives reply quotes their own wash and bubble ink (row 23), beta 8898cba draws link preview cards in text bubbles and stops the time hugging a previewed link (new row 63), beta 6cebeb5 adds the media-tab jump from the chat info sheet (row 64), and beta 917530f merges stored polls on `message.updated`/`poll.updated` (row 16). Row 5 stays `stale` for its earlier open items. Beta 8260cbe/ce601a3/7dd9adb touch `message-row.tsx`, `chat/[id].tsx` and `ui/sheet.tsx` only for reaction-variant toggles, link-preview long-press forwarding, gallery/sheet layout and scroll; the chat bubble, ticks and scroll rules are unchanged by them. Beta e4eb145 moves the entrance bookkeeping into a layout effect (a discarded concurrent render cannot leave a row at opacity 0), arms the double tap on a completed press, and draws the Seen by line below reactions; `lib/conversation.ts` keeps a reacted photo or an outgoing photo with read receipts out of an album so its reaction chips/seen-by line are not dropped. Beta 055bb44 adds Reply privately to message actions and the chat (row 66). Beta 7bf684c gates the 1:1 header's typing suffix on `capabilities.typing` with the `chat.typing` copy (`typing…`), sends `typing:false` on send/blur/capability loss, and widens a local 1:1 room's capabilities to typing/media/attachments. Beta 99014ca serializes composer photo uploads (row 19). Re-synced in this commit to the current spec (beta 9357a6d; `nextTimeRowDecision` unchanged since 9fe2edc): `BubbleMeta.kt` carries `nextTimeRowDecision` and `CachedBubbleMeasure.timeRowWrapped` (a one-line measurement before the meta reserve is only a trial; once the reserve is applied a wrap rejects the row and the bubble stays stacked at that width; an invalid line count or unmeasured meta keeps the previous decision), and `ChatScreen` keeps the latch per message in the measure cache, seeds and writes through both flags, drops them with the last-line geometry when the layout screen width changes (rotation, split screen; not on the reserve-induced text-width change), and drops the last-line measurement on a rejected reserve so placement stays stacked; the pure decision and cache round-trip are unit-tested in `BubbleMetaTest`/`MeasureCacheTest` (no Compose UI test exists, so the `ChatScreen` wiring is not unit-covered). Beta 9357a6d/9604a4e touch only the private-reply draft path in `chat/[id].tsx` (row 66), so row 5 stays `stale` for its earlier open items. Re-synced in this commit, partially, to beta 9fe2edc's Latest pill rules: `LatestPill.kt` carries `LATEST_PILL_THRESHOLD_DP` (96 dp) and `shouldShowLatestPill` (strictly past the threshold, RN's `contentOffset.y > 96`), plus the incoming mark and `planIncomingArrival` (the first incoming message of a load is a baseline, an older-page merge is silent, the mark updates before every ignore test, a new incoming at the tail follows it, up the history it raises the pill unless the pill is already up, and an unparseable stamp behaves like RN's NaN comparison); `ChatScreen` draws the centred 10 dp pill above the composer (accent pill, 6 dp shadow, 0.86 pressed alpha, 16 dp chevron, `Latest` micro copy in `accentInk`, the "Jump to the newest message" button label, 160/120 ms fade with a 25 dp slide, reduced motion not read), shows it once the scroll offset is past 96 dp and hides it below, follows a new incoming at the tail, announces one up the history with the pill and taps jump to row 0 animated, and resets the mark and pill per chat; unit-tested in `LatestPillTest` (no Compose UI test exists, so the `ChatScreen` wiring is not unit-covered). RN's unfocused guard is always true in this port (the screen exists only while focused) and its quote-jump branch waits on row 23. Still open on row 5: bubble tokens and the variant separator, the wall layer, and the newest-page refresh on focus/resume. Row 5 stays `stale`. Re-synced in this commit, partially, to beta 553783b's `chat/[id].tsx` catch-up rules: `ChatHead.kt` carries `MESSAGE_PAGE_LIMIT` (50), `isHeadStale` (the loaded log's newest stamp against the newer of `last_message.timestamp` and `chat.last_message_at`; an unparseable stamp reads as zero; no log is never stale and an existing empty log is stale when the row knows a time) and `headFetchKey`; `Chat` persists `lastMessageTimestamp` (cache v8), `SpikeViewModel` refetches only the newest page once per row version when the row is ahead, on chat resume (lifecycle ON_PAUSE/ON_STOP then ON_RESUME) refreshes the newest page and refreshes the read receipt silently, and message loads use RN's 50-page size; unit-tested in `ChatHeadTest` (wiring not Compose-covered). Still open: bubble tokens and the variant separator, the wall layer; row 5 stays `stale`. Re-synced in this commit, partially, to the bubble tokens and variant separator: `ChatTokens.kt` carries ppipac's resolved `BubbleTokens`/`ChatVariant` (incoming `#26231F` raised, outgoing `#37302A`, text/link/meta/sender/chip/wall tokens, 11/8/10 padding, 16/4 radius/tail, 82 % max width, 22 line height, `tickInk`, wall-colour rule) and `systemRowDecision` (real system rows and media-less WhatsApp placeholders are notices; empty or reaction-only system rows are skipped); `ChatScreen` draws bubble/album/media fills, body/meta/tick inks and the 11/8/10 padding from those tokens (so the incoming bubble is the raised `#26231F`, not palette `bubbleIn`), draws system rows and WhatsApp waits through the rules/chip/text `SystemNotice` and the day separator through the same separator style (ppipac rules), and `ChatTokensTest` pins the token values, frame, inks and notice decisions (no Compose UI test; wiring not unit-covered). Still open: the wall layer (ppipac has no wallpaper layer; the opaque ground token is the wall); row 5 stays `stale`. Beta dad669e localizes chat/composer/media/sheets copy into i18n keys (English unchanged); beta c97fc11 localizes chat/message copy into translation keys with unchanged English; beta 1cb3678 treats the `voice` message kind like audio in the missing-media check and media view; it stays `stale` for its open items. Ported in this commit (row 5, partial): the shared in-app dialog. `Dialog.kt` carries `dialogReducer`/`DialogState` (showing while one is open queues behind it, dismiss promotes the FIFO head), `dialogActions` (an empty action list falls back to one quiet `OK`), `dialogTone` (destructive over cancel over primary) and `pressDialogAction` (dismiss before callback); `PpipacDialog.kt`/`PpipacDialogHost` mount the app-wide dialog window (ink backdrop at 0.42 alpha, 420 dp raised card with 1 dp edge border/16 dp radius/24 dp padding, 8 dp copy/action gaps and 24 dp card gap, row ≤2 / column >2 actions, primary/cancel/danger tones, 0.78 pressed alpha, 0.96→1 snap spring on the card with a backdrop fade and reduced-motion jump, "Dismiss dialog" backdrop button, title heading/live region, dismiss-before-callback); `SpikeApp` hosts it above the route crossfade; `InboxScreen`'s mark-all-read confirm (`planMarkAllRead().toDialogRequest`) and `ChatScreen`'s view-once confirm (`openOnceDialog`) now use it. Unit-tested in `DialogTest` (queue/dismiss/fallback/tone/action order/copy/motion tokens); haptics `tapLight` omitted. Row 5 stays `stale` for the wall layer and the remaining chat review items. Beta d33444e/73fba54/37edd9f/2876ab6 touch chat rendering: bare-domain linkify, neutral unavailable view-once stub + icon, album cap `MAX_ALBUM_MESSAGES=6`, memoized rows/media visibility, contact-name-aware sender labels, and seen-by reader names (`seen-by.ts`). Row 5 stays stale. Beta a59194ab adds isUnavailableViewOnceStub (system-row view-once stub falls to the media card), fb5ca7f1 Unicode link boundaries/IDN, 0a22dab4 senderDisplayName/LID phone fallback; row 5 stays stale. Re-synced in this commit (row 5 back to ported for the fixed ppipac dark look): `SenderLabel.kt` is the full current `lib/sender-label.ts` (`isGroupJid`/`isPersonJid`, `storedName` LID-echo/group-title rejection, saved-name→push-name→phone→title/derived-phone→Someone order, `SenderContext` with directory names/phones, `senderPhone`, `senderProfile`, `senderKey`, `hasSenderIdentity`); `MediaUnavailable.kt` carries `isUnavailableViewOnceStub` (raw_metadata `content_type`/`media_unavailable` markers, legacy non-system stub, deleted/pending/media excluded) and `mediaUnavailableText` reads `content_type: view_once_unavailable`, `systemRowDecision` lets a marked system view-once stub fall through to the neutral media card; `LinkText.kt` carries `findLinks`/`normalizeUrl`/`extractUrls`/`linkify` with Unicode-aware boundaries, IDN/punycode normalization, blocked file TLDs and trailing-punctuation/bracket trimming; `Mentions.kt` validates names and carries `buildMentionIndex`/`sameMentionIndex`/`chatMentionIndex`; `ChatScreen` builds the merged contact directory for `senderLabel`/`senderKey`/reader lookup/pin author/resolved chat title, computes the chat mention index, and draws bubble text through `LinkifiedBody` (link/mention accent spans, underlined links opened via the URI handler); unit-tested in `SenderLabelTest`, `MediaUnavailableTest`, `ChatTokensTest` and `LinkTextTest`. Still with their own rows: wallpaper-image/doodle layer and appearance extras (row 34; ppipac has no image or doodle, opaque wall token is the wall), reply quotes (23), mentions composer (49), link-preview cards (63), call rows (67), reactions (22), message actions (7). |
| 6 | Chat details | `not started` | `components/details-sheet.tsx` (members, media, mute/pin/archive actions). Beta 5186234/651bc87 add `components/member-sheet.tsx` for per-member actions. Beta c139c30 gives the sheet snap points 0.5/0.9/1 (opening at 0.9), pill-shaped admin badges in the member sheet, and a group sender's avatar now opens the contact profile sheet (row 53). Beta cc1442f adds a per-chat wallpaper section (choose/change/use default) to the details sheet. Beta 1190232 gives admins real group controls there: rename, description, add member, promote/demote/remove, announce/locked/approval toggles and leave group over new `POST /chats/{id}/group/...` routes, with the sheet rebuilt as one header plus settings-style action rows and wallpaper/settings sections. Beta 3c378f8 updates the mute action: the returned chat is folded into the chat cache and listed rows, and muting dismisses that chat's notifications. Beta c73c878 changes the unread info line to `N unread message(s)`. Beta c336eb0 adds "Leave group" to the inbox conversation sheet over `POST /chats/{id}/leave` (row 59). Beta ab137b3 lets a decisive downward fling close a sheet from any snap and adds `rubberBand()` in `lib/sheet-snap.ts`. Beta 6cebeb5 adds the Media tab (new row 64) to the details sheet; beta f1ab3a0 polishes its filters. Beta 8260cbe adds `effectiveHandleOnlyDrag(requested, hasHeader)` to `lib/sheet-snap.ts` (a headerless sheet keeps the full-sheet drag), and beta 7dd9adb adjusts shared `ui/sheet.tsx` scroll/font-scale handling for the emoji grid. |
| 7 | Message actions | `not started` | Beta 06abc70: flat action list with Edit as primary and More/Less toggle removed (`72ca15d`/`8670f47`), Pin row + duration sheet (`d9909e8`), custom emoji palette/long-press who-reacted (`1d0c4f9`/`0bba3e2`). `components/message-actions-sheet.tsx`; long-press action surface absent. Beta 99147d4/7dd9adb rework `message-actions-sheet.tsx` and `reaction-gallery.tsx` layout/scroll/font-scale with the emoji catalog and grid; the reaction rules are row 22. Beta 055bb44 adds the Reply privately row (row 66) gated by the private-reply rules. |
| 8 | Settings | `not started` | Beta 06abc70: new sections/keys for Drive backup (row 73), Emoji palette (row 74), Experimental feed (row 79), notification levels/SMS/drive searches; YORD default/migration. `app/(app)/settings.tsx`; account, preferences, language, notifications, danger zone, backup. Beta 651bc87 splits the screen into `app/(app)/settings/[section].tsx` plus `components/settings/*` sections, indexed by `lib/settings-sections.ts`. Beta fea896e adds `components/settings/appearance-section.tsx` and moves the design picker preview behind it (row 34). Beta ab1dc9d reorders that section: the palette strip is now first (the named swatch list is gone), then the light/dark preference, then the mode gallery, with the first-run picker still reachable below and the custom editor behind the `+` tile (row 51). Beta 44f99eb draws the mode gallery two-up, marks the selection with one ink border (the "Selected" chip is gone), and makes the settings row 56 dp with a 24 dp leading icon and a chevron icon. Beta 4d0da30 moves every settings confirm from `Alert.alert` to the shared dialog and adds the update notice (`lib/update-notice.ts`). Beta cc1442f adds the wallpaper, avatar-shape and emoji-background controls and Reset to defaults to the appearance section. Beta 5329c4f adds haptics strength and launcher-icon controls to the device section (row 54), and beta 45bb72d adds the opt-in WhatsApp read-receipt preference (`privacy.whatsapp_read_receipts` with its hint) to the privacy group. Beta 1190232 reworks `components/ui/settings-row.tsx`, which every section uses. Beta 2e6df43 adds a Photos group (`Pinch to zoom` switch, row 54/46) and a Diagnostics group (`Last app error` copy row + message, row 57) to the device section. Beta 2007f17 adds the Wi-Fi-only updates control to the device section (row 33). Beta 05a2323 adds the YORD look to the appearance section, and beta a1b5563 wraps the settings destination in the tab-swipe container (row 58). Beta c73c878 adds the background JavaScript-update line to the device Updates group (row 33). Beta 383d10c adds live Settings search (`lib/settings-search.ts`: per-section keyword list, lowercased whitespace tokens, every term must appear in title/value/group/group title, empty query returns all rows in order); beta 87a5cb2 adds the Gen Z mode switch to the appearance section (row 60). Beta 5e8a2ab adds the Feedback section (row 61): `components/settings/feedback-section.tsx`, an `Email the author` summary value, `feedback` search keywords, a `subtitle` line on the shared `SettingsRow` (body label plus muted meta line, included in the spoken label) and renames the device haptics group label from "Feedback" to "Haptics". Beta 95fff2f/0effcc2 add the Experimental section and search keywords (row 62); beta 7b54695 moves the emoji controls into the Emoji settings section and adds the Gen Z emoji-memes switch (rows 60/65); beta bb25e95/26d6df2 add APK installer controls/diagnostics to the device section (row 33); beta 57669ce/bf8c65b share the keyboard avoider and setup notice (row 52). Beta 9f6039d adds a `disabled` prop to the shared `SettingsRow` for experimental gating (row 62), and beta 7dd9adb draws the Gen Z appearance hint from `GEN_Z_QUICK_EMOJI` instead of a literal. Beta e4eb145 adds the personal-session-required copy/notice to the experimental section (row 62). Beta 404631c/f753d5c make settings search index every section's visible rows through `TranslationKey` or English labels, match localized strings plus English aliases, add synonyms, and keep ranking order across groups in `settings.tsx`; beta dc90444 localizes the settings index, sections and rows into translation keys (`settings-sections.ts` titleKey/value translation, `provider.tsx` synchronous stored-locale read on native kv, 228 lines of keys per locale, English copy unchanged); beta c97fc11 localizes the settings detail pieces too; row 8 is still `not started`. |
| 9 | Accounts / add apps | `not started` | Beta 06abc70: Slack/Discord WebView browser login + token/cookie capture and captcha outcome (`0190fec`/`08d4570`/`5edec2c`/`f6358d6`/`185395b`/`a8f287b`), Snapchat login sheet (row 72), SMS source tile (row 76), Instagram credentials_version/session rotation and `last_error_code`/login-start/verify docs (`e9ae751`/`0655ecb`/`b654ed6`/`32f0032`), WA view-once Android companion pairing and `WA_BROWSER` hardening (`1de2d66`/`e422a9b`/`9e1f5a8`). `app/(app)/accounts.tsx`, `components/add-apps.tsx`, `account-qr-sheet.tsx`; multi-source accounts and bridge pairing. Beta 4ad0b26 adds the pairing-code UX: `lib/pairing.ts` turns a 60 s code into a countdown that renews at 15 s, `POST /whatsapp/stop` abandons a dead attempt, `last_error_code` maps failures to their own copy, and `lib/realtime.tsx` drops a code when the status turns `error`. All of it belongs here, not to the realtime protocol. Beta fea896e (`connect.tsx`, `lib/pairing-notice.ts`, `lib/pairing-deeplink.ts`) adds the shade notice: every live code is copied to the clipboard automatically, the Android notification carries the code and the steps (dismissed when the screen goes or the link lands), "Open WhatsApp" falls back to the store or WhatsApp Web with its own copy, and a `pairing → connected` transition clears the code and lands in the inbox. Beta 44f99eb redesigns the form (filled fields, Required/Optional groups, a sticky Continue, the shared `Checkbox`) and gives Instagram a real `Password`/`Graph API` segmented choice, routes the tapped source into the screen (`sourceFromRouteParam`), and drops Instagram from the unofficial set (its private login no longer signs in). Beta 4d0da30 replaces the add-apps sheets with the morphing `AddAppsWindow` (`lib/add-apps.ts`, `components/add-apps-window.tsx`), offers the Graph API path when Instagram's login phase is a terminal error (`loginPanelFor`), makes Discord reconnect sign in again (`reconnectNeedsLogin`), and draws source glyphs. Beta ecf7b7b unifies Add apps again (one window for every source, brand icons from `components/brand-icons.tsx`) and offers Instagram a saved-session import alongside the login. Beta 071bd08 drops that session import again and gives each source its own sign-in failure copy (`lib/beta.ts`). Beta a1845ee adds the in-app Discord captcha sheet (`components/captcha-sheet.tsx`, `lib/captcha.ts`), beta 614f34a/2973afd signs in to Instagram in an in-app browser (`components/instagram-login-sheet.tsx`, `lib/instagram-session.ts`, with passkey guidance), and beta d147220 lets the bridge accept that browser's `web_session` cookies (`InstagramWebSession` in the contracts). Beta b4abbfb adds the browser sign-in detection (`lib/instagram-session.ts`), explains a logged-out 200 and updates accounts/login-sheet copy; beta 75c9f42 patches react-native-webview 14.0.1 for passkey support in that browser. Beta a3bf842 opens Instagram's login page directly, beta 455fe0e makes Discord QR failure explicit with a password fallback and a missing Instagram session an error, beta a4e567b offers Sign in again for an incomplete account (`lib/accounts-copy.ts`), and beta 6fe8e20 keeps the clipboard out of accounts until a paste. Beta 5298401 turns Instagram's in-app login into a fullscreen sheet that shrinks to a Done panel once signed in (`instagram-login-sheet.tsx`, `lib/instagram-session.ts`). Beta 8394cc8 adds a back arrow out of that sheet and an X that collapses the header to fullscreen Instagram; beta b1116fc blocks the WebView WebAuthn/passkey path and steers the user to the Instagram password with the two new hint strings (`INSTAGRAM_PASSWORD_ONLY_HINT`, `INSTAGRAM_PASSKEY_BLOCKED_HINT`), dropping the react-native-webview patch; beta a2eff48 drops Discord's optional `user_token` field from the mobile sign-in form (`loginFormFields` hides `user_token` for discord) while keeping the server/stored-token fallback in `firstMissingCredential`. Beta 603857c fixes the bridge's Instagram user client: modern client profile, self info endpoint and sent receipts; `services/bridge-meta` only, no contract change. Beta 4061e5c adds Instagram reactions (bridge wire + server), the reactions wire format is live-verified by beta b3d461d, accounts rows draw the source glyph, and beta 5e5ff4c renders `xma_clip` attachments instead of a raw placeholder; beta defc731 backfills legacy `[xma_* message]` placeholders server-side. Beta ab137b3 adds the 2FA delivery hint: `AccountLoginResult` gains optional `method` (`email`/`sms`/`totp`/`backup`/`webauthn`/`unknown`) and masked `destination` (120-char cap), `applyLoginResult` keeps the previous hint across a rejected code and clears it on captcha/error, accounts shows the source-specific code hint (Discord falls back to the authenticator hint), and the bridge's Discord login reports the method; no contract file changed. Beta d0f6a0d/48993bb make Instagram login survive the Android credential manager and keep a back arrow; beta 95fff2f/0effcc2 wire the experimental feed/reels reads and error copy (row 62); beta 57669ce adjusts setup/Add-apps sheet keyboard and pending-share routing. Beta 99014ca makes the Instagram login sheet incognito/no-cache and clears cookies, DOM storage, history, form data and cache on close/cancel/done through `clearInstagramBrowserData`; beta 7bf684c changes the local 1:1 composer notice to say photos are copied when media is supported. Beta 7d394f2 adds `isTimeoutFailure` (status 0, code `timeout`), `STILL_CONNECTING_SENTENCE` ("Still connecting — check Accounts in a moment.") and 60 s timeouts on account create/start/login-start/verify; accounts refetches and shows the still-connecting copy on a timeout. Beta 553783b serializes bridge event handling (`EVENT_CONCURRENCY` default 1), adds `INSTAGRAM_REQUEST_TIMEOUT_MS` (15 s default) for the Instagram client and starts IG sessions without blocking on inbox sync; no contract shape change. Beta c87090e detaches account login from the background bridge start, raises bridge start/login timeouts (60 s/30 s) and makes the server chat upsert race-safe; beta c97fc11 localizes accounts/login copy with unchanged English; no client contract shape change. Beta 174aca5 caps WA auth blobs at 16 MiB and compacts history-sync/secret records bridge-side; beta 2876ab6 routes thread-sheet sender names through contact-names. Beta 8a6cc101/0957ec79/bb14ad8e harden bridge/server contact names, LID nickname/alias preservation and bridge queues (no client shape change). |
| 10 | Search screen | `not started` | Beta 06abc70: search field reused by New chat (row 78), stale-label gating/smooth results/avatar variants (`a313403`/`4c257db`). `app/(app)/search.tsx`; query UI and filters. Beta 4217b19 extracts the inbox/search pill into the shared `components/ui/search-field.tsx` (leading press opens `/(app)/search`, clear button, optional trailing slot). Beta 36ab26c reworks search: `search-fold.ts` diacritic folding, `search-controller.ts` race/abort rules, inbox search excludes account/source names; beta d33444e bare-domain links. Beta 0957ec79/6cf72ca6 harden server directory search and diacritic search tests (row 10 not started). |
| 11 | Reminders screen | `not started` | `app/(app)/reminders.tsx`. |
| 12 | Scheduled screen | `not started` | `app/(app)/scheduled.tsx`, `components/schedule-sheet.tsx`. Beta 0919502 enables the Send later attach tile whenever not uploading/recording, opens the schedule sheet even on an empty composer, and rejects scheduling an empty draft with "Write a message first." (`composer.nothingToSchedule`). |
| 13 | Saved screen | `not started` | Beta 06abc70: saved-row tombstone/merge hardening (`a0e5c88`). `app/(app)/saved.tsx`; starred/saved messages. |
| 14 | Rules screen | `not started` | `app/(app)/rules.tsx`; rules engine UI. |
| 15 | Assistant / clip pal | `not started` | `app/(app)/assistant.tsx`, `lib/assistant.ts`; opens the reserved 1:1 room via `openAssistantChat()`. Beta 236da7e answers through opencode's model chain (`scripts/clip-pal-agent.mjs`, server side) and beta a3bdb7e gives clip pal its own avatar in the header and dock (`lib/clip-pal-avatar.ts`, `chat-avatar.tsx`). Beta bca60ef moves that avatar into `components/clip-pal-avatar.tsx` (a paperclip mark). Beta f8ad497 makes clip pal answer in Gen Z voice when Gen Z mode is on, through the new server preference `messaging.gen_z_mode` (row 60). Beta 7bf684c draws clip pal with the bundled `clip-pal.png` artwork instead of the paperclip glyph, and beta b9860d0/0f6ce45 read photo attachments in local chat with a vision fallback and tune the clip-pal server prompt/Gen Z routing. Beta 0a3cf44 adds the `/internal/agent/notify` and `/internal/agent/typing` server routes for clip pal. Beta 65999c1/29b4e9d tune the clip-pal server vision routing, coder safety and typing delivery (scripts/deploy only; no mobile or contract change). Beta 6ab091f replaces the clip pal artwork with the clipspace-web avatar and swaps its backdrop constant to `CLIP_PAL_BACKGROUND` `#131F1A` (the dock uses the same component, row 56); beta 553783b touches IG session/bridge only. |

### Cross-cutting

| # | Feature | Status | Evidence / notes |
| --- | --- | --- | --- |
| 16 | Realtime socket | `ported` · 873294a, this commit | Beta 06abc70 flips this row stale: new `lib/realtime-batch.ts` burst/receipt coalescing (`582d88f`/`557bf2f`/`0deda98`/`254d3bf`/`859ab01`), chat notification-level/mute patches (`a28d4d6`/`ecdfd68`), pin events (`d9909e8`), sync session binding/media invalidation (`ee3487a`) and SMS events (`e7e5c0a`). `Realtime.kt`: 25 s ping, `{"type","data"}` frames, jittered 500 ms–30 s backoff. Protocol only; events patch the open chat and loaded cached pages, no delta-sync merge (`/sync` cursor stays the documented non-mirror). Beta 4ad0b26's `lib/realtime.tsx` diff only clears the pairing-code UI state on a status `error`; the socket protocol is unchanged, so this stays ported. Beta 0b0186a's `poll.updated` event merges the anonymous tally into the local ballot (`mergePollUpdate`) and beta 5f11826's receipt event also patches the inbox row's preview; the frames themselves are unchanged. Flipped to `stale` by beta 9fe2edc: `lib/realtime.tsx` now remembers a `message.new` only after it applies to a loaded message log, invalidates the chat and runs delta instead of dropping an event it could not apply, updates chat rows only when they changed, and suppresses a foreground notice unless the chat is known unmuted (3c378f8 also clears a notice when `chat.updated` turns the chat muted). Re-synced in this commit: `RealtimeEvents.kt` carries the bounded seen set (`SEEN_LIMIT` 1000, oldest-first eviction), `planNewMessage` (duplicate ignored; remembered only when the log is loaded; an unloaded log leaves the event unremembered for replay and requests catch-up), and `insertLoadedMessage` (since removed in the thirty-sixth run); `SpikeViewModel` splits `message.new` from `message.updated` (the latter patches/inserts only a loaded log and never touches rows), patches the open chat or a previously opened chat's cached pages, updates inbox rows only when `applyMessageToChats` changes them, and revalidates the active chat + coalesced inbox catch-up (`sync` hints collapse for 1200 ms) when the log or row is missing. The foreground notice suppression and muted-notice clear belong to the in-app notice (row 55) which the port does not draw yet. The socket frames are unchanged. Beta b2dbde1 only gates the receipt handler's reader merge on `event.status === "read"` inside `lib/realtime.tsx` (row 17); frames and protocol are unchanged, so this row stays `ported`. Flipped to `stale` by beta 917530f: `lib/realtime.tsx` now merges the stored poll into `message.updated` and whole-message `poll.updated` frames before patching/inserting, and the bare `poll.updated` path uses the merged poll's question for the inbox preview/last message; `lib/beta.ts`'s `mergePollUpdate` additionally keeps known counts/voters/names against all-zero partial updates. The port still moves those frames without the poll merge. Re-synced in this commit to beta 917530f/6baf7f4: `RealtimeEvents.kt` carries `mergeMessagePoll` (fold the stored poll into a whole `message.updated`/`poll.updated` message only when both carry a poll), `mergeStoredPoll` (fold a bare poll into the stored poll when one exists), `patchLoadedPoll`, `applyPollMessageToChats` (refresh the inbox row whose last message id matches with the message snippet and facts) and `applyPollToChats` (the bare path sets the row preview to `Poll: <merged question>` and the poll mark). `SpikeViewModel` merges against the open chat or cached page before patching `message.updated`, patches/inserts and refreshes rows on a whole-message `poll.updated`, merges and patches the open/cached message poll and row preview on a bare `poll.updated`, and the `message.updated`/`poll.updated` readers use the same loaded-log rule. `Poll.kt` `mergePollUpdate` now follows beta 6baf7f4's complete-snapshot vs monotonic partial merge. Unit-tested in `RealtimeEventsTest` and `PollTest`; the network voter identity union stays with row 21 because the Kotlin `Poll` has no `voters` field yet. Re-synced in this commit to beta 06abc70: `RealtimeBatch.kt` carries `lib/realtime-batch.ts` (60 ms batch window, 200-event cap, immediate `ready`/`vault.locked`/`error` flush, per-message `message.updated` and per-chat `chat.updated` coalescing at their latest position, receipt status folding with the forward-only/failed rule, multi-message receipt splitting with uncovered ids kept, partial/read readers carried forward including on delivered/sent receipts, isolated handler errors, and notice-op ordering), `RealtimeJson.kt` bridges org.json and the pure map/list shape, and `SpikeViewModel` buffers socket frames through the batch, flushes at the cap/immediate types or after 60 ms, discards buffered hints on vault lock/sign-out, and follows a `chat.deleted` `canonical_chat_id` into the surviving LID-merged chat; unit-tested in `RealtimeBatchTest`. Left with their own rows: pin-summary patching on `message.updated` (row 70), foreground notice suppression/clear (row 55/77), avatar-failure reset on `ready`/`account.updated` (row 84), SMS sync/drain triggers (row 76), media invalidation (row 19/88) and the `/sync` session-generation binding (row 17). |
| 17 | Message cache + offline mode | `ported` · 08b4fd0, 2b16d49, e932080, this commit | Beta 06abc70 flips this row stale: `message-cache.ts` grew pending/retry status, duplicate reconciliation, reader-name preservation, saved-row reader unions, tombstone/LID deletions and compact sync validation; `lib/offline.ts` adds the `pin` action; the offline outbox (new row 69), cache persist/sanitize and data-saver compact payloads depend on it. Re-synced in this commit (partial): `applyReceiptReaders` trims/skips blank ids, keeps the old name when a newer receipt has none and fills missing names from older rows; `applyReceiptEventReaders` merges every non-empty `reads` array regardless of receipt status (partial group reads arrive with `delivered`/`sent`); `mergeSavedReads` unions saved readers newest-wins/name-preserving, oldest-first then id, cap 100; unit-tested in `MessageCacheTest`. Still open: pending/retry reconciliation, tombstone/LID deletions, compact sync and the outbox row 69. `MessageCache.kt` + `CacheFile`: one private, versioned file (24 h ceiling, escaped line format) holding the last inbox and the pages this device has seen; written behind a 1 s debounce, cleared when corrupt, message bodies purged on `vault.locked`. `Offline.kt`: connectivity from request outcomes only (`status 0` + `network_error`/`timeout`), banner with last-sync stamp and a Retry probe, offline empty copy. Hydration runs after sign-in because the port still stores no session; react-query's retry timers are not mirrored (one attempt per action, as before). `lib/query.ts`, `lib/message-cache.ts` are the spec. Flipped by beta ab1dc9d: `applyReceipt()` now lets `failed` override an optimistic tick, a later `sent`/`delivered`/`read` recovers a failed row, and a stale `pending` echo never does; re-synced to it: `MessageCache.applyReceipt()` is that rank rule and the realtime receipt patch uses it, and a `failed` status round-trips through the cache. Drawing the failed tick itself is still row 29. Beta 5f11826 splits the rule into `promoteReceiptStatus()` and adds `applyReceiptToChats()` so the inbox preview follows the same forward-only ladder; the port's receipt handler still patches only the open chat's messages. Cache v5 also keeps each message's poll JSON so a cached poll still draws its card. Beta 5f11826 splits the ladder into `promoteReceiptStatus()` and adds `applyReceiptToChats()` so the inbox row's preview tick follows the same forward-only rule; re-synced in this commit: `MessageCache.applyReceiptToChats()` applies it to the row of that chat whose `lastMessageId` is in the receipt, and the realtime receipt handler patches the open chat's messages and the inbox row together. The row is `stale` again: beta a582f1c adds `applyReceiptReaders()` (readers keyed by `remote_id` per message, an older replay ignored, the list sorted oldest-first and capped at 100) and the realtime `receipt` frame may now carry `reads`, neither of which the port merges yet. Re-synced in this commit: `MessageCache.applyReceiptReaders()` is that merge over the open chat's messages, the receipt handler parses `reads` (`MessageReadNotice` = a `MessageRead` plus `message_id`) and applies it after the status patch, and the durable cache keeps each message's readers as triples after the fixed fields (format v6) so the seen-by line survives a restart. Reader rows with an empty name decode as absent, as the UI treats them. The documented non-mirrors stay (react-query retry timers, hydration after sign-in while no session is stored). Note: beta e74ee04's `lib/offline.ts` addition (`decideUnlockKey`) is auth-unlock policy and was re-synced with row 2 in this commit; the offline-mode rules this row owns did not change. Flipped to `stale` by beta 3c378f8/9fe2edc and re-synced in this commit: `MessageCache.applyMessageToChats()` is RN's `applyMessageToChats` over the chat list — a muted chat never bumps unread and keeps its preview and last-message facts (its activity stamp still moves when the message is newest), a replay of the same message id is not counted twice, an incoming message for the open chat does not bump unread, and only the newest message replaces the preview; `SpikeViewModel.patchChatPreview` now calls it instead of its own map and sort. Flipped to `stale` by beta b2dbde1: `lib/realtime.tsx` applies receipt `reads` only when the receipt status is `read`, and the server clears stale reader rows on a real read and never stores readers from delivered/played acks; re-synced in this commit: `MessageCache.applyReceiptEventReaders(messages, status, readers)` merges the frame's `reads` only for a `read` receipt and leaves the log untouched for `sent`/`delivered`/`failed`, and the `SpikeViewModel` `receipt` handler calls it; unit-tested in `MessageCacheTest`. Cache format is v9: `Chat.lastMessageTimestamp` keeps the `last_message` stamp beside `last_message_at`, so the stale-head rule (row 5) sees the newer of the two; a muted chat still moves only its activity stamp and keeps its last-message facts. **Flipped to `stale` again by beta 8db7700**: `lib/message-cache.ts` now reconciles an optimistic `local:*` row onto its saved echo by server id, by the new `client_id` idempotency key, then by content match within a 60 s window (`insertMessage`/`replaceOptimistic`/`mergeSavedMessage`), keeps unreconciled optimistic rows when the first server page resolves (`preserveOptimisticOnPage` plus a newest-page boundary so older loaded pages stay intact), and `chat/[id].tsx` serialises sends behind a per-chat queue, retries with the same `client_id`, and sends `client_id` with every body. `Message.new` reinsertion reconciles in place instead of appending a duplicate. The port’s `insertLoadedMessage` is id-only and the inbox row follows message id only — an echo without `client_id` would duplicate the bubble; nothing on this branch parses `Message.client_id` yet. Beta d065b6a widens global search to chat/contact hits (`SearchChatHit[]` replaces the `chats` map, `Contact.nickname` is now required), and beta ff8cd9c carries `voice_note` end-to-end (server already stores it, no client shape change beyond `MediaRef.voice_note`). Contract change: `Message.client_id?: string \| null` on the message and `MessageCreate.client_id?: string` on the send body (`packages/contracts`/`openapi.yaml`); nothing else the Kotlin client speaks changed. Re-synced in this commit and `ported` again: `ChatSendQueue.kt` is RN's `sendQueueRef` (a per-chat `Mutex` serialising queued sends; optimistic rows are already on screen, a failure releases the queue, not reentrant, idle entries retained). `SpikeViewModel.send()` clears the failure banner once at send start, sends every body of a batch and settles each independently (no break, no dropped later rows), keeps retry on the same `client_id` inside the per-chat queue, refuses every send while offline with RN's `offlineCopy("send-message")` (draft, staged chips and view-once kept), rethrows `CancellationException`, and scopes every post-`api.send` continuation to the sending chat (`patchSettledLog`: the open chat gets `state.messages`/`failure`, a chat the user already left gets its cached log patched instead so a response can never land in another chat); the optimistic rows and chat preview persist before the request starts, settled updates patch a left chat's cached log through `withPatchedLog` (also snapshotting the current chats), and retry has the offline early return and uses `send-message`. Send/retry failures set RN's persisted `status = "failed"` (`MessageCache.markFailed`), retry sets `status = "pending"` (`markRetrying`), and the cache decoder derives the local retryable flag for `local:*` rows from the persisted status (`isRetryableFailed`), so a failed send survives a restart with "Not sent" and "Try again"; server-id rows with status failed keep no retry; cache format stays v9. `MessageCache.kt`: the content fallback keeps RN's timeValue 0 fallback for unparseable timestamps (RN's `Number.isFinite` guard is dead code), the log orders deterministically by `(timestamp millis ASC, id ASC)` (RN's newest-first `(timestamp DESC, id DESC)` reversed), `preserveOptimisticOnPage` is restored as its own first-page function (`openChat`) separate from the `mergeMessages` union now used by the stale-head refresh, the resume refresh and the realtime catch-up, its boundary is `olderThanMs ?: pageOldestMs(page)`, a boundary-tied cached row the page does not cover is kept only when it passes RN's preservation rules (optimistic, pending/failed, client keyed or within five minutes), ties dedupe by id with the page winning, its candidates are page-region rows plus older `local:*` rows, each checked `coveredBy` against the fresh page and already-kept candidates, with older non-optimistic history untouched, and the timestamp parse is cached per pass with binary insertion so a refresh no longer re-sorts the log per row. `loadOlder()` prepends the older page oldest-first through `prependOlderPage` (it previously prepended the newest-first server page raw). Dead `RealtimeEvents.insertLoadedMessage` and its tests are gone. Unit-tested in `MessageCacheTest` and `ChatSendQueueTest`; new tests include a failed local row decoding retryable, a server-id failed row having no Try again, the failed/retry status patch, boundary client-id dedupe, a page echo dropping an older local row and unparseable-timestamp RN behaviour. Left with other rows: `reply_to`/`thread_id` in the content fallback (the port models neither yet, row 23) and a stable `messageKey` for list/entrance identity (row 5). Re-synced in this commit, partially, to beta 06abc70: `MessageCache.kt` carries failed-delete tombstones (`DELETED_FAILED_TOMBSTONE_MS` 5 min; `tombstoneFailedMessage`/`isMessageTombstoned`/`clearFailedMessageTombstones`, guarded in `insertMessage`, `preserveOptimisticOnPage` and `applyMessageToChats`), retry eligibility (`canRetryMessage`: failed outgoing local row or saved row with a usable non-reserved client id; reserved `ppipac:`/`caption:` prefixes refused), `withoutDeletedChats`, `patchMessageInPlace` by id/client id with optional status filter, and `replaceOptimistic` now upserts saved server rows in place (merging forward-only receipts/readers instead of deleting and reinserting); `SpikeViewModel.retryMessage` and `ChatScreen`'s Try again use `canRetryMessage` and patch retry/failure via `patchMessageInPlace`, so saved failed rows with a client id are retryable. Unit-tested in `MessageCacheTest`. Still open on row 17: full-history duplicate reconciliation (`dedupeMessages`/`dedupeMessagePages` with remote id/media group/reactions), pending mentions carry, cache-persist max-wait scheduler and sanitize trim, compact sync/outbox wiring (row 69), and delete-action tombstone trigger (row 7). Beta 174aca5 adds server batch history-sync ingestion (one chat.updated/sync delta per chunk) and 2876ab6 leaves message cache rules unchanged; row 17 stays stale for its open items. Re-synced in this commit (row 17 complete for the modelled fields): `MessageCache.dedupeMessages` carries RN's full-history duplicate collapse (identity keys id/client_id/remote_id/media_group_id+role, DSU grouping, score preferring saved/remote/successful/media/timestamp, winner/loser merge preserving caption/text/media/mentions/pendingMediaId/poll/viewedAt/reads/raw_metadata, `failed` over `pending` except a later sent/delivered/read, loser send_error removed when winner succeeded); `insertMessage` now reconciles by server id, client_id, remote_id and linked media-group half and removes every matching duplicate; `preserveOptimisticOnPage`/`mergeNewestPage`/`prependOlderPage` normalize pages and runs through dedupe; cache v12 persists `Message.remote_id` and trimmed `raw_metadata` and dedupes per chat on decode; `RawMetadata.kt` carries `RAW_METADATA_KEYS`/`trimRawMetadata`/`trimPersistedRawMetadata` and `toMessage` trims provider metadata on ingest; `CachePersist.kt` carries `CachePersistScheduler` (1 s trailing debounce, 5 s max wait, flush/cancel, fresh max-wait window) wired into `SpikeViewModel` with a foreground/background flush (`onBackground` cancels latency on app stop); unit-tested in `Row17Test` (scheduler timing, metadata trim, duplicate merges, remote/media-group reconcile, v12 cache round-trip). Reactions (row 22) and pending-mentions/pending-mention-all fields (row 49) are not modelled yet; delete-action tombstone trigger waits on row 7; compact sync payloads stay row 88. |
| 18 | Drafts | `not started` | Spike keeps composer text in memory only; `lib/local-prefs.ts` persists per-chat drafts. Beta fea896e adds `lib/composer-draft.ts`: the store keeps the text verbatim (trailing space and newlines included, `storedDraft`), only the send path trims (`sendText`), and a draft may seed the field only on a new owner (`chat:<id>` / `edit:<message id>`) or before the first keystroke (`draftSeed`), so a late store echo cannot roll back what the user typed. Beta 4b9251d has a notification inline reply save its text as a draft when it cannot send. Beta 2876ab6 touches `lib/composer-draft.ts` (contact-name validation for draft owner/seed? inspect when row 18 starts). |
| 19 | Media: image/video/file send + download | `ported` · b3f12cb, a4775ea, this commit | Beta 06abc70 flips this row stale: custom in-app camera (`c4d5c89`/`28c4780`/`4dcbfe5`/`e8f224e`/`9154ea4`/`ce7e15c`), upload fields width/height/duration and `media_captions` JPEG/IG caption splitting (`8150098`/`3bcf040`/`8431dfa`), data-saver/media-cache GC (`e89f5dd`), save_to_device/preview gating/media invalidation (`ee3487a`), sharper previews (`ce7e15c`) and outbox media retention/retry (`211b079`/`7fd7801`/`2748f1e`). `Media.kt` (`MediaRef`, labels, bytes/duration), `MediaPreview.kt` (view-once policy), `Api.uploadMedia()` (multipart with progress), `Api.downloadMedia()`/`mediaUri()` (`open=1` spends a view, `reveal=1` reads the archive), composer attach (photo/file pickers, staged chip, upload bar), `messageBodies()` (one body per attachment, caption on the first), `POST /chats/:id/messages` with `media_ids`, bubble file card with download/open. Cache format bumped to v2 to keep media refs. Still open here: inline thumbnails/previews (row 38), zoomable viewer and save/share (row 46), in-app gallery picker (row 45), voice notes (row 20), clipboard paste (row 48). Flipped by beta ab1dc9d and re-synced: a video tap hands the downloaded copy to the system player (`playMediaFile()` is a `VIEW` intent on the `FileProvider` `content://` URI, started directly), the share sheet is only the fallback and the bubble area says so with RN's `videoHint` copy, and the card shows the determinate `Loading video · n%` line (`videoLoadingLabel`) above the progress bar while it fetches. Upload, download, the view-once policy and the non-video chooser are unchanged. Flipped by beta 44f99eb: `media-view.tsx` sizes media through `mediaBoxWidth`/`fitMediaBox` (no fixed 82 % crop), paints the bubble fill behind a loading image with a breathing kind icon, turns a failed thumbnail into the compact retry card, offers a play glyph on a poster-less clip, and prepares an ordinary voice note for inline playback (`prepareAudio`; a view-once clip is never `open`ed behind the confirmation). Beta 4d0da30 renders a missing attachment through `mediaUnavailableText(kind, raw_metadata)` (bridge-stored `media_unavailable_reason` / `media_unavailable_size`), and the viewer's confirms use the shared dialog and spring tokens. Beta 76cfa70 gives the composer an `initialAssets` path (shared files upload once on mount through the picker's loop) and `stagedGlyph`, so a staged audio or document chip is no longer drawn as a photo. Beta c139c30 defers a viewer close while a pinch is in flight (`lib/close-guard.ts`), so the gesture handler is never unmounted under the fingers. Re-synced in this commit, partially: a media-kind row whose attachment never archived (no media, not deleted, not pending) draws `mediaUnavailableText` (`MediaUnavailable.kt`: the labelled kind, the stanza size, and the bridge reason's own copy) instead of an empty bubble, `Message.mediaUnavailable` is that `raw_metadata` pair parsed at the edge, cache v4 keeps it, and the time no longer hugs the text on such a row. The 34 dp kind tile shows the label's initial because material-icons-core has no image/video/audio/document glyph. Still open: the media box sizing and breathing placeholder, the compact retry card and play glyph (they want row 38's loader), inline voice notes (row 20), share `initialAssets`/`stagedGlyph` (row 52) and the viewer close guard (row 46). Beta c69797f extends that guard on both the media and avatar viewers (a pinch in flight is never unmounted), still row 46. Beta c671545 plays videos inside the app (`components/video-player.tsx`, `lib/video-playback.ts`) instead of handing them to the system player, sized through `media-view.tsx`. Beta 01f1478 adds `lib/upload-preview.ts` (the staged-attachment upload state machine: uploading/done/failed, terminal states ignore late progress, frozen failure progress, `ringFraction`, `isPreviewable` only for image MIME) and `components/ui/upload-preview.tsx` (dimmed photo, 3 dp determinate progress ring, danger failed badge, signal done check), and `composer.tsx` stages each file before upload starts with a local key, gates send on landed media and keeps a failed item in the strip; beta 2e6df43 passes the viewer's pinch preference through `media-view.tsx` (row 46). Beta b5df90c's Baileys 7.2.3 bump fixes view-once stanza delivery server-side; no client shape change. Beta dfdf47c writes a camera capture to the gallery best-effort and saves downloaded photos to the gallery on both platforms through `savePhotoFile`; uploads and the bubble are unchanged and this row remains stale for its earlier items. Beta 373e557 stabilizes the media viewer's gesture finalization (see row 46); the upload/download and bubble paths are unchanged. Beta e01bb51 replaces video playback with expo-video custom controls (`video-player.tsx`, `lib/video-playback.ts`: ≤ 8 s clips loop, clamp/progress/scrub/clock rules, `video-visibility.tsx`); beta 04dd62a adds swipe-down photo dismiss (`lib/swipe-dismiss.ts`, 120 px / 800 px/s, 240 px fade, pan-or-dismiss) across media and avatar viewers. Beta 229d76b makes a video tap open the full-screen media viewer like a photo (`lib/media-viewer.ts`: `viewerSurfaceFor`, `viewerChromeShouldAutoHide`, `viewerPinchEnabled`; `media-view.tsx` and `video-player.tsx`); on Kotlin video still goes to the system player. Beta 0e196f6 adds the composer's send-in-flight busy guard. Beta 639aa19 re-synced view-once end to end in this commit: `MediaPreview.kt` keeps an unopened view-once message a plain placeholder (never blurred) and `needsReveal` uses only the server-recorded `viewed_at`; `ChatScreen`/`MediaCard` copy is "Tap to view once" and "Already viewed" / "Not kept on this server" with the view-once accessibility label; `openMedia` freezes the `open=1`/`reveal=1` request at tap time, records the local `viewed_at` before the offline check, posts `POST /messages/:id/viewed`, and maps an already-viewed 410 to "Already viewed." and the spent bubble; the composer gets the first-item-only view-once checkbox (`image`/`video`/`audio`, `chat.source == "whatsapp"`) with the archive-keep copy and sends `view_once` on the first body only; upload no longer carries `view_once`. Still open from earlier betas: media box sizing, breathing placeholder, compact retry card and play glyph, inline voice notes, share `initialAssets`/`stagedGlyph` and the viewer close guard (rows 20/38/46/52). Beta 3581c3e adds horizontal swipe between the viewer's photos/clips (row 46); upload/download and the bubble are unchanged. Re-synced in this commit to beta 01f1478: `UploadPreview.kt` carries `lib/upload-preview.ts` (`UploadState`, `UploadEvent`, `uploadReducer`, `ringFraction`, `isUploading`, `isPreviewable`), the composer stages every picked file with a local key before the first upload starts, each staged item shows its own progress, failed note or landed size, a failed item stays in the strip to remove, and send gates on `!uploading` plus landed media only; unit-tested in `UploadPreviewTest`. Still open from earlier betas: compact retry card and play glyph, inline voice notes, share `initialAssets`/`stagedGlyph` and the viewer close guard (rows 20/38/46/52). Re-synced in this commit, partially, to beta 44f99eb: `MediaPreview.kt` carries `previewThumbnailAvailable` (an ordinary sticker's own webp is its preview; view-once stays strict); `Conversation.kt` carries `fitMediaBox`, `videoFitRatio`/`mediaFitRatio`, `stickerBox` and `mediaBoxSize` (the 120–340 dp height fit without cropping, the 340 dp box cap, the sticker long-edge cap at `min(148, 34 % of screen)` with a 48 dp floor, and the uniform album tile), unit-tested in `ConversationTest`; `ChatScreen` draws an image/video/sticker preview as that fitted box on the bubble fill with RN's `MediaLoading` mark breathing 12→18 % over 900 ms (the kind label's initial stands in for the missing glyph), keeps the video loading overlay inside the box, uses the 4 dp media-bubble padding and the bare transparent sticker bubble, and falls back to the attachment card when no thumbnail is available; `MediaPreviewTest` covers the sticker preview rule. Still open: compact retry card and play glyph (row 38's loader), inline voice notes (row 20), share `initialAssets`/`stagedGlyph` (row 52) and the viewer close guard (row 46). Re-synced in this commit to beta 9f0d3aa/d05db1c/ee0621a's `downloadMedia()` hardening: `MediaDownloadGate` in `Media.kt` shares one in-flight task per target + `open`/`reveal` flags (`mediaDownloadKey`) and fans out progress to every listener; the cache-hit check runs inside the shared task; a failed/interrupted write deletes target and `.part` (`deleteIfPresent`, missing counts as clean) and remembers a tainted target when cleanup fails so the next attempt clears it before trusting the cache; a successful write clears the taint. `Api.downloadMedia()` joins the gate and runs the task. Unit-tested in `MediaDownloadTest`. Beta 99014ca writes `open=1`/non-reveal view-once downloads to unique one-shot files in `ppipac-once/`, keeps shared downloads in `ppipac-media/`, discards one-shot files on viewer close/unmount, purges both folders and cancels active downloads on logout/account switch, and serializes composer upload batches through `upload-batch.ts` (10-photo cap checked against a synchronous mirror, one batch at a time). Beta 0a3cf44 copies a local 1:1 media attachment into the peer's vault as a fresh media id (one per message; lobby rejects with 409). Beta dc8209d makes local message copies serialize `message.source` as `local` (not `whatsapp`), resets view-once/ephemeral/expiry on copied media to a normal persistent attachment, and bounds the server hold queue (500 copies, oldest dropped, 32 MiB media budget degrading to an `[attachment]` marker); the client media and view-once paths are unchanged. Row 19 stays `stale` for its earlier open items (compact retry card/play glyph, inline voice notes, share intake, viewer close guard). Beta 708494b drops the attach-sheet paste-photo and voice-note tiles (`clipboard-image.ts` loses `pasteClipboardPhoto`/`ClipboardProbe`/`clipboardOffer`; only native paste events remain) and beta 0919502 changes Send later gating (rows 12/48); row 19 stays `stale` for its earlier open items. Beta c97fc11 localizes media copy with unchanged English; beta 1cb3678 adds the `voice` message kind to media labels/cards and sends `voice_note=true` on recording uploads (`lib/upload-fields.ts`; upload `MediaKind` has no `voice` and the current server route ignores `voice_note`); row 19 stays `stale`. Re-synced in this commit, partially, to beta 99014ca's composer upload batching: `UploadBatch.kt` carries `lib/upload-batch.ts` (`MAX_PHOTO_ATTACHMENTS` 10, `photoBatchRoom` with its zero floors, `planPhotoBatch` and a rejection-safe `SerialTaskQueue` over a fair `Mutex`; RN's non-finite guards have no Kotlin `Int` equivalent and are documented, not invented); `SpikeViewModel.attachPhotos()` checks the cap synchronously against the staged list, stages only the fitting prefix (the strip is capped at 10 again) and serializes its upload loop through the shared queue with a pending-batch counter for `uploading`, while `attachFiles()` keeps the old one-file behaviour; unit-tested in `UploadBatchTest`. Re-synced in this commit to beta 99014ca's one-shot view-once file policy and non-photo replacement rule: `Media.kt` carries the `ppipac-media`/`ppipac-once` folders, `isEphemeralDownload` (`open=1` or a non-reveal view-once fetch), unique one-shot names, targets, `discardOneShotFile` (only inside `ppipac-once/`) and `purgeMediaDirectories`; `Api.downloadMedia` takes the cache root, reuses a shared cache hit only, writes a unique one-shot file for ephemeral fetches, tracks active calls for purge cancellation, and rejects pre-purge downloads with RN's `media.cacheCleared` copy after cleaning the target; `SpikeViewModel` releases one-shot files on chat resume (returning from the external viewer), chat open/back/next open and Clear, purges both folders on login, pending-unlock rejection and `vault.locked`, and `attachFile()` replaces the strip with a landed non-photo attachment (`stripAfterNonPhotoLanded`, untouched if removed mid-flight); FileProvider exposes both folders; unit-tested in `MediaDownloadTest`/`UploadBatchTest`. Remaining items are owned by rows 20/38/46/52. Beta 0071783/73fba54/174aca5/37edd9f change media: share/download filename sanitization, gallery/save race and export guard, auto-save, neutral unavailable view-once stub, view-once video/poster handling server-side, MIME-derived media filenames on upload/serialize, responsive thumbnail widths/video visibility. Row 19 stays stale. Re-synced in this commit (row 19): `MediaUpload.kt` carries the upload preparation path (JPEG upload conversion for Instagram private user sessions via `requiresJpegImageUpload` + the minimal source-capability fallback `defaultChatCapabilities`, image/jpg normalization, `prepareUploadAsset` with injectable converter, `MAX_UPLOAD_IMAGE_DIMENSION` 4096 fit preserving orientation, JPEG quality 0.9, honest `The image could not be converted to JPEG.` failure, and `uploadFormFields` for kind/view_once/voice_note/width/height/duration); `AndroidJpegConverter` decodes with bounded sampling, resizes only large edges, compresses JPEG and cleans up temp conversions; `SpikeViewModel` prepares every composer upload, outbox-runner upload and outbox enqueue (persisting the converted bytes once at enqueue, including failed-bubble local-marker retries) and `Api.uploadMedia` now sends the full multipart field set; `Media.kt` carries beta 0071783's `extensionForMime` table and `resolveDownloadFileName` basename/trusted-extension rule, the shared target no longer duplicates `<id>.` fallbacks, and `MediaUnavailable.kt`/`ChatScreen` carry beta 73fba54's neutral view-once unavailable stub (always `View-once media unavailable`, `genericViewOnce` eye glyph, voice label) and `Conversation.kt` caps album runs at `MAX_ALBUM_MESSAGES = 6`; unit-tested in `MediaUploadTest` and `MediaBetaIntakeTest` (plus updated media filename expectations). Cross-row media features remain with their owners: viewer save/share gallery permission/save race/export guard/auto-save (rows 46/52), responsive thumbnails/data-saver (rows 38/88), compact retry card/play glyph (row 38), inline voice notes (row 20); the full source capability matrix stays row 43. Flipped `stale` by beta a59194ab: auto-save `galleryPermissionRequired` Android >=30, unavailable view-once stub in beta.ts/message-row, thumbnail buckets [128,256,512,1280] with 800→512 in data-saver, `showsKeptViewOnceCopy` in media-actions; media-view keeps the kept view-once copy only when the item was viewed/opened/revealed. Re-synced in this commit (row 19 back to ported): `MediaActions.kt` carries `lib/media-actions.ts` (`MediaExportInput`, `mediaExportable`, `exportReveal`, `showsKeptViewOnceCopy`, `canSave`/`canShare`) and `lib/auto-save.ts`'s `galleryPermissionRequired` (Android 11/API 30+ writes through MediaStore without a prompt; Android 10/API 29 still prompts; web never prompts; iOS prompts), unit-tested in `MediaActionsTest`; the unavailable view-once system stub and `content_type` marker were re-synced with row 5. Thumbnail width buckets (`[128,256,512,1280]`, 800->512) and the viewer's Save/Share UI stay with rows 38/46/52/88. |
| 20 | Voice notes: record/encode/playback | `not started` | Beta 06abc70: IG voice notes audio kind/duration/MIME sniffing (`f78dbab`/`0ff6831`/`cde1b28`/`e5d27b5`), server accepts voice kind alias, composer retry UX (`557bf2f`). `components/composer.tsx` (expo-audio recorder), `voice-note.tsx`. Beta 44f99eb: an ordinary note plays inline through expo-audio (`onPrepare` downloads the authenticated bytes first and the waveform is the progress track); a view-once clip keeps the external card. Beta 708494b removes the composer's voice-note record tile (mic) from the attach sheet; the audio-file tile and inline playback stay. Beta 1cb3678 adds the recording bar's pause/resume/cancel/stop icon controls, marks recorded uploads as voice notes (`kind: audio`, upload field `voice_note=true`, labelled audio; the current server route ignores `voice_note`) and adds two recording accessibility keys; beta c97fc11 localizes its copy. |
| 21 | Polls (native + local) | `ported` · this commit | Beta 06abc70 flipped this row stale (anonymous polls show and name voters `0f52715`/`3f951aa`, poll creation gating via `media_captions`/IG split `8150098`/`3bcf040`, numeric poll expiry `6d02941`, contract `PollVoter`/`Poll.voters` populated on native polls including anonymous). Re-synced in this commit: `Poll.kt` keeps and unions voters on anonymous polls (`mergePollUpdate` never blanks them, `votersForOption` includes anonymous and nameless voters and falls back to votes for unnamed/whitespace rows, `pollVoterGroups`/`canViewPollVotes` include anonymous and nameless voters), adds `pollVoterLabel`/`pollVoterSummary` (distinct named voters first, unnamed aggregated as `Unknown voter ×N`, cap 4) and `voteErrorMessage`/`pollVoteFailure` source-aware non-WhatsApp bridge copy plus `poll_secret_unavailable`; `ChatScreen` draws voters for anonymous polls with the summary/fallback label, includes anonymous/nameless voters in the Votes sheet and drops the "voter names hidden" footer and named-only filters. Unit-tested in `PollTest`. The `native_poll_create`/`accountBacked` IG vote gating and source capability matrix stay with row 43. Review follow-up in the next commit: empty-string source uses the WhatsApp bridge copy, stale anonymous/named comments refreshed, duplicate-name/zero-limit summary and `pollVoteFailure` source edge tests added. Historical notes: `components/poll-card.tsx`, `poll-composer.tsx`, `lib/poll-text.ts`; capability-gated. Beta 5186234 changes the contract: a vote replaces the caller's ballot, empty `option_ids` takes it back, and `counts_partial` with every count at zero means *unknown*, never "0 votes". `lib/poll-select.ts`, `lib/poll-error.ts`. Beta 44f99eb: the server resolves native vs local and returns `Chat.native_polls` (fall back to the account check on older servers), the composer is a sheet with Required/Optional option groups, and the attach sheet offers a poll tile. Beta c139c30 makes a legacy WhatsApp chat with a connected session report native polls, and the poll composer's chips take the new pill/compact radii. Beta e38e7f2 adds `Poll.voters` (`{id, name?, options}` normalized from `voters`/`voter_id`/`voterId`, only option ids the poll has), renames the card's voter field to `name`, puts a `Votes` sheet (option groups with avatars and counts) behind a `View votes` action when the poll is not anonymous and someone is named, marks an anonymous tally `· Votes are hidden`, and keeps the voters already on screen when an update omits them. Ported in this commit: `Models.kt` parses the `Poll` contract shape onto `Message.poll`, `Poll.kt` is the tally/ballot/copy/error rules (`pollTotals`, `mergePollTotals`, `pollVoteCount`, `pollTally`, `pollPercent`, expiry, the ballot rules, `applyPollVote`, `mergePollUpdate`, `votersForOption`, `voteErrorMessage`), the chat bubble draws the poll card (question, prompt, result bars, ballot tick, counts and percent, named voters, footer/hint, inline error, Vote/Remove vote, Close poll), `POST /messages/:id/vote` and `/poll/close` are wired with an optimistic ballot and rollback, `poll.updated` merges the anonymous tally, and cache v5 keeps the poll. Open: poll patches for chats that are not open, and the source capability matrix (row 43). Ported in this commit: the poll composer sheet and creating a poll. `PollComposer.kt` carries `lib/poll-composer.ts` and the poll draft section of `lib/beta.ts` (`PollExpiryChoice` with its five labels and spans, `expiryIso`, `PollDraft`, `PollCreate`, `validatePollDraft` with the six English error copies, `pollComposerPresentation`, `pollSourceLabel`); `Api.createPoll()` posts `PollCreateRequest` to `POST /chats/:id/polls` and reads the saved message; `SpikeViewModel.createPoll()` inserts it into the open log and the inbox rows and saves; `PollComposerSheet.kt` draws the sheet (question, numbered options with remove/add, multiple-choice, audience, expiry where the wire carries it, note, pinned Create poll with an inline error) and the attach menu offers Poll; unit-tested in `PollComposerTest`. The sheet's `nativePolls` is the WhatsApp-like stand-in (`route.source == "whatsapp"`) until `Chat.native_polls` is parsed. Beta f779eae fixes the server/bridge side: real WhatsApp totals and voter names fill the tally, a malformed poll update no longer erases the known body and seed missing totals, and the server preview says `Poll: …`; the mobile tests only confirm the existing `pollTotals`/`votersForOption`/partial-marker rules the port already carries, and no contract shape changed. Beta 917530f/2e93df6 harden poll persistence/recovery server and bridge side (poll ids across echoes, unknown-tally/known-count/voter-name merge, secret recovery); the client `poll-card` counts unique trimmed named voters, `poll-error` maps `poll_secret_unavailable` to "WhatsApp didn't share this poll's secret, so it can't be voted from here.", and `lib/beta.ts` `mergePollUpdate` keeps known counts against an all-zero partial update (still the poll helper row 16 calls). No contract shape changed. Beta 6baf7f4 rewrites `mergePollUpdate` in `lib/beta.ts`: a native update is authoritative only as a complete snapshot (not `counts_partial` and every option has a tally row), which may lower counts or drop voters; a partial/sparse update merges monotonically (per-option counts never decrease, options are unioned, voters unioned by identity and names preserved, the result stays `counts_partial`), an anonymous poll stays anonymous with no voter list, a public complete snapshot with positive counts and no voter list keeps known voters, and the local ballot is always kept. Server/bridge poll persistence and recovery harden partial state. Re-synced the modelled part in this commit with row 16: `Poll.kt` `mergePollUpdate` follows the complete-snapshot/monotonic rule for options, totals, anonymity, `counts_partial` and the local ballot; the `Poll.voters` identity union and complete-snapshot voter-list rule stay open with this row because the Kotlin `Poll` does not model `voters` yet. Beta e4eb145 makes `canClosePoll` false for every native poll (only local polls can be closed from the app); beta dbfdecf hardens bridge poll-state durability/encryption server-side with no contract shape change. Ported in this commit: `Poll.voters` is modelled, parsed (`id`/`voter_id`/`voterId`, `name`/`voter_name`/`voterName`, only known option ids) and persisted in the poll cache JSON; `votersForOption` prefers `voters` and falls back to named `votes`; `pollVoterGroups`/`canViewPollVotes` drive the `View votes` sheet (option groups, tally count, 26 dp initials avatar, resolved or `Unknown voter` name); `mergePollUpdate` does the complete-snapshot voter list, the positive-counts keep, the identity union with name preservation and the anonymous clear; the card appends the voter-names-hidden suffix on a known anonymous tally and the unknown footer is `No votes seen on this device`; `canClosePoll` is false for every native poll; vote/close/create responses patch the open log or the cached page of their own chat and refresh the inbox row, so an answer that arrives after the reader left lands in the right chat. Unit-tested in `PollTest`; the ViewModel wiring has no unit test (no Compose UI test). The source capability matrix stays with row 43, as it does for the chat header's capability gate. |
| 22 | Reactions | `not started` | Beta 06abc70: custom emoji reaction palette (row 74), who-reacted sheet + flying-heart/like animation (row 87), IG reaction/vote rules (`d80e116`), reaction chip grouping unchanged. `components/message-row.tsx`, `message-actions-sheet.tsx`; emoji reaction row absent. Beta fea896e adds `lib/reaction-burst.ts` + `components/reaction-burst.tsx` (the double-tap heart animates out of the bubble, mounted in the workspace layout). Beta 44f99eb: reaction chips use `bubbleTokens.chipColor`/`chipText` and the mode accent border marks your own reaction (no hard-coded brass). Beta 4061e5c adds Instagram reactions and drops the reactions capability gate and its "Reactions are not available on this server." copy from `message-row.tsx`. Beta b00a142 adds the emoji gallery behind `+` (`components/reaction-gallery.tsx`, `lib/reaction-emoji.ts`: per-source quick reactions, Messenger's seven mapped emoji, gallery groups, own-reaction selection/removal, `canReactToMessage`), wired in `chat/[id].tsx`/`message-actions-sheet.tsx`; beta 03a6260 switches the picker to the Gen Z palette when Gen Z mode is on (row 60). Beta 99147d4 adds the full emoji gallery rules: `lib/emoji-catalog.ts` (groups, entries, names/tags/Czech aliases, `emojiEntry` lookup), `lib/emoji-search.ts` (section/search/grouped grid queries), `lib/gen-z-emoji.ts` and `lib/emoji-palette.ts` sets, `lib/reaction-emoji.ts` (quick reactions per source, Messenger seven mapping, gallery groups, own-reaction selection/removal, `sameReactionEmoji`, `reactionChoice`), and the searchable grouped `reaction-gallery.tsx`. Beta 7dd9adb adds `lib/emoji-grid.ts` metrics, fixes gallery scroll/font scale, and makes `reactionChoice` compare emoji variants. Beta 8260cbe tolerates variants end to end: `ownReactionEmoji`/`sameReactionEmoji` drive `toggleReaction`, `groupReactions` groups by `bareEmoji` keeping the first stored glyph, `chat/[id].tsx` unreacts with the stored own emoji, the double-tap heart compares variants, and the gallery remove label uses the emoji name. Beta e4eb145 changes grouping to `reactionEmojiKey`: only VS15/VS16 are stripped so skin-tone variants stay separate (first stored glyph wins), the double-tap detector arms on a completed press (`onPress`) rather than touch-down, and a reacted photo or outgoing photo with reads stays out of an album (row 5). Beta 2876ab6 updates `lib/reaction-people.ts` to resolve names through `lib/contact-names.ts`. |
| 23 | Replies / threads | `not started` | Beta 06abc70: IG reply/reply-quote (`bbbbfd6`), caption-split quote metadata and mention gating (`ecdfd68`). `components/thread-sheet.tsx`; reply context and thread counts absent. Beta e4e0651/9fe2edc: a quoted reply always stacks its timestamp on its own footer row (`timePlacementFor` with `hasQuote`), and the newest incoming message announces itself with the Latest pill. Beta c9b5095 gives the quote block a distinct wash (`quoteWash` in `variant-style.ts`, `bubbleTokens.incomingQuoteColor`/`outgoingQuoteColor`) and uses the bubble ink for both author and snippet; quote UI is still unported. |
| 24 | Message edit / delete | `not started` | Beta 06abc70: failed delete tombstones + saved-row merge (`a0e5c88`), sync `deleted_chat_ids`/LID deletions (`254d3bf`). Composer edit mode and deleted-message rendering; spike only renders `deleted` text if the server says so. Beta 4d0da30: a tombstone hidden for me (`deleted_reason == hidden_locally`) is removed from the cache instead of re-tombstoned (`lib/realtime.tsx`, `chat/[id].tsx`), and a tombstone offers Delete for me only. |
| 25 | Forward | `not started` | Forward action in message actions. |
| 26 | Mark read | `ported` · 873294a, this commit | `POST /chats/:id/read` on chat open; clears local unread count. Re-synced to beta 5f11826 in this commit: `MarkAllRead.kt` carries `lib/mark-all-read.ts` (`planMarkAllRead` with its confirm dialog copy and cancel/confirm actions, `markAllReadText` for the receipt line, `applyReadChats` folding the returned chats into the inbox rows while keeping each row's last-message facts and preview), `Api.markAllRead()` posts `POST /chats/read` with `{}` and no source, `SpikeViewModel.markAllRead()` updates the rows and cache and shows the four-second receipt notice (danger tone on failure), and `InboxScreen` draws the inbox speed-dial FAB with the "Mark all as read" pill, the confirmation dialog and the dismissible notice under the header. Only the mark-all-read entry of the RN FAB menu is drawn; clip pal, new direct and add apps belong to unported rows. Unit-tested in `MarkAllReadTest`. The mark-all-read confirm now renders through the shared dialog host (`planMarkAllRead().toDialogRequest`, row 5). |
| 27 | Mute | `not started` | Beta 06abc70: per-chat notification levels (row 77) replace the single mute toggle; `MuteResult` propagation and legacy `ChatPatch.muted` semantics (`fc4384e`/`8f875bf`/`a28d4d6`). There is no mute/unmute action. The inbox no longer draws a mute mark: beta e0cc470 removed the chat-row bell, so a muted chat is only labelled "Muted" for accessibility. Beta 3c378f8: a muted chat reveals nothing you missed (row 4), muting dismisses that chat's notifications through `dismissChatNotification`, and the server fails closed when it cannot read the mute flag (`notify_incoming`). |
| 28 | Pin / archive / star | `not started` | Chat prefs and filter actions (`lib/local-prefs.ts`, `lib/quick-pin.ts`). Beta cc1442f adds a per-chat `wallpaper` override to the same prefs map (`setChatWallpaper`, `clearAllChatWallpapers`); the wallpaper UI is row 34. |
| 29 | Read receipts / ticks | `ported` · 873294a, f055df6, this commit | Beta 06abc70 flipped this row stale with `859ab01` (honest partial group seen-by readers), `377e766`/`f9a8c10` (server keeps partial readers on delivered/sent), `0deda98` (merge receipt readers on any non-empty `reads`) and `557bf2f`/`a0e5c88` (tick pulse only on non-routine transitions, saved-reader union). Re-synced in this commit to beta 06abc70: `SeenBy.kt` carries `ReaderLookup`/`SeenByOptions`, `isSelfReader`, `normalizeReaders` (trim/drop blanks, drop self, dedupe newest-wins with name preservation, oldest-first sort), `canShowSeenBy` (read/delivered/sent), `readerLabel` lookup fallbacks and `seenBySummary`; `seenByForMessage`/`latestSeenByMessageId` use partial statuses, exclude self ids (including `sender_id`) and reject self-only/malformed readers; `groupSelfIds` derives own JID/digits from `/bootstrap`'s WhatsApp phone, and `readerLookup` overlays participant rows then `/bootstrap` contacts (contact nickname/phone included); `ChatScreen` passes `selfIds` and the lookup to the list, bubble and `SeenBySheet`, which normalizes/filters its rows and labels them with the lookup; `MessageCache.applyReceiptEventReaders` merges any non-empty `reads`, `applyReceiptReaders`/`mergeSavedReads` follow `859ab01`/`a0e5c88`; `StatusTick.kt` carries `shouldPulseStatusChange` (routine upgrades and failed transitions stay still; non-routine ones pulse). Unit-tested in `SeenByTest`, `MessageCacheTest` and `StatusTickTest`; the Compose wiring is not UI-covered. `ChatScreen.kt` draws pending/sent/delivered/read ticks; read tint uses accent; the time comes before the icon, as `message-row.tsx`. Rechecked against beta 5186234: `message-row.tsx` moved the tick ink behind `tickInk(variant, …)`, which is the accent for ppipac dark — no change. Beta 4ad0b26 changes only the server and bridge: delivery is promoted forward (`pending` never overwrites `read`), an unknown receipt is a 200 no-op, and the port already patches only ids it knows. Re-synced to the `failed` receipt from beta ab1dc9d: a failed row (server status through `applyReceipt`, or the local send flag) draws the 6 dp danger dot and "Not sent" instead of time+ticks, and a local row offers RN's per-row "Try again"; a server `failed` row has no retry, exactly RN's `local:` check. Pending/unknown states draw a dot because material-icons-core has no clock. Beta 44f99eb reworks `message-row.tsx` (album meta ticks, measure cache, link ink) but the normal row's tick semantics are unchanged in ppipac dark (`meta.everyBubble` false, `meta.tickColor` accent), so it stays `ported`. Beta a582f1c makes the ticks a reader entry: an outgoing group bubble gets a `Seen by …` line (`lib/seen-by.ts`: `readerLabel` resolves a name, a phone JID through `formatPhone`, else `Someone`; `seenBySummary` shows up to 3 names then `and N others`), the tick node and that line both open `components/seen-by-sheet.tsx` (avatar, name, full timestamp per reader, `N people`, and an empty copy), the realtime receipt may carry `reads`, and `Message.reads: MessageRead[]` (`{remote_id, name?, read_at}`) is the additive client shape. This row was flipped `stale` by it and re-synced in this commit: `MessageRead` is parsed onto `Message.reads`, `SeenBy.kt` carries `readerLabel`/`seenBySummary`/`formatPhone`/`formatFullTimestamp`, the bubble draws the line for an outgoing non-direct message and opens `SeenBySheet` from the line or the ticks, and `SeenByTest` covers the label and summary rules. The live `reads` merge into the cache is row 17 (done there). Beta 76e0308 changes only the server: a bridge id no longer promotes an outgoing message to `sent` (it stays `pending` until WhatsApp's receipt), and the scheduler fails unacked outgoing rows after 60 s and broadcasts `message.updated`; the client shapes and statuses the port speaks are unchanged. Flipped to `stale` by beta f2fc10e: `lib/seen-by.ts` adds `latestSeenByMessageId`, and the `Seen by` line is drawn only on the newest outgoing message with readers (other bubbles keep their ticks, which still open the reader sheet, and drop the line from the accessibility summary). Re-synced in this commit: `SeenBy.kt` carries `latestSeenByMessageId` (newest outgoing message with a non-empty reader list, chronological-log walk from the tail, null for direct chats), `ChatScreen` computes it once per thread from the full loaded log and passes `showSeenBy` to each bubble, which draws the `Seen by …` line only for that message while every bubble with readers keeps its tick entry and sheet. Unit-tested in `SeenByTest`. Flipped to `stale` and re-synced in this commit to beta 0e196f6: `StatusTick.kt` carries the tick transition rule (only the same message id changing status animates, never a new/recycled id, repeated status or reduced motion; 140 ms, opacity 0.45→1, scale 0.9→1) and the bubble's tick glyph fades/scales in on a status change while mount/new ids stay at rest; unit-tested in `StatusTickTest`. Tick semantics and colour are unchanged. Flipped to `stale` by beta b2dbde1 and re-synced in this commit: `message-row.tsx` draws the `Seen by` line only when `message.status === "read"`, and `lib/seen-by.ts` `latestSeenByMessageId` skips non-read messages so delivered/played acks never become readers. `SeenBy.kt` carries `seenByForMessage` (the bubble's gate: outgoing, non-direct and read) and the non-read skip in `latestSeenByMessageId`; the `ChatScreen` bubble draws the `Seen by` line and the tick accessibility label only after a real read; `SeenByTest` covers both rules. Beta 7b54695/917bd0e/c9b5095/8898cba rework `message-row.tsx` around emoji sizes, quote shades and link previews; tick status and seen-by semantics are unchanged in ppipac dark, so this row stays `ported`. Beta e4eb145 moves the Seen by line below the reactions block in `message-row.tsx`; the tick/seen-by conditions the port draws are unchanged (there are no reaction chips yet, row 22), so this row stays `ported` and the reorder belongs with row 22. Flipped to `stale` by beta 2876ab6: `lib/seen-by.ts` resolves reader names through the new `lib/contact-names.ts` validator/lookup (masked placeholders, JID/LID and phone-as-name rejected; saved contact names incl. LID aliases beat push names; unknown/someone fallback). Re-synced in this commit to beta 2876ab6 (row 29 back to ported): `SeenBy.kt` now validates every reader name through `validDisplayName` (server name, then identity-map lookup with LID/PN aliases; masked placeholders, raw JIDs and fallback names rejected) and phones through `validPhoneNumber`; `participantLabels`/`participantPhones` drop placeholder names, skip a phone that merely echoes a LID's own digits, and `readerLookup` fills contact names/phones through the same validator; unit-tested in `SeenByContactNameTest` (masked placeholders, numeric alias lookup, LID self-number rejection, contact nickname fallback). Flipped `stale` by beta 0a22dab4: shared contact-names validDisplayName/validPhoneNumber changed (mask glyphs, bare-LID rejection, 200-char cap, phoneFromIdentity), and seen-by resolves reader names through it. Re-synced in this commit (row 29 back to ported): `SeenBy.kt`'s participant/contact lookup now validates phones through `validPhoneNumberForIdentity` so a LID echoed as its own phone and bare 14-15 digit LID blobs never become labels (masked glyphs including ●▪… rejected through the shared validator); unit-tested in `SeenByContactNameTest`. |
| 30 | Day separators | `ported` · 873294a, this commit | `dayKey`/`dayLabel` rows between messages. Re-synced to beta 44f99eb: `dayLabel` is `formatDayLabel` (Today, Yesterday, else `EEEE, d MMMM`, plus the year outside the current year; it was `d MMM`) and the default ppipac separator is two hairline rules around the centred 11 sp semibold label with no uppercase or tracking (24/14 padding, 12 gap), not the chip the spike drew. The chip and plain-text shapes are `separator.style` variants (row 34). Beta 9fe2edc sets the day-label colour to `colors.muted`; the port already drew `Ppipac.muted`, so the row stays `ported`. |
| 31 | Unread badges | `ported` · 873294a, this commit | Beta 06abc70 flipped this row stale (`chat-row.tsx` derives muted from `effectiveNotificationLevel(chat)`, `none` hides badge/preview, `mentions` keeps unread/preview and adds a "Mentions" chip; SMS titles and the inbox action-row notification entry belong to rows 76/77). Re-synced in this commit: `NotificationLevel.kt` carries the pure level rules (`parseNotificationLevel`, `notificationLevelOf`, `effectiveNotificationLevel` with mentions authority and active/expired `muted_until`, `withNotificationLevel`, `chatNotificationPatch`); `Chat` parses `notification_level` + raw `muted_until` without OR-ing an expired deadline into `muted`; `ChatPreview.kt`/`InboxScreen.kt`/`InboxFilter.kt` use the effective level (mentions stays unread/searchable, active network mute silences) and the row draws the 10/13 sp "Mentions" chip (pill radius, raised fill, hairline ruleStrong border, 6/1 dp padding) before the time; cache format v10 keeps `notification_level` and `muted_until`; unit-tested in `NotificationLevelTest`, `UnreadBadgeTest`, `PreviewTest`, `InboxFilterTest`, `MessageCacheTest` (no Compose UI test). The notification-level sheet/API/push/`shouldNotifyInApp` remain row 77; the preview row keeps the ppipac 10 dp dot and semibold unread title. Historical notes: `InboxScreen.kt` unread pill and the unread row emphasis. Re-synced to beta 4d0da30: the pill is `frame.badge` (21 dp in ppipac) high, `paddingHorizontal` 6, radius `badge/2`, `chromeTokens.unreadBadge` fill and `unreadBadgeText` ink, 11 sp semibold, "99+" capped. `row.unreadTime` is false in ppipac, so the time keeps its muted ink; only an unread title is semibold. Placement variants (`under-time`, `dot`) belong to the variant layer (row 34); ppipac keeps `preview`. The 44f99eb note's "6 dp-radius `raised` chip" was the avatar's network source tag (row 4), not this pill. Re-synced this commit to beta 3c378f8: a muted chat hides its unread badge and unread styling entirely (`rowUnread(muted, count) = !muted && count > 0`), and its preview body reads the quiet "Muted" with no glyph or receipt (`Chat.rowMarks`, `Chat.rowPreviewText` in `ChatPreview.kt`). Unit-tested in `UnreadBadgeTest`/`PreviewTest`; the inbox unread total/filter/search and sender prefix stay with row 4. Flipped to `stale` by beta c73c878: `chat-row.tsx` replaces the numeric unread badge with a 10 dp dot (`dotSize = min(frame.badge, 10)`) in every placement (preview, under-time, dot), the under-time overhang is a dot too, and the row's accessibility summary says "Unread." with no count; `index.tsx` and `lib/app-dock.ts` count chats with unread > 0 instead of summing messages (the inbox total is row 4, the dock is row 56). Re-synced in this commit to beta c73c878: `InboxScreen.kt` draws the 10 dp unread dot (`unreadDotSize(badge) = min(badge, 10)` in `Models.kt`, accent fill from `chromeTokens.unreadBadge`, the preview-row placement ppipac uses) instead of the numeric pill, keeps the semibold unread title and the muted time (`row.unreadTime` false), and announces "Unread." with no count through the dot's semantics, as RN's row label does; the numeric `unreadBadgeLabel`/`UnreadBadge` are gone; `UnreadBadgeTest` covers the dot-size rule and the muted gate. The inbox total/filter/search and sender prefix stay with row 4, dock with row 56. |
| 32 | Notifications (FCM) | `not started` | Beta 06abc70: notification-level filtering/push coalescing (`4968a3a`), async notification avatars with fallbacks (`b7031ba`), inline reply confirmation/pending actions (row 86), notification anchor on inbox (`115b37e`), outbox/offline pushes. `lib/push.ts`, `components/push-bridge.tsx`; no FCM service, channel or deep-link handling. Beta fea896e shortens an unresolved `@` mention token in the notification text server-side (`mentions::shorten_unresolved`), so the shade never shows a 15-digit wall; no client shape change. Beta 4d0da30 rewrites the native `MessageNotificationService.kt` (beeper-style notifications), adds Reply / Mark read / Mute actions (`push-bridge.tsx`, `lib/push.ts`; Reply saves a draft, row 18), the update notice, and routing to the device settings section. Beta 4b9251d/4de53ae/2233c26 add the notification-action rules (`lib/notification-actions.ts`: inline reply finishes and reports honestly, sends only when the vault is unlocked, Parcelable extras), and beta 2792986/02fe38e give a group the group icon and each sender their own avatar (server fills both). Beta 8e3bf45 makes the native notification service drop every member face on a group's message lines (including cached lines) and keep the group picture; stale action buttons without an action id dismiss their banner, and a summary re-post keeps the last expo notification so its Reply/Mark-all actions stay live. Beta 9a30ad7 makes muting a chat drop its stored notification history in the native notification service, and beta 3c378f8 adds `dismissChatNotification`/`dismissMutedChatNotifications` in `lib/push.ts` and dismisses on mute from the details sheet. Beta 990e56a reworks the Android notification card to Beeper's shape (conversation avatar, unread count pill, sender faces, open action) and adds `source`/`unread` to the server FCM data payload plus saved contact-name lookup for the sender; no client contract file changed. Beta 6a2022b makes the notification Open action a contextual icon action so MIUI's smart-action row shows it, counts chats with unread > 0 for the summary total, and swaps the bundled icon to Beeper's window/arrow glyph. Beta 4061e5c touches the native service for Instagram reactions/source icons and beta 45088b7 makes 1:1 notifications use the group layout like Beeper. Beta 40549f7 carries Instagram profile photos into chats and notifications (server/bridge on the notification side, optional `Message.sender_avatar`). Beta f779eae makes a poll notification read `sent a poll` in both the server FCM payload (`kind: "poll"`) and the Android notification service, including 1:1 chats; no contract file changed. Beta acf7f67 adds media previews to Android message notifications (server endpoint + native service + plugin); beta 2800029 hardens the notification preview cache and poster test. |
| 33 | OTA updater | `not started` | Beta 06abc70: transient update network errors/required gating (`dcd1224`/`f715246`), EOF classification (`7ecca2a`), APK manifest cache-bust (`e6a5fed`), OTA manifest route-bundle validation/Metro cache (`511376d`), releases through 0.9.3/versionCode 63. `lib/ota.ts`, `lib/ota-state.ts`, `update-gate.tsx`, `update-screen.tsx`; native version gate. Beta 651bc87/5186234 add resumable APK downloads: `lib/update-resume.ts`, `lib/update-ring.ts`, `lib/app-update.ts`. Beta 4ad0b26 thickens the wave ring (36 samples, tapered ends, `ringInnerRadius()` in `lib/progress-ring.ts`, used by `update-screen.tsx`). Beta 14e8ab7 adds the background check and download (`lib/update-background.ts`, `lib/update-task.ts`, `app-update.ts`, `index.js`), so an update can fetch while the app is closed, and tunes the Morphe progress wave. Beta 05a6674 compresses OTA downloads server-side (`apps/server/src/downloads.rs`, `updates.rs`), so the client only sees a smaller body. Beta 226833c adds `lib/ota-decision.ts` (`decideJsUpdate`: pending bundle returns `already-pending` instead of re-downloading, available does `download`, else `none`) and wires the native `isUpdatePending` into `ota.ts`/`update-gate.tsx`. Beta 2007f17 adds Wi-Fi-only downloads: `lib/update-network.ts` and `update-network-state.ts` (network state, Wi-Fi gate, manual override), `ota.ts`, `update-background.ts`, `update-task.ts`, `app-update.ts`, `update-gate.tsx` and the device settings switch. Beta c73c878 fixes OTA: persisted per-update-id JS dismissal, an in-flight JS pull guard, a frozen progress percentage becoming indeterminate after 5 s, and a background-download line in the device Updates group (row 8). Beta bb25e95 adds fallback APK download/install when an update fails (`update-install.ts`, `update-installer.ts`, `update-request.ts`, native `UpdateInstallerModule.kt`, plugin, device-section controls); beta 26d6df2 hardens update cancel/cache path/retry state; beta ce44631 bumps React Native to 0.88.2 (package only). Beta 99014ca adds `partialCleanupUris(target, record)`: a cleanup only deletes the stored record's file when it points at the same target, so another update's APK is never removed. |
| 34 | Appearance modes | `not started` | Beta 06abc70: YORD is now the default look (`a658591`/`e814bfb`), legacy `ppipac` file migrates once to v2, native splash/icon YORD colors (`3603396`), palette read skipped for pinned-palette modes (`56fc947`); M3 baseline (`a67a4c1`) was reverted by `47c3da8` — do not port M3; custom emoji palette row 74. `lib/appearance.ts`, `appearance-picker.tsx`; spike is fixed to the dark ppipac palette. Beta 5186234 replaces the picker with `appearance-preview.tsx` + `lib/appearance-preview.ts`, adds device scheme (`lib/scheme.ts`) and the variant layer (`lib/variant.ts`, `lib/variant-style.ts`) that `theme.ts` resolves. Beta fea896e turns the preview into the design picker itself (`welcome.tsx`, row 50): `hasStoredAppearanceMode()` separates "never chose" from the default `ppipac`, `applyAppearanceMode` no longer writes an imitation mode's pinned palette into `ppipac-palette.txt`, and the preview draws the bubble through `variantFor`/`bubbleFrame` instead of literals. Beta ab1dc9d gives every look its own wall: `components/ui/screen.tsx` paints `colors.wall` instead of `paper` (equal in ppipac, so byte-identical there), a mode resolves its ground/wall/bubbles through `paletteForAppearance()` whatever the user palette is, and the WhatsApp-night wall is pinned to the classic `#0B141A` next to the measured `#111B21` list. Beta 44f99eb adds `meta.everyBubble`, `separator.style` and `row.unreadPlacement` to the variant layer, drops the unread `settings.rows`, and moves the row defaults to the 72 dp pitch. Beta 4d0da30 adds `chat.wallpaper` (WhatsApp doodle; `bubbleTokens.wallColor` goes transparent only there) and `row.entrance`, plus the WhatsApp chrome overrides in `lib/variant-style.ts`; ppipac resolves to the same tokens. Beta c139c30 replaces the corner ladder with `none 0`, `compact 6`, `control 12`, `card 12`, `sheet 16`, `pill 999` (`control` was 6); the port's controls already draw 12 dp, avatars are circles and the unread pill is `badge/2`, so ppipac's drawn result does not change. Beta cc1442f adds the appearance extras (`appearance-choices.ts`: avatar shape, emoji-only background defaulting true, wallpaper resolution; `appearance-extras.ts`: one kv entry with a live store, image files kept out of the cache) and per-chat wallpaper overrides in `local-prefs.ts`. Beta 5329c4f adds device-local haptics and launcher-icon preferences (row 54) and beta 45bb72d the WhatsApp read-receipt preference; neither changes the variant tokens the port draws. Beta 05a2323 adds the YORD look (`appearance.ts`, `palettes.ts`, `yord.ts`, `dock-tokens.ts`, `appearanceOwnsBackground` ignores user wallpapers under YORD, `fontsForMode`), mode-only palette `yord`/`yord-light`; ppipac's tokens are unchanged. Beta 7b54695/917bd0e move emoji-only classification into `lib/emoji-size.ts` (row 65); beta c9b5095 adds `quoteWash` and the quote shade tokens to every bubble mode. |
| 35 | i18n (10 locales) | `not started` | Beta 06abc70: ~490 new `en.ts` keys and all 18–19 locale files (incl. genz) updated for pin/outbox/SMS/feed/reels/stories/camera/polls/seen-by/drive/snapchat; lazy locale loading + `font-plan.ts` (`56fc947`), i18n provider unmount/retry fix (`9ad01d4`). `lib/i18n`; Kotlin strings are English only (allowed until this row starts). Beta 87a5cb2/b00a142/ab137b3 add English copy for the Gen Z prompt, reaction gallery and 2FA code hints. Beta 0effcc2 adds the Experimental Instagram feed/reels copy in all 10 locales; beta e149811 updates the unlimited-accounts registration hint in all mobile and web locales. Beta a317169/c1bdca4/eaea3f6/1bbbe0e/cac8347/868fdba/abdddd2 register and fill nine more mobile/web locales (genz, id, ja, ko, nl, sk, tr, vi, zh) and update `docs/I18N.md`; beta 055bb44/7bf684c add the private-reply and `chat.typing` English keys in every locale. Beta ef95be1/31ede01/329a3c5 localize the auth, accounts, connect, Instagram, captcha and updates screens (226 new English keys per locale across 20 locales), rewrite the Gen Z locale with DMs/emoji, and add `accounts.pasteCode`/`solveCaptcha`, `accounts.stillConnecting` and `composer.nothingToSchedule`; beta dad669e/dc90444/c97fc11/1cb3678/48d403a continue the localization into chat/composer/media/sheets, settings/sections/rows, rules/details/search/errors, the recording controls and experimental error copy (354 + 228 + 824 lines of keys per locale across 20 locales, two recording keys and two experimental error keys per locale) with the English copy unchanged; row 35 is still `not started`. |
| 36 | Deep links | `not started` | Beta 06abc70: Drive OAuth callback deep-link restore + `drive-callback-pending.ts` (`fa003a4`), chat-nav notification routing/dedupe (`113a0b8`/`115b37e`). `app.json` scheme `ppipac`; `lib/push.ts` maps notification taps to chat ids. |
| 37 | Vault / encryption | `ported` · 873294a | Same Argon2id/XChaCha20-Poly1305 format as `client-core/src/vault.ts`; JVM test against client-core output. Beta 3925c10 adds `QUICK_PIN_MIN_LENGTH = 4` in `packages/client-core/src/vault.ts` and lets `wrapDekForPin` accept 4-digit quick PINs (vault `PIN_MIN_LENGTH` stays 6; device-local quick unlock is row 44); the vault KDF/AAD format this row implements is unchanged, stays `ported`. |
| 38 | Attachment thumbnails | `not started` | Beta 06abc70: 1280px media previews + size variants (`0fd303b`/`63f47eb`), thumbnail query `w=128/256/512`, EXIF orientation/range safety (`d334c83`), media-cache GC/data saver (`e89f5dd`), composite group avatars (`9cacc95`), sender avatar prewarm/retry (row 84). `expo-image` usage in message rows; no Coil/image loader in the spike. Beta fea896e changes only this path: `previewThumbnailAvailable()` (a sticker's own webp is its preview; view-once still needs a real thumbnail), a sticker keeps its aspect with the long edge capped, and a sticker that fails to load gets a compact retry card. Row 19's file card, upload/download and view-once policy are untouched by it. Beta 44f99eb moves the loading placeholder to the bubble fill with a breathing kind icon, fits the box to the ratio instead of cropping, gives a failed thumbnail the compact retry card, and shows a play glyph on a poster-less video. Beta 40549f7 adds `lib/avatars.ts` (`sourceHasProfilePhotos`: WhatsApp and Instagram; `canFetchSenderAvatar`: a JID `@` id or numeric pk) and the optional contract `Message.sender_avatar`, used for chat/header/sender avatars. Beta 37edd9f adds thumbnail width buckets (`thumbnailWidthFor`, `shouldUpgradeThumbnail`) in `lib/data-saver.ts`; beta 2876ab6 contact-name-aware avatar labels. Beta a59194ab changes THUMBNAIL_WIDTH_BUCKETS to [128,256,512,1280] and maps 800 to 512; beta 0a22dab4 chat media tab sender labels use senderDisplayName. |
| 39 | Search indexing / jump-to-message | `not started` | Global message search, filters and scroll-to-id; separate from the Search screen row. |
| 40 | Scheduler + reminder delivery | `not started` | `lib/scheduling.ts`; presets, `send_at`, snooze, reminders. |
| 41 | Rules engine | `not started` | Server-driven rules; `app/(app)/rules.tsx`. |
| 42 | Typing indicator | `not started` | Inbound `typing` frames are rendered, but the spike never sends typing frames and has no timeout; not complete enough to call ported. Beta 7bf684c gives local 1:1 rooms `typing`, shows `typing…` in the 1:1 header only when `capabilities.typing && typing`, and sends `typing:false` on send/blur/capability loss; the port still sends no typing frames. Beta 0a3cf44 relays local 1:1 typing server-side to the peer (gated by `privacy.typing_indicators`; lobby rejects with 409). |
| 43 | Source capability matrix / multi-source filters | `not started` | Beta 06abc70: sources `snapchat` and `sms`; capabilities `pin`, `native_poll_create`, `media_captions`, updated per-source matrix; `BridgeAccount.last_error_code`/`credentials_version`; `Chat.remote_id` for SMS. `lib/beta.ts` `SOURCE_IDS` and capabilities; the port assumes one WhatsApp-like source. Beta 44f99eb keeps only Slack in the unofficial set and treats Instagram as a Graph-API source with a selectable sign-in mode. Beta c139c30 gates the inbox source tag with `showsSourceTag(modeId, availableSources)` and draws WhatsApp's own mark on a green pill (`WHATSAPP_GREEN`) instead of the WA monogram; the app no longer pushes Instagram's Graph path, offering a saved session instead. Beta ecf7b7b adds brand icons for every source and lets Instagram import a saved session. Beta 4061e5c moves the brand-mark/monogram map into `lib/source-brand.ts` (`sourceBrandName`, `sourceMonogram`) and draws real brand marks in the chat-row source tag and `source-glyph.tsx`; beta c73c878 marks `mentions: true` for local rooms in `capabilitiesForChat`. Beta ef99627 adds the additive `private_reply` capability (true only for WhatsApp, false elsewhere/local) and beta 7bf684c widens local 1:1 rooms with `typing`, `media` and `attachments`. Beta 0a3cf44 mirrors that server matrix (`local_dm` adds receipts/edits/deletes/reactions/mentions/typing/media; static `local` lobby stays text-only). Beta dc8209d makes server local message copies report `message.source` as `local` (not `whatsapp`), so capability decisions must use the parent chat's `source`; no client code reads `message.source` for capabilities yet. Beta 174aca5 changes server/bridge media upload filenames and WA credential compaction; beta 2876ab6 adds shared contact-names validation used by sender/sheet identity. Beta 0a22dab4 contact-name validation hardened (bare LID phones rejected, LID phone echoes rejected). |
| 44 | Auto-lock / quick unlock | `not started` | `lib/auto-lock.ts`, `lib/quick-unlock.ts`; biometric/PIN re-lock after background. Beta 45bb72d gives the boot restore a deadline and stops re-restoring on every foreground (`lib/startup.ts`, `auto-lock.tsx`). Beta 80ac3e4 makes Android `ERROR_CANCELED`/code 5 a quiet cancel in `isCancel`, bounds the biometric prompt with `resultWithin`/`BIO_PROMPT_TIMEOUT_MS` (20 s, late keys zeroized), caps unlock errors with a timeout copy, removes the auto-biometric prompt and starts the unlock screen in quick mode when configured; `resolveBootSurface` paints the boot fallback instead of null. Beta 3925c10 allows a 4-digit quick PIN to wrap the vault key (`QUICK_PIN_MIN_LENGTH` 4 in `packages/client-core/src/vault.ts`, `quick-pin.test`, README/SECURITY docs; the 6-character vault PIN minimum is unchanged). |
| 45 | Media picker screen (gallery / albums) | `not started` | Beta 06abc70: camera entry from picker, picker JPEG conversion (`8431dfa`), camera recording limits/metadata (`28c4780`/`4dcbfe5`), video thumb/config, media-cache GC/data saver (`e89f5dd`). `app/(app)/picker.tsx`, `lib/media-picker.ts`, `lib/media-picker-route.ts`, `components/gallery-*.tsx`. New screen in beta 5186234; depends on the media path (row 19). Beta 44f99eb turns the composer's attach menu into a sheet of 48 dp tiles and makes the camera button open the camera directly. Beta dfdf47c fixes the picker's creation-time sort (`gallerySortBy`), drops the "never writes to the gallery" copy, and sends picked photos to the gallery; beta 6fe8e20 stops the picker/composer from probing the clipboard until the user pastes. Beta 61069a9 keeps the send action pinned at the top: `lib/media-picker.ts` adds `selectionActionCopy` and `pickerSendActionCopy` (zero-selection disabled copy, singular/plural "Add photo(s)"/"Send N", uploading disables both, accessibility labels), and `picker.tsx`/`media-picker.tsx` render the fixed top action bar; unit-tested. Beta 99014ca's composer upload batching (`upload-batch.ts`: `MAX_PHOTO_ATTACHMENTS` 10, `photoBatchRoom`, `planPhotoBatch`, `SerialTaskQueue`) serializes picker/paste/share photo uploads and checks the cap synchronously. |
| 46 | Photo viewer / zoom | `not started` | Beta 06abc70: sharper previews/framing (`ce7e15c`), save_to_device/preview gating/media invalidation (`ee3487a`), video scrubber race/unmount fixes (`491db20`/`bd0faa4`/`8e7562f`), shared IG post carousel viewer (`c5f258a`/`78a9869`), hold-to-2x Reels playback. `components/ui/zoomable-image.tsx`, `lib/zoom.ts`, `components/avatar-viewer.tsx`, `components/ui/photo-action.tsx`. New in beta 5186234/651bc87: media and avatar taps open a zoomable viewer with save/share. Beta c139c30 adds the pinch close guard (`lib/close-guard.ts`, `pointers`/`onPinchEnd` in `zoomable-image.tsx`), shared by the media and avatar viewers. Beta cc1442f passes the avatar's real corner radius into the viewer so a rounded or square avatar grows into its own shape. Beta c69797f moves the pinch close guard into `lib/close-guard.ts` for both viewers so neither unmounts mid-gesture. Beta 2e6df43 bounds the pinch with a two-pointer guard (`pinchHasTwoPointers` in `lib/zoom.ts`), adds `pinchEnabled` (off still allows double-tap/drag and is a real per-device fallback) and `allowDownscaling` (default on) to `zoomable-image.tsx`, and drops the `state.end()` on finger-up that tore the handler down mid-gesture. Beta 373e557 adds `afterGesture(run)` in `lib/close-guard.ts` (a zero-timeout deferral so navigating/unmounting happens after the native gesture finalizes) and wires it through `zoomable-image.tsx`, `avatar-viewer.tsx` and `media-view.tsx`. Beta 04dd62a adds swipe-down-to-dismiss (`lib/swipe-dismiss.ts`: 120 px or 800 px/s, 240 px backdrop fade, `panOrDismiss` zoom hand-off) to both photo viewers; beta e01bb51 replaces video playback with expo-video custom controls (`video-player.tsx`, `lib/video-playback.ts`, `video-visibility.tsx`). Beta 229d76b hosts a video full-screen in the same viewer (`lib/media-viewer.ts`, `viewerSurfaceFor`/`viewerChromeShouldAutoHide`/`viewerPinchEnabled`); beta ab137b3 fixes pinch-pan in `lib/zoom.ts` (`pinchTarget` takes the start focal point so moving both fingers translates the photo 1:1 at any zoom). Beta 639aa19 freezes viewer request flags at tap and removes the blurred view-once preview (row 19 owns the policy). Beta 3581c3e adds horizontal swipe between viewable photos/clips in the full-screen viewer: `lib/media-viewer-queue.ts` (`buildViewerQueue`: chronological oldest-first from loaded messages, album items individually, skips non-image/video and unopened view-once media, key `${message.id}:${media.id}`, sender label; 48 px commit, 500 px/s flick with 10 px minimum, 10 px rubber band at ends, clamped neighbors) and `lib/media-viewer-queue-context.tsx` mounted around the chat list; `media-view.tsx` becomes a pager and `zoomable-image.tsx`/`video-player.tsx` share the drag. Beta 9f0d3aa adds `viewer-swipe-surface.tsx` and lets swipes continue while video loads; beta d05db1c defers viewer video swaps during gestures and discards partial downloads; beta ee0621a closes viewer-swipe deferral races; beta fb98791 restores the viewer strip and surfaces deferred errors after a cancelled swipe. Beta 99014ca releases one-shot (`open=1`/view-once) temp files on viewer close and unmount, discards a download that landed after unmount, and drops the cached video URI when the viewer closes so a reopen re-checks the server. Beta 0071783/73fba54/37edd9f touch media viewer: save race/gallery permission, export-guard, neutral view-once stub, responsive previews and video visibility. Beta a59194ab adds showsKeptViewOnceCopy gate for the viewer's kept view-once copy; Android 10 still needs the gallery permission (auto-save >=30). |
| 47 | Message swipe gesture | `not started` | `lib/swipe.ts` used by `components/message-row.tsx` (swipe-to-reply); new in beta 5186234. |
| 48 | Clipboard photo paste | `not started` | `lib/clipboard-image.ts` plus the composer chip/sheet row: probe with `hasImageAsync`, decode with `getImageAsync`, 16 MiB decoded ceiling, send through the gallery path; a `content://` entry is explained instead of dropped. New in beta 4ad0b26; depends on media (row 19). Beta 44f99eb shows paste as one attach tile, only when the clipboard offers an image and there is photo room, and closes the sheet before opening the picker. Beta 6fe8e20 removes automatic clipboard probing: the composer and accounts only read the clipboard when the user taps paste. Beta cfb4614 adds Android 10+ clipboard image paste through the native `ClipboardPasteModule.kt` (content URI read) and the matching `lib/clipboard-image.ts` paths. Beta a045632 adds explicit Gboard/system image-paste events in the composer: `lib/clipboard-image.ts` gains `ClipboardPasteEvent`, `IMAGE_PASTE_DEDUPE_MS` (1500 ms), `imagePasteKey`, `acceptImagePasteEvent` and `clipboardPasteEventResult`; the composer routes a focused-field image event (when not editing and with photo room) through the same staged upload path and drops duplicate source callbacks, while text/URI states keep normal paste; native adds `ImagePasteEditText`/`ImagePasteInputConnection`/`ImagePasteBridge`/`ClipboardImageStore` and `with-image-paste` plugin to advertise `image/*` only on the composer. Beta a80efb4 adds a `fingerprint` to `ClipboardPasteEvent` and makes `imagePasteKey` prefer `sha256:<fingerprint>` over the source URI (same bytes through different URIs dedupe), clears the paste stamp when the focused field subscribes, and hardens the native guards/API levels; beta 99014ca serializes composer uploads so a paste during an upload queues behind it. Beta 708494b removes the explicit Paste photo from clipboard attach tile and the JS clipboard read (`pasteClipboardPhoto`, `ClipboardProbe`, `ClipboardOffer` and `clipboardOffer` removed from `lib/clipboard-image.ts`); image paste only comes through the native keyboard/Paste-menu event path (`ClipboardPasteEvent`, `acceptImagePasteEvent`, `clipboardPasteEventResult`) and native clipboard module. |
| 49 | Mentions by name | `not started` | Beta 06abc70: mention matching/picker race/snooze gating (`ecdfd68`), virtualized all-mention suggestions (`6b4ca14`), `@all` mention-all (row 75). New in beta fea896e: `lib/mentions.ts` (index from participant ids, phone numbers, stored names and each message's own `mentions`), the composer's `activeMentions` plus `insertMentionText` completion, `mentionSnippet` in previews and reply quotes, `linkify` cut over to `mentionSegments` so an unknown token is shortened and an `@` inside a URL is never a mention. Contract: `Message.mentions: MentionRef[] \| null` (`{token, name}`, resolved at ingest) was added to `packages/contracts` and `openapi.yaml`; the Kotlin `Message` does not parse it yet. Affects rows 5 (chat text), 4 (preview) and 23 (reply quotes). The preview half shipped with row 4 in `Mentions.kt` (`mentionToken`, `mentionIndexFromRefs`, `mentionSegments`, `mentionSnippet`) and `Message.mentions` is now parsed; the composer completion, chat text accent runs and reply quotes are still open. Beta ab1dc9d adds tests only: a persisted multi-word name keeps one span in `linkify` and in a quote. Beta c73c878 adds device-contact mention suggestions: new `lib/device-contacts.ts` (`cachedDeviceContacts`, `loadDeviceContacts`, `phoneDigits`, `savedNameForPhone`), loaded lazily only when the mention picker opens, a row list with avatars and a secondary `@handle`, name or phone-digit matching, sorted by primary name capped at 6; the server fills direct-room participants from the contact book. Beta d5246a5 lazy-loads `expo-contacts` with a dynamic import only when the picker opens, marks contacts unavailable for the launch on a missing native module (older 0.6.0 APKs on OTA) or a provider/permission error for the rest of the launch, and still reads the persisted cache first; release 0.6.26 (versionCode 55). Beta 2876ab6 validates mention names through `lib/contact-names.ts` `validDisplayName` and resolves phone/LID aliases; row 49 not started. |
| 50 | Welcome / onboarding | `not started` | Beta 06abc70: YORD default onboarding gate/migration copy (`a658591`/`e814bfb`), welcome screen theme/YORD changes. New in beta fea896e: `app/(auth)/welcome.tsx` is the first-run design picker, reached from `app/(app)/_layout.tsx` when `lib/onboarding.ts` says the device never chose; `app/(auth)/_layout.tsx` exempts the route from the signed-in redirect. It hosts the appearance preview (row 34) and a Skip that writes the one-time flag. |
| 51 | Colour palettes + custom palette editor | `not started` | New in beta ab1dc9d: the palette choice splits into five user palettes (`USER_PALETTES`: graphite, moss, cobalt, violet, clay) and `modeOnly` blocks the imitation modes pin by id and the row hides; a device that stored a mode-only id falls back to graphite. `lib/palette-custom.ts` builds a sixth "custom" palette from four colours (ground, surface, ink, accent), derives every other token with the shared `readableOn`/`contrastRatio` (body ink ≥4.5:1, bubble/link/meta/badge pushed against their fills), and stores `custom\|<base>\|#ground\|#surface\|#ink\|#accent` on line 2 of `ppipac-palette.txt` so trying a stock palette does not retype four colours. `components/settings/palette-strip.tsx` (colour tiles, no names, custom last, disabled while an imitation mode owns the paint) and `palette-editor.tsx` (roles, ± tone steps, accent hue rotation) are the UI. Beta c139c30 moves the tiles to `radius.card` and the editor's steps to `control`/`compact`. Beta cc1442f adds `resetPalette()`: Reset to defaults overwrites the palette file with the default and forgets the stored custom colours. Beta 05a2323 adds the mode-only `yord` and `yord-light` palettes through `lib/yord.ts` (`YORD_DARK`, `YORD_LIGHT`, `yordPaletteColors`) and the optional YORD shell/status token fields on `PaletteColors`. |
| 52 | Share sheet intake | `not started` | New in beta 76cfa70: `app/share.tsx` (choose the chat for files Android's share sheet handed over), `lib/share-intent.ts` (one pending stash per chat, MIME-derived names, `initialUploadQueue`, `stagedGlyph`) and `lib/share-intent-native.ts` (`ShareIntentRoot`); the root layout mounts the `share` route and `app.json` registers `expo-share-intent` with `*/*` filters. Uploads ride the media path (row 19); the server now accepts any document MIME on the authenticated upload route. Beta 4c60e17 normalizes Android's share-receiver payloads (`shareIntentFromPayloads`, `fileNameFromSharedUri`, `shareIntentHasContent`) and fixes the native receiver wiring so a gallery share actually opens the share screen. Beta 603857c drops the `routed` ref so the gate waits while locked and re-pushes `/share` while the payload is pending, since the synthetic `ppipac://expo-sharing` link can replace the share screen. Beta 60620d3 sends shared text into a chat: `lib/share-intent.ts` adds `normalizeSharedText`, `planSharedSend` and `shareIntentFromSharedPayload`, and the new native `ShareIntentModule.kt`/`ShareIntentPackage.kt` reports files and text together. Beta 4217b19 adds live chat search to the share screen's "Send to" picker: `lib/chat-search.ts` (`chatMatchesQuery`/`filterChatRows`, trimmed case-insensitive title match, empty query keeps the full order), the shared `SearchField` above the list, keyboard-inset bottom padding with drag dismiss, and the `No chats match “<query>”` / `Try a different name or clear the search.` empty copy. Beta 57669ce routes the synthetic `ppipac://expo-sharing` link via `redirectSystemPath` (cold start `/`, alive `null`), adds `decideShareIntentRoute` (wait on signed-out/locked/setup/restore-failed/boot) and `pendingShareNotice` shown on login/unlock/setup/offline/entry, and adds shared `KeyboardAvoider`; beta bf8c65b shows the pending-share notice on setup and sharpens the keyboard note. Beta 99147d4 keeps stale auth redirects from clobbering the share screen: `auth-route.ts` adds the pending-share decision/precedence, quiet hidden entry/auth groups under `/share` or workspace routes, `isSharePathname`, `shouldIssueAuthRedirect`, `focusedRouteChain`/`focusedPathFromRouteChain` and the entry/auth/app layouts plus `AuthRedirect` use the live route at mount/resume; `share-intent.ts` `isShareRoute` delegates `isSharePathname`. Beta 99014ca serializes composer photo uploads (row 19); the share payload path itself is unchanged. Beta 0071783 hardens shared file names on save/share; beta 2876ab6 resolves share chat picker titles through contact-names. Beta a59194ab fixes Android 10 save permission in share/save and adds showsKeptViewOnceCopy. |
| 53 | Sender profile sheet | `not started` | New in beta c139c30: `components/contact-profile-sheet.tsx`, opened from a group sender's avatar (`onSenderPress` in `message-row.tsx` → `chat/[id].tsx`). It shows the best name (contact book, participant, stored push name, readable phone), an admin badge and Copy number, and deliberately cannot open a DM. `senderPhone`/`senderProfile` in `lib/sender-label.ts` are its pure rules; the server now fills participant names and phones from the contact book on read. Beta 055bb44 widens `PERSON_JID` in `lib/sender-label.ts` to `hosted.lid`/`hosted` (private reply) besides `s.whatsapp.net`/`lid`/`c.us`. Beta 0a22dab4 details sheet/member phones use validPhoneNumberForIdentity, whatsappCallPhone hardened against masked/LID phones. |
| 54 | Haptics + app icon | `not started` | Beta 06abc70: YORD native splash/icon colors (`3603396`), data-saver pref (row 88). New in beta 5329c4f: `lib/haptics.ts` (tap/heavy helpers honouring a strength: off/light/medium/strong), `lib/device-prefs.ts` (device-local kv for haptics and the launcher icon, never sent to the server), `lib/app-icon.ts` plus the `app-icon` native module and `plugins/with-app-icons.js` (default/brass/mono icon, switched at runtime). The port has neither haptics nor icon switching. Beta 10b4139 adds a palette-aware splash icon (`app.json`, `scripts/sync-android-icons.mjs`). Beta 2e6df43 adds the `pinchZoom` device pref (default true, only explicit false turns it off) to `lib/device-prefs.ts` and the device settings switch. |
| 55 | In-app notice | `not started` | Beta 06abc70: no stack rebuild/notice routing fixes (`115b37e`/`ad857da`), chat-nav dedupe (row 83). `components/in-app-notice.tsx` + `lib/notice-copy.ts`: one auto-dismissing (5 s) message banner with the sender's avatar, a swipe-up dismiss and a tap that opens the chat. Beta 5f11826 reworks its gesture and copy. Distinct from FCM notifications (row 32). Beta 0a22dab4 noticeChatTitle/noticeMessageLine resolve chat title and sender through contact-names (NoticeContactOptions). |
| 56 | App dock | `not started` | Beta 06abc70: experimental feed + chat-nav dock entries (`c6e3eb2`/`113a0b8`). New in beta 2d28ffc/2af68a8: `components/app-dock.tsx` is a bottom dock (messages, clip pal, settings, account) whose indicator springs between items, `lib/app-dock.ts` is the pure route→item rule and the unread count, beta a3bdb7e draws clip pal's own avatar, and beta 56b4174 makes the badge count what the inbox shows. Beta bca60ef moves clip pal's dock avatar to `components/clip-pal-avatar.tsx`. Beta 2568789/ef62fc7 replace the dock with a floating Spotlight capsule whose active item expands, and beta f557d92 skips muted chats in the dock's unread badge total. Beta a1b5563 adds `DOCK_ORDER` and dock dragging plus content tab swipe (row 58); beta 373e557 stabilizes the drag gesture finalization; beta 05a2323 adds YORD's dock material via `lib/dock-tokens.ts` (`dockTokensFor`: shell surface, shellLine hairline, accentTint15 pill, shellText inactive icons, white active label), with ppipac keeping the existing capsule. Beta c73c878 changes `dockUnreadCount` to count chats with unread > 0 instead of summing messages. Beta 7bf684c gives the dock clip pal's bundled artwork avatar (row 15). Beta 6ab091f uses the new clipspace-web clip pal artwork and backdrop `#131F1A` in `clip-pal-avatar.tsx`, shared with the dock. |
| 57 | Crash report | `not started` | New in beta 2e6df43: `lib/crash-report.ts` records the last uncaught JS error on the device (`ppipac.lastCrash.v1`: message 500 chars, stack 4000 chars, epoch ms, fatal flag), `installCrashHandler()` in `app/_layout.tsx` chains the previous handler, `formatCrash()` builds the copy text (`Fatal:`/`Error:`, ISO stamp, stack), and Settings → This device shows the last error / Tap to copy / Copied with the message (or "None"/the empty line). No upload; device-local pref only. |
| 58 | Tab swipe navigation | `not started` | New in beta a1b5563: `lib/tab-swipe.ts` (`SWIPE_SLOP` 12, `SWIPE_COMMIT_DISTANCE` 48, `SWIPE_COMMIT_VELOCITY` 500, `SWIPE_FLICK_MIN_DISTANCE`, `SWIPE_FOLLOW` 0.35, `SWIPE_FOLLOW_LIMIT` 40, `SWIPE_RUBBER_LIMIT` 10, `swipeDirection`, `adjacentTab`, `swipeTarget`, `swipeDragOffset`) and `components/tab-swipe.tsx` wrap the content of the primary destinations plus a dock drag; the order is `DOCK_ORDER` (`messages`, `clipPal`, `settings`, `account`) and the ends clamp, never wrap. Beta 373e557 stabilizes the swipe/dock gesture finalization. Beta ab137b3 replaces the axis thresholds with `swipeActivation(dx,dy,slop)` (vertical ties fail, horizontal dominates activates), adds `swipeCommitMs` (120–220 ms scaled by remaining distance), and adds `rubberBand()` to the sheet rule (row 6). |
| 59 | Leave group from conversation sheet | `not started` | New in beta c336eb0: `lib/leave-group.ts` (`canLeaveGroup` excludes direct chats, channels and clip pal; `planLeaveGroup` confirm dialog "Leave <title>?" / "You will stop receiving messages from this group." / Cancel, Leave; `applyChatLeft` optimistically drops the row), `app/(app)/index.tsx` adds the action to the inbox conversation sheet with a busy state and restores the row with the bridge's reason on failure, `api.leaveGroup` posts `POST /api/v1/chats/{id}/leave` (contract: 200 `{ok:true, chat_id}`, `Chat.left_at` optional; the old `/chats/{id}/group/leave` stays server-side). |
| 60 | Gen Z mode | `not started` | New in beta 87a5cb2: `lib/gen-z-mode.ts` (`GEN_Z_STORE_KEY` `ppipac.genZMode.v1`, `{enabled, asked}`, `parseGenZState`, `shouldAskGenZ`, `answerGenZ`, `setGenZEnabled`; default off, not asked), `lib/gen-z.ts` (live kv store), `components/gen-z-prompt.tsx` (first-login modal mounted by the inbox: "Gen Z mode?" / "Emoji reactions and the emoji picker use the Gen Z set. You can turn it off in Settings." / "Yes, fire 🔥" / "No thanks"; either answer sets `asked`), and the Settings appearance switch (`Appearance → Gen Z mode`). `lib/emoji-palette.ts` ships the default and Gen Z quick/grid emoji sets; beta 03a6260 switches the reaction picker's quick row and gallery to the active palette; beta f8ad497 adds the server/clip-pal Gen Z voice through the new contract preference `messaging.gen_z_mode` (default false, `PREFERENCE_KEYS`). Beta 7b54695/917bd0e add `singleEmojiMemes` (default true, active only inside Gen Z mode) to the Gen Z record, a device-local switch in the Emoji settings section, and the bundled single-emoji meme captions (new row 65). Beta 99147d4 adds `lib/gen-z-emoji.ts` (`GEN_Z_QUICK_EMOJI`, `GEN_Z_EMOJI`) and switches the Gen Z emoji palette; beta 7dd9adb draws the appearance hint from `GEN_Z_QUICK_EMOJI`. Beta b9860d0 boosts Gen Z in the clip-pal server prompt and 0f6ce45 lets clip pal read local-chat photo attachments with a vision fallback, server-side only. Beta 329a3c5 rewrites the Gen Z locale copy only (DMs/lots of emoji); no mode logic change. |
| 61 | Settings → Feedback | `not started` | New in beta 5e8a2ab: `components/settings/feedback-section.tsx` adds a "Send feedback" settings row (`Email jachym@solta.tech` subtitle) that opens a sheet with a multiline "Your message" field, the context line ("Included with your message": `ppipac <version> (<build>) · <platform>`), "Open mail app" (prefilled `mailto:` to `jachym@solta.tech`), "Copy message" (body plus `To:` line; 2.5 s "Copied" note), error notice when no mail app handles the URI or copying fails, and Cancel. `lib/feedback-mailto.ts` holds the pure rules: `FEEDBACK_EMAIL`, `NO_MAIL_APP_MESSAGE`, `isFeedbackMessageReady` (non-whitespace), `feedbackContextLine`, `feedbackSubject` (`ppipac feedback — v<version> (<build>)`), `feedbackText` (message, rule, context), `feedbackClipboardText`, `buildFeedbackMailto` (null on empty; every parameter `encodeURIComponent`), `feedbackPlatformLabel` (Android release/API, iOS, Web). Registered in `lib/settings-sections.ts` (`feedback`, group app, title Feedback, summary "Email the author") and `lib/settings-search.ts` keywords; `SettingsRow` gains an optional muted `subtitle` row. Uses the system mail app/clipboard, no server API or contract change. |
| 62 | Experimental Instagram feed / reels | `not started` | Beta 06abc70: multi-platform feed extends this row to new row 79 (TikTok oEmbed, feed mix/cache/actions), Reels pager row 80, Stories row 81, TikTok chats WebView row 82; per-session personal-session gate and Instagram like/save endpoints (`1659020`/`ee582ff`/`e4eb145`/`89af7dd`). New in beta 95fff2f/f5ee765/0effcc2: `app/(app)/experimental/instagram.tsx`, `components/experimental/instagram-feed.tsx`/`instagram-reels.tsx`, `lib/experimental-instagram.ts`, client reads `GET /api/v1/accounts/:id/instagram/feed` and `/reels` through `guardedInstagram` (401 stays an Instagram reconnect, never a ppipac sign-out), device-local `experimentalInstagramFeed` pref (off by default, `lib/device-prefs.ts`), Settings → Experimental (`components/settings/experimental-section.tsx`, `settings-sections.ts`/`settings-search.ts`), read-only; server routes + `services/bridge-meta` `instagram-user/browse.ts`/`session.ts` and fixtures. Beta 0effcc2 adds all experimental copy (10 locales), 405/501-only unsupported handling and review fixes. Beta 9f6039d adds a `disabled` prop to the shared `SettingsRow` for experimental gating (subtitle/accessibility updated). No contract file change. Beta e4eb145/89af7dd add the personal-session gate: `isPersonalInstagramAccount` uses `mode`, else the capability shape, and treats a non-connected account as potentially personal; `instagramFeatureGate` checks `toggle-off` first; `mergeInstagramPage` lets an empty page with a fresh cursor continue while all-duplicate/repeated/null cursors stop; the personal-session-required copy and 409 handling are added. Beta 23ac662 documents the feed/reels endpoints and schemas in `packages/contracts`/`openapi.yaml`; beta 4cab7a7 removes their 403 response. Beta 553783b hardens bridge-meta Instagram session startup/events: an Instagram request timeout (15 s default), serialized event handling (`EVENT_CONCURRENCY` default 1), and starting a session without waiting for inbox sync; no feed/reels client shape change. Beta 48d403a hardens the personal-session gate and reels loop, adds an experimental Instagram error boundary and retry states with two `experimental.error.*` keys per locale; no contract shape change. |
| 63 | Link previews in chat | `not started` | New in beta 8898cba: `components/link-preview-card.tsx`, `lib/link-preview.ts` (`previewUrlForMessage`, `chatAllowsLinkPreviews`: muted/archived/left/snoozed chats and chats whose metadata has not loaded stay quiet), `lib/link-preview-client.ts` (cached title/description/image/domain fetch), `message-row.tsx` (card in a text bubble, no time hug), `chat/[id].tsx`; server `GET /api/v1/link-preview` (`apps/server/src/link_preview.rs`, 1365 lines) — route has no `packages/contracts`/openapi entry yet. Beta ce601a3 proxies preview images/favicons through the server (`GET /api/v1/link-preview/image?url=`, bearer auth, SSRF guard, allowlisted image types, 30-min cache; documented in `docs/API.md`, still no `packages/contracts`/openapi entry), adds a 10 s fetch timeout, 100-entry failure cache and cooldown helpers (`linkPreviewFailureRemaining`), builds the authenticated proxy image source (`linkPreviewImageSource`), forwards long-press to message actions and retries a failed card after the cooldown. Beta 23ac662 now documents both endpoints and the `LinkPreview` schema in `packages/contracts`/`openapi.yaml` (beta 4cab7a7 adds 404 responses), and beta 99014ca adds `clearLinkPreviewCaches()` on logout/account/server change. Beta d33444e detects bare domains and hardens link-preview extraction/format/card (link-preview.ts +204 lines). Beta fb5ca7f1 Unicode-aware link boundaries + IDN/punycode hostnames; 0957ec79 server link-preview hardening. |
| 64 | Chat media tab | `not started` | New in beta 6cebeb5, polished in beta f1ab3a0: `components/chat-media-tab.tsx` (joined to the details sheet as its Media tab, tap jumps to the message and opens the viewer), `lib/chat-media.ts`, `chat/[id].tsx` `onOpenMessage`, `lib/api.ts` `chatMedia()`. Contract: `GET /api/v1/chats/{id}/media?kind=all\|photo\|video\|sticker\|link\|file\|audio&before=&limit=1..200` → `ChatMediaPage { items, has_more, next_cursor, counts }`; `ChatMediaItem` carries `message_id/kind/sender_id/sender_name/timestamp/media_id/media_kind/mime_type/file_name/size_bytes/duration_ms/thumbnail_available/text/url/label`, `counts` covers the whole chat per filter. Hidden tombstones, deleted, view-once and ephemeral media never appear; links deduped per chat and labelled by host; newest first. No longer treats 404 as an older server (only 405/501), keeps last counts while refetching, busy rows disabled. Beta d33444e extracts links via shared `findLinks` (bare domains promoted to https://); beta 2876ab6 touches the media tab titles through contact-names. Beta 0a22dab4 chat-media-tab sender labels use senderDisplayName/directory. |
| 65 | Jumbo emoji + Gen Z emoji memes | `not started` | New in beta 7b54695/917bd0e: `lib/emoji-size.ts` (`classifyEmoji`, `countEmoji`, `emojiSizeTier` single/few/many, `EMOJI_SIZE` 64/78, 40/50, 24/31, BMP default-emoji vs VS15/VS16, keycaps, flags pairs, ZWJ/tag/skin-tone clusters, JS whitespace), `lib/emoji-memes.ts` (36 bundled single-emoji captions, variation/skin-tone-insensitive `bareEmoji`), `message-row.tsx` (jumbo glyph tiers, single-emoji pop/pulse, Gen Z meme sticker layout, bare emoji bubble drops box/padding), `components/settings/emoji-section.tsx` (Emoji settings cluster with Gen Z emoji-memes switch), `lib/gen-z-mode.ts`/`gen-z.ts` (`singleEmojiMemes` default true, active only when Gen Z mode on). Rows 5/34/60 touch it; no contract change. Beta 99147d4 adds `lib/emoji-catalog.ts` (full catalog with names/keywords/Czech aliases, groups and `bareEmoji`/`emojiEntry`), `lib/emoji-search.ts` and `lib/emoji-memes.ts` normalization; beta 7dd9adb adds `lib/emoji-grid.ts` metrics and qualifies/fixes catalog/palette/meme entries; beta 8260cbe groups reaction chips by `bareEmoji`. Beta e4eb145 switches reaction-chip grouping to `reactionEmojiKey` (variation selectors only; skin tones stay distinct) while `bareEmoji` remains the meme key. |
| 66 | Private replies | `not started` | New in beta ef99627/055bb44/4cab7a7: `POST /api/v1/chats/direct/from-message` `{message_id}` opens or reuses the 1:1 direct chat with an incoming group message's sender (own vault, group only, live incoming other-person message, idempotent, reuses direct chats through LID/PN aliases, `400`/`404`/`409` refusals); additive `Capabilities.private_reply` is true only for WhatsApp. `lib/private-reply.ts`: `privateReplyUnavailableReason`/`canReplyPrivately` (not group, deleted, not incoming, missing sender, self, non-WhatsApp source, capability disabled, non-person JID), `privateReplyErrorKey` (`unsupported_capability`/409 and 400/404 copy), `quoteForPrivateReply` (plain-text `> Name: …` prefix with newline quoting, nothing for view-once/deleted/empty text). `message-actions-sheet.tsx` Reply privately row, `chat/[id].tsx` opens/reuses the chat, invalidates chats, prepends the quote to the opened chat's draft (cross-chat `reply_to` is rejected by the server, 400) and shows `chat.directStarting` while busy; copy `chat.replyPrivately`, `chat.replyPrivatelyUnsupported`, `chat.replyPrivatelyUnavailable`, `chat.replyPrivatelyFailed` in every locale; `lib/api.ts` `openDirectChatFromMessage`. Cross-chat reply rejection: `POST /chats/{id}/messages` 400 `reply_to must belong to the same chat`. Beta 9604a4e hardens `quoteForPrivateReply` (sender label collapsed to one line with control characters stripped, 80-char cap and "Unknown member" fallback; quoted body CRLF-normalized, control characters stripped, each line prefixed `> `, 500-char cap with ellipsis) and adds idempotent `prependPrivateReplyQuote(existing, quote)`; `chat/[id].tsx` uses it when prepending the quote to the draft and clears the quote notice. |
| 67 | WhatsApp call action + call message rows | `not started` | Beta 06abc70: Instagram video call events (`8f87923`/`5d401a4`/`6d0644f`/`ef39342`) with `CallMessageStatus = started|answered|ended|missed|declined` in `MessageRawMetadata.status`; call notice rows/copy. New in beta 4073b37 + 7157e90 (plus i18n beta e6e6db4): server bridge event envelope `kind: "call"` with `CallEvent` (`call_id`, `chat_remote_id`, `sender_remote_id`, `timestamp`, `status` `offer\|ringing\|preaccept\|accept\|reject\|timeout\|terminate\|transport\|relaylatency`, `is_video`, `is_group`, `offline`, optional `caller_phone_number`/`latency_ms`); the server maps `timeout\|terminate` to `missed`, `reject` to `declined` and `accept` to `answered` and ignores the other statuses; terminal calls become `MessageKind.Call` messages (`remote_id = call:<call_id>`, outcome rank `answered` > `declined` > `missed` keeps the higher-ranked outcome and `terminate` never downgrades an existing ranked status, the locked-vault queue parks one push and replays it with notifications off), notification title Missed/Declined/Call and body `<caller> · Video call\|Call`; `raw_metadata` is `{call_id,status,is_video,is_group,caller_phone_number?}` with the mapped status. Mobile: `lib/call-message.ts` (`callMessageInfo` defensive parse with `answered` fallback, `callMessageLabelKey` for missed/declined/answered + video), `lib/whatsapp-call.ts` (`dialablePhone` min 6 digits, `whatsappCallUrl`/`telUrl`, `openWhatsAppCall` wa.me then tel fallback, `whatsappCallPhone` resolves a direct WhatsApp peer from participants, phone-shaped title, incoming call metadata and contacts), `message-row.tsx` `CallNotice` (phone/video icon, caller · label · time, unanswered accent), `chat-preview.ts` phone/video glyph, `format.ts` `messageSnippet` call label, chat header/contact profile/details sheet Call actions, copy `call.button`, `call.missed`, `call.declined`, `call.answered`, `call.videoMissed`, `call.videoDeclined`, `call.videoAnswered`. No packages/contracts shape change (`MessageKind` already includes `call`). Beta 2876ab6 updates `lib/whatsapp-call.ts` and adds call tests (contact-name-aware call rows). Beta 0a22dab4 whatsapp-call dialablePhone rejects masked/bare-LID, title phone requires validPhoneNumber, contact lookup includes title. |
| 68 | Shared Instagram reel links + inline reel playback + Reels inbox entry | `not started` | Beta 06abc70: shared Instagram post carousel viewer (`c5f258a`/`78a9869`), `InstagramPostMedia` and save_to_device from the post viewer; Reels mode remembered across restarts (`edd5d5b`), hold-to-2x playback (`486dafd`), scrubber fixes. New in beta 7a0a236, 8de97b9, 57d0c02, 02689a6 (extends row 62): contract `GET /api/v1/accounts/{id}/instagram/media?url=` → `InstagramMediaResponse { items: [InstagramReelItem] }` (exactly one item); the server extracts a shortcode only from instagram.com/www/m hosts and `/reel\|/reels\|/p\|/tv/<5..32 [A-Za-z0-9_-]>` with no credentials/port, rejects other URLs with 400, maps a bridge 404 to `Instagram media not found.`, and keeps the browse 409/429/502 mapping; `lib/api.ts` `instagramMedia(url, accountId)` goes through `guardedInstagram` (missing account 409 `instagram_account_missing`, unplayable 404 `instagram_media_not_playable`). Mobile: `lib/instagram-reel-link.ts` (`instagramReelShortcode`/`isInstagramReelUrl`, `normalizeInstagramMediaResponse` requiring an https video URL and dropping a bad thumbnail, `instagramReelErrorKind` session-expired/personal-session/rate-limited/not-found/offline/unavailable, `reelInlineShouldPlay`); `components/instagram-reel-card.tsx` renders an inline card in text bubbles via `link-preview-card.tsx` (poster/title from the link preview, lazy media resolution on tap, 236 px card, inline muted looping video with play/pause/mute, shared playback arbiter, pauses when scrolled out/backgrounded/unfocused, error/open-link fallbacks, long-press message actions); `lib/video-playback.ts` exports `sharedPlaybackArbiter` shared with `video-player.tsx`; `lib/experimental-instagram.ts` `parseInstagramTab`/`reelsEntryVisible`; the experimental Instagram screen syncs the `tab` param; the inbox FAB adds the `reels.open` ("Reels") entry when experimental Instagram is enabled; `reels.*` copy keys in every locale. Beta fb5ca7f1 Unicode link boundaries affect shared reel link extraction. |
| 69 | Offline outbox (auto-send on reconnect) | `ported` | New in beta 06abc70 (`211b079`, `7fd7801`, `2748f1e`, `dbd79a7`, `5d7db89`, `58ab64d`, `51a53a0`, `78bac86`, `9b7dd8e`, `f94a720`, `56b6d61`, `13a7d81`): `lib/outbox.ts` (queued/uploading/sending/sent/failed/paused_locked; 2/5/15/60 s backoff, 200 entries/512 MiB caps, failure classifier with paused/permanent/retryable precedence, strict per-chat FIFO with independent chats, quota, transitions, local-media marker, server `send_error` parser), `outbox-store.ts` (per-user JSON `ppipac.outbox.v1:<userId>`, media copies, serialized writes/rollback/epochs/orphan GC), `outbox-runner.ts` (single-flight upload-once/send, 201 failed handling, pause/resume, retry), `outbox-runtime.ts`/`use-outbox.ts`/`outbox-bridge.tsx`/`offline-banner.tsx` (auth/connectivity/foreground triggers, queued/locked banner with Send now, copy keys `offline.outbox*`), composer/chat pending queue integration. Also send idempotency `client_id` in bridge-chat/meta/server (`58ab64d`..`f94a720`). Ported in this commit (pure rules only): `Outbox.kt` carries `lib/outbox.ts` (the 2/5/15/60 s backoff and attempt stamps, failure classification with paused/permanent/retryable precedence and `http_NNN` codes, send-error code/text/metadata from `raw_metadata.send_error`, local-media marker encode/decode with legacy fallback, stable creation order with strict per-chat FIFO selection/wake rules, enqueue client-id/content/media duplicate checks with `findDuplicateOutgoingSend`, 200-entry/512 MiB quota, all status transitions incl. pause/resume/requeue/reset-stale and media patching, counts, and send-body assembly), plus `Message.pending_media_id`/`raw_metadata` parsing for duplicate and send-error checks; unit-tested in `OutboxTest`. Still to port for row 69: `outbox-store.ts` persistence/media copies, `outbox-runner.ts` upload-once/send/pause/retry loop, `outbox-runtime.ts`/UI wiring, and composer pending-queue integration. Ported in this commit (row 69 complete): `OutboxStore.kt` carries `outbox-store.ts` (per-user `ppipac.outbox.v1:<userId>` JSON document with own pure codec, media copies under `outbox/<entryId>/<fileName>`, serialized write mutex, rollback on persist failure, epoch guard on enqueue vs clear, duplicate/quota precheck, stale uploading/sending reset, orphan GC, persist error + retry, `FileOutboxKv`/`FileOutboxFs` Android adapters); `OutboxRunner.kt` carries `outbox-runner.ts` (single-flight global creation order with strict per-chat FIFO, upload-once + persisted media id + `media_uploaded`, send with stored client_id, retryable 2/5/15/60 s backoff timer, permanent failed, paused on auth/vault lock, resume/retry, 201 failed row retry without duplicate or reconcile when remote id exists, media-missing permanent failure, persist-failure bounded backoff); `OutboxSupport.kt` carries upload-asset translation, local-media retry input and the four cache/chat-row reconcile functions; `SpikeViewModel` hosts the Android runtime (auth bind/account switch clear, vault-lock pause, connectivity-online kick, foreground wake/retryPersist, outbox result reconciliation into open/cached logs and inbox rows, offline local-asset staging + automatic outbox enqueue on send, outbox-aware retry for queued/failed rows and local media markers), `OfflineBanner` shows queued/locked counts with Send now/Retry, and `ChatScreen` draws the `Sending attachment` placeholder; unit-tested in `OutboxStoreTest` and `OutboxRunnerTest` (existing `OutboxTest` covers the pure rules). Delete-message cancellation waits on row 24 (no delete action yet); JPEG preparation wiring stays row 19; foreground banner/auth-status wiring is simplified because the port keeps no stored session. |
| 70 | Pin messages to chat | `ported` | New in beta 06abc70 (`bc494cd`, `d9909e8`, `e46d8e5`, `f87fa8d`, `b0afdcc`, `1c61ad4`, `72ca15d`, `8670f47`): contract `PinnedMessageSummary {id, sender_id?, sender_name?, snippet, kind, pinned_at, pinned_until, pinned_by?}`, `Chat.pinned_messages?` (active <=3, newest first, view-once captions excluded), `Message.pinned_at/pinned_until/pinned_by`, `POST/DELETE /api/v1/messages/{id}/pin` (`pinned`, `duration_seconds` 86400/604800 default/2592000; errors `pin_limit`/`unsupported_capability`/`forbidden`), `capabilities.pin` (WhatsApp true); mobile `lib/pinned-message.ts`, pinned banner in chat, `components/pin-duration-sheet.tsx`, message action row + duration sheet, realtime pin events/refresh, flat message actions without More/Less. Beta 2876ab6 validates pinned author names through `lib/contact-names.ts` (`validDisplayName`/`validPhoneNumber`, LID self-number rejection, contact directory lookup); row 70 not started. Ported in this commit (row 70): `PinnedMessage.kt` carries `lib/pinned-message.ts` (24h/7d/30d durations with 7d default, capability/state eligibility, expiry-aware `isPinActive`/`isMessagePinned`, newest-first max-3 `activePins`, banner index step/clamp, contact-name-aware `pinAuthorName`, `pinSnippet`, optimistic summary + 120-char truncation, upsert/remove, `pinsAfterMessageUpdate` with reference identity, server/offline error copy); `ContactNames.kt` ports the shared `lib/contact-names.ts` subset used by pin/sender identity (masked-placeholder rejection, valid display names/phones, identity lookup keys/map, phone-from-identity); `Models.kt` parses `PinnedMessageSummary`, `Chat.pinned_messages` and `Message.pinned_at/until/by` (plus `Message.remote_id`), cache v11 round-trips the pin fields; `Api.kt` adds `POST /messages/{id}/pin` (body: pinned/duration_seconds), `DELETE /messages/{id}/pin` and `GET /messages/{id}/context`; `SpikeViewModel` applies optimistic pin/unpin with rollback + `pinErrorMessage`, updates the chat summary list and open/cached message row, refreshes pins from realtime `message.updated` via `pinsAfterMessageUpdate` and preserves absent `pinned_messages` on `chat.updated`, and jumps to a loaded row or fetches context once for an unloaded pin (3200 ms highlight, gone notice); `ChatScreen` draws the pinned banner (author/snippet, ‹ n/N › cycling, unpin close), expiry clock, pin duration bottom sheet and the pin/unpin action row on bubble long-press (the rest of the message actions sheet stays row 7), highlights the jumped bubble and shows the pin indicator in the bubble meta; unit-tested in `PinnedMessageTest` (cache round-trip included). Capability gating uses the WhatsApp-like source assumption until row 43 lands; pin jump scrolls the target row into view rather than centering it; no Compose UI test exists so screen wiring is not unit-covered. Flipped `stale` by beta 0a22dab4: shared contact-names validation/phone rules changed (pinAuthorName/identity lookups use it). Re-synced in this commit (row 70 back to ported): `pinAuthorName` validates the phone fallback through `validPhoneNumberForIdentity`, so a LID echoed as its own phone or a bare LID blob is rejected and the banner falls back to Unknown member; unit-tested in `PinnedMessageTest`. |
| 71 | Custom in-app camera | `in progress` | New in beta 06abc70 (`c4d5c89`, `28c4780`, `4dcbfe5`, `e8f224e`, `9154ea4`, `ce7e15c`): `app/(app)/camera.tsx`, `lib/camera.ts`/`camera-route.ts`, photo/video capture with recording limits/metadata/cleanup, camera entry from composer/gallery, Android ultra-wide lens (`9154ea4`), black-preview remount fix, sharper chat previews/framing/session send errors. Ported in this commit (pure rules + bridge): `Camera.kt` carries `lib/camera.ts` (constants, frame fit, photo resize target, lens chips/platform gate, access state, flash cycle, mode/zoom/pinch, recording clock/elapsed/progress/duration/size abort, cleanup URI, photo/video capture mapping, `captureToUploadAsset`/`uploadAssetToCameraCapture`); `CameraRoute.kt` carries `lib/camera-route.ts`'s pending-slot/join/clamped-limit/cancel/navigation-failure semantics; unit-tested in `CameraTest`. Still open for this row: CameraX in-app preview/photo/video controls/review screen, composer/gallery camera entry, review/send wiring; no CameraX dependency is on the sanctioned toolchain, so the screen is not drawn yet. |
| 72 | Snapchat experimental source | `in progress` | New in beta 06abc70 (`e0f9d29`, `4e15751`, `54bd090`, `9c2d019`, `fc09804`, `462531c`, `93ddd80`, `8e4cefc`, `a50912c`, `72142a7`, `f2b5b85`, `6703c06`, `f28685a`, `2ff6614`): contracts `ChatSource` adds `snapchat`, `SOURCE_METADATA.snapchat` (text/media/replies, other capabilities false), bridge `/login/start` (`browser_required`, `login_url`, `user_agent`, `cookie_domains`) and `/login/verify` cookie/storage-state input, `BRIDGE_TOKEN_SNAPCHAT`, `lib/snapchat-session.ts` cookie parsing/expiry/auth classification, `components/snapchat-login-sheet.tsx`, accounts/add-apps Snapchat row, server-side snapchat-bridge sidecar (send idempotency, receipts, self-message sync, logout drains). Ported in this commit (pure rules): `Snapchat.kt` carries `lib/snapchat-session.ts` (constants/copy, host allow-list + navigation classification, auth paths/login/signed-in URL detection, cookie origins/expiry parsing, cookie normalization/harvesting with __Host- pinning and expiry drop, auth-cookie presence, sign-in readiness, web session/verify request, login config defaults/validation, bridge error/code/account-failure copy, secret redaction/issue line, recovery state machine, probe parsing); unit-tested in `SnapchatTest`. Still open for this row: Snapchat login sheet WebView + cookie reader/clear, accounts/add-apps Snapchat row, `snapchat` capability metadata wiring, deep-link/callback handling; page probe script injection string not ported yet. |
| 73 | Google Drive encrypted backup | `in progress` | New in beta 06abc70 (`7af7925`, `55be8cb`, `2393920`, `342c795`, `14b9d77`, `a37a494`, `fa003a4`, `249789e`): contract `/api/v1/backup/drive/{status,connect,disconnect,run,settings,backups,callback}` with drive schemas/errors (`plain_mode_unsupported`, `drive_not_configured/not_connected/unavailable`, `reconnect_required`, `invalid_return_to`, `invalid_oauth_state`, `archive_failed`); `components/settings/drive-backup-section.tsx`, `lib/drive-backup.ts`, `drive-callback-pending.ts`, encrypted per-user vault backups OAuth return_to allowlist and locked callback deep link (row 36), auto/media/retention settings 1..100. Ported in this commit (pure rules): `DriveBackup.kt` carries `lib/drive-backup.ts` + `drive-callback-pending.ts` (callback param/query parsing and toast keys, stable error-code copy map/guards, Google HTTPS auth URL guard, relative/absolute backup time and size formatting, retention 1..100 parse/step, status/list normalization with contract defaults, backup-finished detection, callback pending serialization/parse/settings-path/remember gate + storage seam); unit-tested in `DriveBackupTest`. Still open for this row: `/api/v1/backup/drive/*` API wiring, Settings backup section UI/deep-link callback handling, auto-backup triggers and the native/webview OAuth flow. |
| 74 | Custom emoji reaction palette | `not started` | New in beta 06abc70 (`8ea9f9f`, `057ec4f`, `1d0c4f9`, `aebc680`, `4a6f63d`): preference `messaging.custom_emoji_palette` string JSON `{enabled, quick <=6, emojis <=120}` (entry <=64 bytes/no control chars, total <=8192 bytes), `components/settings/emoji-palette-editor.tsx`, `lib/custom-emoji-palette*.ts`, reaction gallery/actions integration, logout/account reset. |
| 75 | Mention all (@all) | `not started` | New in beta 06abc70 (`592c441`, `7281ce1`, `a80629a`, `6b4ca14`, `36feb4d`): contract `mention_all?: boolean` send field and `raw_metadata.mention_all`/`mention_jids`, WhatsApp groups only, composer tag-everyone affordance, virtualized suggestion list showing all mentions, server/bridge mention-all handling and caption retry metadata. |
| 76 | SMS channel gateway | `not started` | New in beta 06abc70 (`0741e85`, `94ae948`, `e7e5c0a`, `254d3bf`, `b2bc51a`): contract `ChatSource` adds `sms` + `SMS_SOURCE_ID`/`SMS_SOURCE_METADATA` (text-only, no credentials) and `/api/v1/sms/{status,devices,devices/revoke,heartbeat,commands,commands/{id}/claim,commands/{id}/ack,inbound,chats}`; native Android SMS module (`apps/mobile/modules/sms/android/**`: store/sync/sender/scheduler/receiver/http/secrets), `app/(app)/sms-setup.tsx`, `sms-new.tsx`, `lib/sms.ts`/`sms-native.ts`/`sms-display.ts`, SMS source tile and chat rows, phone-as-gateway registration/heartbeat/commands/inbound, device revoke on logout. Beta 2876ab6 updates `lib/sms-display.ts` to use `lib/contact-names.ts` title resolution. |
| 77 | Per-chat notification levels | `not started` | New in beta 06abc70 (`fc4384e`, `8f875bf`, `42f4963`, `404905f`, `af372d7`, `a28d4d6`, `ecdfd68`): contract `Chat.notification_level?` `all|mentions|none`, `ChatPatch.notification_level?` wins over legacy `muted`, `PatchChatResponse.mute_result: MuteResult|null` `{applied, platform_mode?, reason?}` (`unsupported_source`, `mentions_only_unsupported`, `bridge_error`); `components/notification-level-sheet.tsx`, `lib/notification-level*.ts`, inbox action row + chat-row "Mentions" chip, realtime patch/snooze propagation, server/bridge mute-mode routing. |
| 78 | Unified New chat + directory search | `not started` | New in beta 06abc70 (`ccf322b`, `1dae74e`, `4f5165b`, `73a9fc4`, `a42b5b5`, `8d496ab`, `f1f66a5`, `cfd0d19`, `97906c2`, `59c34cd`, `6ef6389`, `2e11448`, `a313403`, `4c257db`): contract `GET /api/v1/directory/search?q=&source=&limit=` -> `{status, query, partial, contacts: DirectoryContact[]}` (action open/create/existing_only, existing_chat, chat_id?, remote_id?, thread_id?, user_id?, username?, phone?) and `POST /api/v1/chats/direct/start` -> `{status, chat, chat_id, created, needs_send?, has_more?, contacts_has_more?}`; `app/(app)/new-chat.tsx`, `lib/new-chat.ts`, `directory-normalize.ts`, shared search field, SMS prefill/maxLength/send-ready identifiers, stale-label gating, inbox FAB/New chat replacement for DirectSheet. Beta 0957ec79/6cf72ca6 server directory search hardening + diacritic tests. |
| 79 | Experimental multi-platform feed | `not started` | New in beta 06abc70 (extends row 62; `c6e3eb2`, `e6d5956`, `ee582ff`, `1659020`, `b186f7d`, `02e578b`, `a2a4670`, `b0750db`, `ce4231a`, `ee3487a`): `app/(app)/experimental/feed.tsx`, `lib/experimental-feed-source.ts`, `feed-mix.ts`, `feed-cache.ts`, `feed-media-store.ts`, `feed-actions.ts`, multi-platform feed model/mix algorithm, dock/settings entry, TikTok curated feed via oEmbed (`GET /api/v1/tiktok/oembed?url=`), post actions/save/download, data-policy/cache-integrity gating, feed filter button. |
| 80 | Experimental Reels full-screen pager | `not started` | New in beta 06abc70 (`4a20988`, `ce32b05`, `c0ead41`, `7ac24ea`, `486dafd`, `edd5d5b`, `491db20`, `bd0faa4`, `8e7562f`): `experimental-reels.tsx`, `lib/experimental-reels.ts`, `reels-hold-speed.ts`, TikTok/IG-style full-screen pager, clean overlay, big flying heart, scrubber races/unmount fixes, remember Reels mode across restarts. |
| 81 | Instagram Stories tray + viewer | `not started` | New in beta 06abc70 (`33cceb9`, `a4f1e4d`, `4e164d5`, `38922e8`, `9d64038`, `d05ac07`): contracts `GET /api/v1/accounts/{id}/instagram/stories` + `?user_pk=`, `instagram-stories.ts`, `experimental-stories-tray.tsx` + `experimental-stories-viewer.tsx` in the Experimental feed, profile pictures, swipe navigation, reduced motion and timing fixes. |
| 82 | Experimental TikTok chats WebView fallback | `not started` | New in beta 06abc70 (`f0ab7f4`, `3ce709c`, `8c86b12`): `app/(app)/experimental/tiktok-chats.tsx`, `lib/tiktok-webview.ts` + `tiktok-webview.test.ts`, navigation policy routing all TikTok WebView schemes, replaces unsupported TikTok DM actions with a WebView fallback. |
| 83 | Chat navigation stack | `not started` | New in beta 06abc70 (`113a0b8`, `115b37e`, `ad857da`): `lib/chat-nav.ts`, layout/screens wiring to dedupe chat screens in the navigation stack, anchor notification-opened chats on the inbox, avoid rebuilding the stack for an in-app notice on the active chat. |
| 84 | Sender avatar prewarm/retry/composite | `not started` | New in beta 06abc70 (`f027dfd`, `1c3095e`, `3b73043`, `7ef5820`, `794de0`, `fb7df57`, `a948fe1`, `9cacc95`, `81b85e7`, `1867481`, `b7031ba`, `f251b68`): server prewarm/stale-refresh sender avatars on chat open, optional `Message.sender_avatar`, client avatar retry tracker across remounts, always-load-avatars data-saver fix, composite WhatsApp group notification avatars, cache-busting/versioned assistant avatar URLs, async notification avatars with cached fallbacks. Beta 8a6cc101/bb14ad8e server/bridge preserve LID nickname/alias for avatars/names. |
| 85 | Send retry / unconfirmed status / send_error UX | `not started` | New in beta 06abc70 (`557bf2f`, `0deda98`, `83726f4`, `c277c9f`, `41b9131`, `582d88f`, `8150098`, `3bcf040`, `8431dfa`): `lib/optimistic-message.ts`, `lib/send-error.ts`, failed-bubble detail/retry latch and duplicate reconciliation, `raw_metadata.send_error {code,message,at}`, `client_id` reuse on retry, unconfirmed/reconciled status UX, composer retry; overlaps rows 5/17/69. |
| 86 | Notification inline reply confirmation | `not started` | New in beta 06abc70 (`703fec0`, `250e1b2`, `d1488eb`, `b7031ba`): native `MessageNotificationService.kt` / `notification-reply` module and JS `notification-task-payload.ts`/`reply-confirmation.ts`/`notification-pending.ts`/`notification-actions.ts`, tokenized inline replies, stale-draft ack, confirm only after send result, end spinner/drop empty action. |
| 87 | Reaction long-press details + like/flying-heart animation | `not started` | New in beta 06abc70 (`0bba3e2`, `3b57ad3`, `044e36d`, `06867ea`, `794f6e3`, `599409d`, `3c3e57d`, `be6d903`): `reactions-sheet.tsx` who-reacted-with-which-emoji list, `lib/flying-like.ts`, `flying-like-overlay.tsx`, `reaction-burst.tsx`, TikTok-style flying-heart/like animation in feed and chat, reaction band recycle/sheet burst gating, keep flying heart/reaction chips unclipped. |
| 88 | Data saver + compact sync / boot perf | `not started` | New in beta 06abc70 (`63f47eb`, `d334c83`, `e89f5dd`, `56fc947`, `fe32d5e`, `9ad01d4`): `use-auto-download.ts`, `media-cache.ts` GC, `data-saver.ts`, compact sync query/allowlist `COMPACT_RAW_METADATA_KEYS`, `BootstrapQuery`/`SyncQuery`/`ThumbnailQuery`/`SenderAvatarQuery` limits and size variants, bot parallel auth reads/lazy locales/font plan, prefetched DEK disposal on restore timeout, sync cursor tie-break/EXIF/range safety server-side. Beta 37edd9f adds thumbnail width buckets/shouldUpgradeThumbnail; beta 36ab26c adds search-fold; beta 174aca5 adds server batch history sync/thumbnail semaphore. Beta a59194ab thumbnail buckets update data-saver; fb5ca7f1 link boundary folding. |

### Backlog, ordered by what unblocks the most

### Backlog, ordered by what unblocks the most

0. **Any `stale` row first.** Drift compounds; re-syncing a ported row beats
   starting new work, and it is the only thing that keeps the port honest about
   what `beta` looks like now.
1. **Realtime + cache/offline** — the socket is already ported; a durable message
   cache is the base every later slice writes into, and without it offline,
   optimistic sends and receipt patching would each be re-invented per screen.
2. **Media** — image/video/file send+download, thumbnails and voice notes share
   one upload/download/attachment path; building it once unblocks the composer,
   message rows, chat details and notifications.
3. **The rest** — message actions (reply/edit/delete/forward/reactions/threads/
   polls), then the screens (details, settings, accounts, search, scheduled,
   reminders, saved, rules), then platform glue (FCM, OTA, deep links,
   appearance, i18n, auto-lock); each is mostly UI over APIs established by
   groups 1–2.

Rationale for ordering: each group is a dependency layer, not a feature ranking.
Doing a settings screen before the cache means doing it twice; doing media before
message actions means actions can attach to a stable message model.

## Port rules

The worker follows these literally.

1. **Behavioural parity with the RN client.** Read `apps/mobile` to learn what
   the screen does; do not invent features, do not "improve" flows, do not add
   menus the RN app does not have. If the RN app is ambiguous, leave it out and
   file a blocked entry.
2. **No GPL/AGPL code.** `apps/mobile` is `AGPL-3.0-or-later`. Use it as a
   specification, never as source: do not paste Kotlin translations of its
   implementation, comments or tests. The Kotlin port is an independent
   implementation. (Product copy from `en.ts` is intentionally mirrored; see 3.)
3. **Colours from `apps/mobile/lib/theme.ts`** (and the palettes/appearance
   tokens it resolves). Never eyeball a colour from a screenshot. Sizes and
   radii from `theme.ts` too.
4. **Copy from `apps/mobile/lib/i18n/locales/en.ts`.** Use the English string as
   the Kotlin literal until the i18n row is ported; keep keys structurally
   parallel (e.g. `chat.filterUnread`) so a later resource move is mechanical.
5. **API shapes from `docs/BETA-CONTRACT.md` + `packages/contracts`.** `/api/v1`
   paths, server error envelope `{"error":{"code","message"}}`, nullable fields
   and capability flags as written. Do not infer shapes from one response.
6. **`client-core` semantics are matched, not re-guessed.** Realtime heartbeat
   25 s, reconnect 500 ms–30 s with jitter, GET-only retries (300/900 ms),
   `ApiError.status/code`, vault KDF parameters and AAD. When in doubt, read
   `packages/client-core/src/*` and its tests.
7. **One slice per run.** A slice is one inventory row (or a tightly coupled
   pair the doc names explicitly). Do not start a second row in the same run.
8. **A slice ships only when green.** In `apps/android`:

   ```sh
   ./gradlew :app:testDebugUnitTest
   ./gradlew :app:assembleDebug
   ```

   If either fails, revert the slice (`git checkout -- .` / drop the commit) and
   record the failure. Do not push a red tree.
9. **Merge `origin/beta` at the start of every run, then run the intake.** The
   scheduling brief supersedes the old "never merge" rule: the worker fetches and
   merges `origin/beta` so the RN spec is readable in the worktree (shared files
   take the beta side; conflicts in `apps/android/**` or the port docs keep both
   sides and otherwise abort the merge), and the intake below — not the merge —
   is what moves `last_synced_beta`.
10. **Update both status files in the same commit** as the slice:
    `docs/KOTLIN-PORT.md` and `apps/android/port-status.json`. The Markdown wins
    on drift.
11. **Do not touch `beta` or the main checkout** (`/home/jachym/ai_slop/ppipac
    (clipspace remaster)`). Every command runs in the worktree.
12. **Commit messages** describe the slice, e.g.
    `android: port message cache and offline queue`. Push to `origin/kotlin`
    only.

## Intake procedure

Run this at the **start of every worker run**, before choosing a slice. It is
what makes "we always know when beta changed" true.

```sh
git -C /home/jachym/ai_slop/ppipac-kotlin fetch origin
git -C /home/jachym/ai_slop/ppipac-kotlin log --oneline \
  <last_synced_beta>..origin/beta -- \
  apps/mobile packages/client-core packages/contracts docs/BETA-CONTRACT.md apps/server services
```

The brief calls the shared client library `client-core`; in this repo it lives at
`packages/client-core`. Use the real path, otherwise the log silently misses it.

Then, in order:

1. **Read every commit's touched files.** `git show --stat <sha>` is enough; read
   the diff when the commit changes behaviour a ported row depends on.
2. **Map each touched file to inventory rows.** Screens map by path
   (`app/(app)/chat/[id].tsx` → Chat), libs map by behaviour
   (`lib/realtime.tsx` → Realtime). A commit that touches `lib/theme.ts` or
   `lib/i18n/locales/en.ts` affects every screen that consumes it.
3. **Flip already-ported rows to `stale`** if their RN source, contract shape or
   dependency changed. Do not silently re-port in the same run; the stale row is
   the next run's candidate.
4. **Add genuinely new features as `not started`.** A new screen, a new message
   kind, a new notification surface — give it a row with the beta commit in the
   notes.
5. **Write the mapping down** in the run log (beta sha + one line per commit) and
   update the inventory in the same commit.
6. **Only after the mapping is written**, move `last_synced_beta` forward to the
   new `origin/beta` HEAD (in this doc *and* `port-status.json`), with the date
   and the command that produced it.

If the log is empty, set `last_synced_beta` to the current `origin/beta` if it is
ahead, note "no client changes", and continue with the next backlog row.

## Run log

Newest first. `beta sha` is what the run synced to; `commit` is what this branch
got (or `—`). Build result is `unit+apk green` / `failed: <task>`.

| Date | Beta sha | Slice | Commit | Build | Blocker |
| --- | --- | --- | --- | --- | --- |
| 2026-12-28 | b32e8d427 | intake: merged origin/beta b32e8d42 (clean merge 2a5f29ac; 1 commit since bb14ad8e) — b32e8d42 docs only (DONE/TODO/API/BETA-CONTRACT/CLIENT-PARITY/DEPLOYMENT): documents already-mapped contact naming/backfill, search folding/exclusion, media filenames, history batching/WA creds caps, view-once stubs, `message.participant` history authors, Kotlin port status; no apps/mobile, packages, client-core, server or services source change and no new client request/response shape. No row flips; last_synced_beta -> b32e8d42. | this commit | — | — |
| 2026-12-28 | bb14ad8ef | drive backup: pure Drive backup/callback rules (callback parse/toast, error copy map, auth URL guard, time/size format, retention parse/step, status/list normalization, backup-finished, pending callback store seam); tests in DriveBackupTest (row 73 not started to in progress; API/settings UI/OAuth flow remain) | this commit | unit+apk green | — |
| 2026-12-28 | bb14ad8ef | snapchat: pure snapchat-session rules (navigation allow-list, signed-in URL/auth paths, cookie expiry/normalization/harvest, sign-in readiness, login config, web session/verify request, error copy, redaction, recovery state, probe parse); tests in SnapchatTest (row 72 not started to in progress; login sheet/WebView/accounts row remain) | this commit | unit+apk green | — |
| 2026-12-28 | bb14ad8ef | camera: pure camera helpers (framing, resize target, lens chips, access/flash/mode/zoom, recording clock/abort, capture mapping) + camera-route bridge join/clamp/cancel semantics; tests in CameraTest (row 71 not started to in progress; CameraX preview/controls/review screen + composer entry remain) | this commit | unit+apk green | — |
| 2026-12-28 | bb14ad8ef | pins: pinAuthorName phone fallback through validPhoneNumberForIdentity (LID echo/bare LID rejection); test in PinnedMessageTest (row 70 stale to ported) | this commit | unit+apk green | — |
| 2026-12-28 | bb14ad8ef | receipts: participant/contact reader phones through validPhoneNumberForIdentity (bare-LID and LID-echo rejection with updated contact-names); tests in SeenByContactNameTest (row 29 stale to ported) | this commit | unit+apk green | — |
| 2026-12-28 | bb14ad8ef | media: export gates (mediaExportable/exportReveal/showsKeptViewOnceCopy/canSave/canShare) and Android 10 gallery permission rule (>=30 no prompt); tests in MediaActionsTest (row 19 stale to ported; thumbnail buckets stay rows 38/88) | this commit | unit+apk green | — |
| 2026-12-28 | bb14ad8ef | chat: contact-aware sender labels/directory/chat title/mention index, unavailable view-once stub falls through to media card, Unicode/IDN link detection + linkified bubble text; tests in SenderLabelTest/MediaUnavailableTest/ChatTokensTest/LinkTextTest (row 5 stale to ported; wallpaper layer stays row 34) | this commit | unit+apk green | — |
| 2026-12-28 | bb14ad8ef | inbox: contact-name directory/title resolution, diacritic-folded contact search excluding source/account names, Chat remote_id/labels (cache v13), activity sort; tests in ContactNamesTest/InboxFilterTest (row 4 stale to ported) | this commit | unit+apk green | — |
| 2026-12-28 | bb14ad8ef | intake: merged origin/beta bb14ad8e (clean merge db8304ba; 7 commits since 2876ab6) — 0957ec79 server valid contact names, backfill, directory/search/link-preview/mentions hardening; 8a6cc101 bridge rejects masked contact names and keeps history senders; 6cf72ca6 bridge-meta diacritic directory search tests; a59194ab mobile Android 10 gallery permission (auto-save >=30), unavailable view-once stub (isUnavailableViewOnceStub + system-row skip), thumbnail buckets [128,256,512,1280] (800->512), showsKeptViewOnceCopy; fb5ca7f1 Unicode-aware link boundaries and IDN/punycode bare domains; 0a22dab4 LID phone fallbacks, validPhoneNumberForIdentity, senderDisplayName, contact-resolved notice title/sender, whatsapp-call phone guards, details/media-tab directory lookups; bb14ad8e server/bridge preserve LID nickname/alias, bound bridge queues, sanitize display filenames. Flipped stale: rows 19 (media/auto-save/data-saver/media-actions/stub), 29 (contact-names dependency), 70 (contact-names dependency); rows 4/5 already stale. No packages/contracts/BETA-CONTRACT/client-core change. Notes on rows 9/10/38/43/46/52/53/55/63/64/67/68/78/84/88; last_synced_beta -> bb14ad8e. | this commit | — | — |
| 2026-12-28 | 2876ab645 | read receipts: seen-by reader labels and participant/contact lookups use contact-name validation (masked placeholders/raw ids rejected, identity-map aliases, valid phones, LID self-number skipped), tests in SeenByContactNameTest (row 29 stale to ported) | this commit | unit+apk green | — |
| 2026-12-28 | 2876ab645 | media: JPEG conversion wiring (Android converter, 4096 fit/0.9 quality, jpg normalize, imageConvertFailed, upload form fields, outbox enqueue/runner conversion, capability fallback), beta 0071783 download filename/extension rules + shared target naming, neutral view-once unavailable stub + eye glyph + voice label, album cap 6; tests in MediaUploadTest/MediaBetaIntakeTest (row 19 stale to ported; viewer/share/thumbnail/voice-note pieces stay rows 20/38/46/52/88, full matrix row 43) | this commit | unit+apk green | — |
| 2026-12-28 | 2876ab645 | cache+offline: history duplicate reconciliation (client/remote/media-group keys, preferred-row merges, insert cleanup, page dedupe), cache v12 remote_id + trimmed raw_metadata persistence with decode dedupe, raw-metadata trim on ingest + persisted-tree sanitizer, CachePersistScheduler (1 s debounce / 5 s max wait) wired with background flush; tests in Row17Test (row 17 stale to ported; reactions row 22, pending mentions row 49, delete trigger row 7, compact sync row 88 remain with their rows) | this commit | unit+apk green | — |
| 2026-12-28 | 2876ab645 | pin messages: pure pinned-message rules + contact-name validation subset, PinnedMessageSummary/Chat.pinned_messages/Message pin fields (cache v11), pin/unpin/context API, optimistic pin/unpin + rollback/error copy, realtime message.updated pin sync + chat.updated preserve, context jump/highlight, pinned banner with cycling/expiry/unpin, pin duration sheet, long-press pin/unpin action row and pinned meta indicator; tests in PinnedMessageTest | this commit | unit+apk green | — |
| 2026-12-28 | 2876ab645 | outbox: complete row 69 — persistent store (media copies, rollback, epochs, orphan GC, retry), runner (upload-once/send, backoff, pause/resume/retry, 201 failed handling, FIFO), runtime wiring (auth, lock pause, reconnect kick, foreground, result reconciliation), offline banner queue counts/Send now, composer local staging + outbox enqueue and retry wiring, Sending attachment placeholder; tests in OutboxStoreTest/OutboxRunnerTest | this commit | unit+apk green | — |
| 2026-12-28 | 2876ab645 | intake: merged local beta branch 2876ab6 from main checkout (ahead 7 of origin/beta 06abc70; clean merge f92d979; commands: git merge beta --no-edit, git log 06abc70..beta) — d33444e bare-domain link detection + preview cards/format/chat-media link extraction; 36ab26c inbox search no longer matches source/account names, diacritic/diacritic-fold search in inbox/contact/message search, search-fold + search-controller race/abort rules; 0071783 media share/download filename hardening, save race/gallery permission, export-guard, auto-save; 73fba54 neutral unavailable view-once stub + memoized AlbumRow; 37edd9f album cap 6, responsive thumbnail width buckets/data-saver, memoized chat rows, media-viewer/video-visibility; 174aca5 server/bridge batch history sync, compact WA creds, thumbnail semaphore, view-once video, MIME-derived media filenames; 2876ab6 contact-names validator/resolver + masked placeholders across chat-row/sender-label/mentions/pinned-message/sheets/actions (row 29 flips stale: seen-by.ts now contact-name aware). Contract: no packages/contracts/BETA-CONTRACT.md/client-core change; server-only history-batch/view-once-video/filename behavior. Rows 4/5/17/19 already stale; notes added to rows 9/10/18/22/38/43/46/49/52/63/64/67/70/76/88; last_synced_beta -> 2876ab6. | this commit | unit+apk green | — |
| 2026-12-28 | 06abc700c | intake: no client changes (origin/beta unchanged at 06abc70, merge already up to date); cache+offline: failed-delete tombstones, retry eligibility (reserved client-id refusal, saved failed rows), withoutDeletedChats, patchMessageInPlace, in-place replaceOptimistic merge, retry wiring in chat/VM, tests (row 17 stale partial; dedupe/reactions/cache-persist/sanitize/outbox remain) | this commit | unit+apk green | — |
| 2026-12-28 | 06abc700c | intake: no client changes (origin/beta unchanged at 06abc70, merge already up to date); media: cache GC policy (7d/256MiB/400 shared, 1h/32MiB/20 one-shot, seconds->ms mtime, oldest-first cap deletions, prune-once after sign-in) + upload JPEG-prep constants/name/ext rules, tests (row 19 stale partial; conversion wiring waits row 43, purge hooks/feed row 79/88) | this commit | unit+apk green | — |
| 2026-12-28 | 06abc700c | intake: no client changes (origin/beta unchanged at 06abc70, merge already up to date); outbox: pure offline-outbox rules (backoff, failure classification, send_error metadata, local-media markers, per-chat FIFO ordering/wake, enqueue/duplicate/quota, transitions, counts, send body), Message pending_media_id/raw_metadata parsing, tests (row 69 not started to in progress; store/runner/runtime/UI remain) | this commit | unit+apk green | — |
| 2026-12-28 | 06abc700c | intake: no client changes (origin/beta unchanged at 06abc70, merge already up to date); realtime: event batching/coalescing pure rules + 60 ms/200-cap/immediate flush wiring, isolated handlers, receipt status/readers folding, canonical `chat.deleted` follow, notice-op ordering, tests (row 16 stale to ported; pin/notice/SMS/avatar/media-invalidation and sync-session parts stay with their rows) | this commit | unit+apk green | — |
| 2026-12-28 | 06abc700c | intake: served by this date's earlier 06abc70 intake; connect/login: boot-gather parallel reads + KEK/DEK prefetch take-once/dispose/late-dispose pure helpers, tests (row 1 stale to ported; helpers unused until a stored session/keystore lands, other teardown/reset parts assigned rows 63/74/76/79/84) | this commit | unit+apk green | — |
| 2026-12-28 | 06abc700c | intake: served by this date's earlier 06abc70 intake; notifications: effective per-chat notification levels (mentions authoritative, active network mute deadline, expired deadline not muted), Chat parse/cache v10 fields, preview/search/filter use effective level, "Mentions" chip on the inbox row, level helper pure rules/tests; plus polls review follow-up parity/edge tests (row 31 stale to ported; sheet/API/push stay row 77) | this commit | unit+apk green | — |
| 2026-12-28 | 06abc700c | intake: served by this date's earlier 06abc70 intake; polls: anonymous and nameless voters kept/shown, `pollVoterLabel`/`pollVoterSummary` (named first, unnamed `Unknown voter ×N`, cap 4), votes sheet includes anonymous/nameless voters, footer hidden marker removed, source-aware vote error copy + `poll_secret_unavailable`, tests (row 21 stale to ported; capability matrix stays row 43) | this commit | unit+apk green | — |
| 2026-12-28 | 06abc700c | intake: 06abc70 mapped (228 commits f3aa069..06abc70, clean merge 567440b; stale flips rows 1/16/17/19/21/29/31; rows 4/5 already stale; rows 2/26/30/37 stay ported; new rows 69–88; contract: sources snapchat+sms, capabilities pin/native_poll_create/media_captions, notification levels/MuteResult, pinned messages, client_id/mention_all/send_error, PollVoter, receipt readers, directory search/direct start, Drive backup APIs, TikTok oEmbed/IG stories/like/save, compact sync queries). Mapping groups: offline outbox+idempotency 211b079 7fd7801 2748f1e dbd79a7 5d7db89 58ab64d 51a53a0 78bac86 9b7dd8e f94a720 56b6d61 13a7d81 2b91721 2f89573 (rows 17/19/5/16, new 69); pin+flat actions f17be75 bc494cd d9909e8 f87fa8d e46d8e5 b0afdcc 1c61ad4 72ca15d 8670f47 (new 70, row 7); camera c4d5c89 28c4780 4dcbfe5 e8f224e 9154ea4 ce7e15c (new 71, rows 19/45/46); Snapchat 4e15751 54bd090 e0f9d29 9c2d019 fc09804 462531c 93ddd80 8e4cefc a50912c 72142a7 f2b5b85 6703c06 f28685a 2ff6614 (new 72, row 9); IG call events 8f87923 5d401a4 6d0644f ef39342 (row 67); Drive backup 7af7925 55be8cb 2393920 342c795 14b9d77 a37a494 fa003a4 249789e (new 73, rows 8/36); theme a67a4c1 47c3da8 a658591 e814bfb 3603396 (rows 34/50/51/54, M3 reverted so not ported); custom emoji palette 8ea9f9f 057ec4f 1d0c4f9 aebc680 4a6f63d (new 74, rows 8/22); mention all 592c441 7281ce1 a80629a 6b4ca14 36feb4d (new 75, row 49); SMS 0741e85 94ae948 e7e5c0a 254d3bf b2bc51a (new 76, rows 4/5/9/16/17); polls/IG captions/send errors 0f52715 3f951aa 6d02941 8150098 3bcf040 8431dfa 940cd93 3698be0 d80e116 (row 21 stale, 5/19/20/43); notification levels fc4384e 8f875bf 42f4963 404905f af372d7 a28d4d6 ecdfd68 (new 77, row 31 stale); New chat/directory ccf322b 1dae74e 4f5165b 73a9fc4 a42b5b5 8d496ab f1f66a5 cfd0d19 97906c2 59c34cd 6ef6389 2e11448 a313403 4c257db (new 78, rows 4/9/10/49); feed/TikTok/Reels/Stories c6e3eb2 e6d5956 ee582ff f0ab7f4 1659020 b186f7d 02e578b a2a4670 b0750db 3ce709c ce4231a 4a20988 ce32b05 c0ead41 7ac24ea 486dafd edd5d5b 4e164d5 38922e8 33cceb9 a4f1e4d 9d64038 d05ac07 927c98b 3a59bb4 eea7cea 8c86b12 882a5bf ee3487a (rows 79–82, 62/68); Slack/Discord WebView 0190fec 08d4570 5edec2c f6358d6 185395b a8f287b (row 9); retry/reconcile/saved 557bf2f 0deda98 83726f4 c277c9f 41b9131 582d88f a0e5c88 (new 85, rows 5/13/17/24/29); notification reply/nav 703fec0 250e1b2 d1488eb b7031ba 115b37e ad857da 113a0b8 (rows 83/86, 32/36/55); OTA/update dcd1224 f715246 7ecca2a e6a5fed 511376d (row 33); avatars f027dfd 1c3095e 3b73043 7ef5820 794de0 fb7df57 a948fe1 9cacc95 81b85e7 1867481 8b30d7d f251b68 (row 84, 4/17/32/53); group partial receipts 859ab01 377e766 f9a8c10 (row 29 stale, 16/17/26); IG session/media/voice server e9ae751 0655ecb b654ed6 32f0032 dd7860c bbbbfd6 1fbcdcb 4968a3a e5d27b5 f78dbab 0ff6831 cde1b28 d795a42 c2e4c9f 4058bd1 3048b13 9dbfec2 cd79b6e 0fd303b dc11418 (rows 9/19/20/21/23/38/67); reactions/flying-like/scrubber 0bba3e2 be6d903 044e36d 3b57ad3 794f6e3 06867ea 599409d 3c3e57d 491db20 bd0faa4 8e7562f (new 87, rows 22/46/68); shared IG post/i18n c5f258a 78a9869 5be7520 e5e3997 (rows 46/63/68/35); perf/data-saver/boot 63f47eb d334c83 e89f5dd 56fc947 fe32d5e 9ad01d4 (new 88, rows 1/17/19/35/38/44); WA LID/view-once/WA_BROWSER 9e1f5a8 1de2d66 e422a9b 5071120 0924b50 (rows 4/17/19/9); releases/docs/license 3f91812 0685971 e332262 81fb6fd d21bf11 86b00eb 320d4ca 06915b3 (0.7.0–0.9.3/63, FSL-1.1-Apache-2.0). Receipts: honest partial group seen-by readers — `SeenBy.kt` lookup/self/normalize/partial-status rules, `SeenBySheet` normalization/lookup, `/bootstrap` WhatsApp phone+contacts lookup, `MessageCache` partial readers/name preservation/saved-reader union, `StatusTick` routine-upgrade pulse suppression, tests (row 29 stale to ported; row 17 partial, stays stale) | this commit | unit+apk green | — |
| 2026-12-21 | f3aa069ef | intake: no client changes (origin/beta unchanged at f3aa069, merge already up to date); media: one-shot view-once cache folder/unique files/discard/purge/cancel-on-purge, cache epoch, non-photo attachment strip replacement (row 19, stale to ported) | this commit | unit+apk green | — |
| 2026-12-21 | f3aa069ef | intake: no client changes (origin/beta unchanged at f3aa069, merge already up to date); media: upload batch cap + serial queue rules, staged-strip cap, photo path no longer drops a mid-upload batch (row 19, stale) | this commit | unit+apk green | — |
| 2026-12-21 | f3aa069ef | intake: no client changes (origin/beta unchanged at f3aa069, merge already up to date); polls: `Poll.voters` model/parse/cache, votes sheet + View votes + hidden marker, voter union in `mergePollUpdate`, native polls not closable, poll responses scoped to their chat (row 21, in progress to ported) | this commit | unit+apk green | — |
| 2026-12-21 | f3aa069ef | intake: no client changes (origin/beta unchanged at f3aa069, merge already up to date); polls: poll composer sheet, createPoll API + log/row insert, attach-menu tile, pure composer rules (row 21, in progress) | this commit | unit+apk green | — |
| 2026-12-21 | f3aa069ef | intake: `749e761` OTA publish/manifest tooling + `f3aa069` repo docs only (no contract/client-core change, no port row flipped; clean merge `4a4b100`); chat: shared in-app dialog (pure queue/tone rules, Compose host/card/backdrop/tone/animation/a11y, inbox mark-all-read + chat view-once wired to it, tests) (row 5, stale) | this commit | unit+apk green | — |
| 2026-12-21 | 13cb9175b | intake: no client changes (origin/beta unchanged at 13cb9175, merge already up to date); cache+offline: per-chat send queue, per-body batch settlement, offline send guard, finite-timestamp fallback, preserve-vs-union page merges, route-scoped continuations, ordered older-page prepend (row 17, stale to ported) | this commit | unit+apk green | — |
| 2026-12-21 | 13cb9175b | intake: 30 commits, 48d403a..13cb9175; no stale flip except row 17 (message cache: `client_id` idempotent send reconciliation in `lib/message-cache.ts`, `chat/[id].tsx` per-chat send queue + retry-with-key; new search contract `SearchChatHit[]` / `Contact.nickname`, `voice_note` end-to-end; contract: `Message.client_id`, `MessageCreate.client_id`); cache+offline: parse `Message.client_id` on `Message` and `Chat.lastMessageClientId`, cache format v9, `insertMessage`/`replaceOptimistic`/`mergeSavedMessage`/`mergeNewestPage`/`preserveOptimisticOnPage` rules, `applyMessageToChats` follows id then client id, `SpikeViewModel` sends `client_id`, replaces optimistic rows via `replaceOptimistic`, retries with the key, reconciles `Message.new` in place, tracks `newestPageOldestMs` per chat so older pages survive a head refresh | this commit | unit+apk green | — |
| 2026-12-20 | 48d403a | intake: 48d403a mapped (8 commits; no stale flip; mapping in the run log for the i18n batches, server hardening, docs commits, voice-note recording controls and experimental Instagram gate/error boundary; contract: no `packages/contracts`/`BETA-CONTRACT.md`/client-core change, `en.ts` adds chat/composer/media/settings/rules/search/error keys, server detaches IG login start, extends bridge timeouts and makes chat upsert race-safe; recording uploads add `voice_note=true` (current server upload route ignores it) and `MessageKind` already has `voice` while upload `MediaKind` does not); chat: ppipac bubble tokens, variant separator/system notices, bubble ink and padding from tokens (row 5, partial) | this commit | unit+apk green | — |
| 2026-12-20 | 553783b | intake: 553783b mapped (11 commits; no stale flip; notes on rows 1/2/8/9/12/15/19/20/35/37/44/48/56/60/62; contract/client-core: `QUICK_PIN_MIN_LENGTH` 4 in `packages/client-core/src/vault.ts`, no `packages/contracts`/`BETA-CONTRACT.md` change); chat: newest-page refresh on focus/resume + stale-head catch-up (row 5, partial) | this commit | unit+apk green | — |
| 2026-12-20 | 9357a6d | intake: no client changes (origin/beta unchanged); chat: Latest pill threshold (96 dp), scroll visibility and newest-incoming arrival rule (row 5, partial) | this commit | unit+apk green | — |
| 2026-12-20 | 9357a6d | intake: 9357a6d mapped (6 commits; no stale flip; notes on rows 15/19/43/66; contract: no packages/contracts or client-core change, server local copies now serialize `message.source = local` and reset view-once/ephemeral on copied media); chat: time-row wrapped latch `nextTimeRowDecision`/`timeRowWrapped` (row 5, partial) | 827cf5a | unit+apk green | — |
| 2026-12-20 | 9357a6d | chat: review follow-up — reset the time-row latch on layout screen width, not on the reserve-induced Text width change, so a rejected reserve latches; cache entry records the screen width (row 5, partial) | this commit | unit+apk green | — |
| 2026-12-20 | 0a3cf44 | intake: 0a3cf44 mapped (21 client commits; new row 66 private replies; notes on rows 1/2/5/7/8/9/15/19/21/22/29/33/35/42/43/45/46/48/52/53/56/60/62/63/65; contract: `Capabilities.private_reply` + `POST /chats/direct/from-message`, `LinkPreview` + `/link-preview` + `/link-preview/image`, Instagram feed/reels endpoints/types, local 1:1 typing relay + media fan-out docs; no client-core semantics change); login: auth-route pending-share decision, redirect guard and focused route chain (row 1) | this commit | unit+apk green | — |
| 2026-12-19 | a045632 | intake: a045632 mapped (10 client commits; row 1 flips stale; notes on rows 3/5/6/7/8/21/22/45/48/52/60/62/63/65; contract: `InstancePatch`/`SetupRequestBase` `max_users` nullable with u32::MAX cap, server `GET /api/v1/link-preview/image` documented in API.md without contracts/openapi; no BETA-CONTRACT/client-core change); realtime: merge stored poll into `message.updated`/`poll.updated`, row preview from merged poll, and `mergePollUpdate` complete-snapshot/monotonic rules (row 16) | this commit | unit+apk green | — |
| 2026-12-19 | e149811 | intake: e149811 mapped (26 client commits; row 16 flips stale; new rows 62 experimental Instagram, 63 link previews, 64 chat media tab, 65 jumbo emoji/memes; contract: `GET /chats/{id}/media` + `ChatMediaPage/Item/Counts`, `max_users = 0` unlimited, server `GET /link-preview` undocumented in contracts; notes on rows 1/2/5/6/8/9/21/23/32/33/34/46/52/60); media: download cache gate, in-flight join and partial/taint cleanup (row 19, partial) | this commit | unit+apk green | — |
| 2026-12-19 | a947314 | intake: a947314 mapped (2 client commits: f779eae server/bridge poll fix + `sent a poll` notifications, 909ce80 release 0.6.27/56; no stale flip; notes on rows 4/5/21/32; contract: no packages/contracts or BETA-CONTRACT.md change, server preview `Poll: …` and FCM `kind`); inbox: filter chips, counts, search and filtered empty (row 4, partial) | this commit | unit+apk green | — |
| 2026-12-19 | 3581c3e | intake: no client changes (origin/beta unchanged); media: media box sizing + breathing loading placeholder (row 19, partial) | this commit | unit+apk green | — |
| 2026-12-19 | 3581c3e | intake: no client changes (origin/beta unchanged); chat: album grid for consecutive photos/clips (row 5, partial) | this commit | unit+apk green | — |
| 2026-12-19 | 3581c3e | intake: no client changes (origin/beta unchanged); media: staged-attachment upload state machine and per-item strip (row 19, partial) | this commit | unit+apk green | — |
| 2026-12-19 | 3581c3e | intake: no client changes (origin/beta unchanged); chat: list-level message entrance plan (row 5, partial) | this commit | unit+apk green | — |
| 2026-12-19 | 3581c3e | intake: no client changes (origin/beta unchanged); read receipts: Seen by only on a read message (row 29) | this commit | unit+apk green | — |
| 2026-12-18 | 3581c3e | intake: 3581c3e mapped (2 client commits; no stale flip; row 52 share chat search, row 46 viewer photo swipe; notes on rows 4/5/10/19; no contract change); cache: receipt readers merge only on a read (row 17) | this commit | unit+apk green | — |
| 2026-12-18 | 639aa19 | intake: 639aa19 mapped (2 client commits; rows 17 and 29 flip stale; notes on row 4 view-once preview, row 5/19 view-once composer+viewer, row 46 viewer; contract: server view-once open/reveal/delete rules, 403 thumbnail before tap, 410 after, message flag authoritative; no packages/contracts change); media: view-once end-to-end re-sync (row 19, partial) | this commit | unit+apk green | — |
| 2026-12-18 | 5e8a2ab | intake: 5e8a2ab mapped (2 client commits; new row 61 Settings feedback; no stale flip; release 0.6.26/55, lazy expo-contacts, no contract change); unread badges: 10 dp dot + no-count Unread. semantics (row 31) | this commit | unit+apk green | — |
| 2026-12-18 | ab137b3 | intake: ab137b3 mapped (10 client commits; row 29 flips stale; new row 60 Gen Z mode; contract: PREFERENCE_KEYS messaging.gen_z_mode + optional Message.sender_avatar; notes on video full-screen viewer, Settings search, reaction gallery, smooth send, Instagram avatars, 2FA hint, sheet swipe-to-close, pinch-pan, section-swipe); read receipts: tick status transition animation (row 29) | this commit | unit+apk green | — |
| 2026-12-18 | fa1ebf3 | intake: fa1ebf3 mapped (15 client commits; rows 29 and 31 flip stale; new row 59 leave group; contract: POST /chats/{id}/leave + Chat.left_at, poll unknown-tally copy); seen-by: line only on latest outgoing message with readers (row 29) | this commit | unit+apk green | — |
| 2026-12-18 | 12a1447 | intake: 12a1447 mapped (3 client commits; notes on Instagram profile/sent receipts, share route gate, MIUI notification Open action + summary unread count, 0.6.22 release; no stale flip); realtime: message.new loaded-log/seen rules, row gating and sync catch-up (row 16) | this commit | unit+apk green | — |
| 2026-12-18 | 603edcb | intake: no client changes (origin/beta unchanged); mark read: mark-all-read action, fold response into inbox rows (row 26) | this commit | unit+apk green | — |
| 2026-12-18 | 603edcb | intake: 603edcb mapped (6 client commits; notes on Instagram IGT:2 import, Discord captcha, poll audience toggle, worklet constants, tab swipe; no new stale flip); login: redirectAlreadyAt + boot fallback surface (row 1) | this commit | unit+apk green | — |
| 2026-12-17 | a2eff48 | intake: a2eff48 mapped (10 client commits; new row 58 tab swipe; notes on YORD, unlock/biometric, notifications, share, Instagram/Discord; no new stale flip); unread badges: muted rows hide badge/marks and read quiet Muted (row 31) | this commit | unit+apk green | — |
| 2026-12-17 | aa5383f | intake: aa5383f mapped (10 client commits; rows 16/17/31 flip stale; notes on dock, muted, OTA, Wi-Fi updates, Instagram login); cache: muted chats reveal nothing + replay guard (row 17) | this commit | unit+apk green | — |
| 2026-12-17 | 6fe8e20 | intake: 6fe8e20 mapped (6 commits; rows 9/19/45/48 notes, no stale flip); chat: sender-name colours (row 5, partial) | this commit | unit+apk green | — |
| 2026-12-17 | fdacd2f | intake: fdacd2f mapped (11 commits; rows 1 and 2 flip stale, crash report is new row 57; notes for notifications, OTA, upload preview, pinch bound); unlock: offline vault-key decision + reconnect confirm (row 2) | this commit | unit+apk green | — |
| 2026-12-17 | 98718e9 | intake: no client changes (origin/beta unchanged); chat: header subtitle (members / presence / typing) (row 5, partial) | this commit | unit+apk green | — |
| 2026-12-17 | 98718e9 | intake: no client changes (origin/beta unchanged); cache+offline: live reader merge + readers in the cache (row 17) | this commit | unit+apk green | — |
| 2026-12-17 | 98718e9 | intake: 98718e9 mapped (6 commits; a582f1c flips rows 17 and 29 to stale; poll voters on row 21; group admin on row 6); seen-by: reader line + sheet (row 29) | this commit | unit+apk green | — |
| 2026-12-16 | 2973afd | intake: 2973afd mapped (7 commits; no ported row flipped, row 19 already stale): ad862e7 Discord captcha challenge (server+bridge, row 9), d147220 Instagram web session accepted from the in-app browser (contract: `CreateAccountRequest.credentials` is now `Record<string, string \| InstagramWebSession>` and an account may carry a nested `web_session`, row 9), a1845ee in-app Discord captcha sheet (`lib/captcha.ts`, row 9), 614f34a Instagram in-app browser sign-in (`lib/instagram-session.ts`, row 9), 005ebff 0.6.14 release (versionCode 43, no client change), c671545 in-app video playback (`lib/video-playback.ts`, `video-player.tsx`, `media-view.tsx`; rows 19/46), 2973afd Instagram passkey guidance (row 9). No new row: all of it lands in rows 9, 19 and 46. login: auth-route table and startup arithmetic re-synced (row 1) | this commit | unit+apk green | — || 2026-12-16 | 02fe38e | intake: 02fe38e mapped (16 commits; rows 1/4/5/17/19/26 already stale, no new flip; new row 56 app dock); cache: inbox preview follows a receipt (row 17) | this commit | unit+apk green | — |
| 2026-12-16 | e0cc470 | intake: e0cc470 mapped (mute bell removed from the chat row; row 4 was already stale, no new flip); inbox: mute bell removed (row 4) | this commit | unit+apk green | — |
| 2026-12-16 | d7dfb3c | intake: beta was rewritten (e356fe9 not an ancestor; f6fa948 = its content), mapped the commits above it: c88356e (refused-vote rollback, restore deadline, safer icon switch), 3d658c2 (poll validation, unread never cleared by an older event; server/bridge), 0b0186a (native WhatsApp poll votes with real totals), ecf7b7b (brand icons, unified Add apps, Instagram session import), 5329c4f (Beeper-style appearance, haptics, app icon), 45bb72d (opt-in WhatsApp read receipts, restore deadline), 5f11826 (chat scroll anchor, reply state, in-app notice, mark all read, sender colours, receipt-to-inbox), 46deebf (web only), d7dfb3c (0.6.12, predictive back on); rows 1/4/17/26 flipped stale; polls: poll card (row 21, partial) | this commit | unit+apk green | — |
| 2026-12-16 | e356fe9 | intake: no client changes (origin/beta unchanged); chat: measure cache (row 5, partial) | this commit | unit+apk green | — |
| 2026-12-16 | e356fe9 | intake: no client changes (origin/beta unchanged); media: missing-attachment placeholder (row 19, partial) | this commit | unit+apk green | — |
| 2026-12-16 | e356fe9 | intake: no client changes (origin/beta unchanged); chat: emoji-only bubble fill (row 5, partial) | this commit | unit+apk green | — |
| 2026-12-16 | e356fe9 | intake: no client changes (origin/beta unchanged); login: step progress, Details and vault/server failure copy re-synced (row 1) | this commit | unit+apk green | — |
| 2026-12-16 | e356fe9 | intake: cc1442f, e356fe9 mapped (row 1 flipped to stale); chat: per-mount fresh entrance (row 5, partial) | this commit | unit+apk green | — |
| 2026-12-15 | c139c30 | intake: no client changes (origin/beta unchanged); chat: 600 ms deadline tail pin (row 5, partial) | this commit | unit+apk green | — |
| 2026-12-15 | c139c30 | intake: c139c30 mapped (no new stale flip); chat: bubble meta placement re-synced (row 5, partial) | this commit | unit+apk green | — |
| 2026-12-15 | 1ba8ffd | intake: 1ba8ffd mapped (no stale flip); inbox re-synced (row 4) | this commit | unit+apk green | — |
| 2026-12-15 | 4d0da30 | intake: 4d0da30 mapped; unread badges re-synced (row 31) | this commit | unit+apk green | — |
| 2026-12-15 | 44f99eb | intake: 44f99eb mapped (5 rows stale); day separators re-synced (row 30) | this commit | unit+apk green | — |
| 2026-12-15 | 655995a | ticks: failed row + per-row retry (row 29) | f055df6 | unit+apk green | — |
| 2026-12-15 | 655995a | media: video playback + loading label (row 19) | a4775ea | unit+apk green | — |
| 2026-12-15 | 655995a | intake: 655995a mapped; cache+offline: applyReceipt rank rule (row 17) | 2b16d49 | unit+apk green | — |
| 2026-12-14 | ab1dc9d | inbox: preview snippet, persisted mentions, reaction-only rows (row 4) | 351a4df | unit+apk green | — |
| 2026-12-14 | f8715e3 | chat: sender identity + WhatsApp placeholder waits (row 5) | 34e89ec | unit+apk green | — |
| 2026-12-14 | 4ad0b26 | media: upload/download plumbing, composer attach, media bubbles (row 19) | b3f12cb | unit+apk green | — |
| 2026-12-14 | 4ad0b26 | cache+offline: durable workspace, banner, offline empty (row 17) | 08b4fd0 | unit+apk green | — |
| 2026-12-14 | 5186234 | chat: follow rules re-synced (row 5) | 62eada8 | unit+apk green | — |
| 2026-12-14 | 5186234 | intake only: 651bc87, 5186234 mapped | — | — | — |
| — | — | — | — | — | — |

### 2026-12-21 (forty-first run) — intake, then row 19

Intake: `origin/beta` is still `f3aa069ef1bf32132f7ce0de8fbbe0acc97982f4`
(the thirty-seventh run's HEAD). `git fetch origin` brought nothing and
`git merge origin/beta --no-edit` said "Already up to date": no client
changes, no contract or `client-core` change, and `last_synced_beta` stays at
`f3aa069ef1bf32132f7ce0de8fbbe0acc97982f4`.

Slice: row 19 (`stale` → `ported`) — one-shot view-once files and the
non-photo attachment replacement rule, from beta 99014ca.

- **One-shot cache.** `Media.kt` carries `MEDIA_CACHE_DIR` (`ppipac-media`) and
  `ONE_SHOT_CACHE_DIR` (`ppipac-once`), `isEphemeralDownload` (`open=1` or a
  non-reveal view-once fetch), the base-36 unique one-shot name
  (`<id>-<time36>-<seq>-<rand6>-<safeName>`), target naming, `isOneShotFile` /
  `discardOneShotFile` (only files inside `ppipac-once/`), and
  `purgeMediaDirectories` for both folders. `Api.downloadMedia` now takes the
  cache root, reuses a cache hit only for shared files, writes a unique file
  for ephemeral fetches, tracks active OkHttp calls so `purgeMediaCache` can
  cancel them, clears tainted targets, and rejects a pre-purge result with
  `media.cacheCleared` after deleting its partial/target.
- **Wiring.** `SpikeViewModel` releases one-shot files when the chat resumes
  after the external viewer/player, on chat open/back/next open, and when
  cleared; purges both folders on a fresh login, pending-unlock rejection and
  `vault.locked`. `attachFile()` replaces the staged strip with the landed
  non-photo attachment (`stripAfterNonPhotoLanded`), keeping the rest untouched
  if the item was removed mid-flight. FileProvider exposes both cache folders.
- **Known limits.** The port has no in-app viewer yet (row 46), so a one-shot
  file is released on the next resume/back/open/clear rather than at an exact
  viewer-close callback; external players get the file until then. Other open
  row 19 items live in rows 20/38/46/52.

Tests / build: `./gradlew :app:testDebugUnitTest` (457 tests) and
`./gradlew :app:assembleDebug` are green. No second row started.

### 2026-12-21 (fortieth run) — intake, then row 19

Intake: `origin/beta` is still `f3aa069ef1bf32132f7ce0de8fbbe0acc97982f4`
(the thirty-seventh run's HEAD). `git fetch origin` brought nothing and
`git merge origin/beta --no-edit` said "Already up to date": no client
changes, no contract or `client-core` change, and `last_synced_beta` stays at
`f3aa069ef1bf32132f7ce0de8fbbe0acc97982f4`.

Slice: row 19 (`stale`, partial) — composer upload batching.

- **Pure rules.** `UploadBatch.kt` carries `lib/upload-batch.ts`:
  `MAX_PHOTO_ATTACHMENTS` (10), `photoBatchRoom` (ceiling and staged count
  floored at zero, never negative) and `planPhotoBatch` (the fitting prefix).
  `SerialTaskQueue` runs suspend tasks one at a time in call order through a
  fair `Mutex`: a task that throws releases the queue for the next one while
  its own caller still sees the exception. It owns no scope, so unlike RN's
  promise chain the caller must run it in a coroutine.
- **Wiring.** `SpikeViewModel.attachPhotos()` no longer drops a pick while an
  upload runs: it checks the cap synchronously against the staged list,
  stages only the fitting prefix (the strip is capped at 10 again) and runs
  its upload loop inside the one shared queue. A pending-batch counter keeps
  `uploading` true until the last batch settles. `attachFiles()` keeps the
  old behaviour (refused while uploading, no cap), matching RN's separate
  one-file path.
- **Known limits.** The attach button stays disabled while uploading, as in
  RN, so the queue is exercised only by tests until a paste or share entry
  point lands (rows 48/52). Two photo batches arriving inside the IO copy
  window still plan against the same staged count; the strip cap holds, but a
  dropped chip could leave an orphan upload. That window is unreachable from
  the UI today (the button is disabled once `beginUpload` runs). The one-shot
  view-once file policy, the non-photo single-attachment rule and the
  cross-row items stay open.

Tests / build: `./gradlew :app:testDebugUnitTest` (450 tests) and
`./gradlew :app:assembleDebug` are green. No second row started.

### 2026-12-21 (thirty-ninth run) — intake, then row 21

Intake: `origin/beta` is still `f3aa069ef1bf32132f7ce0de8fbbe0acc97982f4`
(the thirty-seventh run's HEAD). `git fetch origin` brought nothing and
`git merge origin/beta --no-edit` said "Already up to date": no client
changes, no contract or `client-core` change, and `last_synced_beta` stays at
`f3aa069ef1bf32132f7ce0de8fbbe0acc97982f4`.

Slice: row 21 (`in progress` → `ported`) — the remaining poll items.

- **Voter identities.** `PollVoter` is the contract's visible ballot
  (`{id, name?, options}`); `Poll` carries `voters`, `toPoll` normalizes it from
  `voters`/`voter_id`/`voterId` with `name`/`voter_name`/`voterName` and only
  option ids the poll has, and the poll cache JSON round-trips it.
  `votersForOption` prefers `voters`, falls back to named `votes` (grouped by
  voter) and answers nobody for an anonymous poll.
- **Merge.** `mergePollUpdate` now carries the voter rules: a complete native
  snapshot replaces the list (but a positive tally with no list keeps known
  identities), a partial/sparse update unions by identity and keeps a known
  name, and an anonymous poll always clears it.
- **Card.** `pollVoterGroups`/`canViewPollVotes` feed a `View votes` action and
  a votes sheet (option groups, tally count, initials avatar, resolved or
  `Unknown voter` name); the footer appends `· voter names hidden` to a known
  anonymous tally and reads `No votes seen on this device` when the tally is
  unknown, matching beta 3a07557. `canClosePoll` is false for every native
  poll, as beta e4eb145.
- **Chat scoping.** A vote, close or create response used to patch only the
  open chat and could land in another chat after a back press. The chat id is
  captured before the request; the answer patches that chat's open log or its
  cached page, refreshes its inbox row through `applyMessageToChats` and saves.
- **Known limits.** No Compose UI test, so the sheet and the ViewModel wiring
  are not unit-covered. The source capability matrix stays with row 43.

Tests / build: `./gradlew :app:testDebugUnitTest` (444 tests) and
`./gradlew :app:assembleDebug` are green. No second row started.

### 2026-12-21 (thirty-eighth run) — intake, then row 21

Intake: `origin/beta` is still `f3aa069ef1bf32132f7ce0de8fbbe0acc97982f4`
(the thirty-seventh run's HEAD). `git fetch origin` brought nothing and
`git merge origin/beta --no-edit` said "Already up to date": no client
changes, no contract or `client-core` change, and `last_synced_beta` stays at
`f3aa069ef1bf32132f7ce0de8fbbe0acc97982f4`.

Slice: row 21 (`in progress`, partial) — the poll composer and creating a
poll. This continues the in-progress poll row instead of a stale row: rows 4
and 19 have only cross-row items left (4: rows 34, 28, 9, 10, 8; 19: rows 20,
38, 46, 52), and row 5's remaining wall-layer wiring only matters for a
wallpapered variant the port does not have (ppipac's wall is its opaque ground
token). Completing the create path makes polls usable end to end.

- **Pure rules.** `PollComposer.kt` carries `lib/poll-composer.ts` and the poll
  draft section of `lib/beta.ts`: `PollExpiryChoice` with the five chip labels
  and spans, `expiryIso` (null for no expiry, else the ISO UTC instant), the
  `PollDraft`, the `PollCreate` request body, `validatePollDraft` (trimmed
  question 1..500, 2..10 trimmed non-blank options, case-insensitive duplicates,
  200 per option) with the six English error copies, `pollComposerPresentation`
  (native decision, audience always, expiry hidden only for a native WhatsApp
  poll, public votes by default, subtitle and note) and `pollSourceLabel`
  (WhatsApp and ppipac; any other id as-is until the source matrix, row 43).
- **API and workspace.** `Api.createPoll()` posts `PollCreateRequest` to
  `POST /chats/:id/polls` and reads the saved `Message`;
  `SpikeViewModel.createPoll()` inserts it into the open log and the inbox rows
  and saves, as `createPoll` in `chat/[id].tsx` inserts the answer into the
  message cache and remembers it. A failure propagates to the sheet, which
  keeps the draft and prints the reason.
- **Compose UI.** `PollComposerSheet.kt` draws the sheet: title and subtitle,
  Cancel, inline danger error, question field, numbered option rows with remove
  (over two) and Add option (under ten), the multiple-choice checkbox, audience
  chips and note, expiry chips where the wire carries them, the mode note and a
  pinned Create poll button with a spinner while the request runs. The
  composer's attach menu offers Poll. Text fields stop editing while the
  request runs; chips and the checkbox stay live, as in RN.
- **Known limits.** No Compose UI test, so the sheet wiring is not
  unit-covered. `nativePolls` is `route.source == "whatsapp"` until
  `Chat.native_polls` is parsed (row 43).

Tests / build: `./gradlew :app:testDebugUnitTest` (438 tests) and
`./gradlew :app:assembleDebug` are green. Row 21 stays `in progress` for poll
patches on chats that are not open and the capability matrix. No second row
started.

### 2026-12-21 (thirty-seventh run) — intake, then row 5

Intake: `origin/beta` moved from `13cb9175b56b784bd08b95a962e412145a3524af`
to `f3aa069ef1bf32132f7ce0de8fbbe0acc97982f4`. `git fetch origin` brought
`749e761` and `f3aa069`; `git merge origin/beta --no-edit` merged cleanly as
`4a4b100` with no conflicts, and the dirty dialog slice did not overlap the
incoming paths. Each incoming commit and what it means for the port:

- `749e761` *fix(ota): carry scheme and android/ios ids in OTA manifest
  expoClient* — OTA publish/manifest tooling (`apps/mobile/scripts/ota-manifest.mjs`,
  `apps/mobile/scripts/ota-manifest.d.mts`, `apps/mobile/scripts/publish-ota.mjs`)
  plus its unit test `apps/mobile/lib/ota-manifest.test.ts`. This is build/release
  tooling, not shipped runtime UI, so no new port row and no feature scope.
- `f3aa069` *docs: record OTA manifest scheme fix (749e761) and OTA 96326b8b* —
  repo docs (`DONE.md`, `TODO.md`) only.

Earlier OTA commits recorded in this doc (`14e8ab7`, `655995a`, `c73c878`,
`226833c`, `2007f17`, `05a6674`, `bb25e95`, `26d6df2`, `99014ca`) are runtime
updater or server-side behaviour mapped to row 33; there is no earlier OTA
publish/manifest tooling commit in the run log. Tooling-only changes follow the
row-15 precedent (`65999c1`/`29b4e9d`: "scripts/deploy only; no mobile or
contract change", no port row), and release/docs-only commits get a note with
no row; these two are recorded the same way (tooling/docs, no port row). No
contract or `client-core` change, no ported row flipped by beta, and
`last_synced_beta` moves to `f3aa069ef1bf32132f7ce0de8fbbe0acc97982f4` (the
sync timestamp was refreshed).

Slice: row 5 (`stale`, partial) — the shared in-app dialog.

- **Pure rules.** `Dialog.kt` carries `DialogAction`/`DialogRequest`/
  `DialogState`, `DialogEvent.Show`/`DialogEvent.Dismiss` and `dialogReducer`:
  the first request becomes `current`, a request arriving while one is visible
  goes to the FIFO `queue`, and `dismiss` promotes the queue head (or clears
  `current` when the queue is empty). `dialogActions` keeps a request's action
  list and falls back to one quiet `OK` (`common.ok`, cancel tone) when it is
  empty; `dialogTone` gives destructive precedence over cancel over primary;
  `pressDialogAction` dismisses before invoking the callback. `MarkAllRead.kt`
  keeps its pure plan and gains `toDialogRequest` (Cancel quiet, confirm
  primary), and `MediaPreview.kt` gains `openOnceDialog` with the RN copy.
- **Compose UI.** `PpipacDialog.kt` defines the dialog tokens, the
  `DialogHost` state holder, `LocalDialog`, `PpipacDialogHost` and
  `PpipacDialog`. The card matches the RN tokens: full-screen ink backdrop at
  0.42 alpha, root 24 dp padding, 420 dp max-width raised card (`#26231F`),
  1 dp edge border (`#4A4540`), 16 dp radius, 24 dp padding, 24 dp between copy
  and actions, 8 dp copy/action gaps, 1–2 actions in an equal-width row and
  three or more in a full-width column, 48 dp minimum button height, 16 dp
  horizontal padding, 12 dp radius and 1 dp border; primary is ink fill with
  paper text, cancel is transparent with an edge border and ink text, danger is
  transparent with danger border/text; pressed opacity is 0.78 with no ripple.
  The card scales 0.96→1 on the RN snap spring (damping 22, stiffness 300,
  mass 0.8, mass-normalised for Compose) with a 220 ms backdrop fade; reduced
  motion jumps to the end; promoting a queued dialog directly keeps scale at 1.
  It uses `androidx.compose.ui.window.Dialog` with `usePlatformDefaultWidth =
  false` and `decorFitsSystemWindows = false` (window dim cleared so the
  backdrop is the only wash), handles back/backdrop dismiss without invoking
  an action callback (both paths go through the host's request-identity check,
  so back plus backdrop or a double press pops the queue at most once), labels
  the backdrop "Dismiss dialog" (`a11y.dismissDialog`),
  marks the card as a semantics traversal group labelled with the title (pane
  title) and the title as a heading with one polite live region, with no second
  live region on the card.
- **Wiring and tests.** `SpikeApp` mounts `PpipacDialogHost` above the route
  `Crossfade` with a remembered `DialogHost`, so the queue survives route
  changes and the dialog paints above `ModalBottomSheet`. `InboxScreen`'s
  mark-all-read confirm and `ChatScreen`'s view-once confirm (per message) now
  call `LocalDialog.current.show(...)`; both Material `AlertDialog`s are gone.
  `DialogTest` (29 tests) covers reducer show/queue/FIFO dismiss/empty dismiss,
  empty-action fallback, tone precedence, dismiss-before-callback order,
  callback-opens-dialog with and without a queued request, the `DialogHost`
  holder (show/dismiss/press/double-press race, stale/equal-but-different
  request), mark-all-read confirm-only mapping and view-once copy/actions, the
  real `Ppipac` palette values (raised `#26231F`, edge `#4A4540`, ink, paper,
  danger), dialog dp/spring tokens, the pinned spring damping ratio, reduced
  motion and the English constants.
- **Known limits.** No exit fade, no Compose UI/instrumentation test, haptics
  (`tapLight`) omitted.
- **Inventory gap found.** WhatsApp call action/call message rows (beta
  4073b37, 7157e90) and shared Instagram reel links/inline playback/Reels
  inbox entry (beta 7a0a236, 8de97b9, 57d0c02, 02689a6) were not in the
  inventory; added as rows 67 and 68 (`not started`), with their contract
  notes (`CallEvent`/`raw_metadata` and `GET /accounts/{id}/instagram/media`
  + `InstagramMediaResponse`) and matching `port-status.json` slices.

Tests / build: `./gradlew :app:testDebugUnitTest` (423 tests) and
`./gradlew :app:assembleDebug` are green. Row 5 stays `stale` for the wall
layer and remaining review items. No second row started.

### 2026-12-21 (thirty-sixth run) — intake, then row 17

Intake: `origin/beta` is still `13cb9175b56b784bd08b95a962e412145a3524af`
(the same HEAD as `last_synced_beta`). `git fetch origin` brought nothing new
and `git merge origin/beta --no-edit` reported already up to date; the intake
log over `apps/mobile packages/client-core packages/contracts
docs/BETA-CONTRACT.md apps/server services` is empty. **No client changes**:
no contract or `client-core` change, no ported row flipped by beta, and
`last_synced_beta` stays `13cb9175…` (the sync timestamp was refreshed).

Slice: row 17 (`stale` → `ported`), the rest of the beta 8db7700 re-sync. The
cache/reconcile half (client_id parsing, `insertMessage`/`replaceOptimistic`/
`mergeSavedMessage`, cache v9, inbox row reconciliation) shipped in e932080;
an audit against beta found these remaining gaps, all closed here:

- **Per-chat send queue.** `ChatSendQueue.kt` is RN's `sendQueueRef`: a
  per-chat `Mutex` serialises the network requests while the optimistic rows
  are already on screen; a failed send releases the queue; not reentrant; idle
  entries are retained (bounded by chats the user sends in). Retry reuses the
  same `client_id` and runs inside the queue too.
- **Per-body batch settlement.** `send()` no longer breaks on the first
  failure or drops later optimistic rows; every body goes out and each
  failure marks only its own row (`Promise.allSettled` in RN's composer). The
  failure banner is cleared once at send start, not by a later success.
- **Offline send guard and copy.** Every send while offline is refused with
  RN's `offlineCopy("send-message")`, keeping the draft, staged chips and
  view-once; the retry path has the same early return; the send/retry failure
  copy is `send-message`. The attach-time `send-media` copy is unchanged.
- **Ownership of late responses.** `patchSettledLog` scopes every post-send
  write to the sending chat: the open chat updates `state.messages` and the
  failure banner, while a chat the user already left gets its cached log
  patched in `CachedWorkspace.messages` with a save scheduled — a queued
  response can no longer append one chat's message to another chat's log.
  The optimistic rows and the optimistic chat preview are written to the cache
  before the request starts (RN inserts the optimistic row into the persisted
  query cache synchronously), `withPatchedLog` snapshots the current chats and
  keeps the page boundaries, and a missing cached log is created rather than
  silently skipped. `CancellationException` is rethrown in both send paths,
  and failed sends persist: send/retry failures set RN's persisted
  `status = "failed"` (`MessageCache.markFailed`), retry sets
  `status = "pending"` (`markRetrying`), and the cache decoder derives the
  local retryable flag for `local:*` rows from the persisted status
  (`isRetryableFailed`), so a failed send survives a restart with "Not sent"
  and "Try again"; server-id rows with status failed keep no retry. Cache
  format stays v9.
- **Cache ordering and merges.** The content fallback keeps RN's timeValue 0
  fallback for unparseable timestamps (RN's `Number.isFinite` guard is dead
  code); the log order is deterministically
  `(timestamp millis ASC, id ASC)` (RN's newest-first `(timestamp DESC, id
  DESC)` reversed). `preserveOptimisticOnPage` is restored as the first-page
  function (used by `openChat`) with RN's four preservation rules, the
  `olderThanMs ?: pageOldestMs(page)` boundary, a boundary-tied cached row the
  page does not cover is kept only when it passes RN's preservation rules
  (optimistic, pending/failed, client keyed or within five minutes),
  page-wins id dedupe; its candidates are page-region
  rows plus older `local:*` rows, each checked `coveredBy` against the fresh
  page and already-kept candidates, with older non-optimistic history
  untouched. `mergeNewestPage` is the
  `mergeMessages` union used by the stale-head refresh, the resume refresh and
  the realtime catch-up. The timestamp parse is cached per pass and rows are
  inserted by binary search, so a page merge no longer re-sorts the whole log
  per row. `loadOlder()` prepends through `prependOlderPage`, oldest-first, so
  the newest-first server page is no longer reversed into the log.
- **Dead helper removed.** `RealtimeEvents.insertLoadedMessage` and its tests
  are gone; the live path uses `MessageCache.insertMessage`.
- **Tests / build.** New preserve-boundary, null-boundary, covered-id,
  tie-break and older-page tests in `MessageCacheTest`, plus a failed local
  row decodes retryable, a server-id failed row has no Try again, the
  failed/retry status patch, boundary client-id dedupe, a page echo dropping
  an older local row and unparseable-timestamp RN behaviour;
  `ChatSendQueueTest` covers FIFO order, failure release, cross-chat
  independence (with timeouts) and a cancelled waiter; two new
  `withPatchedLog` tests cover a left-chat patch with the chats snapshot and
  page boundaries, and an absent cached log.
  `./gradlew :app:testDebugUnitTest` (394 tests) and
  `./gradlew :app:assembleDebug` are green.

Left with other rows: `reply_to`/`thread_id` in the content fallback (row 23
owns the reply model) and a stable `messageKey` for list/entrance identity
(row 5). No second row started.

### 2026-12-20 (thirty-fifth run) — intake, then row 5

Intake: `origin/beta` moved from `553783b` to `48d403a`, 8 commits after
`last_synced_beta`, merged into `kotlin` this run (`git merge origin/beta
--no-edit`, no conflicts). `origin/beta` advanced during the run (`abe82b1`
first, then `c97fc11`/`1cb3678` at 13:25/13:57, then `48d403a` at 14:20); every
fetch was merged and the later commits are mapped here before the commit. Each
commit and what it means for the port:

- `dc90444` `feat(i18n): localize the settings index, sections and rows` —
  `app/(app)/settings.tsx`, `settings/[section].tsx` and the settings section
  components (account, appearance options/section, automation, backup, chats,
  device, emoji, experimental, feedback, notifications, palette editor/strip,
  preferences) move their English literals onto `t()` keys;
  `lib/settings-sections.ts` carries translation keys for group/section titles
  and summary values with English fallbacks and its test is updated;
  `lib/i18n/provider.tsx` reads the stored locale synchronously on native kv so
  the first render is deterministic; `en.ts` and the other 19 locales add 228
  lines of keys each. English copy and settings behaviour are unchanged.
  Mapping rows 8/35; no ported row.
- `c87090e` `fix(server): detach IG login start, extend bridge timeouts and make
  chat upsert race-safe` — `apps/server` only: account login returns before the
  background bridge start, `BRIDGE_START_TIMEOUT` 60 s and
  `BRIDGE_LOGIN_TIMEOUT` 30 s (above the existing 15 s provider request
  timeout), and storage chat upsert is race-safe. Mapping rows 9/15/62; no
  client shape or contract change.
- `dad669e` `feat(i18n): localize chat, composer, media and sheets` —
  `chat/[id].tsx`, `message-row.tsx`, `composer.tsx`, `media-view.tsx`,
  `media-picker.tsx`, `message-actions-sheet.tsx`, `poll-composer.tsx`,
  `schedule-sheet.tsx`, `status-sheet.tsx`, `thread-sheet.tsx`,
  `chat-media-tab.tsx`, `lib/chat-media.ts` and `lib/notice-copy.ts` move
  English literals onto `t()` keys; `en.ts` and the other 19 locales add 354
  lines of keys each (`media.filter.*`, `media.empty.*.*`, chat/message/composer
  copy). `lib/chat-media.ts` now exposes `labelKey` and builds the empty copy
  through the translation table; English copy and behaviour are unchanged.
  Mapping rows 4/5/7/12/19/21/22/23/24/25/29/30/45/46/52/55/64/66; no ported row
  flipped (rows 4/5/19 are already `stale`; row 29 stays `ported` — only its
  copy moved to keys with the same English).
- `ff479ed` `docs: add post-0.6.28 requests checklist` — `DONE.md` and
  `TODO.md` only; no client code.
- `abe82b1` `docs: fix post-0.6.28 checklist accuracy` — `DONE.md` and
  `TODO.md` only; no client code.
- `c97fc11` `feat(i18n): localize rules, details, search and error copy` — the
  remaining screens (`rules`, `details-sheet`, `search`, `saved`, `scheduled`,
  `reminders`, `picker`, `share`, `index`, layouts, settings detail pieces,
  experimental Instagram, update screens, sheets, galleries) and library copy
  (`lib/format.ts`, `lib/offline.ts`, `lib/seen-by.ts`, `lib/sign-in.ts`,
  `lib/quick-unlock.ts`, `lib/beta.ts`, `lib/poll-text.ts`, `lib/poll-error.ts`,
  `lib/scheduling.ts`, `lib/accounts-copy.ts`, `lib/captcha.ts`,
  `lib/clipboard-image.ts`, `lib/media.ts`, `lib/leave-group.ts`,
  `lib/mark-all-read.ts`, `lib/media-picker.ts`, `lib/notice-copy.ts`,
  `lib/notification-actions.ts`, `lib/ota.ts`, `lib/pairing*.ts`,
  `lib/realtime.tsx`, `lib/share-intent.ts`, `lib/update-*.ts`, etc.) move to
  `translateCurrent`/`t()` keys; 824 lines of keys per locale across 20
  locales. English copy and behaviour are unchanged (rows 1/2/4/5/8/9/10/11/12/
  13/14/15/16/17/19/21/22/23/24/25/26/29/30/32/33/35/36/38/40/41/42/43/44/45/
  46/48/52/53/55/56/57/59/60/61/62/63/64/65/66 mapping); no ported row flipped.
- `1cb3678` `feat(mobile): icon recording controls with pause and mark voice
  notes` — `components/composer.tsx` adds pause/resume/cancel/stop icon buttons
  and a paused clock for the voice recording bar, marks recorded uploads
  `voiceNote: true`; `lib/upload-fields.ts` is the pure multipart field list
  (`kind`, `view_once`, `voice_note`); `lib/api.ts`/`lib/media.ts` send
  `voice_note=true`; `media-view.tsx`/`message-row.tsx`/`lib/beta.ts` treat the
  `voice` message kind like audio (kind label, missing-media icon, media view);
  two new recording accessibility keys per locale. Mapping rows 19/20/35 (and
  row 5's missing-media kind list); no ported row flipped (row 19 is stale,
  row 20 is `not started`, row 5 is stale).
- `48d403a` `fix(mobile): harden experimental Instagram gate, reels loop and
  error boundary` — `lib/experimental-instagram.ts` hardens the personal-session
  gate and reels loop, `components/experimental/instagram-error-boundary.tsx`
  wraps the feed/reels views, `app/(app)/experimental/instagram.tsx`/feed/reels handle retry/error
  states, `lib/use-beta.ts` error handling tightens, and two `experimental.error.*`
  keys land per locale. Mapping row 62 (row 35 keys); no ported row.

`last_synced_beta` moved to `48d403aff33c4d2a8fbece6f8c9aadbd5b8827dc` (see
Sync state above for the exact sha).

Contract notes: `packages/contracts`, `docs/BETA-CONTRACT.md` and
`packages/client-core` are unchanged. The server's chat upsert hardening and
Instagram login detach do not change any API shape the Kotlin client speaks;
`MessageKind` already includes `voice`, but upload `MediaKind` does not and the
current server upload route ignores the new `voice_note=true` multipart field. The
English copy and behaviour of every screen in the i18n commits are unchanged.
`theme.ts` and `variant.ts` are unchanged; `en.ts` adds the new
chat/composer/media/settings/rules/search/error translation keys (row 35).

Slice: row 5, the ppipac bubble tokens and the variant separator:

- `ChatTokens.kt` carries `BubbleTokens` (ppipac's `lib/appearance.ts` block:
  incoming `#26231F`, outgoing `#37302A`, text `#F2EDE4`, links/sender
  `#D9A441`, meta `#A29C92`, chip `#26231F`/`#BDB6AA`, wall `#141312`, 16/4
  radius/tail, 11/8/10 padding), `ChatVariant` (82 % max width, 22 line box,
  accent ticks, one stamp per group, rules separator, no wallpaper) and the
  pure `bubbleFrame`/`bubbleTextInk`/`bubbleMetaInk`/`bubbleLinkInk`/`tickInk`/
  `bubbleWallColor` helpers from `lib/variant-style.ts`, plus
  `systemRowDecision` from `message-row.tsx`'s early branches.
- `ChatScreen` draws bubble and album fills, media fills, body/meta/tick inks
  and the 11/8/10 text-bubble padding from those tokens; the incoming bubble
  now uses the raised `#26231F` instead of the palette `bubbleIn` `#1F1D1A`
  (which remains the composer surface token). System rows and media-less
  WhatsApp placeholders draw the centred `SystemNotice` in the variant's
  separator shape (ppipac rules); empty or reaction-only system rows are
  skipped instead of drawn as bubbles. The day separator also resolves through
  the variant shape (rules/chip/text; ppipac draws rules).
- Unit-tested in `ChatTokensTest` (10 tests: token values, frame, inks,
  wall-colour rule, notice/skip decisions). No Compose UI test exists, so the
  `ChatScreen` wiring is not unit-covered.
- Still open on row 5: the wall layer (ppipac has no wallpaper layer; the
  opaque ground token is the wall) and the shared dialog. Row 5 stays `stale`;
  no second row started.

### 2026-12-20 (thirty-fourth run) — intake, then row 5

Intake: `origin/beta` moved from `9357a6d` to `553783b`, 11 commits after
`last_synced_beta`, merged into `kotlin` this run (`git merge origin/beta
--no-edit`, no conflicts). Each commit and what it means for the port:

- `6ab091f` `fix(brand): use the clipspace-web clip pal avatar` —
  `apps/mobile/assets/clip-pal.png` and `brand/assistant/clip-pal.png` replaced
  with the clipspace-web artwork, and `components/clip-pal-avatar.tsx` swaps the
  decode backdrop from `CLIP_PAL_BRASS` to `CLIP_PAL_BACKGROUND` `#131F1A`.
  Rows 15/56 notes; no ported row.
- `708494b` `fix(mobile): drop paste-photo and voice-note tiles from attach
  sheet` — `components/composer.tsx` removes the mic voice-note tile and the
  Paste photo from clipboard tile; `lib/clipboard-image.ts` deletes
  `pasteClipboardPhoto`, `ClipboardProbe`, `ClipboardOffer` and `clipboardOffer`
  and keeps only the native keyboard/Paste-menu event path. Rows 19/20/48 notes.
- `0919502` `fix(mobile): enable send-later tile on empty composer and explain
  empty draft` — the Send later tile is disabled only while uploading or
  recording, scheduling on an empty draft now shows `composer.nothingToSchedule`
  ("Write a message first."), and the new key lands in all locales. Row 12 note
  (and locale key for row 35).
- `3925c10` `fix(quick-pin): allow 4-digit quick PIN when wrapping the vault
  key` — `packages/client-core/src/vault.ts` exports `QUICK_PIN_MIN_LENGTH = 4`
  and `wrapDekForPin` enforces that instead of `PIN_MIN_LENGTH` (6); README and
  SECURITY say 4–12 digits; `quick-pin.test.ts` and `vault.test.ts` cover a
  4-digit PIN. Client-core semantics change: quick-PIN wrap minimum is 4 while
  the vault PIN minimum stays 6. Row 44 note (the port has no quick unlock);
  row 2/37 stay `ported` because the vault KDF/AAD is unchanged.
- `329a3c5` `feat(i18n): Gen Z locale uses DMs and lots of emoji` — mobile and
  web Gen Z locale copy only. Rows 35/60 notes.
- `404631c` `fix(mobile): settings search indexes section rows, translations and
  synonyms` — `lib/settings-search.ts` adds `SettingsRowSearchEntry` and
  `SECTION_ROW_KEYS` for every section's visible rows, matches the translated
  row plus its English alias, expands keywords/synonyms, and `settings.tsx`
  feeds the translated section tree; tests added. Row 8 note.
- `f753d5c` `fix(mobile): keep search ranking across groups and keep English
  row aliases` — `settings.tsx` keeps the filter's priority order across
  interleaved groups instead of re-partitioning into `SETTINGS_GROUPS`, and
  drops two stale keyword/row aliases; tests updated. Row 8 note.
- `ef95be1` `feat(i18n): localize auth, accounts and connections screens` —
  `login.tsx`, `unlock.tsx`, `register.tsx`, `welcome.tsx`, `connect.tsx`,
  `accounts.tsx`, `+not-found.tsx`, `auth.tsx`, `update-gate.tsx`,
  `captcha-sheet.tsx`, `instagram-login-sheet.tsx` and the i18n registry switch
  their English literals to 226 new keys per locale across 20 locales; English
  copy and behaviour are unchanged. Rows 1/2/35 notes; rows 1/2 stay `ported`.
- `31ede01` `fix(i18n): localize remaining account login buttons` — the paste
  code, solve captcha and sign-in-again buttons move to `accounts.pasteCode`,
  `accounts.solveCaptcha`, `accounts.signInAgain`. Row 9/35 notes.
- `7d394f2` `fix(mobile): longer login timeouts and honest still-connecting
  state` — `lib/accounts-copy.ts` adds `isTimeoutFailure` (status 0, code
  `timeout`) and `STILL_CONNECTING_SENTENCE` ("Still connecting — check Accounts
  in a moment."), `lib/api.ts` gives account create/start/login-start/verify
  60 s timeouts, `accounts.tsx` shows the still-connecting copy and refetches on
  a timeout, and `client-core/tests/api.test.ts` covers the timeouts. Row 9/35
  notes.
- `553783b` `fix(bridge-meta): start IG session without blocking on inbox sync
  and serialize events` — bridge-chat/bridge-meta event concurrency defaults to
  1, bridge-meta adds `INSTAGRAM_REQUEST_TIMEOUT_MS` (15 s default) and passes
  it to the Instagram login manager, and session/client/login changes start and
  serialize Instagram events without waiting on the inbox sync; tests added.
  Rows 9/62 notes; no contract shape change.

`last_synced_beta` moved to `553783bf9de9d5b0c22c12115abebac2b443971c` (see
Sync state above for the exact sha).

Contract notes: `packages/contracts` and `docs/BETA-CONTRACT.md` are unchanged.
`packages/client-core` changes only the exported quick-PIN minimum
(`QUICK_PIN_MIN_LENGTH = 4`, `wrapDekForPin` accepts 4 digits); the vault
KDF/AAD and API shapes the Kotlin client speaks did not change. `theme.ts` and
`variant.ts` are unchanged. All new copy lands in the locales (`en.ts` adds
auth/accounts/connect/instagram/captcha/updates keys, `accounts.stillConnecting`,
`composer.nothingToSchedule`, `accounts.pasteCode`/`solveCaptcha`).

Slice: row 5, newest-page refresh on focus/resume and the stale-head catch-up
from `chat/[id].tsx` and `lib/message-cache.ts`:

- `ChatHead.kt` carries `MESSAGE_PAGE_LIMIT` (50), `isHeadStale` (the loaded
  log's newest timestamp against the newer of `last_message.timestamp` and the
  chat's `last_message_at`; an unparseable stamp reads as zero like RN's
  `new Date(...).getTime()` NaN fallback; no log before the first query is never
  stale, an existing empty log is stale when the row knows a timestamp) and
  `headFetchKey` (one fetch per chat row version, a failure clears it).
- `Chat` gains `lastMessageTimestamp` parsed from the bootstrap row's
  `last_message.timestamp`; cache format bumps to v8 so it survives a restart;
  `applyMessageToChats` updates it only when the message is the newest and
  keeps it on a muted chat while the activity stamp still moves. `chat.updated`
  keeps the old last-message facts.
- `SpikeViewModel` refreshes just the newest page (merging it into the loaded
  log without touching older pages or the paging cursor) on a stale head once
  per row version and silently, and on chat resume refreshes the newest page
  plus the read receipt. `ChatScreen` observes the lifecycle (`ON_PAUSE`/
  `ON_STOP` marks backgrounded, the next `ON_RESUME` calls the resume path) and
  runs the stale-head check keyed on the row stamps and newest message stamp;
  message loads use RN's 50-page size.
- Unit-tested in `ChatHeadTest` (10 tests) and the cache round-trip/muted-chat
  assertions in `MessageCacheTest`. There is no Compose UI test, so the
  lifecycle and effect wiring is not unit-covered.
- Still open on row 5: bubble tokens and the variant separator, the wall layer,
  and the shared dialog. Row 5 stays `stale`; no second row started.

### 2026-12-20 (thirty-third run) — intake, then row 5

Intake: `origin/beta` is still `9357a6de2048ba5d01d3b481e2cc53ceafbf05dd`
(`last_synced_beta`). Fetched and `git merge origin/beta --no-edit` reported
"Already up to date" with no conflicts. No client changes; synced_at updated.

Slice: row 5, the Latest pill threshold and newest-incoming arrival rule from
`chat/[id].tsx` (beta 9fe2edc):

- `LatestPill.kt` carries `LATEST_PILL_THRESHOLD_DP` (96 dp),
  `shouldShowLatestPill(offsetFromBottom, thresholdPx)` (strictly past the
  threshold, like RN's `contentOffset.y > 96`), `IncomingMark` and
  `planIncomingArrival` (the first incoming message is a baseline, an
  older-page merge with an earlier stamp is silent, the mark updates before
  every ignore test so an arrival while away is not replayed, a new incoming
  at the tail follows it, up the history it shows the pill only when the pill
  is not already up, and an unparseable timestamp behaves like RN's NaN
  comparison).
- `ChatScreen` draws the pill over the bottom of the list, 10 dp above the
  composer: accent pill, 6 dp shadow, 0.86 pressed alpha, 16 dp chevron,
  `Latest` in the micro style and `accentInk`, the "Jump to the newest
  message" button semantics, and RN's 160 ms fade-in / 120 ms fade-out with a
  25 dp downward slide (reduced motion is still not read, as with the bubble
  entrance). The list scroll offset drives visibility across 96 dp, a new
  incoming message follows the tail when the reader is within the 48 dp slack
  and otherwise raises the pill, tapping the pill clears it and animates to
  row 0, and the mark and pill reset per chat. RN's unfocused guard is always
  true here (the screen only exists while focused) and its quote-jump branch
  belongs to row 23.
- Unit-tested in `LatestPillTest` (12 tests). There is no Compose UI test, so
  the `ChatScreen` wiring itself is not unit-covered.
- Still open on row 5: bubble tokens and the variant separator, the wall
  layer, the shared dialog, and the newest-page refresh on focus/resume. Row 5
  stays `stale`; no second row started.

### 2026-12-20 (thirty-second run) — intake, then row 5

Intake: `origin/beta` moved from `0a3cf44` to `9357a6d`, 6 commits after
`last_synced_beta`, merged into `kotlin` this run with no conflicts. Each commit
and what it means for the port:

- `9604a4e` `fix(mobile): harden private-reply quote draft and align web local
  capabilities` — `lib/private-reply.ts` sanitizes the sender label (line breaks
  and control characters collapsed to spaces, 80-char cap with ellipsis,
  "Unknown member" fallback) and the quoted body (CRLF normalized, control
  characters stripped, each quoted line prefixed `> `, 500-char cap with
  ellipsis), and adds `prependPrivateReplyQuote` (idempotent prefix so a retry
  cannot stack duplicate quotes); `chat/[id].tsx` uses it when prepending the
  quote to a draft and clears the quote notice; tests plus web
  `lib/capabilities.ts` alignment. Row 66 note; the `chat/[id].tsx` change is
  confined to the private-reply draft path, so row 5 (already `stale`) is not
  newly affected.
- `dc8209d` `fix(server): bound local media queue and fix local fan-out edge
  cases` — server `apps/server/src/api/mod.rs`, `local.rs`, `storage/mod.rs` and
  `docs/LOCAL-MESSAGING.md`: the in-memory hold queue caps at 500 pending copies
  per account and drops the oldest (newest copies win), adds a 32 MiB
  per-account queued-media budget (over budget the copy degrades to a
  `[attachment]` text marker), local copies now serialize `message.source` as
  `local` (not `whatsapp`), and copied media resets view-once/ephemeral/expiry
  flags to a normal persistent attachment. No `packages/contracts` or
  `docs/BETA-CONTRACT.md` change; client-visible note below (rows 19/43/66).
- `6ad7462` `release(mobile): 0.6.28 (versionCode 57)` — `app.json` and
  `package.json` version/versionCode bump only; no client behaviour.
- `65999c1` `fix(clip-pal): tidy vision routing, coder safety and typing
  delivery` — clip-pal server scripts/model/coder/prompt/typing helpers,
  deploy env/run/systemd files and tests; no mobile or contract shape change.
  Row 15 note.
- `29b4e9d` `fix(clip-pal): tighten vision override and classifier code
  signals` — clip-pal server scripts/model/coder and tests only. Row 15 note.
- `9357a6d` `docs: record 0.6.28 / APK 57 release batch` — `DONE.md`/`TODO.md`
  only; no client change.

`last_synced_beta` moved to `9357a6de2048ba5d01d3b481e2cc53ceafbf05dd`.

Contract notes: `packages/contracts`, `packages/client-core`,
`docs/BETA-CONTRACT.md`, `theme.ts`, `variant.ts` and the locale catalogs are
unchanged. `dc8209d` changes server behaviour the port already speaks: local
message copies now report `message.source == "local"` (previously `whatsapp`;
`docs/LOCAL-MESSAGING.md` says to use the parent chat's `source` for capability
decisions) and copied local media arrives as a normal persistent attachment
(view-once/ephemeral/expiry reset). The composer's view-once checkbox already
gates on `chat.source == "whatsapp"`, and the port does not read `message.source`
for capability decisions, so no ported path changes.

Slice: row 5, time-row wrapped latch (`nextTimeRowDecision`/`timeRowWrapped`):

- `BubbleMeta.kt` carries `lib/bubble-meta.ts`'s `nextTimeRowDecision`
  (`TimeRowDecision`; unchanged since beta 9fe2edc, verified through the synced
  beta 9357a6d): a one-line measurement taken without the meta reserve is
  only a trial; once the reserve is applied (`timeJoinsLine && metaWidth > 0`),
  a wrapped line rejects the row and the bubble stays stacked at that width;
  a previously wrapped bubble never retries the trial at that width; an invalid
  line count keeps the previous decision; and a measurement without the reserve
  keeps waiting. `CachedBubbleMeasure` gains `timeRowWrapped` (default false)
  and `layoutScreenWidth` (default 0).
- `ChatScreen` keeps `timeRowWrapped` per message beside `timeJoinsLine`, seeds
  and writes through both in the measure cache, resets them with the last-line
  geometry when the layout screen width changes (rotation, split screen), and
  on a rejected reserve drops the last-line measurement (`lineCount = 0`,
  cached `lastLine = null`) so placement stays stacked, as RN's `lastLine: null`.
  The resize check uses the screen width rather than `TextLayoutResult`'s own
  width because applying the `padding(end = reservedMeta)` reserve changes the
  Text's measured width; treating that as a rotation used to clear the latch
  and re-enter the trial loop. The pure decision and cache round-trip are
  unit-tested in `BubbleMetaTest` and `MeasureCacheTest`; the module has no
  Compose UI test, so the `ChatScreen` wiring itself is not unit-covered.
- Still open on row 5: bubble tokens and the variant separator, the wall layer,
  the shared dialog, and the Latest pill threshold/arrival rule. Row 5 stays
  `stale`; no second row started.

### 2026-12-20 (thirty-first run) — intake, then row 1

Intake: `origin/beta` moved from `a045632` to `0a3cf44`, 21 commits after
`last_synced_beta`. Each commit and what it means for the port:

- `a80efb4` `fix(android): harden Gboard image paste guards and API levels` —
  `lib/clipboard-image.ts` adds `fingerprint` to `ClipboardPasteEvent` and
  `imagePasteKey` prefers `sha256:<fingerprint>` over the source URI;
  `composer.tsx` clears the paste stamp when the focused field subscribes;
  native clipboard guards/API-level hardening and plugin update. Row 48; row 19
  note.
- `dbfdecf` `fix(bridge): make poll state durable and protected on all
  deployments` — whatsapp-bridge poll-state encryption/durability, retry state,
  deploy env/compose/docs/Dockerfile. Server/bridge only, no client or contract
  shape change; row 21 note.
- `99014ca` `fix(mobile): stop caching view-once media and clear sensitive
  caches` — `lib/media.ts` moves shared downloads to `ppipac-media/` and writes
  `open=1`/non-reveal view-once bytes to unique `ppipac-once/` one-shot files,
  adds `discardMediaDownload`, `purgeMediaCache`, a cache epoch and active
  download cancellation; `media-view.tsx` releases one-shot files on close and
  unmount and discards a late open download; `auth.tsx` clears link-preview and
  media caches on logout/account/server change; `link-preview-client.ts` adds
  `clearLinkPreviewCaches`; `instagram-login-sheet.tsx`/`instagram-session.ts`
  add incognito/no-cache flags and `clearInstagramBrowserData`; new
  `lib/upload-batch.ts` (`MAX_PHOTO_ATTACHMENTS` 10, `photoBatchRoom`,
  `planPhotoBatch`, `SerialTaskQueue`) and `composer.tsx` serializes upload
  batches against a synchronous staged mirror; `update-resume.ts`
  `partialCleanupUris` keeps cleanup scoped to the same target. Rows 19
  (already stale), 46/9/63/33/45/48/52/62 and rows 1/2 notes.
- `e4eb145` `fix(mobile): address integration review UI findings` —
  `message-row.tsx` moves entrance bookkeeping into a layout effect, arms the
  double tap on a completed press, and draws the Seen by line below reactions;
  `lib/conversation.ts` keeps a reacted photo and an outgoing photo with read
  receipts out of an album; `lib/beta.ts` makes native polls never closeable
  from the app (`canClosePoll` only for local polls) and groups reactions by
  `reactionEmojiKey`; `lib/experimental-instagram.ts` adds the personal-session
  gate/copy and page-merge cursor rule; `settings/experimental-section.tsx`
  shows the personal-session notice. Rows 5 (already stale), 21/22/29/62/8
  notes; row 65 note.
- `a317169` `feat(i18n): register new locales including Gen Z slang
  placeholders` — `lib/i18n/locales.ts` registers `genz`, `id`, `ja`, `ko`,
  `nl`, `sk`, `tr`, `vi`, `zh` mobile and web locales with placeholder files
  and `docs/I18N.md`. Row 35.
- `89af7dd` `fix(mobile): refine Instagram pagination and session gating edge
  cases` — `mergeInstagramPage` lets an empty page with a fresh cursor continue
  while all-duplicate/repeated/null cursors stop; `isPersonalInstagramAccount`
  uses `mode`, else the capability shape, and treats a non-connected account as
  potentially personal; `instagramFeatureGate` checks `toggle-off` first. Row
  62.
- `c1bdca4` `feat(i18n): add Japanese translations` — `locales/ja.ts` mobile
  and web. Row 35.
- `eaea3f6` `feat(i18n): add Slovak translations` — `locales/sk.ts` mobile and
  web. Row 35.
- `1bbbe0e` `feat(i18n): add Korean and Simplified Chinese translations` —
  `locales/ko.ts`/`zh.ts` mobile and web. Row 35.
- `cac8347` `feat(i18n): add Dutch and Indonesian translations` —
  `locales/id.ts`/`nl.ts` mobile and web. Row 35.
- `23ac662` `fix(server): close privacy leaks and merge races from batch
  review` — server API/storage privacy/merge fixes plus `packages/contracts`
  (`index.ts` + `openapi.yaml`) adds the Instagram feed/reels endpoints and
  `InstagramAuthor`/`InstagramFeedMedia`/`InstagramFeedItem`/`InstagramFeedPage`/
  `InstagramReelItem`/`InstagramReelsPage` schemas, and documents `GET
  /api/v1/link-preview` + `/api/v1/link-preview/image` with the `LinkPreview`
  schema (previously only in `docs/API.md`). Rows 62/63 contract notes.
- `868fdba` `feat(i18n): add Turkish and Vietnamese translations` —
  `locales/tr.ts`/`vi.ts` mobile and web. Row 35.
- `abdddd2` `feat(i18n): add Gen Z slang locale` — fills `locales/genz.ts`
  mobile and web. Rows 35/60.
- `cfd978f` `revert(server): keep batch review commit scoped to its own
  changes` — trims server-side parts of `23ac662` out of the batch (contracts
  and docs unchanged by the revert). Server only.
- `ef99627` `feat(server): open a direct chat from a group message for private
  replies` — new `POST /api/v1/chats/direct/from-message` (`{message_id}`)
  endpoint, additive `Capabilities.private_reply` (WhatsApp only), contract
  request type `OpenDirectChatFromMessageRequest`, `docs/BETA-CONTRACT.md`
  capability table/description, server/storage/models/bridge-chat changes;
  mobile `types.ts`/`lib/beta.ts` capability defaults and SOURCE_META. New row
  66; rows 43/7/5 notes.
- `055bb44` `feat(mobile): add Reply privately action in group chats` — new
  `lib/private-reply.ts` (`privateReplyUnavailableReason`/`canReplyPrivately`,
  `privateReplyErrorKey`, `quoteForPrivateReply`), `api.openDirectChatFromMessage`,
  Reply privately in `message-actions-sheet.tsx` and `chat/[id].tsx` (opens or
  reuses the chat, prepends a plain-text quote to its draft, guards double taps
  and the offline copy), `chat.replyPrivately*` copy in every locale,
  `sender-label.ts` `PERSON_JID` also matches `hosted.lid`/`hosted`. New row
  66; rows 7/53/5/35 notes.
- `4cab7a7` `fix(server): harden private replies and address review findings` —
  server private-reply/merge hardening and docs/API title-fallback note;
  `openapi.yaml` removes 403 from the Instagram feed/reels responses and adds
  404 to the link-preview endpoints. Row 66/62/63 contract notes.
- `7bf684c` `feat(mobile): typing indicator for local chats, local photo
  capability and real clip pal avatar` — `chat/[id].tsx` gates the typing
  suffix on `capabilities.typing`, adds `stopTyping` and sends `typing:false` on
  send/blur/capability loss; `lib/beta.ts` gives a local 1:1 room `typing`,
  `media` and `attachments`; `composer.tsx` shows the local photo archived copy
  when media is supported and stops typing on submit/blur; `clip-pal-avatar.tsx`
  renders the bundled artwork; web capability/connections fixes; `en.ts` adds
  `chat.typing` (`typing…`) in every locale. Rows 42/43/5/15/56/60/35.
- `b9860d0` `fix(clip-pal): resolve opencode path, tone down coder routing,
  boost Gen Z and get a real avatar` — new `apps/mobile/assets/clip-pal.png`
  and `brand/assistant/clip-pal.png`, server clip-pal routing/Gen Z prompt and
  deploy scripts. Rows 15/60 notes.
- `0f6ce45` `feat(clip-pal): read photo attachments in local chat with vision
  fallback` — server clip-pal agent/media/model/prompt scripts and tests read
  local-chat photo attachments with a vision fallback. Rows 15/60 notes; no
  client or contract shape change.
- `0a3cf44` `feat(server): local chat typing presence and media fan-out` —
  server `local.rs`/API/models now relay `POST /chats/{id}/typing` in a local
  1:1 room to the peer (gated by `privacy.typing_indicators`, lobby still
  rejects with 409), copy one attached media item into the peer's vault as a
  fresh media id (lobby 409; text-only fallback on unreadable bytes), and
  document the `/internal/agent/notify`/`typing` routes; `openapi.yaml` and
  contracts comments describe the 1:1 local capability shape (`local_dm` adds
  receipts, edits, deletes, reactions, mentions, typing, media; static `local`
  stays lobby text-only). Rows 42/43/19/15 notes; no client RN change.

`last_synced_beta` moved to `0a3cf44cd3a47903a42168fd179b05872002e77e`.

Contract notes: `packages/contracts/src/index.ts` and `openapi.yaml` gain
`Capabilities.private_reply` (additive boolean, true only for WhatsApp),
`OpenDirectChatFromMessageRequest` and `POST /api/v1/chats/direct/from-message`;
the docs note server-side cross-chat `reply_to` is rejected with 400; the
Instagram feed/reels endpoints and `LinkPreview`/`GET /api/v1/link-preview` +
`/link-preview/image` are now documented in the contract (404 added to the
link-preview responses, 403 removed from Instagram feed/reels). No existing
conversation/message/media shape the Kotlin client speaks changed, and the port
does not parse capabilities or link-preview/Instagram shapes yet (rows 43/63/62
are `not started`). `packages/client-core` only adds an assertion to
`tests/sources.test.ts`; no client-core semantics changed. `docs/BETA-CONTRACT.md`
gains the private-reply capability row/description. `en.ts` adds the private
reply copy and `chat.typing`; `theme.ts` and `variant.ts` are unchanged.
`0a3cf44` changes only server-side local 1:1 behavior and contract docs
(`openapi.yaml` descriptions; `docs/API.md`/`docs/LOCAL-MESSAGING.md`; the
`/internal/agent/*` routes are documented in `API.md` without contract
schemas). No genuinely new feature beyond row 66 needs a row: the rest lands in
existing rows (1/2/5/7/8/9/15/19/21/22/29/33/35/42/43/45/46/48/52/53/56/60/62/63/65).

Slice: row 1, login auth-route re-sync (row 1 back to `ported`):

- `AuthRoute.kt` carries beta 99147d4's `lib/auth-route.ts`: a new
  `AuthDecision.PendingShare`, `AuthRouteOptions(pendingShare)`, the unlocked
  entry rule (only the root redirects; a hidden entry under `/share` or the
  workspace stays quiet), the unlocked auth rule (hidden auth group renders
  quietly; pending share wins over app redirect and welcome; only an auth form
  path acts), `isAuthFormPath`/`isRootPath`, `isSharePathname`,
  `shouldIssueAuthRedirect` (never pulls off `/share` or a deeper workspace
  screen; onboarding avoids `/share` and auth forms; auth/offline/setup gates
  may still pull off `/share`), and `focusedRouteChain`/
  `focusedPathFromRouteChain` over typed `RouteStateNode`/`RouteStateRoute`
  models (nested walk, 32-depth cap, invalid index falls back to the last
  route, root and trailing index stripped). `AuthRouteTest` covers the pending
  share precedence, redirect guard and focused-chain rules.
- The port still has no share route or navigation container, so the layout and
  `AuthRedirect` call sites that pass the live route/pending-share state are
  not drawn; the pending-share boot copy stays with row 52. Beta 99014ca's
  `lib/auth.tsx` sensitive-cache clear is a logout/account-switch cache rule
  (link previews row 63, media purge row 19), and vault unlock is unchanged;
  row 1's sign-in copy is unchanged.

### 2026-12-19 (thirtieth run) — intake, then row 16

Intake: `origin/beta` moved from `e149811` to `a045632`, 10 commits after
`last_synced_beta`. Each commit and what it means for the port:

- `a045632` `feat(android): paste images from Gboard into the composer` —
  `lib/clipboard-image.ts` (`ClipboardPasteEvent`, `IMAGE_PASTE_DEDUPE_MS`
  1500, `imagePasteKey`, `acceptImagePasteEvent`, `clipboardPasteEventResult`),
  `composer.tsx` (focused-field image-paste events with source dedupe, photo
  room/editing gate, same staged upload path), native `ImagePasteEditText`/
  `ImagePasteInputConnection`/`ImagePasteBridge`/`ClipboardImageStore` and
  `plugins/with-image-paste.js`. Row 48; rows 5/19 notes.
- `d5f47d9` `style(server): format crate and fix batch-introduced lints` —
  server formatting/lints only, no client or contract change.
- `61069a9` `fix(mobile): keep photo picker send action visible at the top` —
  `app/(app)/picker.tsx`, `components/media-picker.tsx`, new pure
  `selectionActionCopy`/`pickerSendActionCopy` in `lib/media-picker.ts`, tests.
  Row 45.
- `9f6039d` `fix(mobile): add disabled prop to SettingsRow for experimental
  gating` — shared `components/ui/settings-row.tsx`. Rows 8/62.
- `6baf7f4` `fix(polls): guard merges and persist partial state` —
  `lib/beta.ts` `mergePollUpdate` rewritten (complete snapshot only when not
  `counts_partial` and every option has a tally row; complete may lower counts
  or drop voters; partial/sparse merges monotonically with option/voter union,
  names preserved and anonymous kept anonymous; local ballot kept; public
  complete snapshot with positive totals and no voter list keeps known
  voters), server/bridge poll persistence/recovery. Rows 16 (already stale) and
  21 (in progress); no contract file change.
- `8260cbe` `fix(mobile): tolerate reaction emoji variants in toggles and
  grouping` — `lib/beta.ts` (`toggleReaction`/`groupReactions` via
  `ownReactionEmoji`/`sameReactionEmoji`/`bareEmoji`), `chat/[id].tsx` unreact
  uses stored own emoji, `message-row.tsx` double-tap heart check,
  `reaction-gallery.tsx` remove label uses emoji name, `lib/sheet-snap.ts`
  `effectiveHandleOnlyDrag` + `ui/sheet.tsx` (headerless sheet keeps full-sheet
  drag). Rows 22/6/7; row 5 already stale (no tick/reply change).
- `ce601a3` `fix(link-previews): proxy preview images and address review
  findings` — `lib/link-preview-client.ts` (10 s timeout, 100-entry failure
  cache, `linkPreviewFailureRemaining`, `linkPreviewImageSource` to the
  authenticated `/api/v1/link-preview/image?url=` proxy), `link-preview-card.tsx`
  (proxy image/favicon with bearer token, 350 ms long-press to message actions,
  retry after failure cooldown), `message-row.tsx` long-press forwarding, server
  SSRF-guarded image proxy and `docs/API.md`; no `packages/contracts`/openapi
  entry. Rows 63/5.
- `7dd9adb` `fix(mobile): emoji gallery scroll, font scale and qualification
  fixes` — `reaction-gallery.tsx`, `message-actions-sheet.tsx`, `ui/sheet.tsx`,
  new `lib/emoji-grid.ts`, catalog/palette/meme qualification fixes,
  `reaction-emoji.ts` `reactionChoice` variant compare,
  `appearance-options.tsx` draws `GEN_Z_QUICK_EMOJI`. Rows 22/65/60/6/7/8.
- `7e7a400` `fix: finish unlimited-user setup flow and edge cases` —
  server setup/instance/username handling, web setup copy/locales, contract
  `InstancePatch.max_users` and `SetupRequestBase.max_users` are
  `number | null` (omitted/null keeps value, 0 unlimited, max 4294967295),
  `docs/API.md`/`docs/SECURITY.md` (username check reports
  `registration_open: false` at the cap; register still enforces). Row 3;
  no ported Kotlin client speaks setup/instance/registration yet.
- `99147d4` `fix(mobile): stop stale auth redirects from clobbering the share
  screen` — `lib/auth-route.ts` (pending-share decision and precedence,
  `AuthRouteOptions`, hidden entry/auth quiet under `/share`/workspace,
  `isSharePathname`, `shouldIssueAuthRedirect`, `focusedRouteChain`,
  `focusedPathFromRouteChain`, `isAuthFormPath`, `isRootPath`),
  `error-boundary.tsx` (live focused route at resume), entry/auth/workspace
  layouts and `share.tsx`, `share-intent.ts` `isShareRoute`; plus the new emoji
  gallery files (`lib/emoji-catalog.ts`, `emoji-search.ts`, `gen-z-emoji.ts`,
  `reaction-emoji.ts`, `reaction-gallery.tsx`). **Row 1 flipped `stale`** (its
  `AuthRoute.kt` carries `auth-route.ts`); rows 52/22/65/60 notes.

`last_synced_beta` moved to `a045632d0a0292a3f5131e0ce67d88c66800966c`.

Contract notes: `packages/client-core` and `docs/BETA-CONTRACT.md` are
unchanged; `apps/mobile` locale strings and `theme.ts`/`variant.ts` are
unchanged. `7e7a400` changes the contract's `InstancePatch.max_users` and
`SetupRequestBase.max_users` to `number | null` (u32 max; omitted/null keeps
the current value) and clarifies the username-check `registration_open` cap
behaviour; no ported Kotlin code speaks setup/register/instance (row 3 is
`not started`). `ce601a3` documents `GET /api/v1/link-preview` and
`GET /api/v1/link-preview/image?url=` in `docs/API.md` (both still have no
`packages/contracts`/openapi entry; row 63). `6baf7f4` changes the shared
`mergePollUpdate` semantics on the realtime poll path (rows 16/21) and the
server/bridge poll persistence without a contract shape change. No genuinely
new feature needs a new inventory row: every commit lands in an existing row
(3/5/6/7/8/21/22/45/48/52/60/62/63/65; row 1 flipped stale).

Slice: row 16, realtime poll merge re-sync (row 16 back to `ported`):

- `Poll.kt` `mergePollUpdate` now matches beta 6baf7f4's rule for the poll
  fields the port models: a native update is authoritative only as a complete
  snapshot (not `counts_partial` and carrying a tally row for every option);
  a complete snapshot may lower counts; a partial/sparse update merges
  monotonically (per-option counts never decrease, options are unioned, the
  result stays `counts_partial`); anonymity sticks; the local ballot is always
  kept; non-native polls still replace. Network voter identity union
  (`Poll.voters`) stays with row 21 because the Kotlin `Poll` does not model
  `voters` yet.
- `RealtimeEvents.kt` adds `mergeMessagePoll`, `mergeStoredPoll`,
  `patchLoadedPoll`, `applyPollMessageToChats` and `applyPollToChats`:
  `message.updated` folds the stored poll into an incoming whole message when
  both carry one; whole-message `poll.updated` merges, patches/inserts into the
  loaded log and refreshes the matching inbox row's snippet and facts;
  bare `poll.updated` requires `message_id`+`chat_id`, merges into the stored
  poll when present, patches the open chat or cached page without adding a
  missing message, and sets the matching row's preview to
  `Poll: <merged question>` with the poll mark.
- `SpikeViewModel` uses those helpers: `message.updated` merges against the
  open chat or cached page before patching; `poll.updated` uses loaded-log
  rules, refreshes rows even when the log is not loaded, and drops the old
  `ingest()` path that could not patch cached pages. `RealtimeEventsTest` and
  `PollTest` cover the merge, patching and row rules.

### 2026-12-19 (twenty-ninth run) — intake, then row 19

Intake: `origin/beta` moved from `a947314` to `e149811`, 26 commits after
`last_synced_beta`. Each commit and what it means for the port:

- `7b54695` `feat(mobile): jumbo emoji messages and Gen Z emoji memes` —
  new `lib/emoji-size.ts` (cluster classifier + tiers: single 64/78, few 40/50,
  many 24/31), new `lib/emoji-memes.ts` (36 bundled meme captions, bare-emoji
  lookup), `message-row.tsx` (jumbo bubble glyphs + pop, Gen Z meme sticker,
  quote max-width fix), `emoji-section.tsx`/`appearance-section.tsx` (Emoji
  settings cluster), `gen-z-mode.ts`/`gen-z.ts` (`singleEmojiMemes` default
  true, device-local toggle), `settings-search.ts`. Rows 5 (already stale), 34,
  60; new row 65.
- `9f0d3aa` `fix(mobile): allow swiping while video loads in the viewer` —
  `media-view.tsx`, new `viewer-swipe-surface.tsx`, `video-player.tsx`,
  `media.ts` (in-flight `downloadMedia` join keyed target + `open`/`reveal`,
  shared progress listeners). Rows 19 (already stale), 46.
- `d0f6a0d` `fix(mobile): Instagram login survives credential manager and
  keeps a back arrow` — `instagram-login-sheet.tsx`,
  `lib/instagram-session.ts`, `react-native-webview` patch. Row 9.
- `d05db1c` `fix(mobile): defer viewer video swap during gestures and discard
  partial downloads` — `media-view.tsx`, `viewer-swipe-surface.tsx`,
  `media.ts` (cache-hit check inside the shared task; partial/error file
  discarded on failure). Rows 19, 46.
- `acf7f67` `feat(android): media preview in message notifications` —
  native `MessageNotificationService.kt`, `with-message-notifications.js`,
  server media-preview endpoint. Row 32.
- `ee0621a` `fix(mobile): close viewer swipe deferral races and harden media
  cache cleanup` — `media-view.tsx`, `viewer-swipe-surface.tsx`, `media.ts`
  (tainted targets remembered when cleanup fails). Rows 19, 46.
- `95fff2f` `feat(mobile): experimental Instagram feed and reels` — new
  `app/(app)/experimental/instagram.tsx`, `components/experimental/
  instagram-feed.tsx`/`instagram-reels.tsx`,
  `components/settings/experimental-section.tsx`, `lib/experimental-instagram.ts`,
  `lib/api.ts` feed/reels reads, `device-prefs.ts`
  (`experimentalInstagramFeed` off by default), `settings-sections.ts`/
  `settings-search.ts`, `types.ts`. Rows 8/9 note; new row 62.
- `917bd0e` `fix(mobile): address emoji review findings` — `message-row.tsx`,
  `lib/emoji-size.ts` (default-emoji BMP, VS15/VS16, flags, dangling ZWJ),
  `lib/emoji-memes.ts` (variation/skin-tone normalization), `bubble-meta.ts`
  quote layout. Rows 5, 23, 65.
- `f5ee765` `feat(bridge): Instagram feed and reels browsing API` — server
  routes + `services/bridge-meta` browse/session clients, fixtures and tests.
  Row 62 (and the row 9 account-session note).
- `8898cba` `feat: link previews in chat` — new
  `components/link-preview-card.tsx`, `lib/link-preview.ts`/
  `link-preview-client.ts`, `message-row.tsx` (preview card in a text bubble,
  no time hug), `chat/[id].tsx` (disabled for muted/archived/left/snoozed
  chats and until chat metadata loads), server `GET /api/v1/link-preview`
  (`link_preview.rs`). Row 5; new row 63. No `packages/contracts`/openapi
  entry for the route.
- `fb98791` `fix(mobile): restore viewer strip and surface deferred errors
  after cancelled swipe` — `media-view.tsx`. Row 46.
- `6cebeb5` `feat(mobile): media tab with filters in chat info` — new
  `components/chat-media-tab.tsx`, `lib/chat-media.ts`, `details-sheet.tsx`
  Media tab, `chat/[id].tsx` open-message jump, `lib/api.ts` `chatMedia()`,
  server `GET /api/v1/chats/{id}/media` + storage, contract
  `ChatMediaItem/Counts/Page/Query/Filter`. Rows 5/6; new row 64.
- `bb25e95` `feat(android): download and install the APK when an update
  fails` — `update-gate.tsx`, `update-screen.tsx`, `app-update.ts`, `ota.ts`,
  new `update-install.ts`/`update-installer.ts`/`update-request.ts`, native
  `UpdateInstallerModule.kt`, `device-section.tsx`, plugin. Row 33 (row 8
  settings note).
- `ce44631` `fix(mobile): keep the last word rendered on Android 15+` —
  React Native 0.88.2 bump in `package.json`/lockfile plus tests only; no
  Kotlin change.
- `2800029` `fix(android): harden notification preview cache and poster
  test` — native `MessageNotificationService.kt`, small server change. Row 32.
- `48993bb` `fix(mobile): Instagram login review follow-ups` —
  `instagram-login-sheet.tsx`, `instagram-session.ts`, patch. Row 9.
- `26d6df2` `fix(android): harden update cancel, cache path and retry state`
  — `update-gate.tsx`, `app-update.ts`, `update-install.ts`, plugin. Row 33.
- `c9b5095` `feat(mobile): distinct shade for reply quotes` —
  `message-row.tsx` (quote shade on both sides, bubble ink), `appearance.ts`
  (`incomingQuoteColor`/`outgoingQuoteColor` through `quoteWash`),
  `variant-style.ts`, `bubble-meta.ts`, `emoji-size.ts` ZWJ tweak. Rows 5, 23,
  34.
- `917530f` `fix(polls): persist poll state across restarts and recover
  secrets` — `lib/realtime.tsx` (merge the stored poll into `message.updated`
  and whole-message `poll.updated`, merged question in the `poll.updated`
  inbox preview), `lib/beta.ts` `mergePollUpdate` (keep known counts/voters/
  names on all-zero/partial updates), `poll-card.tsx` (unique trimmed named
  voters), `poll-error.ts` (`poll_secret_unavailable`), server/bridge poll
  state persistence and voter recovery. **Row 16 flipped `stale`** (the
  realtime handler ported there changed); row 21 notes.
- `f1ab3a0` `fix(mobile): hide view-once text in media tab and polish
  filters` — `chat-media-tab.tsx` (405/501 only means unsupported, last counts
  kept, busy rows disabled), `lib/chat-media.ts` link regex, server storage
  hides view-once. Row 64; row 6 note.
- `0effcc2` `fix(mobile): experimental feed review follow-ups` —
  `experimental/instagram.tsx`, feed/reels components,
  `experimental-instagram.ts`, `api.ts`, `settings/experimental-section.tsx`,
  `settings-sections.ts`, `en.ts` + other locales experimental strings,
  server error mapping. Row 62; rows 8/9/35 notes.
- `57669ce` `fix(mobile): sharing while signed out no longer loops the login
  screen` — `lib/share-intent.ts` (`decideShareIntentRoute`,
  `pendingShareNotice`, `redirectShareSystemPath`), `share-intent-native.ts`,
  `app/+native-intent.ts`, `app/index.tsx`, `login.tsx`, `unlock.tsx`,
  `setup.tsx`, `add-apps-window.tsx`, new `keyboard-avoiding.tsx`,
  `keyboard-inset.ts`. Rows 1/2 (the new pending-share notice only; sign-in and
  vault unlock are unchanged, so both stay `ported`), 52; setup/keyboard notes.
- `bf8c65b` `fix(mobile): show pending share notice on setup and sharpen
  keyboard note` — `setup.tsx`, `keyboard-inset.ts`. Row 52; row 3 note.
- `2e93df6` `fix(polls): preserve poll ids across echoes and harden recovery`
  — server/bridge only (`api/mod.rs`, `baileys.ts`, `poll-state.ts`, tests).
  Row 21 note.
- `e149811` `feat: remove the total user-count limit` — `max_users` may be
  `0`/omitted (unlimited); server/auth/config/db/models, web setup/instance,
  all mobile/web locales registration copy, `packages/contracts`
  (`InstanceResponse`, `InstancePatch`, `UsernameCheckResponse`,
  `SetupRequestBase` min 0/default 0). Rows 3/9/35 notes; no ported Kotlin row
  speaks instance/registration yet.

`last_synced_beta` moved to `e149811d5e09fd63874f9fb72d9b6210f1306211`.

Contract notes: `6cebeb5` adds `GET /api/v1/chats/{id}/media` and
`ChatMediaItem/Counts/Page/Query/Filter` (kinds all/photo/video/sticker/link/
file/audio, `before` cursor, limit 1..200 default 60, whole-chat counts) — new
row 64. `e149811` changes `max_users` to minimum 0/default 0 meaning unlimited
and `registration_open` true when `max_users == 0 || user_count < max_users`,
plus the same on `UsernameCheckResponse`; registration/setup are unported
(rows 3/8/9) so no ported Kotlin client shape changes. `8898cba` adds the
server `GET /api/v1/link-preview` route without a `packages/contracts` or
openapi entry (recorded as a gap). `packages/client-core` and
`docs/BETA-CONTRACT.md` are unchanged.

Slice: row 19, media download cache hardening re-sync (partial; row 19 stays
`stale` for its earlier open items):

- `MediaDownloadGate` in `Media.kt`: `mediaDownloadKey` is target path +
  `open`/`reveal` flags; concurrent callers for one key join one task and each
  listener gets the current progress and later updates; a failed task releases
  the key; `deleteIfPresent` treats a missing file as already clean; a target
  whose cleanup fails is tainted until a later attempt deletes it or a
  successful write clears it.
- `Api.downloadMedia()` joins the gate, runs the cache-hit check inside the
  shared task, writes `.part` then renames, deletes target and `.part` when a
  write/read fails (tainting if cleanup fails) and clears the taint on success;
  the 410/network error mapping is unchanged.
- Unit-tested in `MediaDownloadTest`: key flags, concurrent join + shared
  progress, retry after failure, taint state and idempotent delete.

### 2026-12-19 (twenty-eighth run) — intake, then row 4

Intake: `origin/beta` moved from `3581c3e` to `a947314`, two commits after
`last_synced_beta`:

- `f779eae` — code `fix(polls): show real WhatsApp votes and "sent a poll" notifications`: server `apps/server/src/api/mod.rs` (real bridge totals/voter names survive and merge, malformed poll updates keep the known body, `message_preview` returns `Poll: <question>` or `Poll`, poll notifications read `sent a poll` with the `kind` field and never leak the question/options), bridge poll vote/normalize changes, Android `MessageNotificationService.kt` (`kind == "poll"` → `sent a poll`), and mobile tests for `pollTotals`/`votersForOption`/partial marker. Rows: 21 (poll rules already match; server now supplies the totals; note added), 32 (notification kind field note added), 4 (server preview note). No stale flip; no contract file changed.
- `909ce80` — `release(mobile): 0.6.27 (versionCode 56)`; `app.json`/`package.json` only.
- `a947314` — docs only (`DONE.md`, `TODO.md`).

`last_synced_beta` moved to `a947314df231ad00fd45f32dac1a616f3cc86104`.

Contract notes: none — `packages/contracts` and `docs/BETA-CONTRACT.md` are
unchanged. The server's FCM data payload now carries `kind` (client-side
notification service reads it; row 32), and the server preview for a poll row
is now `Poll: <question>`/`Poll`.

Slice: row 4, inbox filter/search/total re-sync (partial; row 4 stays `stale`
for its earlier open items):

- `InboxFilter.kt` (pure rules from `app/(app)/index.tsx`): the five filters
  (`All`, `Unread`, `Archived`, `Starred`, `Snoozed`), `inboxUnreadTotal`
  counted per chat with muted/snoozed skipped, `inboxSnoozedTotal`,
  `isSnoozed` on the device clock, `visibleInboxChats` (snoozed chats only in
  the Snoozed tab, unread filter skips muted/read, archived/starred gates,
  trimmed case-insensitive search over title/preview/newest text/source/
  account name/labels with a muted chat's preview and text blanked, pinned
  chats first then newest activity then title) and the per-filter empty copy
  from `en.ts`. Unit-tested in `InboxFilterTest`.
- `Chat` parses the contract's `archived`, `pinned`, `snoozed_until` and
  `account_id` and keeps the newest message's text (`lastMessageText`); cache
  v7 persists them plus `source`, with the round trip tested.
- `InboxScreen` replaces the spike wordmark header with the ppipac search pill
  (placeholder, clear button, long-press keeps the inset HUD), adds the
  horizontally scrolling filter chips with unread/snoozed badges, ticks the
  snooze clock every 30 s, filters the list and draws the filtered-empty state
  with the "Clear search and filters" button. Still open here: the sender
  prefix (WhatsApp-only, row 34), local star/pin/label prefs and the accounts
  map (rows 28/9), and the search-all-messages / settings header actions
  (rows 10/8).

### 2026-12-19 (twenty-seventh run) — intake, then row 19

`origin/beta` is still `3581c3ec4d91be14f676cad215cfe3b4b19dc957`, the same as
`last_synced_beta`: no client changes, nothing to map and nothing to move.
`last_synced_beta` stays where it is (the sync timestamp is refreshed in this
doc and `port-status.json`).

Contract notes: none; no shared file or contract shape changed.

Slice: row 19, media, re-synced to beta 44f99eb's media box sizing and loading
placeholder (partial; row 19 stays `stale` for its earlier open items):

- `Conversation.kt` carries `fitMediaBox` and the media-height constants
  (`lib/bubble-meta.ts`), `videoFitRatio`/`mediaFitRatio`
  (`lib/video-playback.ts` + `media-view.tsx`), `stickerBox` (long edge capped
  at `min(148, 34 % of the screen)`, 48 dp floor) and `mediaBoxSize` (an album
  cell keeps its uniform tile, a sticker its own aspect, photos/clips fit
  without cropping); `MEDIA_MIN_HEIGHT`/`MEDIA_MAX_HEIGHT` and `GROUP_GUTTER`
  join the media box rules. Unit-tested in `ConversationTest`.
- `MediaPreview.kt` carries `previewThumbnailAvailable` (a sticker's own webp
  is its preview unless view-once); `MediaPreviewTest` covers it.
- `ChatScreen` draws an image/video/sticker preview in that fitted box on the
  bubble fill with the breathing kind mark (`MediaLoading`: 12→18 % over
  900 ms; the kind label's initial stands in for the missing core icon), keeps
  the video loading overlay inside the box, uses the media bubble's 4 dp
  padding, the bare transparent sticker bubble and the fitted bubble max width,
  and falls back to the attachment card when no thumbnail is available. The
  port still has no image loader, so no compact retry card or play glyph
  (row 38) and no inline voice notes (row 20); the viewer close guard stays
  row 46 and share `initialAssets`/`stagedGlyph` row 52.

### 2026-12-19 (twenty-sixth run) — intake, then row 5

`origin/beta` is still `3581c3ec4d91be14f676cad215cfe3b4b19dc957`, the same as
`last_synced_beta`: no client changes, nothing to map and nothing to move.
`last_synced_beta` stays where it is (the sync timestamp is refreshed in this
doc and `port-status.json`).

Contract notes: none; no shared file or contract shape changed.

Slice: row 5, chat, re-synced to beta 44f99eb's album grid (partial; row 5 stays
`stale` for its earlier open items):

- `Conversation.kt` carries `lib/conversation.ts`'s `sameConversationGroup`,
  `albumEligible`, `sameAlbum` and `findAlbums`, and `lib/bubble-meta.ts`'s
  `mediaBoxWidth` and `albumCellSize`: consecutive photos/clips from one
  resolved author inside the 5-minute same-day window become one album run
  (oldest first, keyed from the oldest id so a newer photo does not remount
  it); a sticker, view-once item, caption, text or poll stays its own bubble.
  Unit-tested in `ConversationTest`.
- `ChatScreen` builds one `Row.Album` per run instead of separate bubbles: a
  2-column grid inside a 4 dp inset bubble, 2 dp gap, 10 dp cell radius, tile
  height 0.8× the cell with a 64 dp floor, sender label above on the oldest
  photo of the group, time and ticks of the newest photo. Album rows have no
  entrance animation, as in RN. Each cell still draws the attachment card
  because the port has no image loader yet (row 38).
- Still open from earlier betas: bubble tokens and the variant separator, the
  wall layer and the shared dialog.

### 2026-12-19 (twenty-fifth run) — intake, then row 19

`origin/beta` is still `3581c3ec4d91be14f676cad215cfe3b4b19dc957`, the same as
`last_synced_beta`: no client changes, nothing to map and nothing to move.
`last_synced_beta` stays where it is (the sync timestamp is refreshed in this
doc and `port-status.json`).

Contract notes: none; no shared file or contract shape changed.

Slice: row 19, media, re-synced to beta 01f1478's staged-attachment upload state
machine and composer staging (partial; row 19 stays `stale` for its earlier open
items):

- `UploadPreview.kt` carries `lib/upload-preview.ts`: the upload state machine
  (`Uploading`/`Done`/`Failed`, `UPLOAD_START`, `uploadReducer`,
  `ringFraction`, `isUploading`, `isPreviewable`), with progress clamped to
  0..1, done at a full ring, failure freezing the last progress and keeping
  the reason, and late progress ignored once terminal. Unit-tested in
  `UploadPreviewTest`.
- The composer stages every picked file immediately with a stable local key
  (`StagedMedia.key`) before the first upload starts, so the strip is visible
  for the whole transfer. Each item carries its own `UploadState` fed through
  the reducer; the chip draws a 3 dp determinate progress bar while uploading,
  the landed size when done, and "Upload failed" with the failure mark when it
  fails. A failed item stays in the strip (removable, never resurrected after
  removal) and a removed item's late upload events are ignored.
- Send is gated on `!uploading` and landed media only (`stagedReady`): a
  half-uploaded or failed item is not content, and the caption/view-once
  checkbox uses the first staged item's known kind.
- Still open from earlier betas: media box sizing and breathing placeholder,
  compact retry card and play glyph, inline voice notes, share
  `initialAssets`/`stagedGlyph` and the viewer close guard (rows 20/38/46/52).

### 2026-12-19 (twenty-fourth run) — intake, then row 5

`origin/beta` is still `3581c3ec4d91be14f676cad215cfe3b4b19dc957`, the same as
`last_synced_beta`: no client changes, nothing to map and nothing to move.
`last_synced_beta` stays where it is (the sync timestamp is refreshed in this
doc and `port-status.json`).

Contract notes: none; no shared file or contract shape changed.

Slice: row 5, chat, re-synced to beta 0e196f6's list-level bubble entrance
(partial; row 5 stays `stale` for its earlier open items):

- `MessageEntrance.kt` carries `lib/message-entrance.ts`: `createEntranceState`
  and `planMessageEntrance` (first non-empty snapshot is the baseline; a later
  unseen id animates only when fresh in the 4 s window and not older than the
  oldest loaded message; an optimistic `local:*` replacement skips the saved
  outgoing id; an empty snapshot keeps the state), plus the 200 ms / 260 ms
  timing, 10 dp rise and 0.96→1 scale constants. Unit-tested in
  `MessageEntranceTest`.
- `ChatScreen` keeps the plan per chat at list level and recomputes it when the
  message snapshot changes, clearing the planned ids after 260 ms; the old
  per-mount 220 ms `FreshEntrance` wrapper is replaced by a keyed
  `MessageEntrance` row wrapper that animates opacity, 10 dp rise and scale
  over 200 ms with an ease-out cubic only for a planned id. `MessageFresh.kt`
  keeps `isFresh` and the 4 s window as the plan's freshness rule.
- `SpikeViewModel` optimistic ids now use RN's `local:` prefix (`"local:N"`),
  so the optimistic-replacement rule recognises them.

### 2026-12-19 (twenty-third run) — intake, then row 29

`origin/beta` is still `3581c3ec4d91be14f676cad215cfe3b4b19dc957`, the same as
`last_synced_beta`: no client changes, nothing to map and nothing to move.
`last_synced_beta` stays where it is (the sync timestamp is refreshed in this
doc and `port-status.json`).

Slice: row 29, read receipts, re-synced to beta b2dbde1's read-only seen-by
rule:

- `SeenBy.kt` `latestSeenByMessageId()` skips any outgoing message whose
  status is not `read`, so a delivered-only message with stale readers never
  takes the `Seen by` line from an older read message (or shows one on its own).
- `seenByForMessage(message, direct)` is `message-row.tsx`'s `seenBy`: only an
  outgoing, non-direct message with `status == "read"` gets `seenBySummary(readers)`.
  The `ChatScreen` bubble uses it, so the line and the tick accessibility label
  (`seenBy ?: "Delivery status"`) both stay off for delivered/played acks while
  every bubble with readers keeps its tick entry and reader sheet.
- Unit-tested in `SeenByTest`; row 29 is `ported` again.

### 2026-12-18 (twenty-second run) — intake, then row 17

`origin/beta` moved from `639aa195df893b9a0a40d9b63992ef1d2c0229b5` to
`3581c3ec4d91be14f676cad215cfe3b4b19dc957` (*feat(mobile): swipe between photos
in the chat viewer*), 2 client commits, merged into `kotlin` with no conflicts.

Intake:

- 4217b19 (*feat(mobile): search chats in the share screen*): new
  `lib/chat-search.ts` (`chatMatchesQuery`/`filterChatRows`: trimmed
  case-insensitive title match, an empty query keeps the full order) and
  `components/ui/search-field.tsx` (the inbox search pill extracted as a shared
  field with an optional leading press, clear button and trailing slot).
  `app/share.tsx` adds the field above the "Send to" chat list, keyboard-inset
  bottom padding, drag dismissal and the `No chats match “<query>”` / `Try a
  different name or clear the search.` empty copy. `app/(app)/index.tsx` renders
  the same `SearchField` with no visual change. Rows 52 and 10 notes; row 4 note.
- 3581c3e (*feat(mobile): swipe between photos in the chat viewer*): new
  `lib/media-viewer-queue.ts` (chronological oldest-first queue of loaded
  image/video messages, album items individually, unopened view-once media
  excluded, 48 px / 500 px/s / 10 px flick and 10 px rubber-band thresholds) and
  `lib/media-viewer-queue-context.tsx`; `media-view.tsx` becomes a horizontal
  pager between queue items, `zoomable-image.tsx`/`video-player.tsx` share the
  drag, and `chat/[id].tsx` mounts the queue provider around the list. Row 46
  note; rows 5 and 19 notes. No ported row flipped.

Contract notes: no change to `packages/contracts`, `packages/client-core` or
`docs/BETA-CONTRACT.md`; the `/api/v1` paths, envelopes and socket frames are
unchanged. `last_synced_beta` moves to 3581c3e in this doc and in
`port-status.json`.

Slice: row 17, message cache + offline mode, re-synced to beta b2dbde1's
read-only reader rule (partial; its earlier open items stay where documented):

- `MessageCache.applyReceiptEventReaders(messages, status, readers)` merges
  receipt `reads` only when the receipt status is `read`; a `sent`,
  `delivered` or `failed` ack leaves the log untouched, matching
  `lib/realtime.tsx`'s `event.status === "read" && Array.isArray(event.reads)`.
  `SpikeViewModel`'s `receipt` handler uses it instead of calling
  `applyReceiptReaders` unconditionally. Unit-tested in `MessageCacheTest`.
- Row 29's half of b2dbde1 (`Seen by` drawn only when `status == "read"`,
  `latestSeenByMessageId` skipping non-read messages) stays stale for its own
  next-run re-sync.

### 2026-12-18 (twenty-first run) — intake, then row 19

`origin/beta` moved from `5e8a2ab845b140440ae3ac3df74f079720bb134a` to
`639aa195df893b9a0a40d9b63992ef1d2c0229b5` (*fix: make view-once photos work
end to end*), 2 client commits, merged into `kotlin` with no conflicts. Intake:

- b2dbde1 (*fix: show seen-by only on a real read, not on delivery*):
  `message-row.tsx` draws the `Seen by` line only when `message.status ===
  "read"`; `lib/seen-by.ts` `latestSeenByMessageId` skips non-read messages;
  `lib/realtime.tsx` merges receipt `reads` only when `event.status === "read"`;
  the server clears stale reader rows on a real read, never stores readers from
  delivered/played acks, and the bridge maps only `readTimestamp` to a reader.
  **Row 29 flips to `stale`**; **row 17 flips to `stale`** (realtime receipt
  handler / cached readers). Row 16 note (frames unchanged), row 5 note.
- 639aa19 (*fix: make view-once photos work end to end*):
  `lib/media-preview.ts` keeps unopened view-once media as a plain placeholder
  and `needsReveal` only after the server-recorded view; `components/media-view.tsx`
  freezes `viewerRequest` at tap, drops the blurred preview, changes the copy to
  "Tap to view once" / "Already viewed" / "Not kept on this server", and maps an
  already-viewed answer; `components/composer.tsx` sends `view_once` only on the
  first staged photo/video/audio when the source allows it, shows the checkbox
  only then with the `archive.keep_view_once` copy, and stops sending
  `view_once` on upload; `chat/[id].tsx` patches `viewed_at` locally before the
  offline check; `lib/format.ts` reads "View-once media" without media; server
  download/thumbnail/preview/notification and bridge `view_once` changes. Row 19
  (already `stale`) re-synced in this commit; rows 4, 5, 46 notes.

Contract notes: no change to `packages/contracts`, `packages/client-core` or
`docs/BETA-CONTRACT.md`, and the `/api/v1` paths and error envelope are
unchanged. Server behaviour the Kotlin client speaks changed: `GET
/api/v1/media/{id}?open=1` records the view and the archived copy is reachable
only with `reveal=1` when spent and `archive.keep_view_once` is on; bytes and
thumbnail are deleted after the view when that preference is off; `reveal=1`
before the open is 403; the unopened view-once thumbnail is 403 and the spent
one 410 when not kept; `POST /chats/{id}/messages` `view_once` is WhatsApp-only
and the message flag overrides the media upload flag; the server preview,
notification content and push picture never expose a view-once caption
("View-once photo", "Tap to view once"). `last_synced_beta` moves to 639aa19 in
this doc and in `port-status.json`.

Slice: row 19, media, re-synced to beta 639aa19's view-once end-to-end change
(partial; earlier media items stay open):

- `MediaPreview.kt`: unopened view-once returns `Placeholder` even with a
  thumbnail, `shouldBlurPreview()` is always false, and `needsReveal()` uses
  only `viewed`, never local `opened`. Unit-tested in `MediaPreviewTest`.
- `Media.kt`: `MessageBody.viewOnce`; `messageBodies()` marks only the first
  body and only an image/video/audio when `viewOnceAllowed`; `isAlreadyViewedError()`
  matches the RN 410 copy. Unit-tested in `MediaTest`.
- `Models.kt`: `Chat.source` parsed from the contract (default `whatsapp`) so
  the composer gate matches `chat?.source === "whatsapp"` without starting row
  43.
- `Api.kt`: `send()` sends `view_once: true`; `markViewed()` posts
  `/api/v1/messages/{id}/viewed`.
- `SpikeViewModel.kt`: `UiState.viewOnce`, `updateViewOnce()`, removing the
  last staged item clears it; `openMedia()` computes the tap-time
  `open=1`/`reveal=1` request, patches the local `viewed_at` before the offline
  check, then posts `markViewed()` on success; a 410/already-viewed answer
  patches the bubble and shows "Already viewed."; `send()` passes the
  first-item view-once flag on the body, optimistic bubble and retry.
- `ChatScreen.kt` / `SpikeApp.kt`: `MediaCard` copy is "Tap to view once" and
  "Already viewed" / "Not kept on this server" with the view-once accessibility
  label; the composer draws the "Send as view once" checkbox only for an
  image/video/audio first item on a WhatsApp chat, with the keep-archive copy.
- Row 4's `messageSnippet` "View-once media" fallback and row 17/29's read-only
  reader gate are left for their own next-run re-syncs.

### 2026-12-18 (twentieth run) — intake, then row 31

`origin/beta` moved from `ab137b313ce9a7f28646e2ed506110833d6b95ec` to
`5e8a2ab845b140440ae3ac3df74f079720bb134a` (*feat(mobile): send feedback to the
author by email*), 2 client commits, merged into `kotlin` with no conflicts.
Intake:

- d5246a5 (*fix(mobile): lazy-load expo-contacts so older 0.6.0 APKs do not
  crash on OTA; release 0.6.26 (versionCode 55)*): `lib/device-contacts.ts`
  loads `expo-contacts` with a dynamic import only when the mention picker
  opens, marks contacts unavailable for the launch on a missing module or
  provider/permission error, and still reads the persisted cache first;
  `app.json` version 0.6.26/versionCode 55, package bump and tests. Row 49
  (not started) note; release chore, no ported row affected.
- 5e8a2ab (*feat(mobile): send feedback to the author by email*): new
  `lib/feedback-mailto.ts` (mailto/clipboard text/subject/context/platform
  rules) and `components/settings/feedback-section.tsx` (Send feedback row and
  sheet), `lib/settings-sections.ts` adds the `feedback` section with
  "Email the author", `lib/settings-search.ts` adds feedback/device keywords,
  `components/ui/settings-row.tsx` gains a muted `subtitle` line in the spoken
  label, and `device-section.tsx` renames the haptics group label from
  "Feedback" to "Haptics". New **row 61 (Settings → Feedback)**; row 8 note.

Contract notes: no change to `packages/contracts`,
`packages/client-core`, `docs/BETA-CONTRACT.md`, `apps/server` or `services`
in this batch. Feedback goes through the device mail app or clipboard only;
no `/api/v1` shape changed and no ported row flipped stale.
`last_synced_beta` moves to 5e8a2ab in this doc and in `port-status.json`.

Slice: row 31, unread badges, re-synced to beta c73c878:

- `Models.kt` replaces `unreadBadgeLabel` with `unreadDotSize(badge) =
  min(badge, 10)` from `chat-row.tsx`; `rowUnread` (muted gate) stays.
- `InboxScreen.kt` replaces the numeric `UnreadBadge` with a 10 dp circle
  (`UnreadDot`) in `Ppipac.accent` (the ppipac `chromeTokens.unreadBadge`),
  placed in the preview row as ppipac's `row.unreadPlacement` resolves; its
  semantics read "Unread." with no count (the dot carries RN's row-label
  wording while staying decorative to the text). The unread title stays
  semibold, the time stays muted (`row.unreadTime` false). Variant placements
  (`under-time`, `dot`) stay with row 34; the inbox unread total/filter/search
  and sender prefix stay with row 4, the dock with row 56.
- `UnreadBadgeTest` now covers `unreadDotSize` and the muted gate.

### 2026-12-18 (nineteenth run) — intake, then row 29

`origin/beta` moved from `fa1ebf363194901578271ad3304ab09b164adde7` to
`ab137b313ce9a7f28646e2ed506110833d6b95ec` (*feat(mobile): 2FA destination
hint, sheet swipe-to-close, pinch-pan and section-swipe fixes; release 0.6.25
(versionCode 54)*), 10 client commits, merged into `kotlin` with no conflicts.
Intake:

- 0b53275 (*release(mobile): 0.6.24*, versionCode 53): release chore.
- 229d76b (*feat(mobile): tap a video to open it full-screen like photos*):
  `components/media-view.tsx` and `video-player.tsx` host video in the media
  viewer, new `lib/media-viewer.ts` (`viewerSurfaceFor`,
  `viewerChromeShouldAutoHide`, `viewerPinchEnabled`); tests. Rows 19 (already
  `stale`) and 46 notes.
- 383d10c (*feat(mobile): search in Settings*): new `lib/settings-search.ts`
  (`SETTINGS_SEARCH_KEYWORDS`, `settingsSearchTokens`,
  `filterSettingsSections`) and `settings.tsx` live filter. Row 8 note.
- 87a5cb2 (*feat(mobile): Gen Z mode prompt on first login + settings toggle*):
  new `lib/gen-z-mode.ts`, `lib/gen-z.ts`, `lib/emoji-palette.ts`,
  `components/gen-z-prompt.tsx`, Settings appearance switch and the inbox
  mount. New **row 60 (Gen Z mode)**; row 4 and row 8 notes.
- b00a142 (*feat(mobile): emoji gallery for adding reactions*): new
  `components/reaction-gallery.tsx` + `lib/reaction-emoji.ts` (per-source quick
  reactions, Messenger's seven mapped emoji, gallery groups, own-reaction
  choice, `canReactToMessage`), wired in `chat/[id].tsx` and
  `message-actions-sheet.tsx`. Row 22 note; row 5/7 notes.
- 03a6260 (*feat(mobile): wire reaction picker to Gen Z emoji palette*):
  `reaction-emoji.ts`/`reaction-gallery.tsx`/`message-actions-sheet.tsx` read
  the Gen Z palette when Gen Z mode is on. Rows 22 and 60 notes.
- 0e196f6 (*feat(mobile): smooth send animation*): new
  `lib/message-entrance.ts` (`createEntranceState`, `planMessageEntrance`,
  `MESSAGE_ENTRANCE_MS` 200, `MESSAGE_ENTRANCE_CLEAR_MS` 260: list-level
  baseline/seen/oldest rules, fresh-only, optimistic replacement silent),
  `chat/[id].tsx` plans ids per merged snapshot, `message-row.tsx` swaps the
  per-mount fresh entrance for `animateEntrance` (opacity + 10 pt rise +
  0.96→1 scale, 200 ms cubic out) and adds `StatusTick` (same-message status
  change fades/scales 140 ms from 0.45/0.9; mount or recycled id stays at
  rest), `composer.tsx` adds a `sending` in-flight guard. **Row 29 flips to
  `stale`**; row 5 (already `stale`) and row 19 notes.
- f8ad497 (*feat(clip-pal): Gen Z voice when Gen Z mode is on*): **contract** —
  new preference `messaging.gen_z_mode` (default false) in
  `PREFERENCE_KEYS`/`PREFERENCE_DEFAULTS` (`packages/contracts/src/index.ts`),
  server prefs, clip-pal prompt/agent voice, i18n copy. Rows 15 and 60 notes.
- 40549f7 (*feat: Instagram avatars in chats and notifications*): **contract** —
  optional `Message.sender_avatar` in `packages/contracts` and openapi
  `sender_name`/`sender_avatar` (additive); new `lib/avatars.ts`
  (`sourceHasProfilePhotos`, `canFetchSenderAvatar`), chat/header/sender avatars
  gated on it, server/bridge Instagram avatar fetching and notification
  avatars. Rows 4/5 (already `stale`), 32 and 38 notes.
- ab137b3 (*feat(mobile): 2FA destination hint, sheet swipe-to-close,
  pinch-pan and section-swipe fixes; release 0.6.25*, versionCode 54):
  `lib/types.ts` + `lib/api.ts` + `lib/beta.ts` add `AccountLoginMethod` and
  `destination` to the account login flow (rejected code keeps the hint,
  captcha/error clear it), `accounts.tsx` shows the code hint; `lib/sheet-snap.ts`
  closes on a decisive downward fling from any snap and adds `rubberBand`;
  `lib/zoom.ts` `pinchTarget` takes `startFocal` for 1:1 pinch-pan;
  `lib/tab-swipe.ts` adds `swipeActivation`/`swipeCommitMs` and fixes section
  swipe; bridge Discord login reports the method. Rows 6, 8, 9, 46 and 58
  notes.

Contract notes: f8ad497 adds the preference key `messaging.gen_z_mode` to
`packages/contracts` (`PREFERENCE_KEYS` and defaults, default false) and the
server prefs; 40549f7 adds the additive optional `Message.sender_avatar` field
to `packages/contracts`/openapi (sender name/avatar were already additive on
the wire). Neither changes the `/api/v1` paths or error envelope the Kotlin
client already speaks, and the Kotlin `Message` does not parse `sender_avatar`
yet (row 38). No `packages/client-core` or `docs/BETA-CONTRACT.md` change.
`last_synced_beta` moves to ab137b3 in this doc and in `port-status.json`.

Slice: row 29, read receipts, re-synced to beta 0e196f6's tick transition:

- `StatusTick.kt` carries the pure transition rule from `StatusTick` in
  `message-row.tsx`: `tickTransitionAnimates(previousId, previousStatus,
  messageId, status, reducedMotion)` animates only the same message id
  changing status (not a new/recycled id, not a repeated status, not under
  reduced motion), with `TICK_TRANSITION_MS` 140, `tickOpacity` 0.45→1 and
  `tickScale` 0.9→1. Unit-tested in `StatusTickTest`.
- `RowTokens` in `ChatScreen.kt` drives an `Animatable` progress: a status
  change on the same message snaps to 0 and eases to 1 over 140 ms with
  Easing.out(cubic), applied to the tick glyph's opacity/scale via
  `graphicsLayer`; mounting or a new message id stays at rest. The port has no
  reduced-motion source, as documented.
- Tick semantics, colours and the seen-by reader entry are unchanged; row 29
  is `ported` again.

### 2026-12-18 (eighteenth run) — intake, then row 29

`origin/beta` moved from `12a1447d780350b39b221be29087f42ea9187152` to
`fa1ebf363194901578271ad3304ab09b164adde7` (*docs: record 0.6.23 / APK 52
release batch*), 15 client commits, merged into `kotlin` with no conflicts.
Intake:

- b33c088 (*fix(mobile): hooks order — rowStyle useAnimatedStyle before early
  returns*): `components/message-row.tsx` moves the animated style hook before
  its early returns (an RN hook-order crash fix). Row 5 (already `stale`) note;
  no behaviour change to port.
- f2fc10e (*fix(mobile): show "Seen by" only on the latest message*):
  `lib/seen-by.ts` adds `latestSeenByMessageId`; `message-row.tsx` draws the
  `Seen by` line only when `showSeenBy` and drops it from the accessibility
  summary on other rows (ticks still open the reader sheet); `chat/[id].tsx`
  computes it once per thread from the merged log and enables the participants
  query for every chat, not only groups. **Row 29 flips to `stale`**; row 5 note.
- e01bb51 (*feat(mobile): replace video playback with expo-video custom
  controls*): `components/video-player.tsx`, `lib/video-playback.ts` (short
  clips ≤ 8 s loop, clamp/progress/scrub/clock rules), `video-visibility.tsx`,
  icons, `chat/[id].tsx`. Row 19 (already `stale`) and row 46 notes.
- 04dd62a (*feat(mobile): swipe down to close a photo*): new
  `lib/swipe-dismiss.ts` (120 px / 800 px/s thresholds, 240 px fade,
  `panOrDismiss`), `zoomable-image.tsx`, `avatar-viewer.tsx`,
  `media-view.tsx`. Row 46 note; row 19 note.
- cfb4614 (*fix(mobile): paste image from clipboard on Android 10+*):
  `lib/clipboard-image.ts` and the new native `ClipboardPasteModule.kt`
  (content URI read). Row 48 note; no contract change.
- c336eb0 (*feat: leave group from the conversation sheet*): **contract** —
  new `POST /api/v1/chats/{id}/leave` returning `{ok:true, chat_id}`
  (`packages/contracts/src/index.ts`, `openapi.yaml`), optional `Chat.left_at`,
  and the bridge route `POST /accounts/:accountId/leave` (`BETA-CONTRACT.md`);
  the server tombstones the chat and hides it from `/chats`, `/bootstrap` and
  `/sync`. Client: `lib/leave-group.ts` (`canLeaveGroup`, `planLeaveGroup`,
  `applyChatLeft`), `api.leaveGroup` switches to `/chats/{id}/leave`,
  `app/(app)/index.tsx` adds the confirm, optimistic row removal and restore on
  a bridge refusal. New **row 59 (Leave group from conversation sheet)**; row 6
  and row 4 notes.
- 4061e5c (*feat: instagram reactions + real source icons*): new
  `lib/source-brand.ts` (brand mark + monogram map), chat-row/source-glyph draw
  real brand marks, accounts rows get the source glyph; `message-row.tsx` drops
  the reactions capability gate and its "Reactions are not available on this
  server." copy; native notification service, server and bridge Instagram
  reactions. Rows 43, 9, 22, 32 notes; rows 4/5 (already `stale`) notes.
- c73c878 (*feat(mobile): unread chat counts, device-contact mentions, OTA
  fixes; release 0.7.0*): `chat-row.tsx` replaces the numeric unread badge with
  a 10 dp dot in every placement (under-time too) and the accessibility summary
  says "Unread." without a count; `index.tsx` and `lib/app-dock.ts` count chats
  with unread > 0 instead of summing messages; details-sheet unread copy is
  "N unread message(s)"; composer mention picker reads device contacts lazily
  (new `lib/device-contacts.ts`, avatar rows, name/phone-digit matching);
  `update-gate.tsx`/`ota.ts` OTA fixes (persisted per-id dismissal, in-flight
  guard, stalled progress, background-download line in the device section);
  server direct-room participants/contact mentions and OTA downloads;
  `lib/beta.ts` adds `mentions: true` for local rooms. **Row 31 flips to
  `stale`**; rows 4, 6, 8, 33, 43, 49, 56 notes.
- 5e5ff4c (*fix(instagram): render xma_clip attachments instead of raw
  placeholder*): `services/bridge-meta` only. Row 9 note.
- 45088b7 (*fix(android): 1:1 notifications use the group layout like Beeper*):
  native `MessageNotificationService.kt` only. Row 32 note.
- defc731 (*fix(server): backfill legacy `[xma_* message]` placeholders*):
  server storage only. Rows 9/19 notes; no client shape.
- cef5f2c (*release(mobile): 0.6.23*, versionCode 52): release chore.
- 60620d3 (*feat(mobile): send shared text into a chat*): `lib/share-intent.ts`
  (`normalizeSharedText`, `planSharedSend`, `shareIntentFromSharedPayload`),
  `share-intent-native.ts` and the new native `ShareIntentModule.kt`/
  `ShareIntentPackage.kt`; `app/share.tsx` sends text as a normal message. Row
  52 note.
- 3a07557 (*fix(polls): separate unknown tally copy from voter anonymity*):
  `lib/poll-text.ts` unknown-tally footer is "No votes seen on this device",
  anonymous known tally is "· voter names hidden", poll-card a11y copy; the
  `packages/contracts` and `lib/types.ts` Poll comment changes only (no type
  shape). Row 21 note (`in progress`).
- b3d461d (*fix(instagram): live-verified reaction wire format*):
  `services/bridge-meta` only. Rows 9/22 notes.
- fa1ebf3 (*docs: record 0.6.23 / APK 52 release batch*): `DONE.md`/`TODO.md`
  only.

Contract notes: c336eb0 adds `POST /api/v1/chats/{id}/leave` and the optional
`Chat.left_at` field, neither of which the Kotlin client speaks yet (row 59);
the old `/chats/{id}/group/leave` route remains server-side. 3a07557 changes
only the `Poll.counts_partial` documentation text. No `packages/client-core`
change and no envelope, path or shape the Kotlin client already speaks moved.
`last_synced_beta` moves to fa1ebf3 in this doc and in `port-status.json`.

Slice: row 29, read receipts, re-synced to beta f2fc10e's latest-seen-by rule:

- `latestSeenByMessageId(messages, direct)` in `SeenBy.kt` is
  `lib/seen-by.ts`: direct chats return null; otherwise the newest outgoing
  message with a non-empty reader list wins. RN walks its newest-first thread,
  so the Kotlin chronological log is walked from the tail. Unit-tested in
  `SeenByTest`.
- `ChatScreen` computes it once per thread from the full loaded message log
  (not the rendered window) and passes `showSeenBy = message.id == latestSeenBy`
  to each bubble.
- The bubble keeps `seenBy` for its ticks and reader sheet on every outgoing
  group message with readers; the visible `Seen by …` line is drawn only for
  the newest such message. Ticks on older bubbles still open `SeenBySheet`.
- Row 29 is `ported` again.

### 2026-12-18 (seventeenth run) — intake, then row 16

`origin/beta` moved from `603edcbfe514b9d20e6c223d197ea8f7fe7b01ce` to
`12a1447d780350b39b221be29087f42ea9187152` (*docs: record 0.6.22 / APK 51
release batch*), 3 client commits, merged into `kotlin` with no conflicts.
Intake:

- 6a2022b (*fix(android): MIUI notification Open action + group sender rows
  matching Beeper*): native `MessageNotificationService.kt` makes the Open
  action a contextual action with an icon so MIUI's smart-action row shows it,
  the summary unread total counts chats with unread > 0 instead of coercing and
  summing, and the bundled Open icon becomes Beeper's window/arrow glyph. Row 32
  (Notifications) note; no client shape change.
- 603857c (*fix(instagram): modern client profile, self info endpoint, sent
  receipts; fix(share) route gate*): bridge-meta Instagram user client/login/
  session changes, and `lib/share-intent-native.ts` drops its routed ref so it
  waits while locked and re-pushes `/share` while the payload is pending (the
  synthetic `ppipac://expo-sharing` link can replace the share screen). Rows 9
  (Accounts) and 52 (Share sheet intake) notes; no contract file changed.
- 88b66ea (*release(mobile): 0.6.22*, versionCode 51): release chore. 12a1447
  records the batch in `DONE.md`/`TODO.md` only.

No `packages/contracts`, `packages/client-core` or `docs/BETA-CONTRACT.md`
change in the range, so no contract shape the Kotlin client speaks moved. No
ported row flipped to `stale`. `last_synced_beta` moves to 12a1447 in this doc
and in `port-status.json`.

Slice: row 16, realtime socket, re-synced to beta 9fe2edc/3c378f8's event
handling:

- `RealtimeEvents.kt` carries the pure rules from `lib/realtime.tsx`:
  `SeenEvents` is the bounded 1000-entry insertion-ordered dedupe set with
  oldest-first eviction, `planNewMessage` ignores a duplicate key, remembers a
  `message.new` only when its message log is loaded, and otherwise leaves it
  unremembered with a catch-up flag so a replay applies, and
  `insertLoadedMessage` is `insertMessage` over a chronological Kotlin log
  (replace by id in place, else append and sort oldest first).
- `SpikeViewModel` splits `message.new` from `message.updated`: a new message
  patches the open chat's log or a previously opened chat's cached pages,
  updates inbox rows only when `applyMessageToChats` changes them, and when the
  log is not loaded does not remember the event; an unknown chat schedules a
  catch-up. `message.updated` only patches/inserts into a loaded log and does
  not touch inbox rows, as RN does.
- `sync` hints coalesce into one catch-up after `SYNC_HINT_DELAY_MS` (1200 ms):
  the port has no `/sync` cursor API, so the catch-up re-reads `/bootstrap` and
  the open chat instead of running a delta. The `/sync` cursor merge remains the
  documented non-mirror of this row.
- The foreground notice suppression and clearing it when `chat.updated` turns a
  chat muted belong to the in-app notice (row 55), which the port does not draw
  yet; nothing was invented for it.
- Unit-tested in `RealtimeEventsTest`; row 16 is `ported` again.

### 2026-12-18 (sixteenth run) — intake, then row 26

`origin/beta` is still `603edcbfe514b9d20e6c223d197ea8f7fe7b01ce`, the same as
`last_synced_beta`: no client changes, nothing to map and nothing to move.
`last_synced_beta` stays where it is (the sync timestamp is refreshed in this
doc and `port-status.json`).

Slice: row 26, mark read, re-synced to beta 5f11826's mark-all-read action:

- `MarkAllRead.kt` carries `lib/mark-all-read.ts`: `planMarkAllRead()` returns
  the confirm dialog ("Mark all as read?" / "This clears the unread count on
  every chat in ppipac. Nothing is marked read on the other side." / Cancel and
  Mark all read, only the confirm action runs the request), `markAllReadText()`
  is the receipt line ("Nothing was unread." / "1 chat marked read." /
  "N chats marked read."), and `applyReadChats()` folds the response chats into
  the inbox rows: a returned chat replaces its row's chat fields but keeps the
  row's last-message facts and preview, a new chat is added with no last
  message, an empty response is a no-op, and rows stay newest-activity first
  then alphabetical.
- `Api.markAllRead()` posts `POST /api/v1/chats/read` with `{}` (no source
  filter) and parses `{ chats }`.
- `SpikeViewModel.markAllRead()` updates the inbox rows and durable cache and
  shows the success/danger receipt notice under the header for four seconds;
  `dismissMarkAllStatus()` clears it.
- `InboxScreen` draws RN's inbox speed-dial FAB (`components/fab-menu.tsx`)
  with the "Mark all as read" pill, the confirm dialog (shared-dialog row 34 is
  still open, so this uses Material's `AlertDialog` like the view-once confirm)
  and the dismissible notice under the header (`signal` = accent rule/body ink,
  `danger` = danger ink). Only the mark-all-read entry is ported; clip pal, new
  direct and add apps belong to unported rows (15, 3, 9).
- Unit-tested in `MarkAllReadTest`; row 26 is `ported` again.

### 2026-12-18 (fifteenth run) — intake, then row 1

`origin/beta` moved from `a2eff48af08dc0e9740f7ad5affa391ab78a3408` to
`603edcbfe514b9d20e6c223d197ea8f7fe7b01ce` (*fix(mobile): smooth tab swipe —
finger-tracking page, 250ms settle before navigate*), 6 client commits, merged
into `kotlin` with no conflicts. Intake:

- 14c9b45 (*fix(instagram): import the browser session with the IGT:2
  authorization token*): `lib/beta.ts` copy for the in-app-browser sign-in and
  Instagram's session import, `services/bridge-meta` accepts the IGT:2 token.
  Row 9 note; no contract file changed.
- e6cb5da (*fix(discord): a solved captcha continues the sign-in and failures
  are shown*): `lib/captcha.ts` adds `CAPTCHA_REJECTED_MESSAGE`,
  `CAPTCHA_CHALLENGE_MESSAGE`, `CAPTCHA_INVALID_MESSAGE`,
  `captchaSubmitFeedback` and `captchaPendingGone`; `accounts.tsx` keeps the
  captcha sheet open until the server answers, shows the rejection and offers
  "Sign in again" when the bridge dropped the challenge; `captcha-sheet.tsx`
  takes `busy`; the server keeps a rejected captcha answerable with a fresh
  challenge. Row 9 note; no contract file changed.
- 960c9e3 (*release(mobile): 0.6.21*, versionCode 50): release chore.
- 13cfb5a (*fix(mobile): inline zoom/dock constants into worklets*):
  `lib/zoom.ts`, `lib/swipe.ts` and `lib/tab-swipe.ts` replace module constants
  in worklet parameter defaults with literals (an RN UI-runtime crash fix;
  the exported values are unchanged). Rows 46, 47 and 58 notes; nothing to port
  in Kotlin, which has no worklet runtime.
- dd5d4ae (*fix(polls): default WhatsApp polls to public votes, restore audience
  toggle*): `lib/poll-composer.ts` makes the audience choice visible for every
  source, adds `showExpiryOptions` (hidden only for native WhatsApp) and
  `defaultAnonymous = false`; `poll-composer.tsx` restores the Public/Anonymous
  chips and hint copy; the server defaults an omitted `anonymous` to false and
  the bridge sends public polls unless asked otherwise. Row 21 (in progress)
  note; no contract file changed.
- 603edcb (*fix(mobile): smooth tab swipe*): `lib/tab-swipe.ts` sets
  `SWIPE_SLOP` 10, adds `SWIPE_FAIL_DISTANCE` 12, follows the finger 1:1 with
  `SWIPE_FOLLOW` 1 and a measured-width `swipeDragOffset`, and keeps the 10 px
  rubber band at the ends; `lib/swipe.ts` lowers `REPLY_SWIPE_SLOP` to 8 so the
  bubble beats the pager; `_layout.tsx` suppresses the stack animation for a
  `tabSwipe=1` navigation; `chat/[id].tsx` drops the old 24 slop override (only
  the tab-swipe wrapper). Rows 58 and 47 notes; no chat behaviour change, so row
  5 stays stale for its existing open items.

No `packages/contracts`, `packages/client-core` or `docs/BETA-CONTRACT.md`
change in the range, so no contract shape the Kotlin client speaks moved. No
ported row flipped to `stale`. `last_synced_beta` moves to 603edcb in this doc
and in `port-status.json`.

Slice: row 1, connect/login, re-synced to beta 80ac3e4:

- `AuthRoute.kt` carries `redirectAlreadyAt(pathname, href)` from
  `lib/auth-route.ts`: empty pathname is false, route groups `(name)` and any
  query/hash are stripped before comparing, and a target whose clean path is
  `/` is never treated as already reached (the entry and app-group indices share
  `/`).
- `Startup.kt` carries `BOOT_FALLBACK_TEXT` ("Opening the workspace…") and
  `resolveBootSurface(signals)` from `lib/startup.ts`: a pending boot returns
  `ready = false` with the fallback copy, a ready boot returns `fallback = null`.
- Unit-tested in `AuthRouteTest` and `StartupTest`; row 1 is `ported` again.
  The port still stores no session on disk and has no Compose boot fallback
  surface, and the biometric timeout (`BIO_PROMPT_TIMEOUT_MS`/`resultWithin`)
  stays with row 44.

### 2026-12-17 (fourteenth run) — intake, then row 31

`origin/beta` moved from `aa5383fffa7da917703cd4211a883fd92b04147b` to
`a2eff48af08dc0e9740f7ad5affa391ab78a3408` (*fix(discord): drop the account
token field from the sign-in form*), 10 client commits, merged into `kotlin`
with no conflicts. Intake:

- a1b5563 (*feat(nav): swipe between primary destinations on the content and by
  dragging the dock*): new `lib/tab-swipe.ts` + `components/tab-swipe.tsx`,
  `DOCK_ORDER` and dock drag in `lib/app-dock.ts`/`app-dock.tsx`, and the
  swipe wrapper on the primary screens. New **row 58 (Tab swipe navigation)**;
  row 56 note; rows 8 and 9 wrappers only.
- 8394cc8 (*fix(instagram): back arrow out, X collapses the login header to
  fullscreen Instagram*): `instagram-login-sheet.tsx` and
  `lib/instagram-session.ts`. Row 9 note.
- 05a2323 (*feat(appearance): add the YORD look from yotim*): new
  `lib/yord.ts` + `lib/dock-tokens.ts`, `appearance.ts` (`yord`,
  `appearanceOwnsBackground`), mode-only `yord`/`yord-light` palettes,
  `theme.ts` dock tokens + fonts, `appearance-extras.ts` (YORD ignores user
  wallpaper), appearance section. Rows 34, 51, 56 and 8 notes; ppipac's tokens
  are unchanged, so no ported row flips.
- 80ac3e4 (*fix(unlock): never leave a bare window around the biometric prompt;
  paint boot instead of null*): `lib/auth-route.ts` adds `redirectAlreadyAt`,
  `lib/startup.ts` adds `BOOT_FALLBACK_TEXT`/`resolveBootSurface`/
  `BIO_PROMPT_TIMEOUT_MS`/`resultWithin`, `lib/auth.tsx` bounds the biometric
  prompt, `quick-unlock.ts` treats Android `ERROR_CANCELED`/code 5 as a quiet
  cancel, `unlock.tsx` starts in quick mode without auto-prompting and
  `auth-shell.tsx`/`error-boundary.tsx`/`+not-found.tsx` paint boot surfaces.
  Row 1 (already `stale`) note, row 44 note, row 2 note and stays `ported`
  (the port has no biometric/PIN/quick-unlock path; vault unlock is unchanged).
- 373e557 (*fix(gestures): stabilize pinch and tab swipe gestures so they cannot
  crash mid-finalize*): `lib/close-guard.ts` adds `afterGesture`, wired through
  `zoomable-image.tsx`, `avatar-viewer.tsx`, `media-view.tsx`, `tab-swipe.tsx`
  and `app-dock.tsx`. Rows 46, 19 (already stale), 56 and 58 notes.
- 4c60e17 (*fix(share): gallery share into ppipac actually opens the share
  screen*): `lib/share-intent.ts` adds `shareIntentFromPayloads`/
  `shareIntentHasContent`, `share-intent-native.ts` fixes the receiver. Row 52
  note.
- 990e56a (*feat(notifications): match Beeper's notification card*): native
  `MessageNotificationService.kt` + server `push.rs`/`api/mod.rs`/storage add
  the conversation avatar, unread count pill, sender faces and open action;
  the FCM data payload gains `source` and `unread` (not a contract file) and
  the sender name prefers the saved contact. Row 32 note.
- 77e22da (*release(mobile): 0.6.20*, versionCode 49): release chore.
- b1116fc (*fix(instagram): stop offering the broken WebView passkey path; steer
  to password*): `instagram-login-sheet.tsx`, `instagram-session.ts` block
  WebAuthn and add the password-only/blocked hints, removing the WebView patch.
  Row 9 note.
- a2eff48 (*fix(discord): drop the account token field from the sign-in form*):
  `lib/beta.ts` `loginFormFields(fields, source)` hides Discord's `user_token`
  from new sign-ins while keeping the stored-token fallback. Row 9 note.

No `packages/contracts`, `packages/client-core` or `docs/BETA-CONTRACT.md`
change in the range, so no contract shape the Kotlin client speaks moved. No
ported row flipped to `stale` (row 2 stays `ported`; row 1 and the other stale
rows remain stale for their existing open items). `last_synced_beta` moves to
a2eff48 in this doc and in `port-status.json`.

Slice: row 31, unread badges, re-synced to beta 3c378f8:

- `rowUnread(muted, count)` is `chat-row.tsx`'s `!muted && unread_count > 0`:
  a muted chat draws no unread badge and its title stays normal weight instead
  of semibold.
- `Chat.rowPreviewText()` is the quiet `Muted` preview for a muted row and
  `Chat.rowMarks()` drops the preview glyph/receipt there, so a muted row
  reveals nothing missed.
- `InboxScreen.ChatRow` uses both plus the shared unread gate. Unit-tested in
  `UnreadBadgeTest` and `PreviewTest`; row 31 is `ported` again. The inbox
  unread total/filter/search and sender prefix stay with row 4.

### 2026-12-17 (thirteenth run) — intake, then row 17

`origin/beta` moved from `6fe8e2092742bcd1f1a298b38df75a0e0639647c` to
`aa5383fffa7da917703cd4211a883fd92b04147b` (*docs: note the dock and
quote-bubble OTA*), 10 client commits (plus the docs-only `aa5383f`), merged
into `kotlin` with no conflicts. Intake:

- ef62fc7 (*feat(dock): port yotim's Spotlight dock*): `app-dock.tsx` and
  `lib/app-dock.ts` become a horizontal expanding pill with a reflow rule.
  Row 56 (App dock, not started) note.
- e4e0651 (*fix(chat): a quoted reply's text and timestamp never overlap or
  clip*): `lib/bubble-meta.ts` gains `timePlacementFor` with a `hasQuote`
  branch, `message-row.tsx` uses it so a quote's meta always stays on its own
  footer row. Row 5 (already `stale`) and row 23 (Replies/threads) notes.
- 12dceb7 (*release(mobile): 0.6.19*, versionCode 48): release chore.
- 9fe2edc (*fix(chat): the last word wraps visibly, missed replies appear, and
  the provenance matches*): `lib/bubble-meta.ts` adds `nextTimeRowDecision` /
  `timeRowWrapped` and `message-row.tsx` rejects a wrapped reserve instead of
  flipping to a one-line trial; `chat/[id].tsx` lowers the Latest pill
  threshold to 96, handles a new incoming message (tail follow or Latest pill),
  refreshes the newest page on focus/resume and sets the day-label colour to
  muted; `lib/message-cache.ts` adds the replay guard to `applyMessageToChats`;
  `lib/realtime.tsx` remembers a message only after applying it and catches up
  on a miss. Also `apps/server/src/**`: `Source::Local` wire enum/provenance
  for local rooms and bridge-token source checks; no contract file changed.
  Row 5 note (already `stale`), row 23 note, row 30 note (port already draws
  muted), **row 17 flips to `stale`** (`message-cache.ts`), **row 16 flips to
  `stale`** (`realtime.tsx` event handling; frames unchanged).
- 9a30ad7 (*fix(notify): muting a chat also drops its stored notification
  history*): the native `MessageNotificationService.kt` drops stored history on
  mute. Row 32 note.
- 3c378f8 (*feat(muted): a muted chat reveals nothing you missed*):
  `chat-row.tsx` draws a quiet "Muted" preview and drops the unread
  badge/styling, sender prefix and preview semantics; `app/(app)/index.tsx`
  hides muted chats from the unread total/filter and search; `details-sheet.tsx`
  folds the mute update into the cache and dismisses notifications;
  `lib/message-cache.ts` keeps muted rows quiet in `applyMessageToChats`;
  `lib/realtime.tsx` gates notices on a known unmuted chat and clears a notice
  when the chat becomes muted; `lib/push.ts` adds the dismissal helpers; server
  `notify_incoming` fails closed when the mute flag is unreadable. Rows 4, 6,
  27, 32 notes; **row 17 flips to `stale`**; **row 31 flips to `stale`** (muted
  rows no longer show an unread badge/styling).
- 5298401 (*feat(instagram): fullscreen login that shrinks to a Done panel once
  signed in*): `instagram-login-sheet.tsx` and `lib/instagram-session.ts`. Row 9
  note.
- 2007f17 (*feat(updates): download updates on Wi-Fi only*): new
  `lib/update-network.ts` / `update-network-state.ts`, `ota.ts`,
  `update-background.ts`, `update-task.ts`, `app-update.ts`, `update-gate.tsx`
  and the device-settings switch. Rows 8 and 33 notes.
- f557d92 (*fix(dock): skip muted chats in the unread badge total*):
  `lib/app-dock.ts` badge rule. Row 56 note.
- 2568789 (*feat(dock): floating Spotlight capsule with the active item
  expanded*): `app-dock.tsx` and `lib/app-dock.ts`. Row 56 note.

No `packages/contracts`, `packages/client-core` or `docs/BETA-CONTRACT.md`
change in the range, so no contract shape the Kotlin client speaks moved.
`last_synced_beta` moves to aa5383f in this doc and in `port-status.json`.

Slice: row 17, message cache, re-synced to beta 3c378f8/9fe2edc:
`MessageCache.applyMessageToChats()` is RN's `applyMessageToChats` over the
chat list: a muted chat does not bump unread and keeps its preview and
last-message facts (its `lastMessageAt` still moves when the message is
newest); a replay of the same message id is not counted twice; an incoming
message for the open chat does not bump unread; only the newest message
replaces the preview and last-message facts; an unknown chat returns the same
list. `SpikeViewModel.patchChatPreview` now delegates to it instead of its own
map/sort. Unit-tested in `MessageCacheTest`; row 17 is `ported` again.

### 2026-12-17 (twelfth run) — intake, then row 5

`origin/beta` moved from `fdacd2f` (*release 0.6.17*) to
`6fe8e2092742bcd1f1a298b38df75a0e0639647c` (*fix(mobile): never read the
clipboard unless the user pastes*, 0.6.18, versionCode 47), 6 commits, merged
into `kotlin` with no conflicts. Intake:

- 6fe8e20 (*never read the clipboard unless the user pastes*):
  `lib/clipboard-image.ts`, `composer.tsx`, `accounts.tsx` stop probing the
  clipboard until a paste tap. Rows 48 (Clipboard photo paste) and 9 (Accounts)
  notes. No ported row touched.
- 74f63e7 (*release 0.6.18*, versionCode 47): release chore.
- a4e567b (*an incomplete account offers Sign in again*): `accounts.tsx`,
  `account-qr-sheet.tsx`, new `lib/accounts-copy.ts`, `lib/beta.ts`. Row 9
  note; no contract change.
- 455fe0e (*Discord QR failure is explicit, missing Instagram session is an
  error*): `services/bridge-chat`, `services/bridge-meta` only. Row 9 note; no
  client shape change.
- a3bf842 (*open Instagram's login page directly*): `instagram-login-sheet.tsx`,
  `lib/instagram-session.ts`. Row 9 note.
- dfdf47c (*the gallery picker works and photos go to the gallery*):
  `picker.tsx`, `components/media-picker.tsx`, `lib/media-picker.ts`,
  `lib/media.ts` (camera capture archived to the gallery best-effort, downloaded
  photos saved through the gallery on both platforms). Rows 45 (Media picker)
  and 19 (Media, already `stale`) notes; no upload or bubble change.

No `packages/contracts`, `packages/client-core` or `docs/BETA-CONTRACT.md`
change in the range, so no contract shape the Kotlin client speaks moved. No
ported row flipped to `stale`. `last_synced_beta` moves to 6fe8e20 in this doc
and in `port-status.json`.

Slice: row 5, chat, partially re-synced to beta 5f11826: sender-name colours.

- `SenderColor.kt` is `lib/sender-color.ts`: both scheme palettes (eight
  index-aligned slots, dark and light), `senderColorIndex` over the same 32-bit
  FNV-1a `colorForKey` uses (now one shared `fnv1a` helper in `Models.kt`), and
  `senderColor(id, scheme, fallback)` which keeps the mode's token for an empty
  or whitespace-only id.
- The group sender label in `ChatScreen` draws `senderColor(message.senderId,
  Dark, Ppipac.accentHex)` instead of the single accent token: one stable
  colour per person, keyed by the remote id, so renaming a contact does not
  repaint them. A 1:1 chat never draws the label and keeps the accent fallback
  where RN passes `""`.
- Unit-tested in `SenderColorTest` (slot count, distinct palettes, stable
  mapping, fallback, avatar-key agreement, spread over all eight slots).
- Row 5 stays `stale`: the album grid, bubble tokens and the variant separator,
  the wall layer and the shared dialog are still open.

### 2026-12-17 (eleventh run) — intake, then row 2

`origin/beta` moved from `98718e9` (*release 0.6.15*) to
`fdacd2fa1f0ef813a6a4cdaa36f937f5be473593` (*release 0.6.17*, versionCode 46),
11 commits, merged into `kotlin` with no conflicts. Intake:

- 2e6df43 (*fix(zoom): bound the pinch, capture the error, allow turning pinch
  off*): `lib/zoom.ts` (`pinchHasTwoPointers`), `zoomable-image.tsx`
  (two-pointer bound, `pinchEnabled`, `allowDownscaling`, no `state.end()` on
  finger-up), `avatar-viewer.tsx`/`media-view.tsx` (pass the preference), new
  `lib/crash-report.ts` + `app/_layout.tsx` handler, `device-prefs.ts`
  (`pinchZoom`), `device-section.tsx` (Photos switch + Diagnostics last-error
  row). Row 46 (Photo viewer), row 54 (Haptics + app icon / device prefs), row 8
  (Settings) notes; **new row 57 (Crash report)**; row 19 was already stale.
- 01f1478 (*feat(mobile): a photo preview with a progress ring while it
  uploads*): new `lib/upload-preview.ts` + `components/ui/upload-preview.tsx`,
  `composer.tsx` stages each upload before it runs with a stable local key,
  gates send on landed media and keeps failed items in the strip. Row 19
  (already stale); no new row.
- 75c9f42 (*build(android): opt the WebView into passkey support*): patch for
  react-native-webview only. Row 9 note.
- b4abbfb (*feat(instagram): detect the browser sign-in and explain a logged-out
  200*): `accounts.tsx`, `instagram-login-sheet.tsx`, `instagram-session.ts`,
  server/bridge-meta. Row 9 note; no contract file changed.
- b5df90c (*fix(whatsapp): deliver view-once media and stop faking a sent
  tick*): Baileys 7.2.3 bump, removes the 7.1.1 patch; bridge/server only. Row
  19 note; no client shape change.
- 76e0308 (*fix(server): a tick means WhatsApp acked, not that we sent*):
  `apps/server/src/api/mod.rs`, `scheduler.rs`, `storage/mod.rs`: bridge-id
  sends stay `pending` until a receipt, unacked outgoing rows expire to `failed`
  after 60 s and broadcast `message.updated`; local delivery still becomes
  `sent`. No RN source/contract change; rows 29 and 17 notes, both stay
  `ported` (the port already renders/ranks pending and failed).
- dccfed0 (*release 0.6.16*, versionCode 45): release chore.
- 8e3bf45 (*fix(notify): a group shows the group icon, never a member's face*):
  `plugins/android/MessageNotificationService.kt`: group lines drop member
  avatars (and cached ones), stale action buttons dismiss their banner and a
  summary re-post reuses the last expo notification. Row 32 note.
- 226833c (*fix(updates): do not re-download a bundle that is already
  pending*): new `lib/ota-decision.ts`, `ota.ts`, `update-gate.tsx`, OTA
  manifest scripts. Row 33 note.
- e74ee04 (*fix(offline): being offline never locks you out of a vault the
  device can open*): `lib/offline.ts` (`decideUnlockKey`), `api.ts` (`unlock`
  goes through `guarded`), `auth.tsx` (locally verified DEK kept on a transport
  failure, `serverCheckPending` confirmed on reconnect, server rejection locks
  and zeroizes, unlock 401 not treated as global sign-out), `unlock.tsx`
  (offline disables unlock and shows `offlineCopy("unlock")`). **Rows 1 and 2
  flip to `stale`**; `decideUnlockKey` is auth policy mapped to row 2 (row 17's
  offline-mode rules are unchanged).
- fdacd2f (*release 0.6.17*, versionCode 46): release chore.

No `packages/contracts`, `packages/client-core` or `docs/BETA-CONTRACT.md`
change in the range, so no contract shape the Kotlin client speaks moved. The
server-side pending-until-receipt change uses statuses the client already
handles. `last_synced_beta` moves to fdacd2f in this doc and in
`port-status.json`.

Slice: row 2, unlock (vault), re-synced to beta e74ee04.

- `Offline.kt` carries `UnlockKeyDecision` and `decideUnlockKey` from
  `lib/offline.ts`: no error is `Unlock`, a transport failure (`network_error`
  status 0 / `timeout`) is `Keep`, any server answer or other error is
  `Zeroize`. Unit-tested in `OfflineTest`.
- The password sign-in path in `SpikeViewModel.connect()` uses it after the
  local Argon2id unlock: `Zeroize` wipes the DEK and shows the server failure as
  before; `Keep` retains the locally verified DEK, sets `UiState.serverCheckPending`
  and carries on into the app (the vault was opened on this device while the
  server was unreachable); `Unlock` clears any pending key.
- `confirmPendingServerUnlock()` retries `POST /auth/unlock` on the next
  contact (`noteOutcome` when connectivity returns online, and the banner's
  Retry probe): success zeroizes the key and clears the flag, a transport
  failure leaves both in place, and a server rejection wipes the key and locks
  the port the same way `vault.locked` does (clears session, stops realtime,
  purges message bodies, returns to Connect with the lock copy).
- The port has no stored session, separate unlock screen, PIN/quick-unlock
  path or device key, so `unlock.tsx`'s offline-disabled button/auto-bio guard
  and the quick-PIN/device callers of `decideUnlockKey` are not drawn; those
  stay with row 44. The port's `request()` already reported outcomes for
  `unlock`, so the `guarded` wrapper needed no code change, and `unlock` 401s
  were never routed to a global sign-out.

### 2026-12-17 (tenth run) — intake, then row 5

`origin/beta` is still `98718e9cc90be13d3c9f73f4ecfa027f80b70e20` (*release(mobile):
0.6.15*), the same as `last_synced_beta`: no client changes, nothing to map and
nothing to move.

Slice: row 5, chat, partially re-synced to beta 44f99eb: the header subtitle.

- `headerSubtitle` in `app/(app)/chat/[id].tsx` is `chatSubtitle` in
  `ChatHeader.kt`: a group says `N members` (singular at one), a 1:1 says
  `typing`, else `online`/`offline` from presence. RN falls back to the chat's
  source label; the port has no source labels yet (row 43), so the connection
  line stands in for a group whose bridge reports no members.
- `ChatParticipant` is the contract's member row (`id`, `name`,
  `phone_number`, `admin`) and `Api.participants()` reads
  `GET /chats/:id/participants`. It is fetched once when a group chat opens
  (RN caches it for five minutes in react-query) and a failure stays quiet.
- The `presence` frame keeps one flag per chat id, as `presence` in
  `lib/realtime.tsx`, and `chat.participants` replaces the open chat's list. An
  empty map reads as offline, exactly like `realtime.presence[chatId] ?? false`.
- The subtitle is the muted micro line (`colors.moss` → `Ppipac.muted`), with no
  accent for typing: RN does not tint it.
- The capability gate (`capabilities.presence`) is assumed on, as WhatsApp
  advertises presence; the capability matrix is row 43.
- Still open in row 5: the album grid, bubble tokens and the variant separator,
  the wall layer and the shared dialog.

### 2026-12-17 (ninth run) — intake, then row 17

`origin/beta` is still `98718e9cc90be13d3c9f73f4ecfa027f80b70e20` (*release(mobile):
0.6.15*), the same as `last_synced_beta`: no client changes, nothing to map and
nothing to move.

Slice: row 17, message cache, re-synced to beta a582f1c's reader half.
`MessageCache.applyReceiptReaders()` is `applyReceiptReaders()` in
`lib/message-cache.ts`: readers keyed by `remote_id` per message, an older
replay ignored, a newer one replacing the row, oldest-first, capped at the
server's 100. The realtime `receipt` handler parses the frame's `reads`
(`MessageReadNotice`, a `MessageRead` plus `message_id`) and applies it after
the status patch. The durable cache keeps readers as triples after the fixed
message fields (format v6), so the seen-by line survives a restart. Unit-tested
in `MessageCacheTest`; row 17 is `ported` again.

### 2026-12-17 (eighth run) — intake, then row 29

`origin/beta` is `98718e9cc90be13d3c9f73f4ecfa027f80b70e20` (*release(mobile):
0.6.15*), 6 commits past `last_synced_beta` `2973afd`. Intake:

- e38e7f2 (*polls: show who voted for what*): `poll-card.tsx`, `lib/beta.ts`,
  `lib/types.ts`, the server and the bridge. Row 21 (Polls, in progress): named
  voters, a votes sheet and the anonymous-tally copy.
- a582f1c (*chat: see who read your message*): `message-row.tsx`,
  `components/seen-by-sheet.tsx` (new), `lib/seen-by.ts` (new),
  `lib/message-cache.ts`, `lib/realtime.tsx`, `chat/[id].tsx`, `lib/types.ts`.
  Row 17 (Message cache, `ported`) and row 29 (Read receipts, `ported`) flip to
  `stale`; row 5 (Chat) was already stale.
- bca60ef (*a paperclip for clip pal*): `components/clip-pal-avatar.tsx`,
  `lib/clip-pal-avatar.ts`, `app-dock.tsx`, `chat-avatar.tsx`. Row 15 and row 56
  notes.
- 10b4139 (*a splash that does not fight the palette*): `app.json`, the splash
  assets and `scripts/sync-android-icons.mjs`. Row 54 note.
- 1190232 (*admin controls for group info*): `components/details-sheet.tsx`,
  `lib/api.ts`, `lib/beta.ts`, `components/ui/settings-row.tsx`,
  `lib/keyboard-inset.ts`, `lib/use-keyboard.ts`, `chat/[id].tsx`, the server
  and the bridge. Row 6 (Chat details) note; row 8 (Settings) for the shared
  row; row 5 was already stale and gains the single-owner IME note.
- 98718e9 (*release 0.6.15*, versionCode 44): release chore, no client
  behaviour.

No `packages/contracts` or `docs/BETA-CONTRACT.md` change. The client-side
shapes that moved are additive and optional: `Message.reads` and the realtime
receipt's `reads` (a582f1c) and `Poll.voters` (e38e7f2). `last_synced_beta`
moves to 98718e9 in this doc and in `port-status.json`.

Slice: row 29, read receipts, re-synced to beta a582f1c's seen-by half.
`Message.reads` is the `MessageRead` list parsed at the JSON edge;
`SeenBy.kt` is `lib/seen-by.ts` (`UNKNOWN_READER`, `SEEN_BY_NAMES`,
`readerLabel`, `seenBySummary`) plus the `formatPhone` and
`formatFullTimestamp` helpers it needs; an outgoing group bubble draws the
`Seen by …` line under its content, and the line or the tick node opens
`SeenBySheet` (title, `N people`, a row per reader with an initials avatar and
the full timestamp, the empty copy, a close button). Unit-tested in
`SeenByTest`. The live `reads` merge into the cache stays with row 17.

### 2026-12-16 (seventh run) — intake, then row 17

`origin/beta` is `02fe38ec4571cb4d8a2f3d8726f8c830ad3d5fe1`, 16 commits past
`last_synced_beta` `e0cc470`. Intake:

- fdab978 (*tap a quote to jump*) touches `chat/[id].tsx`, `message-row.tsx`
  and `lib/chat-scroll.ts`: row 5 (Chat, already stale) and the quote half of
  row 23 (Replies/threads, not started).
- 2d28ffc, 2af68a8, 56b4174, a3bdb7e (*bottom dock*, *springing dock*, *badge
  counts the inbox*, *clip pal avatar*): `components/app-dock.tsx`,
  `lib/app-dock.ts`, the inbox layout. Row 4 (Inbox, already stale) and the new
  row 56 (App dock); the clip-pal avatar also touches row 15.
- 2792986, 02fe38e (*group icon*, *right sender avatar*): the native
  notification service and the server's push payload. Row 32
  (Notifications, not started); no client contract shape change.
- 4b9251d, 4de53ae, 2233c26 (*inline reply finishes*, *sends when unlocked*,
  *Parcelable action*): `push-bridge.tsx`, `lib/notification-actions.ts`,
  `lib/push.ts`. Row 32, and the reply's draft fallback is row 18.
- c69797f (*never unmount the viewer mid-gesture*): `lib/close-guard.ts`,
  `media-view.tsx`, `avatar-viewer.tsx`. Row 46 (Photo viewer), already noted
  on row 19.
- 04b9787 (*never an empty green window*): boot/auth-route/error-boundary. Row 1
  (Connect/login, already stale).
- 236da7e (*clip pal through opencode's chain*), 47540f8 (*0.6.13*): server and
  release chores. Row 15 note; no port work.
- 071bd08 (*source-accurate sign-in failures, drop the session import*):
  `accounts.tsx`, `lib/beta.ts`. Row 9 (Accounts, not started).
- 05a6674 (*compress OTA downloads*): server only. Row 33 note.

No row newly flips to `stale`: every ported row these commits touch (1, 4, 5,
17, 19, 26) was already stale. No `packages/contracts` or
`docs/BETA-CONTRACT.md` change, so no contract shape the Kotlin client speaks
moved. `last_synced_beta` moves to 02fe38e in this doc and in
`port-status.json`.

Slice: row 17, message cache, re-synced to beta 5f11826's `applyReceiptToChats`:
`MessageCache.applyReceiptToChats()` runs the same forward-only ladder over the
inbox rows (only the receipt's chat, only when its last message is one of the
receipt's ids), and the realtime `receipt` handler now patches the open chat's
messages *and* the inbox preview. Before this the inbox tick waited for a
refetch. Unit-tested in `MessageCacheTest`; row 17 is `ported` again.

### 2026-12-16 (sixth run) — intake, then row 4

`origin/beta` is `e0cc470b5b54e542784836a533e2c97c7d162295` (*style(inbox): hide
the mute bell on chat rows*), one commit past `last_synced_beta` `d7dfb3c`.
Intake:

- e0cc470 removes the bell icon from a muted chat row in `chat-row.tsx`;
  `chat.muted` stays only in the row's accessibility label. Row 4 (Inbox) was
  already `stale`, so nothing new flips; row 27 (Mute) keeps the note that there
  is no mute action.

`last_synced_beta` moves to e0cc470 in this doc and in `port-status.json`.

Slice: row 4, inbox, re-synced to beta e0cc470: `InboxScreen.kt` no longer
draws a bell beside a muted chat's title and the `MutedBell` composable is
deleted. The row stays `stale` for its other open items (drafts 18, pin/star/
snooze 28, source tag 43, profile photos 38, WhatsApp chrome 34).

### 2026-12-16 (fifth run) — intake, no client changes, then row 5

`origin/beta` is still `e356fe9cc2f04ff3c871cd9698f925ff614070bd`, the sha already
recorded in `last_synced_beta`, so the intake log is empty: no client changes.
`last_synced_beta` stays where it is.

Slice: row 5, chat, partially re-synced to beta 44f99eb: the measure cache from
`lib/bubble-meta.ts`. Row 5 and row 19 were both `stale`; row 5 was chosen
because row 19's remaining items all want row 38's image loader, while this one
is a self-contained rule with a testable core.

- `createMeasureCache(limit = 60)` is a small LRU keyed by message id: a read
  touches the entry, a set re-inserts it, and the oldest goes first past the
  limit. A virtualised list recycles cells, so without it a row that scrolls
  back starts stacked and jumps inline again after it measures.
- `CachedBubbleMeasure` is `{lastLine: {count, width, x} | null, textBoxWidth,
  metaWidth, timeJoinsLine}`. Entries carry their own `textBoxWidth`, and the
  caller drops one measured at another width, so a rotation's numbers are never
  reused.
- `MeasureCache` in `BubbleMeta.kt` is that cache. `MeasureCacheTest` covers the
  round trip, the read-touch, oldest-first eviction, refreshing an existing id,
  the floor of one and the default of 60.
- `ChatScreen.kt` holds that cache at module scope, as RN does, and each
  bubble seeds its six measured states from it once per message id. The
  write-through runs only once the text box has a width, so the first empty
  measure cannot overwrite a good entry, and the one-line latch is dropped when
  the text box changes width.

Row 5 stays `stale`: the album grid, the header subtitle, the bubble tokens and
variant separator, the wall layer and the shared dialog are still open.

### 2026-12-16 (fourth run) — intake, no client changes, then row 19

`origin/beta` is still `e356fe9cc2f04ff3c871cd9698f925ff614070bd`, the sha already
recorded in `last_synced_beta`, so the intake log is empty: no client changes.
`last_synced_beta` stays where it is.

Slice: row 19, media, partially re-synced to beta 4d0da30: the placeholder for an
attachment that never archived. Row 5 and row 19 were both `stale`; row 19 was
chosen because its evidence commit (`b3f12cb`/`a4775ea`) is older and it had not
been touched since, while row 5 had the last several runs and what remains there
is mostly owned by other rows (34, 38, 46).

- `mediaUnavailableText(kind, raw_metadata)` is `lib/beta.ts`: only a kind in
  `MEDIA_KIND_LABELS` (image, sticker, video, audio, document) has a placeholder.
  The title is `<label> unavailable` when the bridge stored no reason, otherwise
  `<label>` or `<label> (<size>)`; the detail maps the reason: `history_skipped`,
  `upload_failed` (413 too large, 423 vault locked, other/no status rejected),
  `fetch_failed` (403/404/410 expired, else WhatsApp didn't provide it),
  `no_media_url`/`no_media_key`, `unreadable`, and the generic fallback.
- `formatMediaSize` is B/KB/MB only, one decimal below ten and none above, and
  null for a non-finite or negative size. `MediaUnavailable.kt` carries all of it
  as pure rules; `Message.mediaUnavailable` is the `raw_metadata` pair parsed at
  the JSON edge (`MediaUnavailableMeta`).
- The cache keeps the pair and is now v4 (two more fields); an older cache is
  dropped and refetched, as with every version bump.
- The bubble draws the placeholder for a media-kind row with no media, not
  deleted and not pending, and the time no longer hugs the text on it. The 34 dp
  kind tile uses the label's initial: material-icons-core has no image, video,
  audio or document icon and the build does not add material-icons-extended.
- Still open in row 19: the media box sizing and the breathing loading placeholder,
  the compact retry card and the play glyph (all need the image loader, row 38),
  inline voice notes (row 20), the share `initialAssets` path and `stagedGlyph`
  (row 52), and the viewer close guard (row 46).

### 2026-12-16 (third run) — intake, no client changes, then row 5

`origin/beta` is still `e356fe9cc2f04ff3c871cd9698f925ff614070bd`, the sha already
recorded in `last_synced_beta`, so the intake log is empty: no client changes.
`last_synced_beta` stays where it is.

Slice: row 5, chat, partially re-synced to beta cc1442f: the emoji-only fill.

- `isEmojiOnly` is `lib/appearance-choices.ts`: the text is trimmed and scanned
  by code point; whitespace is skipped; a code point is emoji when it is in the
  RN range list, a modifier (VS15/16, ZWJ, keycap, Fitzpatrick skin tone, tag
  characters) or, for a text containing U+20E3, a keycap base (`#`, `*`,
  `0`–`9`). Whitespace is JavaScript's `\s` set, not the platform's, so an
  emoji separated by a no-break space still counts.
- `emojiOnlyBackground(text, enabled)` is `enabled ? !isEmojiOnly : true`; the
  preference defaults to on in the appearance extras and its toggle is row 34.
- `message-row.tsx`'s `bareEmoji` also excludes media, a poll, a tombstone and
  a reply. The port has no poll or reply yet, so `Bubble` excludes media and
  tombstones; the box, padding, radius, sender label and time stay, only the
  fill goes (`Color.Transparent`).

### 2026-12-16 (second run) — intake, no client changes, then row 1

`origin/beta` is still `e356fe9cc2f04ff3c871cd9698f925ff614070bd`, the sha already
recorded in `last_synced_beta`, so the intake log is empty: no client changes.
`last_synced_beta` stays where it is.

Slice: row 1, connect/login, re-synced to beta e356fe9: the sign-in steps and
failure copy. This closes the flip cc1442f/e356fe9 made.

- `SignIn.kt` is `lib/sign-in.ts`: the three steps (`Signing in…`,
  `Opening your vault…`, `Unlocking on the server…`) and their 0..1 progress
  (`(index+1)/(steps+1)`), the vault and server failure sentences, and the
  `Details` line (`HTTP 500 · code · server text · 2026-12-16 09:12Z`; status 0
  drops the HTTP head because it is the client's own transport code; a vault
  error is `vault · code · stamp`; an unknown unlock error is `unlock · stamp`).
- The login phase keeps RN's `login.tsx` mapping: 401 is "Wrong username or
  password.", 409 is "This account cannot be opened.", anything else shows the
  error's own message.
- The port's `wrong_secret` is the password equivalent of RN's `wrong_pin`, so
  both it and `verifier_mismatch` get "this password does not open the vault";
  other vault errors ask the server owner.
- `ConnectScreen.kt` draws the step label with a 3 dp rule below the busy
  button (`ruleStrong` track, signal fill, 220 ms), the busy button is the
  spinner alone as in RN, and a failure is the 2 dp danger notice with a
  Details toggle that starts folded for each new failure.
- The token was already attached in `Api.login()` before `api.unlock()`, so the
  authorization half of the beta change had nothing to port.
- The register link is row 3; this row is the sign-in and unlock path only.

### 2026-12-16 — intake, `c139c30..e356fe9`, then row 5

`origin/beta` moved from `c139c30` to `e356fe9` (two commits, 24 files) and was
merged into `kotlin` this run with no conflicts.

- `cc1442f` *fix(0.6.10): attach the session before unlocking, show real
  sign-in errors, Beeper-style appearance options*. The mapping:
  - `lib/sign-in.ts` (new), `lib/auth.tsx`, `app/(auth)/login.tsx` → **row 1**
    (Connect / login), flipped to `stale`: the step labels and their 0..1
    progress, the Details line, the vault/server failure mapping, and the login
    token that now authorizes `POST /auth/unlock`. **Row 2** note: the unlock
    copy moved into `lib/sign-in.ts` and a failed server unlock keeps the
    session locked; the port already attaches the token in `Api.login()` and
    keeps no session, so nothing to re-port there.
  - `lib/appearance-choices.ts` (new), `lib/appearance-extras.ts` (new),
    `lib/palettes.ts` (`resetPalette`), `lib/local-prefs.ts` (per-chat
    wallpaper), `components/chat-wallpaper.tsx`, `components/chat-avatar.tsx`,
    `components/message-row.tsx`, `app/(app)/chat/[id].tsx`,
    `components/settings/appearance-options.tsx` (new),
    `components/settings/appearance-section.tsx` → **row 34** (appearance
    extras), **row 5** (already `stale`; wall layer and emoji-only fill noted),
    **row 8**, **row 51** and **row 28** notes. **Row 4** stays `ported`: the
    default avatar shape is still a circle, so ppipac's drawn result does not
    change.
  - `components/avatar-viewer.tsx` → **row 46** note (the viewer starts from
    the avatar's real radius).
  - `components/details-sheet.tsx` → **row 6** note (per-chat wallpaper
    section).
  - `apps/server/src/auth/mod.rs` → server behaviour (the login token also
    authorizes the unlock, real error answers); no contract file changed.
  - `app.json` → version bump.
- `e356fe9` *fix(0.6.11): the review findings on the sign-in and appearance
  batch*: `lib/auth.tsx`, `lib/sign-in.ts` and their tests,
  `lib/appearance-choices.ts`, `lib/appearance-extras.ts`,
  `lib/local-prefs.ts` and its test, `lib/palettes.ts` and its test,
  `components/settings/appearance-section.tsx` → the same rows (1, 2, 34, 51,
  28) as refinements of the same batch; row 1 stays `stale` for the next run.
  `app.json` → 0.6.11.

Contract notes: `packages/contracts`, `packages/client-core` and
`docs/BETA-CONTRACT.md` did not change in the range, so no envelope, path or
shape the Kotlin client speaks changed.

Slice: row 5, chat, partially re-synced to beta 4d0da30/e356fe9: the per-mount
fresh entrance.

- `isFresh(timestamp, now, windowMs)` is `lib/message-fresh.ts`: a 4 s window,
  an unparseable stamp is never fresh, and a future one (clock skew) is.
  `MessageFresh.kt` carries it with the entrance constants (220 ms,
  `motion.duration.base`; a 25 dp rise, Reanimated's `FadeInUp` default), and
  `ChatScreen` latches the decision once per mount exactly as
  `message-row.tsx` latches `freshRef`, so a recycled row cannot replay it.
- The bubble then fades and rises on its first composition only. Reduced
  motion is not read: the port has no reduced-motion source (same note as the
  inbox entrance).
- Still open in row 5: the album grid, the header subtitle, bubble tokens and
  the variant separator, the wall layer, the shared dialog and the emoji-only
  fill.

### 2026-12-15 — intake, `c139c30..c139c30`, then row 5

`origin/beta` is still `c139c3094780dde2d1ddd3cd1e97fb9b85b30bc7`, the sha already
recorded in `last_synced_beta`, so the intake log is empty: no client changes.
`last_synced_beta` stays where it is.

Slice: row 5, chat, partially re-synced to beta c139c30: the tail pin.

- `lib/chat-scroll.ts` replaced the one-shot pin with a 600 ms deadline
  (`TAIL_PIN_MS`, `tailPinActive`, `nextTailPin`). `ChatScroll.kt` now carries
  the same pure rules and `ChatScreen.kt` drives them: a 50 ms tick re-asserts
  the newest row, `Content` keeps an armed pin even when the list's own
  correction reports an offset past the slack, `Drag` inside the slack keeps the
  deadline and past it the reader owns the list. A send from the tail arms it,
  a send from the history clears it and animates to the newest row.
- `offsetFromBottom()` is the inverted list's `contentOffset.y` equivalent
  (index 0's scroll offset, `Int.MAX_VALUE` when an older row is first), and
  `shouldFollowTailFromBottom` is the RN-shaped form of the existing rule.
- `listBottomInset` is deliberately not ported: it exists because RN docks the
  composer over the list, while the port lays the composer out in a Column below
  it, so the list needs no bottom padding from it.
- Still open in row 5: the album grid, the header subtitle, bubble tokens and the
  variant separator, the wall layer, the shared dialog and the per-mount fresh
  entrance.

### 2026-12-15 — intake, `1ba8ffd..c139c30`, then row 5

`origin/beta` moved from `1ba8ffd` to `c139c30` (one commit, 54 files: the 0.6.9
release) and was merged into `kotlin` this run with no conflicts.

- `c139c30` *feat(0.6.9): native WhatsApp polls, Instagram session import,
  real sender names, contact profile, a pinch that cannot crash*. The mapping:
  - `lib/theme.ts` + test, `brand/tokens.css`, `docs/DESIGN-LANGUAGE.md` →
    **row 34** note: one corner ladder, `none 0`, `compact 6`, `control 12`,
    `card 12`, `sheet 16`, `pill 999` (`control` was 6). No ported row's ppipac
    behaviour changes: the port's connect/unlock controls already draw 12 dp,
    avatars are circles and the unread pill is `badge/2`.
  - `lib/sender-label.ts` + test, `components/message-row.tsx` (sender phones,
    avatar tap), `components/chat-avatar.tsx` (`SenderAvatar.onPress`),
    `app/(app)/chat/[id].tsx` (participant phones, the participant query no
    longer gated on mentions) → **row 5** (already `stale`; notes updated) and
    **row 53** (new).
  - `components/contact-profile-sheet.tsx` (new) → **row 53** (new: sender
    profile sheet, `not started`).
  - `components/details-sheet.tsx` (snap points 0.5/0.9/1), `member-sheet.tsx`
    (pill badges) → **row 6**.
  - `components/ui/sheet.tsx` (header slot, snap points), `lib/sheet-snap.ts`
    + test → shared sheet primitive; rows 6, 7, 8, 9 and 21 notes.
  - `lib/close-guard.ts` + test, `components/media-view.tsx`,
    `components/avatar-viewer.tsx`, `components/ui/zoomable-image.tsx` →
    **row 19** (already `stale`) and **row 46** note: a close requested
    mid-pinch is deferred instead of unmounting the gesture handler.
  - `components/add-apps-window.tsx`, `lib/add-apps.ts` + test,
    `app/(app)/accounts.tsx`, `lib/beta.ts` + test → **row 9** and **row 43**
    notes: Instagram's personal path is a saved session in place of the dead
    password login (the Graph path is no longer pushed), and the add-apps
    window crossfades one header slot.
  - `components/chat-row.tsx`, `app/(app)/index.tsx`, `lib/variant-style.ts`
    (`showsSourceTag`, `WHATSAPP_GREEN`) → **row 43** note (the source tag) and
    **row 4** note. Row 4 stays `ported`: only the tag it never owned changed;
    its frame, preview, avatar and entrance are untouched.
  - `components/ui/{checkbox,field}.tsx`, `components/composer.tsx`,
    `components/poll-composer.tsx`, `components/message-actions-sheet.tsx`,
    `components/in-app-notice.tsx`, `components/settings/palette-*.tsx`,
    `components/settings/preference-rows.tsx`, `app/(app)/{saved,rules,
    picker}.tsx`, `app/share.tsx` → the radius ladder's consumers, notes in
    rows 7, 8, 9, 13, 14, 18, 19, 21, 22, 32, 45, 51 and 52; no behaviour
    change beyond the corner.
  - `apps/server/src/api/mod.rs` (native polls for a legacy WhatsApp session,
    Instagram session credential), `models/mod.rs` (the `session` field),
    `storage/mod.rs` (member names/phones filled from the contact book on
    read), `bridge/mod.rs` (`poll` in the send request), `engine.rs`,
    `scheduler.rs` → server behaviour; the client renders what it receives.
    `packages/contracts` and `docs/BETA-CONTRACT.md` did not change.
  - `app.json`, `package.json`, `package-lock.json` → 0.6.9, versionCode 40.
  - `apps/ios/**`, `apps/desktop/**`, `DONE.md`, `TODO.md` → not port targets.

No ported row's RN source, contract shape or dependency changed in a way that
reaches ppipac dark → nothing new flipped to `stale`; rows 5 and 19 were
already `stale`.

Slice: row 5, chat, partially re-synced to beta c139c30: the bubble meta row.

- The time/tick row is stamped once per bubble run, as `meta.everyBubble` is
  false in ppipac (`timeInside = showTime || everyBubble || failed`); the port
  drew it on every bubble. A failed send keeps its row.
- For a text-only bubble the row hugs the last line when
  `metaFitsOnLastLine` says the corner is provably empty: the last line starts
  at the left edge and `containerWidth - lastLineWidth >= metaWidth + 4`.
  Otherwise it stacks below the text.
- A one-line bubble latches `timeJoinsLine` and reserves `metaWidth + gutter`
  on the text's right, so the line is laid out once instead of re-wrapping
  after the meta mounts. `BubbleMeta.kt` carries the pure rules with tests.
- The group rule now keeps a tombstone alone (`sameGroup` is false when either
  row is deleted), as `lib/conversation.ts`.
- Still open in row 5: the album grid, the header subtitle, bubble tokens and
  the variant separator, the wall layer, the shared dialog, the 600 ms
  tail-pin deadline and the per-mount fresh entrance.

### 2026-12-15 — intake, `4d0da30..1ba8ffd`, then row 4

`origin/beta` moved from `4d0da30` to `1ba8ffd` and was merged into `kotlin`
this run with no conflicts. Scoped to the client paths, two commits are in the
range:

- `14e8ab7` *feat(0.6.7): background update check and download, Morphe-tuned
  progress wave*:
  - `lib/update-background.ts` (new), `lib/update-task.ts` (new),
    `lib/app-update.ts`, `components/update-gate.tsx`,
    `components/update-screen.tsx`, `index.js`, `app.json` (background task
    plugin), `lib/progress-ring.test.ts` → **row 33** (OTA updater, still
    `not started`; note updated). Nothing ported changed, so no row flips.
- `76cfa70` *feat(0.6.8): share any file from other apps into ppipac*:
  - `app/share.tsx` (new), `lib/share-intent.ts` (new),
    `lib/share-intent-native.ts` (new), `app/_layout.tsx` (the `share` route
    and the `ShareIntentRoot`), `app.json` (`expo-share-intent` with `*/*`
    filters) → **row 52** (new, share sheet intake, `not started`).
  - `components/composer.tsx` (`initialAssets` uploads on mount through the
    picker's loop, `stagedGlyph` for the staged chip) → **row 19** note (already
    `stale`).
  - `apps/server/src/api/mod.rs` (the authenticated upload route now stores an
    unknown MIME as a document instead of rejecting it; SVG still refused) →
    server behaviour; the client sends a kind derived from the MIME. No
    contract file changed.

The iOS commits in the range (`89b1d42`, `2cae8fd`, `1ba8ffd`, `bbc7ce1`) and
the desktop work touch `apps/ios/**` / `apps/desktop/**`, which are not port
targets, so they map to no row.

No ported row's RN source, contract shape or dependency changed → nothing
flipped to `stale`. `packages/contracts`, `packages/client-core` and
`docs/BETA-CONTRACT.md` are untouched in the range.

Slice: row 4, inbox, re-synced to beta 1ba8ffd (the drift came from 44f99eb
and 4d0da30, already recorded in the row).

- The row frame is `rowFrame(variant)`: a 72 dp minimum row, a 48 dp avatar,
  16 dp horizontal inset, 12 dp vertical padding, a 16 sp name, a 13.5 sp
  snippet and an 11 sp time; the divider is a hairline inset 71 dp on the left
  only (the port had 20 dp padding, a 44 dp avatar and an end inset).
- The preview now draws `previewSemantics` before the text, in the
  non-WhatsApp order: a kind glyph (image, video, audio, document, sticker,
  poll) and, for your own last message, a receipt (single check for
  `sent`/`delivered`, double in accent for `read`). The glyphs are drawn with
  Canvas because icons-core has none of them.
- The row entrance is the shared driver: 260 ms, a 0.055 stagger per row
  capped at index 8, opacity and a 10 dp rise. A row mounted later sees the
  finished value and stays still. Reduced motion is not read (the port has no
  reduced-motion source; noted, not invented).
- `inboxTime` is `formatRelativeTime`: the clock today, "Yesterday", the short
  weekday within a week (measured in elapsed milliseconds, as RN does), then
  the date with the year only outside the current year.
- The avatar is `initials()` on `colorForKey(chatId)` with `colors.ground`
  ink, matching `chat-avatar.tsx`; there is still no photo loader (row 38).
- The `Chat` row now keeps `lastKind`, `lastMediaKind`, `lastHasPoll` and
  `lastStatus` from the last message so the marks survive a restart; the cache
  format is v3 (old files are dropped, as their 24 h ceiling already did).
- Deliberately not in this slice: drafts (18), pin/star/snooze marks (28), the
  source tag and filters (43), profile photos (38), the WhatsApp-only chrome
  and "You:" prefix (34) and the group sender prefix (`row.senderPrefix` is
  off in ppipac).

### 2026-12-15 — intake, `44f99eb..4d0da30`, then row 31

`origin/beta` moved from `44f99eb` to `4d0da30` (one commit, 77 files) and was
merged into `kotlin` this run with no conflicts.

- `4d0da30` *feat(0.6.6): beeper-style notifications, LID merge, native polls,
  morphing add-apps window, one motion system*. The mapping:
  - `components/chat-row.tsx`, `app/(app)/index.tsx` → **row 4** (already
    `stale`; the entrance gate, the WhatsApp-only "You:" prefix and FAB/chrome,
    `showsSourceBadge`) and **row 31** (unread pill; re-synced this run).
  - `components/message-row.tsx`, new `lib/message-fresh.ts`, `lib/chat-scroll.ts`
    (`TAIL_PIN_MS`, `nextTailPin`), `lib/motion.ts`, `app/(app)/chat/[id].tsx`
    (deadline tail pin, animated IME padding, reveal dialog, wallpaper layer,
    day-separator fade) → **row 5** (already `stale`; notes updated). **Row 30**
    stays `ported`: the separator only gained a fade-in, its label and shape are
    unchanged. **Row 29** stays `ported`: no tick change in `message-row.tsx`.
  - `components/ui/dialog.tsx` + `lib/dialog.ts` (new shared dialog replacing
    every `Alert.alert`) and `app/_layout.tsx` (provider) → shared primitive:
    rows 1, 2, 7, 8, 9 notes. Rows 1 and 2 stay `ported`: connect/unlock only
    swap the alert for the dialog, and the port has no unlink/sign-out confirm.
  - `lib/theme.ts` (`wallColor` transparent for wallpapered modes),
    `lib/variant.ts` (`chat.wallpaper`, `row.entrance`), `lib/variant-style.ts`
    (WhatsApp chrome overrides, `showsSourceBadge`), new
    `components/chat-wallpaper.tsx` → **row 34** notes; ppipac resolves to the
    same tokens.
  - `components/media-view.tsx`, `lib/beta.ts` (`mediaUnavailableText`,
    `formatMediaSize`), `components/message-row.tsx` (missing-media title and
    detail) → **row 19** (already `stale`) and **row 38** notes.
  - `components/composer.tsx` (IME easing, mic/send crossfade, layouts) →
    rows 18/21/45/48 notes.
  - `components/poll-card.tsx` (`PollBar` transform) → **row 21** note.
  - `components/message-actions-sheet.tsx` (staggered rows, reaction pop,
    Delete for me on a tombstone) → **row 7** and **row 22** notes.
  - `lib/push.ts`, `components/push-bridge.tsx`,
    `plugins/android/MessageNotificationService.kt`,
    `plugins/with-message-notifications.js`, `app.json` → **row 32** (beeper
    notifications, Reply / Mark read / Mute actions, update notice), **row 18**
    (Reply saves a draft) and **row 36** (notification routing) notes.
  - new `lib/update-notice.ts`, `components/update-gate.tsx`,
    `components/settings/device-section.tsx` → **row 33** and **row 8** notes.
  - `components/settings/{backup,danger}-section.tsx`,
    `components/ui/{button,pressable-scale,progress-bar,sheet}.tsx` → **row 8**
    and shared primitives.
  - `app/(app)/accounts.tsx`, new `components/add-apps-window.tsx`, new
    `lib/add-apps.ts`, `components/source-rail.tsx`, new
    `components/ui/source-glyph.tsx`, `lib/beta.ts` (`loginPanelFor`,
    `reconnectNeedsLogin`, Instagram Graph switch) → **row 9** and **row 43**
    notes.
  - `components/gallery-scroll-rail.tsx` → **row 45** note.
  - `app/(app)/reminders.tsx` → **row 11**; `rules.tsx` → **row 14**;
    `scheduled.tsx` → **row 12** (dialog and motion only).
  - `lib/realtime.tsx` (a tombstone hidden for me is removed, not
    re-tombstoned) → **row 24** note; the socket protocol is unchanged, so
    **row 16** stays `ported`.
  - `apps/server/**` (LID duplicate-chat merge, native poll resolution,
    agent-notify endpoints), `services/**` (LID normalisation, media failure
    reason, Instagram errors), `deploy/run.sh`, `scripts/agent-notify.mjs` →
    server/bridge behaviour; the client renders what it receives.
  - `app.json`, `package.json`, `package-lock.json` → version bump.

Contract notes for the port, recorded even though no ported row speaks them:

- `packages/contracts` and `docs/BETA-CONTRACT.md` did not change in this
  commit; no envelope, path or shape the Kotlin client already sends changed.
- The bridge now stores `media_unavailable_reason` and
  `media_unavailable_size` in a message's `raw_metadata` and the RN row renders
  them; the Kotlin `Message` does not parse `raw_metadata` yet (rows 19/38).
- `Chat.native_polls` stays as recorded from 44f99eb (row 21).

Slice: row 31, unread badges, re-synced to beta 4d0da30.

- The pill is `frame.badge` high (21 dp in ppipac), `paddingHorizontal` 6,
  radius `badge/2` (10.5 dp), `chromeTokens.unreadBadge` fill and
  `unreadBadgeText` ink, 11 sp semibold, and caps at "99+" (the port showed
  "99").
- RN has no mute gate on the badge, so a muted row shows it too; the port
  suppressed it. The mute bell stays.
- `row.unreadTime` is false in ppipac, so the time keeps its muted ink (the
  port tinted it accent); only an unread title is semibold (the port always
  was).
- The `under-time` and `dot` placements stay with the variant layer (row 34);
  ppipac keeps `preview`, which is where the port already draws it.

### 2026-12-15 — intake, `655995a..44f99eb`, then row 30

`origin/beta` moved from `655995a` to `44f99eb` (one commit, 50 files) and was
merged into `kotlin` this run with no conflicts.

- `44f99eb` *feat(0.6.5): native polls, LID duplicate chats merged, design pass,
  honest Instagram errors*. The mapping:
  - `components/chat-row.tsx`, `app/(app)/index.tsx`, new `lib/chat-preview.ts`
    → **row 4** (Inbox) and **row 31** (unread badges), both flipped to `stale`.
  - `components/message-row.tsx`, `app/(app)/chat/[id].tsx`,
    `lib/conversation.ts`, `lib/bubble-meta.ts` → **row 5** (Chat) flipped to
    `stale`; **row 29** stays `ported` (the normal row's ticks are unchanged in
    ppipac dark) with a note.
  - the day separator in `app/(app)/chat/[id].tsx` → **row 30** flipped to
    `stale` and re-synced this run (below).
  - `components/media-view.tsx` → **row 19** (Media) flipped to `stale`; row 38
    (thumbnails) note.
  - `components/voice-note.tsx` → **row 20** note. `components/poll-composer.tsx`,
    `lib/poll-composer.ts` → **row 21** note. `components/composer.tsx` → rows
    21/45/48 notes (attach sheet, camera action).
  - `app/(app)/accounts.tsx`, `components/add-apps.tsx`, `lib/beta.ts` → **row
    9** and **row 43** notes.
  - `components/appearance-preview.tsx`,
    `components/settings/appearance-section.tsx`, `lib/variant.ts`,
    `lib/variant-style.ts` → **row 34** and **row 8** notes.
  - `components/ui/{checkbox,field,settings-row,sheet}.tsx`, `lib/checkbox.ts`
    → shared primitives used by the settings/accounts/poll surfaces (rows 8, 9,
    21).
  - `apps/server/**`, `services/whatsapp-bridge/**` (LID merge, native polls,
    extras), `services/bridge-meta/**` (Instagram login errors) and
    `packages/contracts` → server/bridge behaviour; the client renders what it
    receives.

Contract notes for the port, recorded even though no ported row speaks it yet:

- `Chat.native_polls?: boolean` is additive and optional; older servers omit
  it. No envelope, path or shape the Kotlin client already sends changed. The
  Kotlin `Chat` does not parse it yet (row 21).

Slice: row 30, day separators, re-synced to beta 44f99eb.

- `dayLabel` now matches `formatDayLabel`: Today, Yesterday, else `EEEE, d MMMM`
  with the year only outside the current year. It used to be `d MMM`.
- The ppipac separator is two hairline rules around the centred 11 sp semibold
  label, no uppercase and no letter spacing, with 24 dp horizontal / 14 dp
  vertical padding and a 12 dp gap. The spike drew a raised chip with an
  uppercased label.
- The chip (`separator.style == "chip"`) and plain-text shapes are appearance
  variants; they stay with row 34 because the port is fixed to ppipac dark.

### 2026-12-15 — intake, `655995a..655995a` (no client changes), then row 29

`origin/beta` is still `655995a`, so the scoped log is empty: nothing to map,
nothing flipped to `stale`, no new row. `last_synced_beta` stays at `655995a`.

Slice: row 29, read receipts / ticks (`f055df6`), re-synced to the `failed`
receipt from beta ab1dc9d.

- A failed row renders RN's failure meta instead of a tick: a 6 dp danger dot
  and "Not sent", with the time and ticks suppressed. `failed` can be the
  server status (a WhatsApp-rejected stanza through `applyReceipt`) or the
  local send flag.
- A local failed row offers "Try again" next to it and retries that row only;
  the old below-bubble "Not sent · tap to retry", which retried every failed
  row, is gone. A server `failed` row has no retry, because RN only retries a
  `local:` id.
- Tick order is time then icon, as `message-row.tsx`: read is a double tick in
  accent, delivered a double and sent a single in meta ink, and pending or an
  unknown status draws the stand-in dot (material-icons-core has no clock).

### 2026-12-15 — intake, `655995a..655995a` (no client changes), then row 19

`origin/beta` is still `655995a`, so the scoped log is empty: nothing to map,
nothing flipped to `stale`, no new row. `last_synced_beta` stays at `655995a`.

Slice: row 19, media (`b3f12cb` + this commit), re-synced to beta ab1dc9d.

- A downloaded video is handed to the system player first: `playDownloaded()`
  builds a `VIEW` intent on the `FileProvider` `content://` URI with
  `FLAG_GRANT_READ_URI_PERMISSION` and starts it directly (RN's
  `IntentLauncher.startActivityAsync`), instead of always showing a chooser.
- When no app accepts the clip, the share sheet opens (`ACTION_SEND` chooser,
  "Play video") and the notice line says "This build has no video player — the
  file opened in the share sheet.", which is RN's `videoHint`; it is cleared
  when the next download starts.
- While a video downloads, the card shows `Loading video · n%` (or
  `Loading video` before the first fraction) above the progress bar, RN's
  determinate overlay adapted to the port's file card (there is no image
  loader yet, row 38).
- Non-video attachments keep the existing chooser path. Deliberately not in
  this slice: the poster/play badge and the accessibility hints, which belong
  to the thumbnail row (38).

### 2026-12-15 — intake, `ab1dc9d..655995a`, then row 17

`origin/beta` moved from `ab1dc9d` to `655995a` (one commit, 10 files) and was
merged into `kotlin` this run with no conflicts.

- `655995a` *fix(0.6.4): updates that actually apply, plus a diagnostics line
  that says why*:
  - `lib/ota.ts` (native `Updates.useUpdates()` as the honest "bundle pending"
    source, download fraction from the native state, `manualOtaCheck`, the
    persisted OTA history, `recordOtaFailure`), `lib/update-diagnostics.ts`
    (new: `diagnosticsLine`, `diagnosticRows`, `runtimeGap`/`runtimeGapCopy`,
    history parse/serialise), `lib/app-update.ts` (`latestApkRelease` split out
    of `checkForMobileUpdate`), `components/update-gate.tsx` (real progress,
    restart-into-update, restart failure recorded) → **row 33** (OTA updater,
    still `not started`; note updated).
  - `components/settings/device-section.tsx` (the diagnostics line and its
    detail rows, APK release facts read quietly) → **row 8** (Settings, still
    `not started`; note updated).
  - No ported row's RN source, contract shape or dependency changed →
    nothing flipped to `stale`. `README.md`/`app.json`/`DONE.md`/`TODO.md` only.

No contract change reached the Kotlin client this run.

Slice: row 17, cache + offline (`2b16d49`), re-synced to `applyReceipt` at
beta ab1dc9d.

- `MessageCache.applyReceipt(current, incoming)` is RN's rank rule: equal
  statuses are a no-op, `failed` always wins, a `failed` row accepts any later
  status except `pending`, and otherwise only a higher rank (`sent` <
  `delivered` < `read`) promotes; an unknown status ranks like `pending`, as
  `STATUS_RANK[status] ?? 0` does. The socket receipt handler in
  `SpikeViewModel` patches through it instead of copying the status, so a
  WhatsApp rejection cannot be undone by a late `pending` echo and a resend can
  recover it.
- The cache already stores `status` as an opaque string; a test now pins that
  `failed` survives encode/decode.
- Deliberately not in this slice: `RowTokens` drawing a failed tick and the
  "Not sent" label (row 29). No offline/banner behaviour changed.

### 2026-12-14 — intake, `f8715e3..ab1dc9d`, then row 4

`origin/beta` moved from `f8715e3` to `ab1dc9d` (one commit, 48 files) and was
merged into `kotlin` this run with no conflicts.

- `ab1dc9d` *feat(0.6.3): group sends that decrypt, honest failed ticks, colour
  palettes, per-look wallpapers, video playback*. The mapping:
  - `packages/contracts/src/index.ts` + `openapi.yaml` (`ReceiptEvent.status`
    gains `failed`), `services/whatsapp-bridge/src/types.ts`,
    `services/whatsapp-bridge/src/whatsapp/baileys.ts` (a WhatsApp-rejected
    stanza emits a `failed` receipt), `apps/server/src/api/mod.rs` +
    `storage/mod.rs` (`failed` is a valid receipt and `promote_status` lets it
    override an optimistic tick while a later ack recovers it), and
    `apps/mobile/lib/message-cache.ts` (`applyReceipt` mirrors that rank rule)
    → **rows 29 and 17**, both flipped to `stale`. The port's `RowTokens`
    knows only sent/delivered/read, so a failed row draws no tick yet.
  - `apps/mobile/lib/realtime.tsx` widens its receipt event type to include
    `failed`; the socket protocol is otherwise unchanged → **row 16** stays
    `ported` (a receipt event is rendered by row 29's semantics).
  - `apps/mobile/lib/media.ts` (`playMediaFile`, `PlaybackTarget`) and
    `components/media-view.tsx` (video tap hands the downloaded copy to the
    platform player, "Loading video · n%" overlay, honest share-sheet hint)
    → **row 19**, flipped to `stale`. The upload/download path, the view-once
    policy and the file card are unchanged by it.
  - `apps/mobile/lib/palettes.ts` (`USER_PALETTES` vs `modeOnly` blocks, the
    custom line, `paletteForAppearance`, migration of stored mode-only ids to
    graphite), `lib/palette-custom.ts` (new; four-colour derivation and
    `custom|<base>|#…` encoding), `lib/scheme.ts` (`readableOn` exported),
    `components/settings/palette-strip.tsx` + `palette-editor.tsx` (new) →
    **row 51** (new, colour palettes + custom palette editor) and **row 8**
    (appearance section order). `lib/appearance.ts` (WhatsApp-night wall
    `#0B141A`), `components/ui/screen.tsx` (`colors.wall` instead of `paper`)
    and `appearance.test.ts` → **row 34** (every look owns its wall).
  - `lib/format.test.ts`, `lib/mentions.test.ts` add cases only (a persisted
    multi-word name keeps one span in `linkify` and in a quote); no source
    change → **row 49** note.
  - `apps/web/**` (install landing page, `message-store.ts` mirroring the
    failed receipt), `apps/desktop/**`, the release workflow, `DONE.md`,
    `TODO.md`, `docs/API.md` and the bridge group-send fix
    (`cachedGroupMetadata` removal) → no Kotlin row; the web/desktop clients
    are not port targets and the bridge fix is server-side.

Contract notes for the port, recorded even though no ported code sends them:

- `ReceiptEvent.data.status` is now `"sent" | "delivered" | "read" |
  "failed"`. `failed` is not terminal: `promote_status` lets a later real ack
  replace it, and a stale `pending` echo may not. The Kotlin `Message.status`
  is an open string, so it parses, but ticks must render the failed state.
- `WhatsApp-night`'s wall is now `#0B141A` (was `#0A1014`); `components/ui/
  screen.tsx` paints `colors.wall`, which equals `paper` in every shipped
  palette, so ppipac dark is unchanged.

Slice: row 4, inbox preview (`351a4df`).

- `previewOf()` is now `format.ts`'s `messageSnippet()`: deleted copy, a
  `system` row that is a sentence (and an empty reaction-only system row),
  the WhatsApp placeholder as "Message hasn't arrived", `Poll: <question>`,
  `View-once <kind>`, `<Kind>: <caption>`, the media label alone, and
  "Message" as the last resort. `Message` gained `pollQuestion` for that one
  label, parsed from the contract's `poll.question`; the poll itself is row 21.
- `chatPreview()` prefers the message snippet over the server's stored preview
  (RN's order), rejects an old reaction-only preview and says "No messages yet"
  when both are empty. `Api.inbox()` and the realtime preview patch use it.
- `Mentions.kt` carries the preview half of `lib/mentions.ts`: `mentionToken`,
  `mentionIndexFromRefs` (now parsed from `Message.mentions`), token spans with
  RN's e-mail/URL guard, the longest-name match so `@Jakub Sixta` stays one
  run, `mentionFallback` (`+<phone>` for 9–13 digits, `@<first4>…` otherwise)
  and `mentionSnippet` (single line). The composer completion, chat-text accent
  runs and reply quotes stay row 49/5/23.
- Deliberately not in this slice: the inbox group sender prefix (row 5 note,
  variant-gated off), drafts, filters and accounts rows. No new pixels.

No response shape the port already speaks changed for the inbox.

### 2026-12-14 — intake, `4ad0b26..f8715e3`, then row 5

`origin/beta` moved from `4ad0b26` to `f8715e3` (two commits) and was merged
into `kotlin` this run with no conflicts.

- `f8715e3` *chore(desktop): downloads section and hide the Windows console
  window* — `apps/desktop/**` only. No RN, contract or bridge change; nothing
  to map.
- `fea896e` *0.6.2: correct senders, real media, mentions by name, design
  picker, no lost messages* (77 files). The mapping:
  - `lib/sender-label.ts` (new), `lib/conversation.ts` (`senderKey`),
    `components/message-row.tsx` (sender label, WhatsApp placeholder system
    row, reply-quote ink, avatar suppression), `app/(app)/chat/[id].tsx`
    (author key, participant labels, export author, `draftKey`) → **row 5**,
    flipped to `stale` and re-synced this run. `components/chat-row.tsx`'s
    group prefix goes through `senderLabel` but stays `row.senderPrefix`-gated,
    which is off in ppipac dark. `lib/format.ts`'s `messageSnippet()`
    (placeholder → "Message hasn't arrived", mention names) is the port's
    `previewOf()` → **row 4**, flipped to `stale`; next run's candidate.
  - `lib/mentions.ts` (new) + `Message.mentions` in `packages/contracts` and
    `openapi.yaml` → new **row 49**. `mentions` is additive and optional, and
    the Kotlin `Message` does not read it yet; no shape the port already sends
    changed.
  - `app/(auth)/welcome.tsx`, `lib/onboarding.ts` (new), `app/(auth)/_layout.tsx`,
    `app/(app)/_layout.tsx`, `lib/appearance.ts` (`hasStoredAppearanceMode`) →
    new **row 50** (first-run design picker).
  - `lib/appearance-preview.ts`, `components/appearance-preview.tsx`,
    `components/settings/appearance-section.tsx` → **row 34** (preview draws
    the bubble through `variantFor`/`bubbleFrame`; a mode no longer writes its
    pinned palette) and **row 8** (section index).
  - `lib/composer-draft.ts` (new), `lib/local-prefs.ts`, `components/composer.tsx`
    (`draftKey`, reseed rules, verbatim store) → **row 18**.
  - `lib/reaction-burst.ts` (new), `components/reaction-burst.tsx` → **row 22**.
  - `lib/pairing-notice.ts` (new), `lib/pairing-deeplink.ts` (new),
    `app/(app)/connect.tsx` (auto-copy, shade notice, Open WhatsApp, inbox
    landing) → **row 9**. The Kotlin connect screen is login only; pairing UX
    is not ported, so row 1 stays `ported`.
  - `components/media-view.tsx`, `lib/media-preview.ts`
    (`previewThumbnailAvailable`, sticker aspect cap, compact sticker retry
    card) → **row 38** (thumbnail/image path only; row 19's file card,
    upload/download and view-once policy are unchanged, so row 19 stays
    `ported`).
  - `apps/server/**`, `services/whatsapp-bridge/**` (mentions ingest and
    shortening, media backfill/failure, no-lost-messages queue, sender
    normalisation) and `docs/**` → server/bridge behaviour; the client still
    renders what it receives. The one client-visible server change is that
    notification text now shortens unresolved mention tokens (**row 32**).
  - `packages/contracts/openapi.yaml` also gains the internal bridge route
    `GET /users/{user_id}/media/missing`; not a client surface.

Contract notes for the port, recorded even though no ported code sends them:

- `Message.mentions: MentionRef[] | null`, `MentionRef = {token, name}`,
  additive and optional; unknown names fall back to a shortened display form.
- No envelope, path or nullable field the Kotlin client already speaks changed
  in this commit.

Slice: row 5, chat sender identity (`34e89ec`).

- `SenderLabel.kt` mirrors `lib/sender-label.ts`: `UNKNOWN_MEMBER`, the stored
  name is dropped when a group row repeats the chat title, a group with no
  attributable author reads "Unknown member", and `senderKey` is the resolved
  label in a group and the stored id in a direct chat. The member list is row 6,
  so `names` is empty for now and the stored name is the fallback, exactly RN's
  pre-load behaviour.
- `ChatScreen.buildRows` groups by `senderKey` (not `sender_id`) and puts the
  label on the oldest row of a block (RN `showMeta`), group chats only — a
  direct chat never repeats a name.
- `isWhatsAppPlaceholder()` in `Models.kt` is `format.ts` verbatim (both stored
  spellings, whitespace-normalised, case-insensitive). A placeholder row with
  no media draws RN's "A message hasn't arrived from WhatsApp · time" system
  rule instead of a bubble.
- `Route.Chat` gained the chat kind so the screen knows direct vs group.
- Deliberately not in this slice: mentions (row 49), reply quotes (row 23), and
  RN's reply/media/poll grouping boundaries (no `reply_to`/`poll` in the Kotlin
  model yet); the inbox preview mapping (row 4) is left `stale` for the next
  run.

### 2026-12-14 — intake, `4ad0b26..4ad0b26` (no client changes), then row 19

`origin/beta` is still `4ad0b26`. `git rev-list --count 4ad0b26..origin/beta`
is 0 and the scoped log over `apps/mobile`, `packages/client-core`,
`packages/contracts`, `docs/BETA-CONTRACT.md`, `apps/server` and `services` is
empty, so there is nothing to map, nothing flipped to `stale`, and no new row.
`last_synced_beta` stays at `4ad0b26`; the merge into `kotlin` was already up to
date.

Slice: row 19, media send + download (`b3f12cb`).

- `Media.kt` parses the `media` block of a message (`MediaRef`, contract
  `MediaRef`) and carries `lib/format.ts`'s `mediaKindLabel`/`formatBytes`/
  `formatDuration` plus `kindForMime` from `lib/media.ts`. `MediaPreview.kt` is
  `lib/media-preview.ts` exactly: unopened view-once is never `Normal`, a spent
  view is `Consumed` unless the account keeps the archived copy, and
  `needsReveal` is the only place that decides `reveal=1`.
- `Api.uploadMedia()` posts the RN client's multipart (`file` with its MIME,
  `kind`, `view_once`) to `POST /api/v1/media` and reads `{ media }`;
  `Api.downloadMedia()` writes through a `.part` file with 0..1 progress, reuses
  a cached copy, and keeps the RN copy for a 410 ("already opened").
  `mediaUri()` builds the same `thumbnail` suffix and `reveal=1`/`open=1` query.
- Composer: the pill grows an attach glyph whose menu offers Photo and File
  (`GetMultipleContents`, no storage permission). Each pick is copied to the
  cache, uploaded on its own so the bar shows real per-file progress, and staged
  as a removable chip; `messageBodies()` mirrors `buildBodies()` — one message
  per attachment, the caption on the first, media-only when the field is empty.
  `POST /chats/:id/messages` sends `media_ids`, one id per body because the
  server rejects more.
- Bubble: an attachment draws `media-view.tsx`'s file card (name, kind, size,
  duration). View-once asks "Open this once?" with the RN copy before the tap,
  then downloads with `open=1`; a viewed message reopens through `reveal=1`.
  `keep_view_once` has no settings screen yet, so the port uses the RN default
  (`true`) and says so in `MediaPreview.kt`.
- Scope kept out of this row on purpose: there is still no image loader, so a
  photo draws the same file card as a document and the tap hands the file to
  another app instead of RN's zoomable viewer (rows 38 and 46); the in-app
  gallery picker is row 45, voice notes row 20, clipboard paste row 48, and
  save/share row 46. The composer therefore offers Photo and File only.
- Cache format is now version 2 (`MessageCache`): a message line carries its
  `media`, `view_once` and `viewed_at`, so a hydrated bubble keeps its card.
  Version 1 files are dropped by the existing version rule.
- Port affordance kept from the spike: a failed send shows "Not sent · tap to
  retry" and the retry re-sends the same uploaded media id; the rows after a
  failed one in a batch are dropped, as RN's `for (… await onSend(…))` does.

No contract change reached the Kotlin client this run.

### 2026-12-14 — intake, `5186234..4ad0b26`, then row 17

`origin/beta` moved from `5186234` to `4ad0b26` (one commit, 38 files), merged
into `kotlin` this run with no conflicts.

- `4ad0b26` *0.6.1: bridge events and ticks, pairing code ux, clipboard paste,
  bolder ring* — `apps/server/src/api/mod.rs`, `services/whatsapp-bridge/**`
  (events, normalize, pairing) and `packages/contracts`: receipts now resolve by
  the event's own `remote_id`, canonicalise the JID, promote delivery forward
  only, answer an unknown receipt as a 200 no-op, an unknown reaction/edit
  target as `425`, and an unknown kind as `400` or an acknowledgement. All of it
  is server/bridge behaviour; the client still renders the status it receives, so
  row 29 stays `ported` (note added) and row 16 is untouched by it.
  `app/(app)/connect.tsx`, `lib/pairing.ts`, `lib/api.ts` (`stopWhatsApp`) and
  the `lib/realtime.tsx` one-liner that clears a pairing code on `error` → row 9
  (pairing UX, still `not started`); `WhatsAppStatus.last_error_code` (transient)
  and `POST /api/v1/whatsapp/stop` (200 connected no-op, 202 stopped) are the
  contract additions and only row 9 speaks them. `lib/clipboard-image.ts` +
  `components/composer.tsx` → new row 48. `lib/progress-ring.ts` +
  `update-screen.tsx` (bolder wave, `ringInnerRadius`) → row 33. Docs
  (`DONE.md`, `TODO.md`, `docs/API.md`, `docs/BRIDGE-VERIFY-*`) only.
- No ported row's RN source or contract shape changed → nothing flipped to
  `stale`. Rows 4/29/30/31 were not touched by the commit.

Contract notes for the port, recorded even though no ported row speaks them yet:

- A receipt may name history this device never imported; the server answers 200
  and the client patches only ids it knows (already true).
- Receipt status is monotonic on the server (`pending` cannot overwrite `read`),
  so the port never needs a local status rank guard.
- `WhatsAppStatus.last_error_code` is transient: after a reload only
  `last_error` survives. `POST /whatsapp/stop` returns 200 with the status when
  the account is connected, 202 when it stopped the session.

Slice: row 17, message cache + offline mode (`08b4fd0`). `MessageCache.kt`/`CacheFile`
(versioned 24 h file, debounced writes, purge on lock) and `Offline.kt`
(request-outcome connectivity, banner, offline empty copy), wired into the view
model and both screens. No second row started; rows 1/2/5/26/30/31/37 untouched.

### 2026-12-14 — intake, `2272185..5186234`

`origin/beta` moved from `2272185` to `5186234` (two commits, 136 files). Also
merged `origin/beta` into `kotlin` this run, per the worker brief (shared files
take the RN side; `apps/android/**` and the port docs are untouched by the
merge).

- `651bc87` *session poll votes, tight bubbles, view-once previews, settings
  index, resumable apk download* — Settings becomes an index
  (`settings/[section].tsx`, `components/settings/*`, `lib/settings-sections.ts`)
  → row 8. `member-sheet.tsx` → row 6. Zoomable photo viewer
  (`avatar-viewer.tsx`, `media-preview.ts`) → row 46. Honest polls
  (`poll-error.ts`, `poll-select.ts`) → row 21. Resumable APK download
  (`update-resume.ts`) → row 33. `bubble-meta.ts` (time/tick row hugging the last
  text line) → row 5 note; not ported, needs text measurement. View-once media
  (`open=1` vs `reveal=1`) → row 19.
- `5186234` *0.6.0: appearance variants, whatsapp structure, gallery picker,
  photo viewer, honest polls, resumable updates* — the variant layer
  (`lib/variant.ts`, `lib/variant-style.ts`, `lib/scheme.ts`, `palettes.ts`,
  `theme.ts`) → row 34; it is *resolution* work, not new ppipac-dark pixels, so
  rows 4/29/30/31 stay `ported` (checked: `variant["row.*"]` defaults are false
  and `chromeTokens`/`tickInk` resolve to the same tokens in ppipac dark). New
  media picker screen `picker.tsx` + `lib/media-picker.ts` → row 45, new photo
  viewer (`zoomable-image.tsx`, `lib/zoom.ts`) → row 46, message swipe
  (`lib/swipe.ts` in `message-row.tsx`) → row 47. Chat follow rules
  (`lib/chat-scroll.ts`) → row 5 turned `stale` and is the slice of this run.
  Poll ballot-replace semantics and `counts_partial`-unknown → row 21 and the
  contract note below. `lib/offline.ts`, `use-offline.ts`, `offline-banner.tsx`
  → row 17.

Contract changes that force Kotlin work, recorded even though no ported row
speaks them yet:

- `POST /api/v1/messages/:id/vote` now takes the voter's full new selection and
  *replaces* the previous ballot; empty `option_ids` retracts it. A native poll
  with `counts_partial: true` and every count at zero has an *unknown* tally and
  must not render "0 votes" (row 21).
- `GET /api/v1/media/:id` gains `open=1` (deliberate view-once tap) alongside
  `reveal=1` (archived copy); both are query flags on the same path (row 19).

## Blocked

Empty. Entry format:

```text
- YYYY-MM-DD — <slice / inventory row> — <what is blocked> — <decision or access needed> — <fallback if unanswered>
```

Blockers that need Jáchym go to chat **and** `node ~/ai_slop/phone-agent/ask.mjs
"..." --urgent` (see `AGENTS.md`), not only into this table.
