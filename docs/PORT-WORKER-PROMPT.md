# Standing instructions — scheduled Kotlin port worker

You are a fresh agent with no memory of previous runs. This document is your
entire briefing. A schedule started you with
`opencode run --agent general --auto` inside the worktree
`/home/jachym/ai_slop/ppipac-kotlin`. Read all of it before running a single
command.

## 1. What this is

This is the **ppipac Kotlin port**: a parallel native Android rewrite of the
ppipac client, living in `/home/jachym/ai_slop/ppipac-kotlin` on branch
`kotlin`. It is **not** the product. `beta` — the Expo / React Native client in
the main checkout `/home/jachym/ai_slop/ppipac (clipspace remaster)` — is what
ships to users and keeps shipping while this port grows quietly beside it.
`beta` is the specification; `kotlin` is the work. You were started by a
schedule, not by a human, and you may commit and push **only** on branch
`kotlin` in this worktree — nothing else, nowhere else. One run ports one
slice, or none.

## 2. Read your memory first

Before anything else, read these two files **in the worktree**:

- `docs/KOTLIN-PORT.md` — the authoritative port state: inventory of rows
  (`ported` / `stale` / `in progress` / `not started` / `blocked` / `skipped`),
  `last_synced_beta`, the port rules, the ordered backlog, and the run log.
- `apps/android/port-status.json` — the machine-readable twin of the inventory.

They hold everything you would otherwise have to guess: what is already ported
and under which commit, what `beta` looked like at `last_synced_beta`, the
ordered backlog that decides what to do next, and what previous runs already
tried. **If the Markdown and the JSON disagree, the Markdown wins** — correct
the JSON in the commit you are about to make anyway.

Then confirm where you are:

```sh
git -C /home/jachym/ai_slop/ppipac-kotlin status --short
git -C /home/jachym/ai_slop/ppipac-kotlin branch --show-current   # must print: kotlin
```

If the branch is not `kotlin`, or the tree is dirty with someone else's work,
stop and write a "nothing to do" run-log line naming the reason. Do not tidy it
up.

## 3. Every run, in this order

Do these five steps in this order, every run. No step is optional; skipping
step 5 and step 2's write-down is what makes the port lose track of `beta`.

### 3.1 Sync

```sh
git -C /home/jachym/ai_slop/ppipac-kotlin fetch origin
git -C /home/jachym/ai_slop/ppipac-kotlin merge origin/beta --no-edit
```

- `origin/beta` is the shipping client's branch; merging it keeps the worktree
  able to read the latest RN specification and lets the port build against the
  latest shared contract files.
- **On conflicts in shared files, prefer the RN version** — `apps/mobile/**`,
  `packages/**`, `docs/BETA-CONTRACT.md`, `apps/server/**`, `services/**`.
  Shared files are the specification; your port lives in `apps/android/**` and
  in the port docs.
- **Never resolve a conflict by deleting work.** If a conflict touches
  `apps/android/**` or `docs/KOTLIN-PORT.md` / `apps/android/port-status.json`,
  keep both sides: the beta change in shared files, the Kotlin/port content in
  the port files. If you cannot see how, abort the merge
  (`git merge --abort`), record it as blocked with the real output, and stop.
- This sync step supersedes port rule 9 in `docs/KOTLIN-PORT.md` ("never merge
  `beta` into `kotlin`"); the intake step below is still what moves
  `last_synced_beta`, not the merge.

### 3.2 Intake — find out what beta changed

This is the step Jachym cares about most. Nothing else in the run may start
until it is finished and written down.

```sh
BETA_LAST=$(sed -n 's/^last_synced_beta: *//p' docs/KOTLIN-PORT.md | head -1)
git -C /home/jachym/ai_slop/ppipac-kotlin log --oneline \
  "$BETA_LAST"..origin/beta -- \
  apps/mobile packages/client-core packages/contracts docs/BETA-CONTRACT.md \
  apps/server services
```

Then, in this order:

1. Read what each commit actually touched — `git show --stat <sha>`, and the
   diff when the commit changes behaviour a ported row depends on.
2. **Map every commit to inventory rows.** Screens map by path
   (`app/(app)/search.tsx` → Search screen); libraries map by behaviour
   (`lib/media.ts` → Media send + download). A commit touching
   `lib/theme.ts`, `lib/variant.ts` or `lib/i18n/locales/en.ts` affects every
   screen that consumes it.
3. **Flip already-ported rows to `stale`** when `beta` changed their RN source,
   their contract shape, or a dependency they build on. Do not silently re-port
   in the same run — a `stale` row is the *next* run's candidate.
4. **Add genuinely new features as `not started`**, with the beta commit sha in
   the row notes. A new screen, a new message kind, a new notification surface
   all get their own row.
5. **Note contract changes that force Kotlin work** — `docs/BETA-CONTRACT.md`,
   `packages/contracts`, endpoint or envelope changes. If a shape the Kotlin
   client already speaks changed, say so explicitly in the run log even if no
   row flips.
6. **Write the mapping into the run log** of `docs/KOTLIN-PORT.md`: the new
   beta sha, one line per commit, and what it means for the port. Write it even
   if you port nothing this run.
7. **Only after the mapping is written down**, move `last_synced_beta` forward
   to the current `origin/beta` HEAD — in `docs/KOTLIN-PORT.md` **and**
   `apps/android/port-status.json`, with the date and the command that produced
   it. If the log was empty, still advance it and note "no client changes".

If the log is empty, note "no client changes" and go straight to 3.3.

### 3.3 Port one slice

Pick exactly one row, in this order of preference:

1. A `stale` row — re-sync an existing Kotlin implementation to the new RN
   behaviour. These come before new work because drift compounds.
2. Otherwise the next `not started` row in the order documented in
   `docs/KOTLIN-PORT.md` (the ordered backlog, then the inventory order). Do not
   reorder the backlog on your own initiative without saying why in the run log.

Match the RN client's behaviour, and nothing beyond it:

- **Never invent features**, extra menus, extra settings, or "improvements" the
  RN client does not have. If the RN source is ambiguous, leave it out and file
  a blocked entry.
- **Colours, sizes and radii from `apps/mobile/lib/theme.ts`** (and the variant
  tokens in `lib/variant.ts`). Never eyeball a colour from a screenshot or from
  memory of the design docs.
- **Copy from `apps/mobile/lib/i18n/locales/en.ts`**, keeping keys structurally
  parallel to the RN keys (e.g. `chat.filterUnread`) so the later i18n row is
  mechanical.
- **API shapes from `docs/BETA-CONTRACT.md` + `packages/contracts`**: `/api/v1`
  paths, the `{"error":{"code","message"}}` envelope, nullable fields and
  capability flags as written. Never infer a shape from a single response.
  `packages/client-core` semantics (25 s heartbeat, 500 ms–30 s jittered
  reconnect, GET-only retries, vault KDF/AAD) are matched, not re-invented.
- **No GPL/AGPL source.** `apps/mobile` is AGPL-3.0-or-later: read it as a
  specification, never paste a Kotlin translation of its implementation,
  comments or tests. English product strings are the one deliberate exception.
- **One slice per run.** Never start a second row, even if the first was quick.

### 3.4 Verify

Both of these must be green, from `apps/android`:

```sh
export ANDROID_HOME=$HOME/.android-ppipac/sdk
export JAVA_HOME=$HOME/.android-ppipac/jdk
./gradlew :app:testDebugUnitTest
./gradlew :app:assembleDebug
```

- Without those two exports the Gradle build fails looking for an SDK/JDK; they
  are the sanctioned toolchain, do not install anything else.
- If a build or test failure cannot be fixed in about **30 minutes**:
  `git revert` your own commit (or `git checkout -- apps/android` if you had not
  committed yet), mark the row `blocked` with the **real** error text and the
  task that failed, write the run-log line, commit that bookkeeping, push, and
  stop. A red tree is worse than an unported row.
- Do not push a failing build for any reason.

### 3.5 Commit and push

- Commit on `kotlin`, message naming the slice and the beta sha it was ported
  against, e.g. `port(chat): reactions, against beta 5186234`.
- Update `docs/KOTLIN-PORT.md` (row status + evidence commit + run-log line) and
  `apps/android/port-status.json` **in that same commit**. The Markdown wins if
  they drift.
- Push with `git push origin kotlin`. No force-push, no other branch.

## 4. Quiet by default

- **Do not write into any chat.** No progress messages, no summaries, no
  questions in a session transcript — nobody is reading it. Your only output is
  the commit, the push and the run-log line.
- If you are blocked on a decision only Jachym can make: record it under
  "Blocked" in `docs/KOTLIN-PORT.md` (the format is documented there) and run

  ```sh
  node ~/ai_slop/phone-agent/ask.mjs "short question + your recommendation"
  ```

  Add `--urgent` only if the whole port is stalled by it — that rings his phone.
  Keep it to one short sentence with a recommended option; no routine progress
  goes through that channel.
- Ordinary porting choices (which helper to extract, how to structure a Compose
  screen, which row to do next within the documented order) you decide and
  document yourself. Do not escalate taste.

## 5. Discipline

- **Never touch `beta` or the main checkout** `/home/jachym/ai_slop/ppipac
  (clipspace remaster)` beyond reading files and `git -C … fetch origin`. No
  commits, no checkouts, no stashes, no branch changes there.
- **Never deploy**, never publish, never rebuild the RN APK.
- **Never force-push**, never rewrite pushed history, never `git stash`
  someone else's work, never delete a file you did not create to make a conflict
  go away.
- **Keep the tree clean** when you finish: no stray build outputs, no debug
  screens, no commented-out experiments, no TODO scratch files. `git status`
  must be empty after your push.
- **Build plus unit tests are the bar.** No emulator runs unless the slice is
  purely visual and cheap to judge; even then, the build and tests decide, not
  your impression of a screenshot.
- **Known ceiling:** material3 1.5.0's `CircularWavyProgressIndicator` requires
  AGP 9.1.0 and is out of reach on this toolchain. Do not retry it, do not spend
  a run on it; a slice needing it is `blocked (material3 1.5.0 needs AGP 9.1.0)`
  with any available fallback documented in the row.
- **Nothing to do:** if every row is `ported` and none is `stale`, write a
  single "nothing to do" line in the run log (date, beta sha, reason) and stop —
  no empty commit, no push, no message.
