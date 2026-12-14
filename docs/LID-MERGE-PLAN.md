# LID ↔ PN merge plan

**Status:** plan only. Nothing in `apps/server`, `apps/mobile`, `services/whatsapp-bridge`
or the database has been changed by this document.

**Problem.** WhatsApp is migrating 1:1 chats to LID addressing (a per-contact privacy
identifier, `<digits>@lid`) while we still store the phone JID
(`<digits>@s.whatsapp.net`). The bridge canonicalises *some* events
(`services/whatsapp-bridge/src/whatsapp/normalize.ts:616` `canonicalChatId`) but only
when the Baileys key carries `remoteJidAlt`. Anything that arrives without that twin —
history sync, our own outgoing stanzas, contacts — creates a second chat row for the
same person. `docs/BRIDGE-VERIFY-WHATSAPP.md:25` recorded the first sighting
(39 `@lid` chats, 8 pairs, one history split 272/44); the numbers below are the
current state and they grew.

**Reading the references.** Line numbers are from the working tree on 2026-12-14.
`services/whatsapp-bridge/src/whatsapp/{baileys,normalize}.ts` were being edited by
unrelated work while this was written, so a line number may drift; every claim also
names the symbol, and grep finds it. `apps/server/src` was not modified.

---

## 1. Evidence from the deployment

### 1.1 Snapshot

Live DB: `data/users/jachymsolta/messages.db` (WAL, written continuously — two
snapshots 6½ minutes apart differed by one chat and eight messages: 317 chats /
4 200 messages at 15:57:53 CET, 318 / 4 208 at 16:04:28 CET; the `-wal` was
4.2 MB while the copy ran).

The `sqlite3` CLI is **not installed** on this host; a plain `cp` of `messages.db`
alone silently drops the WAL. Take a hot copy with Python:

```sh
python3 - <<'PY'
import sqlite3
src = sqlite3.connect("data/users/jachymsolta/messages.db")
dst = sqlite3.connect("/tmp/opencode/lid-snapshot.db")
src.backup(dst)          # consistent, includes WAL
PY
```

Numbers below are from that copy (318 chats: 129 `@s.whatsapp.net`, 41 `@lid`,
138 groups, 6 broadcasts, 4 channels/local; 4 208 messages). Re-run the queries
in §1.5 to refresh them.

### 1.2 The duplicate pairs

Ten LID chats are a second row for a chat that already exists. Seven are provable by
identical title, two by shared WhatsApp message ids, one is the self-chat (`781835067549@lid`
holds our own LID; `420792266256` is our number, which the group JIDs
`420792266256-…@g.us` confirm).

| LID `remote_id` | LID title | LID msgs | PN `remote_id` | PN title | PN msgs | shared `remote_id`s | stranded | unread L/P | last msg L / P | evidence |
| --- | --- | ---: | --- | --- | ---: | ---: | ---: | --- | --- | --- |
| `247570538430587@lid` | Lucie Šoltová | 16 | `420774470878@s.whatsapp.net` | Lucie Šoltová | 2 | 1 | 15 | 0/0 | 12-13 11:29:50Z / same | same title |
| `28183659290703@lid` | Daniel Černý | 44 | `420735232768@s.whatsapp.net` | Daniel Černý | 437 | 36 | 8 | 0/0 | 12-11 14:14:30Z / 12-14 15:01:29Z | same title |
| `82536487207026@lid` | Damian Losos | 25 | `420732938001@s.whatsapp.net` | Damian Losos | 13 | 6 | 19 | 0/0 | 12-11 16:15:25Z / 16:10:25Z | same title |
| `60730988560527@lid` | Veru Chyleova | 5 | `420777604766@s.whatsapp.net` | Veru Chyleova | 12 | 1 | 4 | 0/0 | 12-11 09:39:35Z / same | same title |
| `125413296730353@lid` | Jakub Sixta | 1 | `420602051566@s.whatsapp.net` | Jakub Sixta | 2 | 1 | 0 | 0/0 | 12-12 14:05:47Z / 14:05:41Z | same title |
| `171794598252683@lid` | Kuba Šolta | 1 | `420603808310@s.whatsapp.net` | Kuba Šolta | 15 | 1 | 0 | 0/0 | 12-13 19:55:38Z / same | same title |
| `88076978274335@lid` | Ondřej Turan | 1 | `420730147739@s.whatsapp.net` | Ondřej Turan | 15 | 1 | 0 | 0/0 | 12-13 20:14:00Z / 20:13:59Z | same title |
| `193368118288582@lid` | Ondra | 10 | `420731686411@s.whatsapp.net` | Ondra Hájek | 15 | 10 | 0 | 0/0 | 12-13 19:53:15Z / same | 10 shared ids |
| `193479770689581@lid` | +193479770689581 | 8 | `420770647411@s.whatsapp.net` | nevi | 2 | 1 | 7 | 0/0 | 12-12 11:58:55Z / 11:58:56Z | 1 shared id |
| `781835067549@lid` | +781835067549 | 1 | `420792266256@s.whatsapp.net` | @jachymsolta | 14 | 0 | 1 | 0/0 | 12-14 14:53:35Z / 09:34:34Z | self-chat |

`remote_id` in `messages` is the WhatsApp message id (`3EB0…`, `AC…`), and
`messages` has `UNIQUE(chat_id, remote_id)` (`apps/server/src/storage/mod.rs:189`).
"Shared ids" therefore means the **same WhatsApp message was stored twice**, once
under each chat.

**Totals for these ten pairs:** 112 messages on the LID side, 58 of them already
present under the canonical chat (duplicate rows), **54 stranded** (only under the
LID). All ten pairs currently have `unread_count = 0`, `archived = 0`, `muted = 0`,
`pinned = 0`, `avatar_url = NULL` on **both** sides — there is no flag conflict to
resolve in this snapshot, but the rules in §4 still have to be defined.

Beyond the pairs: 9 LID chats with messages have **no** PN chat at all
(`166279759564999@lid` `+420∙∙∙∙∙∙∙49`, `133616499732656@lid`, `144787692863636@lid`,
`15375999738110@lid`, `232615546228920@lid`, `188789783838882@lid`,
`110685954510849@lid`, `168796677529616@lid` "Iva Bernát Votavová",
`231799468875887@lid` "Petra B."), 11 messages between them. 22 more LID chats are
empty. Those 31 cannot be merged until a mapping is learned — see §3.

### 1.3 The rows really do diverge

Duplicates are not identical copies; the split lost state on one side:

* **status**: 46 duplicates have a different `status` between the two copies. All 36
  of Daniel Černý's shared messages are in that set, and there the values are `read`
  on one copy and `delivered` on the other, in both directions. A blind delete would
  roll ticks backwards.
* **reactions**: 4 duplicates carry a reaction the PN copy does not (7 LID-side
  messages carry one in total; the other 3 are stranded-only). Example:
  `82536487207026@lid` / `3A8221882D7E78669E47` has
  `[{"emoji":"❤️","sender_id":"9e539f65-…","timestamp":"2026-12-12T20:29:50.000Z"}]`,
  the PN copy has `[]`.
* **attachments**: 2 messages exist only on the LID side with a `media_id`; media
  rows have no `chat_id` column, so they travel with the message.

### 1.4 What the schema can and cannot merge

Everything a message owns is a column on `messages` (`storage/mod.rs:158-189`):
text, `reply_to`, `reactions` (JSON), `status` (receipts), `poll_json` (votes live
inside it), `starred`, `media_id`. There are **no** `reactions`, `receipts` or
`poll_votes` tables — the only other table with a `chat_id` is `chat_participants`
(`storage/mod.rs:201`), which groups use.

This user's vault is **encrypted**: `text_enc = 1` for 3 615 of 4 208 messages and
`poll_enc = 1` for all 8 polls. Field-level merging of `poll_json` therefore cannot be
done in raw SQL; it has to go through `UserStorage`, which holds the key.

### 1.5 Queries to re-derive the evidence

```sql
-- pair candidates: same direct-chat title, one @lid one PN
SELECT l.remote_id, l.title, p.remote_id, p.title
  FROM chats l JOIN chats p
    ON lower(trim(l.title)) = lower(trim(p.title))
   AND p.remote_id LIKE '%@s.whatsapp.net'
 WHERE l.remote_id LIKE '%@lid' AND l.title NOT LIKE '+%';

-- shared message ids / stranded count for one pair
SELECT (SELECT count(*) FROM messages ml JOIN messages mp
           ON mp.remote_id = ml.remote_id AND mp.chat_id = :pn
         WHERE ml.chat_id = :lid) AS shared,
       (SELECT count(*) FROM messages WHERE chat_id = :lid) -
       (SELECT count(*) FROM messages ml JOIN messages mp
           ON mp.remote_id = ml.remote_id AND mp.chat_id = :pn
         WHERE ml.chat_id = :lid) AS stranded;
```

---

## 2. The mapping source: Baileys 7.1.1

Version is pinned: `node_modules/baileys/package.json` → `"version": "7.1.1"`.

### 2.1 The store

`signalRepository.lidMapping` is public on the socket
(`node_modules/baileys/lib/Types/Signal.d.ts:83`, exposed as
`Sock.signalRepository: SignalRepositoryWithLIDStore` in
`lib/Socket/socket.d.ts:28`, same in `messages-send/recv`, `chats`, `groups`).
It is a `LIDMappingStore` with these methods (`lib/Signal/lid-mapping.d.ts`):

| Method | What it actually does |
| --- | --- |
| `getPNForLID(lid): Promise<string \| null>` | cache → `lid-mapping` key store, reading `<lidUser>_reverse` (`lid-mapping.js:221-269`). **No network fallback**: if the pair was never stored it logs `No reverse mapping found for LID user` and returns `null`. |
| `getLIDForPN(pn): Promise<string \| null>` | cache → store, and on a miss does a **USync round-trip** via `pnToLIDFunc` (`lid-mapping.js:157-195`). This is the only call that can discover a new mapping. |
| `storeLIDPNMappings(pairs: LIDMapping[])` | writes `{ pnUser: lidUser, "<lidUser>_reverse": pnUser }` into the `lid-mapping` key store and the cache (`lid-mapping.js:70-81`). |
| `getPNsForLIDs` / `getLIDsForPNs` | batch variants, deduped and coalesced. |

**Return shape matters.** `getPNForLID` returns the PN *with a device suffix*:
`${pnUser}:${lidDevice}@s.whatsapp.net` (`lid-mapping.js:229`), e.g.
`420792266256:0@s.whatsapp.net`. It must go through `normalizeUserJid`
(`normalize.ts:596`) before use.

**It does not accept hosted LIDs.** `getPNForLID` starts with
`if (!isLidUser(lid)) continue`, and `isLidUser = (jid) => jid?.endsWith('@lid')`
(`lib/WABinary/jid-utils.js:67`) — `@hosted.lid`/`@hosted` are separate domains
(`WAJIDDomains.HOSTED_LID = 129`, same file:12). Rewrite the server part to
`@lid` before calling.

Baileys already feeds the store itself: `lib/Utils/decode-wa-message.js:11-19`
stores `{ lid: senderAlt, pn: sender }` when a stanza carries both. That is how the
store can answer for the contacts that produced two rows here, even though our DB
only ever recorded the LID. It cannot be verified from the database — the store
lives encrypted in `data/users/jachymsolta/whatsapp/creds.enc` — so treat "mapping
known" as a runtime fact, not an assumption.

Our own identity is available without a lookup: `Sock.user` is a `Contact`
(`lib/Socket/socket.d.ts:29`), and `Contact` carries both `id` and `lid?`
(`lib/Types/Contact.d.ts:2-5`). So the self-chat (`781835067549@lid` ↔
`420792266256@s.whatsapp.net`) can always be canonicalised, and the bridge can seed
the store with `storeLIDPNMappings([{ lid: user.lid, pn: user.id }])` on connect.

### 2.2 The other sources on the wire

* `WAMessageKey.remoteJidAlt` / `participantAlt` — `lib/Types/Message.d.ts:20-28`.
  Already used by `canonicalChatId` (`normalize.ts:616`) and, for senders,
  `resolveMessageSender` (`normalize.ts:677`).
* `Contact.lid?` and `Contact.phoneNumber?` — `lib/Types/Contact.d.ts:1-7`:
  `id` is "either in lid or jid format (preferred)", `lid` is the LID form,
  `phoneNumber` the PN form.

### 2.3 What the bridge can use, and the null case

**Exact call:** `sock.signalRepository.lidMapping.getPNForLID(lidJid)` →
`normalizeUserJid(result)`; batch with `getPNsForLIDs` when mapping a whole
contacts/chats batch on connect. Prime the store from contacts with
`storeLIDPNMappings([{ lid: contact.lid, pn: contact.phoneNumber }])` whenever a
`contacts` event carries both fields. Use `getLIDForPN` only in the reverse
direction (matching an incoming PN key to an existing LID row) and never per
message — it can hit the network.

**When it returns `null`:** keep the LID chat. Emit the event exactly as today
(the `@lid` `remote_id`), let the server store it, and let §5.3 hide the duplicate
in the inbox. The one thing that must never happen is dropping the event — today
the only drop path is `if (chatId === "") continue` (`baileys.ts:1168`), and a LID
is never `""`.

### 2.4 Two bridge bugs found while reading

1. `contactEvent` (`services/whatsapp-bridge/src/whatsapp/extras.ts:30-51`) never
   looks at `contact.lid`: it stores `remote_id: id` and computes
   `phone_number` from `contact.phoneNumber` falling back to `toE164(id)`
   (`extras.ts:36-40`). For a LID contact that fallback is
   `phoneFromJid` (`normalize.ts:547-551`) applied to LID digits, so the contacts
   table is full of fictitious numbers: `28183659290703@lid` →
   `phone_number = '+28183659290703'`.
2. `canonicalChatId` only consults `remoteJidAlt`; nothing ever asks
   `lidMapping`. That asymmetry — same message, two events, one with an alt and
   one without — is exactly how the split happened.

---

## 3. Canonical identity rule

> For a 1:1 chat the canonical `remote_id` is the phone form
> `<digits>@s.whatsapp.net`, with any `:device` suffix removed
> (`normalizeUserJid`, `normalize.ts:596-603`). A `@lid` (or `@hosted.lid`) id is
> rewritten to that phone form **only** when a mapping is actually known —
> `sock.signalRepository.lidMapping.getPNForLID` returns one, or the key carries
> `remoteJidAlt` on an incoming message — and the `@lid` value is then kept as an
> alias so late traffic still finds the row. Without a mapping the `@lid` id stays
> the canonical id: two chat rows, never a dropped message. Groups are untouched:
> `remote_id` remains `<id>@g.us` and participant ids keep whatever form WhatsApp
> sent (`canonicalUserId` strips `:device` but never swaps a LID for a PN,
> `normalize.ts:628-630`). A contact that can never be mapped is stored as
> `<lid>@lid` in `contacts.remote_id` with **no** `phone_number` — never a
> synthesised `+<lid digits>` — and no alias row.

Consequences the implementer can apply blindly:

| Input | Stored `remote_id` |
| --- | --- |
| `420792266256:61@s.whatsapp.net` | `420792266256@s.whatsapp.net` |
| `125413296730353:61@lid` (no mapping) | `125413296730353@lid` |
| `125413296730353@lid` + mapping to `420602051566` | `420602051566@s.whatsapp.net` |
| `781835067549@lid` (our own LID) | own PN, resolved without a lookup from `Sock.user.lid` + `Sock.user.id` (`lib/Socket/socket.d.ts:29`) |
| `120363021246787608@g.us` | unchanged |
| group participant `125413296730353:61@lid` | unchanged (`125413296730353@lid`) |

---

## 4. Merge procedure

### 4.1 Backup first

Stop the server (it caches `Arc<UserStorage>` in `StorageManager`, `storage/mod.rs:599`)
or run the merge from inside it. Then:

```sh
python3 - <<'PY'
import sqlite3, time
src = sqlite3.connect("data/users/jachymsolta/messages.db")
dst = sqlite3.connect(f"data/users/jachymsolta/messages.db.bak-{int(time.time())}")
src.backup(dst)                       # includes WAL, safe while readers exist
PY
ls -l data/users/jachymsolta/messages.db.bak-*
```

`GET /api/v1/export` (`api/mod.rs:143`, `export_account` at `api/mod.rs:4294`)
also produces a full JSON export and is the fallback if the file-level copy is
blocked. It is an export, not a restore — there is no import endpoint — so it
does not replace the file copy.

### 4.2 New table (sketch, not a migration file)

```sql
CREATE TABLE IF NOT EXISTS chat_aliases (
    remote_id           TEXT NOT NULL,   -- the @lid form, exactly as stored
    canonical_remote_id TEXT NOT NULL,   -- the @s.whatsapp.net form
    source              TEXT NOT NULL DEFAULT 'whatsapp',
    account_id          TEXT,
    created_at          INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_aliases_account_remote
    ON chat_aliases(COALESCE(account_id, ''), remote_id);
```

The unique expression mirrors `idx_chats_account_remote`
(`storage/mod.rs:254-255`). No FK to `chats`: the alias points at a *JID*, so it
survives a later chat delete/recreate. Register it in `MESSAGES_SCHEMA`
(`storage/mod.rs:114`) — `CREATE TABLE IF NOT EXISTS` is the whole migration.

### 4.3 Algorithm (one transaction per pair)

Inputs: `alias_chat` (the `@lid` chat id), `canon_chat` (the PN chat id),
`alias_remote`, `canon_remote`, `now`. Preconditions: both chats exist, kinds are
`direct`, `alias_remote` ends `@lid`, `canon_remote` ends `@s.whatsapp.net`,
neither has been merged before (`SELECT 1 FROM chat_aliases WHERE remote_id = ?`
is empty).

1. **Merge mutable state of the duplicates that exist on both sides.** In Rust,
   through `UserStorage`, because `poll_json` may be ciphertext (§1.4). For each
   `remote_id` present in both chats:
   * `status`: furthest wins — `read > delivered > sent > pending > failed`.
   * `reactions`: union by `sender_id`, keeping the newer `timestamp` per sender.
     Reuse `normalize_reactions` (`storage/mod.rs:95`).
   * `poll_json`: decrypt both, union `votes` per `voter_id` (newer `at` wins),
     recompute totals, re-encrypt.
   * `starred`: OR. `deleted_at`/`edited_at`: keep the canonical value unless it is
     NULL and the alias copy has one.
   * Never touch `text`, `media_id`, `timestamp`, `direction`, `kind`.
   * `rule_runs` rows point at `messages.id` with `ON DELETE CASCADE`
     (`storage/mod.rs:230-238`). A rule that fired on the LID copy would lose its
     audit row when that copy is deleted; copy it first —
     `INSERT OR IGNORE INTO rule_runs (id, rule_id, message_id, matched, actions,
     error_code, at) SELECT :new_id, rule_id, :canon_message_id, matched, actions,
     error_code, at FROM rule_runs WHERE message_id = :alias_message_id`. There
     are 0 such rows in this deployment, so this is insurance, not work.
2. **Move every alias message that has no twin** — this is the step that must be
   exact, because it is the only place a message can be lost:

```sql
UPDATE messages
   SET chat_id = :canon_chat
 WHERE chat_id = :alias_chat
   AND NOT EXISTS (
        SELECT 1 FROM messages c
         WHERE c.chat_id = :canon_chat
           AND c.remote_id IS NOT NULL
           AND c.remote_id = messages.remote_id);
```

   Rows with `remote_id IS NULL` are moved: SQLite's `UNIQUE(chat_id, remote_id)`
   treats NULLs as distinct, so they cannot collide. Do not swap step 3 and step 2:
   `messages.chat_id` is `REFERENCES chats(id) ON DELETE CASCADE`
   (`storage/mod.rs:160`), so deleting the chat first would take its messages with
   it.

3. **Delete the leftovers** — after step 2 only duplicates remain:

```sql
DELETE FROM messages WHERE chat_id = :alias_chat;
```

   Guard before committing: `SELECT count(*) FROM messages WHERE chat_id =
   :alias_chat` must be `0`, and
   `SELECT count(*) FROM messages WHERE chat_id = :canon_chat` must equal
   `canon_before + stranded`. Roll back otherwise.

4. **Fold the chat row.** Booleans are true if either side is true; timestamp
   columns take the later non-NULL value (`MAX()` is NULL-propagating in SQLite,
   hence the `COALESCE`/`NULLIF`):

```sql
UPDATE chats SET
    unread_count = MIN(
        COALESCE(unread_count, 0) +
        COALESCE((SELECT unread_count FROM chats WHERE id = :alias_chat), 0),
        (SELECT COUNT(*) FROM messages
          WHERE chat_id = :canon_chat AND direction = 'incoming')),
    archived = MAX(archived, COALESCE((SELECT archived FROM chats WHERE id = :alias_chat), 0)),
    muted    = MAX(muted,    COALESCE((SELECT muted    FROM chats WHERE id = :alias_chat), 0)),
    pinned   = MAX(pinned,   COALESCE((SELECT pinned   FROM chats WHERE id = :alias_chat), 0)),
    muted_until   = NULLIF(MAX(COALESCE(muted_until, 0),
                          COALESCE((SELECT muted_until FROM chats WHERE id = :alias_chat), 0)), 0),
    snoozed_until = NULLIF(MAX(COALESCE(snoozed_until, 0),
                          COALESCE((SELECT snoozed_until FROM chats WHERE id = :alias_chat), 0)), 0),
    last_message_at = NULLIF(MAX(COALESCE(last_message_at, 0),
                            COALESCE((SELECT last_message_at FROM chats WHERE id = :alias_chat), 0)), 0),
    avatar_url = COALESCE(avatar_url, (SELECT avatar_url FROM chats WHERE id = :alias_chat)),
    draft      = COALESCE(draft, (SELECT draft FROM chats WHERE id = :alias_chat)),
    labels     = :labels_json,   -- set union, computed in Rust
    title      = :title,         -- see below
    updated_at = :now
WHERE id = :canon_chat;
```

   * **unread** — the sum, clamped to the number of incoming messages, because
     `increment_unread` bumps one per incoming message (`storage/mod.rs:943`) and
     `mark_read` zeroes it (`storage/mod.rs:959`). After dedupe the message sets
     are disjoint, so the sum is exact; the clamp only protects against a stale
     counter.
   * **title** — reuse `preserve_known_title` (`storage/mod.rs:65-90`): a real name
     always beats `phone_like` (digits, `+`, spaces, `-`, `(`, `)`, `.`). This is
     what turns `+193479770689581` + `nevi` into `nevi` and keeps
     `+420∙∙∙∙∙∙∙49` from winning.
   * **avatars** — `chats.avatar_url` is NULL on every row in the deployment.
     Nothing to move; the canonical row re-fetches the picture through
     `/chats/{id}/avatar` because the bridge answers for its `remote_id`
     (`api/mod.rs:4820-4864`). The deleted row's cached bytes under
     `data/users/<user>/avatars` become garbage; a `rm` of files keyed by the
     alias chat id is optional cleanup.

5. **Leave the redirect.**

```sql
INSERT INTO chat_aliases (remote_id, canonical_remote_id, source, account_id, created_at)
VALUES (:alias_remote, :canon_remote, 'whatsapp', :account_id, :now)
ON CONFLICT(COALESCE(account_id, ''), remote_id)
DO UPDATE SET canonical_remote_id = excluded.canonical_remote_id;

DELETE FROM chats WHERE id = :alias_chat;

COMMIT;
```

   The alias row is what keeps a late LID reply, receipt or reaction attached:
   `find_chat_scoped` (`api/mod.rs:5850`) and `upsert_chat_event`
   (`api/mod.rs:5888`) must resolve `remote_id` through `chat_aliases` before the
   lookup/upsert, and `handle_bridge_message` (`api/mod.rs:6399`) already funnels
   every message through `upsert_chat_event`. `resolve_message_for_event`
   (`api/mod.rs:5869`) already falls back to `find_message_by_remote_id_any_chat`
   (`storage/mod.rs:1342`), so reactions and receipts that name the old LID chat
   still find the merged message even without the alias.

   `ON CONFLICT(expr)` needs SQLite ≥ 3.24 and the expression index from §4.2.
   Safe equivalent if the implementation is not in Rust: `UPDATE chat_aliases SET
   canonical_remote_id = ? WHERE COALESCE(account_id, '') = COALESCE(?, '') AND
   remote_id = ?`, and `INSERT` only when that reported 0 rows.

### 4.4 Idempotency

Second run of the same pair: `SELECT ... FROM chats WHERE remote_id =
'alias_remote'` returns nothing → return `Ok(false)`, no writes. Every statement is
scoped by `chat_id = :alias_chat`, which no longer exists. The alias upsert is a
no-op update. Nothing in the procedure depends on message order, timestamps or the
number of runs.

### 4.5 Phase 0: the ten known pairs

Because the mappings for these ten are not in our `contacts` table (§1.5, §2.4),
the first run needs an explicit allow-list — the table in §1.2. Accept only pairs
that pass all of these, and abort the batch if one fails:

| Check | Expected |
| --- | --- |
| both chats exist, kinds `direct`, suffixes `@lid` / `@s.whatsapp.net` | 10/10 |
| stranded messages for the pair | equals the table (54 total) |
| shared message ids for the pair | equals the table (58 total) |
| rows after merge | 1 chat, `messages` count = `canon_before + stranded` |
| `chat_aliases` rows | 10 |

Do not generalise from titles in the merge itself — title matching is how the
evidence was collected, not a rule the code may apply. Everything discovered later
goes through `chat_aliases`.

### 4.6 Where the merge runs

Preferred: a `UserStorage::merge_lid_chat(...)` method invoked at user open
(`storage/mod.rs:670`) once aliases exist, so it is idempotent and self-healing.
It runs before the search index matters: `state.search` builds lazily from storage
(`search/mod.rs:609-641`) and lives in memory, but it stores `chat_id` and
`chat_title` per document (`search/mod.rs:40-53`), so if the merge ever runs while
the index is live, reindex every moved message via `index_message`
(`api/mod.rs:3924`) and mark the deleted duplicates with `search.set_deleted`
(`search/mod.rs:712`).

---

## 5. The ongoing fix

### 5.1 Canonicalisation belongs in the bridge — and only partly exists

It lives in `services/whatsapp-bridge/src/whatsapp/normalize.ts` today and must stay
there:

* The bridge is the only process that owns the socket, `signalRepository.lidMapping`,
  `key.remoteJidAlt` and `contact.lid`. The server sees a JSON event with no alt and
  no session.
* `chats.remote_id` is the routing key the server sends back to the bridge for
  send / edit / delete / read / typing (`api/mod.rs:1973-1990, 2086-2092,
  2141-2152, 2237-2250`). If the server rewrote it on its own, the bridge could
  disagree and the send would go to the wrong JID.

What to add:

1. Make `canonicalChatId` mapping-aware. Keep the pure function for tests, add an
   async wrapper used by `handleMessagesUpsert` (`baileys.ts:1160`),
   `handleHistory` (`baileys.ts:1830`), `buildMessageEvent` (`baileys.ts:1914`),
   `handleReceipts` (`baileys.ts:1556`), `handleReactions` (`baileys.ts:1537`),
   `handlePresence` (`baileys.ts:1623`) and `chatEventFromConversation`
   (`baileys.ts:2239`): after the existing alt logic, if the result still ends
   `@lid`, try `getPNForLID`; on `null` keep the LID. Special-case our own LID
   against `Sock.user.lid` → `Sock.user.id` (`lib/Socket/socket.d.ts:29`), which
   needs no lookup and covers the self-chat duplicate.
2. Map `@hosted.lid` → `@lid` before the call (§2.1) and treat both as direct
   (`chatKindFromJid` knows only `@lid`, `normalize.ts:576-581`).
3. Emit the alias on the wire so the server can persist it: add
   `lid_remote_id?: string` to `ChatEventData` / `MessageEventData.chat`
   (`services/whatsapp-bridge/src/types.ts:261-293`) whenever a LID was rewritten.
4. Fix `contactEvent`: when `contact.id` is a LID, resolve it through
   `getPNForLID`; emit `remote_id` = PN (if known), `phone_number` only from
   `contact.phoneNumber` (never `toE164(id)` for a LID), and keep the LID in
   `lid_remote_id`.
5. Prime the store with `storeLIDPNMappings` from `contacts` batches, and run a
   one-time sweep on connect: `getPNsForLIDs(all LID chat ids)`.

### 5.2 Server fallback (history that predates the fix)

`chat_aliases` is consulted in exactly two places, `find_chat_scoped`
(`api/mod.rs:5850`) and `upsert_chat_event` (`api/mod.rs:5888`). That is enough:
the second one is on the path of every inbound message (`api/mod.rs:6399`) and of
every chat event (`api/mod.rs:6187, 6311`), so a late LID reply lands in the merged
chat instead of recreating the LID row.

### 5.3 What the mobile can do before the merge runs

The API does **not** expose `remote_id`. `Chat`
(`packages/contracts/src/index.ts`, `interface Chat`) carries `id, title, kind,
avatar_url, last_message_at, unread_count, archived, muted, muted_until?, source,
account_id?, pinned?, labels?, draft?, snoozed_until?, last_message_preview`;
`BetaChat = Omit<Chat, "source"> & { source: ChatSource; account_id?: string |
null }` (`apps/mobile/lib/types.ts:162-165`), and the inbox works on
`ChatRow { chat: BetaChat; last_message: BetaMessage | null }`
(`types.ts:245-248`), fed by `normalizeChatRows(chats.chats)`
(`apps/mobile/app/(app)/index.tsx:437`) from `useCachedData<ChatRow[]>(
queryKeys.chats)` (`index.tsx:119`).

So a display-level collapse can only use what is in that payload:

* **Key on** `(chat.source, chat.account_id ?? "", chat.kind, chat.title.trim().toLowerCase())`
  for `chat.kind === "direct"`. Keep the row with the newest activity
  (`compareChatRows`, `apps/mobile/lib/message-cache.ts:60-66`), sum the hidden
  row's `unread_count` into the kept one so the badge does not lose a message, and
  hide the other **only in the list** — the hidden chat id must stay routable.
* **Do not key on `avatar_url`**: it is `NULL` on all 318 chat rows in this
  deployment, and the avatar is fetched per chat id from `/chats/{id}/avatar`
  (`apps/mobile/lib/api.ts:832`), so two rows can show the same picture with no
  shared field in the payload.
* **Coverage**: this collapses 7 of the 10 pairs (the same-title ones) and none of
  the three whose titles differ (`Ondra` / `Ondra Hájek`, `+193479770689581` /
  `nevi`, `+781835067549` / `@jachymsolta`) — those need the merge.
* Risk of the collapse: two different people with the same saved name merge into
  one row. Only do it for direct chats within the same account, and behind a flag
  that the merge itself makes unnecessary.

Implementation home: a pure `collapseDuplicateChats(rows: ChatRow[]): ChatRow[]` in
`apps/mobile/lib/message-cache.ts` (not in `components/`), applied in the inbox memo
at `index.tsx:274-285` after `compareChatRows`.

---

## 6. Risks and the check that proves each did not happen

| Risk | Check |
| --- | --- |
| **Message loss** — a stranded message deleted instead of moved | `SELECT count(*) FROM messages WHERE chat_id = :canon` must be `canon_before + stranded` (§4.5). Also `SELECT remote_id FROM messages WHERE chat_id = :alias` must return nothing. The `ON DELETE CASCADE` on `messages.chat_id` (`storage/mod.rs:160`) means the count assertion must fire inside the transaction before the `DELETE FROM chats`, not after it. |
| **Duplicate rows survive** — `UNIQUE(chat_id, remote_id)` violation aborts the move | The whole pair is one transaction; any `is_unique_violation` (`storage/mod.rs:3495`) aborts it, and dropping the transaction without a commit rolls the pair back. Verify with `SELECT chat_id, remote_id, count(*) FROM messages GROUP BY chat_id, remote_id HAVING count(*) > 1` → 0 rows. |
| **Receipt sent to a dead chat** — old LID chat id still used | After merge, `SELECT count(*) FROM chats WHERE remote_id = :alias_remote` = 0 while `chat_aliases` has the row. Then send a read receipt to the canonical chat and confirm the bridge logs no 404 (`event rejected by server; dropping`, `docs/BRIDGE-VERIFY-WHATSAPP.md:35`). |
| **WhatsApp reply re-creates the LID row** | With the server stopped, note `SELECT count(*) FROM chats`. Start it, have the contact send one message, wait for the sync: the count must be unchanged and the new row must have `chat_id = :canon`. Repeat with the alias row deleted by hand to prove the bridge path alone also canonicalises. |
| **Poll votes split** | Before/after `SUM(json_array_length(poll_json, '$.votes'))` for every poll message in the pair (decrypted view through `UserStorage`), or a test that merges two polls with disjoint voters and asserts the tally. |
| **Ticks move backwards** (46 duplicates differ today) | After the merge, no message may have `status` "less far" than either copy had: assert `status` rank per `remote_id` is `max(before_canon, before_alias)` (§1.3; all 36 of Daniel's shared ids are affected). |
| **Search returns the dead chat** | The index is `sqlite::memory:` (`search/mod.rs:162`), so it cannot be queried from the file and is rebuilt on the next start. Check through the API: search text that only exists on a stranded LID message and assert the returned chat id is the canonical one; if the merge ran while the server was live, reindex first (§4.6). |
| **Alias loops** — a LID mapped to another LID | `canonical_remote_id` must end `@s.whatsapp.net`; reject the row otherwise. `SELECT * FROM chat_aliases WHERE canonical_remote_id LIKE '%@lid'` → 0 rows. |
| **Unread inflated** | `unread_count <= COUNT(*) FROM messages WHERE chat_id = :canon AND direction = 'incoming'` for every merged chat. |

---

## 7. Tests to add

Bridge (`vitest`, `services/whatsapp-bridge/test/`, existing cases live in
`normalize.test.ts:213-264`):

1. `canonicalChatId` strips `:device` on both `@s.whatsapp.net` and `@lid`
   (exists; extend to `@hosted.lid` → `@lid`).
2. `@lid` without an alt stays `@lid` (exists, line 218) — this is the "no mapping"
   guard.
3. `@lid` with an alt becomes the PN (exists, line 213).
4. New async wrapper with a fake `getPNForLID` returning
   `420792266256:0@s.whatsapp.net` → `420792266256@s.whatsapp.net` (proves the
   device suffix is stripped).
5. Same wrapper with `getPNForLID` returning `null` → LID unchanged, event still
   emitted (no drop).
6. `@hosted.lid` is passed to `getPNForLID` as `@lid`, not raw.
7. Group participant `125413296730353:61@lid` stays `125413296730353@lid`
   (exists, line 231) and `canonicalUserId` is never used for chat ids.
8. `contactEvent`: LID contact with `phoneNumber` `+420…` → `remote_id` PN, LID in
   `lid_remote_id`; LID contact without `phoneNumber` → **no** `phone_number`
   (today it emits `+<lid digits>`).
9. Mock-socket test: a `messages.upsert` with `remoteJid: "781835067549@lid"`,
   `remoteJidAlt` absent, mapping present → emitted `chat.remote_id` is the PN;
   with the store empty → emitted id is the LID.

Server (`cargo test`, `#[tokio::test]` in `apps/server/src/storage/mod.rs`,
helpers `plain_storage()` :3822, `make_chat` :3870, `new_message` :3885):

10. `merge_lid_chat` moves stranded messages, deletes duplicates by `remote_id`,
    leaves `canon_before + stranded` rows.
11. Idempotency: second call returns `Ok(false)`, message and chat counts unchanged,
    one `chat_aliases` row.
12. Unread rule: canon 2 + alias 3 with 4 incoming messages → 4 (clamped), not 5.
13. Flags: alias `archived=1`, canon `pinned=1`, canon `muted=0` + alias `muted=1`,
    different `muted_until` → all true, later `muted_until`.
14. Title: `+193479770689581` + `nevi` → `nevi` (uses `preserve_known_title`).
15. `remote_id IS NULL` messages are moved, not deleted, and do not trip the unique
    index.
16. Reactions/status/poll-vote union: two copies with different `status`, one
    reaction each, disjoint poll voters → furthest status, two reactions, both
    voters.
17. `upsert_chat_event` with an aliased LID `remote_id` returns the canonical chat
    and creates no new chat row (`api/mod.rs` test module).
18. After the merge, a late LID `reaction` / `receipt` event still resolves through
    `resolve_message_for_event` (`api/mod.rs:5869`) and updates the canonical
    message.
19. `GET /chats` returns one row for the pair.

Mobile (`vitest`, `apps/mobile/lib/*.test.ts`):

20. `collapseDuplicateChats` collapses two same-title direct rows into one, keeps
    the newer, sums `unread_count`.
21. It does not collapse groups, different accounts, or different titles
    (`Ondra` / `Ondra Hájek` must stay two rows).
22. It leaves the hidden row in the cache so `router.push("/chat/{id}")` still
    resolves.
