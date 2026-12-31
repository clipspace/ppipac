# ppipac → Blood port plan (side branch `blood-port`)

Status: **scaffold only — porting not started.** Do not merge into `beta`/`main`.
Production ppipac stays Rust until Blood reaches stability and its crypto/TLS are audited.
Branch: `blood-port` (worktree `/home/jachym/ai_slop/ppipac-blood`, base `beta` @ `53ef4db3`).
Start porting only after Jáchym gives a go-ahead (current ppipac batch takes priority).

## 1. Blood toolchain (installed locally, no system packages)

- **Version:** `blood 0.0.28 (#de7e0ab5, store vintage #b6a0044a)` (latest release, 2026-12-31).
- **Install:** `~/.blood` (`~/.blood/bin/blood`, `~/.blood/bin/blood-dev`, default →
  `toolchains/v0.0.28`, bundled `std-store`). Installed with the official SHA-256-verifying
  installer `https://blood-lang.org/install.sh`. PATH: `export PATH="$HOME/.blood/bin:$PATH"`.
- **Agent skill:** `~/.blood/toolchains/v0.0.28/share/skill/SKILL.md` plus
  `references/{language,packages,errors,traps}.md`, `std.sig`, `pkg.sig`, and `examples/`.
  Also inspected upstream `README.md`, `docs/guide/packages.md`, `docs/targets.md`,
  `releases/v0.0.28.md`, and the `pkg/` package manifests/sources (clone in `/tmp/opencode/blood-src`).
- **Language in one paragraph:** `.blood` files with dotted `namespace` (no imports), package
  `package.blood` / workspace `workspace.blood`, compile-time-checked ownership (no GC,
  no lifetime params), `pub`/`priv`, `let` mutable by default (no `let mut`), `@derive(Copy, Eq,
  Show, std.Json, sql.Row)`, refinements `type T = u64 where self <= 100`, effects as
  `fn f() -> U needs { S } fails { E }`, `provide { Layer }` for services/tests,
  structured concurrency (`std.tasks`, `race`, `fork`), compile-time service resolution.
  Tests live in sibling `*_tests.blood` or inline `test "..." { ... }`; `blood test` selects
  reached tests. Lint/check gate: `blood check` + `blood lint`; build: `blood build`.
- **Capabilities / mapping to ppipac:**
  - `std.json` (`@derive(std.Json)`), `std.url`, `std.time`, `std.uuid`, `std.compress`
    (gzip/deflate/zstd), `pkg/csv`, `pkg/toml`, `pkg/config`, `pkg/regex`, `pkg/image`,
    `pkg/svg`, `pkg/pdf`, `pkg/md`.
  - HTTP: `pkg/http` (HTTP/1.1 + HTTP/2 client/server, routing, WebSockets, SSE, forms,
    cookies, multipart/streaming), `pkg/http.tls` + `pkg/tls` + `pkg/tls.awslc` (TLS 1.3
    client **and** server, AWS-LC static archives). WebSocket handshakes use `std.crypto`
    even without TLS.
  - Storage: `pkg/sql` + `pkg/sql.sqlite` over `pkg/bsqlite` (SQLite written in Blood,
    pure/portable, plus C/Wasm), `pkg/sql.pg` + `pkg/pg` for PostgreSQL, `pkg/kv`
    embedded KV, `pkg/sql/migrate.blood` migrations, `@derive(sql.Row)`.
  - Crypto: `std.crypto`, `pkg/crypto` service, `pkg/crypto.awslc` (AWS-LC + Argon2,
    C11 shim, `allow_ffi`, SHA-256-pinned archives fetched into cache; no system OpenSSL/
    CMake/NASM/Perl/Go), `pkg/jwt` (early), `pkg/merkle`.
  - UI: `pkg/ui` + `pkg/ui.app` (native GPU windows, controls/layout/text/animation,
    headless test shell `ui.Window.headless`, `ui.FakeShell`), `pkg/ui.web` (Wasm/browser),
    `pkg/tui` + `pkg/terminal` (pure terminal UI, zero C). Native Linux UI prerequisites:
    **Clang 19+**, Vulkan driver, `wgpu-native` v29 in `/usr/local`, dev packages for
    Wayland, XCB, xkbcommon, FreeType, HarfBuzz, Fontconfig.
  - Targets: `linux-x64`/`linux-arm64` native exe/cdylib/staticlib/dylib/ir,
    `wasm32-unknown` / `wasm32-wasi` (needs `wasm-ld`), Android/iOS staticlib.
- **Hard limitations / warnings (from skill, README, SECURITY, packages ref):**
  - **Early pre-alpha, no backward compatibility before 1.0**; store/syntax changes break ports.
  - Ownership checker has **known gaps**; not a production memory-safety guarantee yet.
  - `std.crypto`, `std.hash` BLAKE3, `pkg/crypto*`, `pkg/tls*`, `pkg/jwt`, `bls`, `kzg`,
    `merkle`, `secp256k1`, QRC are **unaudited — not for production**. TLS/AWS-LC FFI needs
    Clang and its static archives; `pkg/quic` still ngtcp2+OpenSSL.
  - `Map`/`Set`/`OrderedMap` are unseeded (not HashDoS-safe) → use `std.SecureMap` for
    untrusted keys (HTTP headers, JSON keys, tokens).
  - Runtime trap in an HTTP handler/server callback exits the whole process (status 101),
    skips `defer` and graceful drain.
  - No drop-in equivalents for `axum`/`tower` middleware stack, `sqlx` compile/query macros,
    `tokio` runtime, or `iced`; these are hand-rewrites on `pkg/http`, `std.tasks`, `pkg/sql`.
  - `blood test` exits 2 on zero matches; `dbg` banned in external deps; use `std.Log`.
  - `blood build --release` / `--target wasm32` requires `clang` (+ `wasm-ld` for Wasm).

## 2. Host readiness (Linux, `/home/jachym`)

- Debian 13, **glibc 2.41**, x86_64 Intel i3-8100T (Haswell+/AVX2 → meets x86-64-v3),
  4 cores, 15 GiB RAM, ~18 GiB free disk at setup time.
- **Works today:** Blood binary runs; `blood new`, `blood check` (ok), `blood test
  --engine vm` (**2/2 passed**), `blood guide`, `blood map`, `blood show`, `blood lint`
  (2 non-blocking `unwired_export` warnings on smoke public helpers).
- **Missing:** no system **`clang`**/`lld`/`wasm-ld` (only runtime `libllvm19`), so native
  `blood build`/`blood run`/native `blood test` fail with "could not start clang", and
  Wasm link fails too (the CLI exits 0 in some pipelines despite the printed error — check
  output, not just exit status). No system packages were installed per instruction.
  A local LLVM 19.1.7 archive was downloaded to `/tmp/opencode` (1.6 GB) to try a
  user-local toolchain, but `/tmp` is a 7.8 GB tmpfs and could not extract it; archive
  was removed, so **no local Clang is installed** and native builds remain blocked until
  a minimal CLANG/LLD subset is installed under `~/.local/opt` (with user OK) or `apt`
  clang is allowed (`BLOOD_CC=/path/to/clang`).
- **UI Linux deps:** present via pkg-config: Wayland client, XCB, xkbcommon, FreeType,
  HarfBuzz, Fontconfig; Vulkan ICDs (lavapipe/Intel) present but **no Vulkan headers/
  pkg-config**, **no `/usr/local` wgpu-native v29**, **no Clang 19**. Native `pkg/ui`
  is therefore **not buildable now**.
- Suggested local toolchain (when allowed): Clang/LLVM 19 under `~/.local/opt` (or
  `/tmp/opencode`), export `BLOOD_CC`, plus Vulkan headers + wgpu-native v29 only when
  starting UI work. No system apt packages.

## 3. Rust inventory at `beta` @ `53ef4db3`

Total **186,609 LOC** in **82 `.rs` files** (including inline tests and test files):

| Area | Files | LOC | Key modules / features | Rust deps |
|---|---:|---:|---|---|
| `apps/server` (`ppipac-server`) | 51 | 142,533 | `api/mod.rs` 74,341 (monolithic Axum API), `storage/mod.rs` 18,841, `db.rs` 3,883, `bridge/mod.rs` 2,891 (WhatsApp bridge), `models/mod.rs` 2,820, `backup/*` (~17k: archive/restore/media/media_crypto/media_drive/offload/drive/retention), `auth/mod.rs` 1,748 (Argon2, JWT, X25519), `local.rs` 1,958, `link_preview.rs` 2,111, `stt.rs` 1,572, `engine.rs`, `push.rs`, `sms.rs`, `downloads.rs`, `scheduler.rs`, `search/mod.rs`, `rules/mod.rs`, `ws/mod.rs`, `crypto/mod.rs`, `prefs.rs`, `config.rs`, `notify.rs`, `tiktok.rs`, `caption_split.rs`, `contact_names.rs`, `directory.rs`, `display_name.rs`, `mentions.rs`, `assistant.rs`, `updates.rs` | axum 0.8 (ws, multipart), tokio, tower/tower-http (cors, trace, limit, request-id, gzip/br/deflate), sqlx 0.8 sqlite, serde/serde_json, argon2, jsonwebtoken, x25519-dalek, chacha20poly1305, sha2/hmac/md-5/subtle/zeroize, reqwest rustls, image, flate2, rustix, unicode-normalization, url, uuid, chrono, rand, base64, mime, httpdate |
| `apps/desktop/crates/core` (`ppipac-desktop-core`) | 21 | 19,533 | `models.rs` 3,589, `update.rs` 2,182, `cache.rs` 1,823, `api.rs` 1,186, `polls.rs` 1,145 (refinement/domain), `outbox.rs` 1,069, `vault.rs` 769, `sync.rs` 1,449, `sources.rs` 1,437, `sender.rs` 707, `config.rs` 650, `backup.rs` 610, `directory.rs`, `media.rs`, `typing.rs`, `realtime.rs`, `emoji_palette.rs`, `error.rs`, `lib.rs`; tests `tests/api_mock.rs`, `tests/update_fixture.rs` | reqwest (rustls), rusqlite (bundled), tokio, tokio-tungstenite, serde/serde_json |
| `apps/desktop/crates/app` (`ppipac-desktop-app`) | 8 | 23,054 | `app/mod.rs` 11,069, `app/view.rs` 8,656 (iced UI), `theme.rs` 1,235, `voice.rs` 1,042, `app/reply_quote.rs` 468, `qr.rs`, `main.rs`, `sound.rs` | iced 0.14 (advanced, canvas, image, qr_code, svg, tokio), tokio-stream, serde_json |
| `apps/desktop/crates/ffi` (`ppipac-core-ffi`) | 2 | 1,489 | `lib.rs` UniFFI bindings for mobile + `uniffi-bindgen` bin | tokio, uniffi (build) |
| **Subtotal `beta`** | **82** | **186,609** | 887 server `#[test]`/`#[tokio::test]`, 349 desktop test markers | |
| `backend-rust` in `beta-design` worktree (not in `beta`) | 28 src + tests | 11,584 src (12,943 incl. tests) | Orbit mock backend: `handlers/{chats 1202, feed 951, media, ws, polls, auth, profile, calls, health}`, `store.rs` 1,468, `models.rs` 1,326, `fixtures.rs` 1,293, `messages.rs`, `media.rs`, `chats.rs`, `state.rs`, `auth.rs`, `channels.rs`, `search.rs`, `threads.rs`, `settings.rs`, `location.rs`, `cache.rs`, `typing.rs`, `config.rs`, `error.rs`, `users.rs`, `lib.rs`, `main.rs`; tests `rest.rs` + `common/` | axum 0.8 (ws, multipart), tokio, tower/tower-http, serde/serde_json, tokio-tungstenite |

No Rust exists outside `apps/server` and `apps/desktop` in `beta`. The `beta-design`
worktree was only inspected read-only; its `backend-rust` is the smallest standalone
server candidate and can be copied/referenced into `blood/orbit-backend` when porting starts.

## 4. Blood module / library mapping

| Rust concern | Blood target |
|---|---|
| Axum routers/handlers/middleware | `pkg/http` server/routing/middleware; `http.Exchange`, `BoundServer`, handlers as Blood fns/layers; auth/rate-limit/request-id hand-written; `std.SecureMap` for header/token maps |
| WebSocket (`axum::extract::ws`, `tokio-tungstenite`, `ws/mod.rs`) | `pkg/http` WebSockets (note: handshake uses unaudited `std.crypto`) |
| SQLite (`sqlx`, `rusqlite`) + migrations | `pkg/sql` + `pkg/sql.sqlite` over `pkg/bsqlite` (in-memory `sql.sqlite.Memory` in tests); `pkg/sql/migrate`, `@derive(sql.Row)`; PostgreSQL via `pkg/pg` if needed |
| JSON/API models (`serde`, 3.5k-line models) | `std.json` + `@derive(std.Json)`, struct defaults/`..old`, enums for tagged payloads |
| Poll validation (desktop `polls.rs`, server poll model) | refinements `type OptionCount = u64 where self >= 2 && self <= 10` (smoke proves this) |
| Argon2/JWT/X25519/ChaCha20-Poly1305/SHA-2/HMAC | `std.crypto`, `pkg/crypto` + `pkg/crypto.awslc` (`allow_ffi`), `pkg/jwt` (early); **unaudited** |
| TLS client/server (rustls/reqwest) | `pkg/tls` + `pkg/tls.awslc`/`tls.io`, `pkg/http.tls` (TLS 1.3, AWS-LC; **unaudited**) |
| gzip/br/deflate/zip/tar, image decode | `std.compress`, `pkg/brotli`, `pkg/tar`, `pkg/zip`, `pkg/image` |
| `reqwest` outbound calls (link preview, downloads, push, STT, TikTok, Drive) | `pkg/http` `Client` + TLS; streaming/limits via `ClientResponse` |
| Tokio tasks/channels/sync | `std.tasks` structured concurrency, `std.sync` (`Shared`, `Mutex`, `Channel`/`Sink`), `fork`/`race`/timeouts, `Scheduler` cap |
| Tracing/logging | `std.Log` + `pkg/log` + `pkg/otel` (optional) |
| Regex/MIME/URL/Unicode | `pkg/regex`, `std.mime`, `std.url`, `std.unicode`, `pkg/encoding` |
| Desktop core API/state/cache/outbox/sync/vault | Blood package `desktop-core` using `std.json`, `pkg/http`, `pkg/bsqlite` or `pkg/kv`, `std.sync`, `std.tasks`; pure domain first, SQLite cache port second |
| Desktop iced UI | `pkg/ui` + `pkg/ui.app` (or `pkg/ui.web` for browser); full rewrite of 23k LOC view/theme/voice/qr/sound; Linux deps blocker |
| UniFFI/Kotlin/Swift bridge | Blood `--emit staticlib`/`cdylib` FFI + `pkg/jni`/C ABI possible later; keep Rust FFI bridge until a separate mobile decision |
| Model checking / invariants | `pkg/verify` for poll/outbox/auth state machines; property tests with `std.Tape` |

## 5. Recommended port order & feasibility

1. **Toolchain gate (0.5 day):** local Clang 19/LLVM (`BLOOD_CC`), verify `blood build`,
   `blood build --release`, `blood run`, native `blood test`, and Wasm (`wasm-ld`).
   Confirm `pkg/http` + `pkg/sql.sqlite` (`bsqlite`) + `pkg/crypto.awslc`/`tls.awslc`
   compile on this host. Do this before writing real modules.
2. **Orbit `backend-rust` (feasible, best first port, ~12k LOC):** standalone, in-memory
   mock backend with fixtures, axum HTTP+WS, JSON models, no SQL/crypto. Port package
   `blood/orbit-backend`: models/fixtures → store/state → handlers → `pkg/http` server → WS.
   Target: existing `tests/rest.rs` behaviours pass under `blood test` + live HTTP contract
   check against the Rust service. This proves `pkg/http`, JSON derive, and port workflow.
3. **Desktop core pure domain (feasible, medium):** `models`, `polls`, `typing`,
   `emoji_palette`, `error`, `config`, `sender`, `outbox` (state machine; model-check possible),
   `sync`/`cache`/`update`/`backup`/`vault`, then `api`/`realtime` over `pkg/http`+TLS.
   Use `bsqlite` for cache/outbox schema; port `tests/api_mock.rs`/`update_fixture.rs`
   fixtures; vault crypto via `crypto.awslc` (unaudited, side branch only).
4. **Server shared/domain + storage slices (feasible incrementally, large):** start with
   small self-contained modules (`models`, `mentions`, `contact_names`, `display_name`,
   `caption_split`, `prefs`, `config`, `rules`, `search`, `scheduler`, `crypto`), then
   `db.rs`/`storage/mod.rs` schema into `sql.sqlite`/`bsqlite` with migration + parity tests
   against Rust SQLite fixture, then `auth` (Argon2/JWT — crypto warning), `backup/*` archive/
   restore/media/Drive (HTTP + compression + crypto), `bridge/` (WhatsApp process/HTTP/WS
   sidecar orchestration), `push`, `sms`, `stt`, `link_preview`, `downloads`, `updates`.
   Finally port `api/mod.rs` **route-group by route-group** (health/auth/profile/chats/
   messages/feed/polls/calls/media/search/ws/backup…) with differential HTTP tests; the
   74k-LOC monolith is the largest and highest-risk single file — never big-bang.
5. **Desktop UI (hard / blocked on host deps):** iced → `pkg/ui` rewrite of 23k LOC
   (view/mod/theme/voice/qr/sound). Needs Clang 19+, Vulkan headers/driver, wgpu-native v29,
   Wayland/XCB/xkb/FreeType/HarfBuzz/Fontconfig; host lacks Clang 19/Vulkan dev/wgpu-native.
   Defer until steps 1–4; consider `pkg/ui.web` / Wasm or `pkg/tui` prototype for early
   validation, not production.
6. **FFI/mobile bindings (defer):** port after core stabilises; requires mobile ABI/signing
   decision and is outside the "pure Rust rewrite" critical path.

**Overall feasibility:** language-level rewrite is achievable for pure domain, JSON models,
HTTP/WS services, SQLite storage, compression and threading with `std`/`pkg` equivalents.
Highest-risk areas are the server API monolith (74k LOC + 887 tests), unaudited crypto/TLS
(auth, vault, backup, HTTPS), iced desktop UI, and Blood pre-alpha churn/ownership gaps.

## 6. Test strategy

- Per ported module: sibling `*_tests.blood` with `blood test` (native once Clang exists;
  `--engine vm` for current smoke/unblocked runs); gate every batch with `blood check` +
  `blood lint` + `blood build`.
- Use Blood services for determinism: `std.sys.MemFs`, `std.sys.Clock.Fixed/Test`,
  `std.sim.NetEnv`, `sql.sqlite.Memory`, property tests `std.Tape`, and `pkg/verify` for
  state machines (polls, outbox, auth tokens).
- Port Rust unit tests 1:1 where meaningful (887 server + 349 desktop markers), plus
  golden JSON/SQL fixtures and `tests/api_mock.rs` / `update_fixture.rs`.
- Differential/contract tests: run Rust endpoint and Blood endpoint on fixture DBs and
  compare responses/status/headers; for Orbit compare `tests/rest.rs` scenarios.
- Keep Rust production test matrix green; Blood work lives only on `blood-port` with
  explicit path commits (no `git add -A`), never merged/pushed to production branches.

## 7. Smoke scaffold

`blood/smoke` (workspace member) contains:
- `ppipac.blood.smoke` — `Poll` with `OptionCount = u64 where self >= 2 && self <= 10`
  refinement, `ChatMessage` with `@derive(Eq, std.Json)`, `main() -> u8`.
- `smoke/main_tests.blood` — refinement + JSON encode/decode round-trip tests.

Verified: `blood check` → ok; `blood test --engine vm` → 2/2 passed; `blood lint` → 0 errors
(2 informational `unwired_export` warnings because scaffold helpers are not yet wired).
Native `blood test`, `blood build`, `blood build --release`, `blood run` and
`blood build --target wasm32` were attempted and all failed only because `clang`/`wasm-ld`
is not installed on host (note: Blood printed an error but some pipelines returned exit 0;
treat error output as failure).
