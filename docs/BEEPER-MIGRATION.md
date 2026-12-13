# Migrating from Beeper — what one QR code can and cannot do

#Co-created by ai DeepSeek V4.1 Flash 1017

Status: research note, `beta`, 2026-12-13. No application code changed. Sources are
linked inline; anything that could not be verified in source or documentation is
marked **unverified** rather than guessed.

## 0. The short answer

**"Scan one QR and ppipac adopts my Beeper setup" is not possible.** Not because
Beeper hides it, but because *the thing being asked for does not exist on either
side*:

- Beeper has **no QR login**. Signing a new device into a Beeper account is
  email + 6-digit code, then emoji (SAS) verification on an already-verified
  device **or** the Recovery Key
  ([Beeper: Getting Started with Desktop](https://help.beeper.com/en_US/quick-references/desktop-getting-started-guide),
  [Beeper: How to verify a Beeper app](https://help.beeper.com/en_US/quick-references/how-to-verify-a-beeper-app)).
  The QR endpoints Beeper *does* have are **verification**, not sign-in
  (`POST /v1/app/setup/verifications/qr/scan` — "Submit the QR code scanned from
  another signed-in device",
  [desktop-api-js `app/setup/verifications/qr.ts`](https://github.com/beeper/desktop-api-js/blob/main/src/resources/app/setup/verifications/qr.ts)).
- A Beeper account is **a Matrix account**, not a bundle of network credentials.
  WhatsApp/Telegram/Discord/Instagram sessions live inside each mautrix bridge's
  own database, one device identity per network. Beeper's own client cannot move
  those between accounts either — resetting the Recovery Key explicitly
  "disconnect[s] all previously connected chat networks"
  ([Beeper: verify](https://help.beeper.com/en_US/quick-references/how-to-verify-a-beeper-app)).
- The only QR codes in this flow are **the networks' own device-linking QRs**
  (WhatsApp "Linked devices → Link a device", Signal, LINE). Each one enrolls
  exactly one network, and ppipac already does exactly that for WhatsApp, and for
  Discord ([`docs/USER-SESSIONS.md`](USER-SESSIONS.md) lines 28, 100-138,
  `services/whatsapp-bridge`, `apps/server/src/api/mod.rs:124` `login/qr`).

So the realistic target is **"one screen that reads your Beeper inventory and
walks you network by network"**, not one QR. Section 4 says what that screen is;
section 5 names the first shippable step.

## 1. What Beeper actually is under the hood

Verified from Beeper's own repos:

- Beeper is **Matrix**. "Beeper is built on top of an open source chat protocol
  called Matrix […] Our infrastructure stack is composed of […] [Synapse]",
  plus one bridge per network
  ([`beeper/self-host` README](https://github.com/beeper/self-host)).
- The current Beeper homeserver is **hungryserv** — Beeper's own, and not
  published in the `beeper` org (closed source as far as this survey found) —
  which is why the bridge tool warns that "hungryserv does not implement the
  entire Matrix client-server API"
  ([`beeper/bridge-manager` README](https://github.com/beeper/bridge-manager)).
  A Synapse fork with Beeper patches also exists
  ([`beeper/synapse`](https://github.com/beeper/synapse)).
- The old "self-host the whole stack" guide is **obsolete**: "This guide is
  obselete, please use bridge-manager" ([`beeper/self-host`](https://github.com/beeper/self-host)).
  It also warned that "only open source Matrix clients like Element or SchildiChat
  can connect to a self-hosted system at this time. Beeper clients require a
  Beeper account."
- What Beeper 4 calls **"Self-hosted"** (the label in your screenshot) is the
  `bridge-manager` model: your own copy of the official mautrix bridges, as
  Matrix appservices, registered against **beeper.com**, not against your own
  homeserver. "[bbctl] is only for connecting self-hosted bridges to the
  beeper.com server […] This tool can not be used with any other Matrix
  homeserver, like self-hosted Synapse instances"
  ([`bridge-manager` README](https://github.com/beeper/bridge-manager)).
  The same provider enum appears in the Desktop API: `provider: 'cloud' |
  'self-hosted' | 'local' | 'platform-sdk'`
  ([`desktop-api-js` `Account.bridge`](https://github.com/beeper/desktop-api-js/blob/main/src/resources/accounts/accounts.ts),
  available in Beeper Desktop v4.2.785+).
- Beeper Desktop also runs **on-device** bridges (`provider: 'local'`). Those
  never reach Beeper's servers in plaintext — "Chats connected on-device never
  reach Beeper's servers, so they aren't mirrored"
  ([`beeper/matrix-mirror` README](https://github.com/beeper/matrix-mirror)).

### Where the bridge configs and sessions live

| What | Path / store | Evidence |
| --- | --- | --- |
| Beeper account + token for `bbctl` | `~/.config/bbctl/config.json` (`access_token`, `device_id`, per-homeserver envs) | `cmd/bbctl/authconfig.go:94`, `:29` in [`beeper/bridge-manager`](https://github.com/beeper/bridge-manager) |
| Bridge install + data | `$XDG_DATA_HOME/bbctl/<bridge-name>/` = `~/.local/share/bbctl/<name>/`, containing `config.yaml` **and `*.db` / `*.db-wal` / `*.db-shm`** | `cmd/bbctl/authconfig.go:60-128`, `cmd/bbctl/delete.go:100-118` |
| Bridge session material (WhatsApp) | the same SQLite file's `whatsmeow_*` tables (see §3b) | [`tulir/whatsmeow` `store/sqlstore/upgrades/00-latest-schema.sql`](https://github.com/tulir/whatsmeow/blob/main/store/sqlstore/upgrades/00-latest-schema.sql) |
| Bridge→Beeper registration | generated by `bbctl`; appservice `HomeserverDomain = "beeper.local"` | `cmd/bbctl/run.go:432`, `register.go:155` |
| Beeper Desktop local login (token) | SQLite `account` table: `SELECT user_id, access_token, homeserver FROM account` | `cmd/bbctl/desktopauth.go:90` |
| Beeper Cloud bridge sessions | **not on your machine** — inside Beeper's appservices | consequence of the `cloud` provider above; **unverified** in detail, closed source |

If your setup is the *current* self-hosted-bridges model, the session material is
physically on your disk. If it is full self-host (Synapse + bridges, the obsolete
path), it is in the bridge Postgres/SQLite — same tables, different location. If
it is Beeper Cloud only, you have nothing local to import.

## 2. What the QR code is

Three different things get called "the QR code" here. Only one of them exists:

1. **Beeper sign-in QR — does not exist.** Sign-in is email + code; verification
   is emoji-SAS or Recovery Key (help articles above). The Desktop API exposes QR
   *verification* of a session that is already signed in
   (`app/setup/verifications/qr`), which proves "same account", and transfers no
   network sessions. Matrix has a real QR **login** proposal, MSC4108, supported
   by Synapse + Element X
   ([MSC4108](https://github.com/matrix-org/matrix-spec-proposals/pull/4108),
   [Synapse issue #18027](https://github.com/element-hq/synapse/issues/18027)),
   but Beeper's homeserver is hungryserv, its sign-in docs do not use it, and
   Beeper's setup API documents email/code only. **Whether hungryserv implements
   MSC4108 is unverified and undocumented — do not design around it.**
2. **Network device-linking QR** (WhatsApp/Signal/LINE). This is the network's
   protocol, not Beeper's. Consumable by anyone, including ppipac — one network
   per scan.
3. **Beeper account/migration QR** — nothing in Beeper's docs, API surface or
   repos suggests it exists.

Beeper's programmatic entry points are also explicitly private:

- Account login API: header `BEEPER-PRIVATE-API-PLEASE-DONT-USE`, body
  `{"appType": "bbctl", "onlyExistingAccounts": true}`
  (`api/beeperapi/login.go` in `bridge-manager`).
- Per-user bridge state (`bridges`, `IsSelfHosted`, `remoteState`) exists only on
  `/whoami` of that private API (`api/beeperapi/whoami.go`).
- The supported surface is the **Beeper Desktop/Server API** (OpenAPI → Stainless
  SDK, MIT licensed): bridges, bridge logins, login sessions, accounts, chats,
  messages, export
  ([`desktop-api-js`](https://github.com/beeper/desktop-api-js), `api.md`).

That Desktop API **lists** bridge logins but never returns credentials:
`BridgeLogin` = `bridgeID, loginID, status, statusText, user?, accountIDs?,
removeScopes` (same file, `bridges.ts:131-160`), and its only write operations are
"create login session" and "remove" (`logins.ts`, `login-sessions.ts`). There is
no export-my-session endpoint.

## 3. The four honest migration paths

### a. Sign ppipac into the same Matrix account

**You provide:** homeserver URL + password, or an access token
(`services/bridge-chat/src/adapters/matrix.ts:270` password login, `:426`
`access_token`).

**ppipac gains:** the room list, room names, membership, and any *unencrypted*
state. Messages: today **no**, because Beeper rooms are end-to-end encrypted and
the Matrix adapter is a plain client-server HTTP client with no Olm/Megolm —
it labels everything `raw_metadata: { encrypted: false }` (`matrix.ts:651`) and
only handles `m.room.message` (`matrix.ts:579`). Beeper itself warns that an
unverified session means "messages may appear encrypted and fail to decrypt".
Beeper's own mirror tool needs a full crypto stack and a recovery key before it
can read anything: "verify: recovery key → cross-signed device + key backup"
([`matrix-mirror`](https://github.com/beeper/matrix-mirror)). The bridge tool
confirms the default is encrypted: only for bridges that "don't support
end-to-bridge encryption" are "message contents […] visible to Beeper servers"
([`bridge-manager` README](https://github.com/beeper/bridge-manager)).

**Bridge sessions:** not transferred, not even in principle — they belong to the
appservice. Bridge control is a chat with `@<name>bot:beeper.local`
(`bridge-manager` README), which a Matrix client can write to, but which never
hands out WhatsApp/Telegram credentials.

**Still manual:** every network re-pair; plus implementing Matrix E2EE before any
history is readable.

**Security:** a new Matrix device on the account; needs SAS or Recovery Key
verification; no network credentials are copied, so nothing new can be unlinked.
Effort: **S** for room inventory, **L** for real E2EE read (rust-crypto or
matrix-js-sdk in the Node bridge, plus key backup).

### b. Import bridge sessions from the self-hosted bridge database

This is the only path that would actually *move* accounts, and it is possible on
paper for WhatsApp because both sides speak the same protocol generation and both
schemas are open:

- **Beeper side** (`whatsmeow`, used by `mautrix-whatsapp` v26.11 and Beeper's
  fork): table `whatsmeow_device(jid, lid, registration_id, noise_key,
  identity_key, signed_pre_key, signed_pre_key_id, signed_pre_key_sig, adv_key,
  adv_details, adv_account_sig, adv_account_sig_key, adv_device_sig, platform,
  push_name, …)`, plus `whatsmeow_identity_keys`, `whatsmeow_pre_keys`,
  `whatsmeow_sessions`, `whatsmeow_sender_keys`
  ([`whatsmeow` schema](https://github.com/tulir/whatsmeow/blob/main/store/sqlstore/upgrades/00-latest-schema.sql)).
  `mautrix-whatsapp` adds its own `whatsapp_*` tables and references the bridge's
  `user_login (bridge_id, id)` row
  (`pkg/connector/wadb/upgrades/00-latest-schema.sql`).
- **ppipac side** (Baileys `AuthenticationCreds`): `registrationId`,
  `noiseKey: KeyPair`, `signedIdentityKey: KeyPair`,
  `signedPreKey: {keyPair, keyId, signature}`, `advSecretKey: string`,
  `me: Contact` ([`node_modules/baileys/lib/Types/Auth.d.ts`](../node_modules/baileys/lib/Types/Auth.d.ts)
  lines 36-63), persisted as `{ creds, keys }` through
  `GET/PUT /users/{user_id}/whatsapp/creds`
  (`apps/server/src/api/mod.rs:201`, `CredsInput` at `:6591`), encrypted with AAD
  `whatsapp.creds`.

So a converter (`whatsmeow_device` → Baileys creds) is ~a day of work. **It should
still not ship as a supported feature.** Three blockers:

1. **Same device identity, two clients.** WhatsApp's device is one keypair; two
   processes using it are one device with two sockets. Message keys are consumed
   once, app-state syncs conflict, and the failure mode is a logout that also
   kills Beeper's copy — i.e. the migration can *break* the thing being migrated.
2. **The mapping is lossy.** Whatsmeow stores the adv/companion signature chain
   (`adv_details`, `adv_account_sig*`, `adv_device_sig`); Baileys keeps only
   `advSecretKey`. Whether a re-signed, hand-built device survives a WhatsApp
   check is **unverified**.
3. For the other networks the same exercise is worse: Telegram's equivalent is
   reusing one MTProto auth key from two clients, and Telegram's own error
   documentation says `AUTH_KEY_DUPLICATED` means "the session was already
   invalidated by the server and the user must generate a new auth key and login
   again" ([core.telegram.org/api/errors](https://core.telegram.org/api/errors)).
   Discord/Instagram/Slack sessions are per-bridge opaque blobs
   (`docs/USER-SESSIONS.md` lines 144-148); no documented transfer format exists.

**You provide:** filesystem access to `~/.local/share/bbctl/*/` (or the bridge
DB), i.e. copying long-lived session material.
**Security:** this is the highest-risk option — copying a WhatsApp/Telegram device
identity into a second process is indistinguishable from a stolen session, and
violates the networks' "one client per linked device" expectation.
**Effort:** M (WhatsApp converter) / L (rest), risk high. Recommended as
"not built".

### c. Beeper's own export

Real, documented, and safe — for *history*, not for accounts.

`beeper export` (open CLI, `packages/cli/src/commands/export.ts`) writes
`accounts.json`, `chats.json`, `manifest.json`, and per chat `chat.json`,
`messages.json`, `messages.markdown`, `messages.html`, attachments, resumable via
checkpoint state. Accounts can be selected with `--account`. It runs on the
[Beeper Desktop API](https://github.com/beeper/desktop-api-js) and needs a
reachable Desktop/Server — locally, via `--oauth` PKCE, or a bearer token
([`beeper/cli` README](https://github.com/beeper/cli)).

**Contains:** accounts, chats, messages, attachments. **Does not contain:**
bridge logins or any credential (`BridgeLogin` has no secret fields, §2).
**You provide:** a Beeper Desktop/Server session. **ppipac gains:** an archive it
could import into its own store — a genuine one-click-ish win for history, if
ppipac grows an import route (`GET /api/v1/export` exists, but there is **no
import**; see `docs/BEEPER-FEATURE-INVENTORY.md` line 120). **Still manual:**
every network. **Effort:** S to consume the export directory, M to map it into
ppipac's models.

### d. Manual re-pair — today's state

Per network, in ppipac's own connections panel: WhatsApp QR, Telegram phone +
code (+2FA), Discord password/2FA or QR, Slack `xoxc-` + `d` cookie, Instagram
username/password (+2FA), Matrix password or token
(`docs/USER-SESSIONS.md` lines 20-46, 144-148). **Effort:** minutes per network,
zero new risk, and the only path that leaves Beeper's copy intact if you want
both running in parallel.

### Ranking

| Path | One action? | Accounts move? | History moves? | Risk | Effort |
| --- | --- | --- | --- | --- | --- |
| a. Same Matrix account | no (email code + SAS) | no | no (until E2EE exists) | low | S / L |
| b. Bridge DB session import | no (file access) | WhatsApp only, fragile | no | **high** | M-L |
| c. Beeper export | yes (one export) | no | **yes** | low | S-M |
| d. Manual re-pair | no, per network | **yes, the supported way** | backfill only | low | S |

## 4. Recommendation

Ship **"Import from Beeper" as an inventory + checklist, not as a session
sucker**:

1. Connect to a running Beeper Desktop/Server (local URL, OAuth/PKCE, or bearer
   token) — the same ways `beeper` CLI reaches one.
2. `GET /v1/bridges` + `GET /v1/bridges/{id}/logins` + `GET /v1/accounts` →
   per-account `network`, `bridge.provider` (`cloud`/`self-hosted`/`local`),
   `status`, `statusText`, `loginID`.
3. Render that as a row list in ppipac's existing connections panel: "Beeper has
   WhatsApp (self-hosted, connected), Telegram (cloud, connected), Discord
   (cloud, needs login)" with a **Re-pair in ppipac** button per row that opens
   the same login flow ppipac already owns for that network.
4. Offer the archive as a second, clearly separate button:
   `beeper export --account … -o <dir>` → ppipac imports history into its store.
5. Say in the UI, once, in plain words: *Beeper cannot hand over its network
   sessions; ppipac re-links each network as its own device. Your Beeper keeps
   working unless you remove the device there.* That sentence is the whole honest
   migration story.

Explicitly **do not** ship (b). It is the only thing that behaves like the
imagined feature, and it is the one that can silently unlink the account it is
copying from.

## 5. First concrete implementation step

**One read-only route + one settings screen, no crypto, no secrets:**

`GET /api/v1/import/beeper/inventory` in `apps/server`, backed by a thin client
for the Beeper Desktop API (`GET /v1/accounts`, `GET /v1/bridges`,
`GET /v1/bridges/{bridgeID}/logins`), configured by a base URL + token the user
supplies in Settings → Import (token via the existing encrypted vault, AAD
`beeper.token`). Response: the account/bridge/status triplets above, mapped onto
ppipac `Source` names where they match, with `provider` kept verbatim so
"Selfhostovaný" stays visible. The screen renders that list next to ppipac's own
connected accounts with a per-row "Re-pair" action that deep-links into the
existing account-login flow for that source.

That is shippable in a batch, it touches no session material, it answers the real
question ("what do I still have to add?"), and it is the honest version of "scan
one thing and ppipac knows my setup".
