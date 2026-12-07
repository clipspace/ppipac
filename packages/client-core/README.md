# @ppipac/client-core

Shared, framework-free client primitives for the ppipac desktop (Tauri/React)
and mobile (Expo/React Native) apps.

- `ApiClient` — typed JSON HTTP with bearer tokens, timeout, GET dedupe and
  conservative retries.
- `RealtimeClient` — `/api/v1/ws` connection with heartbeat and reconnect.
- Vault — PIN → KEK → DEK using Argon2id and XChaCha20-Poly1305.
- `mergeById` / `applyMessagePatch` — tiny cache helpers for TanStack Query.

## Vault compatibility

The vault format **must stay in lockstep** with `apps/web/lib/crypto.ts` and the
Rust server:

- Argon2id(PIN, salt) derives a 32-byte KEK.
- The DEK is wrapped with XChaCha20-Poly1305 using AAD
  `ppipac:v1:vault:<username>`; the stored value is
  `base64(nonce || ciphertext + tag)`.
- The verifier is `HMAC-SHA256(DEK, "ppipac:v1:verifier:" + username)`.
- Defaults: m = 19456 KiB, t = 2, p = 1 (OWASP interactive); 16-byte salt;
  24-byte nonce. Stored vaults keep their own parameters, and `rewrapVault`
  moves an older vault to the current cost.

Changing any of these breaks existing vaults and server verification. Update
all three implementations together.

## Usage

```ts
import {
  ApiClient,
  RealtimeClient,
  createVault,
  unlockVault,
} from "@ppipac/client-core";

const api = new ApiClient({
  baseUrl: "https://chat.example.com",
  getToken: () => sessionStorage.getItem("ppipac_token"),
});

const me = await api.get<{ username: string }>("/api/v1/me");

const { vault, dek } = await createVault("alice", "correct horse battery staple");
// Persist `vault`; never persist `dek` or the PIN.

const dekAgain = await unlockVault(vault, "correct horse battery staple", "alice");

const realtime = new RealtimeClient({
  baseUrl: "https://chat.example.com",
  getToken: () => sessionStorage.getItem("ppipac_token"),
  onEvent: (event) => console.debug("ws event", event.type),
  onStatus: (status) => console.debug("ws status", status),
});
realtime.connect();
```

### API notes

- `ApiError` exposes `status`, `code` and `message`; the server envelope
  `{"error":{"code","message"}}` is parsed automatically.
- Network failures use `status: 0` and `code: "network_error"`. Timeouts use
  `code: "timeout"`, caller aborts use `code: "aborted"`.
- Only GET/HEAD are retried, and only on network errors or 5xx (300ms, 900ms).
- `AbortController` + `setTimeout` is used instead of `AbortSignal.timeout` for
  React Native/Hermes compatibility.

### Realtime notes

- The URL is derived from the base URL (`http` → `ws`, `https` → `wss`) and the
  token is sent as `/api/v1/ws?token=<encoded>`.
- A `{"type":"ping"}` frame is sent every 25 seconds while open; incoming
  `pong` frames are not surfaced through `onEvent`.
- Reconnect uses exponential backoff with jitter, 500ms–30s, and stops after
  `close()`.

## Development

```sh
npm run build --workspace @ppipac/client-core
npm run typecheck --workspace @ppipac/client-core
npm test --workspace @ppipac/client-core
```
