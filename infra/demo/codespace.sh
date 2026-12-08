#!/usr/bin/env bash
# Runs a throwaway TeamHub with fake demo data, without Docker: PostgreSQL 16, Redis, the web app, the realtime
# service, the worker and a small proxy that serves them all on port 3000 (infra/demo/proxy.mjs).
# Used by .devcontainer (GitHub Codespaces); works on any Debian/Ubuntu machine with Node 22.
# The first run installs and builds everything (about 5–10 minutes); later runs only start the services.
# Never use this for real data: it seeds fake people and keeps everything on this machine.
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT=$PWD
LOGS=${DEMO_LOG_DIR:-/tmp/teamhub-demo}
DB=${DEMO_DB:-teamhub_demo}
mkdir -p "$LOGS"
SUDO=""
[ "$(id -u)" -ne 0 ] && SUDO=sudo
as_postgres() { $SUDO runuser -u postgres -- "$@"; }

# Codespaces sets CODESPACE_NAME, but not always in the shell that runs the start command; it is also in this file.
if [ -z "${CODESPACE_NAME:-}" ] && [ -f /workspaces/.codespaces/shared/.env ]; then
  CODESPACE_NAME=$(sed -n 's/^CODESPACE_NAME=//p' /workspaces/.codespaces/shared/.env | tr -d '"')
  GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN=$(sed -n 's/^GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN=//p' /workspaces/.codespaces/shared/.env | tr -d '"')
fi
if [ -n "${CODESPACE_NAME:-}" ]; then
  APP_URL="https://${CODESPACE_NAME}-3000.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
else
  APP_URL="${APP_URL:-http://localhost:3000}"
fi
# Also accept any codespace address and localhost (e.g. a codespace opened in desktop VS Code).
export TRUSTED_ORIGINS="https://*.app.github.dev,https://*.preview.app.github.dev,http://localhost:3000,http://127.0.0.1:3000"

step() { echo; echo "==> $*"; }

# 1. PostgreSQL 16 and Redis.
if ! command -v redis-server > /dev/null || [ ! -x /usr/lib/postgresql/16/bin/postgres ]; then
  step "Installing PostgreSQL 16 and Redis"
  $SUDO apt-get update -q
  $SUDO apt-get install -y -q postgresql-common redis-server openssl
  $SUDO /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y
  $SUDO apt-get install -y -q postgresql-16
fi
step "Starting PostgreSQL and Redis"
$SUDO pg_ctlcluster 16 main start > /dev/null 2>&1 < /dev/null || true
redis-cli ping > /dev/null 2>&1 || redis-server --daemonize yes --dir "$LOGS" > /dev/null 2>&1 < /dev/null
for _ in $(seq 1 30); do as_postgres psql -qtAc "select 1" > /dev/null 2>&1 && break; sleep 1; done
as_postgres psql -qtAc "select 1 from pg_roles where rolname='teamhub'" | grep -q 1 \
  || as_postgres psql -qc "create role teamhub login password 'teamhub' createdb"
as_postgres psql -qtAc "select 1 from pg_database where datname='$DB'" | grep -q 1 \
  || as_postgres psql -qc "create database $DB owner teamhub"

# 2. Settings, made once so sign-ins survive restarts.
ENV_FILE="$ROOT/.env.demo"
if [ ! -f "$ENV_FILE" ]; then
  cat > "$ENV_FILE" << ENV
# Demo settings written by infra/demo/codespace.sh. Fake data only.
export DATABASE_URL=postgresql://teamhub:teamhub@localhost:5432/$DB
export REDIS_URL=redis://localhost:6379/5
export BETTER_AUTH_SECRET=$(openssl rand -hex 32)
export LEAD_ENCRYPTION_KEY=$(openssl rand -base64 32)
export ALLOWED_EMAIL_DOMAINS=acme.test
export STORAGE_DRIVER=local
export LOCAL_STORAGE_DIR=$LOGS/files
export FILE_SCANNING=off
ENV
fi
# shellcheck disable=SC1090
. "$ENV_FILE"
export APP_URL BETTER_AUTH_URL="$APP_URL" REALTIME_PUBLIC_URL="" REALTIME_PORT=3101 DEMO_WEB_PORT=3100 NODE_ENV=production
mkdir -p "$LOCAL_STORAGE_DIR"

# 3. Install, migrate and build whenever the code changed (e.g. after git pull); load demo data once.
# A codespace made by the first version of this script has seeded data but only the old marker.
[ -f "$ROOT/.demo-built" ] && [ ! -f "$ROOT/.demo-seeded" ] && touch "$ROOT/.demo-seeded"
VERSION=$(git rev-parse HEAD 2> /dev/null || echo unknown)$(git status --porcelain 2> /dev/null | md5sum | cut -c1-8)
if [ "$(cat "$ROOT/.demo-built" 2> /dev/null)" != "$VERSION" ]; then
  step "Installing dependencies"
  $SUDO corepack enable
  pnpm install --frozen-lockfile
  pnpm db:generate
  step "Updating the database tables"
  pnpm --filter @teamhub/db exec prisma migrate deploy
  if [ ! -f "$ROOT/.demo-seeded" ]; then
    step "Loading fake demo data"
    (cd apps/web && NODE_ENV=development pnpm seed)
    touch "$ROOT/.demo-seeded"
  fi
  step "Building the app"
  pnpm --filter @teamhub/web build
  echo "$VERSION" > "$ROOT/.demo-built"
fi

# 4. Start (or restart) the services.
step "Starting TeamHub"
# Each service runs in its own process group, detached from this script's output, so a restart can stop
# all of it (pnpm, tsx and next-server children included).
stop_service() {
  local pidfile="$LOGS/$1.pid"
  if [ -f "$pidfile" ]; then
    kill -- "-$(cat "$pidfile")" 2> /dev/null || true
    rm -f "$pidfile"
  fi
}
start_service() {
  local name=$1
  shift
  setsid "$@" > "$LOGS/$name.log" 2>&1 < /dev/null &
  echo $! > "$LOGS/$name.pid"
}
for s in proxy web realtime worker; do stop_service "$s"; done
sleep 2
start_service web bash -c "cd apps/web && exec pnpm exec next start -p 3100"
start_service realtime pnpm --filter @teamhub/realtime start
start_service worker pnpm --filter @teamhub/worker start
start_service proxy node infra/demo/proxy.mjs
for _ in $(seq 1 60); do
  curl -sf -o /dev/null http://localhost:3000/login && curl -sf -o /dev/null http://localhost:3101/healthz && break
  sleep 2
done
if ! curl -sf -o /dev/null http://localhost:3000/login; then
  echo "TeamHub did not start. Logs are in $LOGS." >&2
  tail -20 "$LOGS/web.log" >&2
  exit 1
fi

echo
echo "TeamHub is running at $APP_URL"
echo "Sign in as owner1@acme.test or agent1@acme.test, password Demo-Password-123."
echo "Logs: $LOGS. Run 'bash infra/demo/codespace.sh' again to restart it."
