# Security Policy

Sandpilot is early alpha software for running coding agents that can execute code inside Docker workspaces. Do not expose Sandpilot publicly without hardening the deployment, placing it behind TLS and trusted network controls, and using strong authentication/session secrets.

## Reporting Security Issues

Before broad public release, this repository should publish a private security contact or enable GitHub Security Advisories.

If no private contact is listed, open a minimal public issue asking for a private reporting path. Do not include exploit details, provider tokens, `auth.json` contents, private keys, cookies, or database credentials in a public issue.

## Sensitive Provider Credentials

Provider credentials are sensitive. Codex auth files and other provider secrets must be treated like tokens or private keys. Sandpilot should never print raw token contents, return them to the frontend, or store them in terminal events.

## Alpha Warning

Workspace containers are not a complete security boundary. The runner uses Docker on the host, and workspace users/agents can execute code inside their containers. Use Sandpilot alpha only on infrastructure you control.

For more detail, see [docs/security.md](docs/security.md) and [docs/known-limitations.md](docs/known-limitations.md).
