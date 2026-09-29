# BD-A06: build workspace packages before the API, then ship production deps.
FROM node:24-bookworm-slim AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /workspace
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile --filter @tajwal/api...
RUN pnpm -C packages/contracts build \
 && pnpm -C packages/seed-data build \
 && pnpm -C api build
RUN pnpm --filter @tajwal/api deploy --legacy --prod /prod/api

FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /prod/api ./
# The compiled migration CLI resolves ../../../db/migrations from dist/src.
COPY --from=build --chown=node:node /workspace/api/db/migrations ./dist/db/migrations
# An empty Compose attachment volume inherits this directory's app-user owner.
RUN mkdir -p /data/objects && chown node:node /data/objects
USER node
EXPOSE 3000
CMD ["node", "dist/src/main.js"]
