# syntax=docker/dockerfile:1
# Standalone build: this service has its own package.json/lockfile and is not
# part of the root npm workspace. Build with context services/snapchat-bridge.
FROM node:20.19-bookworm-slim AS builder

WORKDIR /app
COPY package.json package-lock.json ./
RUN PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:20.19-bookworm-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production \
    BRIDGE_BIND_ADDR=0.0.0.0 \
    BRIDGE_SNAPCHAT_PORT=18103 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

COPY package.json package-lock.json ./
RUN PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --omit=dev \
    && PLAYWRIGHT_BROWSERS_PATH=/ms-playwright npx playwright install --with-deps chromium-headless-shell

COPY --from=builder /app/dist ./dist

USER node
EXPOSE 18103
CMD ["node", "dist/index.js"]
