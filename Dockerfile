# Single-container image: API + web app + media worker in one process.
# Used for free hosting on Hugging Face Spaces (Docker SDK, port 7860); works on any Docker host.
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg fonts-noto-core ca-certificates python3 python3-venv poppler-utils unzip \
 && python3 -m venv /opt/yt \
 && /opt/yt/bin/pip install --no-cache-dir "yt-dlp[default]" \
 && ln -s /opt/yt/bin/yt-dlp /usr/local/bin/yt-dlp \
 && rm -rf /var/lib/apt/lists/*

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
