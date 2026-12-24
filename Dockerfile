# Single-container image: API + web app + media worker in one process.
# Used for free hosting on Hugging Face Spaces (Docker SDK, port 7860); works on any Docker host.
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg fonts-noto-core fonts-noto-cjk ca-certificates python3 python3-venv poppler-utils unzip \
 && python3 -m venv /opt/yt \
 && /opt/yt/bin/pip install --no-cache-dir --pre "yt-dlp[default]" \
 && ln -s /opt/yt/bin/yt-dlp /usr/local/bin/yt-dlp \
 && chown -R node:node /opt/yt \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY packages ./packages
COPY apps ./apps
COPY workers ./workers
# Pre-compress the web app once at build time (Brotli + gzip): smaller downloads, no CPU spent per request.
RUN node -e "const fs=require('fs'),z=require('zlib'),p=require('path');(function w(d){for(const f of fs.readdirSync(d)){const x=p.join(d,f);if(fs.statSync(x).isDirectory())w(x);else if(/\\.(js|css|html|svg|json|txt)$/.test(f)){const b=fs.readFileSync(x);fs.writeFileSync(x+'.br',z.brotliCompressSync(b,{params:{[z.constants.BROTLI_PARAM_QUALITY]:11}}));fs.writeFileSync(x+'.gz',z.gzipSync(b,{level:9}));}}})('apps/web/public')"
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
