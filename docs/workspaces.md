# Workspaces

Sandpilot workspaces run inside isolated Docker containers created by the runner. The image is a general development environment with Git, Node.js, Python and the Codex CLI.

## Image

The workspace Dockerfile lives at:

```text
images/workspace/Dockerfile
```

It is based on Debian via the upstream Node.js LTS image and includes common development tools:

- Bash, curl, ca-certificates.
- Git and OpenSSH client.
- Build tools.
- Python 3 and pip.
- Node.js LTS and pnpm.
- Utilities such as less, nano, jq, unzip, ripgrep, procps, lsof, net-tools, and iproute2.

The image installs the Codex CLI from the pinned `@openai/codex@0.180.0` npm package so Codex sessions can run inside containers. The package can be overridden at build time with `--build-arg CODEX_CLI_PACKAGE=...` if a self-hosted operator wants to test another Codex CLI version.

Claude Code and OpenCode are optional. To include them, build the image with:

```bash
pnpm workspace:image:build:agents
```

Existing workspaces keep the image they were created with. After rebuilding, create a new workspace to use the new image.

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

## Resource Limits

New containers can use at most 2048 processes. Set `SANDPILOT_WORKSPACE_MEMORY_MB` and `SANDPILOT_WORKSPACE_CPUS` in `.env` to also limit memory and CPU, for example `4096` and `2`.

To limit which hosts new workspaces can reach, see [Keys and workspace network](workspace-network.md#limit-the-network).

## Lifecycle

The runner creates one Docker volume and one container per workspace:

- Container name: `sandpilot_ws_<workspaceId>`
- Volume name: `sandpilot_vol_<workspaceId>`
- Volume mount: `/workspace`

Workspace IDs are validated before they are used in Docker names. The runner talks to Docker on the host; the workspace container itself does not receive the host Docker socket.

No login is mounted. See [Accounts and provider auth](provider-auth.md) for how sessions get theirs.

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

## File Explorer

The workspace detail page includes a Files tab for v0 file inspection and small edits. The browser calls authenticated API routes:

```text
GET /workspaces/:id/files?path=
GET /workspaces/:id/files/read?path=
PUT /workspaces/:id/files/write
```

The API verifies the user session and workspace ownership before proxying to the runner. The runner normalizes every requested path under `/workspace`, rejects traversal such as `../secret`, and runs file operations inside the known workspace container as `agent`.

The editor is intentionally small:

- directories can be browsed one level at a time;
- text files up to 1 MB can be opened;
- binary files are rejected;
- saves write the edited text back into `/workspace`;
- secret directories mounted outside `/workspace` are not exposed through these file APIs.

## Git Review And Publish

The workspace detail page includes a Git tab for reviewing and publishing agent changes. The browser calls authenticated API routes:

```text
GET /workspaces/:id/git/status
GET /workspaces/:id/git/diff?path=
GET /workspaces/:id/git/branches
POST /workspaces/:id/git/switch
POST /workspaces/:id/git/stage
POST /workspaces/:id/git/unstage
POST /workspaces/:id/git/commit
POST /workspaces/:id/git/push
POST /workspaces/:id/git/pull-request
```

The API verifies the user session and workspace ownership before proxying to the runner. The runner executes Git inside the known workspace container as `agent`, with `/workspace` as the working directory.

Status uses:

```bash
git status --porcelain=v1 -z --untracked-files=all
```

Diff uses argv-based Git commands for unstaged and staged tracked changes:

```bash
git diff
git diff --cached
```

A new file is compared with an empty one when it is selected, because Git leaves untracked files out of a diff.

### Comments for the agent

Select a line number in the diff to comment on that line. **Send comments to the agent** writes all comments into the prompt box of the Agent tab, with file, line number and the line itself. Nothing is sent until you select **Send** there. Comments are kept in the page and are gone after a reload.

### Branches and pull requests

The Git tab switches branches with `git switch <branch>` and creates them with `git switch --create <branch>`. Git refuses a switch that would overwrite uncommitted changes.

**Push and open pull request** pushes the current branch to `origin` and then opens a pull request with the connected GitHub token. It needs an `origin` on github.com. The dashboard shows which repository that is; check it, because code in the workspace can change the remote. Neither step passes the token to the workspace. If the branch already has an open pull request, the push updates it.

Stage and unstage pass normalized paths after `--`:

```bash
git add -- <paths>
git restore --staged -- <paths>
```

Commit and push use:

```bash
git commit -m <message>
git branch --show-current
git push <remote> <branch>
```

When a file path is selected or staged, the runner normalizes the path under `/workspace` before passing it to Git. Traversal attempts such as `../secret` are rejected before Docker is called. Commit requires a Git identity configured inside the workspace:

```bash
git config user.email agent@sandpilot.local
git config user.name Agent
```

Push defaults to `origin` and the current branch. For `https://github.com` remotes, the runner adds the connected GitHub token. For other remotes, set up credentials inside the workspace.

## Preview Ports

The workspace detail page includes a Preview tab for manual dev-server exposure. A user starts a server inside the workspace, for example:

```bash
pnpm dev
```

Then they expose the internal port through Sandpilot. The API persists a `PreviewPort` row and verifies workspace ownership before proxying preview traffic. The runner checks that the container is running and whether the internal port is listening.

Each preview has its own hostname, by default:

```text
http://<previewPortId>.localhost:4000/
```

See [Preview ports](preview.md).

## Activity And Audit Events

The workspace detail page includes an Activity tab. The browser calls:

```text
GET /workspaces/:id/audit-events
```

The API verifies the user session and workspace ownership before returning
recent audit events newest-first. The alpha records events for key provider,
workspace lifecycle, file save, Git mutation, and preview exposure/removal
actions.

Audit metadata is intentionally narrow. Sandpilot should not store token
contents, file contents, diffs, terminal output, auth headers, or commit-message
contents in audit events. The Activity tab also renders only a small allowlist
of metadata fields such as path, size, port, provider, branch, remote, and
counts.

## Agent Sessions

The Agent tab starts Codex, Claude Code or OpenCode with the account that you choose there. The API verifies that:

- the browser session is authenticated;
- the workspace and the account belong to the current user;
- the account is connected;
- there is no other active session of that agent in the workspace.

The API creates an `AgentSession` row, which remembers the account, then asks the runner to start the agent as `agent` in `/workspace`. If the agent is not in the workspace image or a login is missing, the API returns a typed error without credential contents.

Codex runs with its own directory for each session:

```text
CODEX_HOME=/home/agent/.sandpilot/codex-home/<agentSessionId>
```

Output and input are proxied through authenticated WebSockets. Sanitized Codex output is also recorded in `TerminalEvent` for session history replay, and the API captures Codex's `codex resume <id>` value so stopped sessions can be resumed from the workspace UI.

## Smoke Test

After building, verify the image manually:

```bash
docker run --rm sandpilot-workspace:local whoami
docker run --rm sandpilot-workspace:local node --version
docker run --rm sandpilot-workspace:local pnpm --version
docker run --rm sandpilot-workspace:local git --version
docker run --rm sandpilot-workspace:local python3 --version
docker run --rm sandpilot-workspace:local codex --version
docker run --rm sandpilot-workspace:local bash -lc "touch /workspace/smoke-test && test -w /workspace"
```

Expected user output is `agent`.
