# Provider Auth

Provider auth will let users connect external coding-agent providers such as Codex auth, Claude Code, and OpenCode.

This scaffold does not implement provider authentication.

Future provider-auth design should:

- Keep provider credentials scoped to the owning Sandpilot user.
- Store only the secrets required to launch provider sessions.
- Avoid coupling the runner to provider-specific dashboard flows.
- Support revocation and rotation.
- Make it clear which workspace or session can access which provider credential.

Provider auth should be added after platform auth establishes user identity and session boundaries.
