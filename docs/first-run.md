# First Run

Use this after the Ubuntu installer or the manual local quickstart. The goal is
to check a full run, edit, review and preview cycle before connecting real provider accounts or
putting the server behind a domain.

## 1. Start Sandpilot

From the repository directory:

```bash
pnpm start
```

`pnpm start` runs the preflight first. If it stops, fix the reported item
before continuing. Common causes are occupied ports, a stopped Docker daemon, or
Postgres not running.

Open:

```text
http://localhost:3000
```

If Sandpilot is on a remote server, use SSH forwarding or a private network
while evaluating the alpha:

```bash
ssh -L 3000:localhost:3000 -L 4000:localhost:4000 user@server
```

## 2. Log In

Use the seed credentials printed by `scripts/install-ubuntu.sh`.

If you used the manual path and did not customize `.env`, the development seed
credentials are:

- Email: `admin@sandpilot.local`
- Password: `sandpilot`

For any shared or hosted instance, set a real `SANDPILOT_SEED_PASSWORD` before
running `pnpm db:seed`, or change the seeded password workflow before inviting
anyone else.

## 3. Check Diagnostics

Open:

```text
http://localhost:3000/system/diagnostics
```

The important alpha checks are:

- API service: OK
- Runner service: OK
- Database: OK
- Docker daemon: OK
- Workspace image: OK
- Secrets directory: OK

Codex CLI can be a warning until you are ready to connect a real Codex account.

## 4. Create A Blank Workspace

Open `Workspaces`, create a workspace, and leave the repository URL empty for
the first run.

The workspace should show `Running`. Open its detail page and use the
Terminal tab.

Run:

```bash
whoami
pwd
node --version
python3 --version
git --version
```

Expected basics:

```text
agent
/workspace
```

## 5. Run The Browser-Free Workspace Smoke

In a second shell, from the repository directory:

```bash
pnpm smoke:workspace
```

This logs in through the API, creates a Docker workspace, runs tool checks,
writes a README, verifies Git status, opens a preview, tries an agent session if the image
contains Claude Code, and stops the smoke workspace.

## 6. Try Files, Git, And Preview

In the workspace Terminal tab:

```bash
git init
git config user.email admin@sandpilot.local
git config user.name Admin
printf "hello from sandpilot\n" > smoke.txt
git add smoke.txt
git commit -m "initial smoke file"
printf "hello from sandpilot alpha\n" > smoke.txt
```

Open the Git tab. `smoke.txt` should appear as modified.

For preview:

```bash
python3 -m http.server 8000 --bind 0.0.0.0
```

Open the Preview tab and select `8000` in the list.

## 7. Before Real Use

Read these before putting meaningful work or provider auth into Sandpilot:

- [Security](security.md)
- [Known limitations](known-limitations.md)
- [Alpha operations](operations.md)
- [Provider auth](provider-auth.md)

Keep the runner on `127.0.0.1` for single-host installs. Do not expose the
runner port publicly.
