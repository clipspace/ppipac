# @ppipac/contracts

The single source of truth for every ppipac client.

| File | Purpose |
| --- | --- |
| `openapi.yaml` | OpenAPI 3.1 description of the public REST API and WebSocket events |
| `src/index.ts` | Hand-maintained TypeScript mirror of the spec |
| `dist/` | Compiled JS + `.d.ts` (built, gitignored) |

## Rules

1. **Spec first.** Change `openapi.yaml`, then update `src/index.ts`. Both must
   agree; reviewers should reject PRs that only touch one.
2. Public endpoints live under `/api/v1`. The bridge's internal protocol is
   deliberately absent from this spec — it is documented in `docs/API.md`.
3. Field names stay `snake_case` on the wire. Do not add client-side
   transformations to these types.
4. Adding an optional field is backward compatible. Renaming, removing, or
   changing a type is a breaking change and needs an API version bump.

## Use

```ts
import type { Message, WsEvent } from "@ppipac/contracts";
import { API_BASE_PATH } from "@ppipac/contracts";
```

The package is private to this monorepo; clients import it as a workspace
dependency:

```json
{ "dependencies": { "@ppipac/contracts": "*" } }
```

Build with `npm run build --workspace @ppipac/contracts`. The raw spec is
exported as `@ppipac/contracts/openapi.yaml`.

## Style notes

- Timestamps are RFC 3339 / ISO 8601 strings (`2026-01-31T12:00:00Z`).
- Ids are UUID strings in the API even when storage uses a different key.
- Nullable means the key is present with `null`; optional means the key may be
  absent. Do not conflate the two.
- `deleted: true` means content is hidden. Owners can reveal it explicitly with
  `POST /messages/{id}/reveal` or request `include_deleted=1`.
