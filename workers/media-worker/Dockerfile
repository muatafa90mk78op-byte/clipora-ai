# syntax=docker/dockerfile:1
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
COPY apps/api/jobsService.ts ./apps/api/jobsService.ts
COPY workers/media-worker ./workers/media-worker

ENV NODE_ENV=production \
    YTDLP_PATH=/usr/local/bin/yt-dlp \
    TMPDIR=/tmp \
    HOME=/tmp

USER node
CMD ["node_modules/.bin/tsx", "workers/media-worker/worker.ts"]
