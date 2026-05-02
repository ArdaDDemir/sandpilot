# Security

Sandpilot is intended to run untrusted coding-agent workloads in isolated Docker workspaces. This scaffold does not implement that isolation yet.

Codex device auth now runs in the runner using a per-user `CODEX_HOME` under `${SANDPILOT_SECRETS_DIR}/users/<userId>/codex`. The runner streams only sanitized CLI output to the browser and removes that directory on Codex disconnect.

Initial security goals:

- Keep platform authentication separate from provider authentication.
- Treat provider tokens as sensitive secrets.
- Never return provider token text to the frontend.
- Run agent workspaces with least privilege.
- Avoid mounting host secrets into workspaces by default.
- Gate preview ports and workspace file access through explicit platform permissions.
- Preserve auditability for workspace lifecycle events and Git actions.

Security-sensitive features are intentionally deferred until the platform auth, provider auth, and runner phases have clear boundaries.
