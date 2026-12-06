<!-- Co-created by ai DeepSeek V4.1 Flash 1017 -->

# Cookies and local storage

> **Template, not legal advice.** This notice describes what the stock ppipac
> clients store on a device. If the operator adds analytics, embeds third-party
> content, or changes the clients, this notice must be updated.

**Instance:** `<https://your-instance.example>` · **Last updated:** `<YYYY-MM-DD>`

## Summary

- The stock clients set **no advertising or tracking cookies**.
- The stock server sets **no cookies** for its API. Authentication uses an
  opaque bearer token.
- The web client uses **`sessionStorage`** for the session token and drafts.
- The mobile client uses the **OS keychain/keystore** (iOS Keychain, Android
  Keystore) for the session token and wrapped vault, and SQLite for caches and
  local preferences.
- The desktop client stores its session token in a private `0600`
  configuration file and caches conversation data in a local SQLite database.
- This storage is **strictly necessary** to provide the service the user asked
  for (login state, local preferences, offline cache). It is not used to track
  users across sites or build advertising profiles.

Because no non-essential cookies or trackers are used, the stock web client
does not show a cookie-consent banner. That is not a promise that a banner is
never needed: if the operator adds anything non-essential, they must reassess
and obtain consent where required.

## Web client (`apps/web`)

| Storage | Key / name | Contents | Purpose | Lifetime |
| --- | --- | --- | --- | --- |
| `sessionStorage` | `ppipac.session.v1` | Session token, username, the **public** vault document (wrapped DEK and verifier), a user snapshot, lock state, expiry | Keep the tab signed in and render the shell | Until the tab closes, logout, or token expiry |
| `sessionStorage` | `ppipac.returnTo.v1` | A same-origin path | Return the user to the page they wanted after login | Cleared when consumed |
| `sessionStorage` | `ppipac.draft.*` (implementation key) | Unsent composer text | Preserve a draft in the tab | Until the tab closes or the draft is sent/cleared |
| `localStorage` | `ppipac.search.recent` | Up to five recent search strings | Local search convenience | Until cleared by the user/browser |

Notes:

- The session token is **not** placed in a persistent cookie and **not** placed
  in `localStorage` by the stock client.
- The vault PIN and the unwrapped DEK are **never** written to web storage. The
  wrapped DEK is public key material; the PIN and DEK stay in memory.
- The web client does not register a service worker in the stock build.
- The Next.js app itself does not set analytics or marketing cookies. The
  operator's reverse proxy, CDN, or hosting platform may add its own; those are
  outside the stock software and must be disclosed by the operator.

## Mobile client (`apps/mobile`)

| Storage | Contents | Purpose | Notes |
| --- | --- | --- | --- |
| SecureStore (iOS Keychain / Android Keystore) | Session token, user, wrapped vault | Keep the device signed in and able to unlock | Not AsyncStorage; not plain SQLite |
| SQLite key-value store (`expo-sqlite/kv-store`) | Server URL, sync cursor, last sync time, local chat preferences, drafts | Remember the instance and local UI state | Server URL is not a secret |
| SQLite query cache | Chat list, chats, messages, bootstrap, accounts, sources, WhatsApp status | Paint the last state on a cold launch and work briefly offline | Hydration ignores entries older than 24 hours; cleared on logout |
| App file system / cache | Downloaded media and exports the user requests | Show and share media | Controlled by the OS and the app's cache settings |

On web builds of the mobile app, SecureStore falls back to `sessionStorage`;
the token is still not stored in `localStorage`.

## Desktop client (`apps/desktop`)

| Storage | Contents | Purpose | Notes |
| --- | --- | --- | --- |
| `desktop.json` (platform config directory) | Server URL, session token, username, public vault, user snapshot, reduced-motion preference | Restore a signed-in, locked session | Written with `0600` permissions on Unix; the DEK and PIN are never stored |
| `cache.sqlite3` (platform data directory) | Cached chats, messages, contacts, accounts | Instant startup and offline display | A local cache, not the source of truth |
| Media cache / exports | Downloaded media bytes and conversation exports the user requests | View and export content | Stored in the platform cache/data directories |

## Why this is "strictly necessary"

Under the EU ePrivacy rules, storage that is strictly necessary to provide an
information-society service requested by the user does not require consent.
The stock clients use storage only for:

- authenticating the user and keeping the session;
- remembering the user's own local preferences and drafts;
- caching data the user already has access to, so the app works offline;
- protecting the vault by keeping the PIN and DEK out of persistent storage.

No storage is used for cross-site tracking, advertising, profiling, or selling
data. There is no telemetry.

## How to clear local data

- **Web:** close the tab (clears `sessionStorage`), or use the browser's site-data
  controls to clear `localStorage` as well. Logging out revokes the server-side
  session.
- **Mobile:** log out in the app, then clear the app's storage in the OS
  settings, or uninstall the app. Uninstalling removes the keychain entry on
  most platforms; check your OS behaviour.
- **Desktop:** log out, then delete `desktop.json`, `cache.sqlite3`, and the
  media/export directories in the platform config, data, and cache folders.

Clearing local data does not delete data on the server. Ask the operator for
server-side erasure.

## If the operator adds third-party services

Before adding any of the following, update this notice and, where required, add
a consent mechanism:

- analytics or crash reporting;
- embedded videos, maps, fonts, or scripts loaded from a third-party domain;
- advertising or social widgets;
- session replay or heatmaps;
- CDNs that set cookies;
- any cookie that is not strictly necessary.

The stock software deliberately avoids these. See [PRIVACY.md](PRIVACY.md) for
the data-protection overview.
