# syntax=docker/dockerfile:1
# Build context: repository root (npm workspaces require the root lockfile).
FROM node:20.19-bookworm-slim AS builder

WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/package.json
COPY services/whatsapp-bridge/package.json services/whatsapp-bridge/package.json
COPY packages/contracts/package.json packages/contracts/package.json
RUN npm ci

COPY apps/web ./apps/web
COPY packages/contracts ./packages/contracts
# The legal pages render docs/legal/*.md at build time.
COPY docs/legal ./docs/legal

ARG NEXT_PUBLIC_API_URL=http://localhost:8080
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build --workspace @ppipac/contracts \
    && npm run build --workspace @ppipac/web

FROM node:20.19-bookworm-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

COPY --from=builder /repo/node_modules ./node_modules
COPY --from=builder /repo/apps/web/package.json ./apps/web/package.json
COPY --from=builder /repo/apps/web/next.config.ts ./apps/web/next.config.ts
COPY --from=builder /repo/apps/web/.next ./apps/web/.next
COPY --from=builder /repo/apps/web/public ./apps/web/public

WORKDIR /app/apps/web
USER node
EXPOSE 3000
CMD ["../../node_modules/.bin/next", "start"]
