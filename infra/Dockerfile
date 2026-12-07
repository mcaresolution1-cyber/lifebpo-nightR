# syntax=docker/dockerfile:1.7
# TeamHub web app image. Build from the repository root:
#   docker build -f infra/Dockerfile -t teamhub-web .

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /repo

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
RUN pnpm --filter @teamhub/db generate && pnpm --filter @teamhub/web build

# One-shot job: applies database migrations, then exits.
FROM build AS migrate
WORKDIR /repo/packages/db
CMD ["pnpm", "exec", "prisma", "migrate", "deploy"]

# Bootstrap / seed scripts: docker compose run --rm tools bootstrap-owner ...
FROM build AS tools
WORKDIR /repo/apps/web
ENTRYPOINT ["pnpm"]

FROM node:22-bookworm-slim AS web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
RUN groupadd --system teamhub && useradd --system --gid teamhub teamhub
COPY --from=build --chown=teamhub:teamhub /repo/apps/web/.next/standalone ./
COPY --from=build --chown=teamhub:teamhub /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=teamhub:teamhub /repo/apps/web/public ./apps/web/public
USER teamhub
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/web/server.js"]
