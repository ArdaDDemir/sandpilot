# Provider Auth

Provider auth lets users connect external coding-agent providers such as Codex, Claude Code, OpenCode, and GitHub.

## Codex Device Auth

Codex is the first real provider-auth flow. When a user clicks `Connect` for Codex:

- The API creates or updates that user's `ProviderAccount` and sets it to `CONNECTING`.
- The API asks the runner to start Codex auth for that user.
- The runner checks that `codex` is available on `PATH`.
- If the CLI is missing, the runner returns `CODEX_CLI_NOT_FOUND`.
- If the CLI is available, the runner starts `codex login --device-auth`.
- The runner sets `CODEX_HOME` to a user-scoped secret directory before spawning the CLI.
- Safe CLI output is streamed to the browser over server-sent events.
- When the CLI exits successfully and an auth file exists, the API marks the provider `CONNECTED`.

Tokens are never sent to the frontend. Sandpilot only streams sanitized CLI output such as login URLs, device codes, and status messages. Output lines that look like tokens, bearer headers, secrets, API keys, or `auth.json` content are redacted before crossing the runner boundary.

## Secret Storage

Local Codex auth files are stored under the configured secrets root:

```text
${SANDPILOT_SECRETS_DIR}/users/<sha256(userId)>/codex
```

`SANDPILOT_SECRETS_DIR` defaults to `.sandpilot/secrets`. The user directory segment is a SHA-256 hash of the Sandpilot user id, so arbitrary user id text cannot escape the secrets root. Disconnecting Codex removes only that user's Codex directory.

## Workspace Access

When a workspace container is created, the runner mounts that user's Codex secret directory into the container as read-only:

```text
/home/agent/.codex
```

Codex agent sessions run with `CODEX_HOME` pointed at that container path. This gives the Codex CLI access to its auth files without sending token contents through the API or frontend. Existing workspace containers created before this mount existed cannot be updated in place by Docker; recreate those workspaces before starting Codex sessions.

Before starting Codex inside a workspace, the runner checks:

- the workspace container is running;
- the read-only mount source matches the current Sandpilot user's hashed Codex secret directory;
- `${SANDPILOT_SECRETS_DIR}/users/<sha256(userId)>/codex/auth.json` exists;
- `codex` is available inside the workspace container.

If any check fails, the API returns a typed error such as `WORKSPACE_NOT_RUNNING`, `CODEX_CREDENTIAL_MOUNT_MISSING`, `CODEX_CREDENTIALS_NOT_FOUND`, or `CODEX_CLI_NOT_FOUND`. Token file contents are never read, logged, returned, or stored in `TerminalEvent`.

## Health Checks

`GET /health` on the runner includes:

- `codexCli.available`: whether `codex --version` can run.
- `secretsDir`: the normalized configured secrets directory.
- `version`: the runner package/runtime version when available.

The protected API route `GET /system/runner-health` proxies that runner health detail for logged-in users.

## Local Smoke Test

1. Install the Codex CLI.
2. Confirm `codex --version` works for the same shell/user that starts the runner.
3. Start Postgres and Redis:

```bash
docker compose -f infra/docker-compose.yml up -d
```

4. Run migrations:

```bash
pnpm db:migrate
```

5. Start Sandpilot:

```bash
pnpm dev
```

6. Register or log in through the web app.
7. Open `Settings -> Providers`.
8. Click `Connect` on Codex.
9. Complete the external Codex device-auth flow.
10. Verify the Codex card becomes `connected`.

## Future Providers

Claude Code, OpenCode, and GitHub currently track provider state only. Credential capture and OAuth-style flows are future work.
