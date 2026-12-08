#!/usr/bin/env bash
# Starts a throwaway TeamHub with fake demo data, using the Docker Compose stack.
# In GitHub Codespaces the app URL is the codespace's forwarded port 3000; elsewhere it is http://localhost:3000.
# Leaves out the virus scanner, calls and backups to keep it light. Never use this for real data.
set -euo pipefail
cd "$(dirname "$0")/../.."

if [ -n "${CODESPACE_NAME:-}" ]; then
  APP_URL="https://${CODESPACE_NAME}-3000.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
else
  APP_URL="${APP_URL:-http://localhost:3000}"
fi

if [ ! -f .env ]; then
  echo "Writing a demo .env for $APP_URL"
  cat > .env <<ENV
# Demo settings written by infra/demo/start-demo.sh. Fake data only.
ALLOWED_EMAIL_DOMAINS=acme.test
APP_URL=$APP_URL
BETTER_AUTH_URL=$APP_URL
WEB_PORT=3000
BETTER_AUTH_SECRET=$(openssl rand -hex 32)
POSTGRES_PASSWORD=$(openssl rand -hex 16)
LEAD_ENCRYPTION_KEY=$(openssl rand -base64 32)
FILE_SCANNING=off
MAIL_FROM="TeamHub demo <no-reply@acme.test>"
SMTP_URL=smtp://mailpit:1025
ENV
fi

export PUBLIC_HOST="${APP_URL#*://}" PUBLIC_PROTO="${APP_URL%%://*}"
compose() { docker compose -f docker-compose.yml -f infra/demo/compose.demo.yml "$@"; }
compose up -d --build postgres redis migrate web realtime worker proxy mailpit

# Load the fake demo workspace once.
if [ ! -f .demo-seeded ]; then
  echo "Loading demo data…"
  compose run --rm -e NODE_ENV=development tools seed
  touch .demo-seeded
fi

echo
echo "TeamHub is running at $APP_URL"
echo "Sign in as owner1@acme.test or agent1@acme.test, password Demo-Password-123."
