# The app's image on Bun, built from its source when `space deploy` runs infra/app.ts.
# configs/Dockerfile.dockerignore keeps local files out of it.
ARG BUN_VERSION=1.4.4

FROM oven/bun:${BUN_VERSION} AS build
# Which App of a Stack vite build builds; space deploy passes it.
ARG SPACE_APP
WORKDIR /app
COPY . .
# Without scripts: vite build generates .space/ itself. With a bun.lock, only the versions it names.
# The cache mount keeps Bun's downloads between builds, and out of the image.
RUN --mount=type=cache,target=/root/.bun/install/cache \
	if [ -f bun.lock ]; then bun install --ignore-scripts --frozen-lockfile; else bun install --ignore-scripts; fi \
	&& bunx vite build --config configs/vite.ts

FROM oven/bun:${BUN_VERSION}-slim
# In a Stack of several Apps, vite build writes each to dist/<app>/.
ARG SPACE_APP
WORKDIR /app
COPY --from=build /app/dist/${SPACE_APP} .
# The server bundle is self-contained but for native packages, installed here for the image's platform.
RUN --mount=type=cache,target=/root/.bun/install/cache \
	cd server && bun install --production --no-save \
	&& mkdir -p /data && chown bun:bun /data

ENV NODE_ENV=production PORT=3000 SPACE_DATA_DIR=/data
VOLUME /data
EXPOSE 3000
# Docker marks the container unhealthy while GET /up doesn't answer 200.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
	CMD ["bun", "-e", "fetch(`http://localhost:${process.env.PORT}/up`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
USER bun
# One container runs the web server, which starts the queue and cron processes.
CMD ["bun", "server/index.js"]
