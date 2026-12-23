> **Update (2026-12-23, `beta` @ `a2a4670`).** This verdict is a 2026-12-14
> verification snapshot (pinned private client failed at that time). Since then
> Instagram login was reworked (in-app browser session import with `IGT:2`,
> async start/background sync, 30/60 s timeouts, honest still-connecting state;
> see DONE.md 2026-12-20/21, `7d394f2`, `553783b`, `c87090e`, `bbbbfd6`,
> `3698be0`) and the live IG account is connected with chats/messages. Re-run
> this verification before treating the "Verdict" below as current.

# Instagram bridge: what actually works

Status: verification record, 2026-12-14, branch `beta` @ `5186234`.
Scope: `services/bridge-meta` (port 18102), Instagram only. No code changes, no
restarts, no deploys, no real Instagram account used.

## Verdict

**No — Jachym cannot link an Instagram account today.** Not because of a
missing field or a UI bug: the pinned private-API client cannot sign in any
more. Its very first login call, `POST /api/v1/qe/sync/`, returns **404**
before any credential is checked. I reproduced that through the library
directly and through the running bridge's `login/start` (which answers
`{"state":"error","detail":"Instagram sign-in failed. Try again in a minute."}`).

The official Graph path (professional account + Meta token) is wired and
reaches Meta, but it is **not reachable from the app UI** — the app offers only
the user-mode username/password form — and no Instagram account, token or
session exists on this deployment.

## 1. Static checks

Run inside `services/bridge-meta` (standalone package, not a root workspace):

```sh
npx tsc -p tsconfig.json --noEmit   # exit 0, no diagnostics
npx vitest run                      # 8 files, 59 tests, 59 passed
```

Per file: `server` 11, `webhook` 12, `mock` 4, `media` 3, `server-client` 1,
`send` 9, `normalize` 7, `instagram-user` 12.

- **The brief's premise about CI is wrong.** `bridge-meta` is in the CI matrix:
  `.github/workflows/ci.yml:65` runs `npm ci`, `npm run build`,
  `npm run typecheck`, `npm test` for the service. So it is not skipped by CI.
- The real matrix gap is the **end-to-end smoke test**: `scripts/e2e.sh`
  builds and starts only the server plus `services/whatsapp-bridge` (lines
  45-66). No Meta bridge is ever started, so no Instagram path is exercised
  outside unit tests.
- The running deployment is built from this source: `dist/index.js` and
  `dist/instagram-user/session.js` are newer than every file in `src/`.

## 2. What this deployment has live

Read from the host, not from docs:

| Fact | Value | Source |
| --- | --- | --- |
| Meta bridge | up, port 18102, `MOCK_BRIDGES=0` | `/health` 200, `/proc/<pid>/environ` |
| Server | up, port 18090, version 0.4.27 | `/api/v1/health` 200 |
| Server→bridge link | configured | `deploy/.env` `BRIDGE_META_URL=http://127.0.0.1:18102` |
| Bridge allowlist | `http://127.0.0.1:18090` | `deploy/run.sh:70` sets `BRIDGE_ALLOWED_ORIGINS=$INTERNAL_URL` |
| Bridge token | correct (hash-compared, never printed) | `/proc/<pid>/environ` vs `deploy/.env` |
| Linked bridge accounts | **0 rows** | `data/server.db` → `bridge_accounts` |
| Instagram chats/messages | **0** | `data/users/*/messages.db`: all chats are `whatsapp` (316 + 1) |
| Instagram session | **none** | no account exists, so nothing was ever started |

Bridge `/sources` currently advertises only Graph/bot credentials for
Instagram (`app_secret`, `verify_token`, `ig_user_id`, `access_token`). It does
not mention the user-mode username/password form the app actually uses. The
server has its own source table (`apps/server/src/models/mod.rs:896`), so this
is stale metadata rather than a functional bug — but any client that trusted
`/sources` would build the wrong form.

## 3. Is Instagram wired into the app?

Yes, on paper, and only one way in:

- UI: `apps/mobile/app/(app)/accounts.tsx` creates an account with
  `credentials: buildAccountCredentials(..., signInModeFor(source))`, then on
  `status == "connecting"` immediately calls `login/start` and shows the code
  sheet (`accounts.tsx:180-200`).
- `signInModeFor("instagram")` is always `"user"`
  (`apps/mobile/lib/beta.ts:386-392`).
- `credentialFields(..., "user")` filters out every `when: "bot"` field
  (`beta.ts:414-421`), so the **Graph fields are hidden in the app**. A Graph
  account can only be created by calling `POST /api/v1/accounts` directly with
  `"mode": "bot"`.
- Server routes: `POST /api/v1/accounts` → `create_account` →
  `start_account_bridge` (`apps/server/src/api/mod.rs:2528, 2407`), then
  `POST /api/v1/accounts/{id}/login/start|verify` →
  `run_account_login` (`mod.rs:2620, 2636`) → Meta bridge `/login/start|verify`.
- The risk acknowledgement is enforced for Instagram (`beta.ts:447-449`,
  `UNOFFICIAL_SOURCES` includes `instagram`).

There is a stale in-code claim that contradicts the shipping UI:
`apps/server/src/models/mod.rs:896` says *"Instagram's private mobile API no
longer answers (`i.instagram.com` returns 404 for this client), so the only
working sign-in is Meta's official API"* — directly above the user-mode fields
the app still offers. That comment is right about the 404 (see §5) and wrong
about the app.

## 4. Requests actually made (no credentials, read-only)

All against the live bridge on 18102. Token sent in `x-bridge-token`, never
printed.

| Request | Result |
| --- | --- |
| `GET /health` | `{"status":"ok","service":"bridge-meta","version":"0.1.0"}` |
| `GET /accounts/<random>/status` | `disconnected`, 200 — no session exists |
| `POST /login/start` `{}` | 400 `app_secret is required…` (bot default) |
| `POST /login/start` user mode, username only | 400 `Instagram needs a password for the first sign-in, or an existing session` |
| `POST /start` user mode with `session:"not-a-real-session"` | 200, `state:"connecting"`, `last_error:"The saved Instagram session expired…"`, and the **user-mode** capability set (`reactions:false, typing:false, local_polls:false`) |
| `POST /login/start` user mode, non-existent username + dummy password | 200, `{"state":"error","detail":"Instagram sign-in failed. Try again in a minute."}` |
| `POST /start` bot mode with fake Graph token | 200, `state:"error"`, `Meta Graph API request failed (HTTP 401, code 190)` |

The user-mode start path, credential validation, session expiry handling and
capability advertisement are therefore verified against the running service.
The bot/Graph path is verified as far as Meta's edge: it reaches Graph and is
rejected for the fake token, as designed.

No message, reaction, poll, read receipt or login was performed against a real
Instagram account.

## 5. The blocker: `ig.account.login()` is dead upstream

Direct probe with the exact library version the bridge pins
(`instagram-private-api@1.46.1`), using a clearly non-existent username:

```
generateDevice returned
IgNotFoundError: POST /api/v1/qe/sync/ - 404 Not Found;
    at Request.handleResponseError (.../dist/core/request.js:103:20)
    at async QeRepository.sync (.../dist/repositories/qe.repository.js:29:26)
    at async AccountRepository.login (.../dist/repositories/account.repository.js:14:13)
```

`login()` calls `qe.sync()` **before** sending credentials. The bridge's
`InstagramLoginManager.start()` (`src/instagram-user/login.ts:118-125`) does
`generateDevice` → `await ig.account.login(username, password)`, so it dies on
that same call. There is no bypass or flag in this version.

Corroboration:

- npm registry: `instagram-private-api` latest is still **1.46.1**, published
  2024-03-07. No newer release to upgrade to.
- Upstream issue #1329 ("POST /api/v1/qe/sync/ - 302 Found") reports Instagram
  blocking the login procedure; the maintainers' answer is that only login is
  blocked and existing serialized sessions still work.
- The same is visible in-tree: `docs/USER-SESSIONS.md` describes a working
  password sign-in, and `docs/BEEPER-FEATURE-INVENTORY.md:154` already records
  *"unit-tested with fakes, no real account run"* for the 2FA flow.

Consequence: a **existing** session blob might still connect and receive DMs
(the poller does not call `qe/sync`), but nobody can obtain one through ppipac
today, and Jachym has none.

## 6. Capability table

`services/bridge-meta/src/meta/capabilities.ts`. "Unit-tested" means a fake
client/Graph response, not Instagram.

| Feature | User mode (`instagram` + `mode:user`) | Graph bot mode |
| --- | --- | --- |
| Sign-in (password + 2FA/checkpoint) | **Verified live: broken** (`qe/sync` 404) | n/a (token, not login) |
| Start/resume from stored session | Implemented, never exercised live | Verified live to reach Meta; rejected fake token (401/190) |
| Text DMs | Unit-tested only | Unit-tested only (fake Graph) |
| Photos / video | Unit-tested only | Unit-tested only |
| Voice notes | Unit-tested only | Unit-tested only |
| Delete for everyone | Unit-tested only | Unit-tested only |
| Read receipts | Unit-tested only | Unit-tested only |
| Avatars / profile names | Implemented (from inbox payload), unit-tested only | Unit-tested only |
| Reactions | **Not implemented** (rejected) | Unit-tested only |
| Replies / quoted messages | **Not implemented** (`replies:false`) | Unit-tested only |
| Edits | **Not implemented** | **Not implemented** (Graph has no endpoint) |
| Typing indicator | **Not implemented** | Unit-tested only |
| Threads / group management | **Not implemented** (read-only titles) | Not implemented (`threads:false`) |
| Native polls | **Not implemented** | Not implemented by Meta |
| Local ppipac polls | **Not offered** (unvoteable over private API) | Unit-tested end-to-end with the shipped mock |
| View-once / ephemeral | Unit-tested (normalize), never exercised live | Unit-tested (normalize), never exercised live |
| Realtime | No — 5 s inbox polling | Webhook (needs public IPv4 + app review) |

In short: every Instagram *feature* is unit-tested with fakes and **none has
ever been exercised against a real account**, because no session can be
created. The only thing verified live is the failure path.

## 7. What exactly is missing for Jachym

1. **A login that Instagram still accepts.** The pinned library's sign-in is
   blocked upstream. This needs a code change (replace or patch the library);
   it cannot be fixed with credentials.
2. If/when sign-in works: his Instagram **username, password and the 6-digit
   2FA code** (or a checkpoint approval in the phone app). Those are the only
   things only he can supply.
3. For the Graph path instead: a **Meta app**, an **Instagram professional
   account linked to a Facebook Page**, `instagram_manage_messages` Advanced
   Access (App Review + Business Verification), a public webhook reachable
   from Meta, and the resulting `ig_user_id` + token. Also the app UI would
   need a way to choose bot mode — today it only shows the username/password
   form (`beta.ts:386`).
4. A **serialized session from another client** would bypass the broken login
   (the poller may still work), but ppipac has no import path for one and it
   expires; not a supported route.

### What I would test next, in order

Once a real sign-in is possible (code fix or a valid session):

1. `POST /login/start` with his credentials → expect `code_sent`, then
   `POST /login/verify` with his code → expect `connected` and a `session` blob;
   confirm the server stores it and the account shows `connected`.
2. Read-only: inbox sync produces `chat` + `message` events (check
   `bridge_events` and the app's chat list), open a thread, fetch an avatar,
   mark one incoming message read (`POST /read`).
3. Only with his explicit go-ahead: send one text to a chat he names, then a
   photo, then delete it.
4. Re-verify after a server restart that the stored session resumes without
   another 2FA prompt (that is the whole point of persisting it).

Until step 1 succeeds, nothing below it can be verified, and the UI should not
promise "Signs in as you. Instagram asks for your 6-digit 2FA code." as if it
worked.

## 8. Drift found while verifying

- `apps/server/src/models/mod.rs:896` — comment says the private API is dead;
  the app still offers that path as the only Instagram option.
- `services/bridge-meta/src/server.ts:56` (`/sources`) — Instagram metadata is
  bot-only and does not list the user-mode fields.
- `apps/mobile/lib/beta.ts:285-302` — the static Instagram source card
  advertises Graph capabilities (`reactions`, `replies`, `typing`,
  `local_polls` true). At start the bridge replaces them with the real
  user-mode set, so the UI self-corrects, but the add-account screen is
  optimistic before the account exists.
- `docs/USER-SESSIONS.md:184-205` — "what actually works" table claims
  Instagram text/media/deletes/read receipts work; there is no record of a real
  account run, and today login cannot even start.

None of these is a one-line breakage that blocks verification, so no code was
changed.
