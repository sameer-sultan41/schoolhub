# syntax=docker/dockerfile:1
# Build context is the WORKSPACE ROOT, not this directory: the app imports
# packages/* and installs from the root lockfile, so a narrower context cannot
# resolve them. Adapted from the official example at
# https://github.com/vercel/next.js/tree/canary/examples/with-docker for a
# pnpm workspace.
#
# Two targets: `runner` is the production image; `dev` is what
# infra/compose/docker-compose.yml's FRONTEND_BUILD_TARGET=dev runs, with the
# repo bind-mounted over /app and `next dev` hot-reloading it.

# The base image, pinned in one place per image like apps/api's PYTHON_IMAGE
# (infra/AGENTS.md's version table).
ARG NODE_IMAGE=node:24-slim

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable pnpm
# Only the manifests, so the install layer caches until dependencies change.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/dashboard/package.json apps/dashboard/
COPY packages/ui/package.json packages/ui/
COPY packages/types/package.json packages/types/
COPY packages/api-client/package.json packages/api-client/
COPY packages/config/package.json packages/config/
RUN --mount=type=cache,target=/pnpm/store pnpm install --frozen-lockfile

# ---- dev: the compose service's target. No build: the service bind-mounts the
# source and starts `next dev`; `deps` already enabled pnpm and installed the
# workspace, which seeds the service's node_modules volumes.
FROM deps AS dev
ENV NODE_ENV=development
ENV NEXT_TELEMETRY_DISABLED=1

FROM ${NODE_IMAGE} AS builder
WORKDIR /app
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable pnpm
# Build-only placeholders, not secrets: src/lib/env.ts validates these when `next build`
# evaluates route modules. They are never read at runtime: every value is server env, read
# per process, so the image builds once and is promoted unchanged. The grep after the
# build fails it if either placeholder was inlined into the output.
ENV API_BASE_URL=https://api.build.invalid/api/v1
ENV PLATFORM_DOMAIN=build.invalid
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/dashboard/node_modules ./apps/dashboard/node_modules
COPY --from=deps /app/packages ./packages
COPY . .
RUN pnpm --filter @schoolhub/dashboard build
RUN test -d apps/dashboard/.next && ! grep -rIl 'build.invalid' apps/dashboard/.next

FROM ${NODE_IMAGE} AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
ENV NEXT_TELEMETRY_DISABLED=1

# standalone already contains the server and its traced dependencies; static and
# public are served alongside it.
COPY --from=builder --chown=node:node /app/apps/dashboard/.next/standalone ./
COPY --from=builder --chown=node:node /app/apps/dashboard/.next/static ./apps/dashboard/.next/static
COPY --from=builder --chown=node:node /app/apps/dashboard/public ./apps/dashboard/public
# ECS mounts a writable volume at /tmp (the root is read-only). Without a VOLUME at the same
# path it is root-owned 0755 and node cannot write it; with one, ECS seeds it as 1777.
VOLUME ["/tmp"]

USER node
EXPOSE 3000
# Tracing from the workspace root preserves the apps/<name> path inside standalone.
CMD ["node", "apps/dashboard/server.js"]
