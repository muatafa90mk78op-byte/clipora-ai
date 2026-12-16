# Single-container image: API + web app + media worker in one process.
# Used for free hosting on Hugging Face Spaces (Docker SDK, port 7860); works on any Docker host.
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates python3 curl \
 && curl -fsSL -o /usr/local/bin/yt-dlp https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp \
 && chmod 0755 /usr/local/bin/yt-dlp \
 && apt-get purge -y curl && apt-get autoremove -y && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY packages ./packages
COPY apps ./apps
COPY workers ./workers
COPY infra/migrate.ts ./infra/migrate.ts
COPY infra/migrations ./infra/migrations

ENV NODE_ENV=production \
    PORT=7860 \
    QUEUE_DRIVER=postgres \
    RUN_WORKER_IN_PROCESS=true \
    WORKER_CONCURRENCY=1 \
    YTDLP_PATH=/usr/local/bin/yt-dlp \
    TMPDIR=/tmp \
    HOME=/tmp

USER node
EXPOSE 7860
CMD ["sh", "-c", "node_modules/.bin/tsx infra/migrate.ts && exec node_modules/.bin/tsx apps/api/server.ts"]
