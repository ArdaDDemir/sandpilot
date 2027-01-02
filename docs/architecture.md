# Architecture

Sandpilot is organized as a TypeScript monorepo with a browser dashboard, an
API control plane, a trusted runner service, and shared packages for types,
configuration, and database access.

## Applications

- `apps/web`: Next.js dashboard for auth, provider settings, workspace
  management, terminal access, agent sessions, file editing, Git review, preview
  ports, and local diagnostics.
- `apps/api`: Fastify API server. It owns browser authentication, session
  cookies, workspace ownership checks, provider account records, and the API
  boundary between the dashboard and runner.
- `apps/runner`: Fastify service for host operations. It owns Docker workspace
  lifecycle, provider-auth file handling, terminal and agent process streams,
  workspace file access, Git commands, exec calls, previews, and runner
  diagnostics.

## Packages

- `packages/shared`: Shared TypeScript response, request, and RPC types used by
  the web app, API, and runner.
- `packages/config`: Shared runtime environment parsing and defaults.
- `packages/db`: Prisma schema, migrations, seed script, and database client.

## Infrastructure

Docker Compose runs PostgreSQL, which stores users, provider accounts, encrypted
provider credentials, workspaces, agent sessions, terminal events, audit events,
preview ports, and push subscriptions. It is published on `127.0.0.1` only.

Workspace execution uses the `sandpilot-workspace:local` Docker image. Each
workspace receives a Docker volume mounted at `/workspace` and runs commands as
the non-root `agent` user. The host Docker socket is used by the runner and is
not mounted into workspace containers.

## Runtime Flow

The browser talks to `apps/api` with HTTP-only cookie sessions. The API checks
authentication and workspace ownership before it forwards host operations to
`apps/runner` through typed HTTP and WebSocket RPC calls. The runner performs
Docker, process, file, Git, and preview operations, then returns typed results
to the API.

```text
Browser dashboard
  -> apps/api
      -> PostgreSQL
      -> apps/runner
          -> Docker workspace containers
          -> provider auth secret directories
```

The runner is trusted infrastructure. Every request except `GET /health` needs a
bearer token that only the API holds. The token is derived from `AUTH_SECRET`, or
set explicitly with `RUNNER_TOKEN`. Keep the runner on a private interface anyway.

## Current Alpha Surface

The current alpha includes:

- First-user setup, login, logout, and `/auth/me` session checks.
- Several accounts for Codex, Claude Code and OpenCode, chosen for each session, and one for
  GitHub.
- ChatGPT logins for Codex in runner-managed secret directories.
- Verification and encrypted storage of GitHub tokens and API keys.
- Docker workspace create, start, stop, inspect, delete, and clone operations.
- Browser terminal WebSocket connections into running workspace containers.
- Codex, Claude Code and OpenCode sessions with stream replay, resume, stop, diagnostics, and
  sanitized terminal output. Several run at once, each in the project folder or in a Git
  worktree of its own.
- A chat for each session. The runner reads the conversation from the files of the agent. It
  also draws the terminal output on a screen without a display, where it finds the questions
  of the agent.
- GitHub issues as tasks, and the checks and comments of pull requests. The API reads them
  with the GitHub token.
- Workspace file list, read, and write operations under `/workspace`.
- Git status, diff, branch, stage, unstage, commit, and push operations, and GitHub pull
  requests opened by the API.
- Web Push notifications. The runner watches agent output and reports over a WebSocket to
  the API, which sends the notification.
- A list of the servers in a workspace, and an authenticated proxy with a hostname for each
  preview. It reaches the container through a WebSocket to the runner and Docker exec.
- A gateway in the runner that adds API keys and the GitHub token to requests from
  workspaces, and a proxy with a list of allowed hosts for each workspace. Containers reach both through a
  tunnel over Docker exec, so neither needs a network interface or a port on the host.
- Workspace audit events and an Activity tab for recent provider, workspace,
  file, Git, and preview actions.
- Local diagnostics and smoke-test scripts.

## Security Boundaries

The API is the user-facing trust boundary. It must verify authentication and
workspace ownership before every workspace, provider, file, terminal, Git,
preview, and agent-session operation.

The runner is the host-operation boundary. It can talk to Docker and read
provider-auth secrets, so deployments must keep it private. Runner services use
argument arrays and path normalization for workspace exec, file, and Git
operations to avoid shell string interpolation and path traversal.

Workspace containers are useful process isolation, but they are not a complete
multi-tenant security boundary. Sandpilot alpha should be used only on
infrastructure controlled by the operator.

## Near-Term Direction

The next architecture work should prioritize alpha hardening before broadening
the product surface:

- Keep release verification aligned with the documented checklist.
- Add clearer cleanup, backup, and operational guidance for Docker volumes,
  provider secrets, and database state.
- Improve production deployment notes for keeping the runner private behind the
  API.
- Expand audit-oriented records into retention, export, and organization-wide
  review workflows before supporting team or RBAC workflows.
