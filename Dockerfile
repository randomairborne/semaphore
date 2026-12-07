# syntax=docker/dockerfile:1

ARG NODE_VERSION=26

# ---- build ------------------------------------------------------------------
# Runs on the build machine's own architecture: Semaphore has no native modules, so the
# built output is identical for every target and multi-arch builds need no emulation here.
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build \
	&& npm prune --omit=dev \
	&& mkdir -p /volumes/data /volumes/backups

# ---- runtime ----------------------------------------------------------------
FROM node:${NODE_VERSION}-alpine
WORKDIR /app

# No ENV: everything is configured in config.toml. The image's default config is at
# /etc/semaphore/config.toml (found automatically); mount your own file there to change it.

COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build
COPY --from=build /app/server.ts ./
# `npm run backup` (or `node scripts/backup.ts`) for on-demand backups inside the container.
COPY --from=build /app/scripts/backup.ts ./scripts/
COPY --from=build /app/src/lib/server/config.ts /app/src/lib/server/backup.ts ./src/lib/server/
COPY docker/config.toml /etc/semaphore/config.toml
COPY --from=build --chown=node:node /volumes/data /data
COPY --from=build --chown=node:node /volumes/backups /backups

USER node
VOLUME ["/data", "/backups"]
EXPOSE 3000

# Assumes [server] port = 3000 (the default); adjust if you change it in your config.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
	CMD wget -q -O /dev/null http://127.0.0.1:3000/ || exit 1

CMD ["node", "server.ts"]
