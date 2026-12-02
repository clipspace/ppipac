# @ppipac/whatsapp-bridge

Internal sidecar that owns the WhatsApp connection. It speaks to the ppipac
server over loopback HTTP and is never exposed to browsers.

- Runtime: Node.js 20.19, TypeScript strict, Fastify 5
- WhatsApp client: [`baileys@7.0.0`](https://github.com/WhiskeySockets/Baileys)
- Bind address: `127.0.0.1` only (`BRIDGE_BIND_ADDR`)
- Auth: every `/sessions/*` route requires `x-bridge-token: $BRIDGE_TOKEN`
  (constant-time comparison; all session routes fail closed when the token is
  empty)
- Credentials and media cross loopback as plaintext while a session is active;
  the Rust server owns encryption at rest. The bridge never sees a DEK.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Open liveness probe |
| POST | `/sessions/:userId/start` | Start/resume Baileys (`{event_url, internal_base_url}`) |
| POST | `/sessions/:userId/stop` | Stop the socket, keep credentials |
| GET | `/sessions/:userId/status` | Connection status (or `disconnected`) |
| POST | `/sessions/:userId/send` | Send text and/or media |
| POST | `/sessions/:userId/messages/edit` | Edit an outgoing message |
| POST | `/sessions/:userId/messages/delete` | Delete an outgoing message |
| POST | `/sessions/:userId/messages/read` | Mark messages read (receipts) |
| POST | `/sessions/:userId/typing` | Send compose/paused presence |
| POST | `/sessions/:userId/logout` | Unlink, delete server credentials |

Errors use `{ "error": { "code": "…", "message": "…" } }`; JSON bodies are
limited to 2 MiB. Request bodies, message content, credentials, and tokens are
never logged.

## Mock adapter

Set `MOCK_WHATSAPP=1` to run without a phone. The mock:

1. emits a `qr` event immediately,
2. emits `connection connected` after roughly one second,
3. returns a fake remote message id from `send`, then emits an incoming echo
   `message` event after roughly 300 ms with the same text/media metadata.

```sh
MOCK_WHATSAPP=1 BRIDGE_TOKEN=dev-token npm run dev --workspace @ppipac/whatsapp-bridge
```

Point `event_url` at a local collector such as
`http://127.0.0.1:8080/internal/bridge/events` and call `start` with any UUID
`userId`.

## Scripts

```sh
npm run dev --workspace @ppipac/whatsapp-bridge
npm run build --workspace @ppipac/whatsapp-bridge
npm run typecheck --workspace @ppipac/whatsapp-bridge
npm test --workspace @ppipac/whatsapp-bridge
```

The public API is owned by the Rust server. Bridge events are posted to
`POST {event_url}`; see `docs/API.md` and `src/types.ts` for the wire types.
