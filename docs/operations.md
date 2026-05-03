# Alpha Operations

This guide covers the operator-owned state and cleanup routines for a
single-host Sandpilot alpha install. It is intentionally conservative: stop
Sandpilot before backups or destructive cleanup, keep the runner private, and
assume workspace data and provider auth files are sensitive.

## Operator-Owned State

Sandpilot alpha stores important state in four places:

- PostgreSQL data in the `sandpilot-postgres` Docker volume.
- Redis data in the `sandpilot-redis` Docker volume. Redis is currently light
  coordination state, but keep it with the install state unless you are doing a
  clean reset.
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
tar -czf backups/sandpilot-secrets-$(date +%Y%m%d-%H%M%S).tgz .sandpilot/secrets
chmod 600 backups/sandpilot-secrets-*.tgz
```

If `SANDPILOT_SECRETS_DIR` points somewhere else, replace `.sandpilot/secrets`
with that path.

Workspace volumes contain checked-out repositories, generated files, and any
agent-written state. For alpha installs, prefer pushing important repository
changes to Git remotes instead of treating Docker volumes as the only copy. If
you need a host-level backup, snapshot Docker's volume storage with your server
backup tool while Sandpilot is stopped.

## Restore

Restore onto a fresh checkout that uses the same Sandpilot version or a version
whose migrations you have tested.

1. Start Postgres and Redis:

```bash
docker compose -f infra/docker-compose.yml up -d postgres redis
```

2. Restore the database:

```bash
docker compose -f infra/docker-compose.yml exec -T postgres \
  psql -U sandpilot -d sandpilot \
  < backups/sandpilot.sql
```

3. Restore provider secrets:

```bash
mkdir -p .sandpilot
tar -xzf backups/sandpilot-secrets.tgz
chmod -R go-rwx .sandpilot/secrets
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
docker ps -a --filter "name=sandpilot-workspace-"
docker volume ls --filter "name=sandpilot"
docker image ls sandpilot-workspace
```

Remove stopped Sandpilot workspace containers only after confirming they are not
needed:

```bash
docker ps -a --filter "name=sandpilot-workspace-" --filter "status=exited"
```

Remove a specific container or volume by exact name only:

```bash
docker rm <container-name>
docker volume rm <volume-name>
```

Do not run broad Docker prune commands on a shared host unless you have reviewed
what they will delete:

```bash
docker system df
docker system prune --volumes --dry-run
```

Provider secret cleanup should normally happen through provider disconnect
actions. Manual deletion of `SANDPILOT_SECRETS_DIR` signs users out of provider
CLIs and can break active or resumable agent sessions.

## Deployment Guardrails

For alpha deployments beyond a local laptop:

- Put web/API behind TLS.
- Keep the runner bound to a private interface or localhost.
- Do not expose `RUNNER_PORT` through a public firewall or reverse proxy.
- Keep `RUNNER_HOST=127.0.0.1` for single-host installs.
- Set `RUNNER_HOST` to a private interface only when the API and runner run on
  separate trusted hosts.
- Keep `API_HOST=0.0.0.0` only when a firewall or reverse proxy controls public
  access to the API.
- Set `RUNNER_URL` to the private runner URL that only the API can reach.
- Set `NEXT_PUBLIC_API_URL` to the public API origin used by the browser.
- Set `CORS_ORIGIN` to the exact web origin.
- Use a long random `AUTH_SECRET`.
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

Preview domains need the same care. Local preview URLs are authenticated through
the API. Wildcard preview domains should sit behind an auth-aware edge before
they are exposed outside a trusted network.

## Routine Checks

Run these checks before publishing an alpha release or after server maintenance:

```bash
pnpm check:requirements
pnpm typecheck
pnpm lint
pnpm --filter @sandpilot/api test
pnpm --filter @sandpilot/runner test
pnpm --filter @sandpilot/web build
pnpm smoke:local
```

When Docker is available and the workspace image exists, run the workspace smoke
test too:

```bash
pnpm smoke:workspace
```

Open `/system/diagnostics` and confirm API, runner, database, Redis, Docker,
workspace image, and secrets directory readiness before relying on the install.
