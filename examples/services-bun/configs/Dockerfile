# In the spacefn repo, spacefn is a workspace link, which an image can't install, so this
# Dockerfile takes the dist/ that `space build` wrote. A new app's builds from source.
FROM oven/bun:1.4.4-slim
# space deploy passes it; `space build` wrote that App to dist/<app>/ in a Stack of several.
ARG SPACE_APP
WORKDIR /app
COPY dist/${SPACE_APP} .
RUN cd server && bun install --production --no-save \
	&& mkdir -p /data && chown bun:bun /data
ENV NODE_ENV=production PORT=3000 SPACE_DATA_DIR=/data
# Docker marks the container unhealthy while GET /up doesn't answer 200.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
	CMD ["bun", "-e", "fetch(`http://localhost:${process.env.PORT}/up`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
USER bun
CMD ["bun", "server/index.js"]
