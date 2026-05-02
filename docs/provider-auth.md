# Provider Auth

Provider auth will let users connect external coding-agent providers such as Codex, Claude Code, OpenCode, and GitHub.

This slice only implements provider settings state management. It does not run Codex auth, store real provider credentials, start OAuth, or launch workspace sessions.

Current behavior:

- `GET /providers` returns all supported providers for the authenticated user.
- `POST /providers/:provider/connect/start` creates or updates the user's provider account and sets it to `CONNECTING`.
- `POST /providers/:provider/disconnect` sets the user's provider account to `DISCONNECTED` and deletes any credential row for that account.

Planned auth modes:

- Codex: device auth.
- Claude Code: API key.
- OpenCode: API key.
- GitHub: SSH key.

Future provider-auth design should:

- Keep provider credentials scoped to the owning Sandpilot user.
- Store only the secrets required to launch provider sessions.
- Avoid coupling the runner to provider-specific dashboard flows.
- Support revocation and rotation.
- Make it clear which workspace or session can access which provider credential.
