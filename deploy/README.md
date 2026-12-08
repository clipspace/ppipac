# Public test deployment

This folder contains a small, restartable **test deployment** for running ppipac
behind the host Caddy. It is not a process supervisor. For a reboot-safe install,
use Docker Compose or a systemd unit.

## Files

- `run.sh` — builds the server, WhatsApp bridge, chat bridge, Meta bridge and
  web, then starts them with `nohup`. PIDs and logs live in `../.run/`; data
  lives in `../data/`.
- `.env.example` — copy to `.env` and set a real `BRIDGE_TOKEN` and your domain.
- `Caddyfile.example` — the site block to add to an existing Caddy. The web is
  served from the Next.js port; `/api/*` goes to the Rust server; `/internal/*`
  is blocked from the internet.

## Start

```sh
cp deploy/.env.example deploy/.env
# edit deploy/.env: BRIDGE_TOKEN, PUBLIC_URL, INTERNAL_URL, ports
./deploy/run.sh
```

`PUBLIC_URL` is the address people use (e.g. `https://pipac.solta.tech`).
`INTERNAL_URL` is the direct loopback address the bridges use for `/internal/*`;
never expose it through the proxy.

The beta stack starts three bridge processes on loopback:

- WhatsApp (Baileys) on `18091`
- chat bridge (Telegram, Discord, Slack, Matrix) on `18101`
- Meta bridge (Instagram, Facebook Messenger) on `18102`

Each bridge group uses its own token: `BRIDGE_TOKEN` for WhatsApp,
`BRIDGE_TOKEN_CHAT` for the chat bridge, and `BRIDGE_TOKEN_META` for the Meta
bridge. They must be distinct; the server refuses to start if a scoped token
equals `BRIDGE_TOKEN`. Set `MOCK_BRIDGES=1` to run the chat/Meta bridges with
in-process mock transports; never use mock mode for a real deployment.

The host Caddy must proxy the domain to the web port (default `18092`) and
`/api/*` to the server (default `18090`), and return `404` for `/internal/*`.
See `Caddyfile.example`.

## First run

Open `https://<your-domain>/setup` immediately after the stack is up. Until the
first owner account exists, the setup endpoint is unauthenticated; do not leave a
fresh instance exposed. The setup form asks for the public domain, the owner
account, the vault PIN, and the maximum number of users (default 1).

## Android self-update

The Android app fetches `<PUBLIC_URL>/downloads/latest.json` on launch and when
it returns to the foreground. If `versionCode` is newer than the installed app,
it downloads `apk_url` and opens Android's package installer. The APK and
manifest must be served from the same public origin.

1. Build a new APK with a higher `expo.android.versionCode` and the same signing
   key (the debug key is fine for testing; use a real release keystore before
   distributing widely).
2. Copy the APK and a `latest.json` (see `latest.json.example`) to the directory
   served at `/downloads/`. On this host that is `/home/jachym/web/site/downloads`
   (mounted as `/srv` in the Caddy container). **Give the APK a name that
   changes with every build** (`ppipac-mobile-0.4.14-beta-<hash>.apk`): the
   CDN caches `/downloads/*` for 4 hours, so overwriting `…-latest.apk` or
   reusing a version-only name can serve the previous bytes to an updater that
   then rejects them on the SHA-256 check.
3. Keep `/dl` pointing at the APK, or update the redirect. It may be up to four
   hours stale; `apk_url` in the manifest is the reliable path.
4. Android will ask the user to allow "install unknown apps" for ppipac the first
   time. The app shows that note in the update sheet.

The app never contacts a third-party update service; the manifest and APK stay on
the ppipac server.

## Android JavaScript updates

Releases that only change React code, copy or styles ship as a ~7 MB Hermes
bundle through the Expo Updates protocol instead of a ~41 MB APK. The APK is
built with `expo-updates` and a `runtimeVersion`; it asks
`<PUBLIC_URL>/api/v1/updates/manifest` (served by `apps/server/src/updates.rs`)
and downloads in the background, applying on the next launch without an
installer prompt.

```sh
DOWNLOAD_DIR=/home/jachym/web/site/downloads \
  node apps/mobile/scripts/publish-ota.mjs
```

The script writes `downloads/ota/<runtimeVersion>/android/` (manifest plus
content-hashed bundle and assets) and Caddy serves those files from
`/downloads/ota/...`. Nothing needs a restart: the server reads the manifest
file on every request, and new bundle filenames avoid the CDN cache.

Bump `runtimeVersion` in `apps/mobile/app.json` together with `versionCode`
whenever native code changes; leave the previous runtime's directory in place
for one release so devices that have not taken the new APK still get fixes.

## Current deployment on this host

- Domain: `https://pipac.solta.tech`
- Web/API behind the host Caddy (on-demand TLS), `/internal/*` blocked
- Server `127.0.0.1:18090`, WhatsApp bridge `127.0.0.1:18091`, chat bridge
  `127.0.0.1:18101`, Meta bridge `127.0.0.1:18102`, web `127.0.0.1:18092`
- Real WhatsApp bridge (`MOCK_WHATSAPP=0`); set `MOCK_WHATSAPP=1` for a UI-only
  test without a phone. Chat/Meta bridges use `MOCK_BRIDGES=0` in production.

The DNS record for this domain is currently IPv6-only. If a phone/network has no
IPv6, add an A record for the domain to the server's public IPv4.
