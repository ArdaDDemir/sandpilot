# Provider Auth

Provider auth lets users connect external coding-agent providers such as Codex auth, Claude Code, and OpenCode.

The first implemented provider flow is Codex device auth. It is intentionally narrow: it connects a Sandpilot user to local Codex CLI auth files, but it does not start Codex workspace sessions yet.

## Codex Device Auth

When a user connects Codex from `/settings/providers`:

- The API marks that user's Codex `ProviderAccount` as `CONNECTING`.
- The API asks the runner to start Codex auth for the authenticated user.
- The runner creates a user-specific secret directory under `${SANDPILOT_SECRETS_DIR}/users/<userId>/codex`.
- The runner spawns `codex login --device-auth` with `CODEX_HOME` set to that directory.
- The runner streams sanitized stdout and stderr lines to the API over SSE.
- The API relays sanitized events to the browser and updates provider status to `CONNECTED` or `ERROR`.

Disconnect removes the user's local Codex secret directory and moves the provider account back to `DISCONNECTED`.

## Security Rules

- Never print or return `auth.json` contents.
- Never return tokens to the frontend.
- Never store raw token text in `TerminalEvent`.
- Keep auth files scoped to the owning Sandpilot user.
- Sanitize CLI output before it crosses the runner boundary.

Future provider-auth design should:

- Keep provider credentials scoped to the owning Sandpilot user.
- Store only the secrets required to launch provider sessions.
- Avoid coupling the runner to provider-specific dashboard flows.
- Support revocation and rotation.
- Make it clear which workspace or session can access which provider credential.

Claude Code, OpenCode, GitHub, and workspace session launch flows remain future work.
