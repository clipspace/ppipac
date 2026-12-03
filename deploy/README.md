# Public test deployment

This folder contains a small, restartable **test deployment** for running ppipac
behind the host Caddy. It is not a process supervisor. For a reboot-safe install,
use Docker Compose or a systemd unit.

## Files

- `run.sh` — builds the server, bridge and web, then starts them with `nohup`.
  PIDs and logs live in `../.run/`; data lives in `../data/`.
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
`INTERNAL_URL` is the direct loopback address the WhatsApp bridge uses for
`/internal/*`; never expose it through the proxy.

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
   (mounted as `/srv` in the Caddy container).
3. Keep `/dl` pointing at the APK, or update the redirect.
4. Android will ask the user to allow "install unknown apps" for ppipac the first
   time. The app shows that note in the update sheet.

The app never contacts a third-party update service; the manifest and APK stay on
the ppipac server.

## Current deployment on this host

- Domain: `https://pipac.solta.tech`
- Web/API behind the host Caddy (on-demand TLS), `/internal/*` blocked
- Server `127.0.0.1:18090`, bridge `127.0.0.1:18091`, web `127.0.0.1:18092`
- Real WhatsApp bridge (`MOCK_WHATSAPP=0`); set `MOCK_WHATSAPP=1` for a UI-only
  test without a phone.

The DNS record for this domain is currently IPv6-only. If a phone/network has no
IPv6, add an A record for the domain to the server's public IPv4.
