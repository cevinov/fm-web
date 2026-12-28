# syntax=docker/dockerfile:1

FROM node:22-alpine AS builder

RUN apk add --no-cache python3 make g++

WORKDIR /app

# Copy workspace manifests first for deterministic dependency caching
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/engine/package.json packages/engine/tsconfig.json packages/engine/tsconfig.build.json ./packages/engine/
COPY apps/server/package.json apps/server/tsconfig.json apps/server/tsconfig.build.json ./apps/server/
COPY apps/web/package.json apps/web/tsconfig.json ./apps/web/

RUN npm ci

# Copy source trees and build engine -> server -> web
COPY packages ./packages
COPY apps ./apps

RUN npm run build && npm prune --omit=dev

FROM node:22-alpine AS runner

RUN apk add --no-cache wget

WORKDIR /app

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/engine/package.json ./packages/engine/package.json
COPY --from=builder /app/packages/engine/dist ./packages/engine/dist
COPY --from=builder /app/apps/server/package.json ./apps/server/package.json
COPY --from=builder /app/apps/server/dist ./apps/server/dist
COPY --from=builder /app/apps/web/dist ./apps/web/dist

RUN mkdir -p /app/data && chown -R node:node /app

USER node

ENV NODE_ENV=production \
    FM_PORT=7779 \
    FM_HOST=0.0.0.0 \
    FM_DATA_DIR=/app/data \
    FM_WEB_DIST_DIR=/app/apps/web/dist \
    FM_TRUST_PROXY=true

EXPOSE 7779

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:7779/healthz >/dev/null 2>&1 || exit 1

CMD ["node", "apps/server/dist/index.js"]
