# Sandpilot

Sandpilot is a self-hosted agent cloud for coding agents like Codex, Claude Code, and OpenCode.

The goal is to let users install Sandpilot on their own Ubuntu server, log in through a web dashboard, connect provider auth, create isolated Docker workspaces, and run coding agents with terminal output, file inspection, diffs, preview ports, and Git workflows.

## Status

Sandpilot is in early alpha. This repository currently contains the initial monorepo scaffold, local email/password authentication, provider settings, runner RPC, a Codex device-auth flow, Docker workspace lifecycle management, repository cloning, web terminals, initial Codex agent sessions, a basic workspace file explorer/editor, Git status/diff review, and manual preview ports.

## Local Development

Install dependencies:

```bash
pnpm install
```

Copy the example environment file:

```bash
cp .env.example .env
```

Start Postgres and Redis:

```bash
docker compose -f infra/docker-compose.yml up -d
```

Postgres is published on host port `15432` to avoid colliding with a local Postgres install on `5432`.

Run database migrations and seed the local admin user:

```bash
pnpm db:migrate
pnpm db:seed
```

Start the web app, API, and runner:

```bash
pnpm dev
```

Default local services:

- Web dashboard: `http://localhost:3000`
- API health: `http://localhost:4000/health`
- Runner health: `http://localhost:4001/health`
- Login: `http://localhost:3000/login`
- Register: `http://localhost:3000/register`

Seeded local login:

- Email: `admin@sandpilot.local`
- Password: `sandpilot`

Useful checks:

```bash
pnpm typecheck
pnpm lint
pnpm build
pnpm smoke:local
pnpm smoke:workspace
```

`pnpm smoke:workspace` logs in through the API, creates a real Docker workspace,
runs non-interactive tool checks inside the container, writes and commits a
README, verifies Git status/diff plumbing, then stops the workspace. It does not
require a browser or Codex auth. Live preview process startup is still a manual
smoke-test step.

## Workspace Image

Sandpilot includes an initial Docker image for future coding-agent workspaces at `images/workspace/Dockerfile`.

Build it locally:

```bash
pnpm workspace:image:build
```

Smoke-test the built image:

```bash
docker run --rm sandpilot-workspace:local whoami
docker run --rm sandpilot-workspace:local node --version
docker run --rm sandpilot-workspace:local pnpm --version
docker run --rm sandpilot-workspace:local git --version
docker run --rm sandpilot-workspace:local python3 --version
docker run --rm sandpilot-workspace:local bash -lc "touch /workspace/smoke-test && test -w /workspace"
```

The container should run as `agent`. The workspace image does not mount the host Docker socket. It installs the Codex CLI from the pinned `@openai/codex@0.128.0` npm package by default, and does not install Claude Code yet. The package can be overridden with Docker build arg `CODEX_CLI_PACKAGE`. The runner uses `SANDPILOT_WORKSPACE_IMAGE` to choose which image to launch, defaulting to `sandpilot-workspace:local`. See `docs/workspaces.md` for details.

## Database

Prisma lives in `packages/db`.

Common commands:

```bash
pnpm db:generate
pnpm db:migrate
pnpm db:migrate:deploy
pnpm db:seed
```

The seed creates a test user:

- Email: `admin@sandpilot.local`
- Name: `Admin`
- Password: `sandpilot`

The seed stores the password as a bcrypt hash. The schema currently models users, provider accounts, encrypted provider credentials, workspaces, agent sessions, terminal events, and preview ports.

## Authentication

Sandpilot v0 uses local email/password authentication.

- `POST /auth/register`
- `POST /auth/login`
- `POST /auth/logout`
- `GET /auth/me`

Passwords are hashed with bcrypt before storage. Browser sessions use an HTTP-only `sandpilot_session` cookie containing a signed JWT. Set `AUTH_SECRET` in `.env` to a long random value before using Sandpilot outside local development.

The dashboard at `/dashboard` is protected. Unauthenticated users are redirected to `/login`.

Codex device auth is implemented through the runner. Claude Code, OpenCode, GitHub credential capture, and external OAuth flows are not implemented yet.

## Diagnostics

The protected diagnostics page lives at `/system/diagnostics`. It checks the API, runner, database, Redis, Docker daemon, workspace image, Codex CLI, secrets directory, and preview configuration.

The workspace Agent tab also checks workspace-specific Codex readiness: whether the workspace is running, whether `codex` exists inside the workspace image, whether the current user's read-only Codex credential mount is present, and whether local Codex auth files exist.

Common fixes shown by the page:

- Docker daemon unavailable: start Docker Desktop or the Docker daemon.
- Workspace image missing: run `pnpm workspace:image:build`.
- Codex CLI missing: install Codex CLI and make sure `codex --version` works in the runner shell.
- Runner unreachable: start `pnpm dev` and verify `RUNNER_URL`.
- Database unavailable: start Postgres and run `pnpm db:migrate`.

For the full manual flow, see `docs/local-smoke-test.md`.

## Provider Settings

The provider settings page lives at `/settings/providers`.

Current provider API routes:

- `GET /providers`
- `POST /providers/:provider/connect/start`
- `POST /providers/:provider/disconnect`

Supported providers are `CODEX`, `CLAUDE`, `OPENCODE`, and `GITHUB`. Codex connect starts `codex login --device-auth` in the runner, with `CODEX_HOME` scoped to the current Sandpilot user. Disconnect moves the provider to `DISCONNECTED`, removes any stored credential row, and removes that user's local Codex secret directory. Other providers only track connection state for now.

If the runner cannot find the Codex CLI on `PATH`, Codex connect returns `CODEX_CLI_NOT_FOUND` and the web UI shows: `Codex CLI is not installed or not available to the runner.`

### Codex Smoke Test

1. Install the Codex CLI and make sure `codex --version` works for the same shell/user that runs `apps/runner`.
2. Start Postgres and Redis: `docker compose -f infra/docker-compose.yml up -d`.
3. Run migrations: `pnpm db:migrate`.
4. Start web, API, and runner: `pnpm dev`.
5. Register or log in to Sandpilot.
6. Open `Settings -> Providers`.
7. Click `Connect` on Codex.
8. Complete the external device-auth flow shown by the Codex CLI output.
9. Verify the Codex provider status becomes `CONNECTED`.

## API And Runner

`apps/api` is the main backend and control plane. `apps/runner` is the host-operations service that will eventually own Docker, PTY, provider auth, and workspace execution.

The API talks to the runner over HTTP using `RUNNER_URL`.

Runner routes:

- `GET /health`
- `GET /rpc/diagnostics`
- `POST /rpc/codex/auth/start`
- `POST /rpc/codex/auth/status`
- `GET /rpc/codex/auth/events`
- `POST /rpc/codex/auth/disconnect`
- `POST /rpc/workspaces/create`
- `POST /rpc/workspaces/start`
- `POST /rpc/workspaces/stop`
- `POST /rpc/workspaces/inspect`
- `POST /rpc/workspaces/start-terminal`
- `POST /rpc/agent-sessions/codex/start`
- `POST /rpc/agent-sessions/codex/diagnostics`
- `POST /rpc/agent-sessions/stop`
- `WS /rpc/agent-sessions/stream`
- `POST /rpc/workspaces/files/list`
- `POST /rpc/workspaces/files/read`
- `POST /rpc/workspaces/files/write`
- `POST /rpc/workspaces/git/status`
- `POST /rpc/workspaces/git/diff`
- `POST /rpc/workspaces/git/stage`
- `POST /rpc/workspaces/git/unstage`
- `POST /rpc/workspaces/git/commit`
- `POST /rpc/workspaces/git/push`
- `POST /rpc/workspaces/preview/verify`
- `POST /rpc/workspaces/preview/proxy`
- `POST /rpc/workspaces/exec`

API routes:

- `GET /system/runner-health`
- `GET /system/diagnostics`
- `GET /workspaces`
- `POST /workspaces`
- `GET /workspaces/:id`
- `POST /workspaces/:id/start`
- `POST /workspaces/:id/stop`
- `WS /workspaces/:id/terminal`
- `POST /workspaces/:id/agent-sessions`
- `GET /workspaces/:id/agent-sessions/codex/diagnostics`
- `POST /workspaces/:id/agent-sessions/:sessionId/stop`
- `WS /workspaces/:id/agent-sessions/:sessionId/stream`
- `GET /workspaces/:id/files?path=`
- `GET /workspaces/:id/files/read?path=`
- `PUT /workspaces/:id/files/write`
- `GET /workspaces/:id/git/status`
- `GET /workspaces/:id/git/diff?path=`
- `POST /workspaces/:id/git/stage`
- `POST /workspaces/:id/git/unstage`
- `POST /workspaces/:id/git/commit`
- `POST /workspaces/:id/git/push`
- `POST /workspaces/:id/exec`
- `POST /workspaces/:id/preview-ports`
- `GET /workspaces/:id/preview-ports`
- `DELETE /workspaces/:id/preview-ports/:previewPortId`
- `GET /previews/:previewPortId/*`

`GET /health` on the runner includes whether the Codex CLI is available, the configured secrets directory, and the runner version. `/system/runner-health` is protected by Sandpilot auth and proxies that health response through the API. Workspace lifecycle RPC routes create Docker volumes and containers from the workspace image, then start, stop, and inspect those containers. If a workspace is created with a valid HTTP(S) or Git SSH repo URL, the runner clones it into `/workspace` and stores the detected default branch. Workspace detail pages include an authenticated xterm.js terminal that proxies through the API into a runner-managed `/bin/bash` exec session inside the container. The Agent tab can start one Codex session per workspace, proxy live output over WebSocket, and send user input back to the Codex process. The Files tab can list directories, read text files up to 1 MB, and save edits back into `/workspace`.

The Git tab shows changed files from `git status --porcelain=v1`, renders unified diffs, and can stage, unstage, commit, and push. Git commands run inside the workspace container as `agent`, in `/workspace`, with argv arrays rather than shell strings. Commit requires Git identity to be configured inside the workspace:

```bash
git config user.email agent@sandpilot.local
git config user.name Agent
```

Push uses `origin` and the current branch by default. Remote credentials must already be configured inside the workspace.

The Preview tab lets a user manually expose a server already running inside the workspace, such as `pnpm dev --host 0.0.0.0` on port `3000`. Local previews use authenticated API URLs like `http://localhost:4000/previews/<previewPortId>/`. Set `PREVIEW_BASE_DOMAIN` for production-style preview hostnames. See `docs/preview.md`.

Codex credentials are mounted read-only into newly created workspace containers at `/home/agent/.codex`. Existing containers created before Codex credential mounts were added must be recreated before starting Codex sessions.
