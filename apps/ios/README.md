# ppipac iOS app

Native iPhone client for ppipac, written in SwiftUI (iOS 17+).

## Honest state

This is an early client, not a messenger yet:

- one screen: server URL (default `https://ppipac.solta.tech`), username,
  password and an optional vault PIN;
- **Unlock** calls `PpipacSession.unlock(...)` in the shared Rust core through
  UniFFI. Login, Argon2id, XChaCha20-Poly1305 and the bootstrap request all run
  in Rust (`apps/desktop/crates/core`); Swift shows a spinner, a typed error
  (`PpipacError`) or the bootstrap chat list with unread counts;
- chat detail with text sending and live updates through the same core;
- media: a photo or document is staged above the composer, uploaded by the
  core and shown in the chat. Images render inline; other kinds open a share
  sheet. There is no camera capture and no in-app preview yet;
- there is no signing, no device install and no TestFlight setup.

## Why CI builds it on macOS

The iOS SDK only ships inside Xcode, which Apple distributes as `Xcode.xip`
behind an Apple ID. `xtool` on the Linux host is therefore blocked. The app is
compiled on a macOS GitHub Actions runner instead, in
`.github/workflows/ios.yml` (the same runner family already used by
`desktop-release.yml`).

## Layout

```
apps/ios/
  project.yml          XcodeGen spec (bundle id dev.ppipac.ios, iOS 17)
  PpipacApp/
    PpipacApp.swift    @main App entry
    ContentView.swift  unlock form + bootstrap chat list (Rust core via UniFFI)
    Generated/         ppipac.swift from uniffi-bindgen (CI only, gitignored)
  Rust/                libppipac_core_ffi.a + header/modulemap (CI only)
```

The `.xcodeproj` is generated and gitignored; do not commit it.

## Build

On the CI runner (or any Mac with Xcode 16+):

```sh
# Rust core: static library for the device + Swift bindings.
rustup target add aarch64-apple-ios
cd apps/desktop
cargo build --release -p ppipac-core-ffi --target aarch64-apple-ios
cargo build -p ppipac-core-ffi
cargo run -p ppipac-core-ffi --features cli --bin uniffi-bindgen -- generate \
  --library target/debug/libppipac_core_ffi.dylib \
  --language swift --out-dir ../ios/Rust/include

cd ../ios
mkdir -p Rust/lib PpipacApp/Generated
cp ../desktop/target/aarch64-apple-ios/release/libppipac_core_ffi.a Rust/lib/
cp Rust/include/ppipac.swift PpipacApp/Generated/
mv Rust/include/ppipacFFI.modulemap Rust/include/module.modulemap

brew install xcodegen
xcodegen generate
xcodebuild -scheme Ppipac -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
```

The Rust artifacts are not committed. `project.yml` points Xcode at
`Rust/include` (module map) and `Rust/lib` (static library), so `xcodegen` must
run after the staging step above. No secrets required.

## Later, for a real device / TestFlight

An Apple Developer account (team id + signing certificates/profiles) is needed
for signed builds, and App Store Connect access for TestFlight. None of that is
set up yet.
