# Sandpilot Alpha Release Checklist

Use this checklist before publishing `v0.1.0-alpha.3` on GitHub.

## Release Identity

- Tag: `v0.1.0-alpha.3`
- GitHub release title: `Sandpilot v0.1.0-alpha.3`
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

The GitHub Actions workflow should cover the same static/unit release gate:
typecheck, lint, API tests, runner tests, web production build, and Prisma
schema validation. Local smoke tests still need to run on a machine with Docker
and the workspace image available.

For a local end-to-end check:

```bash
pnpm dev:safe
pnpm smoke:workspace
```

## GitHub Release Notes Draft

```markdown
Sandpilot `v0.1.0-alpha.3` is the current public alpha target for a self-hosted coding-agent control plane.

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
- docs/operations.md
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

- Confirm `package.json` version is `0.1.0-alpha.3`.
- Confirm `.env.example` contains safe defaults and no secrets.
- Confirm README screenshots render on GitHub.
- Confirm architecture, security, installation, preview, roadmap, and
  known-limitation docs describe the implemented alpha rather than old scaffold
  behavior.
- Confirm no local-only output directories, Playwright traces, or temporary logs are staged.
- Confirm Docker volumes, provider secret directories, and local database state
  used during smoke testing are either intentionally retained or cleaned up.
