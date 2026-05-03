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

Local previews are proxied through the authenticated API. Production preview domains require extra reverse-proxy and auth design. A dev server inside a workspace may expose sensitive routes or debug data.

## Codex Auth Requires External Login

Codex device auth requires a real external login flow. Sandpilot does not bypass provider auth and does not store or display raw token contents.

## Windows Host Support May Vary

Linux servers are the target for alpha. Windows with Docker Desktop can work for local development, but path handling, Docker networking, file permissions, and shell behavior may differ.

## Limited Operational Tooling

There is no backup/restore workflow, no workspace quota enforcement, limited
cleanup automation, and no production observability stack. Operators are
responsible for monitoring Postgres, Docker volumes, workspace containers,
workspace images, preview usage, and provider secret directories.

## Audit Log Is Workspace-Scoped

Sandpilot now records workspace-scoped audit events for key provider,
workspace, file, Git, and preview actions and shows them in the workspace
Activity tab. The alpha does not yet provide organization-wide audit feeds,
retention controls, export tooling, approval workflows, or byte-level terminal
audit records.

## Provider Coverage Is Incomplete

Codex device auth and GitHub personal access token verification are the first real provider-auth paths. Claude Code and OpenCode provider cards are placeholders until dedicated credential flows are added.
