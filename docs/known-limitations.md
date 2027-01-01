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

## Previews Depend On The Address

Previews need a hostname each for live reload and absolute asset paths. That works on
`localhost`, and elsewhere after setting `PREVIEW_BASE_DOMAIN` with wildcard DNS and a
wildcard certificate. Otherwise previews run under an API path with [several
limits](preview.md#previews-under-an-api-path). A dev server inside a workspace may expose
sensitive routes or debug data.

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

## Claude Code And OpenCode Are Optional

The default workspace image contains only Codex. Claude Code and OpenCode need the image
from `pnpm workspace:image:build:agents`. Claude Code has its own [license
terms](provider-auth.md#claude-code).

Sandpilot connects API keys for them. To use a Claude subscription, sign in inside the
session; that login stays in the one workspace.

## Agent Transcripts Can Have Gaps

Agent output is stored while a browser shows the session. The runner keeps the last 200
output messages and delivers them on the next connection. Anything older that nobody
watched is not stored.

## Notifications Are A Guess

Sandpilot notices that an agent stopped printing, not why. See [when a notification is
sent](notifications.md#when-a-notification-is-sent). Push notifications need HTTPS, or a
dashboard on `localhost`.

## Pull Requests Need GitHub

The Git tab opens pull requests only on github.com. GitHub Enterprise Server, GitLab and
other hosts are not supported. Review comments on GitHub are not shown in Sandpilot.

## Closed Terminals Keep Running Commands

Closing a terminal ends its shell if the shell is idle. If it still runs something, such
as a dev server, it stays until that ends or the workspace stops.

## GitHub Tokens Are Visible To The Workspace During Git Commands

While Sandpilot clones or pushes, the token is passed to Git inside the container. Other processes of the same workspace user can read it during that time. Use a fine-grained token limited to the repositories you need.

## Agent Credentials Are Readable In The Workspace

Agents need their login or API key inside the container, so any code in that workspace can
read it while a session runs. The Codex login is mounted for as long as the workspace
exists. Do not run untrusted code next to credentials, and use API keys with a spending
limit.
