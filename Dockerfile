# syntax=docker/dockerfile:1.19
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/package.json
COPY apps/server/package.json apps/server/package.json
# Include the web workspace once its owner supplies it, without requiring it for W1.
COPY --exclude=**/node_modules --exclude=**/dist --exclude=**/.npm-cache --exclude=**/.env* --exclude=**/*.pem --exclude=**/*.key apps/ apps/
RUN npm ci --ignore-scripts
COPY --exclude=dist --exclude=node_modules packages/core/ packages/core/
RUN npm run build
RUN mkdir -p apps/web/dist

FROM build AS production-deps
RUN npm prune --omit=dev --ignore-scripts

FROM node:22-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=production-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=production-deps --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/packages/core/package.json ./packages/core/package.json
COPY --from=build --chown=node:node /app/packages/core/dist ./packages/core/dist
COPY --from=build --chown=node:node /app/apps/server/package.json ./apps/server/package.json
COPY --from=build --chown=node:node /app/apps/server/dist ./apps/server/dist
COPY --chown=node:node docs/evidence/ ./docs/evidence/
COPY --from=build --chown=node:node /app/apps/web/dist ./apps/web/dist
USER node
EXPOSE 8080
CMD ["node", "apps/server/dist/main.js"]
