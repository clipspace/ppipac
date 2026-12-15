# ppipac iOS app

Native iPhone client for ppipac, written in SwiftUI (iOS 17+).

## Honest state

This is a **scaffold**. It is not a usable client yet:

- one screen: a server URL field (default `https://ppipac.solta.tech`), an
  unlock form (username + password placeholders) and a **Connect** button that
  performs `GET /api/v1/health` with `URLSession` and shows the result;
- it links the shared Rust core (`apps/desktop/crates/core`) through UniFFI
  bindings (`apps/desktop/crates/ffi`) and displays `coreVersion()` /
  `coreInfo()`, which proves the Swift ↔ Rust link in CI;
- the unlock form does **no vault cryptography** yet and talks to no auth
  endpoint: the vault crypto stays in Rust and will be exposed next;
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
    ContentView.swift  first screen: server URL, unlock placeholders, health check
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
