#!/usr/bin/env bash
set -Eeuo pipefail

REPO_URL="${SANDPILOT_REPO_URL:-https://github.com/ArdaDDemir/sandpilot.git}"
BRANCH="${SANDPILOT_BRANCH:-main}"
INSTALL_DIR="${SANDPILOT_INSTALL_DIR:-$HOME/sandpilot}"
ADMIN_EMAIL="${SANDPILOT_SEED_EMAIL:-admin@sandpilot.local}"
ADMIN_NAME="${SANDPILOT_SEED_NAME:-Admin}"
ADMIN_PASSWORD="${SANDPILOT_SEED_PASSWORD:-}"
START_AFTER_INSTALL="false"
RUN_WORKSPACE_SMOKE="false"
SKIP_SYSTEM_DEPS="false"

usage() {
  cat <<'EOF'
Sandpilot Ubuntu installer

Usage:
  scripts/install-ubuntu.sh [options]

Options:
  --repo-url <url>          Git repository URL. Default: https://github.com/ArdaDDemir/sandpilot.git
  --branch <name>           Git branch or tag to checkout. Default: main
  --install-dir <path>      Install directory. Default: $HOME/sandpilot
  --admin-email <email>     Seed admin email. Default: admin@sandpilot.local
  --admin-name <name>       Seed admin display name. Default: Admin
  --admin-password <value>  Seed admin password. Default: generated random password
  --start                   Start Sandpilot after setup
  --workspace-smoke         Run pnpm smoke:workspace after starting Sandpilot
  --skip-system-deps        Skip apt, Docker, Node.js, and pnpm installation
  -h, --help                Show this help

Environment variable equivalents:
  SANDPILOT_REPO_URL, SANDPILOT_BRANCH, SANDPILOT_INSTALL_DIR,
  SANDPILOT_SEED_EMAIL, SANDPILOT_SEED_NAME, SANDPILOT_SEED_PASSWORD
EOF
}

log() {
  printf '\n==> %s\n' "$1"
}

warn() {
  printf '\nWARN: %s\n' "$1" >&2
}

fail() {
  printf '\nERROR: %s\n' "$1" >&2
  exit 1
}

run() {
  printf '+ '
  printf '%q ' "$@"
  printf '\n'
  "$@"
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "$1 is required but was not found."
}

random_secret() {
  openssl rand -base64 "$1" | tr -d '\n'
}

env_value() {
  local key="$1"
  local line

  if [ ! -f .env ]; then
    return 0
  fi

  line="$(grep -E "^${key}=" .env | tail -n 1 || true)"
  line="${line#*=}"
  line="${line%\"}"
  line="${line#\"}"
  printf '%s' "$line"
}

parse_args() {
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --repo-url)
        REPO_URL="${2:-}"
        shift 2
        ;;
      --branch)
        BRANCH="${2:-}"
        shift 2
        ;;
      --install-dir)
        INSTALL_DIR="${2:-}"
        shift 2
        ;;
      --admin-email)
        ADMIN_EMAIL="${2:-}"
        shift 2
        ;;
      --admin-name)
        ADMIN_NAME="${2:-}"
        shift 2
        ;;
      --admin-password)
        ADMIN_PASSWORD="${2:-}"
        shift 2
        ;;
      --start)
        START_AFTER_INSTALL="true"
        shift
        ;;
      --workspace-smoke)
        START_AFTER_INSTALL="true"
        RUN_WORKSPACE_SMOKE="true"
        shift
        ;;
      --skip-system-deps)
        SKIP_SYSTEM_DEPS="true"
        shift
        ;;
      -h|--help)
        usage
        exit 0
        ;;
      *)
        fail "Unknown option: $1"
        ;;
    esac
  done

  [ -n "$REPO_URL" ] || fail "--repo-url cannot be empty."
  [ -n "$BRANCH" ] || fail "--branch cannot be empty."
  [ -n "$INSTALL_DIR" ] || fail "--install-dir cannot be empty."
  [ -n "$ADMIN_EMAIL" ] || fail "--admin-email cannot be empty."
  [ -n "$ADMIN_NAME" ] || fail "--admin-name cannot be empty."
}

require_ubuntu() {
  [ -r /etc/os-release ] || fail "This installer targets Ubuntu 22.04 or 24.04."
  # shellcheck disable=SC1091
  . /etc/os-release

  [ "${ID:-}" = "ubuntu" ] || fail "This installer targets Ubuntu. Detected: ${PRETTY_NAME:-unknown}."

  case "${VERSION_ID:-}" in
    22.04|24.04)
      ;;
    *)
      warn "This installer is tested on Ubuntu 22.04 and 24.04. Detected: ${VERSION_ID:-unknown}."
      ;;
  esac
}

install_system_deps() {
  log "Installing system packages"
  run sudo apt-get update
  run sudo apt-get install -y ca-certificates curl git gnupg openssl lsb-release
}

install_docker() {
  if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
    log "Docker is already installed"
  else
    log "Installing Docker Engine and Compose plugin"
    run sudo install -m 0755 -d /etc/apt/keyrings

    if [ ! -f /etc/apt/keyrings/docker.gpg ]; then
      curl -fsSL https://download.docker.com/linux/ubuntu/gpg |
        sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
      run sudo chmod a+r /etc/apt/keyrings/docker.gpg
    fi

    # shellcheck disable=SC1091
    . /etc/os-release
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" |
      sudo tee /etc/apt/sources.list.d/docker.list >/dev/null

    run sudo apt-get update
    run sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  fi

  if ! docker version >/dev/null 2>&1; then
    log "Allowing current user to access Docker"
    run sudo usermod -aG docker "$USER"
    fail "Docker is installed, but this shell cannot access it yet. Log out and back in, then rerun this script."
  fi
}

install_node_and_pnpm() {
  if command -v node >/dev/null 2>&1 &&
    [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ]; then
    log "Node.js is already installed: $(node --version)"
  else
    log "Installing Node.js LTS with NodeSource"
    curl -fsSL https://deb.nodesource.com/setup_lts.x | sudo -E bash -
    run sudo apt-get install -y nodejs
  fi

  # Node.js 25 and newer no longer ship Corepack.
  if [ "$(pnpm --version 2>/dev/null || true)" != "9.15.0" ]; then
    log "Installing pnpm 9.15.0"
    run sudo npm install -g pnpm@9.15.0
  fi
}

install_project() {
  if [ -d "$INSTALL_DIR/.git" ]; then
    log "Updating existing checkout at $INSTALL_DIR"
    cd "$INSTALL_DIR"
    git diff --quiet || fail "$INSTALL_DIR has unstaged changes. Commit or stash them before rerunning the installer."
    git diff --cached --quiet || fail "$INSTALL_DIR has staged changes. Commit or stash them before rerunning the installer."
    run git fetch --tags origin

    if git show-ref --verify --quiet "refs/remotes/origin/$BRANCH"; then
      run git checkout "$BRANCH" || run git checkout -b "$BRANCH" "origin/$BRANCH"
      run git pull --ff-only origin "$BRANCH"
    else
      run git checkout "$BRANCH"
    fi
  elif [ -e "$INSTALL_DIR" ]; then
    fail "$INSTALL_DIR already exists but is not a Git checkout."
  else
    log "Cloning Sandpilot"
    run git clone --branch "$BRANCH" "$REPO_URL" "$INSTALL_DIR"
    cd "$INSTALL_DIR"
  fi
}

write_env_file() {
  if [ -f .env ]; then
    log ".env already exists; leaving it unchanged"
    local existing_email
    local existing_password
    existing_email="$(env_value SANDPILOT_SEED_EMAIL || true)"
    existing_password="$(env_value SANDPILOT_SEED_PASSWORD || true)"
    if [ -n "$existing_email" ]; then ADMIN_EMAIL="$existing_email"; fi
    if [ -n "$existing_password" ]; then ADMIN_PASSWORD="$existing_password"; fi
    return 0
  fi

  log "Creating .env with local-safe defaults"
  local auth_secret
  auth_secret="$(random_secret 48)"

  if [ -z "$ADMIN_PASSWORD" ]; then
    ADMIN_PASSWORD="$(random_secret 24)"
  fi

  umask 077
  cat > .env <<EOF
DATABASE_URL="postgresql://sandpilot:sandpilot@127.0.0.1:15432/sandpilot?schema=public"
SANDPILOT_SECRETS_DIR=".sandpilot/secrets"
SANDPILOT_WORKSPACE_IMAGE="sandpilot-workspace:local"
WEB_HOST="127.0.0.1"
WEB_PORT="3000"
API_HOST="127.0.0.1"
API_PORT="4000"
RUNNER_HOST="127.0.0.1"
RUNNER_PORT="4001"
RUNNER_URL="http://localhost:4001"
NEXT_PUBLIC_API_URL="http://localhost:4000"
PREVIEW_BASE_DOMAIN=""
AUTH_SECRET="$auth_secret"
CORS_ORIGIN="http://localhost:3000"
SANDPILOT_SEED_EMAIL="$ADMIN_EMAIL"
SANDPILOT_SEED_NAME="$ADMIN_NAME"
SANDPILOT_SEED_PASSWORD="$ADMIN_PASSWORD"
EOF
  chmod 600 .env
}

bootstrap_sandpilot() {
  log "Installing JavaScript dependencies"
  run pnpm install --frozen-lockfile

  log "Starting Postgres"
  run docker compose -f infra/docker-compose.yml up -d --wait

  log "Running database migrations and seed"
  run pnpm db:migrate:deploy
  run pnpm db:seed

  log "Building workspace image"
  run pnpm workspace:image:build

  log "Building Sandpilot"
  run pnpm build

  log "Running local requirement and smoke checks"
  run pnpm check:requirements
  run pnpm smoke:local
}

start_sandpilot() {
  log "Starting Sandpilot"
  if [ "$RUN_WORKSPACE_SMOKE" = "true" ]; then
    pnpm start &
    local dev_pid="$!"
    local ready="false"

    cleanup_workspace_smoke_dev() {
      run pnpm dev:kill-ports -- --yes || true
      kill "$dev_pid" >/dev/null 2>&1 || true
      wait "$dev_pid" >/dev/null 2>&1 || true
    }

    trap cleanup_workspace_smoke_dev EXIT

    for _ in $(seq 1 60); do
      if curl -fsS http://localhost:4000/health >/dev/null 2>&1 &&
        curl -fsS http://localhost:4001/health >/dev/null 2>&1; then
        ready="true"
        break
      fi
      sleep 1
    done

    if [ "$ready" != "true" ]; then
      fail "Sandpilot did not become ready within 60 seconds."
    fi

    run pnpm smoke:workspace
    trap - EXIT
    cleanup_workspace_smoke_dev
  else
    run pnpm start
  fi
}

print_next_steps() {
  local password_label="$ADMIN_PASSWORD"

  if [ -z "$password_label" ]; then
    password_label="<existing .env; check SANDPILOT_SEED_PASSWORD>"
  fi

  cat <<EOF

Sandpilot install finished.

Directory:
  $INSTALL_DIR

Login:
  Email: $ADMIN_EMAIL
  Password: $password_label

Start:
  cd "$INSTALL_DIR"
  pnpm start

Open:
  Web dashboard: http://localhost:3000
  Diagnostics:   http://localhost:3000/system/diagnostics

First-run checks:
  1. Log in.
  2. Open Workspaces.
  3. Create a workspace with an empty repo URL.
  4. Run pnpm smoke:workspace in another shell.

Security note:
  Keep RUNNER_HOST on 127.0.0.1 for single-host installs. Do not expose this
  alpha directly to the public internet without TLS, a trusted reverse proxy,
  firewall rules, and the hardening notes in docs/security.md.

Codex note:
  This installer does not install or authenticate provider CLIs. Install Codex
  CLI for the same host user before using Codex-backed sessions.
EOF
}

main() {
  parse_args "$@"
  require_ubuntu

  if [ "$SKIP_SYSTEM_DEPS" = "false" ]; then
    install_system_deps
    install_docker
    install_node_and_pnpm
  fi

  require_command git
  require_command docker
  require_command node
  require_command pnpm
  require_command openssl

  install_project
  write_env_file
  bootstrap_sandpilot
  print_next_steps

  if [ "$START_AFTER_INSTALL" = "true" ]; then
    start_sandpilot
  fi
}

main "$@"
