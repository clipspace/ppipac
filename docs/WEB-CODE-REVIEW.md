# Web code & regression review (Wave 3, agent 05/15)

Reviewed `beta` after the YORD restyle/parity wave (`5c53ad3e^..c5e19d59`, including
`52440beb`/`4cec3019` integration fixes). Read-only review; no app code changed.
Checks: `npx tsc --noEmit` clean; `npm test -- --run` 61 files / 935 tests pass;
`next build` not run per instructions. Tests are mostly pure-helper tests, so the
wiring/privacy/component regressions below are not covered by the green suite.
Component/lib paths below are relative to `apps/web/`.
## P0

None found. No XSS with user content, build break, or secret leak. React escapes all
message/markdown text.
## P1
### 1. Poll card locks a settled ballot, unlike mobile and the new helpers
`apps/web/components/poll-card.tsx:109-122,178-193,262,303`; helpers
`apps/web/lib/polls.ts:527-570,1227-1263`. **Repro:** vote in an open poll, then tap
another option or the same option; `canVoteInPoll(...,{voted:alreadyVoted})` returns
false, `displayState="voted"`, inputs/fieldset disabled, no submit; native single
always sends `[optionId]` (no retraction). Mobile treats ballots as replaceable
(`apps/mobile/lib/poll-select.ts:1-53`). **Fix:** drop `voted` from the card gate (use
`canCastPollVote`/`pollVoteAffordance`), seed `selected` from `selectedOptionIds`, route
taps through `nextPollBallot`/`ballotToSend`. **Introduced:** `6b2484d1`; helper parity
`85f4baba`.
### 2. Kept already-opened view-once media never auto-loads/renders
`apps/web/components/media-view.tsx:539,558,831-867`; helpers `lib/media.ts:303-337`.
**Repro:** `view_once=true`, `viewed_at` set, default `archive.keep_view_once=true`:
auto-load returns at `if (isViewOnce && !archivedCopy)` and deps omit
`opened/viewed_at/keepViewOnce`; UI falls into the second view-once branch and shows
“Opened once / Reveal archived media” instead of the kept copy. Mobile
`mediaPreview` returns `"normal"` and loads with `reveal=1`. **Fix:** derive state from
`mediaPreview`/`needsReveal`, allow auto-load when `viewOnce && (archivedCopy ||
revealed || (keepViewOnce && (opened || viewed_at)))`, include those inputs in deps.
**Introduced:** `41fa4213` (`revealArchived`/`keepViewOnce` added but unwired).
### 3. Consumed view-once (`keep_view_once=false`) stays visible/zoomable and reveals by default
`apps/web/components/media-view.tsx:622-624,794-867`. **Repro:** disable keep-opened
view-once, open a view-once image: `opened=true` skips both guards and the image branch
renders the blob in a zoomable lightbox; on remount branch 831 offers “Reveal archived
media”; `downloadDocument` always passes `reveal: revealArchived || isViewOnce`, asking
for the archived copy even when policy says no. Mobile returns `consumed` with no
reveal/export. **Fix:** gate on `mediaPreview(...)==="consumed"` and show the consumed
card; remove `|| isViewOnce` in `downloadDocument`, use `needsReveal`, restrict reveal.
**Introduced:** `41fa4213`; restyled `9c58a2cc`.
### 4. Link-preview privacy gate unwired; caption fallback bypasses parent media gate
`conversation.tsx:884-905`, `message-item.tsx:93,142,300-310`,
`lib/link-preview.ts:474-524`. **Repro:** `chatAllowsLinkPreviews()` has no non-test
caller and `Conversation` never passes `linkPreviewsDisabled`, so muted/archived/
snoozed/left chats still render/fetch previews when scrolled into view. Separately,
`message-item.tsx:305-310` falls back to `previewUrlForMessage(caption)` even when the
parent media message is `view_once`/`deleted`/`ephemeral`/poll, leaking a preview.
**Fix:** pass `linkPreviewsDisabled={!chatAllowsLinkPreviews(chat, nowMs)}` from
`Conversation`; skip caption fallback when parent is ineligible. **Introduced:**
`52440beb` (wired helper/card, forgot chat gate and added caption fallback); helper
`34ea1b90`.
### 5. Auto-lock purges the entire offline chat cache, defeating offline unlock cache parity
`apps/web/components/workspace.tsx:396-407` (compare `apps/mobile/lib/auth.tsx:437-446`,
which purges messages only). **Repro:** unlock encrypted account with cached chats,
let auto-lock/press lock, go offline and unlock with PIN. The locked effect calls
`purgeChatCache(uid)`, deleting chat list + message cache from localStorage, so the
offline workspace opens empty; mobile `entry.cachedChats` keeps cached chats.
**Fix:** on lock clear only in-memory snapshot/key and keep the sealed cache; purge
storage on explicit sign-out/account deletion/restore adoption (already covered in
`providers.tsx:470,1177`/unlock sign-out). **Introduced:** `76a3e95b`.
### 6. Outbox bodies/media persist in plaintext even for encrypted vault accounts
`lib/outbox-store.ts:8-20,97-115,239-241,280-300`. **Repro:** on an encrypted account,
queue an offline text+photo: `localStorage["ppipac.outbox.v1.<userId>"]` contains JSON
text/reply/mentions and IndexedDB `ppipac-outbox/media` stores the original Blob
unencrypted. Vault lock only pauses the queue and does not seal/remove bytes.
**Fix:** seal queued bodies/media under the DEK (decrypt only while unlocked), clear on
lock if required, or record explicit accepted limitation. Shared-design issue (mobile/
desktop outbox also plaintext), not web-only. **Introduced:** `607d7150`.
### 7. `lock()`/`logout()` await unbounded network before clearing local secrets
`providers.tsx:1111-1132,1162-1180`, `lib/api.ts:773-779,423-489` (no default timeout).
**Repro:** `/auth/lock` or `/auth/logout` accepts the connection and never replies;
click Lock/auto-lock or Logout. `await api.lock()/api.logout()` hangs, so
`zeroize(dekRef.current)`, `clearLocal()`, `purgeChatCache()` and `wipeOutbox()` never
run; workspace stays unlocked, DEK/session/cache/outbox remain in memory/storage.
**Fix:** clear/zeroize and commit locked/signed-out state immediately; send the server
call best-effort with a short timeout/AbortController (capture token before clearing).
**Introduced:** `1b8a193d`.

## P2
### 8. Poll errors lose server codes; `pollVoteErrorMessage` can echo raw errors
`poll-card.tsx:205-223`, `workspace.tsx:2311-2335`, `lib/polls.ts:1483-1535`.
**Repro:** `410 gone`, `409 already_voted`, `502 bridge_unavailable` or offline vote all
show generic `poll.voteFailed`; `votePoll/closePoll` wrap `ApiError` in
`new Error(describeError(error))`, discarding `status/code`;
`pollVoteErrorMessage(new Error("..."))` returns raw text (tests enshrine pass-through).
**Fix:** rethrow original `ApiError`, use `pollVoteErrorMessage`/`pollVoteFailure` with
existing `err.*` keys, never pass raw non-ApiError text. **Introduced:** `85f4baba`
mapper; `6b2484d1` card; generic catch pre-existing.
### 9. New poll helpers unwired; `poll.updated` replaces partial state
`workspace.tsx:2770-2781`, `message-item.tsx:759-772`, `poll-card.tsx:90-100,405-431`,
`lib/api.ts:1208-1233`; unused `mergePollUpdate`/`pollTally`/`canClosePoll`
(`lib/polls.ts:276-465,1258-1266`). **Repro:** `poll.updated` with `{message_id,poll}`
calls `applyPoll` replacing totals/voters and losing `counts_partial`/partial state;
API poll responses only check `Array.isArray(options)` vs `normalizePoll`; outgoing
native polls show Close (`canClose={outgoing}`) because `canClosePoll` is unused;
partial native poll with zero totals renders `0`/“0 votes” instead of tally/label.
**Fix:** use `normalizePoll`, `mergePollUpdate`, `canClosePoll`, `pollTally`/
`pollCountLabel`/`pollFooter`. **Introduced:** helpers `85f4baba`; wiring pre-existing.
### 10. Link/URL safety gaps inconsistent with the new helpers
`lib/legal-markdown.ts:316-323`, `lib/format.ts:499-511`,
`lib/link-preview.ts:229-306,288-313`, `details-media.tsx:500-505`, `lib/storage.ts:299-304`.
**Repro:** markdown
`[x](//evil.com)` / `[x](/\evil.com)` passes `safeHref` and leaves the site; linkify
accepts credentialed `https://paypal.com@evil.com/login` while `resolveLinkTarget`
rejects it; `normalizeUrl("http://127.0.0.1:8080/")`, `isSafeHttpUrl` and
`sanitizeThumbnailUrl("http://169.254.169.254/...")` accept explicit private hosts
though bare localhost/IP are rejected (server guards SSRF, defense-in-depth);
`details-media` `window.open(item.url)` lacks an http(s) scheme check. **Fix:** reject
`//`, `/\`, control chars in `safeHref` and validate relative URLs with same-origin
`new URL`; reject backslash/control-char `returnTo` values (same URL-origin check); reject credentials in linkify/`parseExplicitUrl` and reuse
`resolveLinkTarget`; apply private-host checks to explicit URLs; guard `window.open`.
**Introduced:** `fecc54e0` legal; `d33444e1` linkify; `34ea1b90` helpers; `2b1ef3a7`
details media.
### 11. Scheduled messages silently drop mentions
`composer.tsx:635-636`, `workspace.tsx:1819-1822`, `lib/api.ts:1403-1412`, server
`scheduler.rs:422,440`. **Repro:** in a WhatsApp group use message `@all`/mention then
“Send later”. Composer/workspace pass `mentions`/`mention_all`, but API type omits them
and server scheduler builds `mentions: Vec::new(), mention_all: false`, so mentions
are lost. **Fix:** add fields to contract/API and persist through scheduler (or hide
mentions for scheduled sends with copy); add scheduler test. **Introduced:** mentions
`7570c3cd`; schedule pre-existing `00258c9f`.
### 12. `chatCacheLock` dead; multi-tab cache writes last-writer-wins
`lib/outbox-lock.ts:82-84,243`, `workspace.tsx:409-452`. **Repro:** two tabs of same
user open different chats; each writes its own pruned whole-user snapshot via
`saveChatCache` without merging or taking `chatCacheLock`, so the second overwrites the
first tab’s newly cached chat/messages despite lock comment “serializes cache
writes/merges across tabs”. **Fix:** wrap writes in `chatCacheLock.run(uid, ...)`,
re-read/merge under lock, or delete dead lock and document behavior. **Introduced:**
`4d81c1fe` lock; wiring `76a3e95b`.
### 13. Raw exception text rendered in several surfaces
`conversation.tsx:448,716`, `message-item.tsx:322,340,366,378,859,1039`,
`details-drawer.tsx:130,351,376,391,431,449`, `details-media.tsx:62`, `providers.tsx:1241-1257`,
`lib/instance.ts:285-298`, `secret-settings.tsx:154-164`. **Repro:**
server/cause returns `TypeError: Failed to fetch` or raw 500 detail; pin/delete/reveal/
remind/poll/thread errors display `cause.message` verbatim, unbounded and unlocalized
(React escapes, no XSS). **Fix:** map `ApiError` kinds/statuses to localized copy and
generic fallback; never render `cause.message` raw. **Introduced:** mostly pre-existing
(`1b8a193d`, `78c9b4ae`, `9e9fee7c`, `9aeaaa6e`); restyle moved/duplicated into new
surfaces (`3c355574`).
### 14. Encrypted chat cache accepts unauthenticated plaintext downgrade
`lib/storage.ts:219-267`, consumed at `workspace.tsx:351-393,411-440`. **Repro:** for an
encrypted account write `localStorage["ppipac.chatCache.v1.<userId>"] =
{"version":1,"savedAt":...,"encrypted":false,"data":"<forged snapshot>"}` and reload;
`readStoredChatCache(userId, key)` returns plaintext without DEK/AEAD check and
workspace merges forged chats/messages. **Fix:** require encryption for encrypted
accounts (`readStoredChatCache(userId, key)` reject `encrypted:false` when key/account
is encrypted; make plain writes explicit), validate envelope mode matches account mode.
**Introduced:** `4d81c1fe`.

### 15. Vault/backup KDF costs and base64 fields have no upper bounds
`lib/crypto.ts:102-121,210-218`, `lib/restore-key.ts:31-40`, `lib/drive-restore.ts:176-190`.
**Repro:** vault/backup with `kdf.m_cost: 4_000_000_000` or huge `salt_b64` passes
`assertVaultShape` (only lower bounds) and `argon2idAsync` attempts enormous
allocation/CPU (tab freeze/OOM); raw `RangeError` can reach UI. **Fix:** cap
m_cost/t_cost/p_cost and salt/wrapped lengths before decoding in crypto and restore
paths. **Introduced:** `1b8a193d`; reused `5a77e26b`/`acd75f18`.

### 16. Drive OAuth URL allowlist accepts any `*.google.com` path
`lib/drive-backup.ts:176-188`, used at `server-backup-provider.tsx:163-169`,
`drive-backup-settings.tsx:332-341`, `drive-backup-card.tsx:83-87`. **Repro:**
`isSafeDriveAuthUrl("https://www.google.com/url?q=https://evil.example")` returns true
for any Google subdomain/path, allowing redirect off-app via a Google open-redirect
endpoint. **Fix:** exact allowlist (`accounts.google.com`/`oauth2.google.com` + OAuth
path), reject credentials/non-default ports. **Introduced:** `09c64037`.

### 17. Login fails open when encrypted user response lacks encrypted vault
`providers.tsx:967-985` (compare boot guard `:734-745`). **Repro:** login response
`user.storage_mode="encrypted"`, `vault:null`/plain; `encrypted` bool becomes false,
state commits `status:"unlocked", locked:false, vault:null`, login routes `/app` and
workspace renders. **Fix:** fail closed on `storage_mode==="encrypted"` without valid
encrypted vault (stay locked/sign-in error); align with boot/offline restore checks.
**Introduced:** `1b8a193d`.

## Tests / coverage notes
- `lib/polls.test.ts` exercises `lib/polls`, but the card uses duplicated
  `components/poll-voters.ts`; no test covers changing/retracting a ballot or `poll.updated`.
- No component tests cover view-once kept/consumed states, link-preview privacy gating,
  lock/logout hang, cache downgrade; green `tsc` + 935 tests miss all wiring gaps above.
