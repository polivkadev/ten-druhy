FROM oven/bun:1-alpine
WORKDIR /app
COPY package.json bun.lock* ./
RUN bun install --production --frozen-lockfile || bun install --production
COPY src ./src
COPY web ./web
RUN mkdir -p /data /plugins && chown -R bun:bun /data /plugins
ENV TD_DB=/data/ten-druhy.db TD_PORT=8787 TD_PLUGINS_DIR=/plugins
VOLUME ["/data", "/plugins"]
EXPOSE 8787
USER bun
CMD ["bun", "src/index.ts"]
