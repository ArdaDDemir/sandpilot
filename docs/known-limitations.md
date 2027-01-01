# Known Limitations

Sandpilot is early alpha. This document is intentionally blunt so operators know what they are accepting.

## Not Production-Ready

Sandpilot is not ready for production multi-user or internet-facing deployments. APIs, database shape, runner behavior, and deployment assumptions may change quickly.

## No Team Or RBAC Model

Users own their own workspaces. There is no organization model, team membership, role-based access control, project sharing, or audit-oriented approval workflow.

## No Billing

There is no metering, billing, quota management, account suspension, or cost-control system.

## No Kubernetes

The alpha runner talks to Docker on a single host. There is no Kubernetes scheduler, pod isolation model, cluster management, or horizontal workspace orchestration.

## Basic Docker Isolation

Workspace containers run as a non-root `agent` user and do not receive the host Docker socket. This is helpful, but it is not a complete security boundary. Do not run workloads from untrusted users.

## Preview Auth Is Limited

Previews are proxied through the authenticated API under a path. `PREVIEW_BASE_DOMAIN` only changes the URLs that Sandpilot prints; the API does not serve those hostnames. Preview WebSockets, including hot reload, are not proxied, and apps that request assets from `/` may not load. A dev server inside a workspace may expose sensitive routes or debug data.

## Codex Auth Requires External Login

Codex device auth requires a real external login flow. Sandpilot does not bypass provider auth and does not store or display raw token contents.

## Windows Host Support May Vary

Linux servers are the target for alpha. Windows with Docker Desktop can work for local development, but path handling, Docker networking, file permissions, and shell behavior may differ.

## Limited Operational Tooling

Memory and CPU limits apply to all new workspaces and are off by default. There
are no disk quotas, little cleanup automation, and no production observability
stack. Alpha diagnostics report basic Docker disk usage
and Sandpilot workspace resource counts, but operators are still responsible for
monitoring Postgres, Docker volumes, workspace containers, workspace images,
preview usage, backups, restores, and provider secret directories.

## Audit Log Is Workspace-Scoped

Sandpilot now records workspace-scoped audit events for key provider,
workspace, file, Git, and preview actions and shows them in the workspace
Activity tab. The alpha does not yet provide organization-wide audit feeds,
retention controls, export tooling, approval workflows, or byte-level terminal
audit records.

## Provider Coverage Is Incomplete

Only Codex and GitHub personal access tokens work. Claude Code and OpenCode provider cards are placeholders until dedicated credential flows are added.

## Agent Transcripts Can Have Gaps

Agent output is stored while a browser shows the session. The runner keeps the last 200
output messages and delivers them on the next connection. Anything older that nobody
watched is not stored.

## Closed Terminals Keep Running Commands

Closing a terminal ends its shell if the shell is idle. If it still runs something, such
as a dev server, it stays until that ends or the workspace stops.

## GitHub Tokens Are Visible To The Workspace During Git Commands

While Sandpilot clones or pushes, the token is passed to Git inside the container. Other processes of the same workspace user can read it during that time. Use a fine-grained token limited to the repositories you need.

## Codex Credentials Are Readable In The Workspace

Codex needs its login inside the container, so any code in that workspace can read it. Do not run untrusted code in a workspace that has your Codex login mounted.
