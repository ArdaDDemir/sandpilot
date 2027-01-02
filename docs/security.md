# Security

Sandpilot is an early-alpha system for running coding agents in Docker workspaces. Coding agents can execute code, install dependencies, run development servers, read workspace files, and interact with Git remotes configured inside the workspace.

Do not treat this alpha as a hardened multi-tenant platform.

## Primary Security Boundary

Sandpilot has three main runtime layers:

- **Web/API:** authenticates users, enforces workspace ownership, and exposes dashboard/API routes.
- **Runner:** performs host operations such as Docker lifecycle, provider auth, terminal exec, file access, Git commands, and preview proxying.
- **Workspace containers:** run user and agent commands as the non-root `agent` user inside `/workspace`.

The runner is trusted infrastructure. It has access to Docker on the host, which is equivalent to root. Every request except `GET /health` needs a bearer token derived from `AUTH_SECRET`, or the value of `RUNNER_TOKEN`. Workspace containers may be able to reach the runner port over the Docker network, so this token is what keeps workspace code out. A [limited network](workspace-network.md#limit-the-network) takes that path away as well.

The API rejects state-changing requests and WebSocket connections from other origins, and rejects calls that preview pages make to other API routes.

## Public Exposure

Do not expose Sandpilot publicly without strong network and auth protection.

For alpha deployments:

- Put Sandpilot behind TLS.
- Restrict access with a firewall, VPN, Tailscale, WireGuard, or trusted reverse proxy.
- Use a strong `AUTH_SECRET`.
- Change the seeded admin password or provide `SANDPILOT_SEED_PASSWORD` before seeding.
- Treat `/auth/register` as first-user setup only. It closes automatically after any user exists.
- Disable unused ports at the firewall.
- Keep `RUNNER_HOST=127.0.0.1` for single-host installs.
- Do not expose the runner directly to the internet.

## Docker Socket And Workspaces

The Docker socket is used by the runner on the host. It is not mounted into workspace containers.

Workspace containers are created from `sandpilot-workspace:local`, run as the non-root `agent` user, and mount a Docker volume at `/workspace`. They run with `no-new-privileges` and a process limit, and optional memory and CPU limits. This reduces accidental host access, but Docker containers are not a complete security boundary against malicious code or kernel/container escapes.

Use Sandpilot only on infrastructure you control. Do not run untrusted workloads for untrusted users in the alpha.

## Codex Without Its Own Sandbox

Codex normally runs commands in a sandbox of its own, and asks before a command leaves it. That
sandbox needs rights that a workspace does not have, so Sandpilot starts Codex with
`sandbox_mode = "danger-full-access"`. Codex then runs every command and changes every file
without asking. The workspace container is the only boundary: what Codex can reach is the same
as what you can reach in the Terminal tab, including the network.

To limit the network, see [Keys and workspace network](workspace-network.md#limit-the-network).
Claude Code and OpenCode ask according to their own settings.

## Agents In The Same Workspace

Agents with their own branch have separate folders, not separate permissions. Each of them can
read and change the files, conversations and processes of the others. Use another workspace for
work that must stay apart.

## Tasks From Issues

An agent follows the text of an issue as your instructions. In a public repository, anyone can
write one, and hide text in it that GitHub does not show, such as HTML comments. Sandpilot shows the
complete text before you start, and warns when its author has no write access to the
repository. Read it before you start the session.

Sandpilot reads issues from the repository that `origin` points to, with your GitHub token. Code
in the workspace can change `origin`. The list of issues shows which repository it is.

## Conversations

The chat is read from the files that an agent keeps in the workspace. Sandpilot does not store
it and removes credentials from what it shows. Any code in the workspace can read or change
those files, so the chat is no proof of what an agent did. Check the diff in the Git tab.

## Provider Auth Secrets

Provider auth files are sensitive.

ChatGPT logins for Codex live below this directory, one directory per account:

```text
${SANDPILOT_SECRETS_DIR}/users/<sha256(userId)>
```

Sandpilot should never print `auth.json`, return token contents to the frontend, or store raw token text in terminal events. The runner sanitizes provider-auth output before streaming it to the browser.

When a Codex session starts with such a login, the runner copies it into the directory of that session, `/home/agent/.sandpilot/codex-home/<agentSessionId>`. Token contents are not logged or returned by the API. Workspaces from earlier versions still have the login mounted read-only at `/home/agent/.sandpilot/provider-auth/codex`. Sandpilot no longer uses that mount; create a new workspace to get rid of it.

API keys for Codex, Claude Code and OpenCode, and GitHub tokens, are encrypted in the database with a key derived from `AUTH_SECRET`.

These keys and tokens stay in the runner, which adds them to the requests of agents and Git. Code in a workspace can use them while a session or a Git command runs, but cannot read them. See [Keys and workspace network](workspace-network.md).

A ChatGPT login is different: any code in the workspace can read the copy of a session. Do not run untrusted code next to it, or use an OpenAI API key instead. Use a fine-grained GitHub token and keys with a spending limit.

Protect `SANDPILOT_SECRETS_DIR` with restrictive host permissions and regular backups appropriate for secrets.
See [Alpha operations](operations.md) for backup and restore commands.

## Notifications

Notifications leave your server through the push service of the browser. They contain the agent name, the workspace name and the branch, encrypted for the browser, and never tasks or agent output. The API sends requests only to the push services of Chrome, Firefox, Safari and Edge, so an account cannot point it at other hosts. See [Notifications](notifications.md#privacy).

## Login

A login is a signed cookie that lasts 7 days. Logging out ends it on the server, together with the terminals and previews that were opened with it, so a copy of the cookie is of no use afterwards. Logins on other devices stay. To end all of them, change `AUTH_SECRET`, which also makes stored keys unreadable.

## Preview Ports

Preview URLs may expose dev servers running inside workspaces. Those servers may include debug routes, environment-derived data, local cookies, or application state.

Previews need a Sandpilot login. Each one has its own hostname, so the browser separates it from the dashboard, the API and other previews. Serve them from a domain that is not below `COOKIE_DOMAIN`. Without preview hostnames they share the origin of the API, with weaker separation. See [Preview ports](preview.md).

## File, Terminal, And Git Access

Sandpilot validates workspace ownership before file, terminal, Git, and preview routes. Runner file and Git operations normalize paths and avoid shell string interpolation where commands are executed.

Even with those checks, a user with workspace access can run arbitrary code inside their workspace. Treat workspace access as equivalent to shell access inside that container.

## Audit Event Hygiene

Workspace Activity is backed by audit events for important provider, workspace,
file, Git, and preview actions. Audit metadata is intentionally narrow: token
contents, file contents, diffs, terminal output, auth headers, and commit-message
contents should not be stored or displayed. The Activity UI also filters
metadata to a small allowlist before rendering it.

## Alpha Limitations

Current alpha limitations include:

- No team/RBAC model.
- No production-grade sandboxing.
- No organization-wide audit feed, retention policy, export tooling, or
  byte-level terminal audit log.
- No Kubernetes isolation.
- No hardened multi-tenant scheduler.

See [Known limitations](known-limitations.md).

## Reporting Security Issues

Report them privately, as described in [SECURITY.md](../SECURITY.md).
