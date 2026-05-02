# Security

Sandpilot is intended to run untrusted coding-agent workloads in isolated Docker workspaces. This scaffold does not implement that isolation yet.

Initial security goals:

- Keep platform authentication separate from provider authentication.
- Treat provider tokens as sensitive secrets.
- Run agent workspaces with least privilege.
- Avoid mounting host secrets into workspaces by default.
- Gate preview ports and workspace file access through explicit platform permissions.
- Preserve auditability for workspace lifecycle events and Git actions.

Security-sensitive features are intentionally deferred until the platform auth, provider auth, and runner phases have clear boundaries.
