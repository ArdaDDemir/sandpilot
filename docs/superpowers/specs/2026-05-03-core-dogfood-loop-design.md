# Core Dogfood Loop Design

## Goal

Make the stable single-operator workflow easier to complete inside one
workspace: inspect readiness, use terminal, edit files, review Git changes,
expose a preview, and clean up the workspace.

This phase does not include Codex agent sessions, provider expansion, team
features, billing, Kubernetes, or production packaging.

## Current Context

The underlying surfaces already exist:

- `WorkspaceDetailPage` loads workspace metadata and renders tool tabs.
- `TerminalPanel` opens a WebSocket shell into the workspace container.
- `FilesPanel` lists, reads, edits, and saves workspace files.
- `GitPanel` shows changed files, diffs, stage, unstage, commit, and push.
- `PreviewPanel` exposes and renders manual preview ports.
- API routes already enforce authentication and workspace ownership.

The main gap is workflow cohesion. Each panel works as a separate tool, but the
page does not show a clear baseline loop, readiness state, or next action.

## Recommended Approach

Add a core loop companion surface to the workspace detail page. It should be a
compact, practical control strip that shows the stable workflow steps and lets
users jump to the relevant tool tab.

The companion should use existing workspace data only in this phase:

- Workspace status and container presence determine whether Terminal is ready.
- Files, Git, and Preview are available when a workspace container exists.
- Cleanup is represented by the existing delete workspace action.

No new database tables or runner RPCs are required for this phase.

## Alternatives Considered

### Expand smoke tests first

This would improve confidence, but it would not help a human operator complete
the workflow inside the dashboard.

### Add backend status aggregation

An API endpoint could aggregate Git status, preview ports, and workspace
readiness. That belongs in a future phase because it adds backend coupling
before the UI flow is proven.

### Improve one panel deeply

Polishing only Git or Preview would help a narrow part of the loop, but the
dogfood problem is the handoff between tools.

## User Experience

The workspace page should keep the existing metadata cards, then show a compact
core loop section before the tabs.

The section should show these steps:

1. Workspace running
2. Terminal
3. Files
4. Git
5. Preview
6. Cleanup

Each step should have:

- A short label.
- A concise readiness or action phrase.
- A status tone: ready, action needed, or blocked.
- A button that switches to the matching tab when a tab exists.

Cleanup should point at the existing delete action rather than duplicating
destructive controls inside the loop section.

## Component Design

Create a focused client component:

```text
apps/web/app/workspaces/[id]/core-loop-panel.tsx
```

Responsibilities:

- Render the core workflow steps.
- Own active tab state together with the tab content.
- Provide tab jump buttons for Terminal, Files, Git, and Preview.
- Keep Agent out of the default stable loop, while preserving the existing Agent
  tab for users who want to use it.

Update:

```text
apps/web/app/workspaces/[id]/workspace-tabs.tsx
```

Responsibilities:

- Include the core loop panel above the tab list.
- Keep tab selection local and deterministic.
- Allow the core loop panel to switch tabs.

The existing individual panels should remain focused. Avoid moving Git, files,
terminal, or preview API calls into the new core loop panel in this phase.

## Error Handling

If a workspace has no container, the loop should mark Terminal, Files, Git, and
Preview as blocked with copy that matches the existing placeholder behavior.

If the workspace is running, the loop should not claim Git changes or preview
ports exist unless that data is loaded by the relevant panel. It should only say
that the tool is available.

## Testing

Add focused web tests if the project has a web test harness. If not, keep this
phase covered by:

- `pnpm --filter @sandpilot/web typecheck`
- `pnpm --filter @sandpilot/web build`
- `pnpm lint`

Manual browser verification should cover:

- Workspace with a container shows the core loop as available.
- Clicking Terminal, Files, Git, and Preview actions changes the active tab.
- Workspace without a container shows blocked states and existing placeholders.
- Existing Agent tab remains accessible but is not part of the stable core loop.

## Non-Goals

- No Codex agent workflow changes.
- No new provider auth work.
- No new runner RPC.
- No workspace cleanup automation beyond existing delete controls.
- No dashboard redesign outside the workspace detail page.
