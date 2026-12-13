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
last_synced_beta: 22721851e3c54ee9a3791c45606f610875534da6
synced_at: 2026-12-13T23:02:01+01:00
branch_synced: origin/beta
```

Produced by, in the worktree:

```sh
git -C /home/jachym/ai_slop/ppipac-kotlin fetch origin
git -C /home/jachym/ai_slop/ppipac-kotlin rev-parse origin/beta
```

At the time of writing `origin/beta` was
`22721851e3c54ee9a3791c45606f610875534da6` — *feat: material 3 ring, fingertip
fab, pinned chat scroll, keyboard insets, offline entry*. Nothing is pending:
the port was seeded against this exact commit.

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
| 1 | Connect / login | `ported` · 873294a | `ConnectScreen.kt`, `Api.login()`; `GET /health`, `POST /auth/login`. |
| 2 | Unlock (vault) | `ported` · 873294a | `VaultCrypto.kt`, `POST /auth/unlock`; Argon2id → XChaCha20-Poly1305, tested against client-core vectors. |
| 3 | Register | `not started` | `app/(auth)/register.tsx`; server `/auth/register` flow not wired. |
| 4 | Inbox | `ported` · 873294a | `InboxScreen.kt`, `GET /bootstrap`; chat rows, unread badges, muted chip. Filters/accounts/search are separate rows. |
| 5 | Chat | `ported` · 873294a, 84066de | `ChatScreen.kt`; message pages, send, ticks, day separators, bottom-anchored reverse list, IME insets. |
| 6 | Chat details | `not started` | `components/details-sheet.tsx` (members, media, mute/pin/archive actions). |
| 7 | Message actions | `not started` | `components/message-actions-sheet.tsx`; long-press action surface absent. |
| 8 | Settings | `not started` | `app/(app)/settings.tsx`; account, preferences, language, notifications, danger zone, backup. |
| 9 | Accounts / add apps | `not started` | `app/(app)/accounts.tsx`, `components/add-apps.tsx`, `account-qr-sheet.tsx`; multi-source accounts and bridge pairing. |
| 10 | Search screen | `not started` | `app/(app)/search.tsx`; query UI and filters. |
| 11 | Reminders screen | `not started` | `app/(app)/reminders.tsx`. |
| 12 | Scheduled screen | `not started` | `app/(app)/scheduled.tsx`, `components/schedule-sheet.tsx`. |
| 13 | Saved screen | `not started` | `app/(app)/saved.tsx`; starred/saved messages. |
| 14 | Rules screen | `not started` | `app/(app)/rules.tsx`; rules engine UI. |
| 15 | Assistant / clip pal | `not started` | `app/(app)/assistant.tsx`, `lib/assistant.ts`; opens the reserved 1:1 room via `openAssistantChat()`. |

### Cross-cutting

| # | Feature | Status | Evidence / notes |
| --- | --- | --- | --- |
| 16 | Realtime socket | `ported` · 873294a | `Realtime.kt`: 25 s ping, `{"type","data"}` frames, jittered 500 ms–30 s backoff. Protocol only; events patch the open chat, no delta-sync merge. |
| 17 | Message cache + offline mode | `not started` | Spike deliberately has no local DB, no cache, no offline queue; every screen re-reads REST. `lib/message-cache.ts`, `lib/query.ts`. |
| 18 | Drafts | `not started` | Spike keeps composer text in memory only; `lib/local-prefs.ts` persists per-chat drafts. |
| 19 | Media: image/video/file send + download | `not started` | `lib/media.ts`, `components/media-picker.tsx`, `media-view.tsx`; upload/download plumbing absent. |
| 20 | Voice notes: record/encode/playback | `not started` | `components/composer.tsx` (expo-audio recorder), `voice-note.tsx`. |
| 21 | Polls (native + local) | `not started` | `components/poll-card.tsx`, `poll-composer.tsx`, `lib/poll-text.ts`; capability-gated. |
| 22 | Reactions | `not started` | `components/message-row.tsx`, `message-actions-sheet.tsx`; emoji reaction row absent. |
| 23 | Replies / threads | `not started` | `components/thread-sheet.tsx`; reply context and thread counts absent. |
| 24 | Message edit / delete | `not started` | Composer edit mode and deleted-message rendering; spike only renders `deleted` text if the server says so. |
| 25 | Forward | `not started` | Forward action in message actions. |
| 26 | Mark read | `ported` · 873294a | `POST /chats/:id/read` on chat open; clears local unread count. |
| 27 | Mute | `not started` | Inbox renders a muted chip but there is no mute/unmute action. |
| 28 | Pin / archive / star | `not started` | Chat prefs and filter actions (`lib/local-prefs.ts`, `lib/quick-pin.ts`). |
| 29 | Read receipts / ticks | `ported` · 873294a | `ChatScreen.kt` draws pending/sent/delivered/read ticks; read tint uses accent. |
| 30 | Day separators | `ported` · 873294a | `dayKey`/`dayLabel` rows between messages. |
| 31 | Unread badges | `ported` · 873294a | `InboxScreen.kt` badge, suppressed when muted. |
| 32 | Notifications (FCM) | `not started` | `lib/push.ts`, `components/push-bridge.tsx`; no FCM service, channel or deep-link handling. |
| 33 | OTA updater | `not started` | `lib/ota.ts`, `lib/ota-state.ts`, `update-gate.tsx`, `update-screen.tsx`; native version gate. |
| 34 | Appearance modes | `not started` | `lib/appearance.ts`, `appearance-picker.tsx`; spike is fixed to the dark ppipac palette. |
| 35 | i18n (10 locales) | `not started` | `lib/i18n`; Kotlin strings are English only (allowed until this row starts). |
| 36 | Deep links | `not started` | `app.json` scheme `ppipac`; `lib/push.ts` maps notification taps to chat ids. |
| 37 | Vault / encryption | `ported` · 873294a | Same Argon2id/XChaCha20-Poly1305 format as `client-core/src/vault.ts`; JVM test against client-core output. |
| 38 | Attachment thumbnails | `not started` | `expo-image` usage in message rows; no Coil/image loader in the spike. |
| 39 | Search indexing / jump-to-message | `not started` | Global message search, filters and scroll-to-id; separate from the Search screen row. |
| 40 | Scheduler + reminder delivery | `not started` | `lib/scheduling.ts`; presets, `send_at`, snooze, reminders. |
| 41 | Rules engine | `not started` | Server-driven rules; `app/(app)/rules.tsx`. |
| 42 | Typing indicator | `not started` | Inbound `typing` frames are rendered, but the spike never sends typing frames and has no timeout; not complete enough to call ported. |
| 43 | Source capability matrix / multi-source filters | `not started` | `lib/beta.ts` `SOURCE_IDS` and capabilities; the port assumes one WhatsApp-like source. |
| 44 | Auto-lock / quick unlock | `not started` | `lib/auto-lock.ts`, `lib/quick-unlock.ts`; biometric/PIN re-lock after background. |

### Backlog, ordered by what unblocks the most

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
9. **Never merge `beta` into `kotlin`.** Follow the intake procedure instead; the
   worker is the only one allowed to advance `last_synced_beta`.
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
  apps/mobile packages/client-core packages/contracts docs/BETA-CONTRACT.md apps/server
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
| — | — | — | — | — | — |

## Blocked

Empty. Entry format:

```text
- YYYY-MM-DD — <slice / inventory row> — <what is blocked> — <decision or access needed> — <fallback if unanswered>
```

Blockers that need Jáchym go to chat **and** `node ~/ai_slop/phone-agent/ask.mjs
"..." --urgent` (see `AGENTS.md`), not only into this table.
