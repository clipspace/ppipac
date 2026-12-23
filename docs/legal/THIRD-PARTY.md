<!-- Co-created by ai DeepSeek V4.1 Flash 1017 -->

# Third-party licences

> **Generated file — not legal advice.** This list is produced from
> the repository lockfiles and installed package metadata. It is an
> engineering inventory, not a legal opinion. Review it before you
> distribute a build or publish an instance, and keep it current when
> dependencies change.

## How this list was generated

```sh
python3 scripts/licenses.py
```

The generator reads `Cargo.lock` and `apps/desktop/Cargo.lock`
through `cargo metadata --locked`, and `package-lock.json`,
`services/bridge-chat/package-lock.json`, and
`services/bridge-meta/package-lock.json` directly. Package licences
come from the package manifests. Optional platform packages that are
not installed on the generating host are looked up from the npm
registry; if that fails, the row says so explicitly.

Lockfile fingerprints (first 12 hex characters of SHA-256):

| Lockfile | SHA-256 (first 12) |
| --- | --- |
| `Cargo.lock` | `81505a023ada` |
| `apps/desktop/Cargo.lock` | `d689410bf0dc` |
| `package-lock.json` | `da4bab72b9a2` |
| `services/bridge-chat/package-lock.json` | `cbd1ef528dfb` |
| `services/bridge-meta/package-lock.json` | `5fbc6ecf6d49` |

**Runtime vs development.** The tables list runtime dependencies. Development
and build-only packages (TypeScript, Vitest, Tailwind, esbuild, Rollup,
Playwright, and similar) are excluded because they are not shipped in the
web bundle, the apps, or the server runtime. The final section counts them
so the omission is visible.

**Scope.** The root `package-lock.json` covers the web client, the mobile
client, the WhatsApp bridge, and the shared packages. A given deployment
does not necessarily ship all of them; for example, a web-only deployment
does not bundle Expo. The Rust server and desktop workspaces are listed
separately.

## Summary

| Component | Runtime packages | Distinct licence strings | Flagged |
| --- | ---: | ---: | ---: |
| Rust server | 322 | 30 | 0 |
| Rust desktop | 638 | 36 | 10 |
| Web / mobile / WhatsApp bridge | 824 | 20 | 27 |
| bridge-chat | 97 | 10 | 1 |
| bridge-meta | 146 | 9 | 0 |

## Licences that need attention

These are the packages the generator flagged. Read the note before
deciding whether the obligation applies to your distribution.

| Package | Version | Licence | Why flagged | What to do |
| --- | --- | --- | --- | --- |
| `@cryptography/aes` | 0.1.1 | GPL-3.0-or-later | strong copyleft | GPL-3.0-or-later, pulled in by Baileys for the WhatsApp bridge. The bridge is the AGPL-3.0-or-later exception to ppipac's FSL-1.1-Apache-2.0 licence because the FSL is not GPL-compatible. GPLv3 section 13 permits combining it with the AGPL bridge, but the GPL-covered part keeps its own source and notice obligations. It is not part of the web or mobile bundle. Do not relicense it. |
| `@img/sharp-libvips-darwin-arm64` | 1.3.5 | LGPL-3.0-or-later | weak/file-level copyleft | LGPL-3.0-or-later (libvips). Next.js uses sharp for image optimisation. If you distribute a runtime that includes it, provide the LGPL notice and a way to obtain/relink the library. Not part of the browser JavaScript bundle. |
| `@img/sharp-libvips-darwin-x64` | 1.3.5 | LGPL-3.0-or-later | weak/file-level copyleft | LGPL-3.0-or-later (libvips). Next.js uses sharp for image optimisation. If you distribute a runtime that includes it, provide the LGPL notice and a way to obtain/relink the library. Not part of the browser JavaScript bundle. |
| `@img/sharp-libvips-linux-arm` | 1.3.5 | LGPL-3.0-or-later | weak/file-level copyleft | LGPL-3.0-or-later (libvips). Next.js uses sharp for image optimisation. If you distribute a runtime that includes it, provide the LGPL notice and a way to obtain/relink the library. Not part of the browser JavaScript bundle. |
| `@img/sharp-libvips-linux-arm64` | 1.3.5 | LGPL-3.0-or-later | weak/file-level copyleft | LGPL-3.0-or-later (libvips). Next.js uses sharp for image optimisation. If you distribute a runtime that includes it, provide the LGPL notice and a way to obtain/relink the library. Not part of the browser JavaScript bundle. |
| `@img/sharp-libvips-linux-ppc64` | 1.3.5 | LGPL-3.0-or-later | weak/file-level copyleft | LGPL-3.0-or-later (libvips). Next.js uses sharp for image optimisation. If you distribute a runtime that includes it, provide the LGPL notice and a way to obtain/relink the library. Not part of the browser JavaScript bundle. |
| `@img/sharp-libvips-linux-riscv64` | 1.3.5 | LGPL-3.0-or-later | weak/file-level copyleft | LGPL-3.0-or-later (libvips). Next.js uses sharp for image optimisation. If you distribute a runtime that includes it, provide the LGPL notice and a way to obtain/relink the library. Not part of the browser JavaScript bundle. |
| `@img/sharp-libvips-linux-s390x` | 1.3.5 | LGPL-3.0-or-later | weak/file-level copyleft | LGPL-3.0-or-later (libvips). Next.js uses sharp for image optimisation. If you distribute a runtime that includes it, provide the LGPL notice and a way to obtain/relink the library. Not part of the browser JavaScript bundle. |
| `@img/sharp-libvips-linux-x64` | 1.3.5 | LGPL-3.0-or-later | weak/file-level copyleft | LGPL-3.0-or-later (libvips). Next.js uses sharp for image optimisation. If you distribute a runtime that includes it, provide the LGPL notice and a way to obtain/relink the library. Not part of the browser JavaScript bundle. |
| `@img/sharp-libvips-linuxmusl-arm64` | 1.3.5 | LGPL-3.0-or-later | weak/file-level copyleft | LGPL-3.0-or-later (libvips). Next.js uses sharp for image optimisation. If you distribute a runtime that includes it, provide the LGPL notice and a way to obtain/relink the library. Not part of the browser JavaScript bundle. |
| `@img/sharp-libvips-linuxmusl-x64` | 1.3.5 | LGPL-3.0-or-later | weak/file-level copyleft | LGPL-3.0-or-later (libvips). Next.js uses sharp for image optimisation. If you distribute a runtime that includes it, provide the LGPL notice and a way to obtain/relink the library. Not part of the browser JavaScript bundle. |
| `@img/sharp-wasm32` | 0.35.6 | Apache-2.0 AND LGPL-3.0-or-later AND MIT | weak/file-level copyleft | Apache-2.0, with LGPL-3.0-or-later in the libvips/WASM builds. Used by Next.js image optimisation. Keep the notices and the LGPL relink/source offer for the libvips part if you distribute the runtime. |
| `@img/sharp-win32-arm64` | 0.35.6 | Apache-2.0 AND LGPL-3.0-or-later | weak/file-level copyleft | Apache-2.0, with LGPL-3.0-or-later in the libvips/WASM builds. Used by Next.js image optimisation. Keep the notices and the LGPL relink/source offer for the libvips part if you distribute the runtime. |
| `@img/sharp-win32-ia32` | 0.35.6 | Apache-2.0 AND LGPL-3.0-or-later | weak/file-level copyleft | Apache-2.0, with LGPL-3.0-or-later in the libvips/WASM builds. Used by Next.js image optimisation. Keep the notices and the LGPL relink/source offer for the libvips part if you distribute the runtime. |
| `@img/sharp-win32-x64` | 0.35.6 | Apache-2.0 AND LGPL-3.0-or-later | weak/file-level copyleft | Apache-2.0, with LGPL-3.0-or-later in the libvips/WASM builds. Used by Next.js image optimisation. Keep the notices and the LGPL relink/source offer for the libvips part if you distribute the runtime. |
| `caniuse-lite` | 1.0.30001829 | CC-BY-4.0 | attribution required | CC-BY-4.0 browser-support data used at build time. Attribution is required; keep the notice in distributions that include the data. |
| `lightningcss` | 1.33.0 | MPL-2.0 | weak/file-level copyleft | MPL-2.0. Build-time CSS transformer. MPL obligations attach to modified MPL-covered files, not to your application code. Keep the notice if you distribute the modified library. |
| `lightningcss-android-arm64` | 1.33.0 | MPL-2.0 | weak/file-level copyleft | MPL-2.0. Build-time CSS transformer. MPL obligations attach to modified MPL-covered files, not to your application code. Keep the notice if you distribute the modified library. |
| `lightningcss-darwin-arm64` | 1.33.0 | MPL-2.0 | weak/file-level copyleft | MPL-2.0. Build-time CSS transformer. MPL obligations attach to modified MPL-covered files, not to your application code. Keep the notice if you distribute the modified library. |
| `lightningcss-darwin-x64` | 1.33.0 | MPL-2.0 | weak/file-level copyleft | MPL-2.0. Build-time CSS transformer. MPL obligations attach to modified MPL-covered files, not to your application code. Keep the notice if you distribute the modified library. |
| `lightningcss-freebsd-x64` | 1.33.0 | MPL-2.0 | weak/file-level copyleft | MPL-2.0. Build-time CSS transformer. MPL obligations attach to modified MPL-covered files, not to your application code. Keep the notice if you distribute the modified library. |
| `lightningcss-linux-arm-gnueabihf` | 1.33.0 | MPL-2.0 | weak/file-level copyleft | MPL-2.0. Build-time CSS transformer. MPL obligations attach to modified MPL-covered files, not to your application code. Keep the notice if you distribute the modified library. |
| `lightningcss-linux-arm64-gnu` | 1.33.0 | MPL-2.0 | weak/file-level copyleft | MPL-2.0. Build-time CSS transformer. MPL obligations attach to modified MPL-covered files, not to your application code. Keep the notice if you distribute the modified library. |
| `lightningcss-linux-arm64-musl` | 1.33.0 | MPL-2.0 | weak/file-level copyleft | MPL-2.0. Build-time CSS transformer. MPL obligations attach to modified MPL-covered files, not to your application code. Keep the notice if you distribute the modified library. |
| `lightningcss-linux-x64-gnu` | 1.33.0 | MPL-2.0 | weak/file-level copyleft | MPL-2.0. Build-time CSS transformer. MPL obligations attach to modified MPL-covered files, not to your application code. Keep the notice if you distribute the modified library. |
| `lightningcss-linux-x64-musl` | 1.33.0 | MPL-2.0 | weak/file-level copyleft | MPL-2.0. Build-time CSS transformer. MPL obligations attach to modified MPL-covered files, not to your application code. Keep the notice if you distribute the modified library. |
| `lightningcss-win32-arm64-msvc` | 1.33.0 | MPL-2.0 | weak/file-level copyleft | MPL-2.0. Build-time CSS transformer. MPL obligations attach to modified MPL-covered files, not to your application code. Keep the notice if you distribute the modified library. |
| `lightningcss-win32-x64-msvc` | 1.33.0 | MPL-2.0 | weak/file-level copyleft | MPL-2.0. Build-time CSS transformer. MPL obligations attach to modified MPL-covered files, not to your application code. Keep the notice if you distribute the modified library. |
| `option-ext` | 0.2.0 | MPL-2.0 | weak/file-level copyleft | MPL-2.0, pulled in by the desktop configuration/directory crates. File-level copyleft: keep the notice for the MPL-covered file; it does not relicense ppipac's own source. |
| `uniffi` | 0.33.0 | MPL-2.0 | weak/file-level copyleft | Review the licence text and your distribution model. |
| `uniffi_bindgen` | 0.33.0 | MPL-2.0 | weak/file-level copyleft | Review the licence text and your distribution model. |
| `uniffi_core` | 0.33.0 | MPL-2.0 | weak/file-level copyleft | Review the licence text and your distribution model. |
| `uniffi_internal_macros` | 0.33.0 | MPL-2.0 | weak/file-level copyleft | Review the licence text and your distribution model. |
| `uniffi_macros` | 0.33.0 | MPL-2.0 | weak/file-level copyleft | Review the licence text and your distribution model. |
| `uniffi_meta` | 0.33.0 | MPL-2.0 | weak/file-level copyleft | Review the licence text and your distribution model. |
| `uniffi_parse_rs` | 0.33.0 | MPL-2.0 | weak/file-level copyleft | Review the licence text and your distribution model. |
| `uniffi_pipeline` | 0.33.0 | MPL-2.0 | weak/file-level copyleft | Review the licence text and your distribution model. |
| `uniffi_udl` | 0.33.0 | MPL-2.0 | weak/file-level copyleft | Review the licence text and your distribution model. |

### Notes on specific findings

- **`@cryptography/aes` (GPL-3.0-or-later, via Baileys).** This is the
  one strong-copyleft runtime dependency. It is in the WhatsApp bridge, not in
  the browser or mobile bundle. `services/whatsapp-bridge` is the one
  AGPL-3.0-or-later part of ppipac; the rest is FSL-1.1-Apache-2.0, which is
  not GPL-compatible. GPLv3 section 13 permits combining GPLv3 code with
  AGPLv3 code inside the bridge; the GPL-covered part stays GPL-covered.
  If you distribute the bridge, ship its source and notices. If that is
  unacceptable, use a different WhatsApp transport or do not ship the bridge.
- **`libsignal`.** Older Baileys/libsignal 6.x is GPL-3.0 (see above); the
  current lockfile resolves `libsignal` 7.0.1, which is MIT.
- **`@img/sharp-libvips` (LGPL-3.0-or-later).** Present through Next.js
  image optimisation. A web deployment that uses the default Next.js image
  optimiser may load it on the server. Provide the LGPL notice and a way to
  obtain the library source if you distribute the runtime.
- **`lightningcss` (MPL-2.0).** A build-time CSS tool. MPL is file-level
  copyleft; it does not change the licence of ppipac's own source files.
- **`option-ext` (MPL-2.0).** Pulled in by the desktop's directory/config
  crates. File-level copyleft; keep the notice for the MPL-covered file.
- **`node-forge` (BSD-3-Clause OR GPL-2.0).** Choose the BSD option.
- **`caniuse-lite` (CC-BY-4.0).** Build-time data. Attribution is required.
- **Dual-licensed Rust crates** such as `MIT OR Apache-2.0` are not flagged:
  the recipient can choose a permissive option.

## Fonts and bundled assets

| Asset | Where | Licence | Notes |
| --- | --- | --- | --- |
| Familjen Grotesk (WOFF2) | `apps/web/public/fonts/familjen-grotesk-latin.woff2` | SIL OFL-1.1 | Web client. The OFL text is in `apps/web/public/fonts/OFL-FamiljenGrotesk.txt`. |
| Literata (WOFF2, regular + italic) | `apps/web/public/fonts/literata-latin.woff2`, `literata-italic-latin.woff2` | SIL OFL-1.1 | Web client. The OFL text is in `apps/web/public/fonts/OFL-Literata.txt`. |
| `@expo-google-fonts/familjen-grotesk` 0.4.2 | mobile bundle | MIT AND OFL-1.1 | TTF files are bundled into the mobile app. The package ships `LICENSE_FONT`; keep the OFL notice. |
| `@expo-google-fonts/literata` 0.4.3 | mobile bundle | MIT AND OFL-1.1 | TTF files are bundled into the mobile app. The package ships `LICENSE_FONT`; keep the OFL notice. |
| ppipac name, logo, app icons, and UI icons | `brand/`, `apps/*/assets`, `apps/web/public/brand` | FSL-1.1-Apache-2.0 (project) | Project-owned assets; the brand README records the terms. Third-party marks remain with their owners. |

The stock clients do not load fonts, scripts, or images from a third-party
CDN. All runtime assets are served by the instance or bundled in the app.

## Rust runtime dependencies — server

Generated from the root `Cargo.lock` (workspace member: `apps/server`).

| Crate | Version | Licence |
| --- | --- | --- |
| `adler2` | 2.0.1 | 0BSD OR MIT OR Apache-2.0 |
| `aead` | 0.5.2 | MIT OR Apache-2.0 |
| `aho-corasick` | 1.1.5 | Unlicense OR MIT |
| `alloc-no-stdlib` | 3.0.0 | BSD-3-Clause |
| `alloc-stdlib` | 0.3.0 | BSD-3-Clause |
| `allocator-api2` | 0.2.22 | MIT OR Apache-2.0 |
| `android_system_properties` | 0.1.6 | MIT OR Apache-2.0 |
| `anyhow` | 1.0.105 | MIT OR Apache-2.0 |
| `argon2` | 0.5.3 | MIT OR Apache-2.0 |
| `async-compression` | 0.4.54 | MIT OR Apache-2.0 |
| `atoi` | 2.0.0 | MIT |
| `atomic-waker` | 1.1.2 | Apache-2.0 OR MIT |
| `axum` | 0.8.9 | MIT |
| `axum-core` | 0.5.6 | MIT |
| `axum-macros` | 0.5.1 | MIT |
| `base64` | 0.22.1 | MIT OR Apache-2.0 |
| `base64` | 0.23.1 | MIT OR Apache-2.0 |
| `base64ct` | 1.8.3 | Apache-2.0 OR MIT |
| `bitflags` | 2.13.2 | MIT OR Apache-2.0 |
| `blake2` | 0.10.6 | MIT OR Apache-2.0 |
| `block-buffer` | 0.10.4 | MIT OR Apache-2.0 |
| `brotli` | 9.1.3 | BSD-3-Clause AND MIT |
| `brotli-decompressor` | 6.4.1 | BSD-3-Clause/MIT |
| `bumpalo` | 3.20.4 | MIT OR Apache-2.0 |
| `bytemuck` | 1.25.2 | Zlib OR Apache-2.0 OR MIT |
| `byteorder` | 1.5.1 | Unlicense OR MIT |
| `byteorder-lite` | 0.1.0 | Unlicense OR MIT |
| `bytes` | 1.12.2 | MIT |
| `cfg-if` | 1.0.5 | MIT OR Apache-2.0 |
| `chacha20` | 0.10.2 | MIT OR Apache-2.0 |
| `chacha20` | 0.9.1 | Apache-2.0 OR MIT |
| `chacha20poly1305` | 0.10.1 | Apache-2.0 OR MIT |
| `chrono` | 0.4.45 | MIT OR Apache-2.0 |
| `cipher` | 0.4.4 | MIT OR Apache-2.0 |
| `color_quant` | 1.1.0 | MIT |
| `compression-codecs` | 0.4.49 | MIT OR Apache-2.0 |
| `compression-core` | 0.4.34 | MIT OR Apache-2.0 |
| `const-oid` | 0.9.6 | Apache-2.0 OR MIT |
| `core-foundation-sys` | 0.8.7 | MIT OR Apache-2.0 |
| `core_detect` | 1.0.0 | MIT/Apache-2.0 |
| `cpufeatures` | 0.2.17 | MIT OR Apache-2.0 |
| `cpufeatures` | 0.3.1 | MIT OR Apache-2.0 |
| `crc` | 3.4.0 | MIT OR Apache-2.0 |
| `crc-catalog` | 2.5.0 | MIT OR Apache-2.0 |
| `crc32fast` | 1.5.6 | MIT OR Apache-2.0 |
| `crossbeam-queue` | 0.3.14 | MIT OR Apache-2.0 |
| `crossbeam-utils` | 0.8.23 | MIT OR Apache-2.0 |
| `crypto-common` | 0.1.7 | MIT OR Apache-2.0 |
| `data-encoding` | 2.11.1 | MIT |
| `der` | 0.7.10 | Apache-2.0 OR MIT |
| `deranged` | 0.5.9 | MIT OR Apache-2.0 |
| `digest` | 0.10.7 | MIT OR Apache-2.0 |
| `displaydoc` | 0.2.7 | MIT OR Apache-2.0 |
| `dotenvy` | 0.15.7 | MIT |
| `either` | 1.19.0 | MIT OR Apache-2.0 |
| `encoding_rs` | 0.8.44 | (Apache-2.0 OR MIT) AND BSD-3-Clause |
| `equivalent` | 1.0.3 | Apache-2.0 OR MIT |
| `errno` | 0.3.15 | MIT OR Apache-2.0 |
| `etcetera` | 0.8.0 | MIT OR Apache-2.0 |
| `event-listener` | 5.4.2 | Apache-2.0 OR MIT |
| `fdeflate` | 0.3.7 | MIT OR Apache-2.0 |
| `flate2` | 1.1.11 | MIT OR Apache-2.0 |
| `flume` | 0.11.1 | Apache-2.0/MIT |
| `foldhash` | 0.1.5 | Zlib |
| `form_urlencoded` | 1.2.3 | MIT OR Apache-2.0 |
| `futures-channel` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-core` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-executor` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-intrusive` | 0.5.0 | MIT OR Apache-2.0 |
| `futures-io` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-macro` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-sink` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-task` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-util` | 0.3.34 | MIT OR Apache-2.0 |
| `generic-array` | 0.14.7 | MIT |
| `getrandom` | 0.2.17 | MIT OR Apache-2.0 |
| `getrandom` | 0.3.4 | MIT OR Apache-2.0 |
| `getrandom` | 0.4.3 | MIT OR Apache-2.0 |
| `gif` | 0.14.2 | MIT OR Apache-2.0 |
| `hashbrown` | 0.15.5 | MIT OR Apache-2.0 |
| `hashbrown` | 0.17.2 | MIT OR Apache-2.0 |
| `hashlink` | 0.10.0 | MIT OR Apache-2.0 |
| `heck` | 0.5.0 | MIT OR Apache-2.0 |
| `hex` | 0.4.3 | MIT OR Apache-2.0 |
| `hkdf` | 0.12.4 | MIT OR Apache-2.0 |
| `hmac` | 0.12.1 | MIT OR Apache-2.0 |
| `home` | 0.5.12 | MIT OR Apache-2.0 |
| `http` | 1.6.0 | MIT OR Apache-2.0 |
| `http-body` | 1.1.0 | MIT |
| `http-body-util` | 0.1.5 | MIT |
| `httparse` | 1.10.1 | MIT OR Apache-2.0 |
| `httpdate` | 1.0.3 | MIT OR Apache-2.0 |
| `hyper` | 1.13.0 | MIT |
| `hyper-rustls` | 0.27.10 | Apache-2.0 OR ISC OR MIT |
| `hyper-util` | 0.1.21 | MIT |
| `iana-time-zone` | 0.1.65 | MIT OR Apache-2.0 |
| `iana-time-zone-haiku` | 0.1.2 | MIT OR Apache-2.0 |
| `icu_collections` | 2.4.0 | Unicode-3.0 |
| `icu_locale_core` | 2.4.0 | Unicode-3.0 |
| `icu_normalizer` | 2.4.0 | Unicode-3.0 |
| `icu_normalizer_data` | 2.4.0 | Unicode-3.0 |
| `icu_properties` | 2.4.0 | Unicode-3.0 |
| `icu_properties_data` | 2.4.0 | Unicode-3.0 |
| `icu_provider` | 2.4.0 | Unicode-3.0 |
| `idna` | 1.1.0 | MIT OR Apache-2.0 |
| `idna_adapter` | 1.2.2 | Apache-2.0 OR MIT |
| `image` | 0.25.10 | MIT OR Apache-2.0 |
| `image-webp` | 0.2.5 | MIT OR Apache-2.0 |
| `indexmap` | 2.14.2 | Apache-2.0 OR MIT |
| `inout` | 0.1.4 | MIT OR Apache-2.0 |
| `ipnet` | 2.12.3 | MIT OR Apache-2.0 |
| `itoa` | 1.0.19 | MIT OR Apache-2.0 |
| `js-sys` | 0.3.107 | MIT OR Apache-2.0 |
| `jsonwebtoken` | 9.3.1 | MIT |
| `lazy_static` | 1.5.1 | MIT OR Apache-2.0 |
| `libc` | 0.2.191 | MIT OR Apache-2.0 |
| `libm` | 0.2.16 | MIT |
| `libredox` | 0.1.25 | MIT |
| `libsqlite3-sys` | 0.30.1 | MIT |
| `litemap` | 0.8.3 | Unicode-3.0 |
| `lock_api` | 0.4.14 | MIT OR Apache-2.0 |
| `log` | 0.4.35 | MIT OR Apache-2.0 |
| `lru-slab` | 0.1.3 | MIT OR Apache-2.0 OR Zlib |
| `matchers` | 0.2.0 | MIT |
| `matchit` | 0.8.4 | MIT AND BSD-3-Clause |
| `md-5` | 0.10.6 | MIT OR Apache-2.0 |
| `memchr` | 2.8.3 | Unlicense OR MIT |
| `mime` | 0.3.18 | MIT OR Apache-2.0 |
| `mime_guess` | 2.0.5 | MIT |
| `miniz_oxide` | 0.8.9 | MIT OR Zlib OR Apache-2.0 |
| `miniz_oxide` | 0.9.1 | MIT OR Zlib OR Apache-2.0 |
| `mio` | 1.2.5 | MIT |
| `moxcms` | 0.8.1 | BSD-3-Clause OR Apache-2.0 |
| `multer` | 3.1.0 | MIT |
| `multiversion_no_op` | 1.0.0 | Apache-2.0 OR MIT |
| `nu-ansi-term` | 0.50.3 | MIT |
| `num-bigint` | 0.4.8 | MIT OR Apache-2.0 |
| `num-bigint-dig` | 0.8.6 | MIT/Apache-2.0 |
| `num-conv` | 0.2.2 | MIT OR Apache-2.0 |
| `num-integer` | 0.1.47 | MIT OR Apache-2.0 |
| `num-iter` | 0.1.46 | MIT OR Apache-2.0 |
| `num-traits` | 0.2.19 | MIT OR Apache-2.0 |
| `once_cell` | 1.21.4 | MIT OR Apache-2.0 |
| `opaque-debug` | 0.3.1 | MIT OR Apache-2.0 |
| `parking` | 2.2.1 | Apache-2.0 OR MIT |
| `parking_lot` | 0.12.5 | MIT OR Apache-2.0 |
| `parking_lot_core` | 0.9.12 | MIT OR Apache-2.0 |
| `password-hash` | 0.5.0 | MIT OR Apache-2.0 |
| `pem` | 3.0.6 | MIT |
| `pem-rfc7468` | 0.7.0 | Apache-2.0 OR MIT |
| `percent-encoding` | 2.3.2 | MIT OR Apache-2.0 |
| `pin-project-lite` | 0.2.19 | Apache-2.0 OR MIT |
| `pkcs1` | 0.7.5 | Apache-2.0 OR MIT |
| `pkcs8` | 0.10.2 | Apache-2.0 OR MIT |
| `plain` | 0.2.3 | MIT/Apache-2.0 |
| `png` | 0.18.1 | MIT OR Apache-2.0 |
| `poly1305` | 0.8.0 | Apache-2.0 OR MIT |
| `potential_utf` | 0.1.6 | Unicode-3.0 |
| `powerfmt` | 0.2.1 | MIT OR Apache-2.0 |
| `ppipac-server` | 0.4.27 | FSL-1.1-Apache-2.0 |
| `ppv-lite86` | 0.2.21 | MIT OR Apache-2.0 |
| `proc-macro2` | 1.0.107 | MIT OR Apache-2.0 |
| `pxfm` | 0.1.30 | BSD-3-Clause OR Apache-2.0 |
| `quick-error` | 2.0.1 | MIT/Apache-2.0 |
| `quinn` | 0.11.12 | MIT OR Apache-2.0 |
| `quinn-proto` | 0.11.19 | MIT OR Apache-2.0 |
| `quinn-udp` | 0.5.16 | MIT OR Apache-2.0 |
| `quote` | 1.0.47 | MIT OR Apache-2.0 |
| `r-efi` | 5.3.0 | MIT OR Apache-2.0 OR LGPL-2.1-or-later |
| `r-efi` | 6.0.0 | MIT OR Apache-2.0 OR LGPL-2.1-or-later |
| `rand` | 0.10.4 | MIT OR Apache-2.0 |
| `rand` | 0.8.8 | MIT OR Apache-2.0 |
| `rand` | 0.9.5 | MIT OR Apache-2.0 |
| `rand_chacha` | 0.3.1 | MIT OR Apache-2.0 |
| `rand_chacha` | 0.9.0 | MIT OR Apache-2.0 |
| `rand_core` | 0.10.1 | MIT OR Apache-2.0 |
| `rand_core` | 0.6.4 | MIT OR Apache-2.0 |
| `rand_core` | 0.9.5 | MIT OR Apache-2.0 |
| `rand_pcg` | 0.10.3 | MIT OR Apache-2.0 |
| `redox_syscall` | 0.5.18 | MIT |
| `redox_syscall` | 0.9.5 | MIT |
| `regex-automata` | 0.4.19 | MIT OR Apache-2.0 |
| `regex-syntax` | 0.8.12 | MIT OR Apache-2.0 |
| `reqwest` | 0.12.28 | MIT OR Apache-2.0 |
| `ring` | 0.17.14 | Apache-2.0 AND ISC |
| `rsa` | 0.9.10 | MIT OR Apache-2.0 |
| `rustc-hash` | 2.1.3 | Apache-2.0 OR MIT |
| `rustls` | 0.23.47 | Apache-2.0 OR ISC OR MIT |
| `rustls-pki-types` | 1.16.0 | MIT OR Apache-2.0 |
| `rustls-webpki` | 0.103.17 | ISC |
| `ryu` | 1.0.23 | Apache-2.0 OR BSL-1.0 |
| `scopeguard` | 1.2.0 | MIT OR Apache-2.0 |
| `serde` | 1.0.229 | MIT OR Apache-2.0 |
| `serde_core` | 1.0.229 | MIT OR Apache-2.0 |
| `serde_derive` | 1.0.229 | MIT OR Apache-2.0 |
| `serde_json` | 1.0.154 | MIT OR Apache-2.0 |
| `serde_path_to_error` | 0.1.20 | MIT OR Apache-2.0 |
| `serde_urlencoded` | 0.7.1 | MIT/Apache-2.0 |
| `sha1` | 0.10.7 | MIT OR Apache-2.0 |
| `sha2` | 0.10.9 | MIT OR Apache-2.0 |
| `sharded-slab` | 0.1.7 | MIT |
| `signal-hook-registry` | 1.4.8 | MIT OR Apache-2.0 |
| `signature` | 2.2.0 | Apache-2.0 OR MIT |
| `simd-adler32` | 0.3.10 | MIT |
| `simdutf8` | 0.1.5 | MIT OR Apache-2.0 |
| `simple_asn1` | 0.6.4 | ISC |
| `slab` | 0.4.12 | MIT |
| `smallvec` | 1.16.6 | MIT OR Apache-2.0 |
| `socket2` | 0.6.5 | MIT OR Apache-2.0 |
| `spin` | 0.9.9 | MIT |
| `spki` | 0.7.3 | Apache-2.0 OR MIT |
| `sqlx` | 0.8.6 | MIT OR Apache-2.0 |
| `sqlx-core` | 0.8.6 | MIT OR Apache-2.0 |
| `sqlx-macros` | 0.8.6 | MIT OR Apache-2.0 |
| `sqlx-macros-core` | 0.8.6 | MIT OR Apache-2.0 |
| `sqlx-mysql` | 0.8.6 | MIT OR Apache-2.0 |
| `sqlx-postgres` | 0.8.6 | MIT OR Apache-2.0 |
| `sqlx-sqlite` | 0.8.6 | MIT OR Apache-2.0 |
| `stable_deref_trait` | 1.2.1 | MIT OR Apache-2.0 |
| `stringprep` | 0.1.5 | MIT/Apache-2.0 |
| `subtle` | 2.6.1 | BSD-3-Clause |
| `syn` | 2.0.119 | MIT OR Apache-2.0 |
| `syn` | 3.0.10 | MIT OR Apache-2.0 |
| `sync_wrapper` | 1.0.2 | Apache-2.0 |
| `synstructure` | 0.14.0 | MIT |
| `thiserror` | 2.0.21 | MIT OR Apache-2.0 |
| `thiserror-impl` | 2.0.21 | MIT OR Apache-2.0 |
| `thread_local` | 1.1.10 | MIT OR Apache-2.0 |
| `time` | 0.3.55 | MIT OR Apache-2.0 |
| `time-core` | 0.1.9 | MIT OR Apache-2.0 |
| `time-macros` | 0.2.32 | MIT OR Apache-2.0 |
| `tinystr` | 0.8.5 | Unicode-3.0 |
| `tinyvec` | 1.13.3 | Zlib OR Apache-2.0 OR MIT |
| `tokio` | 1.54.1 | MIT |
| `tokio-macros` | 2.7.2 | MIT |
| `tokio-rustls` | 0.26.6 | MIT OR Apache-2.0 |
| `tokio-stream` | 0.1.19 | MIT |
| `tokio-tungstenite` | 0.29.0 | MIT |
| `tokio-util` | 0.7.20 | MIT |
| `tower` | 0.5.3 | MIT |
| `tower-http` | 0.6.11 | MIT |
| `tower-layer` | 0.3.3 | MIT |
| `tower-service` | 0.3.3 | MIT |
| `tracing` | 0.1.44 | MIT |
| `tracing-attributes` | 0.1.31 | MIT |
| `tracing-core` | 0.1.36 | MIT |
| `tracing-log` | 0.2.0 | MIT |
| `tracing-serde` | 0.2.0 | MIT |
| `tracing-subscriber` | 0.3.23 | MIT |
| `try-lock` | 0.2.5 | MIT |
| `tungstenite` | 0.29.0 | MIT OR Apache-2.0 |
| `typenum` | 1.20.1 | MIT OR Apache-2.0 |
| `unicase` | 2.10.0 | MIT OR Apache-2.0 |
| `unicode-bidi` | 0.3.18 | MIT OR Apache-2.0 |
| `unicode-ident` | 1.0.27 | (MIT OR Apache-2.0) AND Unicode-3.0 |
| `unicode-normalization` | 0.1.26 | (MIT OR Apache-2.0) AND Unicode-3.0 |
| `unicode-properties` | 0.1.5 | (MIT OR Apache-2.0) AND Unicode-3.0 |
| `universal-hash` | 0.5.1 | MIT OR Apache-2.0 |
| `untrusted` | 0.9.0 | ISC |
| `url` | 2.5.9 | MIT OR Apache-2.0 |
| `utf8_iter` | 1.1.0 | Apache-2.0 OR MIT |
| `utf_types` | 1.0.0 | Apache-2.0 OR MIT |
| `uuid` | 1.29.3 | Apache-2.0 OR MIT |
| `valuable` | 0.1.1 | MIT |
| `want` | 0.3.2 | MIT |
| `wasi` | 0.11.1+wasi-snapshot-preview1 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| `wasip2` | 1.0.4+wasi-0.2.12 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| `wasite` | 0.1.0 | Apache-2.0 OR BSL-1.0 OR MIT |
| `wasm-bindgen` | 0.2.130 | MIT OR Apache-2.0 |
| `wasm-bindgen-futures` | 0.4.80 | MIT OR Apache-2.0 |
| `wasm-bindgen-macro` | 0.2.130 | MIT OR Apache-2.0 |
| `wasm-bindgen-macro-support` | 0.2.130 | MIT OR Apache-2.0 |
| `wasm-bindgen-shared` | 0.2.130 | MIT OR Apache-2.0 |
| `wasm-streams` | 0.4.2 | MIT OR Apache-2.0 |
| `web-sys` | 0.3.107 | MIT OR Apache-2.0 |
| `web-time` | 1.1.0 | MIT OR Apache-2.0 |
| `webpki-roots` | 1.0.12 | CDLA-Permissive-2.0 |
| `weezl` | 0.1.12 | MIT OR Apache-2.0 |
| `whoami` | 1.6.1 | Apache-2.0 OR BSL-1.0 OR MIT |
| `windows-core` | 0.62.2 | MIT OR Apache-2.0 |
| `windows-implement` | 0.60.2 | MIT OR Apache-2.0 |
| `windows-interface` | 0.59.3 | MIT OR Apache-2.0 |
| `windows-link` | 0.2.1 | MIT OR Apache-2.0 |
| `windows-result` | 0.4.1 | MIT OR Apache-2.0 |
| `windows-strings` | 0.5.1 | MIT OR Apache-2.0 |
| `windows-sys` | 0.48.0 | MIT OR Apache-2.0 |
| `windows-sys` | 0.52.0 | MIT OR Apache-2.0 |
| `windows-sys` | 0.61.2 | MIT OR Apache-2.0 |
| `windows-targets` | 0.48.5 | MIT OR Apache-2.0 |
| `windows-targets` | 0.52.6 | MIT OR Apache-2.0 |
| `windows_aarch64_gnullvm` | 0.48.5 | MIT OR Apache-2.0 |
| `windows_aarch64_gnullvm` | 0.52.6 | MIT OR Apache-2.0 |
| `windows_aarch64_msvc` | 0.48.5 | MIT OR Apache-2.0 |
| `windows_aarch64_msvc` | 0.52.6 | MIT OR Apache-2.0 |
| `windows_i686_gnu` | 0.48.5 | MIT OR Apache-2.0 |
| `windows_i686_gnu` | 0.52.6 | MIT OR Apache-2.0 |
| `windows_i686_gnullvm` | 0.52.6 | MIT OR Apache-2.0 |
| `windows_i686_msvc` | 0.48.5 | MIT OR Apache-2.0 |
| `windows_i686_msvc` | 0.52.6 | MIT OR Apache-2.0 |
| `windows_x86_64_gnu` | 0.48.5 | MIT OR Apache-2.0 |
| `windows_x86_64_gnu` | 0.52.6 | MIT OR Apache-2.0 |
| `windows_x86_64_gnullvm` | 0.48.5 | MIT OR Apache-2.0 |
| `windows_x86_64_gnullvm` | 0.52.6 | MIT OR Apache-2.0 |
| `windows_x86_64_msvc` | 0.48.5 | MIT OR Apache-2.0 |
| `windows_x86_64_msvc` | 0.52.6 | MIT OR Apache-2.0 |
| `wit-bindgen` | 0.57.1 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| `writeable` | 0.6.4 | Unicode-3.0 |
| `yoke` | 0.8.4 | Unicode-3.0 |
| `yoke-derive` | 0.8.4 | Unicode-3.0 |
| `zerocopy` | 0.8.66 | BSD-2-Clause OR Apache-2.0 OR MIT |
| `zerocopy-derive` | 0.8.66 | BSD-2-Clause OR Apache-2.0 OR MIT |
| `zerofrom` | 0.1.8 | Unicode-3.0 |
| `zerofrom-derive` | 0.1.8 | Unicode-3.0 |
| `zeroize` | 1.9.2 | Apache-2.0 OR MIT |
| `zeroize_derive` | 1.5.0 | Apache-2.0 OR MIT |
| `zerotrie` | 0.2.5 | Unicode-3.0 |
| `zerovec` | 0.11.9 | Unicode-3.0 |
| `zerovec-derive` | 0.11.7 | Unicode-3.0 |
| `zlib-rs` | 0.6.9 | Zlib |
| `zmij` | 1.0.23 | MIT |
| `zune-core` | 0.5.4 | MIT OR Apache-2.0 OR Zlib |
| `zune-jpeg` | 0.5.15 | MIT OR Apache-2.0 OR Zlib |

## Rust runtime dependencies — desktop

Generated from `apps/desktop/Cargo.lock` (workspace members:
`crates/core`, `crates/app`).

| Crate | Version | Licence |
| --- | --- | --- |
| `ab_glyph` | 0.2.32 | Apache-2.0 |
| `ab_glyph_rasterizer` | 0.1.10 | Apache-2.0 |
| `adler2` | 2.0.1 | 0BSD OR MIT OR Apache-2.0 |
| `aead` | 0.5.2 | MIT OR Apache-2.0 |
| `ahash` | 0.8.15 | MIT OR Apache-2.0 |
| `aligned` | 0.4.3 | MIT OR Apache-2.0 |
| `aligned-vec` | 0.6.4 | MIT |
| `android-activity` | 0.6.1 | MIT OR Apache-2.0 |
| `android-properties` | 0.2.2 | MIT |
| `android_system_properties` | 0.1.6 | MIT OR Apache-2.0 |
| `anyhow` | 1.0.105 | MIT OR Apache-2.0 |
| `arbitrary` | 1.5.0 | MIT OR Apache-2.0 |
| `arg_enum_proc_macro` | 0.3.4 | MIT |
| `argon2` | 0.5.3 | MIT OR Apache-2.0 |
| `arrayref` | 0.3.9 | BSD-2-Clause |
| `arrayvec` | 0.7.9 | MIT OR Apache-2.0 |
| `as-raw-xcb-connection` | 1.0.1 | MIT OR Apache-2.0 |
| `as-slice` | 0.2.1 | MIT OR Apache-2.0 |
| `ash` | 0.38.0+1.3.281 | MIT OR Apache-2.0 |
| `askama` | 0.16.1 | MIT OR Apache-2.0 |
| `askama_derive` | 0.16.1 | MIT OR Apache-2.0 |
| `askama_macros` | 0.16.1 | MIT OR Apache-2.0 |
| `askama_parser` | 0.16.1 | MIT OR Apache-2.0 |
| `async-broadcast` | 0.7.2 | MIT OR Apache-2.0 |
| `async-channel` | 2.5.0 | Apache-2.0 OR MIT |
| `async-compat` | 0.2.7 | Apache-2.0 OR MIT |
| `async-executor` | 1.14.1 | Apache-2.0 OR MIT |
| `async-io` | 2.6.0 | Apache-2.0 OR MIT |
| `async-lock` | 3.5.0 | Apache-2.0 OR MIT |
| `async-process` | 2.5.0 | Apache-2.0 OR MIT |
| `async-recursion` | 1.2.0 | MIT OR Apache-2.0 |
| `async-signal` | 0.2.14 | Apache-2.0 OR MIT |
| `async-task` | 4.7.1 | Apache-2.0 OR MIT |
| `async-trait` | 0.1.92 | MIT OR Apache-2.0 |
| `atomic-waker` | 1.1.2 | Apache-2.0 OR MIT |
| `av-scenechange` | 0.14.1 | MIT |
| `av1-grain` | 0.2.5 | BSD-2-Clause |
| `avif-serialize` | 0.8.9 | BSD-3-Clause |
| `base64` | 0.22.1 | MIT OR Apache-2.0 |
| `base64` | 0.23.1 | MIT OR Apache-2.0 |
| `base64ct` | 1.8.3 | Apache-2.0 OR MIT |
| `basic-toml` | 0.1.10 | MIT OR Apache-2.0 |
| `bit-set` | 0.8.0 | Apache-2.0 OR MIT |
| `bit-vec` | 0.8.0 | Apache-2.0 OR MIT |
| `bit_field` | 0.10.4 | MIT OR Apache-2.0 |
| `bitflags` | 1.3.2 | MIT/Apache-2.0 |
| `bitflags` | 2.13.2 | MIT OR Apache-2.0 |
| `bitstream-io` | 4.10.0 | MIT/Apache-2.0 |
| `blake2` | 0.10.6 | MIT OR Apache-2.0 |
| `block` | 0.1.6 | MIT |
| `block-buffer` | 0.10.4 | MIT OR Apache-2.0 |
| `block-buffer` | 0.12.1 | MIT OR Apache-2.0 |
| `block2` | 0.5.1 | MIT |
| `block2` | 0.6.2 | MIT |
| `blocking` | 1.7.0 | Apache-2.0 OR MIT |
| `bumpalo` | 3.20.4 | MIT OR Apache-2.0 |
| `bytemuck` | 1.25.2 | Zlib OR Apache-2.0 OR MIT |
| `bytemuck_derive` | 1.12.1 | Zlib OR Apache-2.0 OR MIT |
| `byteorder-lite` | 0.1.0 | Unlicense OR MIT |
| `bytes` | 1.12.2 | MIT |
| `calloop` | 0.13.0 | MIT |
| `calloop` | 0.14.5 | MIT |
| `calloop-wayland-source` | 0.3.0 | MIT |
| `calloop-wayland-source` | 0.4.1 | MIT |
| `camino` | 1.2.6 | MIT OR Apache-2.0 |
| `cargo-platform` | 0.3.3 | MIT OR Apache-2.0 |
| `cargo_metadata` | 0.23.1 | MIT |
| `cfg-if` | 1.0.5 | MIT OR Apache-2.0 |
| `chacha20` | 0.10.2 | MIT OR Apache-2.0 |
| `chacha20` | 0.9.1 | Apache-2.0 OR MIT |
| `chacha20poly1305` | 0.10.1 | Apache-2.0 OR MIT |
| `chrono` | 0.4.45 | MIT OR Apache-2.0 |
| `cipher` | 0.4.4 | MIT OR Apache-2.0 |
| `clipboard-win` | 5.4.3 | BSL-1.0 |
| `clipboard_macos` | 0.1.1 | Apache-2.0 |
| `clipboard_wayland` | 0.2.2 | Apache-2.0 |
| `clipboard_x11` | 0.4.3 | MIT |
| `codespan-reporting` | 0.12.0 | Apache-2.0 |
| `codespan-reporting` | 0.13.1 | Apache-2.0 |
| `color_quant` | 1.1.0 | MIT |
| `combine` | 4.6.9 | MIT |
| `concurrent-queue` | 2.5.0 | Apache-2.0 OR MIT |
| `const-oid` | 0.10.3 | Apache-2.0 OR MIT |
| `core-foundation` | 0.10.1 | MIT OR Apache-2.0 |
| `core-foundation` | 0.9.4 | MIT OR Apache-2.0 |
| `core-foundation-sys` | 0.8.7 | MIT OR Apache-2.0 |
| `core-graphics` | 0.23.2 | MIT OR Apache-2.0 |
| `core-graphics-types` | 0.1.3 | MIT OR Apache-2.0 |
| `core-graphics-types` | 0.2.0 | MIT OR Apache-2.0 |
| `core_maths` | 0.1.1 | MIT |
| `cosmic-text` | 0.15.0 | MIT OR Apache-2.0 |
| `cpufeatures` | 0.2.17 | MIT OR Apache-2.0 |
| `cpufeatures` | 0.3.1 | MIT OR Apache-2.0 |
| `crc32fast` | 1.5.6 | MIT OR Apache-2.0 |
| `crossbeam-deque` | 0.8.8 | MIT OR Apache-2.0 |
| `crossbeam-epoch` | 0.9.21 | MIT OR Apache-2.0 |
| `crossbeam-utils` | 0.8.23 | MIT OR Apache-2.0 |
| `crunchy` | 0.2.4 | MIT |
| `cryoglyph` | 0.1.0 | MIT OR Apache-2.0 OR Zlib |
| `crypto-common` | 0.1.7 | MIT OR Apache-2.0 |
| `crypto-common` | 0.2.2 | MIT OR Apache-2.0 |
| `ctor` | 0.10.1 | Apache-2.0 OR MIT |
| `cursor-icon` | 1.2.0 | MIT OR Apache-2.0 OR Zlib |
| `data-encoding` | 2.11.1 | MIT |
| `data-url` | 0.3.2 | MIT OR Apache-2.0 |
| `digest` | 0.10.7 | MIT OR Apache-2.0 |
| `digest` | 0.11.3 | MIT OR Apache-2.0 |
| `directories` | 6.0.0 | MIT OR Apache-2.0 |
| `dirs-sys` | 0.5.0 | MIT OR Apache-2.0 |
| `dispatch` | 0.2.0 | MIT |
| `dispatch2` | 0.3.1 | Zlib OR Apache-2.0 OR MIT |
| `displaydoc` | 0.2.7 | MIT OR Apache-2.0 |
| `dlib` | 0.5.3 | MIT |
| `document-features` | 0.2.12 | MIT OR Apache-2.0 |
| `downcast-rs` | 1.2.1 | MIT/Apache-2.0 |
| `dpi` | 0.1.2 | Apache-2.0 AND MIT |
| `dtor` | 0.8.1 | Apache-2.0 OR MIT |
| `either` | 1.19.0 | MIT OR Apache-2.0 |
| `endi` | 1.1.1 | MIT |
| `enumflags2` | 0.7.12 | MIT OR Apache-2.0 |
| `enumflags2_derive` | 0.7.12 | MIT OR Apache-2.0 |
| `equator` | 0.4.2 | MIT |
| `equator-macro` | 0.4.2 | MIT |
| `equivalent` | 1.0.3 | Apache-2.0 OR MIT |
| `errno` | 0.3.15 | MIT OR Apache-2.0 |
| `error-code` | 3.4.0 | BSL-1.0 |
| `etagere` | 0.2.15 | MIT/Apache-2.0 |
| `euclid` | 0.22.14 | MIT OR Apache-2.0 |
| `event-listener` | 5.4.2 | Apache-2.0 OR MIT |
| `event-listener-strategy` | 0.5.4 | Apache-2.0 OR MIT |
| `exr` | 1.74.3 | BSD-3-Clause |
| `fallible-iterator` | 0.3.0 | MIT/Apache-2.0 |
| `fallible-streaming-iterator` | 0.1.9 | MIT/Apache-2.0 |
| `fastrand` | 2.5.0 | Apache-2.0 OR MIT |
| `fax` | 0.2.7 | MIT |
| `fdeflate` | 0.3.7 | MIT OR Apache-2.0 |
| `flate2` | 1.1.11 | MIT OR Apache-2.0 |
| `float-cmp` | 0.9.0 | MIT |
| `float_next_after` | 1.0.0 | MIT |
| `fnv` | 1.0.7 | Apache-2.0 / MIT |
| `foldhash` | 0.1.5 | Zlib |
| `foldhash` | 0.2.0 | Zlib |
| `font-types` | 0.10.1 | MIT OR Apache-2.0 |
| `font-types` | 0.12.7 | MIT OR Apache-2.0 |
| `fontconfig-parser` | 0.5.8 | MIT |
| `fontdb` | 0.23.0 | MIT |
| `foreign-types` | 0.5.0 | MIT/Apache-2.0 |
| `foreign-types-macros` | 0.2.4 | MIT/Apache-2.0 |
| `foreign-types-shared` | 0.3.1 | MIT/Apache-2.0 |
| `form_urlencoded` | 1.2.3 | MIT OR Apache-2.0 |
| `fs-err` | 3.3.2 | MIT OR Apache-2.0 |
| `futures` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-channel` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-core` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-executor` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-io` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-lite` | 2.6.1 | Apache-2.0 OR MIT |
| `futures-macro` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-sink` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-task` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-util` | 0.3.34 | MIT OR Apache-2.0 |
| `generic-array` | 0.14.7 | MIT |
| `gethostname` | 1.1.0 | Apache-2.0 |
| `getrandom` | 0.2.17 | MIT OR Apache-2.0 |
| `getrandom` | 0.3.4 | MIT OR Apache-2.0 |
| `getrandom` | 0.4.3 | MIT OR Apache-2.0 |
| `gif` | 0.13.3 | MIT OR Apache-2.0 |
| `gif` | 0.14.2 | MIT OR Apache-2.0 |
| `glam` | 0.25.0 | MIT OR Apache-2.0 |
| `glob` | 0.3.4 | MIT OR Apache-2.0 |
| `glow` | 0.16.0 | MIT OR Apache-2.0 OR Zlib |
| `glutin_wgl_sys` | 0.6.1 | Apache-2.0 |
| `goblin` | 0.8.2 | MIT |
| `gpu-alloc` | 0.6.2 | MIT OR Apache-2.0 |
| `gpu-alloc-types` | 0.3.1 | MIT OR Apache-2.0 |
| `gpu-allocator` | 0.27.0 | MIT OR Apache-2.0 |
| `gpu-descriptor` | 0.3.2 | MIT OR Apache-2.0 |
| `gpu-descriptor-types` | 0.2.0 | MIT OR Apache-2.0 |
| `guillotiere` | 0.6.2 | MIT/Apache-2.0 |
| `h2` | 0.4.21 | MIT |
| `half` | 2.7.1 | MIT OR Apache-2.0 |
| `harfrust` | 0.3.2 | MIT |
| `hashbrown` | 0.15.5 | MIT OR Apache-2.0 |
| `hashbrown` | 0.16.1 | MIT OR Apache-2.0 |
| `hashbrown` | 0.17.2 | MIT OR Apache-2.0 |
| `hashlink` | 0.12.2 | MIT OR Apache-2.0 |
| `heck` | 0.5.0 | MIT OR Apache-2.0 |
| `hermit-abi` | 0.5.3 | MIT OR Apache-2.0 |
| `hex` | 0.4.3 | MIT OR Apache-2.0 |
| `hexf-parse` | 0.2.1 | CC0-1.0 |
| `hmac` | 0.12.1 | MIT OR Apache-2.0 |
| `http` | 1.6.0 | MIT OR Apache-2.0 |
| `http-body` | 1.1.0 | MIT |
| `http-body-util` | 0.1.5 | MIT |
| `httparse` | 1.10.1 | MIT OR Apache-2.0 |
| `httpdate` | 1.0.3 | MIT OR Apache-2.0 |
| `hybrid-array` | 0.4.15 | MIT OR Apache-2.0 |
| `hyper` | 1.13.0 | MIT |
| `hyper-rustls` | 0.27.10 | Apache-2.0 OR ISC OR MIT |
| `hyper-util` | 0.1.21 | MIT |
| `iana-time-zone` | 0.1.65 | MIT OR Apache-2.0 |
| `iana-time-zone-haiku` | 0.1.2 | MIT OR Apache-2.0 |
| `iced` | 0.14.0 | MIT |
| `iced_core` | 0.14.0 | MIT |
| `iced_debug` | 0.14.0 | MIT |
| `iced_futures` | 0.14.0 | MIT |
| `iced_graphics` | 0.14.0 | MIT |
| `iced_program` | 0.14.0 | MIT |
| `iced_renderer` | 0.14.0 | MIT |
| `iced_runtime` | 0.14.0 | MIT |
| `iced_tiny_skia` | 0.14.1 | MIT |
| `iced_wgpu` | 0.14.0 | MIT |
| `iced_widget` | 0.14.2 | MIT |
| `iced_winit` | 0.14.1 | MIT |
| `icu_collections` | 2.4.0 | Unicode-3.0 |
| `icu_locale_core` | 2.4.0 | Unicode-3.0 |
| `icu_normalizer` | 2.4.0 | Unicode-3.0 |
| `icu_normalizer_data` | 2.4.0 | Unicode-3.0 |
| `icu_properties` | 2.4.0 | Unicode-3.0 |
| `icu_properties_data` | 2.4.0 | Unicode-3.0 |
| `icu_provider` | 2.4.0 | Unicode-3.0 |
| `idna` | 1.1.0 | MIT OR Apache-2.0 |
| `idna_adapter` | 1.2.2 | Apache-2.0 OR MIT |
| `image` | 0.25.10 | MIT OR Apache-2.0 |
| `image-webp` | 0.2.5 | MIT OR Apache-2.0 |
| `imagesize` | 0.13.0 | MIT |
| `imgref` | 1.12.3 | CC0-1.0 OR Apache-2.0 |
| `indexmap` | 2.14.2 | Apache-2.0 OR MIT |
| `inout` | 0.1.4 | MIT OR Apache-2.0 |
| `interpolate_name` | 0.2.4 | MIT |
| `ipnet` | 2.12.3 | MIT OR Apache-2.0 |
| `itertools` | 0.14.0 | MIT OR Apache-2.0 |
| `itoa` | 1.0.19 | MIT OR Apache-2.0 |
| `jni` | 0.22.4 | MIT OR Apache-2.0 |
| `jni-macros` | 0.22.4 | MIT OR Apache-2.0 |
| `jni-sys` | 0.3.1 | MIT OR Apache-2.0 |
| `jni-sys` | 0.4.1 | MIT OR Apache-2.0 |
| `jni-sys-macros` | 0.4.1 | MIT OR Apache-2.0 |
| `js-sys` | 0.3.107 | MIT OR Apache-2.0 |
| `kamadak-exif` | 0.6.2 | BSD-2-Clause |
| `khronos-egl` | 6.0.0 | MIT/Apache-2.0 |
| `kurbo` | 0.10.4 | MIT OR Apache-2.0 |
| `kurbo` | 0.11.3 | Apache-2.0 OR MIT |
| `lebe` | 0.5.3 | BSD-3-Clause |
| `libc` | 0.2.191 | MIT OR Apache-2.0 |
| `libfuzzer-sys` | 0.4.13 | (MIT OR Apache-2.0) AND NCSA |
| `libloading` | 0.8.9 | ISC |
| `libm` | 0.2.16 | MIT |
| `libredox` | 0.1.25 | MIT |
| `libsqlite3-sys` | 0.40.0 | MIT |
| `lilt` | 0.8.2 | MIT |
| `linebender_resource_handle` | 0.1.1 | Apache-2.0 OR MIT |
| `linux-raw-sys` | 0.12.1 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| `linux-raw-sys` | 0.4.15 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| `litemap` | 0.8.3 | Unicode-3.0 |
| `litrs` | 1.1.0 | MIT OR Apache-2.0 |
| `lock_api` | 0.4.14 | MIT OR Apache-2.0 |
| `log` | 0.4.35 | MIT OR Apache-2.0 |
| `loop9` | 0.1.5 | MIT |
| `lru` | 0.16.4 | MIT |
| `lru-slab` | 0.1.3 | MIT OR Apache-2.0 OR Zlib |
| `lyon` | 1.0.19 | MIT OR Apache-2.0 |
| `lyon_algorithms` | 1.0.22 | MIT OR Apache-2.0 |
| `lyon_geom` | 1.0.20 | MIT OR Apache-2.0 |
| `lyon_path` | 1.0.19 | MIT OR Apache-2.0 |
| `lyon_tessellation` | 1.0.23 | MIT OR Apache-2.0 |
| `malloc_buf` | 0.0.6 | MIT |
| `maybe-rayon` | 0.1.1 | MIT |
| `memchr` | 2.8.3 | Unlicense OR MIT |
| `memmap2` | 0.9.12 | MIT OR Apache-2.0 |
| `memoffset` | 0.9.1 | MIT |
| `metal` | 0.32.0 | MIT OR Apache-2.0 |
| `mime` | 0.3.18 | MIT OR Apache-2.0 |
| `mime_guess` | 2.0.5 | MIT |
| `minimal-lexical` | 0.2.1 | MIT/Apache-2.0 |
| `miniz_oxide` | 0.8.9 | MIT OR Zlib OR Apache-2.0 |
| `miniz_oxide` | 0.9.1 | MIT OR Zlib OR Apache-2.0 |
| `mio` | 1.2.5 | MIT |
| `moxcms` | 0.8.1 | BSD-3-Clause OR Apache-2.0 |
| `multiversion` | 0.8.1 | MIT OR Apache-2.0 |
| `multiversion-macros` | 0.8.1 | MIT OR Apache-2.0 |
| `mundy` | 0.2.3 | Apache-2.0 |
| `mutate_once` | 0.1.2 | BSD-2-Clause |
| `naga` | 27.0.3 | MIT OR Apache-2.0 |
| `ndk` | 0.9.0 | MIT OR Apache-2.0 |
| `ndk-context` | 0.1.1 | MIT OR Apache-2.0 |
| `ndk-sys` | 0.6.0+11769913 | MIT OR Apache-2.0 |
| `new_debug_unreachable` | 1.0.6 | MIT |
| `no_std_io2` | 0.9.4 | Apache-2.0 OR MIT |
| `nom` | 7.1.3 | MIT |
| `nom` | 8.0.0 | MIT |
| `noop_proc_macro` | 0.3.0 | MIT |
| `num-bigint` | 0.4.8 | MIT OR Apache-2.0 |
| `num-derive` | 0.4.2 | MIT OR Apache-2.0 |
| `num-integer` | 0.1.47 | MIT OR Apache-2.0 |
| `num-rational` | 0.4.2 | MIT OR Apache-2.0 |
| `num-traits` | 0.2.19 | MIT OR Apache-2.0 |
| `num_enum` | 0.7.6 | BSD-3-Clause OR MIT OR Apache-2.0 |
| `num_enum_derive` | 0.7.6 | BSD-3-Clause OR MIT OR Apache-2.0 |
| `objc` | 0.2.7 | MIT |
| `objc-sys` | 0.3.5 | MIT |
| `objc2` | 0.5.3 | MIT |
| `objc2` | 0.6.5 | MIT |
| `objc2-app-kit` | 0.2.2 | MIT |
| `objc2-app-kit` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-cloud-kit` | 0.2.2 | MIT |
| `objc2-cloud-kit` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-contacts` | 0.2.2 | MIT |
| `objc2-core-data` | 0.2.2 | MIT |
| `objc2-core-data` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-core-foundation` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-core-graphics` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-core-image` | 0.2.2 | MIT |
| `objc2-core-image` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-core-location` | 0.2.2 | MIT |
| `objc2-core-text` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-core-video` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-encode` | 4.1.0 | MIT |
| `objc2-foundation` | 0.2.2 | MIT |
| `objc2-foundation` | 0.3.2 | MIT |
| `objc2-io-surface` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-link-presentation` | 0.2.2 | MIT |
| `objc2-metal` | 0.2.2 | MIT |
| `objc2-quartz-core` | 0.2.2 | MIT |
| `objc2-quartz-core` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-symbols` | 0.2.2 | MIT |
| `objc2-ui-kit` | 0.2.2 | MIT |
| `objc2-uniform-type-identifiers` | 0.2.2 | MIT |
| `objc2-user-notifications` | 0.2.2 | MIT |
| `once_cell` | 1.21.4 | MIT OR Apache-2.0 |
| `opaque-debug` | 0.3.1 | MIT OR Apache-2.0 |
| `option-ext` | 0.2.0 | MPL-2.0 |
| `orbclient` | 0.3.55 | MIT |
| `ordered-float` | 5.5.1 | MIT |
| `ordered-stream` | 0.2.0 | MIT OR Apache-2.0 |
| `owned_ttf_parser` | 0.25.1 | Apache-2.0 |
| `parking` | 2.2.1 | Apache-2.0 OR MIT |
| `parking_lot` | 0.12.5 | MIT OR Apache-2.0 |
| `parking_lot_core` | 0.9.12 | MIT OR Apache-2.0 |
| `password-hash` | 0.5.0 | MIT OR Apache-2.0 |
| `paste` | 1.0.15 | MIT OR Apache-2.0 |
| `pastey` | 0.1.1 | MIT OR Apache-2.0 |
| `percent-encoding` | 2.3.2 | MIT OR Apache-2.0 |
| `pico-args` | 0.5.0 | MIT |
| `pin-project` | 1.2.0 | Apache-2.0 OR MIT |
| `pin-project-internal` | 1.2.0 | Apache-2.0 OR MIT |
| `pin-project-lite` | 0.2.19 | Apache-2.0 OR MIT |
| `piper` | 0.2.5 | MIT OR Apache-2.0 |
| `plain` | 0.2.3 | MIT/Apache-2.0 |
| `png` | 0.17.16 | MIT OR Apache-2.0 |
| `png` | 0.18.1 | MIT OR Apache-2.0 |
| `polling` | 3.11.0 | Apache-2.0 OR MIT |
| `poly1305` | 0.8.0 | Apache-2.0 OR MIT |
| `portable-atomic` | 1.15.0 | Apache-2.0 OR MIT |
| `portable-atomic-util` | 0.2.8 | Apache-2.0 OR MIT |
| `potential_utf` | 0.1.6 | Unicode-3.0 |
| `ppipac-core-ffi` | 0.1.4 | FSL-1.1-Apache-2.0 |
| `ppipac-desktop-app` | 0.1.4 | FSL-1.1-Apache-2.0 |
| `ppipac-desktop-core` | 0.1.4 | FSL-1.1-Apache-2.0 |
| `ppv-lite86` | 0.2.21 | MIT OR Apache-2.0 |
| `presser` | 0.3.1 | MIT OR Apache-2.0 |
| `proc-macro-crate` | 3.5.0 | MIT OR Apache-2.0 |
| `proc-macro2` | 1.0.107 | MIT OR Apache-2.0 |
| `profiling` | 1.0.18 | MIT OR Apache-2.0 |
| `profiling-procmacros` | 1.0.18 | MIT OR Apache-2.0 |
| `pxfm` | 0.1.30 | BSD-3-Clause OR Apache-2.0 |
| `qoi` | 0.4.1 | MIT/Apache-2.0 |
| `qrcode` | 0.13.0 | MIT OR Apache-2.0 |
| `qrcode` | 0.15.0 | MIT OR Apache-2.0 |
| `quick-error` | 2.0.1 | MIT/Apache-2.0 |
| `quick-xml` | 0.41.0 | MIT |
| `quinn` | 0.11.12 | MIT OR Apache-2.0 |
| `quinn-proto` | 0.11.19 | MIT OR Apache-2.0 |
| `quinn-udp` | 0.5.16 | MIT OR Apache-2.0 |
| `quote` | 1.0.47 | MIT OR Apache-2.0 |
| `r-efi` | 5.3.0 | MIT OR Apache-2.0 OR LGPL-2.1-or-later |
| `r-efi` | 6.0.0 | MIT OR Apache-2.0 OR LGPL-2.1-or-later |
| `rand` | 0.10.4 | MIT OR Apache-2.0 |
| `rand` | 0.8.8 | MIT OR Apache-2.0 |
| `rand` | 0.9.5 | MIT OR Apache-2.0 |
| `rand_chacha` | 0.3.1 | MIT OR Apache-2.0 |
| `rand_chacha` | 0.9.0 | MIT OR Apache-2.0 |
| `rand_core` | 0.10.1 | MIT OR Apache-2.0 |
| `rand_core` | 0.6.4 | MIT OR Apache-2.0 |
| `rand_core` | 0.9.5 | MIT OR Apache-2.0 |
| `rand_pcg` | 0.10.3 | MIT OR Apache-2.0 |
| `range-alloc` | 0.1.5 | MIT OR Apache-2.0 |
| `rangemap` | 1.9.0 | MIT/Apache-2.0 |
| `rav1e` | 0.8.1 | BSD-2-Clause |
| `ravif` | 0.13.0 | BSD-3-Clause |
| `raw-window-handle` | 0.6.2 | MIT OR Apache-2.0 OR Zlib |
| `rayon` | 1.12.0 | MIT OR Apache-2.0 |
| `rayon-core` | 1.13.0 | MIT OR Apache-2.0 |
| `read-fonts` | 0.35.0 | MIT OR Apache-2.0 |
| `read-fonts` | 0.41.0 | MIT OR Apache-2.0 |
| `redox_syscall` | 0.4.1 | MIT |
| `redox_syscall` | 0.5.18 | MIT |
| `redox_syscall` | 0.9.5 | MIT |
| `redox_users` | 0.5.3 | MIT |
| `renderdoc-sys` | 1.1.0 | MIT OR Apache-2.0 |
| `reqwest` | 0.12.28 | MIT OR Apache-2.0 |
| `resvg` | 0.45.1 | Apache-2.0 OR MIT |
| `rgb` | 0.8.53 | MIT |
| `ring` | 0.17.14 | Apache-2.0 AND ISC |
| `roxmltree` | 0.20.0 | MIT OR Apache-2.0 |
| `rsqlite-vfs` | 0.2.0 | MIT |
| `rusqlite` | 0.43.0 | MIT |
| `rustc-hash` | 1.1.0 | Apache-2.0/MIT |
| `rustc-hash` | 2.1.3 | Apache-2.0 OR MIT |
| `rustix` | 0.38.44 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| `rustix` | 1.1.6 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| `rustls` | 0.23.47 | Apache-2.0 OR ISC OR MIT |
| `rustls-pki-types` | 1.16.0 | MIT OR Apache-2.0 |
| `rustls-webpki` | 0.103.17 | ISC |
| `rustversion` | 1.0.23 | MIT OR Apache-2.0 |
| `rustybuzz` | 0.20.1 | MIT |
| `ryu` | 1.0.23 | Apache-2.0 OR BSL-1.0 |
| `scoped-tls` | 1.0.1 | MIT/Apache-2.0 |
| `scopeguard` | 1.2.0 | MIT OR Apache-2.0 |
| `scroll` | 0.12.0 | MIT |
| `scroll_derive` | 0.12.1 | MIT |
| `sctk-adwaita` | 0.10.1 | MIT |
| `self_cell` | 1.3.0 | Apache-2.0 OR GPL-2.0-only |
| `semver` | 1.0.28 | MIT OR Apache-2.0 |
| `serde` | 1.0.229 | MIT OR Apache-2.0 |
| `serde_core` | 1.0.229 | MIT OR Apache-2.0 |
| `serde_derive` | 1.0.229 | MIT OR Apache-2.0 |
| `serde_json` | 1.0.154 | MIT OR Apache-2.0 |
| `serde_repr` | 0.1.21 | MIT OR Apache-2.0 |
| `serde_spanned` | 1.1.3 | MIT OR Apache-2.0 |
| `serde_urlencoded` | 0.7.1 | MIT/Apache-2.0 |
| `sha1` | 0.11.0 | MIT OR Apache-2.0 |
| `sha2` | 0.10.9 | MIT OR Apache-2.0 |
| `signal-hook-registry` | 1.4.8 | MIT OR Apache-2.0 |
| `simd-adler32` | 0.3.10 | MIT |
| `simd_cesu8` | 1.2.0 | Apache-2.0 OR MIT |
| `simd_helpers` | 0.1.1 | MIT |
| `simdutf8` | 0.1.5 | MIT OR Apache-2.0 |
| `simplecss` | 0.2.2 | Apache-2.0 OR MIT |
| `siphasher` | 1.0.4 | MIT OR Apache-2.0 |
| `skrifa` | 0.37.0 | MIT OR Apache-2.0 |
| `skrifa` | 0.44.0 | MIT OR Apache-2.0 |
| `slab` | 0.4.12 | MIT |
| `slotmap` | 1.1.1 | Zlib |
| `smallvec` | 1.16.6 | MIT OR Apache-2.0 |
| `smawk` | 0.3.3 | MIT |
| `smithay-client-toolkit` | 0.19.2 | MIT |
| `smithay-client-toolkit` | 0.20.0 | MIT |
| `smithay-clipboard` | 0.7.3 | MIT |
| `smol_str` | 0.2.2 | MIT OR Apache-2.0 |
| `socket2` | 0.6.5 | MIT OR Apache-2.0 |
| `softbuffer` | 0.4.8 | MIT OR Apache-2.0 |
| `spirv` | 0.3.0+sdk-1.3.268.0 | Apache-2.0 |
| `sqlite-wasm-rs` | 0.6.3 | MIT |
| `stable_deref_trait` | 1.2.1 | MIT OR Apache-2.0 |
| `static_assertions` | 1.1.0 | MIT OR Apache-2.0 |
| `strict-num` | 0.1.1 | MIT |
| `subtle` | 2.6.1 | BSD-3-Clause |
| `svg_fmt` | 0.4.5 | MIT/Apache-2.0 |
| `svgtypes` | 0.15.3 | Apache-2.0 OR MIT |
| `swash` | 0.2.10 | Apache-2.0 OR MIT |
| `syn` | 2.0.119 | MIT OR Apache-2.0 |
| `syn` | 3.0.10 | MIT OR Apache-2.0 |
| `sync_wrapper` | 1.0.2 | Apache-2.0 |
| `synstructure` | 0.14.0 | MIT |
| `sys-locale` | 0.3.2 | MIT OR Apache-2.0 |
| `target-features` | 0.1.6 | MIT OR Apache-2.0 |
| `target-lexicon` | 0.13.6 | Apache-2.0 WITH LLVM-exception |
| `tempfile` | 3.27.0 | MIT OR Apache-2.0 |
| `termcolor` | 1.4.1 | Unlicense OR MIT |
| `textwrap` | 0.16.4 | MIT |
| `thiserror` | 1.0.69 | MIT OR Apache-2.0 |
| `thiserror` | 2.0.21 | MIT OR Apache-2.0 |
| `thiserror-impl` | 1.0.69 | MIT OR Apache-2.0 |
| `thiserror-impl` | 2.0.21 | MIT OR Apache-2.0 |
| `tiff` | 0.11.3 | MIT |
| `tiny-skia` | 0.11.4 | BSD-3-Clause |
| `tiny-skia-path` | 0.11.4 | BSD-3-Clause |
| `tiny-xlib` | 0.2.5 | MIT OR Apache-2.0 OR Zlib |
| `tinystr` | 0.8.5 | Unicode-3.0 |
| `tinyvec` | 1.13.3 | Zlib OR Apache-2.0 OR MIT |
| `tokio` | 1.54.1 | MIT |
| `tokio-macros` | 2.7.2 | MIT |
| `tokio-rustls` | 0.26.6 | MIT OR Apache-2.0 |
| `tokio-stream` | 0.1.19 | MIT |
| `tokio-tungstenite` | 0.30.0 | MIT |
| `tokio-util` | 0.7.20 | MIT |
| `toml` | 1.2.3+spec-1.1.0 | MIT OR Apache-2.0 |
| `toml_datetime` | 1.1.3+spec-1.1.0 | MIT OR Apache-2.0 |
| `toml_edit` | 0.25.21+spec-1.1.0 | MIT OR Apache-2.0 |
| `toml_parser` | 1.1.7+spec-1.1.0 | MIT OR Apache-2.0 |
| `toml_writer` | 1.2.0+spec-1.1.0 | MIT OR Apache-2.0 |
| `tower` | 0.5.3 | MIT |
| `tower-http` | 0.6.11 | MIT |
| `tower-layer` | 0.3.3 | MIT |
| `tower-service` | 0.3.3 | MIT |
| `tracing` | 0.1.44 | MIT |
| `tracing-attributes` | 0.1.31 | MIT |
| `tracing-core` | 0.1.36 | MIT |
| `try-lock` | 0.2.5 | MIT |
| `ttf-parser` | 0.25.1 | MIT OR Apache-2.0 |
| `tungstenite` | 0.30.0 | MIT OR Apache-2.0 |
| `typenum` | 1.20.1 | MIT OR Apache-2.0 |
| `uds_windows` | 1.2.1 | MIT |
| `unicase` | 2.10.0 | MIT OR Apache-2.0 |
| `unicode-bidi` | 0.3.18 | MIT OR Apache-2.0 |
| `unicode-bidi-mirroring` | 0.4.0 | MIT/Apache-2.0 |
| `unicode-ccc` | 0.4.0 | MIT/Apache-2.0 |
| `unicode-ident` | 1.0.27 | (MIT OR Apache-2.0) AND Unicode-3.0 |
| `unicode-linebreak` | 0.1.5 | Apache-2.0 |
| `unicode-properties` | 0.1.5 | (MIT OR Apache-2.0) AND Unicode-3.0 |
| `unicode-script` | 0.5.9 | MIT OR Apache-2.0 |
| `unicode-segmentation` | 1.13.3 | MIT OR Apache-2.0 |
| `unicode-vo` | 0.1.0 | MIT/Apache-2.0 |
| `unicode-width` | 0.2.3 | MIT OR Apache-2.0 |
| `uniffi` | 0.33.0 | MPL-2.0 |
| `uniffi_bindgen` | 0.33.0 | MPL-2.0 |
| `uniffi_core` | 0.33.0 | MPL-2.0 |
| `uniffi_internal_macros` | 0.33.0 | MPL-2.0 |
| `uniffi_macros` | 0.33.0 | MPL-2.0 |
| `uniffi_meta` | 0.33.0 | MPL-2.0 |
| `uniffi_parse_rs` | 0.33.0 | MPL-2.0 |
| `uniffi_pipeline` | 0.33.0 | MPL-2.0 |
| `uniffi_udl` | 0.33.0 | MPL-2.0 |
| `universal-hash` | 0.5.1 | MIT OR Apache-2.0 |
| `untrusted` | 0.9.0 | ISC |
| `url` | 2.5.9 | MIT OR Apache-2.0 |
| `usvg` | 0.45.1 | Apache-2.0 OR MIT |
| `utf8_iter` | 1.1.0 | Apache-2.0 OR MIT |
| `utf_types` | 1.0.0 | Apache-2.0 OR MIT |
| `uuid` | 1.29.3 | Apache-2.0 OR MIT |
| `v_frame` | 0.3.9 | BSD-2-Clause |
| `want` | 0.3.2 | MIT |
| `wasi` | 0.11.1+wasi-snapshot-preview1 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| `wasip2` | 1.0.4+wasi-0.2.12 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| `wasm-bindgen` | 0.2.130 | MIT OR Apache-2.0 |
| `wasm-bindgen-futures` | 0.4.80 | MIT OR Apache-2.0 |
| `wasm-bindgen-macro` | 0.2.130 | MIT OR Apache-2.0 |
| `wasm-bindgen-macro-support` | 0.2.130 | MIT OR Apache-2.0 |
| `wasm-bindgen-shared` | 0.2.130 | MIT OR Apache-2.0 |
| `wasm-streams` | 0.4.2 | MIT OR Apache-2.0 |
| `wasmtimer` | 0.4.5 | MIT |
| `wayland-backend` | 0.3.17 | MIT |
| `wayland-client` | 0.31.15 | MIT |
| `wayland-csd-frame` | 0.3.0 | MIT |
| `wayland-cursor` | 0.31.14 | MIT |
| `wayland-protocols` | 0.32.13 | MIT |
| `wayland-protocols-experimental` | 20250721.0.1 | MIT |
| `wayland-protocols-misc` | 0.3.12 | MIT |
| `wayland-protocols-plasma` | 0.3.12 | MIT |
| `wayland-protocols-wlr` | 0.3.12 | MIT |
| `wayland-scanner` | 0.31.11 | MIT |
| `wayland-sys` | 0.31.11 | MIT |
| `web-sys` | 0.3.107 | MIT OR Apache-2.0 |
| `web-time` | 1.1.0 | MIT OR Apache-2.0 |
| `webpki-roots` | 0.26.11 | CDLA-Permissive-2.0 |
| `webpki-roots` | 1.0.12 | CDLA-Permissive-2.0 |
| `weedle2` | 5.0.0 | MIT |
| `weezl` | 0.1.12 | MIT OR Apache-2.0 |
| `wgpu` | 27.0.1 | MIT OR Apache-2.0 |
| `wgpu-core` | 27.0.3 | MIT OR Apache-2.0 |
| `wgpu-core-deps-apple` | 27.0.0 | MIT OR Apache-2.0 |
| `wgpu-core-deps-emscripten` | 27.0.0 | MIT OR Apache-2.0 |
| `wgpu-core-deps-windows-linux-android` | 27.0.0 | MIT OR Apache-2.0 |
| `wgpu-hal` | 27.0.4 | MIT OR Apache-2.0 |
| `wgpu-types` | 27.0.1 | MIT OR Apache-2.0 |
| `winapi-util` | 0.1.11 | Unlicense OR MIT |
| `window_clipboard` | 0.5.1 | MIT |
| `windows` | 0.58.0 | MIT OR Apache-2.0 |
| `windows` | 0.62.2 | MIT OR Apache-2.0 |
| `windows-collections` | 0.3.2 | MIT OR Apache-2.0 |
| `windows-core` | 0.58.0 | MIT OR Apache-2.0 |
| `windows-core` | 0.62.2 | MIT OR Apache-2.0 |
| `windows-future` | 0.3.2 | MIT OR Apache-2.0 |
| `windows-implement` | 0.58.0 | MIT OR Apache-2.0 |
| `windows-implement` | 0.60.2 | MIT OR Apache-2.0 |
| `windows-interface` | 0.58.0 | MIT OR Apache-2.0 |
| `windows-interface` | 0.59.3 | MIT OR Apache-2.0 |
| `windows-link` | 0.101.0 | MIT OR Apache-2.0 |
| `windows-link` | 0.2.1 | MIT OR Apache-2.0 |
| `windows-numerics` | 0.3.1 | MIT OR Apache-2.0 |
| `windows-result` | 0.2.0 | MIT OR Apache-2.0 |
| `windows-result` | 0.4.1 | MIT OR Apache-2.0 |
| `windows-strings` | 0.1.0 | MIT OR Apache-2.0 |
| `windows-strings` | 0.5.1 | MIT OR Apache-2.0 |
| `windows-sys` | 0.101.0 | MIT OR Apache-2.0 |
| `windows-sys` | 0.52.0 | MIT OR Apache-2.0 |
| `windows-sys` | 0.59.0 | MIT OR Apache-2.0 |
| `windows-sys` | 0.61.2 | MIT OR Apache-2.0 |
| `windows-targets` | 0.52.6 | MIT OR Apache-2.0 |
| `windows-threading` | 0.2.1 | MIT OR Apache-2.0 |
| `windows_aarch64_gnullvm` | 0.52.6 | MIT OR Apache-2.0 |
| `windows_aarch64_msvc` | 0.52.6 | MIT OR Apache-2.0 |
| `windows_i686_gnu` | 0.52.6 | MIT OR Apache-2.0 |
| `windows_i686_gnullvm` | 0.52.6 | MIT OR Apache-2.0 |
| `windows_i686_msvc` | 0.52.6 | MIT OR Apache-2.0 |
| `windows_x86_64_gnu` | 0.52.6 | MIT OR Apache-2.0 |
| `windows_x86_64_gnullvm` | 0.52.6 | MIT OR Apache-2.0 |
| `windows_x86_64_msvc` | 0.52.6 | MIT OR Apache-2.0 |
| `winit` | 0.30.13 | Apache-2.0 |
| `winnow` | 1.0.5 | MIT |
| `wit-bindgen` | 0.57.1 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| `writeable` | 0.6.4 | Unicode-3.0 |
| `x11-dl` | 2.21.0 | MIT |
| `x11rb` | 0.13.2 | MIT OR Apache-2.0 |
| `x11rb-protocol` | 0.13.2 | MIT OR Apache-2.0 |
| `xcursor` | 0.3.11 | MIT |
| `xkbcommon-dl` | 0.4.2 | MIT |
| `xkeysym` | 0.2.1 | MIT OR Apache-2.0 OR Zlib |
| `xmlwriter` | 0.1.0 | MIT |
| `y4m` | 0.8.0 | MIT |
| `yazi` | 0.2.2 | Apache-2.0 OR MIT |
| `yoke` | 0.8.4 | Unicode-3.0 |
| `yoke-derive` | 0.8.4 | Unicode-3.0 |
| `zbus` | 5.19.0 | MIT |
| `zbus_macros` | 5.19.0 | MIT |
| `zbus_names` | 4.3.5 | MIT |
| `zcheapstr` | 1.4.0 | MIT |
| `zeno` | 0.3.3 | Apache-2.0 OR MIT |
| `zerocopy` | 0.8.66 | BSD-2-Clause OR Apache-2.0 OR MIT |
| `zerocopy-derive` | 0.8.66 | BSD-2-Clause OR Apache-2.0 OR MIT |
| `zerofrom` | 0.1.8 | Unicode-3.0 |
| `zerofrom-derive` | 0.1.8 | Unicode-3.0 |
| `zeroize` | 1.9.2 | Apache-2.0 OR MIT |
| `zeroize_derive` | 1.5.0 | Apache-2.0 OR MIT |
| `zerotrie` | 0.2.5 | Unicode-3.0 |
| `zerovec` | 0.11.9 | Unicode-3.0 |
| `zerovec-derive` | 0.11.7 | Unicode-3.0 |
| `zlib-rs` | 0.6.9 | Zlib |
| `zmij` | 1.0.23 | MIT |
| `zune-core` | 0.4.12 | MIT OR Apache-2.0 OR Zlib |
| `zune-core` | 0.5.4 | MIT OR Apache-2.0 OR Zlib |
| `zune-inflate` | 0.2.54 | MIT OR Apache-2.0 OR Zlib |
| `zune-jpeg` | 0.4.21 | MIT OR Apache-2.0 OR Zlib |
| `zune-jpeg` | 0.5.15 | MIT OR Apache-2.0 OR Zlib |
| `zvariant` | 5.15.1 | MIT |
| `zvariant_derive` | 5.15.1 | MIT |
| `zvariant_utils` | 4.2.0 | MIT |

## JavaScript runtime dependencies

### Web, mobile, WhatsApp bridge, and shared packages

Generated from the root `package-lock.json`.

| Package | Version | Licence |
| --- | --- | --- |
| `2g` | 1.0.1 | MIT |
| `@babel/code-frame` | 7.29.20 | MIT |
| `@babel/compat-data` | 7.29.17 | MIT |
| `@babel/core` | 7.29.17 | MIT |
| `@babel/generator` | 7.29.21 | MIT |
| `@babel/helper-annotate-as-pure` | 7.29.17 | MIT |
| `@babel/helper-compilation-targets` | 7.29.17 | MIT |
| `@babel/helper-create-class-features-plugin` | 7.29.17 | MIT |
| `@babel/helper-create-regexp-features-plugin` | 7.29.17 | MIT |
| `@babel/helper-define-polyfill-provider` | 0.6.8 | MIT |
| `@babel/helper-globals` | 7.29.17 | MIT |
| `@babel/helper-member-expression-to-functions` | 7.29.17 | MIT |
| `@babel/helper-module-imports` | 7.29.17 | MIT |
| `@babel/helper-module-transforms` | 7.29.17 | MIT |
| `@babel/helper-optimise-call-expression` | 7.29.17 | MIT |
| `@babel/helper-plugin-utils` | 7.29.17 | MIT |
| `@babel/helper-remap-async-to-generator` | 7.29.17 | MIT |
| `@babel/helper-replace-supers` | 7.29.17 | MIT |
| `@babel/helper-skip-transparent-expression-wrappers` | 7.29.17 | MIT |
| `@babel/helper-string-parser` | 7.29.20 | MIT |
| `@babel/helper-validator-identifier` | 7.29.20 | MIT |
| `@babel/helper-validator-option` | 7.29.17 | MIT |
| `@babel/helper-wrap-function` | 7.29.17 | MIT |
| `@babel/helpers` | 7.29.17 | MIT |
| `@babel/parser` | 7.29.21 | MIT |
| `@babel/plugin-proposal-decorators` | 7.29.17 | MIT |
| `@babel/plugin-proposal-export-default-from` | 7.29.17 | MIT |
| `@babel/plugin-syntax-decorators` | 7.29.17 | MIT |
| `@babel/plugin-syntax-dynamic-import` | 7.8.3 | MIT |
| `@babel/plugin-syntax-export-default-from` | 7.29.17 | MIT |
| `@babel/plugin-syntax-flow` | 7.29.17 | MIT |
| `@babel/plugin-syntax-jsx` | 7.29.17 | MIT |
| `@babel/plugin-syntax-nullish-coalescing-operator` | 7.8.3 | MIT |
| `@babel/plugin-syntax-optional-chaining` | 7.8.3 | MIT |
| `@babel/plugin-syntax-typescript` | 7.29.17 | MIT |
| `@babel/plugin-transform-arrow-functions` | 7.29.17 | MIT |
| `@babel/plugin-transform-async-generator-functions` | 7.29.17 | MIT |
| `@babel/plugin-transform-async-to-generator` | 7.29.17 | MIT |
| `@babel/plugin-transform-block-scoping` | 7.29.17 | MIT |
| `@babel/plugin-transform-class-properties` | 7.29.17 | MIT |
| `@babel/plugin-transform-class-static-block` | 7.29.17 | MIT |
| `@babel/plugin-transform-classes` | 7.29.17 | MIT |
| `@babel/plugin-transform-destructuring` | 7.29.17 | MIT |
| `@babel/plugin-transform-export-namespace-from` | 7.29.17 | MIT |
| `@babel/plugin-transform-flow-strip-types` | 7.29.17 | MIT |
| `@babel/plugin-transform-for-of` | 7.29.17 | MIT |
| `@babel/plugin-transform-logical-assignment-operators` | 7.29.17 | MIT |
| `@babel/plugin-transform-modules-commonjs` | 7.29.17 | MIT |
| `@babel/plugin-transform-named-capturing-groups-regex` | 7.29.17 | MIT |
| `@babel/plugin-transform-nullish-coalescing-operator` | 7.29.17 | MIT |
| `@babel/plugin-transform-object-rest-spread` | 7.29.17 | MIT |
| `@babel/plugin-transform-optional-catch-binding` | 7.29.17 | MIT |
| `@babel/plugin-transform-optional-chaining` | 7.29.17 | MIT |
| `@babel/plugin-transform-parameters` | 7.29.17 | MIT |
| `@babel/plugin-transform-private-methods` | 7.29.17 | MIT |
| `@babel/plugin-transform-private-property-in-object` | 7.29.17 | MIT |
| `@babel/plugin-transform-react-display-name` | 7.29.17 | MIT |
| `@babel/plugin-transform-react-jsx` | 7.29.17 | MIT |
| `@babel/plugin-transform-react-jsx-development` | 7.29.17 | MIT |
| `@babel/plugin-transform-react-jsx-self` | 7.29.7 | MIT |
| `@babel/plugin-transform-react-jsx-source` | 7.29.7 | MIT |
| `@babel/plugin-transform-react-pure-annotations` | 7.29.17 | MIT |
| `@babel/plugin-transform-regenerator` | 7.29.20 | MIT |
| `@babel/plugin-transform-runtime` | 7.29.17 | MIT |
| `@babel/plugin-transform-shorthand-properties` | 7.29.17 | MIT |
| `@babel/plugin-transform-template-literals` | 7.29.17 | MIT |
| `@babel/plugin-transform-typescript` | 7.29.17 | MIT |
| `@babel/plugin-transform-unicode-regex` | 7.29.17 | MIT |
| `@babel/preset-typescript` | 7.29.17 | MIT |
| `@babel/runtime` | 7.29.17 | MIT |
| `@babel/template` | 7.29.17 | MIT |
| `@babel/traverse` | 7.29.20 | MIT |
| `@babel/types` | 7.29.20 | MIT |
| `@cacheable/memory` | 2.2.0 | MIT |
| `@cacheable/node-cache` | 1.7.6 | MIT |
| `@cacheable/utils` | 2.5.0 | MIT |
| `@emnapi/runtime` | 1.11.3 | MIT |
| `@expo-google-fonts/bricolage-grotesque` | 0.4.1 | MIT AND OFL-1.1 |
| `@expo-google-fonts/instrument-sans` | 0.4.2 | MIT AND OFL-1.1 |
| `@expo-google-fonts/jost` | 0.4.2 | MIT AND OFL-1.1 |
| `@expo-google-fonts/unbounded` | 0.4.1 | MIT AND OFL-1.1 |
| `@expo/cli` | 58.1.23 | MIT |
| `@expo/code-signing-certificates` | 0.0.7 | MIT |
| `@expo/config` | 58.0.13 | MIT |
| `@expo/config-plugins` | 58.0.14 | MIT |
| `@expo/config-types` | 58.0.3 | MIT |
| `@expo/devcert` | 1.2.2 | MIT |
| `@expo/devtools` | 58.0.2 | MIT |
| `@expo/dom-webview` | 58.0.2 | MIT |
| `@expo/env` | 2.6.0 | MIT |
| `@expo/fingerprint` | 0.22.0 | MIT |
| `@expo/image-utils` | 0.12.7 | MIT |
| `@expo/inline-modules` | 0.2.11 | MIT |
| `@expo/json-file` | 11.2.1 | MIT |
| `@expo/local-build-cache-provider` | 58.0.13 | MIT |
| `@expo/log-box` | 58.0.15 | MIT |
| `@expo/log-box-utils` | 58.0.2 | MIT |
| `@expo/metro` | 58.1.0 | MIT |
| `@expo/metro-config` | 58.0.25 | MIT |
| `@expo/metro-file-map` | 58.0.8 | MIT |
| `@expo/metro-runtime` | 58.0.18 | MIT |
| `@expo/modules-macros-linux-arm64` | 0.33.0 | MIT |
| `@expo/modules-macros-linux-x64` | 0.33.0 | MIT |
| `@expo/modules-macros-win32-arm64` | 0.33.0 | MIT |
| `@expo/modules-macros-win32-x64` | 0.33.0 | MIT |
| `@expo/osascript` | 2.8.1 | MIT |
| `@expo/package-manager` | 1.14.2 | MIT |
| `@expo/platforms` | 58.0.1 | MIT |
| `@expo/plist` | 0.10.2 | MIT |
| `@expo/prebuild-config` | 58.0.21 | MIT |
| `@expo/require-utils` | 58.0.6 | MIT |
| `@expo/router-server` | 58.0.25 | MIT |
| `@expo/schema-utils` | 58.0.3 | MIT |
| `@expo/sdk-runtime-versions` | 1.0.1 | MIT |
| `@expo/spawn-async` | 1.8.0 | MIT |
| `@expo/sudo-prompt` | 9.3.2 | MIT |
| `@expo/ws-tunnel` | 2.1.1 | MIT |
| `@expo/xcpretty` | 4.4.7 | MIT |
| `@fastify/ajv-compiler` | 4.0.8 | MIT |
| `@fastify/deepmerge` | 3.2.4 | MIT |
| `@fastify/error` | 4.3.0 | MIT |
| `@fastify/fast-json-stringify-compiler` | 5.2.0 | MIT |
| `@fastify/forwarded` | 3.1.2 | MIT |
| `@fastify/merge-json-schemas` | 0.2.2 | MIT |
| `@fastify/proxy-addr` | 5.1.3 | MIT |
| `@hapi/boom` | 9.1.4 | BSD-3-Clause |
| `@hapi/hoek` | 9.3.0 | BSD-3-Clause |
| `@img/colour` | 1.1.0 | MIT |
| `@img/sharp-darwin-arm64` | 0.35.6 | Apache-2.0 |
| `@img/sharp-darwin-x64` | 0.35.6 | Apache-2.0 |
| `@img/sharp-freebsd-wasm32` | 0.35.6 | Apache-2.0 |
| `@img/sharp-libvips-darwin-arm64` | 1.3.5 | LGPL-3.0-or-later |
| `@img/sharp-libvips-darwin-x64` | 1.3.5 | LGPL-3.0-or-later |
| `@img/sharp-libvips-linux-arm` | 1.3.5 | LGPL-3.0-or-later |
| `@img/sharp-libvips-linux-arm64` | 1.3.5 | LGPL-3.0-or-later |
| `@img/sharp-libvips-linux-ppc64` | 1.3.5 | LGPL-3.0-or-later |
| `@img/sharp-libvips-linux-riscv64` | 1.3.5 | LGPL-3.0-or-later |
| `@img/sharp-libvips-linux-s390x` | 1.3.5 | LGPL-3.0-or-later |
| `@img/sharp-libvips-linux-x64` | 1.3.5 | LGPL-3.0-or-later |
| `@img/sharp-libvips-linuxmusl-arm64` | 1.3.5 | LGPL-3.0-or-later |
| `@img/sharp-libvips-linuxmusl-x64` | 1.3.5 | LGPL-3.0-or-later |
| `@img/sharp-linux-arm` | 0.35.6 | Apache-2.0 |
| `@img/sharp-linux-arm64` | 0.35.6 | Apache-2.0 |
| `@img/sharp-linux-ppc64` | 0.35.6 | Apache-2.0 |
| `@img/sharp-linux-riscv64` | 0.35.6 | Apache-2.0 |
| `@img/sharp-linux-s390x` | 0.35.6 | Apache-2.0 |
| `@img/sharp-linux-x64` | 0.35.6 | Apache-2.0 |
| `@img/sharp-linuxmusl-arm64` | 0.35.6 | Apache-2.0 |
| `@img/sharp-linuxmusl-x64` | 0.35.6 | Apache-2.0 |
| `@img/sharp-wasm32` | 0.35.6 | Apache-2.0 AND LGPL-3.0-or-later AND MIT |
| `@img/sharp-webcontainers-wasm32` | 0.35.6 | Apache-2.0 |
| `@img/sharp-win32-arm64` | 0.35.6 | Apache-2.0 AND LGPL-3.0-or-later |
| `@img/sharp-win32-ia32` | 0.35.6 | Apache-2.0 AND LGPL-3.0-or-later |
| `@img/sharp-win32-x64` | 0.35.6 | Apache-2.0 AND LGPL-3.0-or-later |
| `@isaacs/ttlcache` | 1.4.1 | ISC |
| `@jest/schemas` | 29.6.3 | MIT |
| `@jest/types` | 29.6.3 | MIT |
| `@jridgewell/gen-mapping` | 0.3.13 | MIT |
| `@jridgewell/remapping` | 2.3.5 | MIT |
| `@jridgewell/resolve-uri` | 3.1.3 | MIT |
| `@jridgewell/source-map` | 0.3.11 | MIT |
| `@jridgewell/sourcemap-codec` | 1.6.0 | MIT |
| `@jridgewell/trace-mapping` | 0.3.31 | MIT |
| `@keyv/bigmap` | 1.3.1 | MIT |
| `@keyv/serialize` | 1.1.1 | MIT |
| `@next/env` | 16.5.0 | MIT |
| `@next/safe-image-optimization` | 0.0.5 | MIT |
| `@next/safe-image-optimization-darwin-arm64` | 0.0.5 | MIT |
| `@next/safe-image-optimization-darwin-x64` | 0.0.5 | MIT |
| `@next/safe-image-optimization-freebsd-wasm` | 0.0.5 | MIT |
| `@next/safe-image-optimization-linux-arm64-gnu` | 0.0.5 | MIT |
| `@next/safe-image-optimization-linux-arm64-musl` | 0.0.5 | MIT |
| `@next/safe-image-optimization-linux-riscv64-gnu` | 0.0.5 | MIT |
| `@next/safe-image-optimization-linux-x64-gnu` | 0.0.5 | MIT |
| `@next/safe-image-optimization-linux-x64-musl` | 0.0.5 | MIT |
| `@next/safe-image-optimization-webcontainers-wasm` | 0.0.5 | MIT |
| `@next/safe-image-optimization-win32-arm64-msvc` | 0.0.5 | MIT |
| `@next/safe-image-optimization-win32-x64-msvc` | 0.0.5 | MIT |
| `@next/swc-darwin-arm64` | 16.5.0 | MIT |
| `@next/swc-darwin-x64` | 16.5.0 | MIT |
| `@next/swc-linux-arm64-gnu` | 16.5.0 | MIT |
| `@next/swc-linux-arm64-musl` | 16.5.0 | MIT |
| `@next/swc-linux-x64-gnu` | 16.5.0 | MIT |
| `@next/swc-linux-x64-musl` | 16.5.0 | MIT |
| `@next/swc-win32-arm64-msvc` | 16.5.0 | MIT |
| `@next/swc-win32-x64-msvc` | 16.5.0 | MIT |
| `@noble/ciphers` | 2.4.0 | MIT |
| `@noble/hashes` | 2.4.0 | MIT |
| `@noxcturnal/noxcturnal-darwin-arm64` | 0.2.2 | MIT |
| `@noxcturnal/noxcturnal-darwin-x64` | 0.2.2 | MIT |
| `@noxcturnal/noxcturnal-linux-arm64-gnu` | 0.2.2 | MIT |
| `@noxcturnal/noxcturnal-linux-arm64-musl` | 0.2.2 | MIT |
| `@noxcturnal/noxcturnal-linux-x64-gnu` | 0.2.2 | MIT |
| `@noxcturnal/noxcturnal-linux-x64-musl` | 0.2.2 | MIT |
| `@noxcturnal/noxcturnal-win32-arm64-msvc` | 0.2.2 | MIT |
| `@noxcturnal/noxcturnal-win32-x64-msvc` | 0.2.2 | MIT |
| `@oxc-project/types` | 0.154.0 | MIT |
| `@pinojs/redact` | 0.4.0 | MIT |
| `@playwright/test` | 1.65.2 | Apache-2.0 |
| `@protobufjs/aspromise` | 1.1.2 | BSD-3-Clause |
| `@protobufjs/base64` | 1.1.2 | BSD-3-Clause |
| `@protobufjs/codegen` | 2.0.5 | BSD-3-Clause |
| `@protobufjs/eventemitter` | 1.1.1 | BSD-3-Clause |
| `@protobufjs/fetch` | 1.1.1 | BSD-3-Clause |
| `@protobufjs/float` | 1.0.2 | BSD-3-Clause |
| `@protobufjs/path` | 1.1.2 | BSD-3-Clause |
| `@protobufjs/pool` | 1.1.0 | BSD-3-Clause |
| `@protobufjs/utf8` | 1.1.2 | BSD-3-Clause |
| `@radix-ui/primitive` | 1.2.0 | MIT |
| `@radix-ui/react-collection` | 1.2.0 | MIT |
| `@radix-ui/react-compose-refs` | 1.1.5 | MIT |
| `@radix-ui/react-context` | 1.3.0 | MIT |
| `@radix-ui/react-direction` | 1.2.0 | MIT |
| `@radix-ui/react-id` | 1.1.4 | MIT |
| `@radix-ui/react-presence` | 1.1.11 | MIT |
| `@radix-ui/react-primitive` | 2.2.0 | MIT |
| `@radix-ui/react-roving-focus` | 1.2.1 | MIT |
| `@radix-ui/react-slot` | 1.5.0 | MIT |
| `@radix-ui/react-tabs` | 1.2.1 | MIT |
| `@radix-ui/react-use-callback-ref` | 1.1.5 | MIT |
| `@radix-ui/react-use-controllable-state` | 1.3.0 | MIT |
| `@radix-ui/react-use-effect-event` | 0.0.5 | MIT |
| `@radix-ui/react-use-is-hydrated` | 0.1.3 | MIT |
| `@radix-ui/react-use-layout-effect` | 1.1.4 | MIT |
| `@react-native-cookies/cookies` | 6.2.1 | MIT |
| `@react-native/asset-utils` | 0.88.1 | MIT |
| `@react-native/asset-utils` | 0.88.2 | MIT |
| `@react-native/asset-utils` | 0.88.2 | MIT |
| `@react-native/babel-plugin-codegen` | 0.88.1 | MIT |
| `@react-native/babel-plugin-codegen` | 0.88.2 | MIT |
| `@react-native/babel-preset` | 0.88.2 | MIT |
| `@react-native/codegen` | 0.88.1 | MIT |
| `@react-native/codegen` | 0.88.2 | MIT |
| `@react-native/codegen` | 0.88.2 | MIT |
| `@react-native/community-cli-plugin` | 0.88.2 | MIT |
| `@react-native/debugger-frontend` | 0.88.1 | BSD-3-Clause |
| `@react-native/debugger-frontend` | 0.88.2 | BSD-3-Clause |
| `@react-native/debugger-shell` | 0.88.1 | MIT |
| `@react-native/debugger-shell` | 0.88.2 | MIT |
| `@react-native/dev-middleware` | 0.88.1 | MIT |
| `@react-native/dev-middleware` | 0.88.2 | MIT |
| `@react-native/gradle-plugin` | 0.88.2 | MIT |
| `@react-native/js-polyfills` | 0.88.1 | MIT |
| `@react-native/js-polyfills` | 0.88.2 | MIT |
| `@react-native/metro-babel-transformer` | 0.88.2 | MIT |
| `@react-native/metro-config` | 0.88.2 | MIT |
| `@react-native/normalize-colors` | 0.74.89 | MIT |
| `@react-native/normalize-colors` | 0.88.1 | MIT |
| `@react-native/normalize-colors` | 0.88.2 | MIT |
| `@react-native/virtualized-lists` | 0.88.2 | MIT |
| `@scure/base` | 2.4.0 | MIT |
| `@shopify/flash-list` | 2.3.3 | MIT |
| `@sinclair/typebox` | 0.27.12 | MIT |
| `@swc/helpers` | 0.5.24 | Apache-2.0 |
| `@tanstack/query-core` | 5.108.4 | MIT |
| `@tanstack/react-query` | 5.108.4 | MIT |
| `@types/babel__core` | 7.20.5 | MIT |
| `@types/babel__generator` | 7.27.0 | MIT |
| `@types/babel__template` | 7.4.4 | MIT |
| `@types/babel__traverse` | 7.28.0 | MIT |
| `@types/connect` | 3.4.38 | MIT |
| `@types/istanbul-lib-coverage` | 2.0.6 | MIT |
| `@types/istanbul-lib-report` | 3.0.3 | MIT |
| `@types/istanbul-reports` | 3.0.4 | MIT |
| `@types/node` | 20.19.43 | MIT |
| `@types/react` | 19.3.3 | MIT |
| `@types/react-dom` | 19.3.0 | MIT |
| `@types/react-test-renderer` | 19.3.1 | MIT |
| `@types/source-map` | 0.5.2 | MIT |
| `@types/ws` | 7.4.7 | MIT |
| `@types/yargs` | 17.0.35 | MIT |
| `@types/yargs-parser` | 21.0.3 | MIT |
| `@ungap/structured-clone` | 1.4.0 | ISC |
| `@xmldom/xmldom` | 0.8.15 | MIT |
| `@xmldom/xmldom` | 0.9.12 | MIT |
| `abort-controller` | 3.0.0 | MIT |
| `abstract-logging` | 2.0.1 | MIT |
| `accepts` | 1.3.8 | MIT |
| `accepts` | 2.0.0 | MIT |
| `accepts` | 2.0.0 | MIT |
| `accepts` | 2.0.0 | MIT |
| `acorn` | 8.19.0 | MIT |
| `agent-base` | 7.1.4 | MIT |
| `agent-cli-detector` | 0.1.8 | MIT |
| `ajv` | 8.20.0 | MIT |
| `ajv-formats` | 3.0.1 | MIT |
| `anser` | 1.4.10 | MIT |
| `ansi-escapes` | 4.3.2 | MIT |
| `ansi-regex` | 4.1.1 | MIT |
| `ansi-regex` | 5.0.1 | MIT |
| `ansi-styles` | 3.2.1 | MIT |
| `ansi-styles` | 3.2.1 | MIT |
| `ansi-styles` | 4.3.0 | MIT |
| `ansi-styles` | 5.2.0 | MIT |
| `arg` | 4.1.3 | MIT |
| `arg` | 5.0.2 | MIT |
| `argparse` | 2.0.1 | Python-2.0 |
| `asap` | 2.0.6 | MIT |
| `async-mutex` | 0.5.0 | MIT |
| `atomic-sleep` | 1.0.0 | MIT |
| `avvio` | 9.3.1 | MIT |
| `await-lock` | 2.2.2 | MIT |
| `babel-plugin-polyfill-corejs2` | 0.4.17 | MIT |
| `babel-plugin-polyfill-corejs3` | 0.13.0 | MIT |
| `babel-plugin-polyfill-regenerator` | 0.6.8 | MIT |
| `babel-plugin-react-compiler` | 1.0.0 | MIT |
| `babel-plugin-react-native-web` | 0.21.4 | MIT |
| `babel-plugin-syntax-hermes-parser` | 0.36.1 | MIT |
| `babel-plugin-transform-flow-enums` | 0.0.2 | MIT |
| `babel-preset-expo` | 58.0.28 | MIT |
| `badgin` | 1.2.3 | MIT |
| `baileys` | 7.2.3 | MIT |
| `baileys-core` | 0.6.1 | MIT |
| `balanced-match` | 4.0.4 | MIT |
| `base64-js` | 1.5.1 | MIT |
| `baseline-browser-mapping` | 2.11.41 | Apache-2.0 |
| `big-integer` | 1.6.52 | Unlicense |
| `boolbase` | 1.0.0 | ISC |
| `bplist-creator` | 0.1.0 | MIT |
| `bplist-parser` | 0.3.1 | MIT |
| `bplist-parser` | 0.3.2 | MIT |
| `brace-expansion` | 5.1.2 | MIT |
| `browserslist` | 4.29.6 | MIT |
| `bser` | 2.1.2 | MIT |
| `buffer-from` | 1.1.2 | MIT |
| `bytes` | 3.1.2 | MIT |
| `cacheable` | 2.5.0 | MIT |
| `camelcase` | 5.3.1 | MIT |
| `camelcase` | 6.3.0 | MIT |
| `caniuse-lite` | 1.0.30001829 | CC-BY-4.0 |
| `chalk` | 2.4.2 | MIT |
| `chalk` | 2.4.2 | MIT |
| `chalk` | 4.1.2 | MIT |
| `ci-info` | 3.9.0 | MIT |
| `cli-cursor` | 2.1.0 | MIT |
| `cli-spinners` | 2.9.2 | MIT |
| `client-only` | 0.0.1 | MIT |
| `cliui` | 6.0.0 | ISC |
| `cliui` | 8.0.1 | ISC |
| `clone` | 1.0.4 | MIT |
| `color-convert` | 1.9.3 | MIT |
| `color-convert` | 1.9.3 | MIT |
| `color-convert` | 2.0.1 | MIT |
| `color-name` | 1.1.3 | MIT |
| `color-name` | 1.1.3 | MIT |
| `color-name` | 1.1.4 | MIT |
| `commander` | 12.1.0 | MIT |
| `commander` | 2.20.3 | MIT |
| `commander` | 7.2.0 | MIT |
| `compressible` | 2.0.18 | MIT |
| `compression` | 1.8.2 | MIT |
| `connect` | 3.7.0 | MIT |
| `content-type` | 2.1.0 | MIT |
| `convert-source-map` | 2.0.0 | MIT |
| `cookie` | 2.0.2 | MIT |
| `core-js-compat` | 3.51.0 | MIT |
| `cross-fetch` | 3.2.0 | MIT |
| `cross-spawn` | 7.1.2 | MIT |
| `css-in-js-utils` | 3.1.0 | MIT |
| `css-select` | 5.2.2 | BSD-2-Clause |
| `css-tree` | 1.1.3 | MIT |
| `css-what` | 6.2.2 | BSD-2-Clause |
| `csstype` | 3.2.4 | MIT |
| `debug` | 2.6.9 | MIT |
| `debug` | 2.6.9 | MIT |
| `debug` | 2.6.9 | MIT |
| `debug` | 2.6.9 | MIT |
| `debug` | 3.2.7 | MIT |
| `debug` | 4.4.3 | MIT |
| `decamelize` | 1.2.0 | MIT |
| `defaults` | 1.0.4 | MIT |
| `define-lazy-prop` | 2.0.0 | MIT |
| `depd` | 2.0.0 | MIT |
| `dequal` | 2.0.3 | MIT |
| `destroy` | 1.2.0 | MIT |
| `detect-libc` | 2.1.2 | Apache-2.0 |
| `dijkstrajs` | 1.0.3 | MIT |
| `dnssd-advertise` | 1.1.6 | MIT |
| `dom-serializer` | 2.0.0 | MIT |
| `domelementtype` | 2.3.0 | BSD-2-Clause |
| `domhandler` | 5.0.3 | BSD-2-Clause |
| `domutils` | 3.2.2 | BSD-2-Clause |
| `ee-first` | 1.1.1 | MIT |
| `electron-to-chromium` | 1.5.497 | ISC |
| `emoji-regex` | 8.0.0 | MIT |
| `encodeurl` | 1.0.4 | MIT |
| `encodeurl` | 2.0.3 | MIT |
| `encodeurl` | 2.0.3 | MIT |
| `entities` | 4.5.0 | BSD-2-Clause |
| `error-stack-parser` | 2.1.4 | MIT |
| `es-errors` | 1.3.0 | MIT |
| `escalade` | 3.2.0 | MIT |
| `escape-html` | 1.0.3 | MIT |
| `escape-string-regexp` | 1.0.5 | MIT |
| `escape-string-regexp` | 4.0.0 | MIT |
| `etag` | 1.8.1 | MIT |
| `event-target-shim` | 5.0.1 | MIT |
| `expo` | 58.1.1 | MIT |
| `expo-application` | 58.1.2 | MIT |
| `expo-asset` | 58.0.21 | MIT |
| `expo-audio` | 58.0.12 | MIT |
| `expo-background-task` | 58.0.14 | MIT |
| `expo-clipboard` | 58.0.4 | MIT |
| `expo-constants` | 58.0.16 | MIT |
| `expo-contacts` | 58.0.12 | MIT |
| `expo-document-picker` | 58.0.5 | MIT |
| `expo-eas-client` | 58.0.2 | MIT |
| `expo-file-system` | 58.0.16 | MIT |
| `expo-font` | 58.0.12 | MIT |
| `expo-glass-effect` | 58.0.6 | MIT |
| `expo-haptics` | 58.0.8 | MIT |
| `expo-image` | 58.0.19 | MIT |
| `expo-image-loader` | 58.0.3 | MIT |
| `expo-image-picker` | 58.0.10 | MIT |
| `expo-intent-launcher` | 58.0.3 | MIT |
| `expo-json-utils` | 58.0.1 | MIT |
| `expo-keep-awake` | 58.0.4 | MIT |
| `expo-linking` | 58.0.17 | MIT |
| `expo-local-authentication` | 58.0.3 | MIT |
| `expo-manifests` | 58.0.1 | MIT |
| `expo-media-library` | 58.0.15 | MIT |
| `expo-modules-autolinking` | 58.1.0 | MIT |
| `expo-modules-cli` | 0.5.0 | MIT |
| `expo-modules-core` | 58.2.1 | MIT |
| `expo-modules-jsi` | 58.0.24 | MIT |
| `expo-modules-macros` | 0.33.0 | MIT |
| `expo-network` | 58.0.6 | MIT |
| `expo-notifications` | 58.1.11 | MIT |
| `expo-router` | 58.0.34 | MIT |
| `expo-secure-store` | 58.0.3 | MIT |
| `expo-server` | 58.1.1 | MIT |
| `expo-share-intent` | 9.0.0 | MIT |
| `expo-sharing` | 58.0.24 | MIT |
| `expo-splash-screen` | 58.0.15 | MIT |
| `expo-sqlite` | 58.0.18 | MIT |
| `expo-status-bar` | 58.0.5 | MIT |
| `expo-structured-headers` | 58.0.1 | MIT |
| `expo-task-manager` | 58.0.15 | MIT |
| `expo-updates` | 58.0.23 | MIT |
| `expo-updates-interface` | 58.0.1 | MIT |
| `expo-video` | 58.0.14 | MIT |
| `expo-video-thumbnails` | 58.0.3 | MIT |
| `exponential-backoff` | 3.1.3 | Apache-2.0 |
| `fast-base64-decode` | 1.0.0 | MIT |
| `fast-decode-uri-component` | 1.0.1 | MIT |
| `fast-deep-equal` | 3.1.3 | MIT |
| `fast-json-stringify` | 7.3.11 | MIT |
| `fast-querystring` | 1.1.2 | MIT |
| `fast-uri` | 3.1.9 | BSD-3-Clause |
| `fast-uri` | 4.2.4 | BSD-3-Clause |
| `fastify` | 5.12.8 | MIT |
| `fastq` | 1.20.3 | ISC |
| `fb-dotslash` | 0.5.8 | (MIT OR Apache-2.0) |
| `fb-watchman` | 2.0.4 | MIT |
| `fbjs` | 3.0.5 | MIT |
| `fbjs-css-vars` | 1.0.2 | MIT |
| `fdir` | 6.5.0 | MIT |
| `fetch-nodeshim` | 0.4.11 | MIT |
| `finalhandler` | 1.1.2 | MIT |
| `find-my-way` | 9.10.2 | MIT |
| `find-up` | 4.1.0 | MIT |
| `flow-enums-runtime` | 0.0.6 | MIT |
| `flow-estree` | 0.327.0 | MIT |
| `flow-estree` | 0.336.0 | MIT |
| `flow-estree` | 0.336.0 | MIT |
| `flow-estree` | 0.340.0 | MIT |
| `flow-estree` | 0.340.0 | MIT |
| `flow-parser` | 0.327.0 | MIT |
| `flow-parser` | 0.336.0 | MIT |
| `flow-parser` | 0.336.0 | MIT |
| `flow-parser` | 0.340.0 | MIT |
| `flow-parser` | 0.340.0 | MIT |
| `fresh` | 0.5.2 | MIT |
| `function-bind` | 1.1.2 | MIT |
| `gensync` | 1.0.0-beta.2 | MIT |
| `get-caller-file` | 2.0.5 | ISC |
| `graceful-fs` | 4.2.12 | BlueOak-1.0.0 |
| `has-flag` | 3.0.0 | MIT |
| `has-flag` | 3.0.0 | MIT |
| `has-flag` | 4.0.0 | MIT |
| `hashery` | 1.5.1 | MIT |
| `hasown` | 2.0.4 | MIT |
| `hermes-compiler` | 260318099.0.5 | MIT |
| `hermes-estree` | 0.36.1 | MIT |
| `hermes-parser` | 0.36.1 | MIT |
| `hookified` | 1.15.1 | MIT |
| `hookified` | 2.2.0 | MIT |
| `hosted-git-info` | 7.0.2 | ISC |
| `http-errors` | 2.0.1 | MIT |
| `https-proxy-agent` | 7.0.6 | MIT |
| `hyphenate-style-name` | 1.1.0 | BSD-3-Clause |
| `ignore` | 5.3.2 | MIT |
| `inherits` | 2.0.4 | ISC |
| `inline-style-prefixer` | 7.0.1 | MIT |
| `invariant` | 2.2.4 | MIT |
| `ipaddr.js` | 2.5.0 | MIT |
| `is-core-module` | 2.18.0 | MIT |
| `is-docker` | 2.2.1 | MIT |
| `is-fullwidth-code-point` | 3.0.0 | MIT |
| `is-wsl` | 2.2.0 | MIT |
| `isexe` | 2.0.0 | ISC |
| `jest-get-type` | 29.6.3 | MIT |
| `jest-util` | 29.7.0 | MIT |
| `jest-validate` | 29.7.0 | MIT |
| `jest-worker` | 29.7.0 | MIT |
| `jimp-compact` | 0.16.1 | MIT |
| `js-tokens` | 4.0.0 | MIT |
| `js-yaml` | 4.3.2 | MIT |
| `jsc-safe-url` | 0.2.4 | 0BSD |
| `jsesc` | 3.1.0 | MIT |
| `json-schema-ref-resolver` | 3.0.1 | MIT |
| `json-schema-traverse` | 1.0.0 | MIT |
| `json5` | 2.2.3 | MIT |
| `keyv` | 5.6.0 | MIT |
| `kleur` | 3.0.3 | MIT |
| `lan-network` | 0.2.1 | MIT |
| `leven` | 3.1.0 | MIT |
| `libsignal` | 7.0.1 | MIT |
| `light-my-request` | 6.8.1 | BSD-3-Clause |
| `lightningcss` | 1.33.0 | MPL-2.0 |
| `lightningcss-android-arm64` | 1.33.0 | MPL-2.0 |
| `lightningcss-darwin-arm64` | 1.33.0 | MPL-2.0 |
| `lightningcss-darwin-x64` | 1.33.0 | MPL-2.0 |
| `lightningcss-freebsd-x64` | 1.33.0 | MPL-2.0 |
| `lightningcss-linux-arm-gnueabihf` | 1.33.0 | MPL-2.0 |
| `lightningcss-linux-arm64-gnu` | 1.33.0 | MPL-2.0 |
| `lightningcss-linux-arm64-musl` | 1.33.0 | MPL-2.0 |
| `lightningcss-linux-x64-gnu` | 1.33.0 | MPL-2.0 |
| `lightningcss-linux-x64-musl` | 1.33.0 | MPL-2.0 |
| `lightningcss-win32-arm64-msvc` | 1.33.0 | MPL-2.0 |
| `lightningcss-win32-x64-msvc` | 1.33.0 | MPL-2.0 |
| `locate-path` | 5.0.0 | MIT |
| `lodash.debounce` | 4.0.8 | MIT |
| `lodash.throttle` | 4.1.1 | MIT |
| `log-symbols` | 2.2.0 | MIT |
| `long` | 5.3.2 | Apache-2.0 |
| `loose-envify` | 1.4.0 | MIT |
| `lru-cache` | 10.4.3 | ISC |
| `lru-cache` | 11.5.4 | BlueOak-1.0.0 |
| `lru-cache` | 5.1.1 | ISC |
| `mdn-data` | 2.0.14 | CC0-1.0 |
| `memoize-one` | 5.2.1 | MIT |
| `memoize-one` | 6.0.0 | MIT |
| `merge-stream` | 2.0.0 | MIT |
| `metro` | 0.87.3 | MIT |
| `metro` | 0.87.4 | MIT |
| `metro` | 0.88.1 | MIT |
| `metro-babel-transformer` | 0.87.3 | MIT |
| `metro-babel-transformer` | 0.87.4 | MIT |
| `metro-babel-transformer` | 0.88.1 | MIT |
| `metro-cache` | 0.87.3 | MIT |
| `metro-cache` | 0.87.4 | MIT |
| `metro-cache` | 0.88.1 | MIT |
| `metro-cache-key` | 0.87.3 | MIT |
| `metro-cache-key` | 0.87.4 | MIT |
| `metro-cache-key` | 0.88.1 | MIT |
| `metro-config` | 0.87.3 | MIT |
| `metro-config` | 0.87.4 | MIT |
| `metro-config` | 0.88.1 | MIT |
| `metro-core` | 0.87.3 | MIT |
| `metro-core` | 0.87.4 | MIT |
| `metro-core` | 0.88.1 | MIT |
| `metro-file-map` | 0.87.3 | MIT |
| `metro-file-map` | 0.87.4 | MIT |
| `metro-file-map` | 0.88.1 | MIT |
| `metro-minify-terser` | 0.87.3 | MIT |
| `metro-minify-terser` | 0.87.4 | MIT |
| `metro-minify-terser` | 0.88.1 | MIT |
| `metro-resolver` | 0.87.3 | MIT |
| `metro-resolver` | 0.87.4 | MIT |
| `metro-resolver` | 0.88.1 | MIT |
| `metro-runtime` | 0.87.3 | MIT |
| `metro-runtime` | 0.87.3 | MIT |
| `metro-runtime` | 0.87.4 | MIT |
| `metro-runtime` | 0.88.1 | MIT |
| `metro-source-map` | 0.87.3 | MIT |
| `metro-source-map` | 0.87.3 | MIT |
| `metro-source-map` | 0.87.4 | MIT |
| `metro-source-map` | 0.88.1 | MIT |
| `metro-symbolicate` | 0.87.3 | MIT |
| `metro-symbolicate` | 0.87.3 | MIT |
| `metro-symbolicate` | 0.87.4 | MIT |
| `metro-symbolicate` | 0.88.1 | MIT |
| `metro-transform-plugins` | 0.87.3 | MIT |
| `metro-transform-plugins` | 0.87.4 | MIT |
| `metro-transform-plugins` | 0.88.1 | MIT |
| `metro-transform-worker` | 0.87.3 | MIT |
| `metro-transform-worker` | 0.87.4 | MIT |
| `metro-transform-worker` | 0.88.1 | MIT |
| `mime` | 1.6.0 | MIT |
| `mime-db` | 1.52.0 | MIT |
| `mime-db` | 1.54.0 | MIT |
| `mime-types` | 2.1.35 | MIT |
| `mime-types` | 3.0.2 | MIT |
| `mime-types` | 3.0.2 | MIT |
| `mime-types` | 3.0.2 | MIT |
| `mimic-fn` | 1.2.0 | MIT |
| `minimatch` | 10.2.6 | BlueOak-1.0.0 |
| `ms` | 2.0.0 | MIT |
| `ms` | 2.0.0 | MIT |
| `ms` | 2.0.0 | MIT |
| `ms` | 2.0.0 | MIT |
| `ms` | 2.1.3 | MIT |
| `multitars` | 1.0.3 | MIT |
| `nanoid` | 3.3.20 | MIT |
| `negotiator` | 0.6.3 | MIT |
| `negotiator` | 0.6.4 | MIT |
| `negotiator` | 1.1.0 | MIT |
| `negotiator` | 1.1.0 | MIT |
| `negotiator` | 1.1.0 | MIT |
| `next` | 16.5.0 | MIT |
| `node-fetch` | 2.7.0 | MIT |
| `node-forge` | 1.4.4 | (BSD-3-Clause OR GPL-2.0) |
| `node-int64` | 0.4.0 | MIT |
| `node-releases` | 2.0.67 | MIT |
| `noxcturnal` | 0.2.2 | MIT |
| `npm-package-arg` | 11.0.3 | ISC |
| `nth-check` | 2.1.1 | BSD-2-Clause |
| `nullthrows` | 1.1.1 | MIT |
| `ob1` | 0.87.3 | MIT |
| `ob1` | 0.87.3 | MIT |
| `ob1` | 0.87.4 | MIT |
| `ob1` | 0.88.1 | MIT |
| `object-assign` | 4.1.1 | MIT |
| `on-exit-leak-free` | 2.1.2 | MIT |
| `on-finished` | 2.3.0 | MIT |
| `on-finished` | 2.4.2 | MIT |
| `on-headers` | 1.1.0 | MIT |
| `onetime` | 2.0.1 | MIT |
| `open` | 8.4.2 | MIT |
| `ora` | 3.4.0 | MIT |
| `p-limit` | 2.3.0 | MIT |
| `p-locate` | 4.1.0 | MIT |
| `p-try` | 2.2.0 | MIT |
| `parse-png` | 2.1.0 | MIT |
| `parseurl` | 1.3.3 | MIT |
| `path-exists` | 4.0.0 | MIT |
| `path-key` | 3.1.1 | MIT |
| `path-parse` | 1.0.7 | MIT |
| `picocolors` | 1.1.1 | ISC |
| `picomatch` | 2.3.2 | MIT |
| `picomatch` | 4.0.7 | MIT |
| `pino` | 9.14.0 | MIT |
| `pino-abstract-transport` | 2.0.0 | MIT |
| `pino-std-serializers` | 7.1.0 | MIT |
| `playwright` | 1.65.2 | Apache-2.0 |
| `playwright-core` | 1.65.2 | Apache-2.0 |
| `plist` | 3.1.1 | MIT |
| `pngjs` | 3.4.0 | MIT |
| `pngjs` | 5.0.0 | MIT |
| `postcss` | 8.5.23 | MIT |
| `postcss` | 8.5.34 | MIT |
| `postcss-value-parser` | 4.2.0 | MIT |
| `pretty-format` | 29.7.0 | MIT |
| `proc-log` | 4.2.0 | ISC |
| `process-warning` | 5.1.1 | MIT |
| `progress` | 2.0.3 | MIT |
| `promise` | 7.3.1 | MIT |
| `promise` | 8.3.0 | MIT |
| `prompts` | 2.4.2 | MIT |
| `prop-types` | 15.8.1 | MIT |
| `protobufjs` | 7.6.6 | BSD-3-Clause |
| `protococktail` | 3.1058448691.0 | MIT |
| `qified` | 0.10.1 | MIT |
| `qrcode` | 1.5.4 | MIT |
| `qrcode-generator` | 2.0.4 | MIT |
| `quick-format-unescaped` | 4.0.4 | MIT |
| `range-parser` | 1.2.1 | MIT |
| `react` | 19.3.1 | MIT |
| `react-devtools-core` | 6.1.5 | MIT |
| `react-dom` | 19.3.1 | MIT |
| `react-fast-compare` | 3.2.4 | MIT |
| `react-freeze` | 1.0.4 | MIT |
| `react-is` | 16.13.1 | MIT |
| `react-is` | 18.3.1 | MIT |
| `react-is` | 19.3.1 | MIT |
| `react-native` | 0.88.2 | MIT |
| `react-native-drawer-layout` | 4.2.13 | MIT |
| `react-native-gesture-handler` | 3.4.0 | MIT |
| `react-native-get-random-values` | 2.1.0 | MIT |
| `react-native-is-edge-to-edge` | 1.3.1 | MIT |
| `react-native-qrcode-svg` | 6.3.56 | MIT |
| `react-native-reanimated` | 4.7.1 | MIT |
| `react-native-safe-area-context` | 5.11.1 | MIT |
| `react-native-screens` | 4.30.1 | MIT |
| `react-native-svg` | 15.16.0 | MIT |
| `react-native-web` | 0.21.4 | MIT |
| `react-native-webview` | 14.0.1 | MIT |
| `react-native-worklets` | 0.13.0 | MIT |
| `react-qr-code` | 2.2.0 | MIT |
| `react-refresh` | 0.14.2 | MIT |
| `real-require` | 0.2.0 | MIT |
| `regenerate` | 1.5.0 | MIT |
| `regenerate-unicode-properties` | 10.3.0 | MIT |
| `regenerator-runtime` | 0.13.11 | MIT |
| `regexpu-core` | 6.5.5 | MIT |
| `regjsgen` | 0.8.0 | MIT |
| `regjsparser` | 1.0.1 | BSD-2-Clause |
| `require-directory` | 2.1.1 | MIT |
| `require-from-string` | 2.0.2 | MIT |
| `require-main-filename` | 2.0.0 | ISC |
| `resolve` | 1.22.14 | MIT |
| `resolve-from` | 5.0.0 | MIT |
| `resolve-workspace-root` | 2.0.1 | MIT |
| `restore-cursor` | 2.0.0 | MIT |
| `ret` | 0.5.1 | MIT |
| `reusify` | 1.1.0 | MIT |
| `rfdc` | 1.4.1 | MIT |
| `safe-buffer` | 5.2.1 | MIT |
| `safe-regex2` | 5.1.2 | MIT |
| `safe-stable-stringify` | 2.5.0 | MIT |
| `sandbox-cli-detector` | 0.2.0 | MIT |
| `sax` | 1.6.1 | BlueOak-1.0.0 |
| `scheduler` | 0.28.0 | MIT |
| `secure-json-parse` | 4.1.1 | BSD-3-Clause |
| `semver` | 6.3.2 | ISC |
| `semver` | 6.3.2 | ISC |
| `semver` | 6.3.2 | ISC |
| `semver` | 6.3.2 | ISC |
| `semver` | 6.3.2 | ISC |
| `semver` | 6.3.2 | ISC |
| `semver` | 7.8.6 | ISC |
| `send` | 0.19.2 | MIT |
| `serialize-error` | 2.1.0 | MIT |
| `serve-static` | 1.16.3 | MIT |
| `server-only` | 0.0.1 | MIT |
| `set-blocking` | 2.0.0 | ISC |
| `set-cookie-parser` | 3.2.3 | MIT |
| `setimmediate` | 1.0.5 | MIT |
| `setprototypeof` | 1.2.0 | ISC |
| `sf-symbols-typescript` | 2.2.0 | MIT |
| `sharp` | 0.35.6 | Apache-2.0 |
| `shebang-command` | 2.0.0 | MIT |
| `shebang-regex` | 3.0.0 | MIT |
| `shell-quote` | 1.12.0 | MIT |
| `signal-exit` | 3.0.7 | ISC |
| `simple-plist` | 1.3.1 | MIT |
| `sisteransi` | 1.0.5 | MIT |
| `slugify` | 1.6.9 | MIT |
| `sonic-boom` | 4.2.1 | MIT |
| `source-map` | 0.5.7 | BSD-3-Clause |
| `source-map` | 0.6.1 | BSD-3-Clause |
| `source-map` | 0.6.1 | BSD-3-Clause |
| `source-map-js` | 1.3.0 | BSD-3-Clause |
| `source-map-support` | 0.5.21 | MIT |
| `split2` | 4.2.0 | ISC |
| `stackframe` | 1.3.4 | MIT |
| `stacktrace-parser` | 0.1.11 | MIT |
| `standard-navigation` | 0.0.5 | MIT |
| `statuses` | 1.5.0 | MIT |
| `statuses` | 2.0.2 | MIT |
| `statuses` | 2.0.2 | MIT |
| `stream-buffers` | 2.2.0 | Unlicense |
| `string-width` | 4.2.3 | MIT |
| `strip-ansi` | 5.2.0 | MIT |
| `strip-ansi` | 6.0.1 | MIT |
| `strip-ansi` | 6.0.1 | MIT |
| `strip-ansi` | 6.0.1 | MIT |
| `strip-ansi` | 6.0.1 | MIT |
| `structured-headers` | 0.4.1 | MIT |
| `styled-jsx` | 5.1.6 | MIT |
| `styleq` | 0.1.3 | MIT |
| `supports-color` | 5.5.0 | MIT |
| `supports-color` | 5.5.0 | MIT |
| `supports-color` | 7.2.0 | MIT |
| `supports-color` | 8.1.1 | MIT |
| `supports-hyperlinks` | 2.3.0 | MIT |
| `supports-preserve-symlinks-flag` | 1.0.0 | MIT |
| `terminal-link` | 2.1.1 | MIT |
| `terser` | 5.51.4 | BSD-2-Clause |
| `text-encoding` | 0.7.0 | (Unlicense OR Apache-2.0) |
| `thread-stream` | 3.2.0 | MIT |
| `throat` | 5.0.0 | MIT |
| `tinyglobby` | 0.2.17 | MIT |
| `toad-cache` | 3.7.4 | MIT |
| `toidentifier` | 1.0.1 | MIT |
| `toqr` | 0.1.1 | MIT |
| `tr46` | 0.0.3 | MIT |
| `tslib` | 2.9.1 | 0BSD |
| `type-fest` | 0.21.3 | (MIT OR CC0-1.0) |
| `type-fest` | 0.7.1 | (MIT OR CC0-1.0) |
| `typescript` | 5.9.3 | Apache-2.0 |
| `ua-parser-js` | 1.0.41 | MIT |
| `undici-types` | 6.21.0 | MIT |
| `unicode-canonical-property-names-ecmascript` | 2.0.1 | MIT |
| `unicode-match-property-ecmascript` | 2.0.0 | MIT |
| `unicode-match-property-value-ecmascript` | 2.2.1 | MIT |
| `unicode-property-aliases-ecmascript` | 2.2.0 | MIT |
| `unimodules-app-loader` | 58.0.2 | MIT |
| `unpipe` | 1.0.0 | MIT |
| `update-browserslist-db` | 1.4.0 | MIT |
| `use-latest-callback` | 0.2.6 | MIT |
| `utils-merge` | 1.0.1 | MIT |
| `validate-npm-package-name` | 5.0.1 | ISC |
| `vary` | 1.1.2 | MIT |
| `vlq` | 1.0.1 | MIT |
| `warn-once` | 0.1.1 | MIT |
| `wcwidth` | 1.0.1 | MIT |
| `webidl-conversions` | 3.0.1 | BSD-2-Clause |
| `whatwg-fetch` | 3.6.20 | MIT |
| `whatwg-url` | 5.0.0 | MIT |
| `whatwg-url-minimum` | 0.2.0 | MIT |
| `which` | 2.0.2 | ISC |
| `which-module` | 2.0.1 | ISC |
| `wrap-ansi` | 6.2.0 | MIT |
| `wrap-ansi` | 7.0.0 | MIT |
| `ws` | 7.5.14 | MIT |
| `ws` | 7.5.14 | MIT |
| `ws` | 7.5.14 | MIT |
| `ws` | 7.5.14 | MIT |
| `ws` | 7.5.14 | MIT |
| `ws` | 7.5.16 | MIT |
| `ws` | 8.23.1 | MIT |
| `xcode` | 4.0.0 | Apache-2.0 |
| `xml2js` | 0.6.0 | MIT |
| `xmlbuilder` | 11.0.1 | MIT |
| `xmlbuilder` | 15.1.1 | MIT |
| `y18n` | 4.0.3 | ISC |
| `y18n` | 5.0.8 | ISC |
| `yallist` | 3.1.1 | ISC |
| `yargs` | 15.4.1 | MIT |
| `yargs` | 17.7.3 | MIT |
| `yargs-parser` | 18.1.3 | ISC |
| `yargs-parser` | 21.1.1 | ISC |

### bridge-chat

Generated from `services/bridge-chat/package-lock.json`.

| Package | Version | Licence |
| --- | --- | --- |
| `@cryptography/aes` | 0.1.1 | GPL-3.0-or-later |
| `@fastify/ajv-compiler` | 4.0.8 | MIT |
| `@fastify/deepmerge` | 3.2.4 | MIT |
| `@fastify/error` | 4.3.0 | MIT |
| `@fastify/fast-json-stringify-compiler` | 5.2.0 | MIT |
| `@fastify/forwarded` | 3.1.2 | MIT |
| `@fastify/merge-json-schemas` | 0.2.2 | MIT |
| `@fastify/proxy-addr` | 5.1.3 | MIT |
| `@pinojs/redact` | 0.4.0 | MIT |
| `abstract-logging` | 2.0.1 | MIT |
| `ajv` | 8.20.0 | MIT |
| `ajv-formats` | 3.0.1 | MIT |
| `async-mutex` | 0.3.2 | MIT |
| `atomic-sleep` | 1.0.0 | MIT |
| `avvio` | 9.3.1 | MIT |
| `base64-js` | 1.5.1 | MIT |
| `big-integer` | 1.6.52 | Unlicense |
| `buffer` | 6.0.3 | MIT |
| `bufferutil` | 4.2.0 | MIT |
| `cookie` | 2.0.2 | MIT |
| `d` | 1.0.2 | ISC |
| `debug` | 2.6.9 | MIT |
| `dequal` | 2.0.3 | MIT |
| `dom-serializer` | 1.4.1 | MIT |
| `domelementtype` | 2.3.0 | BSD-2-Clause |
| `domhandler` | 4.3.1 | BSD-2-Clause |
| `domutils` | 2.8.0 | BSD-2-Clause |
| `entities` | 2.2.0 | BSD-2-Clause |
| `es5-ext` | 0.10.64 | ISC |
| `es6-iterator` | 2.0.3 | MIT |
| `es6-symbol` | 3.1.4 | ISC |
| `esniff` | 2.0.1 | ISC |
| `event-emitter` | 0.3.7 | ISC |
| `ext` | 1.7.0 | ISC |
| `fast-decode-uri-component` | 1.0.1 | MIT |
| `fast-deep-equal` | 3.1.3 | MIT |
| `fast-json-stringify` | 7.3.12 | MIT |
| `fast-querystring` | 1.1.2 | MIT |
| `fast-uri` | 3.1.9 | BSD-3-Clause |
| `fast-uri` | 4.2.4 | BSD-3-Clause |
| `fastify` | 5.12.8 | MIT |
| `fastq` | 1.20.3 | ISC |
| `find-my-way` | 9.10.2 | MIT |
| `graceful-fs` | 4.2.12 | BlueOak-1.0.0 |
| `htmlparser2` | 6.1.0 | MIT |
| `ieee754` | 1.2.1 | BSD-3-Clause |
| `imurmurhash` | 0.1.4 | MIT |
| `ip-address` | 10.7.7 | MIT |
| `ipaddr.js` | 2.5.0 | MIT |
| `is-typedarray` | 1.0.0 | MIT |
| `json-schema-ref-resolver` | 3.0.1 | MIT |
| `json-schema-traverse` | 1.0.0 | MIT |
| `libsodium` | 0.8.4 | ISC |
| `libsodium-wrappers` | 0.8.4 | ISC |
| `light-my-request` | 6.8.1 | BSD-3-Clause |
| `mime` | 3.0.0 | MIT |
| `ms` | 2.0.0 | MIT |
| `next-tick` | 1.1.0 | ISC |
| `node-gyp-build` | 4.8.4 | MIT |
| `node-localstorage` | 2.2.1 | MIT |
| `on-exit-leak-free` | 2.1.2 | MIT |
| `pako` | 2.2.0 | (MIT AND Zlib) |
| `path-browserify` | 1.0.1 | MIT |
| `pino` | 10.4.0 | MIT |
| `pino-abstract-transport` | 3.0.0 | MIT |
| `pino-std-serializers` | 7.1.0 | MIT |
| `process-warning` | 5.1.1 | MIT |
| `quick-format-unescaped` | 4.0.4 | MIT |
| `real-cancellable-promise` | 1.2.3 | MIT |
| `real-require` | 1.0.0 | MIT |
| `require-from-string` | 2.0.2 | MIT |
| `ret` | 0.5.1 | MIT |
| `reusify` | 1.1.0 | MIT |
| `rfdc` | 1.4.1 | MIT |
| `safe-regex2` | 5.1.2 | MIT |
| `safe-stable-stringify` | 2.5.0 | MIT |
| `secure-json-parse` | 4.1.1 | BSD-3-Clause |
| `semver` | 7.8.6 | ISC |
| `set-cookie-parser` | 3.2.3 | MIT |
| `slide` | 1.1.6 | ISC |
| `smart-buffer` | 4.2.0 | MIT |
| `socks` | 2.8.11 | MIT |
| `sonic-boom` | 4.2.1 | MIT |
| `split2` | 4.2.0 | ISC |
| `store2` | 2.14.4 | MIT |
| `telegram` | 2.26.22 | MIT |
| `thread-stream` | 4.2.1 | MIT |
| `toad-cache` | 3.7.4 | MIT |
| `ts-custom-error` | 3.3.1 | MIT |
| `tslib` | 2.9.1 | 0BSD |
| `type` | 2.7.3 | ISC |
| `typedarray-to-buffer` | 3.1.5 | MIT |
| `utf-8-validate` | 5.0.10 | MIT |
| `websocket` | 1.0.35 | Apache-2.0 |
| `write-file-atomic` | 1.3.4 | ISC |
| `ws` | 8.23.1 | MIT |
| `yaeti` | 0.0.6 | MIT |

### bridge-meta

Generated from `services/bridge-meta/package-lock.json`.

| Package | Version | Licence |
| --- | --- | --- |
| `@fastify/ajv-compiler` | 4.0.8 | MIT |
| `@fastify/deepmerge` | 3.2.4 | MIT |
| `@fastify/error` | 4.3.0 | MIT |
| `@fastify/fast-json-stringify-compiler` | 5.2.0 | MIT |
| `@fastify/forwarded` | 3.1.2 | MIT |
| `@fastify/merge-json-schemas` | 0.2.2 | MIT |
| `@fastify/proxy-addr` | 5.1.3 | MIT |
| `@lifeomic/attempt` | 3.1.0 | MIT |
| `@pinojs/redact` | 0.4.0 | MIT |
| `@types/bluebird` | 3.5.42 | MIT |
| `@types/caseless` | 0.12.5 | MIT |
| `@types/chance` | 1.1.8 | MIT |
| `@types/node` | 20.19.43 | MIT |
| `@types/request` | 2.48.13 | MIT |
| `@types/request-promise` | 4.1.51 | MIT |
| `@types/tough-cookie` | 4.0.5 | MIT |
| `abstract-logging` | 2.0.1 | MIT |
| `ajv` | 6.15.0 | MIT |
| `ajv` | 8.20.0 | MIT |
| `ajv-formats` | 3.0.1 | MIT |
| `asn1` | 0.2.6 | MIT |
| `assert-plus` | 1.0.0 | MIT |
| `asynckit` | 0.4.0 | MIT |
| `atomic-sleep` | 1.0.0 | MIT |
| `avvio` | 9.3.1 | MIT |
| `aws-sign2` | 0.7.0 | Apache-2.0 |
| `aws4` | 1.13.2 | MIT |
| `bcrypt-pbkdf` | 1.0.2 | BSD-3-Clause |
| `bignumber.js` | 9.3.1 | MIT |
| `bluebird` | 3.7.2 | MIT |
| `call-bind-apply-helpers` | 1.0.2 | MIT |
| `caseless` | 0.12.0 | Apache-2.0 |
| `chance` | 1.1.13 | MIT |
| `class-transformer` | 0.3.1 | MIT |
| `combined-stream` | 1.0.8 | MIT |
| `cookie` | 2.0.2 | MIT |
| `core-util-is` | 1.0.2 | MIT |
| `dashdash` | 1.14.1 | MIT |
| `debug` | 4.4.3 | MIT |
| `delayed-stream` | 1.0.0 | MIT |
| `dequal` | 2.0.3 | MIT |
| `dunder-proto` | 1.0.1 | MIT |
| `ecc-jsbn` | 0.1.2 | MIT |
| `es-define-property` | 1.0.1 | MIT |
| `es-errors` | 1.3.0 | MIT |
| `es-object-atoms` | 1.1.2 | MIT |
| `es-set-tostringtag` | 2.1.0 | MIT |
| `extend` | 3.0.2 | MIT |
| `extsprintf` | 1.3.0 | MIT |
| `fast-decode-uri-component` | 1.0.1 | MIT |
| `fast-deep-equal` | 3.1.3 | MIT |
| `fast-json-stable-stringify` | 2.1.0 | MIT |
| `fast-json-stringify` | 7.3.12 | MIT |
| `fast-querystring` | 1.1.2 | MIT |
| `fast-uri` | 3.1.9 | BSD-3-Clause |
| `fast-uri` | 4.2.4 | BSD-3-Clause |
| `fastify` | 5.12.8 | MIT |
| `fastq` | 1.20.3 | ISC |
| `find-my-way` | 9.10.2 | MIT |
| `forever-agent` | 0.6.1 | Apache-2.0 |
| `form-data` | 2.3.3 | MIT |
| `form-data` | 2.5.6 | MIT |
| `function-bind` | 1.1.2 | MIT |
| `get-intrinsic` | 1.3.0 | MIT |
| `get-proto` | 1.0.1 | MIT |
| `getpass` | 0.1.7 | MIT |
| `gopd` | 1.2.0 | MIT |
| `har-schema` | 2.0.0 | ISC |
| `har-validator` | 5.1.5 | MIT |
| `has-symbols` | 1.1.0 | MIT |
| `has-tostringtag` | 1.0.2 | MIT |
| `hasown` | 2.0.4 | MIT |
| `http-signature` | 1.2.0 | MIT |
| `image-size` | 0.7.4 | MIT |
| `instagram-private-api` | 1.46.1 | MIT |
| `ip-regex` | 4.3.0 | MIT |
| `ipaddr.js` | 2.5.0 | MIT |
| `is-typedarray` | 1.0.0 | MIT |
| `isstream` | 0.1.2 | MIT |
| `jsbn` | 0.1.1 | MIT |
| `json-bigint` | 1.0.0 | MIT |
| `json-schema` | 0.4.0 | (AFL-2.1 OR BSD-3-Clause) |
| `json-schema-ref-resolver` | 3.0.1 | MIT |
| `json-schema-traverse` | 0.4.1 | MIT |
| `json-schema-traverse` | 1.0.0 | MIT |
| `json-stringify-safe` | 5.0.1 | ISC |
| `jsprim` | 1.4.2 | MIT |
| `light-my-request` | 6.8.1 | BSD-3-Clause |
| `lodash` | 4.18.1 | MIT |
| `luxon` | 1.28.1 | MIT |
| `map-obj` | 4.3.0 | MIT |
| `math-intrinsics` | 1.1.0 | MIT |
| `mime-db` | 1.52.0 | MIT |
| `mime-types` | 2.1.35 | MIT |
| `ms` | 2.1.3 | MIT |
| `oauth-sign` | 0.9.0 | Apache-2.0 |
| `on-exit-leak-free` | 2.1.2 | MIT |
| `performance-now` | 2.1.0 | MIT |
| `pino` | 10.4.0 | MIT |
| `pino-abstract-transport` | 3.0.0 | MIT |
| `pino-std-serializers` | 7.1.0 | MIT |
| `process-warning` | 5.1.1 | MIT |
| `psl` | 1.15.0 | MIT |
| `punycode` | 2.3.1 | MIT |
| `qs` | 6.5.5 | BSD-3-Clause |
| `quick-format-unescaped` | 4.0.4 | MIT |
| `real-require` | 1.0.0 | MIT |
| `reflect-metadata` | 0.1.14 | Apache-2.0 |
| `request` | 2.88.2 | Apache-2.0 |
| `request-promise` | 4.2.6 | ISC |
| `request-promise-core` | 1.1.4 | ISC |
| `require-from-string` | 2.0.2 | MIT |
| `ret` | 0.5.1 | MIT |
| `reusify` | 1.1.0 | MIT |
| `rfdc` | 1.4.1 | MIT |
| `rxjs` | 6.6.7 | Apache-2.0 |
| `safe-buffer` | 5.2.1 | MIT |
| `safe-regex2` | 5.1.2 | MIT |
| `safe-stable-stringify` | 2.5.0 | MIT |
| `safer-buffer` | 2.1.2 | MIT |
| `secure-json-parse` | 4.1.1 | BSD-3-Clause |
| `semver` | 7.8.6 | ISC |
| `set-cookie-parser` | 3.2.3 | MIT |
| `snakecase-keys` | 3.2.1 | MIT |
| `sonic-boom` | 4.2.1 | MIT |
| `split2` | 4.2.0 | ISC |
| `sshpk` | 1.18.0 | MIT |
| `stealthy-require` | 1.1.1 | ISC |
| `thread-stream` | 4.2.1 | MIT |
| `tlds` | 1.261.0 | MIT |
| `to-no-case` | 1.0.2 | MIT |
| `to-snake-case` | 1.0.0 | MIT |
| `to-space-case` | 1.0.0 | MIT |
| `toad-cache` | 3.7.4 | MIT |
| `tough-cookie` | 2.5.0 | BSD-3-Clause |
| `ts-custom-error` | 2.2.2 | WTFPL |
| `ts-xor` | 1.3.0 | MIT |
| `tslib` | 1.14.1 | 0BSD |
| `tunnel-agent` | 0.6.0 | Apache-2.0 |
| `tweetnacl` | 0.14.5 | Unlicense |
| `undici-types` | 6.21.0 | MIT |
| `uri-js` | 4.4.1 | BSD-2-Clause |
| `url-regex-safe` | 3.0.0 | MIT |
| `utility-types` | 3.11.0 | MIT |
| `uuid` | 3.4.0 | MIT |
| `verror` | 1.10.0 | MIT |

## Development and build dependencies (not listed above)

The lockfiles also contain build and test tooling. These packages are not
shipped in the browser bundle, the mobile app, or the server runtime, so they
are outside the runtime inventory. Counts by component:

| Component | Dev/build packages | Most common licences |
| --- | --- | --- |
| Web / mobile / WhatsApp bridge | 157 | MIT (150), Apache-2.0 (2), ISC (2), 0BSD (1) |
| bridge-chat | 106 | MIT (101), Apache-2.0 (2), ISC (2), BSD-3-Clause (1) |
| bridge-meta | 101 | MIT (96), Apache-2.0 (2), ISC (2), BSD-3-Clause (1) |

Run `python3 scripts/licenses.py --include-dev` if you need the full
development inventory for a source distribution.

## Limitations

- The generator groups packages by lockfile, not by which optional feature a
  particular deployment enables. A web-only build does not ship Expo; the
  WhatsApp bridge is not part of the web bundle.
- `cargo metadata` resolves target-specific dependencies for all targets,
  so the Rust list can be slightly broader than a single-platform build.
- Licence expressions are kept as published. `MIT OR Apache-2.0` means a
  choice, not a combined obligation.
- This file is not legal advice and does not replace reading the actual
  licence texts in the packages you distribute.
