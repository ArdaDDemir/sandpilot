# Alpha Operations

This guide covers the operator-owned state and cleanup routines for a
single-host Sandpilot alpha install. It is intentionally conservative: stop
Sandpilot before backups or destructive cleanup, keep the runner private, and
assume workspace data and provider auth files are sensitive.

## Operator-Owned State

Sandpilot alpha stores important state in three places:

- PostgreSQL data in the `sandpilot-postgres` Docker volume.
- Workspace Docker volumes created by the runner for user workspaces.
- Provider auth files under `SANDPILOT_SECRETS_DIR`.

The workspace image, `sandpilot-workspace:local`, is rebuildable from the
repository. It does not need to be backed up if the source tree and Dockerfile
are available.

## Backup

Stop the web, API, and runner processes before taking a filesystem backup. Keep
PostgreSQL running for `pg_dump`; stop it only for a raw Docker-volume snapshot.

For a logical PostgreSQL backup from the local Compose database:

```bash
mkdir -p backups
docker compose -f infra/docker-compose.yml exec -T postgres \
  pg_dump -U sandpilot -d sandpilot \
  > backups/sandpilot-$(date +%Y%m%d-%H%M%S).sql
```

Back up provider secrets separately and restrict the archive permissions:

```bash
mkdir -p backups
tar -czf backups/sandpilot-secrets-$(date +%Y%m%d-%H%M%S).tgz apps/runner/.sandpilot/secrets
chmod 600 backups/sandpilot-secrets-*.tgz
```

A relative `SANDPILOT_SECRETS_DIR` starts at `apps/runner`. If yours is not the
default, replace `apps/runner/.sandpilot/secrets` with its location.

Workspace volumes contain checked-out repositories, generated files, and any
agent-written state. For alpha installs, prefer pushing important repository
changes to Git remotes instead of treating Docker volumes as the only copy. If
you need a host-level backup, snapshot Docker's volume storage with your server
backup tool while Sandpilot is stopped.

## Restore

Restore onto a fresh checkout that uses the same Sandpilot version or a version
whose migrations you have tested.

1. Start Postgres:

```bash
docker compose -f infra/docker-compose.yml up -d --wait postgres
```

2. Restore the database:

```bash
docker compose -f infra/docker-compose.yml exec -T postgres \
  psql -U sandpilot -d sandpilot \
  < backups/sandpilot.sql
```

3. Restore provider secrets:

```bash
tar -xzf backups/sandpilot-secrets.tgz
chmod -R go-rwx apps/runner/.sandpilot/secrets
```

4. Rebuild the workspace image and run diagnostics:

```bash
pnpm workspace:image:build
pnpm dev:preflight
```

5. Start Sandpilot and open `/system/diagnostics`.

If workspace Docker volumes were not restored, old workspace database rows may
point at missing containers or volumes. In alpha, create a fresh workspace and
push or copy any needed repository state through Git.

## Cleanup

Use the dashboard delete action for normal workspace cleanup. It asks the runner
to remove the Sandpilot-owned container and volume for that workspace.

Before manual cleanup, inspect state:

```bash
docker ps -a --filter "name=sandpilot_ws_"
docker volume ls --filter "name=sandpilot_vol_"
docker image ls sandpilot-workspace
```

Remove stopped Sandpilot workspace containers only after confirming they are not
needed:

```bash
docker ps -a --filter "name=sandpilot_ws_" --filter "status=exited"
```

Remove a specific container or volume by exact name only:

```bash
docker rm <container-name>
docker volume rm <volume-name>
```

Check disk usage with `docker system df`. Avoid `docker system prune` on a Sandpilot
host: it removes every stopped container, including stopped workspaces, and has no
dry run.

To delete a login or a key, remove the account under **Accounts**. Manual deletion of `SANDPILOT_SECRETS_DIR` signs users out of provider
CLIs and can break active or resumable agent sessions.

## Undo The Logout Migration

Version alpha.12 adds a table with the logins that ended. alpha.11 ignores it, so it also runs
with the newer database: check out alpha.11, run `pnpm install` and `pnpm build`, and start it.
There, a copy of a cookie works again until it expires, also after a logout.

Workspaces that were created with their own list of hosts stay limited, but alpha.11 does not
know the list. It uses `SANDPILOT_WORKSPACE_ALLOWED_HOSTS`, and **lets them reach every public
host when that is empty**. Set it before you go back.

To remove the table as well, stop Sandpilot, back up the database, and run this SQL:

```sql
BEGIN;
DROP TABLE "EndedSession";
DELETE FROM "_prisma_migrations"
  WHERE migration_name = '20270104120000_add_ended_session';
COMMIT;
```

## Undo The Session Migration

Version alpha.11 adds two columns to the database, for the name and the issue of a session.
Both can be empty, so alpha.10 also runs with the newer database: check out alpha.10, run
`pnpm install` and `pnpm build`, and start it. It runs every session in the project folder,
also those that had a branch of their own. The folders and branches stay in the workspaces.

To remove the columns as well, stop Sandpilot, back up the database, and run this SQL. It
deletes the names of the sessions and nothing else.

```sql
BEGIN;
ALTER TABLE "AgentSession" DROP COLUMN "title", DROP COLUMN "issueNumber";
DELETE FROM "_prisma_migrations"
  WHERE migration_name = '20270103120000_add_agent_session_title_and_issue';
COMMIT;
```

## Undo The Accounts Migration

Version alpha.8 allows one account for each provider and does not run with the database of a
later version. The best way back is the backup from before the update. Without one, stop
Sandpilot, back up the database, and run the SQL below. It keeps the oldest account of each
provider and **deletes the others with their keys**. Remove accounts that you do not need in
the dashboard first, and keep an API key for Claude Code, because alpha.8 does not know
subscription accounts or Codex API keys.

Afterwards connect Codex again in alpha.8. Workspaces that the later version created cannot
run Codex there, because alpha.8 mounts the login when it creates a workspace.

```sql
BEGIN;
-- Only one account per user and provider fits the old schema. Keep the oldest.
DELETE FROM "ProviderAccount" a USING "ProviderAccount" b
  WHERE a."userId" = b."userId" AND a."provider" = b."provider"
    AND (a."createdAt", a."id") > (b."createdAt", b."id");
ALTER TABLE "AgentSession" DROP COLUMN "providerAccountId";
ALTER TABLE "ProviderAccount" DROP COLUMN "label";
CREATE UNIQUE INDEX "ProviderAccount_userId_provider_key" ON "ProviderAccount"("userId", "provider");
DELETE FROM "_prisma_migrations" WHERE migration_name = '20270102120000_allow_several_provider_accounts';
COMMIT;
```

Then check out alpha.8, run `pnpm install` and `pnpm build`, and start it.

## Deployment Guardrails

For alpha deployments beyond a local laptop:

- Put web/API behind TLS.
- Keep the runner bound to a private interface or localhost.
- Do not expose `RUNNER_PORT` through a public firewall or reverse proxy.
- Keep `RUNNER_HOST=127.0.0.1` for single-host installs.
- Set `RUNNER_HOST` to a private interface only when the API and runner run on
  separate trusted hosts.
- Keep `API_HOST=127.0.0.1` when the reverse proxy runs on the same host.
- Set `RUNNER_URL` to the private runner URL that only the API can reach.
- Set `NEXT_PUBLIC_API_URL` to the public API origin used by the browser.
- Set `CORS_ORIGIN` to the exact web origin.
- Set `COOKIE_DOMAIN` when the dashboard and the API use different hostnames.
- Use a long random `AUTH_SECRET`. Changing it later logs everyone out and makes
  stored GitHub tokens and API keys unreadable, so enter them again afterwards.
  Browsers with notifications have to open the Agent tab once.
- Set `SANDPILOT_WORKSPACE_MEMORY_MB` and `SANDPILOT_WORKSPACE_CPUS` to stop one
  workspace from using the whole host. They apply to workspaces created later.
- Set `SANDPILOT_WORKSPACE_ALLOWED_HOSTS` to limit which hosts new workspaces reach. See
  [Keys and workspace network](workspace-network.md#limit-the-network).
- Set `SANDPILOT_SEED_EMAIL` and `SANDPILOT_SEED_PASSWORD` before seeding.
- Restrict `SANDPILOT_SECRETS_DIR` permissions to the service user.
- Monitor disk usage for Docker volumes, images, and database backups.

On a single host, a simple safe shape is:

```text
Public internet
  -> TLS reverse proxy
      -> web/API
          -> localhost/private runner
              -> Docker daemon
```

Previews are authenticated through the API. Live reload needs a wildcard domain; see
[Preview domains](preview.md#preview-domains).

## Routine Checks

Run these checks before publishing an alpha release or after server maintenance:

```bash
pnpm check:requirements
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm smoke:local
```

When Docker is available and the workspace image exists, run the workspace smoke
test too:

```bash
pnpm smoke:workspace
```

Open `/system/diagnostics` and confirm API, runner, database, Docker,
workspace image, secrets directory readiness, Docker disk usage, and
Sandpilot-owned workspace container/volume counts before relying on the install.
Warnings about Docker usage or workspace resources are not hard failures, but
they are a prompt to review `docker system df`, stopped workspace containers,
and old workspace volumes before the host runs out of disk.
