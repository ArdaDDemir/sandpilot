# Sandpilot

Sandpilot is a self-hosted agent cloud for coding agents such as Codex, Claude Code, and OpenCode.

It is designed for people who want to run coding agents on infrastructure they control: install Sandpilot on an Ubuntu server, log in through a web dashboard, connect provider auth, create Docker-backed workspaces, inspect files and diffs, expose preview ports, and push code through Git workflows.

## Third-Party Trademarks

Sandpilot is not affiliated with, endorsed by, or sponsored by OpenAI, Anthropic, GitHub, or any other provider. Codex, Claude, Claude Code, GitHub, and other names are trademarks of their respective owners. Sandpilot integrates with provider CLIs/accounts only when configured by the user.

## Current Status: Early Alpha

Sandpilot is usable for local development and dogfooding, but it is not production-ready. Expect sharp edges, missing controls, and breaking changes.

Current alpha capabilities include:

- Local email/password auth with HTTP-only cookie sessions.
- First-user setup only; public account creation closes after the initial user exists.
- Provider settings for Codex, Claude Code, OpenCode, and GitHub.
- Codex device-auth flow through the runner.
- Docker workspace image and workspace lifecycle management.
- Optional public Git repository clone on workspace creation.
- Browser terminal into workspace containers.
- Codex session infrastructure inside workspaces.
- File browser and basic text editor.
- Git status, diff, stage, unstage, commit, and push.
- Manual preview port exposure.
- Workspace Activity tab backed by audit events for workspace, file, Git,
  preview, and provider actions.
- Local diagnostics and smoke-test scripts.

## Features

- **Self-hosted control plane:** Next.js dashboard, Fastify API, and runner service.
- **Docker workspaces:** each workspace uses a Sandpilot Docker image, a Docker volume, and a non-root `agent` user.
- **Provider auth boundary:** provider auth is user-scoped and handled by the runner; token contents are not sent to the browser.
- **Developer workflow tools:** terminal, file explorer, diff viewer, Git actions, and previews.
- **Local-first setup:** Docker Compose for Postgres and Redis, pnpm workspaces, Prisma migrations, and typed packages.

## Screenshots

### Dashboard

![Sandpilot dashboard](docs/assets/screenshots/dashboard-desktop.png)

### Mobile Navigation

<p>
  <img src="docs/assets/screenshots/dashboard-mobile.png" alt="Sandpilot mobile dashboard" width="280">
  <img src="docs/assets/screenshots/mobile-menu.png" alt="Sandpilot mobile menu" width="280">
</p>

### Workspaces

![Sandpilot workspaces](docs/assets/screenshots/workspaces-desktop.png)

## Alpha Release Notes

The current package version is `0.1.0-alpha.4`. This release is intended for local development, self-hosted trials, and dogfooding on infrastructure you control.

Before publishing a GitHub release, review:

- [Alpha release checklist](docs/alpha-release.md)
- [Security notes](docs/security.md)
- [Alpha operations](docs/operations.md)
- [Known limitations](docs/known-limitations.md)
- [Changelog](CHANGELOG.md)

## Architecture Overview

Sandpilot is a pnpm TypeScript monorepo:

```text
apps/
  web/      Next.js dashboard
  api/      Fastify API and auth/session boundary
  runner/   Host operations service for Docker, provider auth, and exec streams

packages/
  shared/   Shared TypeScript API/RPC types
  db/       Prisma schema and database client
  config/   Shared config helpers

images/
  workspace/  Base developer workspace image

infra/
  docker-compose.yml for local Postgres and Redis
```

The browser talks to `apps/api`. The API verifies authentication and ownership, then calls `apps/runner` over HTTP/WebSocket RPC for host operations. Workspace containers never receive the host Docker socket.

More detail:

- [Architecture](docs/architecture.md)
- [Workspace containers](docs/workspaces.md)
- [Provider auth](docs/provider-auth.md)
- [Preview ports](docs/preview.md)
- [Security](docs/security.md)
- [Alpha operations](docs/operations.md)
- [Known limitations](docs/known-limitations.md)

## Requirements

For local development:

- Node.js LTS
- pnpm 9.x
- Docker Engine or Docker Desktop with Docker Compose v2
- Git
- A shell that can run `pnpm`, `docker`, and `git`

For the target alpha server:

- Ubuntu 22.04 or 24.04
- Docker Engine
- Node.js LTS
- pnpm
- Git

Check your local machine:

```bash
pnpm check:requirements
```

## Ubuntu Bootstrap

For a fresh Ubuntu 22.04 or 24.04 server, the fastest alpha path is the
installer script:

```bash
curl -fsSLO https://raw.githubusercontent.com/ArdaDDemir/sandpilot/main/scripts/install-ubuntu.sh
less install-ubuntu.sh
bash install-ubuntu.sh --install-dir "$HOME/sandpilot"
```

The script installs system dependencies, clones Sandpilot, creates a local-safe
`.env` with generated secrets, starts Postgres and Redis, runs migrations and
seed, builds the workspace image, and runs local verification.

It does not install or authenticate provider CLIs such as Codex; connect those
after the base install is healthy.

If Docker was just installed and your shell cannot access it yet, log out and
back in, then rerun the same command. The script leaves an existing `.env`
unchanged.

Detailed path: [Install on Ubuntu](docs/install-ubuntu.md).

## Local Quickstart

Install dependencies:

```bash
pnpm install
```

Create your local environment file:

```bash
cp .env.example .env
```

Start Postgres and Redis:

```bash
docker compose -f infra/docker-compose.yml up -d
```

The default local Postgres URL uses host port `15432` to avoid colliding with a local Postgres on `5432`.

Run migrations and seed the admin user:

```bash
pnpm db:migrate
pnpm db:seed
```

Build the workspace image:

```bash
pnpm workspace:image:build
```

Start the web app, API, and runner:

```bash
pnpm dev:safe
```

`pnpm dev:safe` runs a local preflight first. It checks `.env`, required
environment variables, port availability for `3000`, `API_PORT`, and
`RUNNER_PORT`, and warns about optional Docker/Codex CLI readiness.

Run only the preflight:

```bash
pnpm dev:preflight
```

If a stale local process is holding the runner port on Windows:

```powershell
Get-NetTCPConnection -LocalPort 4001 | Select-Object LocalAddress,LocalPort,State,OwningProcess
Get-Process -Id <PID>
Stop-Process -Id <PID> -Force
```

Or use the explicit cleanup helper:

```bash
pnpm dev:kill-ports -- --yes
```

Open:

- Web dashboard: `http://localhost:3000`
- API health: `http://localhost:4000/health`
- Runner health: `http://localhost:4001/health`
- Diagnostics: `http://localhost:3000/system/diagnostics`

## Account Setup And Seed Login

The public `/auth/register` endpoint is only for first-user setup. Once any user
exists in the database, registration returns `403` and new accounts must be
created through an operator-controlled database/seed workflow.

The seed script creates:

- Email: `admin@sandpilot.local`
- Password: `sandpilot`

The password is stored as a bcrypt hash, not plaintext. For shared or hosted
instances, set `SANDPILOT_SEED_EMAIL`, `SANDPILOT_SEED_NAME`, and
`SANDPILOT_SEED_PASSWORD` before running `pnpm db:seed`, or change the seeded
password immediately after setup.

## Workspace Smoke Test

After `pnpm dev:safe` is running, you can run a browser-free smoke test:

```bash
pnpm smoke:workspace
```

It logs in through the API, creates a Docker workspace, runs tool checks inside the container, creates a small Git repo, verifies Git status, and stops the workspace.

Manual workspace smoke test:

1. Log in at `http://localhost:3000/login`.
2. Open `Workspaces`.
3. Create a workspace with an empty repo URL.
4. Open the workspace detail page.
5. In the Terminal tab, run:

```bash
whoami
pwd
node --version
python3 --version
git --version
```

Expected:

```text
agent
/workspace
```

Full checklist: [Local smoke test](docs/local-smoke-test.md).

New user walkthrough: [First run](docs/first-run.md).

## Codex Auth Smoke Test

Codex auth requires the real Codex CLI and an external login flow.

1. Install the Codex CLI for the same host/user that runs the Sandpilot runner.
2. Confirm:

```bash
codex --version
```

On Windows, also verify the npm shim explicitly:

```powershell
where.exe codex
where.exe codex.cmd
codex.cmd --version
codex.cmd login status
```

If `codex.cmd login status` says you are already logged in, Sandpilot can import
that existing local login into its user-scoped secret directory when you click
`Connect`. If you are not logged in, run `codex.cmd login` first. Some Codex
CLI/account combinations may reject `codex.cmd login --device-auth` with
`403 Forbidden`; in that case, use the normal Codex CLI login flow and retry
Sandpilot Connect.

Test the runner directly:

```powershell
Invoke-RestMethod http://127.0.0.1:4001/health
```

3. Start Sandpilot with `pnpm dev:safe`.
4. Log in.
5. Open `Settings -> Providers`.
6. Click `Connect` on Codex.
7. If the host Codex CLI is already logged in, the provider should become
   `CONNECTED` immediately.
8. Otherwise, complete the external login flow.
9. Verify the Codex provider status becomes `CONNECTED`.

Tokens are never returned to the frontend. See [Provider auth](docs/provider-auth.md).

## GitHub Auth Smoke Test

GitHub uses a v0 personal access token flow.

1. Create a GitHub personal access token.
2. Open `Settings -> Providers`.
3. Click `Connect` on GitHub.
4. Paste the token and submit.
5. Verify the GitHub provider status becomes `CONNECTED`.

The token is verified with GitHub, stored encrypted, and never returned to the
frontend. OAuth and SSH key management are future work.

## Preview Smoke Test

1. Open a workspace terminal.
2. Start a server that listens on all interfaces:

```bash
python3 -m http.server 8000 --bind 0.0.0.0
```

3. Open the Preview tab.
4. Expose port `8000`.
5. Open the preview URL or iframe.

Local previews use authenticated API proxy URLs. Production-style preview domains are controlled by `PREVIEW_BASE_DOMAIN`. See [Preview ports](docs/preview.md).

## Security Notes

Sandpilot runs coding agents that can execute code. Treat it as sensitive infrastructure.

- Do not expose an alpha Sandpilot instance directly to the public internet without strong auth, TLS, firewalling, and network controls.
- Change `AUTH_SECRET` and any seeded admin password before giving others access.
- The runner talks to Docker on the host. The Docker socket is not mounted into workspace containers.
- Workspace containers are useful isolation, but they are not a complete security boundary.
- Provider auth files are sensitive secrets. Protect `SANDPILOT_SECRETS_DIR`.
- Preview URLs can expose dev servers and app data.
- Use Sandpilot alpha only on infrastructure you control.

Read [Security](docs/security.md) and [Known limitations](docs/known-limitations.md) before running Sandpilot beyond local development.

## Roadmap

The v0 roadmap is intentionally incremental:

1. Platform auth
2. Provider auth
3. Workspace runner
4. Codex session
5. Git diff and commit review
6. Preview ports
7. Hardening, packaging, and deployment docs

See [Roadmap](docs/roadmap.md).

## Contributing

Sandpilot is early, so small, focused changes are easiest to review.

Start with:

```bash
pnpm install
pnpm check:requirements
pnpm typecheck
pnpm lint
pnpm --filter @sandpilot/api test
pnpm --filter @sandpilot/runner test
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for development workflow, testing expectations, and issue guidance.

## License

Sandpilot is licensed under the GNU Affero General Public License v3.0 only (`AGPL-3.0-only`).

Copyright (c) 2026 Sandpilot contributors.

Sandpilot is intended for self-hosting. Contributions are accepted under the same `AGPL-3.0-only` license.
