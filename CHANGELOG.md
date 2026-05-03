# Changelog

## 0.1.0-alpha.4 - 2026-05-03

Sandpilot `0.1.0-alpha.4` adds the stable dogfood loop, safer alpha operation
defaults, and a first workspace audit trail.

### Added

- Core dogfood loop panel on workspace detail pages for the run, edit, review,
  preview, and cleanup flow.
- Backend audit events for provider, workspace, file, Git, and preview actions.
- Workspace Activity tab for recent audit events with safe metadata rendering.
- Release documentation for the `v0.1.0-alpha.4` pre-release.

### Security

- Runner defaults and docs now emphasize keeping the runner private by default.
- Audit event metadata intentionally avoids token contents, file contents,
  diffs, terminal output, auth headers, and commit-message contents.

### Known Limitations

- Docker-backed workspace smoke testing still requires a host with Docker
  running and the workspace image available.
- The audit trail is workspace-scoped; organization-wide feeds, retention,
  export, and approval workflows remain future work.

## 0.1.0-alpha.3 - 2026-05-03

Sandpilot `0.1.0-alpha.3` fixes the GitHub Actions CI setup for pnpm/Corepack and supersedes `0.1.0-alpha.2`.

### Fixed

- Enabled pnpm before configuring the GitHub Actions pnpm cache so CI can install dependencies on clean runners.
- Declared the shared package's URL type environment explicitly for clean Linux typechecks.
- Added the runner's Docker client type dependency explicitly for clean installs.

## 0.1.0-alpha.2 - 2026-05-03

Sandpilot `0.1.0-alpha.2` was the first broad public alpha target for local development and self-hosted dogfooding.

### Added

- Next.js web dashboard for authenticated Sandpilot users.
- Fastify API with local email/password auth and HTTP-only cookie sessions.
- First-user setup flow with registration closed after the initial account exists.
- Runner service for host-side Docker, workspace, provider auth, and exec operations.
- Docker-backed workspace lifecycle management.
- Browser terminal, file browser, CodeMirror text editing, Git status/diff/stage/commit/push, and preview port tooling.
- Provider settings for Codex, Claude Code, OpenCode, and GitHub, with Codex and GitHub connection flows.
- Local diagnostics, preflight checks, and smoke-test scripts.
- Refreshed alpha UI with desktop sidebar navigation, mobile hamburger navigation, dashboard status panels, and release screenshots.

### Security

- Provider auth material is handled by the runner and is not sent back to the browser.
- Workspace containers do not receive the host Docker socket.
- Alpha instances should not be exposed directly to the public internet without TLS, firewalling, strong auth, and operator review.

### Known Limitations

- This is an alpha release with breaking changes expected.
- OAuth, SSH key management, multi-user administration, production packaging, and hardened deployment automation are still future work.
- Workspace containers provide useful isolation but are not a complete security boundary.

See [Known limitations](docs/known-limitations.md) and [Security](docs/security.md) before running Sandpilot beyond local development.
