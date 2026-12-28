# syntax=docker/dockerfile:1
# SIA backend image: built in CI, pushed to ECR, run by App Runner.
#   docker build -t sia-be --build-arg GIT_SHA=$(git rev-parse HEAD) BE-backend

ARG NODE_IMAGE=node:26-alpine

FROM ${NODE_IMAGE} AS base
# Node 25+ ships without corepack: install the pinned pnpm (same as package.json "packageManager").
RUN npm install --global pnpm@12.21.0 && npm cache clean --force
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

FROM base AS build
RUN pnpm install --frozen-lockfile
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN pnpm run build

FROM base AS prod-deps
RUN pnpm install --frozen-lockfile --prod

FROM ${NODE_IMAGE} AS runtime
# Alpine's security fixes since the base image was published (CI's Trivy scan fails without them).
RUN apk upgrade --no-cache
# The app runs with plain `node`: drop npm/npx/corepack, which bring their own dependencies
# (and their CVEs) into the image without being used.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ARG GIT_SHA=unknown
ENV NODE_ENV=production \
    PORT=3000 \
    OBSERVE_SERVICE_VERSION=${GIT_SHA}
WORKDIR /app
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health" >/dev/null || exit 1
CMD ["node", "dist/main.js"]
