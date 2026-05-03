# Sandpilot Alpha Release Checklist

Use this checklist before publishing `v0.1.0-alpha.2` on GitHub.

## Release Identity

- Tag: `v0.1.0-alpha.2`
- GitHub release title: `Sandpilot v0.1.0-alpha.2`
- Mark the GitHub release as a pre-release.
- Target audience: local development, self-hosted trials, and dogfooding on infrastructure controlled by the operator.

## Required Verification

Run these commands from the repository root before tagging:

```bash
pnpm install
pnpm check:requirements
pnpm typecheck
pnpm lint
pnpm --filter @sandpilot/api test
pnpm --filter @sandpilot/runner test
pnpm --filter @sandpilot/web build
```

For a local end-to-end check:

```bash
pnpm dev:safe
pnpm smoke:workspace
```

## GitHub Release Notes Draft

```markdown
Sandpilot `v0.1.0-alpha.2` is the current public alpha target for a self-hosted coding-agent control plane.

This release includes:

- Local email/password auth with HTTP-only cookie sessions.
- Provider settings for Codex, Claude Code, OpenCode, and GitHub.
- Docker-backed workspace lifecycle management.
- Browser terminal, file browser, editor, Git diff/commit tools, and preview ports.
- Local diagnostics, preflight checks, smoke tests, and refreshed dashboard UI.

This is an alpha release. Expect missing controls, breaking changes, and rough edges. Do not expose an alpha instance directly to the public internet without strong auth, TLS, firewalling, and operator review.

Read before running:

- README.md
- docs/security.md
- docs/known-limitations.md
- docs/install-ubuntu.md
```

## Screenshots

Release screenshots are stored in `docs/assets/screenshots/`:

- `dashboard-desktop.png`
- `dashboard-mobile.png`
- `mobile-menu.png`
- `workspaces-desktop.png`

## Pre-Publish Checks

- Confirm `package.json` version is `0.1.0-alpha.2`.
- Confirm `.env.example` contains safe defaults and no secrets.
- Confirm README screenshots render on GitHub.
- Confirm security and known-limitation docs are linked from README.
- Confirm no local-only output directories, Playwright traces, or temporary logs are staged.
