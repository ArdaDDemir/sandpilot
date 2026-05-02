# Contributing

Thanks for helping with Sandpilot. The project is early alpha, so focused changes with clear tests are much easier to review than broad rewrites.

## Development Setup

```bash
pnpm install
cp .env.example .env
docker compose -f infra/docker-compose.yml up -d
pnpm db:migrate
pnpm db:seed
pnpm workspace:image:build
pnpm dev
```

Seed login:

- Email: `admin@sandpilot.local`
- Password: `sandpilot`

Run the local preflight checker:

```bash
pnpm check:requirements
```

## Before Opening A Pull Request

Run the checks that match your change:

```bash
pnpm typecheck
pnpm lint
pnpm --filter @sandpilot/api test
pnpm --filter @sandpilot/runner test
pnpm --filter @sandpilot/db db:validate
```

For workspace behavior, also run:

```bash
pnpm smoke:workspace
```

## Code Style

- Keep changes small and typed.
- Prefer existing patterns over new abstractions.
- Use argv arrays for runner commands; do not interpolate shell strings with user input.
- Keep auth, ownership, and path validation close to API boundaries.
- Do not print provider tokens or secret file contents.
- Avoid introducing dependencies unless they clearly reduce risk or complexity.

## Documentation

Update docs when behavior changes. Useful places:

- `README.md` for quickstart and release-facing summary.
- `docs/architecture.md` for system shape.
- `docs/security.md` for boundary or secret-handling changes.
- `docs/workspaces.md` for workspace behavior.
- `docs/provider-auth.md` for provider auth.
- `docs/preview.md` for preview behavior.

## Reporting Issues

Use the GitHub issue templates when available. Include:

- Sandpilot commit or branch.
- Host OS and Docker version.
- Relevant `.env` values with secrets removed.
- Steps to reproduce.
- Expected and actual behavior.

Do not paste provider tokens, `auth.json`, private keys, cookies, or database credentials into public issues.
