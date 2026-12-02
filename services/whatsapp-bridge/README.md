# @ppipac/whatsapp-bridge

Internal sidecar that owns the WhatsApp connection. It speaks to the ppipac
server over loopback HTTP and is never exposed to browsers.

- Runtime: Node.js 20.19, TypeScript strict, Fastify 5
- WhatsApp client: [`baileys@7.0.0`](https://github.com/WhiskeySockets/Baileys)
- Bind address: `127.0.0.1` only (`BRIDGE_BIND_ADDR`)
- Auth: every `/sessions/*` route requires `x-bridge-token: $BRIDGE_TOKEN`

Phase 0 exposes `GET /health` and authenticated placeholder routes:

| Method | Path | Phase 0 |
| --- | --- | --- |
| GET | `/health` | real |
| POST | `/sessions/:userId/start` | 501 |
| POST | `/sessions/:userId/stop` | 501 |
| GET | `/sessions/:userId/status` | 501 |
| POST | `/sessions/:userId/send` | 501 |
| POST | `/sessions/:userId/logout` | 501 |

```sh
npm install
npm run dev --workspace @ppipac/whatsapp-bridge
npm run build --workspace @ppipac/whatsapp-bridge
```

The public API is owned by the Rust server. Bridge events are posted to
`POST {PUBLIC_URL}/internal/bridge/events`; see `docs/API.md`.
