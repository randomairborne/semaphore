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

# No ENV and no built-in config: mount your config.toml at /etc/semaphore/config.toml
# (docker/config.example.toml is a starting point). Without one, the container prints
# where it looked and exits.

COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build
COPY --from=build /app/server.ts ./
# `npm run backup` (or `node scripts/backup.ts`) for on-demand backups inside the container.
COPY --from=build /app/scripts/backup.ts ./scripts/
# Source files server.ts and scripts/backup.ts import directly (Node runs them as-is). Keep this in
# step with their imports: src/lib/dockerfile.test.ts fails if one is missing.
COPY --from=build /app/src/lib/server/config.ts /app/src/lib/server/backup.ts /app/src/lib/server/realtime-bridge.ts /app/src/lib/server/shutdown.ts ./src/lib/server/
COPY --from=build /app/src/lib/files.ts ./src/lib/
COPY --from=build --chown=node:node /volumes/data /data
COPY --from=build --chown=node:node /volumes/backups /backups

USER node
VOLUME ["/data", "/backups"]
EXPOSE 3000

# Assumes [server] port = 3000 (the default); adjust if you change it in your config.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
	CMD wget -q -O /dev/null http://127.0.0.1:3000/ || exit 1

# SIGTERM (docker stop) shuts down gracefully within Docker's 10 s: requests finish, live sockets and
# the database close cleanly (see src/lib/server/shutdown.ts).
STOPSIGNAL SIGTERM
CMD ["node", "server.ts"]
