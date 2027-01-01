# Roadmap

Sandpilot v0 is planned as a sequence of small, verifiable phases. The current
priority is to make the single-operator alpha reliable before expanding into
team, billing, or cluster workflows.

## Completed Alpha Phases

### Phase 1: Platform Auth

First-party Sandpilot user accounts, first-user setup, login, session
management, logout, and dashboard access control.

### Phase 2: Provider Auth

Provider connection records, Codex auth through the runner, GitHub personal
access token verification, and safe handling of provider credential metadata.
API keys for Claude Code and OpenCode.

### Phase 3: Workspace Runner

Docker-backed workspace creation, repository clone support, lifecycle tracking,
start, stop, inspect, delete, and local diagnostics.

### Phase 4: Agent Sessions

Codex, Claude Code and OpenCode sessions inside running workspaces, stream replay, resume, stop,
diagnostics, and sanitized output.

### Phase 5: Git Diff

Workspace Git status, selected diffs, comments for the agent, branches, stage, unstage,
commit, push, and GitHub pull requests.

### Phase 6: Preview Ports

Manual internal port exposure, and an authenticated proxy with a hostname for each
preview, WebSockets and live reload.

### Phase 7: Audit Trail

Backend audit events and a workspace Activity tab for provider, workspace,
file, Git, and preview actions.

### Phase 8: Daily Use

Notifications when an agent needs attention, and a dashboard that can be installed on a
phone.

### Phase 9: Keys And Network

API keys and the GitHub token stay outside the workspace, and a list of allowed hosts can
limit its network.

### Phase 10: Several Agents

Several accounts for each agent, sessions side by side on branches of their own, a chat with
buttons for the questions of an agent, and tasks from GitHub issues.

## Current Phase: Alpha Hardening

Make the local/self-hosted alpha easier to trust and operate:

- Keep CI aligned with the release checklist.
- Keep architecture, security, installation, preview, and limitation docs in
  sync with the implemented system.
- Strengthen smoke-test coverage for the full workflow: provider auth,
  workspace creation, terminal, files, Git, preview, activity review, and
  cleanup.
- Document backup, restore, cleanup, and disk-usage expectations.
- Clarify deployment guidance for TLS, private runner access, firewalling, and
  preview domains.

## Next

- Keeping the ChatGPT login of Codex outside the workspace as well.
- Choosing the allowed hosts for each workspace in the dashboard.
- Ending preview access when the user logs out.
- Detecting listening ports, so that previews need no port number.

## Later Phases

These are intentionally deferred until the single-operator alpha is dependable:

- Team and organization model.
- RBAC, audit review workflows, and organization-wide audit feeds.
- Workspace quotas and cost controls.
- Kubernetes or multi-host scheduling.
- OAuth, SSH key management, and additional provider-specific auth flows.
- Production packaging with systemd or containerized deployment presets.
