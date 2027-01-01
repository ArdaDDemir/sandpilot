# Provider Auth

Provider auth lets users connect external accounts. Codex and GitHub work today; Claude Code and OpenCode are placeholders.

## Codex Device Auth

Codex is the first real provider-auth flow. When a user clicks `Connect` for Codex:

- The API creates or updates that user's `ProviderAccount` and sets it to `CONNECTING`.
- The API asks the runner to start Codex auth for that user.
- The runner checks that `codex` is available on `PATH`.
- If the CLI is missing, the runner returns `CODEX_CLI_NOT_FOUND`.
- If the CLI is available and the runner host already has a local Codex login at
  the host user's `.codex/auth.json`, Sandpilot copies that file into the
  user-scoped Sandpilot secret directory and marks Codex `CONNECTED`.
- If no existing local login is available, the runner starts
  `codex login --device-auth`.
- The runner sets `CODEX_HOME` to a user-scoped secret directory before spawning
  the CLI.
- Safe CLI output is streamed to the browser over server-sent events.
- When the CLI exits successfully and an auth file exists, the API marks the provider `CONNECTED`.

Tokens are never sent to the frontend. Sandpilot only streams sanitized CLI output such as login URLs, device codes, and status messages. Output lines that look like tokens, bearer headers, secrets, API keys, or `auth.json` content are redacted before crossing the runner boundary.

Some Codex CLI/account combinations may reject `codex login --device-auth` with
`403 Forbidden`. If `codex login status` already says the host user is logged in,
clicking `Connect` in Sandpilot imports that existing local login instead of
requiring a second device-auth flow.

## Secret Storage

Local Codex auth files are stored under the configured secrets root:

```text
${SANDPILOT_SECRETS_DIR}/users/<sha256(userId)>/codex
```

`SANDPILOT_SECRETS_DIR` defaults to `.sandpilot/secrets`, relative to `apps/runner`. The user directory segment is a SHA-256 hash of the Sandpilot user id, so arbitrary user id text cannot escape the secrets root. Disconnecting Codex removes only that user's Codex directory.

## Workspace Access

When a workspace container is created, the runner mounts that user's Codex secret directory into the container as read-only:

```text
/home/agent/.sandpilot/provider-auth/codex
```

For compatibility, older local workspaces may still have the read-only mount at `/home/agent/.codex`. When a Codex agent session starts, the runner copies the mounted auth files into a user-owned writable session directory inside the container and points `CODEX_HOME` there:

```text
/home/agent/.sandpilot/codex-home/<agentSessionId>
```

This gives the Codex CLI access to auth files and a writable runtime directory without sending token contents through the API or frontend. Existing workspace containers created before any Codex mount existed cannot be updated in place by Docker; recreate those workspaces before starting Codex sessions.

Before starting Codex inside a workspace, the runner checks:

- the workspace container is running;
- the read-only mount source matches the current Sandpilot user's hashed Codex secret directory;
- `${SANDPILOT_SECRETS_DIR}/users/<sha256(userId)>/codex/auth.json` exists;
- `codex` is available inside the workspace container.

If any check fails, the API returns a typed error such as `WORKSPACE_NOT_RUNNING`, `CODEX_CREDENTIAL_MOUNT_MISSING`, `CODEX_CREDENTIALS_NOT_FOUND`, or `CODEX_CLI_NOT_FOUND`. Token file contents are never read, logged, returned, or stored in `TerminalEvent`; only sanitized Codex session output is recorded for chat history replay.

## Health Checks

`GET /health` on the runner includes:

- `codexCli.available`: whether `codex --version` can run.
- `secretsDir`: the normalized configured secrets directory.
- `version`: the runner package/runtime version when available.

The protected API route `GET /system/runner-health` proxies that runner health detail for logged-in users.

## Local Smoke Test

1. Install the Codex CLI.
2. Confirm `codex --version` works for the same shell/user that starts the runner.
3. Start Postgres:

```bash
docker compose -f infra/docker-compose.yml up -d --wait
```

4. Run migrations:

```bash
pnpm db:migrate:deploy
```

5. Start Sandpilot:

```bash
pnpm dev:safe
```

6. Register or log in through the web app.
7. Open `Providers`.
8. Click `Connect` on Codex.
9. If the host user is already logged in, Sandpilot should mark Codex
   `connected` immediately.
10. Otherwise, complete the external Codex device-auth flow.
11. Verify the Codex card becomes `connected`.

## GitHub

GitHub uses a personal access token. Sandpilot verifies the token with GitHub,
stores it encrypted in the database, and never returns it to the browser. It is
used when Sandpilot clones from or pushes to `https://github.com`, and is not sent
to other hosts.

Create a fine-grained token limited to the repositories you need, with `Contents`
set to read and write. Code running in the workspace can read the token while a
clone or push is in progress.

OAuth app/device flows and SSH key management are future work.

## Future Providers

Claude Code and OpenCode currently show provider cards only. Credential capture
and provider-specific auth flows are future work.
