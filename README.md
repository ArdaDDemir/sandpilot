# Sandpilot

Sandpilot is a self-hosted agent cloud for coding agents like Codex, Claude Code, and OpenCode.

The goal is to let users install Sandpilot on their own Ubuntu server, log in through a web dashboard, connect provider auth, create isolated Docker workspaces, and run coding agents with terminal output, file inspection, diffs, preview ports, and Git workflows.

## Status

Sandpilot is in early alpha. This repository currently contains the initial monorepo scaffold, local email/password authentication, provider settings, and a first Codex device-auth flow. Agent sessions, Docker workspace execution, preview ports, and Git operations are not implemented yet.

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

Useful checks:

```bash
pnpm typecheck
pnpm lint
pnpm build
```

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

The schema currently models users, provider accounts, encrypted provider credentials, workspaces, agent sessions, terminal events, and preview ports. It does not implement authentication or provider login flows yet.

## Authentication

Sandpilot v0 uses local email/password authentication.

- `POST /auth/register`
- `POST /auth/login`
- `POST /auth/logout`
- `GET /auth/me`

Passwords are hashed with bcrypt before storage. Browser sessions use an HTTP-only `sandpilot_session` cookie containing a signed JWT. Set `AUTH_SECRET` in `.env` to a long random value before using Sandpilot outside local development.

The dashboard at `/dashboard` is protected. Unauthenticated users are redirected to `/login`.

Provider auth is currently limited to Codex device auth. External OAuth flows and workspace agent sessions are not implemented yet.

## Provider Settings

The provider settings page lives at `/settings/providers`.

Current provider API routes:

- `GET /providers`
- `POST /providers/:provider/connect/start`
- `POST /providers/:provider/disconnect`

Supported providers are `CODEX`, `CLAUDE`, `OPENCODE`, and `GITHUB`. For Codex, connect starts `codex login --device-auth` in the runner and streams sanitized CLI output to the browser. Disconnect removes the local Codex auth files for the current Sandpilot user. Claude Code, OpenCode, and GitHub are still placeholder provider records that only move to `CONNECTING` or `DISCONNECTED`.

Codex auth files are stored by the runner under:

```text
${SANDPILOT_SECRETS_DIR}/users/<userId>/codex
```

The runner sets `CODEX_HOME` to that user-specific directory before spawning the Codex CLI. Tokens are not returned to the frontend and CLI output is sanitized before streaming.

## API And Runner

`apps/api` is the main backend and control plane. `apps/runner` is the host-operations service that will eventually own Docker, PTY, provider auth, and workspace execution.

The API talks to the runner over HTTP using `RUNNER_URL`.

Runner routes:

- `GET /health`
- `POST /rpc/codex/auth/start`
- `POST /rpc/codex/auth/status`
- `GET /rpc/codex/auth/events`
- `POST /rpc/codex/auth/disconnect`
- `POST /rpc/workspaces/create`
- `POST /rpc/workspaces/start-terminal`

API route:

- `GET /system/runner-health`

`/system/runner-health` is protected by Sandpilot auth and proxies runner health through the API. Codex auth is the only runner RPC that currently spawns a process. Workspace RPC routes remain typed stubs and do not start Docker or terminal sessions yet.
