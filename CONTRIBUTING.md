# Contributing to ppipac

Thanks for helping. ppipac is a self-hosted messaging hub; the project values
small, reviewable changes, honest security language, and a design that does not
look like a generic dashboard.

By contributing you agree that your work is licensed under the
[FSL-1.1-Apache-2.0](LICENSE), except changes under `services/whatsapp-bridge`,
which are licensed under AGPL-3.0-or-later (see
`services/whatsapp-bridge/LICENSE`).

## Development setup

```sh
npm install
npm run build          # builds @ppipac/contracts and @ppipac/client-core first
cp .env.example .env   # set BRIDGE_TOKEN and ports if needed
./scripts/dev.sh       # server + bridge + web
```

Or run the pieces separately:

```sh
source ~/.cargo/env
cargo run -p ppipac-server
npm run dev:bridge
npm run dev:web
```

The desktop client is an independent Cargo workspace:

```sh
cd apps/desktop
cargo run -p ppipac-desktop-app
```

The mobile client is Expo:

```sh
cd apps/mobile
npx expo start
```

## What to run before a pull request

```sh
# Server
cargo fmt --check
cargo clippy -p ppipac-server --all-targets -- -D warnings
cargo test -p ppipac-server

# Desktop
cd apps/desktop
cargo fmt --all --check
cargo clippy -p ppipac-desktop-core --all-targets -- -D warnings
cargo test -p ppipac-desktop-core
cargo test -p ppipac-desktop-app

# JavaScript
npm run build
npm run typecheck
npm test --workspace @ppipac/web
npm test --workspace @ppipac/whatsapp-bridge
npm test --workspace @ppipac/client-core
npm run e2e

# Mobile
cd apps/mobile
npx tsc --noEmit
npx expo export --platform web
```

`npm run e2e` starts a server and the mock WhatsApp bridge, so it does not need a
phone. A real Baileys pairing check is welcome before a release, but never commit
WhatsApp credentials or session data.

## Code guidelines

- Keep the public API typed in `packages/contracts` (OpenAPI + TypeScript). Change
  the contract before changing clients.
- The vault format is shared by the web client, the Rust desktop client, and the
  Rust server. Any change needs cross-client tests and a migration note.
- Encryption is at rest, not end-to-end. Do not describe it as E2E, and do not
  imply the server cannot read messages while the vault is unlocked.
- Do not log secrets, tokens, message content, or media.
- Rust: `cargo fmt`, `clippy -D warnings`, no `unwrap()` in request handlers.
- TypeScript: strict mode, no `any` that hides a wire shape, no duplicated API
  interfaces.
- UI changes should respect the design brief in `docs/DESIGN.md`: deliberate
  typography, fine structural rules, one signal accent, reduced motion, and
  accessibility (focus, labels, 44px touch targets).
- Performance is part of the product: bootstrap once, use the WebSocket, use
  `/sync?since=`, cache locally, and avoid polling.

## Security

Do not open a public issue for a vulnerability. Use GitHub's private
vulnerability reporting on the repository's Security tab. Include reproduction
steps, affected version, and impact. See [docs/SECURITY.md](docs/SECURITY.md) for
the threat model and the honest limits of the encryption design.

Never commit `.env`, `data/`, WhatsApp credentials, tokens, PINs, or personal
screenshots. The `.gitignore` covers the defaults, but check `git status` before
pushing.

## Pull requests

- Keep changes focused; separate refactors from features.
- Add or update tests for behavior changes.
- Include a short note for UI changes: what changed, why, and screenshots at
  mobile/tablet/desktop widths.
- Update `docs/API.md` and `packages/contracts` when the API changes.
- If a change affects deployment or ports, update `README.md` and `.env.example`.
