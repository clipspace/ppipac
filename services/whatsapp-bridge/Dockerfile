# syntax=docker/dockerfile:1
# Build context: repository root (npm workspaces require the root lockfile).
FROM node:20.19-bookworm-slim AS builder

WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/package.json
COPY services/whatsapp-bridge/package.json services/whatsapp-bridge/package.json
COPY services/whatsapp-bridge/scripts/apply-baileys-patch.mjs services/whatsapp-bridge/scripts/apply-baileys-patch.mjs
COPY services/whatsapp-bridge/patches/baileys+7.2.3.patch services/whatsapp-bridge/patches/baileys+7.2.3.patch
COPY packages/contracts/package.json packages/contracts/package.json
RUN npm ci

COPY services/whatsapp-bridge ./services/whatsapp-bridge
RUN npm run build --workspace @ppipac/whatsapp-bridge

FROM node:20.19-bookworm-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production \
    BRIDGE_BIND_ADDR=0.0.0.0 \
    BRIDGE_PORT=3001

COPY --from=builder /repo/node_modules ./node_modules
COPY --from=builder /repo/services/whatsapp-bridge/package.json ./package.json
COPY --from=builder /repo/services/whatsapp-bridge/dist ./dist

# Writable mountpoint for durable sidecar state (poll secrets, backfill cursor).
RUN mkdir -p /app/.run && chown node:node /app/.run && chmod 0700 /app/.run

USER node
EXPOSE 3001
CMD ["node", "dist/index.js"]
