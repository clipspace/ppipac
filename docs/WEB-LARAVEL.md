<!-- Co-created by ai DeepSeek V4.1 Flash 1017 -->
# Can the ppipac web client be rebuilt in Laravel?

An engineering answer, not a sales pitch. Scope: replace `apps/web` (Next.js) with a
Laravel application while `apps/server` (Rust/Axum) stays the backend. Nothing in
this document is implemented; it is a decision document.

Numbers are taken from `HEAD` = `e790ddd` on `beta` (2026-12-13 18:07 +0100).
`apps/web` had uncommitted edits from another session while this was written, so
line counts are quoted from `git show HEAD:<path>`, not the working tree.

## Verdict first

**Don't port. Stay on Next.js.** Nothing in `apps/web` *requires* Node at runtime — the app
is client-rendered browser JavaScript with 31 `next/*` imports — so a port is technically
possible.
It is also a ~90–154 person-day rewrite of 26,621 lines whose only measurable product
is the same UI with a slower build pipeline and one more runtime to operate.

If the actual driver is "I don't want a Node server in production", the cheap move is a
**static export** of the existing Next app (3–5 pd, §4.3), not a PHP rewrite. If a real
driver appears later (a PHP admin panel, or the web client must be maintainable by a PHP
developer), then the only sane shape is **Inertia 3 + React inside Laravel**, which keeps
the 12,799 lines of components and the crypto in JavaScript — not Blade, not Livewire.

The single biggest risk if we do port: **the unlock flow**. A PHP-hosted session moves the
DEK and the vault PIN into a different trust boundary; any drift in Argon2id parameters or
AAD bytes turns a correct PIN into `wrong_pin` and locks the user out of their own data with
no recovery path. Details in §4.2.

---

## 1. What `apps/web` is today

### 1.1 Size, shape, toolchain

Next.js 16.5.0 App Router, React 19.3.1, Tailwind CSS 4.3.5, TypeScript 5.9.3, Node 20.19
(`apps/web/package.json`). No `next/image`, no `middleware.ts`, no service worker.

| Area | Files | Lines (TS/TSX) |
| --- | --- | --- |
| `app/` routes + layout | 18 | 2,795 |
| `components/` | 42 | 12,799 |
| `lib/` (incl. 16 test files) | 50 | 10,998 |
| — of which locale dictionaries (`lib/i18n/locales/*.ts`) | 10 | 3,726 |
| — of which tests (`*.test.ts`) | 16 | 2,114 |
| **Total** | **113** | **26,621** |
| `app/globals.css` (theme tokens + utilities) | 1 | 301 |

For scale: the Rust server is 30,833 lines (`apps/server/src`, `api/mod.rs` alone is 14,330),
the API contract is `packages/contracts/openapi.yaml` (4,413 lines). The web client is
roughly the same size as the entire backend.

Next-specific coupling is thin and greppable:

| Import | Count |
| --- | --- |
| `next/link` | 17 |
| `next/navigation` | 13 |
| `next/font/google` | 1 |
| **Total in 25 of 113 files** | **31** |

47 files carry `"use client"`. Of the 18 TS/TSX files under `app/`, only 7 are server
components: `app/layout.tsx`, the three `app/legal/*` files, `app/manifest.ts`,
`app/not-found.tsx`, and `app/app/chat/[id]/page.tsx` (a server wrapper around a client
`<Workspace>`).
**Every screen that matters is client-rendered.** Next is being used as a file router and a
build tool, not as an SSR engine.

### 1.2 Routes

| Route | File | Lines | Rendering | What it does |
| --- | --- | --- | --- | --- |
| `/` | `app/page.tsx` | 25 | client | Redirect switch: `/setup`, `/app`, `/unlock`, `/login` |
| `/setup` | `app/setup/page.tsx` | 377 | client | First-run: domain, owner, user limit, storage mode, vault creation |
| `/login` | `app/login/page.tsx` | 118 | client | Username + password; auto-unlocks password-wrapped vaults |
| `/register` | `app/register/page.tsx` | 213 | client | Sign-up incl. PIN strength, `registration_closed` handling |
| `/unlock` | `app/unlock/page.tsx` | 120 | client | PIN unlock; derives KEK in the browser |
| `/app` | `app/app/page.tsx` | 12 | client | `<RequireAuth><Workspace chatId={null}>` |
| `/app/chat/[id]` | `app/app/chat/[id]/page.tsx` | 20 | server | Same workspace, deep-link + `?message=` jump target |
| `/app/sources` | `app/app/sources/page.tsx` | 53 | client | Source/account list |
| `/app/settings` | `app/app/settings/page.tsx` | 237 | client | Preferences, instance admin, auto-lock, export |
| `/app/saved` | `app/app/saved/page.tsx` | 227 | client | Starred messages |
| `/app/rules` | `app/app/rules/page.tsx` | 1000 | client | Rule builder: conditions, actions, dry-run preview, run log |
| `/legal` | `app/legal/page.tsx` | 55 | server | Index of legal documents |
| `/legal/[slug]` | `app/legal/[slug]/page.tsx` | 73 | server | Renders `docs/legal/*.md` at build time (5 docs, 2,928 lines) |
| `/manifest.webmanifest` | `app/manifest.ts` | 32 | server | PWA manifest (no offline support) |
| `error` / `not-found` | `app/error.tsx`, `app/not-found.tsx` | 38 / 27 | client/server | Error + 404 shells |

Dominant components by size (`components/`): `workspace.tsx` 1,357, `connections-panel.tsx`
1,090 (at HEAD; 1,218 in the dirty tree), `composer.tsx` 800, `providers.tsx` 660,
`message-item.tsx` 622, `details-drawer.tsx` 613, `media-view.tsx` 601, `chat-list.tsx` 579,
`conversation.tsx` 552, `command-palette.tsx` 523, `preferences-panel.tsx` 423,
`status-spine.tsx` 414, `ui/icons.tsx` 398.

### 1.3 API surface actually wired

`lib/api.ts` (1,129 lines) is a hand-written client over `packages/contracts`. It calls
**72 distinct method+path pairs** plus one WebSocket. Base path `/api/v1`, origin from
`NEXT_PUBLIC_API_URL` (empty = same origin, which is how a deployed instance works:
Caddy proxies `/api/*` to the Rust server).

**Instance / auth (13)**

```
GET    /health                     (auth: false)
GET    /instance
PATCH  /instance
POST   /setup
POST   /auth/register
POST   /auth/username              (availability check)
POST   /auth/login
POST   /auth/unlock                (sends base64 DEK)
GET    /auth/session
POST   /auth/lock
POST   /auth/logout
GET    /preferences
PATCH  /preferences
```

**Chats and messages (14)**

```
GET    /chats                                   ?source&account_id&include_snoozed
POST   /chats/direct
GET    /chats/{id}
PATCH  /chats/{id}
POST   /chats/{id}/snooze
DELETE /chats/{id}/snooze
GET    /chats/{id}/messages                     ?before&limit&include_deleted&thread_id
POST   /chats/{id}/messages
PATCH  /messages/{id}
DELETE /messages/{id}                           ?for_everyone
POST   /messages/{id}/reveal
POST   /messages/{id}/viewed
POST   /chats/{id}/read
POST   /chats/{id}/typing
```

**Sources and bridge accounts (10)**

```
GET    /sources
GET    /accounts
POST   /accounts
PATCH  /accounts/{id}
DELETE /accounts/{id}
POST   /accounts/{id}/start
POST   /accounts/{id}/stop
POST   /accounts/{id}/logout
POST   /accounts/{id}/login/start
POST   /accounts/{id}/login/verify
```

**Polls, reactions, search (9)**

```
POST   /chats/{id}/polls
GET    /messages/{id}/poll
POST   /messages/{id}/vote
POST   /messages/{id}/poll/close
POST   /messages/{id}/react
POST   /messages/{id}/star
GET    /messages/starred
GET    /search
GET    /messages/{id}/context
```

**Rules (9)**

```
GET    /rules          POST /rules          GET /rules/{id}
PATCH  /rules/{id}     DELETE /rules/{id}   POST /rules/{id}/enable
POST   /rules/reorder  POST /rules/preview  GET  /rules/{id}/runs
```

**Scheduled messages and reminders (9)**

```
GET/POST   /scheduled              PATCH/DELETE /scheduled/{id}
POST       /scheduled/{id}/retry   POST /messages/{id}/remind
GET        /reminders              PATCH/DELETE /reminders/{id}
```

**Media, export, WhatsApp (8)**

```
POST   /media                    (XHR + upload progress, 120 s timeout)
GET    /media/{id}               (?reveal=1)
GET    /media/{id}/thumbnail
GET    /export                   ?include_deleted&include_media   (blob download)
GET    /whatsapp/status
POST   /whatsapp/session
POST   /whatsapp/logout
GET    /whatsapp/contacts
```

**WebSocket (1)**: `GET /api/v1/ws?token=<bearer>`.

Five client methods are declared but unused by any component: `getChat`, `getRule`,
`messageContext`, `health`, `whatsappContacts`. They still count as surface a port must
keep working, because the contract is shared with desktop and mobile.

Note what the web client does **not** use: `/bootstrap` and `/sync`. The "one request paints
the chat list" fast path is the desktop/mobile path (`apps/desktop/crates/core/src/api.rs`);
the web client loads `/chats`, then `/chats/{id}/messages?limit=50`, then refetches on
WebSocket reconnect (§1.6).

### 1.4 Auth, session, token handling

* **Bearer tokens only.** The server issues `pp_<base64url>` tokens
  (`apps/server/src/auth/mod.rs:32,979`), stores only a hash, TTL 30 days
  (`SESSION_TTL_DAYS`, `config.rs:118`). No cookies exist anywhere in the auth path.
* **Token lives in `sessionStorage`**, not a cookie: key `ppipac.session.v1`
  (`lib/storage.ts`), holding `{token, username, vault, user, locked, expiresAt}`.
  Consequence, and it is deliberate and user-visible: the session is per-tab and dies with
  the tab. The UI says so — `lib/i18n/locales/en.ts:231`: "The session token lives in this
  tab's sessionStorage and is forgotten when the tab closes."
* **CORS** allows a configured origin list, `Authorization` + `Content-Type`, and
  `allow_credentials(true)` (`apps/server/src/api/mod.rs:66-76`).
* **401 and 423 are global side effects**: `lib/api.ts` calls `onUnauthorized` →
  `invalidateSession()` and `onLocked` → `serverLocked()`; both are wired by the auth
  provider (`components/providers.tsx`, 660 lines).
* **Offline tolerance**: on boot the stored session is used to paint the shell; if
  `/auth/session` is unreachable, the last known user is kept so the workspace can show an
  honest "server unreachable" state instead of a login form that cannot submit
  (`providers.tsx:restore effect`).
* **Vault lock is server-driven too**: the server keeps an in-memory unlock registry with a
  15-minute idle timeout (`UNLOCK_IDLE_MINUTES`, `auth/mod.rs` `UnlockRegistry`) and
  broadcasts `vault.locked` / `vault.unlocked` over the WebSocket.

### 1.5 Vault crypto performed in the browser

Two copies of the same implementation: `apps/web/lib/crypto.ts` and
`packages/client-core/src/vault.ts` (both 307 lines, explicitly "keep in lockstep").
The Rust desktop client reimplements it a third time.

Format (`v1`):

| Element | Value |
| --- | --- |
| KDF | Argon2id, `m_cost=19456` KiB, `t_cost=2`, `p_cost=1` (OWASP interactive) |
| Salt | 16 random bytes |
| KEK | Argon2id(PIN or account password, salt) → 32 bytes |
| Wrap | XChaCha20-Poly1305, 24-byte nonce, key = KEK |
| AAD | `ppipac:v1:vault:<username>` |
| DEK | 32 random bytes, stored as `nonce‖ciphertext‖tag` in `wrapped_dek_b64` |
| Verifier | `HMAC-SHA256(DEK, "ppipac:v1:verifier:<username>")` in `verifier_b64` |
| Wrong PIN | AEAD open fails → local `wrong_pin`; no server round-trip |

The PIN/password never leaves the browser for vault purposes. On successful unlock the raw
DEK is sent to `POST /auth/unlock` and kept **in server memory** (`UnlockRegistry`), which is
how the server can decrypt message fields and bridge credentials while the vault is open.
Message-field AAD is `ppipac:v1:<username>:<field>:<record_id>`
(`apps/server/src/crypto/mod.rs:105-111`).

So the honest security statement today: the DEK reaches the server; the PIN does not.

**I verified primitive parity**, because this is the make-or-break claim for a PHP port. On
this host, libsodium 1.0.18 (the exact library PHP's `sodium` extension wraps) and the
`@noble/*` code the web client runs produce **byte-identical** output for the same
PIN/salt/DEK/nonce/AAD:

```
kek       064401872f712d299da5dc8fb3058e4af259cf62e8c3d78419ee23295cc88a19
wrapped   2c266977ec36284485128a56a1c22bd02da077383055d850b9c11939534789d5
          52b61021904b3390c33ffb26d7f09c38
verifier  cdf8c762c1f06a42640581a028b5255fce71ab0e5138e0e4c52456a72c9d9673
```

Reproduction scripts are in the appendix. Caveat: PHP is not installed on this machine
(`php not found`, `composer not found`), so I exercised libsodium through `ctypes`, not
through `ext/sodium`. The two call the same functions.

### 1.6 Realtime

`lib/ws.ts` (70 lines) + `components/realtime-provider.tsx` (241 lines):

* URL: `ws(s)://<origin>/api/v1/ws?token=<bearer>` — **the token goes in the query string**
  (the server validates it before the upgrade so a missing token yields 401, not 426,
  `apps/server/src/ws/mod.rs`).
* Liveness: client sends `{"type":"ping"}` every 20 s; a connection with no traffic for 55 s
  is closed. Reconnect: exponential backoff `1s·2^(n-1)`, capped at 30 s, +0–500 ms jitter.
* Events are **hints, not a log**: `ready` resets the attempt counter and bumps `readyCount`;
  `workspace.tsx:209` refetches the chat list whenever `readyCount` increases. `message.*`,
  `chat.*`, `whatsapp.status`, `whatsapp.qr`, `vault.locked/unlocked`, `error` are dispatched
  to subscribers.
* The socket only exists while `status === "unlocked"`; both lock paths (client lock, server
  idle lock) tear it down.

### 1.7 OTA / downloads

The web client has **no** OTA or download endpoint. Android self-update is served by the Rust
server (`apps/server/src/downloads.rs`, 219 lines: `GET /downloads/latest.json`,
`GET /downloads/{file}.apk`, with traversal and symlink guards) and, in the Caddy example, by
a static `/downloads/*` root plus a `/dl` 302 (`deploy/Caddyfile.example`). A Laravel port
must leave both alone: they are same-origin paths that must keep resolving, and APK streaming
through PHP-FPM would be strictly worse.

The only "app delivery" thing the web client owns is `app/manifest.ts` (PWA manifest,
`start_url: /app`) and the brand assets in `public/brand/**` (SVGs, plus generated PNG icons
referenced by `app/layout.tsx`).

### 1.8 i18n

Custom, no library: `lib/i18n/{index,locales,provider}.ts`, 10 locales (`en, cs, de, es, fr,
it, pl, pt, ru, uk`), **284 keys** in `en.ts`, 3,726 lines of dictionaries total. Detection is
client-only (`localStorage "ppipac.locale"` → `navigator.languages` → `en`) and the provider
starts from `initialLocale="en"` to keep the first paint deterministic — i.e. a non-English
user sees one English frame before hydration. `setLocale` also sets `<html lang>`.

### 1.9 Theming and design system

One theme, dark only: "green baize ground, cream text, one brass lamp"
(`app/globals.css:1-6`). Tokens are declared in Tailwind 4's `@theme` block
(`--color-paper #131f1a`, `--color-ink #f2ede0`, `--color-signal #d9a441`, …), 301 lines total
including hand-written utilities. Typefaces are Bricolage Grotesque + Instrument Sans via
`next/font/google` (self-hosted at build, `public/fonts/` carries the OFL licences). There is
no light mode and no theme switch — so no theming work in a port, just token parity.
1,091 `className="…"` sites across the tree are the real design system.

### 1.10 Tests and tooling

`vitest` 150 tests in 15 files (`lib/**/*.test.ts`), plus `scripts/ui-test.mjs`, a Playwright
script that drives a real instance and writes the screenshots in `apps/web/screenshots/`.
**Honest baseline: 149/150 pass at HEAD.** The failure is
`lib/account-form.test.ts › sign-in modes › requires an explicit risk acknowledgement for
self-bot modes`. Any port starts from a red suite.

---

## 2. What a Laravel port means concretely

### 2.1 Three shapes

**(a) Blade + Livewire 4.** Server-rendered HTML, Alpine for interactivity. Cheapest in PHP
knowledge, most expensive in rebuild: all 12,799 lines of components and 1,091 class sites
get rewritten, and every interaction becomes a round-trip. For a chat UI with optimistic
send and a live socket, this is the worst fit of the three.

**(b) Inertia 3 + React.** Laravel routes/controllers return Inertia responses; React
components stay React; Vite replaces `next build`. This is the answer to "does Laravel do
React?" — **yes**, and this is the only shape where most of the existing client survives:

| Today | Under Inertia |
| --- | --- |
| `next/link` (17) | `<Link>` from `@inertiajs/react` — near 1:1 |
| `next/navigation` `useRouter().replace()` (13) | `router.visit()` / `router.replace()` |
| `app/layout.tsx` metadata | Blade root template + `<Head>` |
| `next/font` (1) | Vite `@fontsource` or self-hosted `@font-face` |
| `"use client"` (47) | deleted — everything is client |
| `lib/api.ts` bearer fetch | unchanged, or pointed at a Laravel proxy (§2.2) |
| WebSocket | unchanged (§2.4) |
| Tailwind 4 | unchanged, Vite instead of PostCSS-in-Next |

**(c) Headless Laravel + the existing SPA.** Laravel becomes an API/BFF only. This is 20
lines of work and gains nothing — the Next app is already a client of the Rust API.

If we port at all, (b) is the only defensible shape.

### 2.2 Server-side session vs the existing bearer model

The Rust server has no cookie auth (`auth/mod.rs`, `SESSION_TTL_DAYS`). Two options:

**B1 — Laravel as BFF (recommended if porting).** Browser ↔ Laravel with a normal Laravel
session cookie (HttpOnly, SameSite=Lax, CSRF token). Laravel keeps the `pp_…` bearer token in
the server session and adds `Authorization` on the way to Rust. Costs:

* Every JSON call becomes two hops (browser → php-fpm → Rust). On a single box that is
  ~1–3 ms of PHP overhead per call plus a worker occupancy of the full upstream latency.
* **Media is the problem.** `GET /media/{id}` and `GET /media/{id}/thumbnail` require a bearer
  header; `POST /media` is an XHR upload with a 120 s timeout and progress events. Through a
  BFF those bytes go through PHP-FPM. Either proxy (memory + `client_max_body_size` +
  `fastcgi_read_timeout` tuning, and an aborted upload burns a worker) or add a signed-URL
  endpoint to the Rust server — a backend change, outside the scope of a frontend port.
* The token now sits at rest in the session store, so a compromise of Laravel's storage is
  now as bad as a compromise of a user's browser. Today the token only ever exists in a
  `sessionStorage` slot of an open tab.
* Logout semantics change: today closing the tab signs you out; with a cookie you must keep
  the old behaviour deliberately (session cookie, no persistent lifetime).

**B2 — Keep the bearer token in JS, use Laravel only for HTML.** Then Laravel renders
`/legal`, `/login`, … but the SPA still fetches Rust directly with a token from
`sessionStorage`. Two auth systems live side by side during migration: cookie + CSRF for PHP
routes, bearer for API and WS. This is the pragmatic intermediate, but it means the login
page must be able to hand the token to the SPA — see the handoff problem in §3.1.

Either way, **CORS stays exactly as it is** (`api/mod.rs:66`); same-domain Caddy routing means
no new origin needs whitelisting for the cookie path, but `WEB_ORIGIN` must list both the old
and the new frontend during the transition.

### 2.3 Where the vault crypto would run

PHP has the primitives, but not the defaults you want, and the placement is a design decision,
not a port.

What PHP actually provides (verified against php.net, not memory):

| Need | PHP API | Notes |
| --- | --- | --- |
| XChaCha20-Poly1305 | `sodium_crypto_aead_xchacha20poly1305_ietf_encrypt(string $message, string $additional_data, string $nonce, string $key)` | PHP ≥ 7.2, ext/sodium. 24-byte nonce, 32-byte key, first-class AAD. **Argument order differs from the C library** |
| Argon2id → 32-byte key | `sodium_crypto_pwhash(int $length, string $password, string $salt, int $opslimit, int $memlimit, int $algo)` | salt **exactly 16 bytes**, `memlimit` **in bytes**, and you must pass `SODIUM_CRYPTO_PWHASH_ALG_ARGON2ID13` explicitly — the "default" constant is not a promise across libsodium versions |
| HMAC-SHA256 verifier | `sodium_crypto_auth_hmacsha256` / `hash_hmac('sha256', …)` | trivial |
| OpenSSL | `openssl_encrypt` | **cannot** do XChaCha20: OpenSSL 3 has `chacha20-poly1305` with a 12-byte nonce only. Sodium is not optional here |

Three hard constraints that a PHP implementation must respect:

1. **`p_cost` must be 1.** libsodium's `crypto_pwhash` fixes parallelism to 1. The vault shape
   check accepts `p_cost ≥ 1` (`crypto.ts:assertVaultShape`). Every vault created today uses
   `p_cost = 1`, so this is fine **until** a vault with a different value exists — then PHP
   cannot reproduce it and that user is locked out. Any port must reject `p_cost != 1`
   loudly rather than silently derive the wrong key.
2. **`memlimit` is bytes**: `m_cost * 1024`. And libsodium enforces a minimum; a vault with
   `m_cost = 8` (the lowest the validator allows) sits exactly on that boundary and needs a
   test.
3. **`opslimit` is the pass count** (`t_cost`). Confirmed empirically: `opslimit=2,
   memlimit=19456*1024` reproduced noble's `t=2, m=19456` byte for byte (§1.5).

Placement options:

| Where the KEK is derived | Security change | Cost |
| --- | --- | --- |
| **Browser** (keep `lib/crypto.ts` / `client-core`) | none — the PIN still never leaves the tab | 0 pd; the crypto module is framework-agnostic and imports nothing from Next |
| **PHP-FPM** | the PIN now transits and is processed by the server; PHP request memory, OPcache, and any `error_log`/APM capture becomes a new exposure; FPM workers block for the derivation (~19 MiB and tens of ms per unlock) | 4–8 pd incl. parity vectors and a `memory_limit`/worker-pool review |
| **Hybrid** (browser tries, PHP fallback) | worst of both: two implementations to keep in lockstep, and the weaker path decides | 8+ pd |

Recommendation: **keep the derivation in the browser**. It is the only part of the client
with a real security property ("the PIN never leaves the tab"), and moving it server-side
buys nothing because the server already receives the DEK.

### 2.4 WebSocket

PHP-FPM cannot hold long-lived connections, and Laravel adds no socket capability by itself.
The realistic options:

| Option | What it is | Verdict |
| --- | --- | --- |
| **A. Plain JS client → Rust `/api/v1/ws`** | ~70 lines (`lib/ws.ts` copied as-is) + a reconnect loop. The Rust hub stays the only source of events | **correct default** — zero new daemons, zero new failure modes, identical semantics |
| B. Laravel Reverb | First-party, Pusher-protocol WebSocket server (ReactPHP, own process). Laravel 13 added a non-Redis scaling driver, per 2026 coverage; scaling is otherwise Redis pub/sub | adds a daemon, a supervisor unit, a Pusher JS client (Echo) in the bundle, **and** still needs something to feed it: events originate in Rust, so Laravel would have to poll or subscribe and rebroadcast. Two hops for no gain |
| C. Sidecar (Go/Rust) proxying WS | pointless — the WS already is a Rust service |

The migration-relevant detail: whoever renders the page must still ship the socket client to
the browser, so realtime is **never** solved by the server-side framework. If we port, we keep
option A verbatim, including the token in the query string and the 20 s/55 s ping policy.

### 2.5 Static assets, fonts, media, downloads

* `public/**` moves to `laravel/public/` unchanged (brand SVGs, generated icons, OFL font
  licences). Vite handles the two typefaces; `next/font`'s self-hosting must be replaced by
  `@fontsource` or checked-in `@font-face` + `.woff2`.
* The CSS is portable as-is: Tailwind 4 with the same `@theme` block, different build tool.
* Media (`/api/v1/media/*`) and downloads (`/downloads/*`, `/dl`) must **stay on the Rust
  server** in the Caddy routing, ahead of any Laravel catch-all. `handle` blocks in Caddy are
  ordered, so this is a routing config, not a code change (`deploy/Caddyfile.example`).
* The web container currently is `node:20-bookworm-slim` running `next start` on :3000
  (`apps/web/Dockerfile`); in a port it becomes `php:8.4-fpm` + nginx/Caddy, or `php artisan
  serve` in dev only. That is a new image, a new healthcheck, a new `opcache` config, and a
  composer install stage — and the first time this repo has ever needed PHP.

### 2.6 What Laravel does not replace

The Rust server (30,833 lines), the bridges, the contracts package (the OpenAPI file is the
source of truth for three clients), and the desktop/mobile clients are untouched. Laravel owns
exactly the 26,621 lines in `apps/web` and nothing else. It also does not remove Next's build
toolchain from CI — unless the port is finished, both pipelines run.

---

## 3. Migration order that keeps the app shippable

### 3.1 The honest constraint: this is not a page-by-page strangler

A chat app's routes are not independent. `/login` → `/unlock` → `/app` share one state
machine: the token (`sessionStorage`), the DEK (`dekRef` in `providers.tsx`), and the socket.
You cannot flip `/login` to Laravel while `/app` stays on Next without answering "how does the
PHP-issued token reach the Next SPA?" — the only clean answer is a one-time handoff code the
SPA exchanges at `POST /auth/exchange`, **which is a new endpoint in the Rust server**.

So the real split is *static shell* vs *the workspace*, and the workspace flips in one step.

| Step | Ships | Risk | Rollback |
| --- | --- | --- | --- |
| 0 | Parity harness: pinned vault vectors (§1.5) as fixtures in both languages, a contract test that replays all 72 endpoints, and a Playwright screenshot baseline | none | n/a |
| 1 | Laravel serves `/legal/**` (reads the same `docs/legal/*.md`, 2,928 lines) + `manifest` + brand assets. Caddy `handle /legal/*` → php-fpm, everything else → Next | none (no auth) | delete one Caddy block |
| 2 | Laravel serves `/`, `/login`, `/register`, `/setup`, `/unlock` with a real session cookie **and** the token handoff endpoint added to Rust; `/app*` still Next | medium — first auth split | Caddy block swap |
| 3 | Laravel + Inertia serves the whole workspace (`/app`, `/app/chat/[id]`): chat list, conversation, composer, media, polls, threads, realtime | high — this is ~60% of the effort and all of the regressions | Caddy block swap |
| 4 | Secondary pages flip one at a time, same-origin, no CORS work: `/app/settings`, `/app/saved`, `/app/sources`, `/app/rules` | low | per-route block |
| 5 | Delete Next: `apps/web/`, its Dockerfile, its CI job, `next.config.ts`, and the `NEXT_PUBLIC_API_URL` split-origin mode | low | revert the PR |

Cookies vs tokens across steps 2–4: two auth mechanisms coexist. Keep them strictly separated
by path — PHP routes use the cookie + CSRF, anything still on Next uses bearer — and never let
a PHP page read the bearer token out of `sessionStorage` (that would require JS on a
server-rendered page and reintroduce the XSS surface cookies were meant to reduce).

CORS: same-origin throughout (Caddy in front, one domain), so nothing new needs whitelisting.
`WEB_ORIGIN` must temporarily list two upstreams; the current value is a list already
(`state.config.web_origins`, `api/mod.rs:67`).

### 3.2 What cannot be ported 1:1 and must be redesigned

1. **Per-tab session identity.** Today: a token in one tab's `sessionStorage`, gone when the
   tab closes, advertised to the user in ten languages. A cookie makes the session
   browser-wide. Any port must either keep a session-scoped cookie deliberately or accept a
   silent behaviour change in the product's privacy story.
2. **Where the DEK lives.** Today: a `useRef` in `providers.tsx` (browser memory, per tab) and
   the Rust `UnlockRegistry` (server memory, 15 min idle, broadcast as `vault.locked`).
   A PHP session adds a third place to hold state and a tempting fourth (the session store).
   Rule for the port: the DEK stays in browser memory + Rust registry; PHP never persists it.
3. **Optimistic send and the message store.** `lib/message-store.ts` (133 lines) merges
   optimistic rows with server rows and dedupes by id; paging is cursor-based
   (`?before`, `limit=50`) with scroll anchoring in `workspace.tsx`. Inertia+React keeps this
   nearly verbatim. Blade/Livewire cannot: every send becomes a request/response with a
   visible round-trip, and scroll position becomes server state.
4. **Realtime subscription topology.** Components call `useRealtime().subscribe(handler)`;
   `workspace.tsx` refetches on `readyCount`. Reimplementing "refetch everything after
   reconnect" in a server-rendered model means either polling or a JS socket anyway (§2.4) —
   i.e. PHP cannot own this, so don't try.
5. **Preferences cache.** `lib/use-preferences.ts` is a module-scope store
   (`useSyncExternalStore`) so 500 message rows don't each fetch the preference map. Server
   rendering changes the shape of this problem (props instead of a store) but the caching
   discipline must survive or the UI gets slower.
6. **i18n.** Laravel's translator wants PHP arrays and server-side locale negotiation; the
   current dictionaries are TS modules with 284 keys × 10 locales and client-side detection.
   Mechanical (2,840 strings) but not free, and the "no flash of English" behaviour would
   actually improve — one of the few genuine wins.
7. **Media auth.** Header-authenticated blobs + XHR upload progress do not fit a cookie page
   without a proxy or a new signed-URL endpoint (§2.2).
8. **The design system.** 1,091 className sites and a 301-line token file: portable only as
   text. Any markup rewrite re-opens visual QA, and the repo has screenshot baselines that
   will all need re-approving.

---

## 4. Effort, risk, recommendation

### 4.1 Person-days

Assumes one developer who knows React **and** Laravel, the Inertia shape (§2.1b), crypto kept
in the browser, realtime kept against Rust, and "feature parity, no redesign" as the goal.
Ranges are honest, not padded: the low end assumes no surprises, the high end assumes media and
realtime regressions.

| Area | Basis | pd |
| --- | --- | --- |
| Skeleton: Laravel 13 app, Vite, Tailwind 4 tokens, php-fpm image, compose + Caddy split, CI | — | 3–5 |
| Legal + manifest + brand assets | 185 lines pages, 2,928 lines markdown | 2–4 |
| Inertia+React glue: root Blade, providers, router, toasts, error/404 | 31 `next/*` imports, `providers.tsx` 660 | 5–8 |
| Auth pages: setup/login/register/unlock/lock | 828 lines | 6–10 |
| Auth plumbing: cookie session, CSRF, token handoff, 401/423 hooks | `lib/api.ts` 1,129 | 5–8 |
| Vault crypto kept in JS + parity fixtures + PHP-side validators | `crypto.ts` 307 ×2 | 3–5 |
| Realtime client port | `ws.ts` 70, `realtime-provider.tsx` 241 | 1–3 |
| Workspace shell + chat list + conversation state | `workspace.tsx` 1,357, `chat-list.tsx` 579 | 10–16 |
| Conversation, message item, composer, threads | 552 + 622 + 800 + 200 | 13–22 |
| Media, view-once, polls | `media-view.tsx` 601, `poll-*` 536, `lib/polls.ts` 205 | 6–9 |
| Sources/accounts + connections panel | 1,090 (+533 lib) | 7–12 |
| Settings, preferences, instance admin, export | 237 + 423 + 269 + 82 | 5–8 |
| Saved + rules builder | 227 + 1,000 | 8–14 |
| Scheduled + reminders + command palette | 367 + 523 + lib | 4–7 |
| i18n migration (284 keys × 10) | 3,726 lines | 3–5 |
| Design token parity + visual QA | 301 CSS, screenshot baselines | 3–6 |
| Test port + Playwright parity run | 150 tests, 2,114 lines | 6–12 |
| **Total** | | **≈90–154** |

Read that as **~4–7 months of one person**, or 2–3 months of two people who do not block each
other (they will, on the workspace). For reference, the hybrid minimum — steps 0–2 only,
Laravel serving `/legal` + the auth pages while the SPA stays on Next — is **15–25 pd** plus
the token-handoff endpoint in Rust, and leaves you with two frontends and two auth systems
forever.

### 4.2 Risks

1. **Crypto/state parity → user lockout (highest).** Three implementations already exist
   (`apps/web/lib/crypto.ts`, `packages/client-core/src/vault.ts`, the Rust client). Adding a
   PHP one, or moving derivation to PHP, means a fourth chance to get AAD bytes, Argon2
   parameters, or base64 padding wrong. The failure mode is not an exception — it is
   `wrong_pin` on a correct PIN, with the data still encrypted and **no recovery path**
   (the UI states there is none). libsodium's fixed parallelism makes `p_cost > 1` vaults
   unrepresentable; libsodium's `memlimit` floor nearly collides with the vault's minimum
   `m_cost`. Mitigation: fixture vectors in CI, and refuse rather than guess.
2. **Two frontends during the whole migration.** Every design change, every i18n key, every
   preference needs to land twice. The repo's own history shows the surface is still moving
   (dirty tree at HEAD touches `api.ts`, `connections-panel.tsx`, `lib/beta.ts`), which means
   the port target moves while you chase it.
3. **Realtime.** If anyone reaches for Reverb, you get a second event pipeline in front of a
   hub that already works, plus a daemon to supervise. If nobody does, realtime is unchanged —
   which is an argument for not touching it.
4. **Ops burden: PHP-FPM is not free.** Today: 5 compose services, two languages (Rust, Node).
   After: 6–7 services, three languages (Rust, Node-only-for-bridges, PHP), plus composer
   lockfile updates, `opcache` tuning, FPM worker sizing, and a second security-patch stream
   (Laravel 13 support ends 2028-03-17; PHP 8.4 itself has its own EOL clock). Verified on
   this host: `php` and `composer` are **not installed** — the port starts by adding a
   toolchain that does not exist here.
5. **Test baseline is already red.** 149/150. A port cannot use "all tests green" as a gate
   until that test is fixed, in the old code, first.
6. **SEO: irrelevant, and correctly so.** `robots: { index: false, follow: false }`
   (`app/layout.tsx:metadata`) on a self-hosted instance. Server-side rendering buys nothing
   here; the only real win from Blade is first-paint in the visitor's language (§3.2 item 6),
   which a client-side fix in the current app would also achieve for ~1 pd.
7. **Media through PHP** if the BFF proxies blobs: 120 s uploads holding FPM workers,
   `memory_limit` versus attachment sizes, and range requests for video that PHP-FPM serves
   poorly compared to the current Rust streaming path.

### 4.3 Recommendation

**Stay on Next.js.** The client is not Node-bound (31 imports), so this is not a "can't", it is
a "shouldn't": 90–154 person-days to arrive at the same product, with the security-critical
unlock path re-opened and a third runtime added. The genuinely nice outcomes of PHP — server
rendering, no JS router, admin-by-URL — are worth almost nothing for a dark, `noindex`, single-
user, self-hosted chat app whose entire value is an authenticated SPA.

**If the driver is "remove Node from production"** (the only driver I can find that survives
scrutiny), do the cheap thing instead: `output: "export"` on the existing Next app and serve
static files from Caddy. All screens are client-rendered already; the only server pieces are
the 5 legal pages (build-time markdown), `manifest.ts`, and `app/chat/[id]` needing either
`generateStaticParams` or a client-side catch-all route. **3–5 pd, no new runtime, no crypto
change, and the Rust server, WS, media and downloads keep their exact URLs.**

**If a hard requirement for PHP appears later** (e.g. the operator only maintains PHP, or an
admin panel is wanted), then: Inertia 3 + React + Laravel 13, crypto stays in the browser,
realtime stays a plain WebSocket against Rust, media stays on Rust, and the first work is the
parity harness — not a page.

---

## 5. If we do it: skeleton

### 5.1 Directory layout

```
apps/web-laravel/                 # new; apps/web stays until step 5
  app/
    Http/
      Controllers/
        Auth/           LoginController, SetupController, UnlockController
        Legal/          LegalController        (reads ../../docs/legal/*.md)
        Workspace/      WorkspaceController    (Inertia: chats, chat)
        Settings/       SettingsController, SourcesController, RulesController
      Middleware/       HandleInertiaRequests, EnsureVaultUnlocked
      Requests/         (FormRequests mirroring the 72 call shapes)
    Models/             (none for domain data — Rust owns it; User is session-only)
    Services/
      RustApi.php       # the only place that knows the bearer token + base URL
      Vault.php         # shape validation + p_cost/memlimit guards, no derivation
  resources/
    js/
      app.tsx           # Inertia entry
      pages/            # chat, settings, sources, rules, saved, auth
      components/       # moved from apps/web/components (12,799 lines)
      lib/              # api.ts, crypto.ts, ws.ts, i18n/* (26,621 → mostly reused)
    css/app.css         # the 301-line token file, unchanged
    views/app.blade.php # the single Inertia root
  routes/web.php
  docker/php-fpm/Dockerfile
```

Rule: `RustApi.php` is the only file that may know the token, the Rust base URL, and the
`/api/v1` prefix. Nothing else talks to the backend — that keeps step 5 (deleting `apps/web`)
a file move rather than an archaeology project.

### 5.2 Version to pin

**Laravel 13.46.0** (released 2026-12-08; active support to 2027-09-30, security to 2028-03-17),
on **PHP 8.4** (Laravel 13 supports 8.3–8.5). Pin exactly in `composer.json`:

```json
"require": { "php": "^8.4", "laravel/framework": "13.46.*" }
```

Do not use Laravel 12: it reaches EOL on 2027-02-24, i.e. before this document is a year old.
Do not use `sodium_crypto_pwhash`'s `ALG_DEFAULT` constant — pass `ALG_ARGON2ID13`.

### 5.3 Packages

| Package | Why | Notes |
| --- | --- | --- |
| `laravel/framework` 13.46.* | the framework | |
| `inertiajs/inertia-laravel` (v3 line) | server side of Inertia 3 | Inertia 3 shipped 2026-03; React 19 adapter on the client |
| `@inertiajs/react` + `react` 19 + `vite` | client side | reuses `apps/web/components/**` |
| `tightenco/ziggy` | route names in JS | avoids hardcoding URLs |
| `laravel/sanctum` | **not needed** — auth is the Rust bearer token; skip it | avoids inventing a second identity system |
| `laravel/reverb` | **not needed** — see §2.4 A | only if someone insists on Pusher semantics |
| `@noble/ciphers`, `@noble/hashes`, `@scure/base` | vault crypto in the browser | already the pinned versions in `apps/web/package.json` |
| `tailwindcss` 4.3.5, `@tailwindcss/vite` | same tokens, Vite build | |
| `pestphp/pest` | tests | replaces vitest for PHP-side tests; keep vitest for the React unit tests |

Deliberately absent: `breeze`/`jetstream` (they bring their own users table, password resets and
session semantics — all of which the Rust server already owns), and anything that persists
domain data.

### 5.4 First three pull requests

**PR 1 — Parity harness (docs + tests only, no production code).**
Add the pinned vault vector from §1.5 to `packages/client-core/tests/vault-vectors.json` and a
JS test that asserts it; document the `p_cost == 1` / `memlimit` guards; add the Playwright
screenshot baseline to CI; fix `lib/account-form.test.ts` so the suite is green. Exit criterion:
150/150 and a vector file any language can check itself against. *Nothing ships to users, and
this PR is worth doing even if we never port.*

**PR 2 — Static Laravel slice (step 1).** `apps/web-laravel/` with the Laravel 13 skeleton,
php-fpm + Caddy `handle /legal/*` and the manifest route, reading `docs/legal/*.md` (2,928
lines) with the same markdown renderer semantics as `lib/legal-markdown.ts` (323 lines,
already unit-tested — port the tests, not the code, first). Shippable: one Caddy block flips
`/legal` and `/legal/[slug]`. Exit criterion: `/legal/*` renders identically, Next still owns
everything else, rollback is one line.

**PR 3 — The token handoff + auth pages (step 2).** Rust gains
`POST /auth/exchange` (short-lived, single-use code → bearer token) so a PHP-authenticated
user can enter the Next SPA; Laravel gets `/login`, `/register`, `/setup`, `/unlock` with a
session cookie, CSRF, and the vault crypto still running in the browser. Exit criterion: sign
in on PHP, land in `/app` on Next, WebSocket connects with the handed-off token, lock/unlock
still work in both directions. *If this PR feels wrong, that is the signal to stop before
step 3 — which is where the 90–154 days actually live.*

---

## Appendix: reproductions

Parity check (both produce the same three hex strings as §1.5):

```js
// node parity.mjs — needs @noble/ciphers, @noble/hashes installed
const kek = await argon2idAsync(utf8ToBytes("correct horse battery staple"),
  new Uint8Array(16).fill(0x11), { m: 19456, t: 2, p: 1, dkLen: 32 });
const wrapped = xchacha20poly1305(kek, new Uint8Array(24).fill(0x22),
  utf8ToBytes("ppipac:v1:vault:alice")).encrypt(new Uint8Array(32).map((_, i) => i));
// verifier = hmac(sha256, dek, "ppipac:v1:verifier:alice")
```

```
# python3 parity.py — the same calls through libsodium 1.0.18 via ctypes
crypto_pwhash(kek, 32, pin, len(pin), salt, opslimit=2, memlimit=19456*1024, ALG_ARGON2ID13)
crypto_aead_xchacha20poly1305_ietf_encrypt(out, dek, aad, None, nonce, kek)
```

In PHP the same three calls are
`sodium_crypto_pwhash(32, $pin, $salt, 2, 19456 * 1024, SODIUM_CRYPTO_PWHASH_ALG_ARGON2ID13)`,
`sodium_crypto_aead_xchacha20poly1305_ietf_encrypt($dek, $aad, $nonce, $kek)`, and
`hash_hmac('sha256', "ppipac:v1:verifier:$username", $dek, true)` — note the PHP argument order
for the AEAD is `(message, aad, nonce, key)`.

What I did **not** verify: PHP itself (not installed here), a PHP-FPM media proxy under load,
and Inertia 3's React adapter against this component tree. Those are the three things PR 1–3
exist to answer cheaply before step 3 is funded.

---

**Recommendation: stay on Next.js.**
**Single biggest risk if we port anyway: the vault unlock flow — a parameter or AAD drift
produces `wrong_pin` on a correct PIN, and there is no recovery path.**
