# Roadmap

Sandpilot v0 is planned as a sequence of small, verifiable phases.

## Phase 1: Platform Auth

Add first-party Sandpilot user accounts, login, session management, and basic dashboard access control.

## Phase 2: Provider Auth

Let users connect provider authentication such as Codex auth. Store provider connection metadata without starting agent execution yet.

## Phase 3: Workspace Runner

Create isolated Docker workspaces on demand and track their lifecycle from the runner service.

## Phase 4: Codex Session

Start a Codex session inside a workspace and stream terminal output back to the dashboard.

## Phase 5: Git Diff

Inspect workspace changes, show diffs in the dashboard, and prepare commits.

## Phase 6: Preview Ports

Expose selected workspace ports for app previews while preserving isolation boundaries.
