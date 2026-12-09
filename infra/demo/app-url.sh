# Sourced by the demo scripts: sets APP_URL (this codespace's port-3000 address, or localhost) and TRUSTED_ORIGINS.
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
