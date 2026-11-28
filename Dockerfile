# syntax=docker/dockerfile:1
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:22-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npx next build && node scripts/build-scripts.mjs

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    MIGRATIONS_DIR=/app/migrations \
    FIXTURES_DIR=/app/fixtures
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/node_modules/@node-rs ./node_modules/@node-rs
COPY --from=build --chown=node:node /app/src/lib/db/migrations ./migrations
COPY --from=build --chown=node:node /app/scripts/fixtures ./fixtures
COPY --from=build --chown=node:node /app/data/eval ./data/eval
COPY --chown=node:node docker/entrypoint.sh /app/entrypoint.sh
RUN mkdir -p /app/.next/cache && chown node:node /app/.next/cache
USER node
EXPOSE 3000
ENTRYPOINT ["/app/entrypoint.sh"]
