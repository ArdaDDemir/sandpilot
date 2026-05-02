# Sandpilot

Sandpilot is a self-hosted agent cloud for coding agents like Codex, Claude Code, and OpenCode.

The goal is to let users install Sandpilot on their own Ubuntu server, log in through a web dashboard, connect provider auth, create isolated Docker workspaces, and run coding agents with terminal output, file inspection, diffs, preview ports, and Git workflows.

## Status

Sandpilot is in early alpha. This repository currently contains only the initial monorepo scaffold. Authentication, provider auth, agent sessions, Docker workspace execution, preview ports, and Git operations are not implemented yet.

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
