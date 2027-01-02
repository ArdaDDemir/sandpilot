# Local Smoke Test

Use this checklist after a fresh clone or before a release.

## 1. Install Dependencies

```bash
pnpm install
```

## 2. Create Local Env

```bash
cp .env.example .env
```

Set `AUTH_SECRET` in `.env` to the output of `openssl rand -base64 48`. Sandpilot does not
start with the example value.

The default local Postgres URL uses host port `15432`:

```text
postgresql://sandpilot:sandpilot@127.0.0.1:15432/sandpilot?schema=public
```

## 3. Start Postgres

```bash
docker compose -f infra/docker-compose.yml up -d --wait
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

- Web: `WEB_PORT`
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

If `codex.cmd login status` reports an existing login, adding the first ChatGPT
login under **Accounts** should import that local login into Sandpilot's user-scoped secret directory. If it is
not logged in, run `codex.cmd login` first. If `codex.cmd login --device-auth`
returns `403 Forbidden`, use the normal Codex CLI login flow and add
the account again.

## 8. Create A Workspace

Open `Workspaces`, create a workspace, and leave the repo URL empty for the first smoke test.

The workspace should appear with status `Running`.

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

Open the Preview tab. `8000` appears in the list by itself. Select it.

The preview should load at `http://<id>.localhost:4000/`. The iframe or new-tab link should show the Python directory listing.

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

## 12. Start Two Agents

This needs an account under **Accounts**. In the Agent tab, start one session in the project
folder and another one with **Its own branch**. Both should work at the same time, and the
Git tab should show a **Folder** list with the new branch.

## GitHub Actions CI

CI runs typecheck, lint, all unit tests, the build, and Prisma validation on
Node.js 22, 24, and 26. A second job builds the workspace image, starts Sandpilot
with `pnpm start`, and runs `pnpm smoke:workspace` against real containers. CI does
not test Codex login or authenticated GitHub access, because both need real
accounts.

## Automated Local Check

Run:

```bash
pnpm smoke:local
```

This runs typecheck, lint, all unit tests, Prisma validation, and a Docker image existence check when Docker is available. If Docker is not available, the script prints a warning instead of failing the whole smoke check.

To run the core workspace flow without a browser:

```bash
pnpm smoke:workspace
```

This logs in as the seeded user, creates a Docker workspace, checks the tools inside
it, creates a small Git repository, verifies Git status, starts a small web server,
fetches it through an authenticated preview, and stops the workspace. If the image contains
Claude Code, it also starts it on a branch of its own, answers its first question and removes
the folder. The stopped workspace stays until you delete it in the dashboard.
