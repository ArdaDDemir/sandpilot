# Workspaces

Sandpilot workspaces run inside isolated Docker containers created by the runner. The initial workspace image is a base developer environment only; it does not start agents, clone repositories automatically, or expose preview ports yet.

## Image

The workspace Dockerfile lives at:

```text
images/workspace/Dockerfile
```

It is based on Debian via the official Node.js LTS image and includes common development tools:

- Bash, curl, ca-certificates.
- Git and OpenSSH client.
- Build tools.
- Python 3 and pip.
- Node.js LTS and pnpm via Corepack.
- Utilities such as jq, unzip, ripgrep, procps, lsof, net-tools, and iproute2.

Codex CLI and Claude Code are not installed in this base image yet.

## User Model

Workspace containers default to a non-root user:

- User: `agent`
- Home: `/home/agent`
- Workspace directory: `/workspace`

`/workspace` is owned by `agent` and is writable by default. The default command is `sleep infinity` so a runner can create a container and then exec commands into it later.

## Local Build

Build the image:

```bash
pnpm workspace:image:build
```

Or use Docker Compose with the optional workspace profile:

```bash
docker compose -f infra/docker-compose.yml --profile workspace build workspace-image
```

The compose service is for local image verification only. It does not mount the host Docker socket into the workspace container.

## Lifecycle

The runner creates one Docker volume and one container per workspace:

- Container name: `sandpilot_ws_<workspaceId>`
- Volume name: `sandpilot_vol_<workspaceId>`
- Volume mount: `/workspace`

Workspace IDs are validated before they are used in Docker names. The runner talks to Docker on the host; the workspace container itself does not receive the host Docker socket.

The API owns database state and user scoping. The runner owns Docker operations. Creating a workspace starts the container immediately, while start, stop, and inspect operate on the stored container ID.

## Repository Clone

If a workspace has a repository URL, the runner validates the URL and then runs this command inside the workspace container:

```bash
git clone <repoUrl> .
```

The command is executed as an argv array, not through a shell. Local file paths and injection-shaped values are rejected before the runner calls Git. The runner checks that `/workspace` is empty before cloning, then detects the branch with:

```bash
git branch --show-current
```

The API stores the detected branch on the `Workspace.defaultBranch` field and records simple system terminal events for container creation, repository clone, and branch detection.

## Web Terminal

The workspace detail page includes an xterm.js terminal. The browser connects to the API websocket at:

```text
/workspaces/:id/terminal
```

The API verifies the user's session and workspace ownership before opening a runner websocket. The runner then creates a Docker exec session inside the known workspace container:

```text
/bin/bash
```

The shell runs as `agent` with `/workspace` as the working directory. Terminal output is streamed live over WebSocket but is not persisted in full. The API records lightweight system events when a terminal starts and stops.

## Smoke Test

After building, verify the image manually:

```bash
docker run --rm sandpilot-workspace:local whoami
docker run --rm sandpilot-workspace:local node --version
docker run --rm sandpilot-workspace:local pnpm --version
docker run --rm sandpilot-workspace:local git --version
docker run --rm sandpilot-workspace:local python3 --version
docker run --rm sandpilot-workspace:local bash -lc "touch /workspace/smoke-test && test -w /workspace"
```

Expected user output is `agent`.

## Future Work

Future runner work will inspect files, expose preview ports, persist richer session metadata, and manage coding-agent sessions.
