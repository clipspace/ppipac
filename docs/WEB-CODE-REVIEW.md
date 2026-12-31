# Web code & regression review (Wave 3, agent 05/15)

> **Resolution note (2026-12-31, historical snapshot):** reviewed
> `5c53ad3e^..75680b0c`. F1/F2/G (`f0c87aac`, `a444a50f`, `2fdda53c`,
> `64c0375b`) fixed P1 #1–#10 (poll settled-ballot voting, view-once kept/
> consumed, link-preview gating, lock/logout timeout+zeroize, cache hydration,
> outbox sealing, empty chat list, mobile dock) and P2 #13 URL safety, #15
> multi-tab cache lock, #17 plaintext downgrade, #18 KDF caps, #19 Drive OAuth
> allowlist, #20 login fail-closed, #22 stale-head retry, #24 unlock i18n;
> mobile accounts banner/poll directory (`4c165763`), desktop poll/avatars/
> offline/backup gate (`b99e2fea`, `65fb38fc`, `e8af3698`). Still open: #23
> `RequireAuth` signedOut redirect drops query/hash (and locked deep links),
> #12 duplicate `components/poll-voters.ts`/remaining poll helper cleanup, #14
> server scheduler drops `mentions`/`mention_all`, #16 raw exception copy in
> details/secret-settings surfaces, #21 details/group-admin busy/race guards,
> #25 media helper duplication, plus component/browser coverage. Current list
> in `docs/CLIENT-PARITY.md` §3 and `TODO.md`.

Reviewed `beta` YORD restyle/parity range `5c53ad3e^..75680b0c` (including `52440beb`, `4cec3019`, plus late settings/auth sub-reviews). Read-only; no app code edited. Checks:
`npx tsc --noEmit` clean; `npm test -- --run` 61 files / 935 tests pass; `next build` not run per instructions. Tests are mostly pure-helper tests; wiring/component regressions
below are not covered. Paths below are relative to `apps/web/` unless prefixed `apps/`.

## P0

None found. No XSS with user content, build break, or secret leak. React escapes all text.

## P1

### 1. Poll card locks a settled ballot, unlike mobile and the new helpers
`components/poll-card.tsx:109-122,178-193,262,303`; `lib/polls.ts:527-570,1227-1263`. **Repro:** vote in an open poll, then try to move/retract: `canVoteInPoll(...,{voted})`
returns false, `displayState="voted"`, inputs disabled, no submit; native single always sends `[optionId]` (no retraction). Mobile ballots are replaceable (`apps/mobile/lib/poll-select.ts`). **Fix:** use `canCastPollVote`/`pollVoteAffordance`, seed `selected` from `selectedOptionIds`, route taps through `nextPollBallot`/`ballotToSend`. **Introduced:**
`6b2484d1`; helpers `85f4baba`.

### 2. Kept already-opened view-once media never auto-loads/renders
`components/media-view.tsx:539,558,831-867`; `lib/media.ts:303-337`. **Repro:** `view_once=true`, `viewed_at` set, default `keep_view_once=true`: auto-load returns at `if
(isViewOnce && !archivedCopy)` and deps omit `opened/viewed_at/keepViewOnce`; UI shows “Opened once / Reveal archived media” instead of kept copy. **Fix:** derive from
`mediaPreview`/`needsReveal`, allow auto-load when kept/opened/revealed, include inputs in deps. **Introduced:** `41fa4213`.

### 3. Consumed view-once (`keep_view_once=false`) stays visible/zoomable and reveals by default
`components/media-view.tsx:622-624,794-867`. **Repro:** disable keep-opened, open view-once image: `opened=true` skips both guards and renders/zooms the blob; on remount branch
831 still offers Reveal; `downloadDocument` always passes `reveal: revealArchived || isViewOnce`. **Fix:** gate on `mediaPreview(...)==="consumed"` and show consumed card; remove
`|| isViewOnce`, use `needsReveal`, restrict reveal. **Introduced:** `41fa4213`; restyle `9c58a2cc`.

### 4. Link-preview privacy gate unwired; caption fallback bypasses parent media gate
`components/conversation.tsx:884-905`, `components/message-item.tsx:93,142,300-310`, `lib/link-preview.ts:474-524`. **Repro:** `chatAllowsLinkPreviews()` has no non-test caller
and `Conversation` never passes `linkPreviewsDisabled`, so muted/archived/snoozed/left chats still render/fetch previews; caption fallback at `message-item.tsx:305-310` leaks a
preview for view-once/deleted/ephemeral/poll parent media. **Fix:** pass `linkPreviewsDisabled={!chatAllowsLinkPreviews(chat, nowMs)}`; gate caption on parent eligibility.
**Introduced:** `52440beb`; helper `34ea1b90`.

### 5. Auto-lock/lock purges the entire offline chat cache, defeating offline unlock
`components/workspace.tsx:463-474` (compare `apps/mobile/lib/auth.tsx:437-446`, messages only). **Repro:** cache chats while unlocked, let auto-lock/press lock, go offline and
unlock: lock effect calls `purgeChatCache(uid)`, so offline workspace opens empty. **Fix:** on lock clear only in-memory snapshot/key, keep sealed cache; purge storage on sign-out/delete/restore adoption (`components/providers.tsx:470,1177`). **Introduced:** `76a3e95b`.

### 6. Encrypted online reload never hydrates/saves offline cache (DEK null while unlocked)
`components/providers.tsx:747-772`, `components/workspace.tsx:416-430`. **Repro:** unlock encrypted account, reload online while server session is unlocked: `/auth/session`
returns `locked:false`, provider commits `status:"unlocked"` with no DEK (memory-only); workspace sees `encrypted && !key` and returns without reading/writing cache until
explicit lock/unlock. **Fix:** force local unlock when encrypted and no DEK, or derive key before marking cache-ready. **Introduced:** `76a3e95b`, `c6ddcf4d` (unlocked-without-key boot predates in `1b8a193d`).

### 7. Outbox bodies/media persist in plaintext for encrypted vault accounts
`lib/outbox-store.ts:8-20,97-115,239-241,280-300`; `lib/outbox.ts:39-67`. **Repro:** encrypted account queues offline text+photo: `localStorage["ppipac.outbox.v1.<userId>"]` has
plaintext text/reply/mentions; IndexedDB `ppipac-outbox/media` stores raw Blob; lock only pauses queue. **Fix:** seal metadata/media under DEK while locked, clear on lock if
required, or record explicit accepted limitation (mobile/desktop also plaintext). **Introduced:** `607d7150`.

### 8. `lock()`/`logout()` await unbounded network before clearing local secrets
`components/providers.tsx:1111-1132,1162-1180`, `lib/api.ts:423-489,773-779`. **Repro:** `/auth/lock` or `/auth/logout` hangs (accepts connection, never replies): `await` never
resolves, so `zeroize(dek)`, `clearLocal()`, `purgeChatCache()`, `wipeOutbox()` never run; workspace stays unlocked. **Fix:** zeroize/commit locked/signed-out immediately, send
server call best-effort with short timeout/abort (capture token before clear). **Introduced:** `1b8a193d`.

### 9. Authoritative empty chat list is replaced by stale cached chats
`lib/message-store.ts:500-507`, `components/workspace.tsx:595`. **Repro:** cache chats, clear all chats elsewhere, reload: `api.listChats` succeeds `[]`, `mergeCachedChats`
returns old cache when `fresh.length===0`, stale rows stay and are rewritten. **Fix:** fall back to cache only on failure/offline; accept successful empty list. **Introduced:**
`4d81c1fe`, wired `76a3e95b`.

### 10. Mobile dock missing on top-level settings/saved/rules/sources routes
`components/workspace.tsx:3143`, `components/control-room.tsx:148-224`, `app/app/settings/page.tsx:157-164` (same saved/rules/sources). **Repro:** at `<768px` open `/app/saved`,
`/app/rules`, `/app/sources`, `/app/settings`: `ShellDock` is only rendered by `Workspace` when `!chatId`, leaving no bottom destination nav; mobile AppDock remains. **Fix:**
mount `ShellDock` once in `ControlRoom`/layout keyed by pathname, hidden only in `/app/chat/*`. **Introduced:** `9e567778`.

## P2

### 11. Poll errors lose server codes; `pollVoteErrorMessage` can echo raw errors
`components/poll-card.tsx:205-223`, `components/workspace.tsx:2311-2335`, `lib/polls.ts:1483-1535`. **Repro:** `410 gone`/`409 already_voted`/`502 bridge_unavailable`/offline all
show generic `poll.voteFailed`; `votePoll/closePoll` wrap `ApiError` in `new Error(describeError(error))`, discarding status/code; `pollVoteErrorMessage(new Error("..."))`
returns raw text (tests enshrine). **Fix:** rethrow original `ApiError`, use `pollVoteErrorMessage`/`pollVoteFailure` with `err.*` keys, never pass raw non-ApiError text.
**Introduced:** `85f4baba`; `6b2484d1`.

### 12. Poll helper duplication/wiring gaps; validators stay English
`components/poll-voters.ts:1-92` vs `lib/polls.ts:582-935`; `components/poll-card.tsx:90-100, 405-431`; `components/poll-composer.tsx:106-126,164-263,304-326`; `components/poll-votes-sheet.tsx:56`; `lib/polls.ts:276-465,822-849,1258-1266`; `components/workspace.tsx:2770-2781`; `components/message-item.tsx:759-772`; `lib/api.ts:1208-1233`. **Repro:**
card/votes-sheet use the stale component copy that ignores map directories; Czech UI shows English validation strings; removing option 0 leaves error under shifted option; native
WhatsApp still shows expiry; votes sheet title uses `poll.options` not `poll.votesTitle`; `poll.updated` replaces totals/voters (`mergePollUpdate` unused), API responses skip
`normalizePoll`, outgoing native polls show Close (`canClosePoll` unused), partial zero totals render `0`; `voterNamesForOption` order-dependent (line 840 `seenNames.add(name)`
drops mixed id/name voters). **Fix:** one `lib/polls` implementation, i18n error keys/reindex, wire `normalizePoll`/`mergePollUpdate`/`canClosePoll`/ tally helpers, fix
`seenNames`. **Introduced:** `6b2484d1`,`85f4baba`,`294761a0`.

### 13. Link/URL safety gaps
`lib/legal-markdown.ts:316-323`, `lib/format.ts:499-511`, `lib/link-preview.ts:229-306,288-313`, `components/details-media.tsx:500-505`, `lib/storage.ts:299-304`. **Repro:**
markdown `[x](//evil.com)`/`[x](/\evil.com)` passes `safeHref`; linkify accepts `https://paypal.com@evil.com/login` while `resolveLinkTarget` rejects credentials;
`normalizeUrl("http://127.0.0.1:8080/")`/`isSafeHttpUrl`/`sanitizeThumbnailUrl` accept explicit private hosts; `details-media` `window.open(item.url)` lacks http(s) check;
`returnTo` allows `/\evil.com` open-redirect normalization. **Fix:** same-origin URL validation/reject `//`,`/\`, control chars; reject credentials and reuse `resolveLinkTarget`;
private-host checks on explicit URLs; guard `window.open`. **Introduced:** `fecc54e0`,`d33444e1`,`34ea1b90`,`2b1ef3a7`.

### 14. Scheduled messages silently drop mentions
`components/composer.tsx:635-636`, `components/workspace.tsx:1819-1822`, `lib/api.ts:1403-1412`, `apps/server/src/scheduler.rs:422,440`. **Repro:** WhatsApp group `@all`/mention
then “Send later”: composer/workspace pass mentions, API type omits them and server scheduler builds empty vectors. **Fix:** add fields to contract/API/scheduler or hide mentions
with UI copy; test scheduler. **Introduced:** mentions `7570c3cd`; schedule `00258c9f`.

### 15. `chatCacheLock` dead; multi-tab cache writes last-writer-wins
`lib/outbox-lock.ts:70,243`, `components/workspace.tsx:484-486,505-507`. **Repro:** two tabs open different chats; each saves its whole pruned snapshot without
`chatCacheLock`/merge, overwriting the other's cache. **Fix:** wrap read-modify-write in `chatCacheLock.run(uid,...)` with re-read/merge or delete dead lock. **Introduced:**
`4d81c1fe`, wired `76a3e95b`.

### 16. Raw exception text rendered in several surfaces
`components/conversation.tsx:448,716`, `components/message-item.tsx:322,340,366,378,859,1039`, `components/details-drawer.tsx:151-154,379-386,407-411,463-466,480-485`,
`components/details-media.tsx:60-63`, `components/secret-settings.tsx:154-164`, `components/providers.tsx:1241-1257`, `lib/instance.ts:285-298`. **Repro:** non-`ApiError`/raw 500
shows `cause.message`/`String(cause)` verbatim (React escapes, no XSS) exposing internals. **Fix:** map `ApiError`/`VaultUnlockError` codes to localized copy, use generic
fallback, never `String(cause)`/raw `message`. **Introduced:** `1b8a193d`,`78c9b4ae`, `9e9fee7c`,`9aeaaa6e`; moved/duplicated by `3c355574`.

### 17. Encrypted chat cache accepts unauthenticated plaintext downgrade
`lib/storage.ts:219-267`, consumed at `components/workspace.tsx:351-393,411-440`. **Repro:** for encrypted account write
`{"version":1,"savedAt":...,"encrypted":false,"data":"<forged snapshot>"}` to `ppipac.chatCache.v1.<userId>` and reload; `readStoredChatCache(userId,key)` returns plaintext
without DEK/AEAD check and workspace merges forged chats/messages. **Fix:** reject `encrypted:false` when account/key is encrypted, require explicit plain mode, validate mode
match. **Introduced:** `4d81c1fe`.

### 18. Vault/backup KDF costs and base64 fields have no upper bounds
`lib/crypto.ts:102-121,210-218`, `lib/restore-key.ts:31-40`, `lib/drive-restore.ts:176-190`. **Repro:** `kdf.m_cost: 4_000_000_000` or huge `salt_b64` passes `assertVaultShape`
(lower bounds only), `argon2idAsync` attempts huge allocation/CPU; raw `RangeError` can reach UI. **Fix:** cap m/t/p costs and salt/wrapped lengths before decoding in
crypto/restore. **Introduced:** `1b8a193d`, reused `5a77e26b`/`acd75f18`.

### 19. Drive OAuth URL allowlist accepts any `*.google.com` path
`lib/drive-backup.ts:176-188`, used at `components/server-backup-provider.tsx:163-169`, `components/drive-backup-settings.tsx:332-341`, `components/drive-backup-card.tsx:83-87`.
**Repro:** `isSafeDriveAuthUrl("https://www.google.com/url?q=https://evil.example")` true; misconfigured/hostile connect response can redirect off-app via Google endpoint.
**Fix:** exact allowlist (`accounts.google.com`/`oauth2.google.com` + OAuth path), reject credentials/non-default ports. **Introduced:** `09c64037`.

### 20. Login fails open when encrypted user response lacks encrypted vault
`components/providers.tsx:967-985` (compare boot guard `:734-745`). **Repro:** login response `user.storage_mode="encrypted"`, `vault:null`/plain: `encrypted` false, state
commits unlocked, login routes `/app`, workspace renders. **Fix:** fail closed on encrypted account without valid encrypted vault; align with boot/offline restore checks.
**Introduced:** `1b8a193d`.

### 21. Details drawer/group-admin correctness gaps
`components/details-drawer.tsx:318-336,369-395,543-548,561-580,631-638,726-739`, `components/details-members.tsx:63,119-125,164-199`, `components/details-media.tsx:448-498`,
`lib/details-api.ts:109-121,370-403`. **Repro:** `viewer_admin`-only admin gets admin section but `MembersTab` receives roster `selfRole=null` and hides promote/demote/remove;
`busyId` checks `participant.id` while `groupBusy` holds `"promote:<id>"` so busy state never matches; Media tab “Load more” response appends chat A/filter A rows into chat
B/filter B after chat/filter switch (no abort/generation guard); switching chats on desktop leaves old chat reminders/group-action results applied to new chat. **Fix:** pass
effective role/`isAdmin` predicate, strip/prefix busy compare, add request token/AbortSignal + chatId/filter guard, reset reminders/error/busy on chat change and ignore stale
group actions. **Introduced:** `2b1ef3a7` (reminders fetch older `00258c9f`).

### 22. Stale-head refresh is never retried after a failed fetch
`components/workspace.tsx:595-608`. **Repro:** cached head is older than server `last_message_at`; `loadChats` sets `staleHeadRef=staleKey` and bumps `refreshNonce`; that fetch
fails (offline/5xx); next `loadChats` with same timestamp skips refresh forever. **Fix:** set `staleHeadRef` only on successful refresh or clear on error/retry. **Introduced:**
`76a3e95b`.

### 23. Auth redirects drop query/hash and locked deep links; settings hash/i18n/lastSync
`components/auth/require-auth.tsx:17-30`, `app/unlock/page.tsx:120-121`, `app/app/settings/page.tsx:79-131,651-668`; `components/settings-chats-sync.tsx:14,44-65`. **Repro:**
signed out `/app/chat/abc?message=m` stores only pathname, losing `?message=`; locked redirects never remember path so unlock always `/app`; Drive OAuth `?drive=connected` lost;
settings hash `#vault-settings-title`/`#secret-settings-title` mapped but omitted from `VISIBLE_HASH_IDS` so scrolls to section top; new settings headings/search/empty states
English-only; last-sync key `ppipac.lastSyncAt.v1` is global across accounts. **Fix:** store safe `pathname+search+hash` on both signedOut/locked, persist Drive callback params;
include all mapped heading ids in `VISIBLE_HASH_IDS`; move new strings to i18n; key last-sync by user and clear on logout. **Introduced:** `1b8a193d`/`9e9fee7c` (redirects);
`f87a1ac1` (settings).

### 24. Unlock page hardcodes English even though keys exist
`app/unlock/page.tsx:22-37,154,200,210,256`. **Repro:** Czech UI lock screen still shows “Enter vault PIN”, offline notice, lock hint. Comment says keys missing, but
`auth.enterPassword`, `auth.enterVaultPin`, `auth.lockHint`, `offline.unlockLocal` exist in `lib/i18n/locales/en.ts`; `UNLOCK_COPY.serverCheckPending` has no key. **Fix:** remove
`UNLOCK_COPY`, use `t(...)` keys (add missing `auth.serverCheckPending` ×19 locales). **Introduced:** `4d81c1fe`; keys `294761a0`.

### 25. Media helper duplication/dead code; tests cover unused helpers
`components/media-view.tsx:626-631` vs `components/media-lightbox.tsx:158-168`; duplicate error copy `components/media-helpers.ts:98-146` vs `lib/media.ts:371-411`; unused
`components/media-album.tsx`, `lib/media-layout.ts` `mediaBoxWidth`/`fitStickerBox`/`fileCardLayout`. **Repro:** photo error differs between UI and helper; document download uses
detached anchor vs `triggerDownload`; sticker sizing reimplemented inline. **Fix:** one `triggerDownload`/error source, thin re-exports, wire/delete unused helpers; add component
smoke tests. **Introduced:** `a2c721b8`,`9c58a2cc`.

## Tests / coverage notes
- `lib/polls.test.ts` exercises `lib/polls` but card uses duplicated `components/poll-voters.ts`;
no test covers changing/retracting ballots or `poll.updated` partial merge.
- No component tests cover view-once kept/consumed states, link-preview privacy, lock/logout hang,
cache downgrade, details member/media races, or redirect query preservation.
- Green `tsc` + 935 tests miss all wiring/behavior gaps above.
