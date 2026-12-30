#!/usr/bin/env bash
# Sets up the Tech Administration account in the demo and prints a one-time link to choose its password.
#
#   bash infra/demo/add-tech-admin.sh you@yourcompany.com
#
# The Tech Administration signs in with any address (it is not limited to the allowed email domains).
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT=$PWD
EMAIL=${1:-}
if [[ ! "$EMAIL" =~ ^[^@[:space:]]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]]; then
  echo 'Usage: bash infra/demo/add-tech-admin.sh you@yourcompany.com [--replace]' >&2
  exit 1
fi
ENV_FILE="$ROOT/.env.demo"
if [ ! -f "$ENV_FILE" ]; then
  echo "Start the demo first: bash infra/demo/codespace.sh" >&2
  exit 1
fi
# shellcheck disable=SC1090
. "$ENV_FILE"
# shellcheck source=infra/demo/app-url.sh
. "$ROOT/infra/demo/app-url.sh"
export APP_URL
cd apps/web
pnpm --silent bootstrap-tech-admin --email "$EMAIL" "${@:2}"
