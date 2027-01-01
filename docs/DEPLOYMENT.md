# Deploying ppipac

*Co-created by ai DeepSeek V4.1 Flash 1017*

This is the production checklist. For a five-minute local run, use
`scripts/dev.sh` and the “Development” section of the README instead; nothing
on this page assumes Node or Cargo is installed on the machine that users talk
to, except when you build there.

## Target topology

```
Internet ──TLS──> reverse proxy (Caddy/nginx) ──> web (Next.js)  :18092
                                      └──/api/*──> server (Rust) :18090
                                                     ├── bridges (loopback only)
                                                     └── SQLite + media on disk
```

- One public hostname, one TLS certificate. The proxy terminates TLS; the
  Rust server and the Next.js web only listen on loopback.
- `/api/*` and `/api/v1/ws` go to the server; everything else goes to the web.
- `/internal/*` must return 404 from the internet — bridges reach it directly
  on loopback with their scoped tokens.
- `/downloads/*` may be served by the server (`DOWNLOAD_DIR`) or the proxy;
  keep `<public origin>/downloads/latest.json` and the APK on the same
  origin so the Android self-updater works.

A complete Caddy block lives in `deploy/Caddyfile.example`; the host used for
the public beta is `deploy/Caddyfile` in the deployment notes.

## 1. Host prerequisites

- Linux with a public IPv6 address (or a public IPv4 / tunnel; see below).
- A DNS record for the instance hostname pointing at the host.
- Ports 80 and 443 reachable for ACME and HTTPS.
- ~1 GB RAM for the server, web and bridges; disk for SQLite and media.
- Rust 1.100+ and Node 22+ **only if you build on the host**. You can build
  elsewhere and copy the binaries and `.next` output.

## 2. Configuration

Copy `deploy/.env.example` to `deploy/.env` (mode `0600`) and set at least:

| Variable | Meaning |
| --- | --- |
| `PUBLIC_URL` | `https://chat.example.com` — what people and clients use |
| `INTERNAL_URL` | `http://127.0.0.1:18090` — bridges only; never proxied |
| `BRIDGE_TOKEN` | WhatsApp bridge token; generate a random value |
| `BRIDGE_TOKEN_CHAT` | Telegram/Discord/Slack/Matrix token; must differ |
| `BRIDGE_TOKEN_META` | Instagram/Facebook token; must differ |
| `BIND_ADDR` | `127.0.0.1` behind a proxy |
| `DOWNLOAD_DIR` | where `latest.json` and the APK are served from |
| `NTFY_URL` / `NTFY_TOPIC` | optional push relay; leave both unset to disable |
| `DOWNLOAD_HISTORY_MEDIA` | `1` archives images/videos/documents from history sync; `0` stores empty bubbles with no file |
| `MEDIA_BACKFILL_ON_START` | `1` runs one bounded backfill at connect; the same pass is `POST /sessions/<user>/media/backfill` |
| `POLL_STATE_DIR` | directory for encrypted per-user poll-state sidecars; default `.run` for `run.sh`/systemd, while Compose mounts `ppipac-bridge-state` at `/app/.run` |
| `PPIPAC_STT_PROVIDER` | optional voice-note transcription (`whisper\|gemini\|google\|mock\|none`); auto picks whisper→gemini→google→disabled; see §12 |

A real account should keep `DOWNLOAD_HISTORY_MEDIA=1`. When it is `0` the
bridge logs a warning at startup and counts every skipped file, and repeated
`Failed to fetch stream` warnings mean a media URL expired; the bridge now asks
the phone to re-upload instead of dropping the file.

To repair messages that already lost their file (for example from an earlier
deploy), start a bounded pass against the running bridge; it is throttled,
requires a connected session and resumes where it stopped:

```sh
curl -fsS -X POST -H "x-bridge-token: $BRIDGE_TOKEN" \
  -H 'content-type: application/json' -d '{"limit":20}' \
  "http://127.0.0.1:$BRIDGE_PORT/sessions/<user_id>/media/backfill"
```

Do not reuse one token for every bridge: the server refuses to start if a
scoped token equals `BRIDGE_TOKEN`.

### Push without Google or Apple

ppipac can publish notifications itself instead of handing messages to FCM or
APNs. Run [ntfy](https://ntfy.sh) (or any UnifiedPush relay) and set:

```sh
NTFY_URL=https://ntfy.example.com
NTFY_TOPIC=ppipac-<random-suffix>
# NTFY_TOKEN=...          # only for a protected topic
```

Subscribe to that topic in the ntfy app on Android, desktop or the web. The
server sends one JSON notification per inbound bridge or lobby message, with a
200-character preview; `notifications.mode` turns it off (`none`) or limits it
to `@username` mentions. Both variables are required together — a half-set
pair refuses to start rather than silently doing nothing. iOS still needs
Apple's push service for background wake, so do not claim "no Apple" there.

### Android system notifications (FCM)

For notifications with the ppipac icon that arrive while the app is closed,
build the Android app with Firebase Cloud Messaging. This sends message
previews through Google:

1. Create a Firebase project and add an Android app with the package
   `dev.ppipac.mobile`.
2. Download `google-services.json` into `apps/mobile/`.
3. In Project settings → Service accounts, generate a private key and put the
   JSON at `deploy/firebase/service-account.json` (mode `0600`).
4. Set `FCM_SERVICE_ACCOUNT=./deploy/firebase/service-account.json` in
   `deploy/.env` and restart the server.
5. Rebuild the APK. The app asks for notification permission on the first
   unlock and registers its token automatically; `notifications.mode` still
   gates what is sent.

Tokens are stored in the global database, not inside the vault, so a
notification can be sent while the vault is locked. A bridge message that
arrives while locked waits in memory and is replayed into storage on the next
unlock; the phone is notified immediately, without a second banner after
unlocking. Edits, receipts and presence are still dropped while locked.

`FCM_SERVICE_ACCOUNT` is optional and independent of ntfy. Without it the
server logs `FCM disabled` and the app falls back to in-app updates only.

Set `MOCK_WHATSAPP=0` and `MOCK_BRIDGES=0` in production. `NEXT_PUBLIC_*`
values are baked into the web build, so rebuild the web after changing them.

## 3. Build and start

```sh
./deploy/run.sh          # builds and starts nohup processes
```

`deploy/run.sh` is a small restartable supervisor, not a service manager.
For a reboot-safe install use Docker Compose or a systemd unit:

- Compose: `docker compose --env-file deploy/.env up -d --build`.
- systemd: one unit per process (`ppipac-server`, `ppipac-web`,
  `ppipac-bridge-*`), `Restart=always`, `EnvironmentFile=deploy/.env`,
  `WorkingDirectory` set, and `After=network-online.target`.
- The production host uses the user unit `ppipac-stack.service` (with linger
  enabled). It is **enabled** (`~/.config/systemd/user/default.target.wants/`)
  since 2026-12-30 so reboots auto-start the stack; an outage ~11:36–12:46 CET
  that day happened because the unit was disabled and `ppipac-stack.service`
  did not start until run manually. Check `systemctl --user is-enabled
  ppipac-stack.service` after any unit-file change.
- WhatsApp Android companion env in `deploy/.env`: `WA_BROWSER=android`
  (alias `WA_PAIRED_AS`), `WA_ANDROID_VERSION=13`, optional `WA_DEVICE_NAME`
  (default `ppipac`; 1–32 chars `[A-Za-z0-9 ._-]`, invalid fails android
  startup; phone label `Android (<name>)`; `WA_BROWSER=web` ignores it).

Build the web with an empty `NEXT_PUBLIC_API_URL`. The client then calls
same-origin `/api/*`, so sign-in works on every hostname that serves the web.
Baking `PUBLIC_URL` in breaks every other hostname through CORS.

## 4. First run (do this immediately)

1. Open `https://<host>/setup` before announcing the instance.
2. Set the **public URL** to the real HTTPS origin, create the owner account,
   choose encrypted storage (the vault key is derived from the owner
   password), and optionally set `max_users` (default `0` = unlimited; a
   positive value caps accounts).
3. The setup endpoint is unauthenticated until the owner exists; do not leave
   a fresh instance exposed for long.
4. Sign in, unlock the vault, and confirm `/api/v1/health` reports the
   expected version.

## 5. Backups and retention

- Back up the SQLite database, the media directory and `deploy/.env`; treat
  the database as sensitive even when the vault is encrypted.
- Poll decryption secrets and ballots live in per-user sidecars under
  `POLL_STATE_DIR` (default `.run`, Compose volume `ppipac-bridge-state` at
  `/app/.run`). They are encrypted at rest with a key derived from the
  account's WhatsApp credentials and written `0600`; keep the directory
  writable and include it in backups. If it cannot be written the bridge logs a
  clear warning and keeps polls in memory only.
- A locked vault keeps message bodies encrypted; deleted messages and
  view-once media are retained for the owner until purged.
- Test a restore on a second host before you need it.

### Encrypted backup to Google Drive

Google Drive is the only backup destination. Google-side `messages.db.bak-*`
snapshots and the 7-day restore rollback copy were removed (`f62b30fa`); legacy
files still found in a user's data dir are moved to Drive (verified fresh
archive) or deleted through the forced web/mobile modal after unlock, and
server backups/restore only use transient staging.

Every user can link their own Google account in the settings. Set it up once
per server:

1. In the Google Cloud console create a project, enable the **Google Drive
   API**, and configure the OAuth consent screen with the scopes `openid`,
   `email` and `https://www.googleapis.com/auth/drive.file`. While the app is
   in "testing", add every user as a test user; Google then also ends each link
   after 7 days, so publish it for real use.
2. Create an OAuth client of the type **Web application** with the redirect URI
   `<PUBLIC_URL>/api/v1/backup/drive/callback`.
3. Put `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `BACKUP_TOKEN_KEY`
   (`openssl rand -base64 32`; encrypts the Google tokens in the database) into
   `deploy/.env`. Losing `BACKUP_TOKEN_KEY` only means linking again.
4. Optional: `DRIVE_MEDIA_BYTES_PER_SEC` limits the upload of files for the
   whole server (default `1000000`, `0` for no limit). `DRIVE_CACHE_MAX_BYTES`
   limits the space for files opened from Drive, see "Files only on Google
   Drive" (default `536870912`, `0` keeps none).

**Keep the OAuth client.** With the scope `drive.file` Google shows an app only
the files that the same OAuth project created. A new server can restore the
backups of an old one only when it uses the credentials of the same Google
Cloud project. Write them down somewhere else than on the server.

What Google gets, all of it encrypted before it leaves the server:

- An archive for every state worth keeping: messages, chats, contacts, rules
  and the credentials of linked networks. Its readable header has the username,
  the time, the key derivation settings and the key wrapped by the user's
  password or PIN, because a restore needs them. **So an archive is only as
  strong as that password or PIN**: whoever gets the file can guess offline. A
  short numeric PIN does not withstand that. The server never sees the PIN and
  cannot check it; clients can tell from `kdf.kek_source` whether a PIN is used
  and should ask for a longer one or the password.
- One file for every attachment, with a random-looking name and a padded size.
- Properties: the kind of file, a tag that is the same for all files of an
  account, checksums of the encrypted content. Names of new archives are
  random; those made before this version contain the username.

What never goes there: view-once media, disappearing messages and their files
(the rows stay in the archive without content), avatars, caches and everything
in the server's own database (accounts, preferences, scheduled messages,
reminders). Messages that a user or a sender deleted are kept in the archive as
long as ppipac keeps them; their files are deleted from Drive.

Which archives are kept: the newest ones up to the user's limit (default 10),
one for each of the last 7 days and one for each of the last 4 weeks that have
any. Archives with more than twice as many messages, or more than twice the
size, than the newest one are never deleted, and nothing is deleted for a day
after such a drop or after the message database was created anew. An attachment
is deleted from Drive only when its deletion was recorded, never because it is
missing on the server.

Limits to know about:

- The link is confirmed at Google by whoever opens the consent page; ppipac
  cannot tell whether that is the person who asked for it, because phones and
  the desktop app open it in another browser. Do not confirm a consent page
  that somebody sent you: your Drive would be linked to their account.
- Archives from before the owner tag are never pruned, and after unlinking once
  "delete everything" does not find them. Delete them on Drive by hand.
- Unlinking does not revoke the permission at Google; users can do so at
  <https://myaccount.google.com/permissions>. Deleting a ppipac account leaves
  its files on Drive, so use "delete everything" first.
- After linking another Google account, files deleted in ppipac while the first
  one is not linked stay on that Drive until it is linked again.
- A file is held in memory as a whole while it is uploaded. That is fine at the
  default size limit; think of it before raising `INTERNAL_MAX_UPLOAD_BYTES`.
- `server.db` and `messages.db` store size and SHA-256 of attachments in the
  clear. Whoever can read them can tell that a user has a file they know.

### Restoring from Google Drive

Users do this themselves in the app; `docs/API.md` describes the steps.

1. On the new server set the same `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`
   (or another client of the same Google Cloud project) as on the old one and
   add the new redirect URI in the Google console. `BACKUP_TOKEN_KEY` may
   differ.
2. Create an account with **the same username**, encrypted. Everything in a
   backup is bound to that name.
3. Link the Google account that has the backup, choose an archive, and enter
   the password or PIN that was in use when it was made.
4. Messages come first and all at once; files follow in the background, newest
   first, also across restarts. They wait while the vault is locked.
5. Link WhatsApp and the other networks again. Their sign-ins are in the
   archive but are not used: a session that runs on two servers breaks. Networks
   that are already linked on this server stay linked.

Not restored: sign-ins, preferences, scheduled messages, reminders, avatars, and
view-once and disappearing content. Chats of networks other than WhatsApp belong
to the account that was linked then; after linking again on a new server they
continue in a new chat next to the old one.

Room needed on the disk during a restore: the archive, the unpacked database
and, when an account with messages is replaced, that account as well. Everything
is under `DATA/restore/`, readable only by the server, and is removed after
success, failure, cancelling, and at the next start.

When a user replaces an account that has messages, the replaced data is kept
only in transient staging during the switch; there is no 7-day
`DATA/restore/<id>/previous/` retention any more (`f62b30fa`), so the replaced
account cannot be rolled back after the restore ends.

`DATA/restore/<id>/server-rows.json` has the scheduled messages and reminders
that were removed because the key changed (still encrypted with the old key).

While a restore runs, the backup of that account rests. Archives made before a
restore are not pruned for 30 days after it.

### Files only on Google Drive

A user can let the server drop attachments whose newest message is over 30 days
old and keep them only on their Drive. **Off by default; nobody but the user
turns it on.** From then on Drive is not a backup of these files but their only
place: when the user loses the Google account or deletes `ppipac-backups`, they
are gone. The app says so when a file is missing.

A file leaves the server only when all of this holds, checked right before:

- Drive has the copy, not in the bin, with the size and MD5 of what was sent;
- the local file still has the SHA-256 from the database;
- up to three random files of the round were downloaded, decrypted and compared.
  One bad copy stops everything until the user says to go on, and is logged;
- there is a message archive of the last 7 days, newer than the upload;
- nothing needs the file: no starred, pinned, unsent or scheduled message, no
  draft, sticker or avatar;
- Drive is connected, the vault unlocked, the backup not paused, and there is
  no restore, disconnecting or bringing back.

View-once and disappearing content is never on Drive, so it is never dropped.
Previews stay on the server. The table `drive_offloaded` in `server.db` says
which files are only on Drive; a row is written before the file goes and removed
after it is back and was read again. The copies in it are never deleted by any
cleaning up. When the content of a deleted message is kept, it is brought back
before its copy is deleted.

Opened files stay encrypted in `DATA/media-cache/` for a day after their last
use, all users together up to `DRIVE_CACHE_MAX_BYTES`. The directory may be
deleted at any time and need not be backed up. A file is held in memory as a
whole while it is fetched, at most three at once.

Bringing files back needs room for all of them plus 256 MiB; it waits when the
disk fills up. **Before moving to another server or dropping the Google project,
let users bring their files back**, or set up the same OAuth client there.

If `server.db` is lost or older than the files, the next look at Drive (at the
latest after a week, at once with `scan_needed = 1`) finds the copies of files
that are missing on the server and makes them readable again.

An older server version does not know the table. Bring all files back before
going back to one: otherwise they cannot be opened there, and that version
uploads again or deletes copies without regard to them.

## 6. Updates

- Server/web/desktop: build from the `beta` branch, run the full test matrix,
  deploy the server before the bridges (new server, then bridges).
- Android: bump `versionCode`, build with the same signing key, publish
  `ppipac-mobile-<version>.apk` plus `latest.json` and update
  `ppipac-mobile-latest.apk`. The app checks `<public origin>/downloads/latest.json`
  at launch and on foreground, verifies SHA-256, then opens the installer.
  Add `"required": false` to the manifest for cosmetic drops (icon, copy);
  omit it for anything older clients need to stay compatible with.
- JavaScript-only releases do not need an APK. The app talks the Expo Updates
  protocol to `<public origin>/api/v1/updates/manifest`; publish a bundle with
  `DOWNLOAD_DIR=<dir> node apps/mobile/scripts/publish-ota.mjs` (about 7 MB)
  and it downloads in the background, applying on the next launch. The
  `runtimeVersion` in `apps/mobile/app.json` ties a bundle to the APK that can
  run it: bump it together with `versionCode` whenever native code changes.
  Keep the previous runtime's directory for one release so a device that has
  not taken the new APK yet is not left without updates.
- Never point the manifest at another host; relative `apk_url` is resolved
  against the server that served the manifest.

## 7. Network notes

- The beta host has a public IPv6 address and **no usable IPv4** because the
  ISP uses CGNAT. Mobile networks that do not route IPv6 would otherwise be
  unable to reach it, so the public hostnames are proxied through a Cloudflare
  named tunnel.
- The tunnel terminates TLS at Cloudflare and speaks plain HTTP to a loopback
  Caddy listener. Keep that listener bound to `127.0.0.1` — it must never be
  reachable from the LAN or the internet:
  - `ppipac.solta.tech`, `pipac.solta.tech`, `clipspace.solta.tech` →
    `http://127.0.0.1:18099` (Caddy → server/web)
  - the Caddy site block is host-less and mirrors the public site without
    certificates, since Cloudflare is the TLS endpoint.
- Setting it up (one-off, needs an interactive login):
  ```sh
  cloudflared tunnel login          # browser: authorise, pick the zone
  cloudflared tunnel create ppipac  # writes <uuid>.json credentials
  cloudflared tunnel route dns --overwrite-dns ppipac ppipac.solta.tech
  ```
  Repeat `route dns` for every hostname, then run the connector with a config
  listing the hostnames and `service: http://127.0.0.1:18099`. The connector is
  a `cloudflare/cloudflared` container on `--network host` with
  `--restart unless-stopped`; the credentials and `config.yml` live outside the
  repository in a `0700` directory owned by the container's uid.
- Keep the DNS records **proxied** (orange cloud). Grey-clouded records would
  publish only the AAAA and reintroduce the IPv4 problem.
- Cloudflare will happily serve the origin over plain HTTP. The loopback site
  block redirects any request carrying `X-Forwarded-Proto: http` to HTTPS, so a
  password or token is never typed into a cleartext connection.
- Run `curl -4 https://<hostname>/api/v1/health` after any change. It must
  return `{"status":"ok"}`; a `520`/`521` means Cloudflare cannot reach the
  connector, and a `526` means the SSL mode expects an HTTPS origin.
- Plan DNS changes ahead: the record this replaced had a 4-hour TTL, so
  resolvers kept returning the old IPv6-only CNAME long after the switch and
  clients without IPv6 saw "DNS address could not be found". `app.solta.tech`
  exists as a fresh alias for exactly that window; drop it once the old TTLs
  have expired everywhere.
- Webhooks from the rules engine are restricted to public addresses by
  default; `WEBHOOK_ALLOW_PRIVATE=1` is a deliberate, risky opt-in.

## 8. Security checklist

- [ ] `deploy/.env` is `0600` and not in git.
- [ ] Distinct bridge tokens; `/internal/*` returns 404 through the proxy.
- [ ] HTTPS only; HSTS enabled at the proxy.
- [ ] `max_users` is `0` (unlimited) or matches your actual circle.
- [ ] Backups exist and were restored once in a test.
- [ ] The Android APK is signed with a real release keystore, not the debug
      key, before distributing it beyond testers.
- [ ] You have read `docs/legal/PRIVACY.md` and filled in the operator contact
      details for your instance.

## 9. Health and logs

- `GET /api/v1/health` → version and status; use it for uptime checks.
- Bridge `/health` endpoints are loopback-only.
- Logs go to stdout/journal; the server does not phone home and ships no
  telemetry.

### Health watchdog

`scripts/ppipac-watchdog.mjs` runs one check per invocation from the user timer
`ppipac-watchdog.timer` (first run 45 s after start, then every 30 s). Both units
live in `deploy/systemd/ppipac-watchdog.{service,timer}` and are symlinked into
`~/.config/systemd/user/`.

- **Stack liveness:** server `/api/v1/health`, WhatsApp bridge `/health`, chat
  bridge `/health`, Meta bridge `/health`, and web `GET /` (status < 500). Two
  consecutive failed cycles activate `stack-down`; while stack liveness is down,
  WhatsApp checks are skipped so alerts are not duplicated.
- **Watched accounts:** `jachymsolta` by default (`PPIPAC_WATCHDOG_USERS=u1,u2`
  overrides; UUIDs resolve by username from `data/server.db`, never hardcoded).
  The watchdog reads the live bridge session status and the DB
  `whatsapp_status` row (read-only via `python3`'s `sqlite3`):
  - `whatsapp-logged-out` (grace 0) — bridge or DB state `error`; re-pair in the app.
  - `whatsapp-pairing` (grace 5 min) — pairing not finished.
  - `whatsapp-disconnected` (grace 3 min) — live `disconnected`; usually a locked
    vault after a stack restart, so open the ppipac app to unlock. **Muted by
    default** (routine update/restart flap: tracked in state/log but no
    alert or recovery notice on any channel); set
    `PPIPAC_WATCHDOG_NOTIFY_WHATSAPP_DISCONNECTED=1` to re-enable.
  - `whatsapp-status-unknown` (grace 1 min) — bridge `/health` is up but the
    session status cannot be fetched (e.g. missing token, unresolved username,
    failed status call or unexpected bridge state).
- **Notifications:** every alert goes to ntfy (`NTFY_URL` + `NTFY_TOPIC`, optional
  `NTFY_TOKEN`) and mail via `msmtp -a bot` to `jachym@solta.tech`; when the
  server health is OK it also sends a ppipac inbox DM through
  `scripts/agent-notify.mjs --user jachymsolta` (skipped for a stack-down alert;
  `PPIPAC_WATCHDOG_INBOX_USER` overrides the DM target). Mail works when the
  sender is overridden explicitly:
  `msmtp -a bot --from=jachym@solta.tech jachym@solta.tech`; the earlier plain
  `-a bot` default From `bot.solta.tech` failed with
  `550 API key not authorized for bot.solta.tech`. Channels are independent.
  First observation after
  the grace alerts immediately, reminders repeat every 6 h
  (`PPIPAC_WATCHDOG_REMIND_SECONDS`), and clearing a condition sends one recovery
  notice (`✅ ppipac zase funguje`). Recovery is only asserted when the live
  status was actually fetched; a DB/status outage leaves conditions untouched
  instead of claiming a fix. Channel failures are reported per channel and never
  stop the other channels.
- **Files:** state `.run/ppipac-watchdog.json` (atomic writes; a failed write is
  fatal — non-zero exit + journald error — so dedup cannot silently break), log
  `.run/ppipac-watchdog.log` (one line per run, mode `0600`, rotated at ~512 KB /
  last 1000 lines), lock `.run/ppipac-watchdog.lock` (stale after 120 s). All are
  under the gitignored `.run/` directory.
- **Try it:**
  ```sh
  node scripts/ppipac-watchdog.mjs --dry-run                       # JSON, writes nothing
  PPIPAC_WATCHDOG_GRACE_SCALE=0 node scripts/ppipac-watchdog.mjs \
    --simulate whatsapp-disconnected --dry-run                     # forced condition
  node scripts/ppipac-watchdog.mjs --test-notify "ppipac watchdog test"
  node --test scripts/ppipac-watchdog.test.mjs                  # mute/alert tests
  journalctl --user -u ppipac-watchdog.service -n 20 --no-pager
  ```
  `--state PATH` / `--log PATH` (or `PPIPAC_WATCHDOG_STATE` /
  `PPIPAC_WATCHDOG_LOG`) isolate tests from the live files;
  `PPIPAC_WATCHDOG_GRACE_SECONDS=0` shortens all graces. `--simulate` without
  `--dry-run` refuses the default live state; pass a test `--state` path only if
  you really want a simulated alert sent.
- **Disable:** `systemctl --user disable --now ppipac-watchdog.timer`; re-enable
  with `systemctl --user enable --now ppipac-watchdog.timer` after
  `systemctl --user daemon-reload`.

## 10. Daily social-platforms update automation

An OpenCode automation keeps the bridge/source adapters fresh:

- **Automation:** `aut_2b9d9ba6b001LVhjMd3802ysUq` — "Daily social platforms
  update check (orchestrator)" — cron `0 5 * * *` in `Europe/Prague`, targeting
  orchestrator session `ses_d4626465effeTAy5cw6wOaJhJL`.
- **Checks:** WhatsApp/Baileys, Instagram/Messenger private API, Snapchat
  (Cloakchat/snapcap-native), bridge-chat adapters (Telegram/Discord/Slack/
  Matrix) and security advisories.
- **Reporting:** posts a per-platform report; sends at most one ppipac inbox DM
  when something is actionable; stays silent on quiet days.
- **Scope:** research/report only by default; it does not deploy or ship
  releases. Follow its findings through the normal TODO/DONE review and test
  matrix.
- **Trusted-account toggle from Clip Pal chat:** accounts on the coder
  allowlist (`canUseCoder`: `jachymsolta`, `dandul` by default,
  `CLIP_PAL_CODER_USERS` overrides) can DM clip pal explicit commands:
  `zapni research agenty` / `vypni research agenty` / `stav research agentů`
  (English: `enable research agents`, `disable research agents`,
  `status research agents`). The agent resolves this repo's
  research/security-watch OpenCode automation(s) via `opencode api` and
  pauses/resumes them; responses and state are deterministic (no model call).
  Unknown/other accounts get a short denial. Audit state lives in
  `.run/clip-pal-research.json` (0600); `CLIP_PAL_RESEARCH_AUTOMATION_IDS`
  pins automation ids and `CLIP_PAL_RESEARCH_STATE` overrides the state path.
  Code: `scripts/lib/clip-pal-research.mjs`, `scripts/clip-pal-research.mjs`,
  wired into `scripts/clip-pal-agent.mjs`; tests:
  `node --test scripts/clip-pal-research.test.mjs`. Live use requires a
  `clip-pal-agent` restart (`deploy/systemd/ppipac-stack.sh` restart).

## 11. 2026-12-31 release, web deploy and Laravel websites

### Web deploy (2026-12-31 02:58:48 CET)

- Backup `/tmp/opencode/ppipac-deploy-20261231-025658` (`latest` symlink
  `/tmp/opencode/ppipac-deploy-latest`, 349M; server binary, web `.next`,
  bridge dists, `.run`, `deploy/.env` 0600, users, sqlite online backups).
- Stack `ppipac-stack.service` MainPID 966454; PIDs: server 966461:18090,
  WhatsApp 966469:18091, chat 966474:18101, meta 966477:18102, Snapchat
  966484:18103, web 966494:18092, clip-pal 966498; all health 200; vault
  locked post-restart → user PIN unlock; DM sent (queued+push).
- Server and bridges unchanged from `82adaba2`; only web was rebuilt.
  Web commit `64c0375b` (`origin/beta` at deploy); production BUILD_ID
  `5e3VNuDHYzo_434RWFB8B`; local test build `WGkM4SOFVXSLyAkvJu70A`.
  Verification: `tsc --noEmit` clean, vitest 62 files / 963 tests,
  `next build` Next 16.5.0 Turbopack 22 static pages.
- `app.ppipac.solta.tech` is still NXDOMAIN (Jáchym DNS/tunnel blocker); the
  new web was verified locally via Caddy `:18099` with
  `Host: app.ppipac.solta.tech` (200). `ppipac.solta.tech/` now serves the
  Laravel showcase, with legacy `/api/*`, `/ws`, `/downloads/*`, `/dl`, `/i*`
  preserved.

### Mobile OTA and APK

- **OTA runtime 0.9.4 republished** (JS-only, commit `cf1ad401`):
  id `927a8b55-267b-526e-a0ee-0dfa9098a6e5`, createdAt
  `2026-12-31T01:57:27.746Z`, bundle 12,107,002 B, sha256-b64url
  `qKcgQV46UDBUi2lBggLVSmgXANUe5JIGG54eqxAWjRU`, 42 assets (1.33 MB), backup
  `/tmp/opencode/ota-0.9.4-android-backup-pre-placeholder-heal`; older
  runtime manifests 0.9.3/0.9.2/0.9.1 return 200. Rollback: restore that
  backup directory into `/home/jachym/web/site/downloads/ota/0.9.4/android`.
- **APK 0.9.5 / versionCode 65** (`9fff73c0`, `runtimeVersion` kept `0.9.4`
  so the same OTA applies to 0.9.4/64 and 0.9.5/65), APK 47,330,226 B sha256
  `086651e4937ca7a21c373c8b502c9e9b93463e162c056b46c28dc9ad4a39b2db`, signer
  cert SHA-256
  `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c` (same
  debug cert as 0.9.4), release
  `https://github.com/clipspace/ppipac/releases/tag/mobile-v0.9.5-beta`; built
  arm64-v8a only (`-PreactNativeArchitectures=arm64-v8a`). Rollback backup
  `/tmp/opencode/apk-0.9.4-backup-20261231-031026`.
- Local and public `latest.json` + cache-busted APK serve 0.9.5/65. Bare `/dl`
  and `/downloads/ppipac-mobile-latest.apk` Cloudflare edge cache still HIT
  old 0.9.4 until TTL expires (~3h15m from 03:10 CET; `max-age=14400`); the
  self-updater is unaffected (`latest.json` is served no-store with cache
  busting and the GitHub release asset is immutable). Verify with
  `curl -sS 'https://ppipac.solta.tech/downloads/latest.json?t=$(date +%s)'`
  or wait for TTL; no cache-purge token assumed.
- Tests: mobile 239 files / 3171 tests, `tsc --noEmit` clean, Kotlin 20/20.

### Desktop releases

- 0.2.6 (`bb3f59d8`, tag `desktop-v0.2.6`, 14 assets, CI run 52832249337
  success after macos-arm64 rerun) — lean-send parity.
- 0.2.7 (`94f35351`, tag `desktop-v0.2.7`, CI run 52882618016 success 5
  platforms, 14 assets,
  `https://github.com/clipspace/ppipac/releases/tag/desktop-v0.2.7`) —
  auto-update parity `92b327de`, bounded placeholder `bffe8c1d`, poll/composer
  Beeper + sender avatars/IG identity/muted privacy `b99e2fea`, offline
  unlock/encrypted cache + backup gate `65fb38fc`/`e8af3698`. Tests core
  204 + 26 + 6 / app 52 / ffi 22, fmt clean. Host `jachym-desktop` is offline;
  run `ppipac-desktop --self-update` when online (still untested).

### Laravel websites

- Repo `/home/jachym/ai_slop/clipspace-laravel` commit `9c83bc4`
  (`feat: team/company page, ppipac showcase screenshots, production proxy and
  deploy notes`), tests 49 tests / 527 assertions.
- Containers: `clipspace-laravel-web-1` on `127.0.0.1:8001` (ClipSpace),
  `clipspace-laravel-web-ppipac-1` on `127.0.0.1:8002` (ppipac preview).
- Caddy `/home/jachym/web/Caddyfile` edited with backups
  `/home/jachym/web/Caddyfile.bak-20261230-223038`, `/tmp/opencode/…` and
  `ask.py` allowlist; `:18099` receives plain HTTP from cloudflared and routes
  by Host.
- Live: `clipspace.solta.tech` new Laravel (/, /team, /about, /articles,
  /login, /admin); `ppipac.solta.tech` new showcase with legacy `/api/*`,
  `/ws`, `/downloads/*`, `/dl`, `/i*` preserved. Old/dead:
  `clipspace.djt-group.com` still serves old Vercel, `ppipac.djt-group.com`
  dead CNAME (TLS EOF), `app.ppipac.solta.tech` NXDOMAIN.
- Blockers / needed steps for Jáchym: Cloudflare DNS + tunnel ingress for
  `app.ppipac.solta.tech`; GoDaddy → Cloudflare move + Vercel removal for
  djt-group; tunnel ingress `127.0.0.1:18099`; AAAA alternative
  `2a00:1028:8392:3156:ba85:84ff:fea0:afd5`. DM/ask sent
  `laravel-dns-blockers-20261230` (agent-notify ok; phone/mail failed).

## 12. 2026-12-31 second batch — voice transcription, deploys, releases, caching

### Deploy backups and live web builds

- Deploy backups (each taken before server/web restart, restored by copying
  the backup directory back and restarting the user unit):
  `/tmp/opencode/ppipac-deploy-20261231-025658` (02:58:48, web BUILD
  `5e3VNuDHYzo_434RWFB8B`), `…-101133` (10:11:33, BUILD
  `KbqGHeSluTL1EZ1hQxjul`), `…-103717` (10:37:17, BUILD
  `3XSN6qGYo7qd2h3loBMe-`), `…-132444` (13:24:44, BUILD
  `G6Q2oOIJT7teRnBmsBfPV`, server poll/avatar fixes), `…-154647` (15:46:47,
  BUILD `j2dldlZpPMrBpbTCv12ZW`, server transcription), `…-184539` (18:45:39,
  server Instagram media proxy, web BUILD unchanged
  `j2dldlZpPMrBpbTCv12ZW`). Symlink `/tmp/opencode/ppipac-deploy-latest`
  currently points at `…-132444` as of docs write; helper
  `ppipac-deploy-current.txt` points at `…-154647`, not the 18:45 deploy, and
  the historical `…-025658` directory was no longer on disk at verification
  (the other five backup dirs exist). Disk cleanup freed ~25.6G
  (185G used / 26G free after; `df -h /` at docs write 194G used / 17G free,
  93%).
- Live steps after each server restart: vault locked → **user PIN unlock**
  required. After 13:24:44 vault was unlocked 12:48Z; live bad poll
  `73a3848e…` heal-write was not observed, but reads normalize via
  `get_message`. After 18:45:39 vault was locked, bridge-meta Instagram showed
  disconnected while locked; live Range `206` proxy smoke was not exercised
  due locked state (auth + basic smoke OK). Verify after unlock:
  `POST /api/v1/messages/{id}/transcribe` + transcript UI, IG reconnect, and a
  ranged `GET /api/v1/instagram/media/stream?...` returning `206`.
- Web deploys did `tsc --noEmit`, vitest, `next build`; live build verified
  from `apps/web/.next/BUILD_ID`. Earlier Laravel DNS blockers unchanged:
  `app.ppipac.solta.tech` NXDOMAIN, `clipspace.djt-group.com` old Vercel,
  `ppipac.djt-group.com` dead CNAME.

### Voice-note transcription environment (`deploy/.env`)

- `PPIPAC_STT_PROVIDER=whisper|gemini|google|mock|none`; when unset, auto
  picks local whisper if both paths are set, else Gemini when
  `GEMINI_API_KEY` is set, else Google Speech, else disabled.
- Local whisper: `whisper-cli` b5907 + `ggml-base.bin` are installed in
  gitignored `.tools/whisper/` (checksum verified, flite smoke-tested). Live
  `deploy/.env` sets `PPIPAC_STT_PROVIDER=whisper`, `WHISPER_BIN`,
  `WHISPER_MODEL`, `WHISPER_THREADS`, `STT_LANGUAGE`; server log confirms
  `provider=whisper ready=true`. Local whisper is the privacy-safe default.
- Optional cloud: `GEMINI_API_KEY` with `GEMINI_STT_MODEL=gemini-transcribe-1`
  (free tier caveat: 30 RPM / 300 RPD and free-tier data may be used to
  improve products), or `GOOGLE_SPEECH_API_KEY` /
  `GOOGLE_APPLICATION_CREDENTIALS` (Google Cloud Speech V1, 60 min/month
  free). Never commit `deploy/.env`; keep mode `0600`.
- Limits: `PPIPAC_STT_TIMEOUT_MS=120000` (120 s job),
  `PPIPAC_STT_MAX_BYTES=20971520` (20 MiB),
  `PPIPAC_STT_MAX_DURATION_MS=300000` (5 min),
  `PPIPAC_STT_CONCURRENCY=2`; ffmpeg decodes to 16 kHz mono WAV in private
  temp files; semaphore 2 + single-flight per media; transcript encrypted at
  rest (`transcription_enc`, AAD `media.transcription:<media_id>`), legacy
  plaintext auto-encrypted at unlock; view-once/ephemeral/deleted/expired
  media rejected `transient_media`; WS `message.updated` broadcast on finish.
- API contract: `POST /api/v1/messages/{id}/transcribe` (202 pending / 200
  cached / 423 locked / 400 `not_audio` / 413 `audio_too_large` / 400
  `audio_too_long` / 400 `transient_media`) and `GET
  /api/v1/messages/{id}/transcript` (`{message_id,status,text,language,
  error}`, status `none|pending|ready|failed|unavailable`). See `docs/API.md`.

### Mobile OTA and APK

- OTA runtime 0.9.4 `4c2a558f-8e3b-5ace-a3dc-bf7f839ad3a7`
  (created `2026-12-31T17:46:53.280Z`, bundle 12,219,078 B, hash
  `RWtRLk-ncWBjq7jhJDzJz_KcqnbdxDQMDbXUp6d34xqc`, backup
  `/tmp/opencode/ota-0.9.4-android-backup-pre-feed-proxy`; **superseded by
  `02b68568…` in §13**); prior OTA
  `09c4510a-76d7-541a-aea3-93fe12c1fa70` (created 14:48:27Z, bundle
  12,180,334 B, hash
  `3__kheAWY_5eqhSNhR8mBjRnqoIVSPWjfGZDbaPtmuk`, backup
  `/tmp/opencode/ota-0.9.4-android-backup-pre-transcribe`); other backups
  `pre-voice-poll-avatar`, `pre-typing-reel`, `pre-reels-sound`,
  `pre-lean-send`. Runtime stays `0.9.4` for 0.9.4/64, 0.9.5/65, 0.9.6/66.
- APK **0.9.6 / versionCode 66** (`146a6be1`, tag `mobile-v0.9.6-beta`,
  runtimeVersion `0.9.4`), APK 47,367,770 B sha256
  `a0ef26a5388af202622894a3fb8f6a0bfdb4514e5eff65fb62e56767f22155f1`, signer
  debug cert `fac61745…` (same key), rollback backup
  `/tmp/opencode/apk-0.9.5-backup-20261231-133506`. `latest.json` local/public
  + cache-busted APK serve 0.9.6/66; Cloudflare bare `/dl` may still HIT old
  0.9.5 until TTL (`max-age=14400`), self-updater unaffected (`latest.json`
  no-store + immutable GitHub release asset).
- Native notification avatars require APK 0.9.6/66; previous APK 0.9.5/65
  remains compatible via runtime 0.9.4 OTA.

### Desktop releases

- **0.2.8** `3af7c6e3` — typing indicator + failed-media retry/placeholder
  heal.
- **0.2.9** `4f906172` — voice note playback/waveform/seek + poll source-aware
  fix; tag `desktop-v0.2.9`, workflow 52963631046 success 5/5, 14 assets.
- **0.2.10** `53ef4db3` — voice transcription UI/API/polling; tag
  `desktop-v0.2.10`, workflow 52985262204 success 5/5, 14 assets.
- Previous 0.2.6/0.2.7 exist; host `jachym-desktop` offline self-update still
  untested. Desktop has no mic recording/capture + countdown (recorded skip,
  user OK pending); playback/waveform/seek + transcription are present.

### Caching and websites

- Caddy `/home/jachym/web/Caddyfile` backup
  `/home/jachym/web/Caddyfile.bak-20261231-115133`: immutable cache for
  `/build/assets/*` and OTA `assets/_expo/static/js/android/*`, `i.sh`
  `text/plain` compressed; zstd/gzip encoding already enabled; reload OK.
  Response size drops: HTML 3.1k→1.3k, Laravel JS 360k→116k, CSS 73k→15k,
  Next home 64.6k→13.7k, 15 chunks 3.81M→1.05M. Cloudflare edge TTL caveat
  applies to `/build/assets` and OTA paths too.
- Laravel countdown commit `4bbaf41` in
  `/home/jachym/ai_slop/clipspace-laravel` main (no remote): release
  `2027-01-01T13:00+01:00` live on `ppipac.solta.tech` (feature card,
  `RELEASE_AT`, `HandleInertiaRequests` `release` prop,
  `ReleaseCountdown.jsx`/lib/countdown, EN/CZ, hydration-safe, reduced-motion)
  and `clipspace.solta.tech` (compact band); tests PHPUnit 54/635 + JS 7,
  Vite build, container bind-mount no restart. Legacy `/api/*`, `/ws`,
  `/downloads/*`, `/dl`, `/i*` preserved on `ppipac.solta.tech`.
- Daily social-platforms update automation active (4 runs 0 fail, last
  2026-12-31 05:00→05:19, next 2027-01-01 05:00; digest DM queued when vault
  locked; today's findings pending triage: node-forge 1.7.0, js-yaml 4.3.3,
  ws 8.23.4 (4 High), form-data 2.5.7, fastify 5.12.10, desktop
  zbus/zvariant RUSTSEC).

## 13. 2026-12-31 third batch — Share option, desktop 0.2.11, OTA `02b68568`, web Share deploy

### Web deploy (Share)

- Deployed 2026-12-31 21:08:04 CET (backup at
  `/tmp/opencode/ppipac-deploy-20261231-210804`; `STATE.txt` records backup at
  21:08:06, HEAD/origin/beta `0c082f72`, deploy completed 21:10:37). Web
  BUILD_ID **`WYb9abX2ZldqHuOh6ULJ9`**; checks `tsc --noEmit` clean, vitest
  **70 files / 1091 tests**, `next build` exit 0; live chunk markers
  `navigator.share`/`canShare`/`share.copied`/`share.failed`/
  `share.unsupported`/`?message=` present. Server and bridges unchanged from
  `7d843f23` (sha `d75d2d15a802e74cd4f856b4b93b4a47522a3495d07ef6de0e8bdea26
  aa51132`).
- Stack PIDs after restart: server 1987180, wa 1987183, web 1987201, chat
  1987186, meta 1987190, snap 1987193, clip-pal 1987207 (mainpid 1987166);
  ports 18090/18091/18092/18101/18102/18103 health 200; logs clean; whisper
  `provider=whisper ready=true`; media proxy noauth 401. Public health 200;
  `app.ppipac.solta.tech` still NXDOMAIN (known Laravel DNS blocker).
- Vault locked after restart → user PIN unlock needed. DM sent:
  `web-share-deploy-20261231-210804` (chat
  `3c103ab2-b168-42e2-9279-b39b2665865f`). Rollback: restore backup `web/.next`
  + env/server/sqlite as recorded in `STATE.txt`, restart
  `ppipac-stack.service`.

### Mobile OTA runtime 0.9.4 (Share)

- Latest OTA **`02b68568-b570-5278-ad4b-924ef6b8c62f`** created
  `2026-12-31T20:08:25.423Z`, bundle 12,247,313 B, hash
  `b4uO9-h1SR_7FSlFhzQLr1zkH2ihB9OpouLzaBADEpY`, 42 assets, backup
  `/tmp/opencode/ota-0.9.4-android-backup-pre-share`. It supersedes the
  feed-proxy OTA `4c2a558f-8e3b-5ace-a3dc-bf7f839ad3a7` (backup
  `/tmp/opencode/ota-0.9.4-android-backup-pre-feed-proxy`) and includes the
  mobile feed-proxy fix. Runtime stays `0.9.4` for 0.9.4/64, 0.9.5/65 and
  0.9.6/66. APK `latest.json` remains 0.9.6/66. Cloudflare `/dl` TTL caveat
  unchanged.

### Desktop 0.2.11 (Share)

- Commit `a9f01a50`, tag `desktop-v0.2.11`, workflow `53031276895` success
  5/5, release 14 assets. Tests core **231+26+6** / app **78** / ffi **22**,
  fmt clean; Linux sha/`--help`/`--check-update` verified. Host
  `jachym-desktop` offline self-update still pending/unverified.

### Feed proxy deploy (correction/current status)

- Deployed 2026-12-31 18:45:39 CET, backup
  `/tmp/opencode/ppipac-deploy-20261231-184539`, server sha `d75d2d15…` with
  `GET /api/v1/instagram/media/stream`, `stream_url`/`media_proxy_url`,
  `upstream_expired` behavior. Server suite: **889 passed / 1 flaky retention
  test (passes in isolation) / 1 ignored**, 3 new proxy tests pass (earlier
  docs said 890/0/1). Proxy auth smoke: 401 unauthenticated / 400 bad request /
  401 expired/tampered token / 502 expired upstream / 404 foreign account —
  OK. Live Range `206` was not smoke-tested because the vault stayed locked
  after restart and bridge-meta Instagram was disconnected; unlock with PIN
  and verify transcribe UI + IG reconnect + ranged proxy `206`. Web BUILD_ID
  unchanged from `j2dldlZpPMrBpbTCv12ZW` at that deploy.

### Separate branches / pending

- Orbit `beta-design`: HEAD `e1b377cd`; uncommitted modular CSS split, photos
  `sq-*`, threads-search+qrcode-generator vendor files remain in worktree
  `/home/jachym/ai_slop/ppipac-beta-design` (pending integration/QA agent
  repeatedly rate-limited; not lost). 82-item QA checklist/report pending;
  aggregate budget fails while index entry passes; real backend wiring/calls
  placeholder/real device/T-Mobile not measured.
- Blood `blood-port` worktree `/home/jachym/ai_slop/ppipac-blood` `cfb0814e`,
  plan `blood/BLOOD-PORT-PLAN.md`, smoke VM tests 2/2; no actual Rust port
  yet (waits user go-ahead); clang/lld/wasm-ld/Vulkan/wgpu-native blocker.
- Recorded skips with reasons + **user OK pending**: desktop mic
  recording/countdown; OS notification avatars Android-only; feed/reels UI
  absent web+desktop; Linux desktop has no native OS share sheet → clipboard
  copy + toast (Share implemented on all three clients).

## 14. 2027-01-01 batch — "Chat updated." system-message fix, desktop 0.2.12, OTA `eff06d3f`, web deploy `lvZ_L8AlUstCZflI-mE-y`

### Root cause and fixes ("Chat updated." divider)

- User screenshot showed a generic `Chat updated.` divider in Instagram chat
  `lezeni🐒` at 20:37 CET. Root cause was bridge-meta
  `instagram-user/session.ts:3120` `text: description ?? "Chat updated."`
  when Instagram `action_log` had no description; the live row was the exact
  13-byte `Chat updated.` next to an old `Just You` row.
- **bridge-meta `91385b68`:** `instagram-user/action-log.ts` trims entries,
  detects generic placeholders, classifies activity and dedupes; session skips
  missing/blank/generic action_log (marks seen, advances cursor) and emits
  meaningful trimmed descriptions with `activity_type`/`activity_id`/
  `activity_actor_ids`/`activity_target_ids` metadata deduped across polls and
  reconnects; generic fallback removed from services; tests 26 files / 353 +
  tsc build; meta dist rebuilt on deploy.
- **server `14b422fe`:** ingest (live/locked queue/history/import/forward/
  local) drops `Chat updated` variants + raw `[xma_*]` placeholders and keeps
  meaningful text. `UserStorage::open` on plain startup and encrypted unlock
  migration v2 decrypts `kind=system`, hard-deletes generic `Chat updated`
  rows, recomputes `last_message_at`, reduces unread, clears dangling
  `reply_to`, bumps `updated_at`, and never logs plaintext; tests **894
  passed / 0 failed / 1 ignored**.
- **server `b1e4fe8f`:** compact metadata allowlist adds `activity_type`,
  `activity_id`, `activity_actor_ids`, `activity_actor_names`,
  `activity_target_ids`, `activity_target_names`, `actor_name`, `target_name`
  (bounded/trimmed; WS same allowlist + compact tests); tests **896 passed /
  0 failed / 1 ignored**.
- **mobile `9e307e03`:** `lib/system-message.ts` hides legacy generic/empty/
  emoji/technical/path rows, maps `activity_type`
  (joined/added/left/title/photo/disappearing/pinned/theme/nickname/created/
  call) to localized `message.activity.*` (12–13 keys ×19 locales) with
  actor/target names; `message-row.tsx` hides rows + centered subtle divider
  with icon/a11y; conversation/format/preview snippets exclude placeholders;
  raw-metadata whitelist keeps `activity_*`; tests 249 files / 3344.
- **web `e291f0d5`:** `lib/system-message.ts` same hide/localize/sanitize
  (control/bidi/bound length); `message-item.tsx` centered muted YORD divider
  with icon, `role=status`/aria, RTL `dir=auto`, no action controls;
  `groupMessages` drops hidden rows without orphan day separators; cache
  preserves kind/text/activity metadata; 13 `system.activity.*` ×19 locales;
  tests 72 files / 1114.
- **desktop `ef584068`:** core `system_activity.rs` hides generic/emoji/
  technical rows, classifies metadata/text activities with English labels and
  icon hints, sanitizes/bounds; view centered muted divider (glyph+rules,
  wrap, no bubble/avatar), skips hidden before day/grouping, view-once stub
  preserved, no reply/react/thread/share actions on system rows; tests core
  243+26+6 / app 82 / ffi 22, fmt clean.

### OTA runtime 0.9.4 (`eff06d3f`)

- Latest OTA **`eff06d3f-ec89-5ab3-a039-79a802593d6f`** created
  `2026-12-31T23:12:02.772Z`, bundle 12,261,134 B, hash
  `nLss6kbhQd_12ilHYDpeooFz595TtWoq5k6YcJd0Pig`, 42 assets, backup
  `/tmp/opencode/ota-0.9.4-android-backup-pre-chat-updated`. Supersedes Share
  OTA `02b68568-b570-5278-ad4b-924ef6b8c62f`. Runtime stays 0.9.4 for
  0.9.4/64, 0.9.5/65 and 0.9.6/66; APK `latest.json` remains 0.9.6/66.
  Verified local manifest id/assets/bundle size and served manifest 200.

### Web deploy (`20270101-000936`)

- Deployed 2027-01-01 00:27 CET from branch `beta` HEAD `3b07685e`
  (`origin/beta` same); backup
  `/tmp/opencode/ppipac-deploy-20270101-000936` (STATE.txt records backup
  00:16:48, deployed 00:27:56). BUILD_ID **`lvZ_L8AlUstCZflI-mE-y`**;
  server sha256 `6a82d7c91f4ac06d9298a3ec5f8b91917a2f07abfbe81f34bb019944bb13a3b5`
  (`6a82d7c9…`), meta dist rebuilt; markers verified for `activity_*`/
  `xma_clip`/`migration_legacy_placeholders_v2`, meta skips
  `action_log` instead of fallback, web `system.activity`/hidden placeholder.
- Stack PIDs after restart: server 2133185, wa 2133194, chat 2133198, meta
  2133202, snap 2133206, web 2133209, clip-pal 2133220 (mainpid 2133175);
  old PIDs dead, no stale listeners; local 18090 health 200
  (`version 0.4.27`), bridges health 200, web `/`, `/app`, `/login` 200
  new BUILD_ID; logs clean; whisper `provider=whisper ready=true`; env key
  names identical, `deploy/.env` mode 600; public health 200; local 18092
  served new BUILD_ID and old WYb9… absent.
- Vault locked after restart → user PIN unlock triggers
  `migration_legacy_placeholders_v2` cleanup. Read-only DB check before
  unlock: 2 target chats, 0 visible plaintext `Chat updated`, unread_negative
  0. Rollback: restore backup `server/`, `meta/dist`, `web/.next`, env 0600,
  sqlite backup if needed, restart `ppipac-stack.service` (see STATE.txt).
  DM sent: `chat-updated-deploy-20270101-000936` (chat
  `3c103ab2-b168-42e2-9279-b39b2665865f`; vault locked → queued + push).
- **Pointer note:** `/tmp/opencode/ppipac-deploy-latest` symlink is stale and
  still points to `/tmp/opencode/ppipac-deploy-20261231-132444`; the current/
  final deploy backup for this batch is
  `/tmp/opencode/ppipac-deploy-20270101-000936`. Do not rely on the symlink
  for rollback until it is updated.

### Desktop 0.2.12 and mail

- Commit `3b07685e`, tag `desktop-v0.2.12`, workflow `53054093670` success
  5/5, GitHub release 14 assets; tests core **243+26+6** / app **82** / ffi
  **22**; Linux sha/`--help`/`--check-update` verified; host
  `jachym-desktop` offline self-update still pending.
- Mail channel works via
  `msmtp -a bot --from=jachym@solta.tech` (earlier plain `-a bot` default
  From `bot.solta.tech` was unauthorized `550`); completion email sent
  2027-01-01. README current status updated (`c81a4cb2`) and beta-design
  README refreshed (`dba8461b`).
- **Remaining/open:** Orbit threads-search JS pending + QA/budget (worktree
  HEAD `dba8461b`, `threads-search.html/.css` uncommitted); Blood plan
  waiting (no port yet); parity skips pending user OK (desktop mic recording,
  OS notification avatars Android-only, feed/reels absent web/desktop, Linux
  share clipboard fallback); Laravel DNS blockers (`app.ppipac.solta.tech`
  NXDOMAIN, djt-group old Vercel/CNAME); Cloudflare edge TTL; desktop host
  self-update; vault unlock live tests (cleanup migration + STT + IG Range
  206); daily digest security findings pending.

## 15. 2027-01-01 final batch — pairing recovery/Android (ppipac), private replies, encrypted-only, web parity, quiet loading; deploy `063719`, OTA `95ca137d`, desktop 0.2.13

### Build/deploy steps

1. **Back up first:** `deploy/.env` (0600), `server.db`, `server/` data,
   `web/.next`, bridge files, `clippal` data and `data/assistant.key` (copy
   mode 0600); this deploy backup is
   `/tmp/opencode/ppipac-deploy-20270101-063719`.
2. **Server:** build `ppipac-server` from `beta`; deploy dump `clippal` and
   rebuild the `users` table with `CHECK(storage_mode='encrypted')` +
   `legacy_plain` (migration is idempotent on startup). New DB rules:
   register/setup require an encrypted vault (`400 encrypted_required`);
   legacy plain login/session returns `403 plain_migration_required` until
   `POST /api/v1/auth/migrate-storage`; plain storage mode is gone.
   **`data/assistant.key`** is a 0600 base64 32-byte master for clippal's
   Argon2id server-managed vault (`kek_source:"server"`, auto-unlocked in
   memory at startup). Never log or print it. **Losing that key loses clippal
   history; keep it with the clippal backup.**
3. **WhatsApp bridge:** `npm ci` (postinstall applies
   `services/whatsapp-bridge/patches/baileys+7.2.3.patch`; prebuild hook also
   applies it; the Dockerfile copies the patch before `npm ci`) so Baileys
   7.2.3 exports `companion_platform_id="1"` +
   `companion_platform_display="Android (ppipac)"`. Verify at runtime:
   `getPairingCodePlatform(["ppipac","Android","13"])` →
   `{"id":"1","display":"Android (ppipac)"}`. The bridge keeps stable codes on
   idempotent starts even with `replace:true`, exposes
   `GET /sessions/:user/pairing` and `POST /sessions/:user/pairing/{refresh,
   replay,abandon}`, persists only active valid state (never logs the
   code), reconciles restart as `unavailable`/retryable, and clears on
   timeout/401/stop. (The server's `subscribe` replay is a manager API, not a
   bridge HTTP alias.) Per-user isolation is preserved. Fallback identity:
   `WA_BROWSER=web`.
4. **Web:** build from `beta`; deploy `.next` and restart. The new server also
   exposes `GET /api/v1/whatsapp/pairing`,
   `POST /api/v1/whatsapp/pairing/{refresh,subscribe,abandon}` and WS replay
   `whatsapp.pairing_state`+`whatsapp.pairing_code`; clients recover on
   reconnect/focus/visibility/online without silent refresh. The web requires
   encrypted storage only and removed plain-mode UI/fields.
5. **Pin unlock after restart** so `encryption_migrated_v1` and clippal's
   startup migration are verified; restarting with the vault locked leaves
   clippal alive (server-managed key) and human vaults locked until PIN.

### Verification (2027-01-01 06:37:19 CET deploy)

- Server release sha `835989c3…`; tests **917 passed / 0 failed / 1 ignored**;
  node scripts **10/10**; contracts typecheck/OpenAPI clean. Bridge
  **34 files / 421** tests + typecheck/build; Baileys patch verified runtime
  mapping above.
- Web `BUILD_ID` **`ArkcGmoZvWgoRkPU5PPhr`** (86 files/1235, 22 routes) markers
  `connect.*`/`private_reply`/`encrypted_required`/`Encrypted`/
  `system.activity`/`PpipacMark`/`navigator.share`/`pollStateRules`/
  `transcribeMessage`/`plain_migration_required`/`migrate-storage`.
- **Clippal migration verified:** 206 message rows / 26 files; users table
  rebuilt CHECK encrypted, all 6 users encrypted, `legacy_plain=0`; clippal
  vault `kek_source:"server"`; 208 messages, 206 non-null encrypted; 26/26
  media `PPIPAC1`; `encryption_migrated_v1`; internal agent
  messages/context/users/media verified with no token logged; decrypted media
  hash matches pre-migration backup; agent alive. Human vaults sha unchanged
  mode 600 / sessions preserved (`jachymsolta`/`dandul`; `damura30` error
  `pairing_expired` preserved).
- Stack PIDs all alive on ports 18090–18103, health 200, whisper
  `ready=true`, logs clean, Caddy unchanged; public health/showcase/Laravel/OTA
  0.9.4/latest 0.9.6-66/`/dl`/`/i`/i.sh OK; `app.ppipac.solta.tech` NXDOMAIN;
  WA pairing APIs unauth 401; bridge-token GET pairing returns 200 idle for 3
  users; POST register plain → 400 `encrypted_required`, user count stays 6;
  locked vault after restart unlocks with PIN.
- Rollback: restore `server/`, `web/.next`, `deploy/.env` 0600, sqlite and
  `clippal`/`assistant.key` backups from
  `/tmp/opencode/ppipac-deploy-20270101-063719`, restart
  `ppipac-stack.service` (see backup `STATE.txt`).

### Releases and operations

- **OTA runtime 0.9.4 latest `95ca137d-c1ec-5198-a51b-12e1532e80c5`**, created
  `2027-01-01T05:34:49.907Z`, bundle 12,284,244 B, hash
  `63187P-CaGOf0jsgMdUiISdBVfCEJ0ICtLWDrfTw0_w`, 42 assets, backup
  `/tmp/opencode/ota-0.9.4-android-backup-pre-private-wa-encrypted`; markers
  privateReply helpers/connect/pairing/PpipacMark/`auth.plainMigrationRequired`/
  `err.encryptedRequired` + prior; APK **0.9.6 / versionCode 66** unchanged.
- **Desktop 0.2.13** `9f4bde9c`, tag `desktop-v0.2.13`, workflow
  `53095149554` success 5/5, 14 assets; tests core **249+28+6** / app **109** /
  ffi **22**; Linux sha/`--help` 0.2.13/`--check-update` verified; host
  `jachym-desktop` self-update pending.
- **Private replies:** server accepts `private_reply_message_id` (and scheduled
  rows), stores encrypted `quoted_snapshot` (`private_reply` + source group/
  sender/message fields; view-once/deleted redacted); bridge sends explicit
  `contextInfo` (`reply_to_chat_remote_id`, `reply_to_participant`,
  `reply_to_snapshot`); unsupported sources return `409
  private_reply_unsupported` with details `fallback:"text_prefix"`. Web/mobile
  handle 409/legacy fallback once with the same `client_id`; desktop has no
  scheduled private-reply flow. Real WhatsApp device QA pending.
- **Business plan/promo pack (delivered):** `promo/business-plan.html` (15
  pages/38 sources, 207,402 B) + summary + `promo/promo-page.html` 209,824 B,
  `promo/promo-scripts.md` 24,472 B and 3 MP4s (H.264 High yuv420p + AAC LC
  stereo 44.1 kHz, 30 fps, ffprobe clean; built locally HTML/CSS/SVG →
  Playwright Chromium frames → ffmpeg + JS ambient audio after AI generator
  insufficient credits; copies in `/tmp/opencode/`, not public; videos
  untracked). Both mails delivered via `msmtp -a bot --from=jachym@solta.tech`
  exit 0: business plan (HTML body + attachments) and promo pack (19.69 MB,
  HTML+plain body + page + scripts + 3 MP4s MIME base64).
- **Open:** `/api/v1/export` decrypted plaintext JSON decision pending user;
  mobile local cache/outbox/notification payload sealing gap; existing linked
  WA sessions keep Chrome label until fresh unlink + re-pair; live Android
  (ppipac) label + real-device private-reply QA pending; `damura30` retry after
  deploy; web quick-PIN/biometric absent and register/setup boxed fields;
  `app.ppipac.solta.tech` NXDOMAIN + djt-group DNS blockers; Cloudflare edge
  TTL; desktop host self-update; Orbit threads-search/QA/budget pending; Blood
  waiting; daily digest findings pending; parity skips pending user OK.
