# FlowCheck engine server image v0.6.1. Builds from this engine
# package only: the same Runner that runs in local tests, served
# over HTTP with its persistent store on /data. Mock connectors by
# default; no live accounts. Base image is pinned to the tested Bun
# release (packageManager bun@1.3.10), never a floating tag.
FROM oven/bun:1.3.10

LABEL org.opencontainers.image.title="FlowCheck engine" \
      org.opencontainers.image.version="0.6.1"

WORKDIR /app
COPY package.json tsconfig.json ./
COPY src ./src
COPY scripts ./scripts

ENV FC_ENGINE_HOST=0.0.0.0 \
    FC_ENGINE_PORT=8080 \
    FC_ENGINE_STORE=/data/engine-store.json \
    FC_CONNECTOR_MODE=mock

RUN mkdir -p /data && chown -R bun:bun /app /data
USER bun
VOLUME ["/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --retries=5 \
  CMD bun -e "const r = await fetch('http://127.0.0.1:8080/health/live'); if (!r.ok) process.exit(1);"

CMD ["bun", "src/engineServer.ts"]
