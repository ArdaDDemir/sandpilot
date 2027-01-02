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

Sandpilot stores API keys for them. A Claude subscription needs a sign-in in every workspace
that uses it, and removing the account does not delete those logins.

## The Chat Depends On Agent Versions

The chat is read from files that the agents keep for themselves, and questions are read from
their screens. Both are made for the versions in the workspace image: Codex 0.180.0, Claude Code
2.1.358 and OpenCode 2.7.0. With other versions, parts of the chat can be missing and questions
can need the **Terminal** view.

Codex shows a step in the chat when it is finished. In OpenCode, the chat stays with the first
conversation of a session, also after `/new`.

## Codex Cannot Ask Before It Acts

Its permission modes need a sandbox that cannot start in a workspace. Codex therefore runs
commands and changes files without asking. See
[Security](security.md#codex-without-its-own-sandbox).

## Agents Of A Workspace Share It

Their own branches give agents separate folders. Ports, memory, processes and the home directory
are shared. Nothing prevents two agents from changing the same lines on two branches; Git shows
the conflict when you merge them.

## Terminal History Can Have Gaps

The output for the **Terminal** view is stored while a browser shows the session. The runner
keeps the last 200 output messages and delivers them on the next connection. Anything older that
nobody watched is not stored. The chat does not have this gap.

## Notifications Are A Guess

Sandpilot sees questions, but otherwise notices that an agent stopped printing, not why. See [when a notification is
sent](notifications.md#when-a-notification-is-sent). Push notifications need HTTPS, or a
dashboard on `localhost`.

## Pull Requests Need GitHub

Pull requests and issues work only with github.com. GitHub Enterprise Server, GitLab and
other hosts are not supported. A pull request from a fork is not shown, and merging, answering
and resolving comments happens on GitHub. With a fine-grained token, checks of private
repositories can be missing unless they run in GitHub Actions.

## Closed Terminals Keep Running Commands

Closing a terminal ends its shell if the shell is idle. If it still runs something, such
as a dev server, it stays until that ends or the workspace stops.

## Some Credentials Are Readable In The Workspace

Any code in a workspace can read the ChatGPT logins of its Codex sessions and the logins that
you make inside the workspace. API keys and the GitHub token stay outside,
but code can use them while a session runs. See [Keys and workspace
network](workspace-network.md).

## The Network Limit Is Chosen At The Start

Limiting the hosts is off by default. A workspace that was created without it cannot be limited
later. It allows
only HTTP and TLS on ports 80 and 443.
