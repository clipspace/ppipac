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
## P2
### 6. Poll errors lose server codes; `pollVoteErrorMessage` can echo raw errors
`poll-card.tsx:205-223`, `workspace.tsx:2311-2335`, `lib/polls.ts:1483-1535`.
**Repro:** `410 gone`, `409 already_voted`, `502 bridge_unavailable` or offline vote all
show generic `poll.voteFailed`; `votePoll/closePoll` wrap `ApiError` in
`new Error(describeError(error))`, discarding `status/code`;
`pollVoteErrorMessage(new Error("..."))` returns raw text (tests enshrine pass-through).
**Fix:** rethrow original `ApiError`, use `pollVoteErrorMessage`/`pollVoteFailure` with
existing `err.*` keys, never pass raw non-ApiError text. **Introduced:** `85f4baba`
mapper; `6b2484d1` card; generic catch pre-existing.
### 7. Duplicated poll-voter helpers drifted; validators hardcode English
`components/poll-voters.ts:1-92` vs `lib/polls.ts:582-935`;
`poll-composer.tsx:106-126,164-263,304-326`; `poll-votes-sheet.tsx:56`.
**Repro:** Card/votes-sheet import the component copy; `pollVotersByOption(poll,
{u1:"Ada"})` ignores map/record/array directories (only `directory?.nameFor`, no
try/catch). Czech UI shows English “Write a question.” / “Add at least 2 options.”;
removing option 0 after duplicate error leaves error attached to shifted option;
native WhatsApp still shows expiry; votes sheet title uses `poll.options` instead of
`poll.votesTitle`. **Fix:** single implementation from `lib/polls`, map validation to
`poll.error*` i18n keys, reindex errors on add/remove, hide native expiry, use
`poll.votesTitle`. **Introduced:** `6b2484d1` component copy; `85f4baba` duplicate;
keys `294761a0`.
### 8. New poll helpers unwired; `poll.updated` replaces partial state
`workspace.tsx:2770-2781`, `message-item.tsx:759-772`, `poll-card.tsx:90-100,405-431`,
`lib/api.ts:1208-1233`; unused `mergePollUpdate`/`pollTally`/`canClosePoll`
(`lib/polls.ts:276-465,1258-1266`). **Repro:** `poll.updated` with `{message_id,poll}`
calls `applyPoll` replacing totals/voters and losing `counts_partial`/partial state;
API poll responses only check `Array.isArray(options)` vs `normalizePoll`; outgoing
native polls show Close (`canClose={outgoing}`) because `canClosePoll` is unused;
partial native poll with zero totals renders `0`/“0 votes” instead of tally/label.
**Fix:** use `normalizePoll`, `mergePollUpdate`, `canClosePoll`, `pollTally`/
`pollCountLabel`/`pollFooter`. **Introduced:** helpers `85f4baba`; wiring pre-existing.
### 9. `voterNamesForOption` is order-dependent for mixed id/name voters
`lib/polls.ts:822-849`. **Repro:** `[{option_id:"a",voter_id:"u1",voter_name:"Ada"},
{option_id:"a",voter_id:"",voter_name:"Ada"}]` returns `["Ada"]`; reversed order
returns two names. Line 840 unconditionally adds to `seenNames`, contradicting ids-win
rule and dropping distinct name-only voters. **Fix:** only add to `seenNames` for
id-less voters; do not consult `seenNames` for id voters; add mixed-order test.
**Introduced:** `85f4baba`.
### 10. Link/URL safety gaps inconsistent with the new helpers
`lib/legal-markdown.ts:316-323`, `lib/format.ts:499-511`,
`lib/link-preview.ts:229-306,288-313`, `details-media.tsx:500-505`. **Repro:** markdown
`[x](//evil.com)` / `[x](/\evil.com)` passes `safeHref` and leaves the site; linkify
accepts credentialed `https://paypal.com@evil.com/login` while `resolveLinkTarget`
rejects it; `normalizeUrl("http://127.0.0.1:8080/")`, `isSafeHttpUrl` and
`sanitizeThumbnailUrl("http://169.254.169.254/...")` accept explicit private hosts
though bare localhost/IP are rejected (server guards SSRF, defense-in-depth);
`details-media` `window.open(item.url)` lacks an http(s) scheme check. **Fix:** reject
`//`, `/\`, control chars in `safeHref` and validate relative URLs with same-origin
`new URL`; reject credentials in linkify/`parseExplicitUrl` and reuse
`resolveLinkTarget`; apply private-host checks to explicit URLs; guard `window.open`.
**Introduced:** `fecc54e0` legal; `d33444e1` linkify; `34ea1b90` helpers; `2b1ef3a7`
details media.
### 11. Outbox bodies/media persist in plaintext even for encrypted vault accounts
`lib/outbox-store.ts:8-20,97-115,239-241,280-300`. **Repro:** on an encrypted account,
queue an offline text+photo: `localStorage["ppipac.outbox.v1.<userId>"]` contains JSON
text/reply/mentions and IndexedDB `ppipac-outbox/media` stores the original Blob
unencrypted. Vault lock only pauses the queue and does not seal/remove bytes.
**Fix:** encrypt queued bodies with the DEK (or document accepted limitation in security
docs); consider clearing/encrypting media on lock. Shared-design issue (mobile/desktop
outbox also plaintext), not web-only. **Introduced:** `607d7150`.
### 12. Unlock page hardcodes English even though keys exist
`app/unlock/page.tsx:22-37,154,200,210,256`. **Repro:** switch to Czech, lock encrypted
vault: “Enter vault PIN”, offline notice and lock hint stay English. Comment says keys
missing, but `auth.enterPassword`, `auth.enterVaultPin`, `auth.lockHint`,
`offline.unlockLocal` exist in `lib/i18n/locales/en.ts:1053-1062,1819` (+ other
locales); `UNLOCK_COPY.serverCheckPending` has no key. **Fix:** remove `UNLOCK_COPY`,
use `t(...)` keys (add missing `auth.serverCheckPending` ×19 locales). **Introduced:**
`4d81c1fe`; keys `294761a0`.
### 13. Scheduled messages silently drop mentions
`composer.tsx:635-636`, `workspace.tsx:1819-1822`, `lib/api.ts:1403-1412`, server
`scheduler.rs:422,440`. **Repro:** in a WhatsApp group use message `@all`/mention then
“Send later”. Composer/workspace pass `mentions`/`mention_all`, but API type omits them
and server scheduler builds `mentions: Vec::new(), mention_all: false`, so mentions
are lost. **Fix:** add fields to contract/API and persist through scheduler (or hide
mentions for scheduled sends with copy); add scheduler test. **Introduced:** mentions
`7570c3cd`; schedule pre-existing `00258c9f`.
### 14. `chatCacheLock` dead; multi-tab cache writes last-writer-wins
`lib/outbox-lock.ts:82-84,243`, `workspace.tsx:409-452`. **Repro:** two tabs of same
user open different chats; each writes its own pruned whole-user snapshot via
`saveChatCache` without merging or taking `chatCacheLock`, so the second overwrites the
first tab’s newly cached chat/messages despite lock comment “serializes cache
writes/merges across tabs”. **Fix:** wrap writes in `chatCacheLock.run(uid, ...)`,
re-read/merge under lock, or delete dead lock and document behavior. **Introduced:**
`4d81c1fe` lock; wiring `76a3e95b`.
### 15. Raw exception text rendered in several surfaces
`conversation.tsx:448,716`, `message-item.tsx:322,340,366,378,859,1039`,
`details-drawer.tsx:130,351,376,391,431,449`, `details-media.tsx:62`. **Repro:**
server/cause returns `TypeError: Failed to fetch` or raw 500 detail; pin/delete/reveal/
remind/poll/thread errors display `cause.message` verbatim, unbounded and unlocalized
(React escapes, no XSS). **Fix:** map `ApiError` kinds/statuses to localized copy and
generic fallback; never render `cause.message` raw. **Introduced:** mostly pre-existing
(`1b8a193d`, `78c9b4ae`); restyle moved/duplicated into new surfaces (`3c355574`).
### 16. Media helper duplication/dead code; tests cover unused helpers
`media-view.tsx:626-631` vs `media-lightbox.tsx:158-168`; duplicate error copy
`media-helpers.ts:98-146` vs `lib/media.ts:371-411`; unused `components/media-album.tsx`,
`lib/media-layout.ts` `mediaBoxWidth`/`fitStickerBox`/`fileCardLayout`.
**Repro:** error kind `"photo"` renders “The photo could not be loaded.” vs
`mediaFallbackCopy("photo")` “…downloaded.”; document download in `media-view` uses a
detached `<a>` without append/`rel`, lightbox uses `triggerDownload`; `MediaAlbumGrid`
never imported; `MediaView` reimplements sticker sizing inline instead of tested
`fitStickerBox`. **Fix:** one `triggerDownload`, one media-error source, thin
re-export helpers, wire or delete album/layout helpers; add component smoke tests.
**Introduced:** `a2c721b8`; `9c58a2cc`.
## Tests / coverage notes
- `lib/polls.test.ts` tests `lib/polls`, but the card uses duplicated
  `components/poll-voters.ts`; no test covers toggling/retracting a settled ballot or
  `poll.updated` partial merge.
- No component tests for view-once kept/consumed states, link-preview privacy gating,
  unlock lockout copy, or nested modal inert cleanup.
- `media-layout.test.ts`/`media.test.ts` test helpers that some UI paths duplicate;
  add component smoke tests or delete unused helpers.
- Green `tsc` + 935 tests do not detect the wiring/behavior gaps above.
