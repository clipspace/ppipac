# ppipac iOS app

Native iPhone client for ppipac, written in SwiftUI (iOS 17+).

## Honest state

This is a **scaffold**. It is not a usable client yet:

- one screen: a server URL field (default `https://ppipac.solta.tech`), an
  unlock form (username + password placeholders) and a **Connect** button that
  performs `GET /api/v1/health` with `URLSession` and shows the result;
- the unlock form does **no vault cryptography** and talks to no auth endpoint;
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
```

The `.xcodeproj` is generated and gitignored; do not commit it.

## Build

On the CI runner (or any Mac with Xcode 16+):

```sh
brew install xcodegen
cd apps/ios
xcodegen generate
xcodebuild -scheme Ppipac -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
```

No third-party dependencies, no secrets required.

## Later, for a real device / TestFlight

An Apple Developer account (team id + signing certificates/profiles) is needed
for signed builds, and App Store Connect access for TestFlight. None of that is
set up yet.
