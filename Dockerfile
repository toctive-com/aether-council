# syntax=docker/dockerfile:1
# One Dockerfile, two runtime targets:
#   docker build --target server -t aether-server .   (Nest API, port 8787)
#   docker build --target web    -t aether-web .      (SSR web + /api proxy, port 3000)

ARG NODE_IMAGE=node:26-alpine
ARG PNPM_VERSION=12.28.0

# ---------------------------------------------------------------- base
FROM ${NODE_IMAGE} AS base
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true
RUN npm install -g "pnpm@${PNPM_VERSION}" && pnpm --version
WORKDIR /app

# Workspace manifests only, so dependency layers survive source changes.
FROM base AS manifests
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY e2e/package.json e2e/

# ---------------------------------------------------------------- build
FROM manifests AS build
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && pnpm install --frozen-lockfile
COPY . .
# Same-origin API by default: the web server proxies /api to the API container.
ARG VITE_API_URL=""
RUN pnpm --filter @aether/shared build \
 && pnpm --filter @aether/server build \
 && cd apps/web && VITE_API_URL="${VITE_API_URL}" pnpm exec vite build

# Production dependencies only (no test, lint or build tooling).
FROM manifests AS prod-deps
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store \
 && pnpm install --frozen-lockfile --prod --filter @aether/server... --filter @aether/web...

# ---------------------------------------------------------------- server
FROM ${NODE_IMAGE} AS server
ENV NODE_ENV=production \
    SERVER_HOST=0.0.0.0 \
    SERVER_PORT=8787
WORKDIR /app
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=prod-deps --chown=node:node /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=prod-deps --chown=node:node /app/apps/server/node_modules ./apps/server/node_modules
COPY --from=build --chown=node:node /app/packages/shared/package.json ./packages/shared/
COPY --from=build --chown=node:node /app/packages/shared/dist ./packages/shared/dist
COPY --from=build --chown=node:node /app/apps/server/package.json ./apps/server/
COPY --from=build --chown=node:node /app/apps/server/dist ./apps/server/dist
# Applied automatically at startup (AUTO_MIGRATE=true).
COPY --from=build --chown=node:node /app/apps/server/drizzle ./apps/server/drizzle
USER node
EXPOSE 8787
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD wget -qO- "http://127.0.0.1:${SERVER_PORT}/api/health" >/dev/null || exit 1
CMD ["node", "apps/server/dist/main.js"]

# ---------------------------------------------------------------- web
FROM ${NODE_IMAGE} AS web
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    API_INTERNAL_URL=http://server:8787
WORKDIR /app
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=prod-deps --chown=node:node /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=prod-deps --chown=node:node /app/apps/web/node_modules ./apps/web/node_modules
COPY --from=build --chown=node:node /app/packages/shared/package.json ./packages/shared/
COPY --from=build --chown=node:node /app/packages/shared/dist ./packages/shared/dist
COPY --from=build --chown=node:node /app/apps/web/package.json /app/apps/web/serve.mjs ./apps/web/
COPY --from=build --chown=node:node /app/apps/web/dist/client ./apps/web/dist/client
COPY --from=build --chown=node:node /app/apps/web/dist/server ./apps/web/dist/server
USER node
WORKDIR /app/apps/web
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/" >/dev/null || exit 1
CMD ["node", "serve.mjs"]
