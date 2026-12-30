# YORD web screenshot harness

`scripts/capture-web-yord.mjs` captures the key web routes at mobile and desktop
viewports in the YORD appearance, for the repeatable visual pass on the YORD
redesign. It is standalone: no new npm dependencies, no global installs, and it
does not start or stop servers.

## Requirements

- A running web server. Default: `http://localhost:18092` (production instance).
  Start a dev/prod server yourself, e.g. `npm run dev -- -p 18092` or
  `npm run build && npm run start -- -p 18092`.
- Playwright from `apps/web/node_modules` and its Chromium binary. The repo
  already lists `@playwright/test` in `devDependencies`; if the browser binary
  is missing, install it once without touching `package.json`:

  ```sh
  cd apps/web
  npx playwright install chromium
  ```

  Or use an existing browser with `--executable-path /path/to/chromium`
  (`PPIPAC_CHROMIUM_EXECUTABLE` / `CHROME_PATH` are also read).

If Playwright or Chromium is unavailable, the script prints a clear `SKIP`
message and exits 0 (add `--strict` to make that a failure).

## Usage

```sh
# Capture YORD dark + light on mobile (390×844) and desktop (1440×900)
node scripts/capture-web-yord.mjs

# Explicit server and single theme
node scripts/capture-web-yord.mjs \
  --base-url http://localhost:3000 \
  --themes yord-dark

# All appearance presets (yord, ppipac, whatsapp, beeper, instagram × dark/light)
node scripts/capture-web-yord.mjs --themes all

# Only the auth pages
node scripts/capture-web-yord.mjs --routes /,/login,/unlock
```

Run from `apps/web` (or pass the script path). Useful options:

| Option | Default | Notes |
| --- | --- | --- |
| `--base-url <url>` | `http://localhost:18092` | Also `PPIPAC_WEB` / `YORD_SCREENSHOT_BASE_URL` |
| `--out <dir>` | `apps/web/screenshots/yord` | Manifest is written to `manifest.json` inside it |
| `--themes <list>` | `yord-dark,yord-light` | Presets: `<appearance>-<dark\|light>`; aliases: `dark` = `yord-dark`, `light` = `yord-light`, `yord` = both, `all` = all 10 presets |
| `--viewports <list>` | `mobile,desktop` | `mobile` = 390×844, `desktop` = 1440×900; custom `name:WxH` allowed |
| `--routes <list>` | all key routes | `/`, `/login`, `/unlock`, `/app`, `/app/settings`, `/app/sources`, `/app/rules`, `/app/saved` |
| `--timeout <ms>` | `20000` | Navigation timeout |
| `--wait <ms>` | `500` | Extra settle time after load/fonts |
| `--full-page` | off | Viewport screenshot by default |
| `--locale <locale>` | `en-US` | Browser locale for deterministic copy |
| `--strict` | off | Exit 1 on missing browser or skipped auth routes |

Themes are applied by writing the app's own storage keys before the boot script
runs (`ppipac.appearance.v2` = appearance mode, `ppipac.appearance.scheme.v2` =
`dark`/`light`, clearing palette/extras legacy keys) and setting the browser
`colorScheme`. The script checks `data-appearance` / `data-appearance-scheme`
on `<html>` and records a warning in the manifest if they do not match. If the
app changes those keys, update the constants at the top of the script and
`lib/appearance.ts`.

## Output

```text
apps/web/screenshots/yord/
  manifest.json
  yord-dark/
    mobile/
      home.png
      login.png
      unlock.png
      app.png
      app-settings.png
      app-sources.png
      app-rules.png
      app-saved.png
    desktop/...
  yord-light/
    mobile/...
    desktop/...
```

Each capture entry in `manifest.json` records the requested route, final path
(the client may redirect `/` and protected routes), HTTP status, applied
appearance/scheme, any theme mismatch warnings and page errors. Routes that
redirect away because auth is missing or the vault is already unlocked are
listed under `skipped` with the reason.

## Authentication

Without auth, `/` and `/login` are captured; `/unlock` and `/app*` are skipped
without navigating because the web client keeps its bearer token in
`sessionStorage` (`ppipac.session.v1`), not in a cookie.

Pick one of these for authenticated captures:

1. **Credential login (optional PIN)**

   ```sh
   PPIPAC_USERNAME=owner PPIPAC_PASSWORD='…' PPIPAC_PIN='…' \
     node scripts/capture-web-yord.mjs
   ```

   The script signs in once on `/login`, unlocks with the PIN if needed, then
   reuses the resulting session/cookies. It never logs or writes credentials.
   If the vault is encrypted and `PPIPAC_PIN` is omitted, `/unlock` can be
   captured; `/app*` will be skipped because the vault stays locked.

2. **Stored session JSON** (`PPIPAC_SESSION_FILE` or `PPIPAC_SESSION_JSON`)

   Export the value of `sessionStorage["ppipac.session.v1"]` from an
   authenticated tab (e.g. DevTools → Application → Session storage) into a
   JSON file, or save `{"sessionStorage": {"ppipac.session.v1": "<value>"}}`.
   Keep it private (`chmod 600`), treat it as a secret, and do not commit it.

3. **Playwright storage state** (`--storage-state <file>` / `PPIPAC_STORAGE_STATE`)

   Covers cookies and `localStorage`, but not `sessionStorage`. Combine with a
   session JSON when the server needs both, or use it for cookie-based flows.
   Credentials/env take precedence when supplied.

**Unlock screen caveat:** `/unlock` only renders while the server reports the
vault as locked. An already-unlocked session redirects `/unlock` to `/app`;
use a signed-in-but-locked session (e.g. credentials without `PPIPAC_PIN`) to
capture that screen, and a separate unlocked session/run for `/app*`.

## Verification and troubleshooting

```sh
node --check scripts/capture-web-yord.mjs
```

- `SKIP: Playwright Chromium is not installed` — run `npx playwright install
  chromium` in `apps/web` (or pass `--executable-path`).
- `web server is not reachable` — start the server on the chosen port or pass
  `--base-url`.
- `skip - … not authenticated` — supply credentials or `PPIPAC_SESSION_FILE`.
- `warn: expected data-appearance=…` — the storage key or boot script changed;
  check `lib/appearance.ts`.
- Screenshots are written only after the browser and server checks pass; safe
  to run repeatedly (files are overwritten).
