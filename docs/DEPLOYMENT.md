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
  `PPIPAC_WATCHDOG_INBOX_USER` overrides the DM target). Mail currently fails
  (`550 API key not authorized for bot.solta.tech`) but channels are
  independent. First observation after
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
  allowlist (`canUseCoder`: `jachymsolta`, `ockotajny`, `dandul` by default,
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
