# Core Dogfood Loop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a compact core loop companion to the workspace page so a user can move through Terminal, Files, Git, Preview, and Cleanup from one stable workflow surface.

**Architecture:** Keep all existing backend and tool panels unchanged. Add a focused client component that renders workflow readiness from the existing `WorkspaceCard`, then wire it into `WorkspaceTabs` so its action buttons switch the active tab.

**Tech Stack:** Next.js App Router, React client components, TypeScript, existing CSS in `apps/web/app/styles.css`.

---

## File Structure

- Create `apps/web/app/workspaces/[id]/core-loop-panel.tsx`: renders the stable workflow steps and tab jump actions.
- Modify `apps/web/app/workspaces/[id]/workspace-tabs.tsx`: imports `CoreLoopPanel`, passes workspace state, and lets the panel switch tabs.
- Modify `apps/web/app/styles.css`: adds responsive styles for the core loop panel.

## Task 1: Core Loop Component

**Files:**
- Create: `apps/web/app/workspaces/[id]/core-loop-panel.tsx`

- [ ] **Step 1: Add the component**

Create `apps/web/app/workspaces/[id]/core-loop-panel.tsx` with:

```tsx
"use client";

import type { WorkspaceCard } from "@sandpilot/shared";

type CoreLoopTab = "Terminal" | "Files" | "Git" | "Preview";

type CoreLoopPanelProps = {
  activeTab: CoreLoopTab | "Agent";
  onSelectTab: (tab: CoreLoopTab) => void;
  workspace: WorkspaceCard;
};

type CoreLoopStep = {
  action?: CoreLoopTab;
  detail: string;
  label: string;
  state: "ready" | "action" | "blocked";
};

export function CoreLoopPanel({
  activeTab,
  onSelectTab,
  workspace
}: CoreLoopPanelProps) {
  const hasContainer = Boolean(workspace.containerId);
  const isRunning = workspace.status === "RUNNING";

  const steps: CoreLoopStep[] = [
    {
      detail: isRunning
        ? "Container is running"
        : hasContainer
          ? "Start the workspace before using tools"
          : "Container is still pending",
      label: "Workspace",
      state: isRunning ? "ready" : hasContainer ? "action" : "blocked"
    },
    {
      action: "Terminal",
      detail: hasContainer ? "Open a shell in /workspace" : "Container required",
      label: "Terminal",
      state: hasContainer ? "ready" : "blocked"
    },
    {
      action: "Files",
      detail: hasContainer ? "Browse and edit project files" : "Container required",
      label: "Files",
      state: hasContainer ? "ready" : "blocked"
    },
    {
      action: "Git",
      detail: hasContainer ? "Review diffs and commit changes" : "Container required",
      label: "Git",
      state: hasContainer ? "ready" : "blocked"
    },
    {
      action: "Preview",
      detail: hasContainer ? "Expose a running dev server" : "Container required",
      label: "Preview",
      state: hasContainer ? "ready" : "blocked"
    },
    {
      detail: "Use Delete workspace from the page actions",
      label: "Cleanup",
      state: "action"
    }
  ];

  return (
    <section className="core-loop-panel" aria-label="Core dogfood loop">
      <div className="core-loop-header">
        <div>
          <h2>Core loop</h2>
          <p>Run, edit, review, preview, and clean up this workspace.</p>
        </div>
        <span className={isRunning ? "status-pill status-running" : "status-pill status-creating"}>
          {isRunning ? "ready" : workspace.status.toLowerCase()}
        </span>
      </div>

      <div className="core-loop-steps">
        {steps.map((step, index) => (
          <div className={`core-loop-step core-loop-step-${step.state}`} key={step.label}>
            <span className="core-loop-index">{index + 1}</span>
            <div>
              <strong>{step.label}</strong>
              <small>{step.detail}</small>
            </div>
            {step.action ? (
              <button
                className={activeTab === step.action ? "tiny-button active" : "tiny-button"}
                disabled={!hasContainer}
                onClick={() => onSelectTab(step.action)}
                type="button"
              >
                Open
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}
```

- [ ] **Step 2: Run focused typecheck**

Run: `pnpm --filter @sandpilot/web typecheck`

Expected: FAIL because `CoreLoopPanel` is not imported yet only if unused exports are disallowed; otherwise PASS.

## Task 2: Wire The Panel Into Tabs

**Files:**
- Modify: `apps/web/app/workspaces/[id]/workspace-tabs.tsx`

- [ ] **Step 1: Update tab typing and render the core loop panel**

Change `workspace-tabs.tsx` to import the component and render it above the tab list:

```tsx
import { CoreLoopPanel } from "./core-loop-panel";
```

Use the existing `WorkspaceTab` type and add:

```tsx
const coreLoopTabs = ["Terminal", "Files", "Git", "Preview"] as const;
type CoreLoopTab = (typeof coreLoopTabs)[number];
```

Render inside the returned section before `.workspace-tab-list`:

```tsx
<CoreLoopPanel
  activeTab={activeTab}
  onSelectTab={(tab: CoreLoopTab) => setActiveTab(tab)}
  workspace={workspace}
/>
```

- [ ] **Step 2: Run focused typecheck**

Run: `pnpm --filter @sandpilot/web typecheck`

Expected: PASS.

## Task 3: Style The Core Loop

**Files:**
- Modify: `apps/web/app/styles.css`

- [ ] **Step 1: Add desktop styles**

Add this CSS near the workspace tab styles:

```css
.core-loop-panel {
  display: grid;
  gap: 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  background: var(--surface);
  box-shadow: var(--shadow);
  padding: 16px;
}

.core-loop-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.core-loop-header p {
  margin-top: 6px;
  color: var(--muted);
  font-size: 0.92rem;
}

.core-loop-steps {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.core-loop-step {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  min-height: 72px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface-soft);
  padding: 10px;
}

.core-loop-index {
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  border-radius: 50%;
  background: #e0ecff;
  color: var(--blue);
  font-size: 0.8rem;
  font-weight: 860;
}

.core-loop-step strong,
.core-loop-step small {
  display: block;
}

.core-loop-step strong {
  color: var(--ink);
  font-size: 0.92rem;
}

.core-loop-step small {
  margin-top: 4px;
  color: var(--muted);
  font-size: 0.78rem;
  line-height: 1.35;
}

.core-loop-step-ready {
  border-color: #bbf7d0;
  background: #f0fdf4;
}

.core-loop-step-action {
  border-color: #fedf89;
  background: #fffbeb;
}

.core-loop-step-blocked {
  border-color: #e5e7eb;
  opacity: 0.75;
}

.tiny-button.active {
  border-color: var(--blue);
  background: #eff6ff;
  color: var(--blue);
}
```

- [ ] **Step 2: Add mobile styles**

Inside the existing mobile media query, add:

```css
.core-loop-header {
  display: grid;
}

.core-loop-steps {
  grid-template-columns: 1fr;
}

.core-loop-step {
  grid-template-columns: 28px minmax(0, 1fr) auto;
}
```

- [ ] **Step 3: Run web build**

Run: `pnpm --filter @sandpilot/web build`

Expected: PASS. If `apps/web/next-env.d.ts` changes from `.next/dev/types` to `.next/types`, restore that generated line before committing.

## Task 4: Verify And Commit

**Files:**
- Verify: `apps/web/app/workspaces/[id]/core-loop-panel.tsx`
- Verify: `apps/web/app/workspaces/[id]/workspace-tabs.tsx`
- Verify: `apps/web/app/styles.css`

- [ ] **Step 1: Run verification**

Run:

```bash
pnpm --filter @sandpilot/web typecheck
pnpm --filter @sandpilot/web build
pnpm lint
git diff --check
```

Expected: all commands exit 0.

- [ ] **Step 2: Commit**

Run:

```bash
git add apps/web/app/workspaces/[id]/core-loop-panel.tsx apps/web/app/workspaces/[id]/workspace-tabs.tsx apps/web/app/styles.css
git commit -m "feat(web): add workspace core loop panel"
```
