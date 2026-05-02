# Workspaces

Sandpilot workspaces will run coding agents inside isolated Docker containers. The initial workspace image is a base developer environment only; it does not start agents, mount repositories automatically, or expose preview ports yet.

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

Future runner work will create per-workspace containers from this image, attach volumes, stream terminal output, inspect files, expose preview ports, and manage lifecycle state. That behavior is intentionally out of scope for this image slice.
