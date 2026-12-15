# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY packages ./packages
COPY apps/api ./apps/api
COPY apps/web ./apps/web
COPY infra/migrate.ts ./infra/migrate.ts
COPY infra/migrations ./infra/migrations
ENV NODE_ENV=production PORT=8080
USER node
EXPOSE 8080
CMD ["sh", "-c", "node_modules/.bin/tsx infra/migrate.ts && exec node_modules/.bin/tsx apps/api/server.ts"]
