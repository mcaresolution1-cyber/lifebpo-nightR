#!/usr/bin/env bash
# Nightrr: one-time setup of a fresh Ubuntu 22.04 / 24.04 server (x86-64 or ARM64), for example an
# Oracle Cloud "Always Free" VM or a Hostinger VPS. Run it from the repository checkout:
#
#   git clone -b claude/teamhub-phase-4 https://github.com/mcaresolution1-cyber/lifebpo-nightR.git teamhub
#   cd teamhub && sudo bash infra/deploy/setup-server.sh
#
# It installs Docker, adds swap on small machines, opens ports 80/443 in the server's own firewall,
# writes .env with fresh secrets (only if .env does not exist yet), builds and starts the stack, and
# creates the first workspace with a one-time owner invite link. Safe to run again.
#
# Answers can be given as environment variables instead of prompts:
#   DOMAIN=yourteam.duckdns.org EMAIL_DOMAINS=yourcompany.com OWNER_EMAIL=you@yourcompany.com \
#   COMPANY="Your Company" SLUG=yourcompany sudo -E bash infra/deploy/setup-server.sh
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_DIR"

say() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m!! %s\033[0m\n' "$*" >&2; }
die() {
  printf '\033[1;31mxx %s\033[0m\n' "$*" >&2
  exit 1
}

ask() { # ask VAR "Question" [default] — keeps a value already set in the environment
  local var=$1 question=$2 default=${3:-} answer
  if [[ -n ${!var:-} ]]; then return; fi
  if [[ -t 0 ]]; then
    read -r -p "$question${default:+ [$default]}: " answer
  fi
  printf -v "$var" '%s' "${answer:-$default}"
}

# Sets KEY=value in .env, replacing an existing line or appending one.
set_env() {
  local key=$1 value=$2
  KEY="$key" VALUE="$value" awk '
    BEGIN { done = 0 }
    $0 ~ "^" ENVIRON["KEY"] "=" { print ENVIRON["KEY"] "=" ENVIRON["VALUE"]; done = 1; next }
    { print }
    END { if (!done) print ENVIRON["KEY"] "=" ENVIRON["VALUE"] }
  ' .env >.env.tmp && mv .env.tmp .env
}

get_env() { grep -E "^$1=" .env 2>/dev/null | tail -n1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }

[[ $EUID -eq 0 ]] || die "Run with sudo: sudo bash infra/deploy/setup-server.sh"
[[ -f docker-compose.yml && -f .env.example ]] || die "Run this from the Nightrr repository checkout."
# shellcheck source=/dev/null
. /etc/os-release
[[ ${ID:-} == ubuntu ]] || warn "Tested on Ubuntu; continuing on ${PRETTY_NAME:-this system}."

MEM_MB=$(awk '/MemTotal/ { print int($2 / 1024) }' /proc/meminfo)
say "Server: $(uname -m), ${MEM_MB} MB RAM"

# ── 1. Swap: the app build and ClamAV need headroom on small machines ─────────────
SWAP_MB=$(awk '/SwapTotal/ { print int($2 / 1024) }' /proc/meminfo)
if ((MEM_MB + SWAP_MB < 8000)) && [[ ! -f /swapfile ]]; then
  say "Adding a 4 GB swap file"
  fallocate -l 4G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=4096
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
fi

# ── 2. Docker (official packages) ──────────────────────────────────────────────────
if ! docker compose version >/dev/null 2>&1; then
  say "Installing Docker"
  apt-get update -q
  apt-get install -y -q ca-certificates curl
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    >/etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get install -y -q docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  systemctl enable --now docker
fi
if [[ -n ${SUDO_USER:-} ]] && ! id -nG "$SUDO_USER" | grep -qw docker; then
  usermod -aG docker "$SUDO_USER" # takes effect at their next login
fi

# ── 3. Server firewall: allow web and call traffic ─────────────────────────────────
# Oracle's Ubuntu images reject everything but SSH in iptables. The cloud firewall (security list)
# must also allow TCP 80, 443 and 7881 and UDP 7882; that part is done in the cloud console.
PORTS=(tcp/80 tcp/443 tcp/7881 udp/7882)
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  say "Opening ports 80, 443 (web) and 7881, 7882 (calls) in ufw"
  for p in "${PORTS[@]}"; do ufw allow "${p#*/}/${p%%/*}" >/dev/null; done
elif iptables -S INPUT 2>/dev/null | grep -q -- '-j REJECT'; then
  say "Opening ports 80, 443 (web) and 7881, 7882 (calls) in iptables"
  for p in "${PORTS[@]}"; do
    proto=${p%%/*} port=${p#*/}
    if ! iptables -C INPUT -p "$proto" --dport "$port" -m state --state NEW -j ACCEPT 2>/dev/null; then
      # Insert just above the catch-all REJECT rule.
      at=$(iptables -L INPUT --line-numbers -n | awk '/REJECT/ { print $1; exit }')
      iptables -I INPUT "$at" -p "$proto" --dport "$port" -m state --state NEW -j ACCEPT
    fi
  done
  if command -v netfilter-persistent >/dev/null; then netfilter-persistent save >/dev/null 2>&1 || true; fi
fi

# ── 4. Configuration (.env) ────────────────────────────────────────────────────────
if [[ -f .env ]]; then
  say "Keeping the existing .env"
else
  say "Writing .env"
  ask DOMAIN "Domain pointing at this server for HTTPS (e.g. yourteam.duckdns.org); empty for plain HTTP by IP"
  ask EMAIL_DOMAINS "Company email domain(s) allowed to sign in, comma-separated (e.g. yourcompany.com)"
  [[ -n ${EMAIL_DOMAINS:-} ]] || die "A company email domain is required."
  ask SMTP_URL "SMTP URL for invite emails (e.g. smtps://user:pass@smtp.example.com:465); empty to read them in Mailpit"
  ask MAIL_FROM "Sender address for emails" "Nightrr <no-reply@${EMAIL_DOMAINS%%,*}>"

  if [[ -n ${DOMAIN:-} ]]; then
    url="https://$DOMAIN"
  else
    ip=$(curl -fsS --max-time 5 https://api.ipify.org || hostname -I | awk '{ print $1 }')
    url="http://$ip"
  fi

  cp .env.example .env
  chmod 600 .env
  set_env ALLOWED_EMAIL_DOMAINS "$EMAIL_DOMAINS"
  set_env APP_URL "$url"
  set_env BETTER_AUTH_URL "$url"
  set_env SITE_ADDRESS "${DOMAIN:-}"
  set_env WEB_PORT 80
  set_env BETTER_AUTH_SECRET "$(openssl rand -base64 32)"
  # Hex only: the password goes into a database URL.
  set_env POSTGRES_PASSWORD "$(openssl rand -hex 24)"
  set_env MAIL_FROM "\"$MAIL_FROM\""
  # Single quotes: Docker Compose would otherwise expand any "$" in the password.
  if [[ -n ${SMTP_URL:-} ]]; then set_env SMTP_URL "'${SMTP_URL//\'/}'"; fi
  # ClamAV needs about 1.5–3 GB of memory; on small machines files are shared without scanning.
  if ((MEM_MB >= 6000)); then set_env FILE_SCANNING clamav; else set_env FILE_SCANNING off; fi

  # Web Push (VAPID) keys: an ECDSA P-256 key pair, encoded the way browsers expect.
  vapid=$(docker run --rm node:22-bookworm-slim node -e '
    const { generateKeyPairSync } = require("node:crypto");
    const jwk = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ format: "jwk" });
    const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]);
    console.log(pub.toString("base64url") + " " + jwk.d);
  ')
  set_env VAPID_PUBLIC_KEY "${vapid%% *}"
  set_env VAPID_PRIVATE_KEY "${vapid##* }"

  # Calls and screen sharing: the LiveKit server runs alongside, reached through the proxy at /livekit.
  set_env LIVEKIT_API_KEY "API$(openssl rand -hex 6)"
  set_env LIVEKIT_API_SECRET "$(openssl rand -hex 24)"
  set_env COMPOSE_PROFILES calls
  if [[ -z ${DOMAIN:-} ]]; then
    warn "Without a domain (HTTPS), browsers block push notifications and installing the app."
  fi
fi

# Closer CRM field encryption key (added to existing installs too). Without it nobody can read CRM data:
# keep a copy of .env somewhere safe, outside this server.
if [[ -z $(get_env CRM_ENCRYPTION_KEY) ]]; then
  say "Creating the CRM encryption key (back up .env: CRM data cannot be read without it)"
  set_env CRM_ENCRYPTION_KEY "$(openssl rand -hex 32)"
fi

# ── 5. Build and start ─────────────────────────────────────────────────────────────
say "Building and starting Nightrr (the first build takes 5–15 minutes)"
docker compose up -d --build

say "Waiting for the app to become healthy"
web=$(docker compose ps -q web)
for _ in $(seq 1 90); do
  status=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$web" 2>/dev/null || true)
  [[ $status == healthy ]] && break
  sleep 5
done
[[ ${status:-} == healthy ]] || die "The web app did not become healthy. See: docker compose logs web"

# ── 6. First workspace and owner ──────────────────────────────────────────────────
pg_user=$(get_env POSTGRES_USER)
pg_db=$(get_env POSTGRES_DB)
if docker compose exec -T postgres psql -U "${pg_user:-teamhub}" -d "${pg_db:-teamhub}" \
  -tAc 'select count(*) from workspaces' 2>/dev/null | grep -qx 0; then
  say "Creating the first workspace"
  ask COMPANY "Company / workspace name" "My Company"
  ask SLUG "Workspace address (letters, numbers, dashes)" "$(echo "$COMPANY" | tr '[:upper:]' '[:lower:]' | tr -cs 'a-z0-9' '-' | sed 's/^-//; s/-$//')"
  ask OWNER_EMAIL "Owner's email (must be on an allowed domain)"
  [[ -n ${OWNER_EMAIL:-} ]] || die "An owner email is required."
  docker compose run --rm tools bootstrap-owner --name "$COMPANY" --slug "$SLUG" --email "$OWNER_EMAIL"
else
  say "A workspace already exists; skipping owner setup"
fi

# ── 7. Tech Administration (creates and deletes workspaces, sets the mail server) ──
if docker compose exec -T postgres psql -U "${pg_user:-teamhub}" -d "${pg_db:-teamhub}" \
  -tAc 'select count(*) from users where "isTechAdmin"' 2>/dev/null | grep -qx 0; then
  say "Setting up the Tech Administration account"
  ask TECH_EMAIL "Tech Administration email (leave empty to skip)" ""
  if [[ -n ${TECH_EMAIL:-} ]]; then
    docker compose run --rm tools bootstrap-tech-admin --email "$TECH_EMAIL"
  fi
fi

say "Done. Nightrr is at $(get_env APP_URL)"
cat <<'EOF'
Useful commands (from this folder):
  docker compose ps                     # status
  docker compose logs -f web worker     # logs
  git pull && docker compose up -d --build   # update to the newest code on this branch
  ssh -L 8025:localhost:8025 <server>   # then open http://localhost:8025 to read emails in Mailpit
EOF
