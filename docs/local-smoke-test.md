# Local Smoke Test

Use this checklist after a fresh clone or before adding new product features.

## 1. Install Dependencies

```bash
pnpm install
```

## 2. Create Local Env

```bash
cp .env.example .env
```

The default local Postgres URL uses host port `15432`:

```text
postgresql://sandpilot:sandpilot@127.0.0.1:15432/sandpilot?schema=public
```

## 3. Start Postgres And Redis

```bash
docker compose -f infra/docker-compose.yml up -d
```

## 4. Run Migrations And Seed

```bash
pnpm db:migrate
pnpm db:seed
```

The seed user is:

- Email: `admin@sandpilot.local`
- Password: `sandpilot`

## 5. Build The Workspace Image

```bash
pnpm workspace:image:build
```

## 6. Start Sandpilot

```bash
pnpm dev:safe
```

`pnpm dev:safe` runs `pnpm dev:preflight` first. The preflight blocks startup
when any of these ports are already occupied:

- Web: `3000`
- API: `API_PORT`
- Runner: `RUNNER_PORT`

On Windows, if port `4001` is occupied, inspect and stop the stale process:

```powershell
Get-NetTCPConnection -LocalPort 4001 | Select-Object LocalAddress,LocalPort,State,OwningProcess
Get-Process -Id <PID>
Stop-Process -Id <PID> -Force
```

You can also run the explicit helper:

```bash
pnpm dev:kill-ports -- --yes
```

Open `http://localhost:3000/login` and log in with the seeded admin user.

## 7. Check Diagnostics

Open `http://localhost:3000/system/diagnostics`.

The page should report:

- API service: OK
- Runner service: OK
- Database: OK
- Redis: OK
- Docker daemon: OK
- Workspace image: OK
- Secrets directory: OK

Codex CLI may show a warning if it is not installed on the runner host.

Test the runner directly:

```powershell
Invoke-RestMethod http://127.0.0.1:4001/health
```

On Windows, test Codex CLI resolution with:

```powershell
where.exe codex
where.exe codex.cmd
codex.cmd --version
codex.cmd login status
```

If `codex.cmd login status` reports an existing login, Sandpilot Connect should
import that local login into Sandpilot's user-scoped secret directory. If it is
not logged in, run `codex.cmd login` first. If `codex.cmd login --device-auth`
returns `403 Forbidden`, use the normal Codex CLI login flow and retry
Sandpilot Connect.

## 8. Create A Workspace

Open `Workspaces`, create a workspace, and leave the repo URL empty for the first smoke test.

The workspace should appear with status `RUNNING`.

## 9. Open Terminal

Open the workspace detail page, then the Terminal tab.

Run:

```bash
whoami
pwd
```

Expected output:

```text
agent
/workspace
```

## 10. Expose A Python Preview

In the terminal, run:

```bash
python3 -m http.server 8000 --bind 0.0.0.0
```

Open the Preview tab and expose port `8000`.

The preview URL should load through the Sandpilot API. The iframe or new-tab link should show the Python directory listing.

## 11. Test Git Diff

In the terminal, run:

```bash
git init
git config user.email admin@sandpilot.local
git config user.name Admin
printf "hello\n" > smoke.txt
git add smoke.txt
git commit -m "initial smoke file"
printf "hello from sandpilot\n" > smoke.txt
```

Open the Git tab. `smoke.txt` should appear as changed, and the diff viewer should show the edited line.

## GitHub Actions CI

The default GitHub Actions workflow runs static and unit checks only:

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm --filter @sandpilot/api test
pnpm --filter @sandpilot/runner test
pnpm --filter @sandpilot/web build
pnpm --filter @sandpilot/db exec prisma validate --schema=./prisma/schema.prisma
```

CI does not require Docker, Postgres, Redis, Codex auth, or provider credentials. Docker workspace integration checks are still manual/local for the alpha because they create real containers and volumes.

## Automated Local Check

Run:

```bash
pnpm smoke:local
```

This runs typecheck, lint, API tests, runner tests, script tests, Prisma validation, and a Docker image existence check when Docker is available. If Docker is not available, the script prints a warning instead of failing the whole smoke check.

To run the core workspace flow without a browser:

```bash
pnpm smoke:workspace
```

This logs in as the seeded user, creates a Docker workspace, runs `whoami`,
`pwd`, `python3 --version`, `node --version`, and `git --version` inside the
container, creates a small Git repo, verifies `README.md` appears modified in
the Git status API, and stops the workspace. It skips starting the long-running
preview server; use step 10 above for the manual preview check.
