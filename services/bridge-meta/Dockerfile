# syntax=docker/dockerfile:1
# Standalone build: this service has its own package.json/lockfile and is not
# part of the root npm workspace. Build with context services/bridge-meta.
FROM node:20.19-bookworm-slim AS builder

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:20.19-bookworm-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production \
    BRIDGE_BIND_ADDR=0.0.0.0 \
    BRIDGE_PORT=3102

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist

USER node
EXPOSE 3102
CMD ["node", "dist/index.js"]
