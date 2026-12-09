#!/usr/bin/env bash
# Makes you the Owner (top admin) of a new, empty company workspace in the demo, next to the fake one.
# It does not set a password: it prints a one-time link where you choose your own.
#
#   bash infra/demo/add-admin.sh you@yourcompany.com "Your Company"
#
# Your email's domain is added to the domains allowed to sign in, and TeamHub restarts to pick that up.
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT=$PWD
EMAIL=${1:-}
NAME=${2:-}
if [[ ! "$EMAIL" =~ ^[^@[:space:]]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || [ -z "$NAME" ]; then
  echo 'Usage: bash infra/demo/add-admin.sh you@yourcompany.com "Your Company" [workspace-slug]' >&2
  exit 1
fi
EMAIL=$(echo "$EMAIL" | tr '[:upper:]' '[:lower:]')
DOMAIN=${EMAIL#*@}
SLUG=${3:-$(echo "$NAME" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9]+/-/g; s/^-+|-+$//g' | cut -c1-40)}
ENV_FILE="$ROOT/.env.demo"
if [ ! -f "$ENV_FILE" ]; then
  echo "Start the demo first: bash infra/demo/codespace.sh" >&2
  exit 1
fi

# 1. Allow the email's domain (kept with the demo's acme.test).
current=$(sed -n 's/^export ALLOWED_EMAIL_DOMAINS=//p' "$ENV_FILE")
if ! echo ",$current," | grep -qi ",$DOMAIN,"; then
  sed -i "s/^export ALLOWED_EMAIL_DOMAINS=.*/export ALLOWED_EMAIL_DOMAINS=$current,$DOMAIN/" "$ENV_FILE"
  echo "Allowed sign-in for @$DOMAIN addresses."
fi

# 2. Restart so the app knows the new domain.
bash "$ROOT/infra/demo/codespace.sh" > /dev/null

# 3. Create the workspace and the one-time owner link.
# shellcheck disable=SC1090
. "$ENV_FILE"
# shellcheck source=infra/demo/app-url.sh
. "$ROOT/infra/demo/app-url.sh"
export APP_URL
cd apps/web
pnpm --silent bootstrap-owner --name "$NAME" --slug "$SLUG" --email "$EMAIL"
echo "After setting your password, sign in at $APP_URL/login with $EMAIL."
echo "Your workspace is $APP_URL/w/$SLUG; invite your team from Admin console → Members and invites."
