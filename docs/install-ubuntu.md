# Install On Ubuntu

This guide targets Ubuntu 22.04 or 24.04 on a VPS or dedicated server, including providers such as Hetzner.

Sandpilot is early alpha. For now, prefer a private server reachable over SSH, VPN, or a trusted network. Do not expose it directly to the public internet without hardening.

## Fast Path: Installer Script

On a fresh Ubuntu 22.04 or 24.04 host, you can use the installer script:

```bash
curl -fsSLO https://raw.githubusercontent.com/ArdaDDemir/sandpilot/main/scripts/install-ubuntu.sh
less install-ubuntu.sh
bash install-ubuntu.sh --install-dir "$HOME/sandpilot"
```

The script:

- Installs apt dependencies, Docker Engine, Node.js LTS, and pnpm 9.15.0.
- Clones Sandpilot from `https://github.com/ArdaDDemir/sandpilot.git`.
- Creates `.env` with generated `AUTH_SECRET` and seed password.
- Keeps `RUNNER_HOST=127.0.0.1` for single-host installs.
- Starts Postgres with the included Compose file.
- Runs migrations and seed, builds the workspace image and the app, then runs
  `pnpm check:requirements` and `pnpm smoke:local`.
- Leaves an existing `.env` unchanged on reruns.
- Does not install or authenticate provider CLIs such as Codex.

Useful options:

```bash
bash install-ubuntu.sh --branch main --install-dir "$HOME/sandpilot"
bash install-ubuntu.sh --admin-email you@example.com
bash install-ubuntu.sh --skip-system-deps
```

If the script installs Docker and then stops with a Docker group message, log
out and back in so your shell receives the new group membership, then rerun the
same command.

After the script finishes, follow [First run](first-run.md).

## Manual Path

Use the manual path when you want to inspect or customize each dependency step.

## 1. Update The Server

```bash
sudo apt-get update
sudo apt-get upgrade -y
sudo apt-get install -y ca-certificates curl git gnupg
```

## 2. Install Docker Engine

Follow Docker's official Ubuntu repository setup, then install Docker Engine:

```bash
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
sudo chmod a+r /etc/apt/keyrings/docker.gpg

. /etc/os-release
echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
  ${VERSION_CODENAME} stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

Allow your deploy user to run Docker commands, then log out and back in:

```bash
sudo usermod -aG docker "$USER"
newgrp docker
docker version
docker compose version
```

## 3. Install Node.js LTS

One practical option is NodeSource:

```bash
curl -fsSL https://deb.nodesource.com/setup_lts.x | sudo -E bash -
sudo apt-get install -y nodejs
node --version
npm --version
```

## 4. Install pnpm

```bash
sudo npm install -g pnpm@9.15.0
pnpm --version
```

## 5. Install Codex CLI

Codex auth and workspace Codex sessions require the Codex CLI. Install it using the current Codex CLI installation instructions for your environment, then verify:

```bash
codex --version
```

The same user that runs `apps/runner` must be able to execute `codex`.

## 6. Clone Sandpilot

```bash
git clone https://github.com/ArdaDDemir/sandpilot.git
cd sandpilot
pnpm install
```

Run the preflight checker:

```bash
pnpm check:requirements
```

## 7. Configure Environment

```bash
cp .env.example .env
```

Edit `.env` and set at least:

```text
AUTH_SECRET=<output of: openssl rand -base64 48>
SANDPILOT_SEED_EMAIL=<your-admin-email>
SANDPILOT_SEED_PASSWORD=<long-random-password>
DATABASE_URL=postgresql://sandpilot:sandpilot@127.0.0.1:15432/sandpilot?schema=public
API_HOST=127.0.0.1
RUNNER_HOST=127.0.0.1
RUNNER_URL=http://localhost:4001
NEXT_PUBLIC_API_URL=http://localhost:4000
SANDPILOT_SECRETS_DIR=.sandpilot/secrets
SANDPILOT_WORKSPACE_IMAGE=sandpilot-workspace:local
```

To use a domain, see [Running behind a domain](#running-behind-a-domain). Keep `RUNNER_HOST` on
`127.0.0.1` unless the API and runner are split across trusted private hosts.

## 8. Start Postgres

Use the included Compose file:

```bash
docker compose -f infra/docker-compose.yml up -d --wait
```

Postgres is published on `127.0.0.1:15432`. Docker publishes ports around `ufw`, so
do not change that address to a public one.

## 9. Run Migrations And Seed

```bash
pnpm db:migrate:deploy
pnpm db:seed
```

If you do not set seed variables, the local development seed user is:

- Email: `admin@sandpilot.local`
- Password: `sandpilot`

Registration is first-user setup only. After any user exists, public account
creation is closed. Change or remove the seed user before giving others access.

## 10. Build The Workspace Image

```bash
pnpm workspace:image:build
docker image inspect sandpilot-workspace:local
```

The image includes common developer tooling, runs as `agent`, and does not mount the host Docker socket.

## 11. Build And Start

```bash
pnpm build
pnpm start
```

Default services:

- Web: `http://localhost:3000`
- API: `http://localhost:4000`
- Runner: `http://localhost:4001`

On a remote server, access these through SSH forwarding, VPN, or a hardened reverse proxy.

## 12. Smoke Test

In another shell:

```bash
pnpm smoke:local
```

Then log in and open:

```text
http://localhost:3000/system/diagnostics
```

Follow [Local smoke test](local-smoke-test.md) for workspace, terminal, preview, and Git checks.

For the first user journey, follow [First run](first-run.md).

Before relying on the server, review
[Alpha operations](operations.md) for backup, restore, cleanup, disk usage, and
private runner guidance.

## Running As A Service

`pnpm start` runs the web app, API, and runner together and stops all three if one
fails, so a process manager can restart them. An example systemd unit, saved as
`/etc/systemd/system/sandpilot.service`:

```ini
[Unit]
Description=Sandpilot
After=docker.service network-online.target
Requires=docker.service

[Service]
User=sandpilot
WorkingDirectory=/home/sandpilot/sandpilot
ExecStart=/usr/bin/env pnpm start
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

The user needs access to Docker, which is equivalent to root on the host.

## Running Behind A Domain

Sandpilot is alpha software. Prefer a VPN or SSH forwarding over a public address.
If you do use a domain, serve the dashboard and the API from two names under the
same parent domain, and set `COOKIE_DOMAIN` to that parent. Logging in does not work
otherwise.

```text
CORS_ORIGIN=https://app.example.com
NEXT_PUBLIC_API_URL=https://api.example.com
COOKIE_DOMAIN=example.com
```

Browsers then send the session cookie to every host under `COOKIE_DOMAIN`. If you do
not control all of them, use a dedicated parent such as `sandpilot.example.com`, with
`app.sandpilot.example.com` and `api.sandpilot.example.com`.

Run `pnpm build` again afterwards, because `NEXT_PUBLIC_API_URL` is compiled into
the dashboard. Then point a TLS reverse proxy with WebSocket support at the local
ports. With Caddy:

```text
app.example.com {
  reverse_proxy 127.0.0.1:3000
}

api.example.com {
  reverse_proxy 127.0.0.1:4000
}
```

With Nginx, allow request bodies of at least 8 MB, or saving large files fails.

Previews work under a path of the API at first. For live reload, give them a wildcard
domain as described in [Preview domains](preview.md#preview-domains).

Never proxy the runner port. Session cookies are marked `Secure` when
`NEXT_PUBLIC_API_URL` uses `https`. Behind a proxy, the login limiter sees one
client address for everyone, so it counts attempts per email address only. Add rate
limiting at the proxy.

Read [Security](security.md) and [Known limitations](known-limitations.md) first,
and keep an eye on Docker disk usage.
