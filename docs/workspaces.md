# Workspaces

Sandpilot workspaces run inside isolated Docker containers created by the runner. The image is a general development environment with Git, Node.js, Python and the Codex CLI. One workspace can run [several agents](#agent-sessions) next to each other.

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

The **Folder** list chooses between the project folder and the folders of [agents with their own branch](#folders-and-branches).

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
GET /workspaces/:id/git/worktrees
DELETE /workspaces/:id/git/worktrees/:name?force=
```

The API verifies the user session and workspace ownership before proxying to the runner. The runner executes Git inside the known workspace container as `agent`. The working directory is `/workspace`, or the folder of an agent when the request names one in `worktree`.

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

Select a line number in the diff to comment on that line. **Send comments to the agent** writes all comments into the message field of the session that works in this folder, with file, line number and the line itself. Without one, they become the task of a new session. Nothing is sent until you select **Send** or **Start session** there. Comments are kept in the page and are gone after a reload.

### Branches and pull requests

The Git tab switches branches with `git switch <branch>` and creates them with `git switch --create <branch>`. Git refuses a switch that would overwrite uncommitted changes.

**Push and open pull request** pushes the current branch to `origin` and then opens a pull request with the connected GitHub token. It needs an `origin` on github.com. The dashboard shows which repository that is; check it, because code in the workspace can change the remote. Neither step passes the token to the workspace. If the branch already has an open pull request, the push updates it.

### Follow a pull request

When the current branch has a pull request on GitHub, the Git tab shows it above the diff, with
its state, its checks and the comments that are not resolved. It reads them again every minute,
and every 15 seconds while checks run.

Choose what the agent has to fix, then select **Send to the agent**. Failed checks and comments
on current lines are chosen already. The agent gets the comments, and the end of the log of
each failed GitHub Actions job, as a draft that you can edit before you send it. Afterwards
push the commits of the agent from the Git tab.

- Comments by people without write access are marked and never chosen in advance. Read them
  first, because the agent follows what they say. See [Tasks from
  issues](security.md#tasks-from-issues).
- Checks of other services than GitHub Actions have a link instead of a log.
- Merging, answering and resolving comments happens on GitHub.

The connected GitHub token needs some [more permissions](provider-auth.md#github) for this.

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

The Preview tab lists the servers that run in the workspace. A user or an agent starts one, for example:

```bash
pnpm dev
```

The runner finds it with `ss` and reads its folder and program from `/proc`. Selecting it opens the port: the API persists a `PreviewPort` row and verifies workspace ownership before proxying preview traffic. The runner checks that the container is running and whether the internal port is listening.

All agents of a workspace share its ports. Each preview has its own hostname, by default:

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

The Agent tab starts Codex, Claude Code or OpenCode with the account that you choose there.
Several sessions can run at once. The list shows which one works, has a question or waits
for you.

### Folders and branches

A session works in one of two places:

- **Project folder.** `/workspace`, with the branch that is checked out there. One session at
  a time can run there.
- **Its own branch.** A [Git worktree](https://git-scm.com/docs/git-worktree) in
  `/workspace/.sandpilot/worktrees/<name>`. Choose a branch that exists, or enter a new name.
  A new branch starts at the last commit of the project folder.

A new folder contains only files that Git tracks. Install packages there again, or let the
agent do it. For ignored files that every folder needs, such as `.env`, put a
`.worktreeinclude` file into the project folder. It uses the syntax of `.gitignore`:

```text
.env
.env.local
```

Files that match and that Git ignores are copied into each new folder. Claude Code reads the
same file for its own worktrees.

A folder separates files and nothing else. The agents of a workspace share its processes,
ports and home directory, so two dev servers need different ports. They also share its
[memory limit](#resource-limits). For more separation, create another workspace.

The Git and Files tabs have a **Folder** list. **Review changes** opens the Git tab with the
folder of that session. To bring the work of an agent into the project folder, commit it in
the Git tab and merge the branch in the Terminal tab:

```bash
git merge <branch>
```

**Remove folder** deletes the folder of a stopped session, and asks again if something is not
committed. The branch and the conversation stay, and **Resume** creates the folder again.

### Chat and terminal

The chat shows what the agent says, and its steps with their output and changes. What you
write is typed into the agent, so its own commands work too, such as `/model`. **Interrupt**
stops what it is doing. **Terminal** shows the interface of the agent itself. Both views
belong to the same session, and you can change between them at any time.

When an agent asks something, the chat shows the question with a button for each answer.
Sandpilot reads the question from the screen of the agent and presses the keys of your
answer. Signing in and some settings pages need the terminal, and the chat says so.

The conversation is read from the files that the agent keeps in the workspace:

| Agent | Conversation |
| --- | --- |
| Codex | `/home/agent/.sandpilot/codex-home/<agentSessionId>/sessions` |
| Claude Code | `/home/agent/.claude/projects` |
| OpenCode | `/home/agent/.local/share/opencode/opencode.db` |

Sandpilot does not store it. The database has the start of the first task as the name of the
session, the number of the issue, and the terminal output that a browser received, without
credentials.

### Start from a GitHub issue

**Choose a GitHub issue** lists the open issues of the repository that `origin` points to.
Search for words or use the [search terms of
GitHub](https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests),
such as `label:bug`. The issue becomes the task, which you can edit before you start. Comments
on the issue are not included.

When you push the branch and open a pull request in the Git tab, the title of the session and
`Closes #<number>` are already filled in.

Public repositories work without a GitHub account, but GitHub then allows few requests. For
private ones, see [GitHub](provider-auth.md#github). Anyone can write an issue in a public
repository, so read [Tasks from issues](security.md#tasks-from-issues) first.

### When an agent ends

Stopping a session ends the agent. So does stopping or restarting Sandpilot. **Resume**
starts it again with the same conversation, in the same folder and on the same branch.

If the runner is killed or crashes, its agents go on without it. They end when the next agent
starts in that workspace.

### API

The API verifies that the workspace and the account belong to the user, that the account is
connected, and that the folder is free. Then it asks the runner to start the agent as the user
`agent`.

```text
GET    /workspaces/:id/agent-sessions
POST   /workspaces/:id/agent-sessions
GET    /workspaces/:id/agent-sessions/:sessionId/messages?cursor=
POST   /workspaces/:id/agent-sessions/:sessionId/prompt
POST   /workspaces/:id/agent-sessions/:sessionId/answer
POST   /workspaces/:id/agent-sessions/:sessionId/stop
POST   /workspaces/:id/agent-sessions/:sessionId/resume
GET    /workspaces/:id/agent-sessions/:sessionId/events
GET    /workspaces/:id/agent-sessions/:sessionId/stream    (WebSocket)
GET    /workspaces/:id/github/issues?query=&page=
```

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
