import type { WorkspaceCard } from "@sandpilot/shared";

export type CoreLoopTab = "Terminal" | "Files" | "Git" | "Preview";

export type CoreLoopStep = {
  action?: CoreLoopTab;
  detail: string;
  label: string;
  state: "ready" | "action" | "blocked";
};

export const buildCoreLoopSteps = (workspace: WorkspaceCard): CoreLoopStep[] => {
  const hasContainer = Boolean(workspace.containerId);
  const isRunning = workspace.status === "RUNNING";

  return [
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
};
