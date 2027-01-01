"use client";

import { useEffect, useState, type KeyboardEvent } from "react";
import type { WorkspaceCard } from "@sandpilot/shared";
import { PageHeader } from "../../page-header";
import { canStart, runLifecycleAction } from "../lifecycle";
import { WorkspaceStatusLabel } from "../status";
import { ActivityPanel } from "./activity-panel";
import { AgentPanel } from "./agent-panel";
import { DeleteWorkspaceButton } from "./delete-workspace-button";
import { FilesPanel } from "./files-panel";
import { GitPanel } from "./git-panel";
import { PreviewPanel } from "./preview-panel";
import { TerminalPanel } from "./terminal-panel";

const tabs = ["terminal", "agent", "files", "git", "preview", "activity"] as const;
type WorkspaceTab = (typeof tabs)[number];

const tabLabels: Record<WorkspaceTab, string> = {
  activity: "Activity",
  agent: "Agent",
  files: "Files",
  git: "Git",
  preview: "Preview",
  terminal: "Terminal"
};

const isTab = (value: string): value is WorkspaceTab =>
  (tabs as readonly string[]).includes(value);

export function WorkspaceView({
  initialWorkspace
}: {
  initialWorkspace: WorkspaceCard;
}) {
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("terminal");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isRunning = workspace.status === "RUNNING";
  // These panels hold a live shell and unsaved edits, so they stay mounted once opened.
  const [opened, setOpened] = useState({ files: false, terminal: true });

  useEffect(() => {
    const fromHash = window.location.hash.slice(1);

    if (isTab(fromHash)) {
      setActiveTab(fromHash);
      setOpened({ files: fromHash === "files", terminal: fromHash === "terminal" });
    }
  }, []);

  const selectTab = (tab: WorkspaceTab) => {
    setActiveTab(tab);

    if (tab === "files" || tab === "terminal") {
      setOpened((current) => ({ ...current, [tab]: true }));
    }

    window.history.replaceState(window.history.state, "", `#${tab}`);
  };

  const moveTab = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = tabs.indexOf(activeTab);
    const next = {
      ArrowLeft: tabs.at(index - 1),
      ArrowRight: tabs[(index + 1) % tabs.length],
      End: tabs.at(-1),
      Home: tabs[0]
    }[event.key];

    if (next) {
      event.preventDefault();
      selectTab(next);
      document.getElementById(`tab-${next}`)?.focus();
    }
  };

  const runAction = async (action: "start" | "stop") => {
    setError(null);
    setPending(true);
    const result = await runLifecycleAction(workspace.id, action);
    setPending(false);

    if ("error" in result) {
      setError(result.error);
      return;
    }

    setWorkspace(result.workspace);
  };

  const startButton = canStart(workspace) ? (
    <button disabled={pending} onClick={() => runAction("start")} type="button">
      {pending ? "Starting..." : "Start workspace"}
    </button>
  ) : null;

  return (
    <>
      <PageHeader
        actions={
          <>
            {isRunning ? (
              <button
                className="secondary-button"
                disabled={pending}
                onClick={() => runAction("stop")}
                type="button"
              >
                {pending ? "Stopping..." : "Stop workspace"}
              </button>
            ) : null}
            <DeleteWorkspaceButton
              workspaceId={workspace.id}
              workspaceName={workspace.name}
            />
          </>
        }
        title={workspace.name}
      >
        <dl className="facts">
          <div>
            <dt>Status</dt>
            <dd>
              <WorkspaceStatusLabel status={workspace.status} />
            </dd>
          </div>
          <div>
            <dt>Repository</dt>
            <dd>{workspace.repoUrl ?? "None"}</dd>
          </div>
          {workspace.defaultBranch ? (
            <div>
              <dt>Branch</dt>
              <dd>{workspace.defaultBranch}</dd>
            </div>
          ) : null}
          {workspace.containerId ? (
            <div>
              <dt>Container</dt>
              <dd title={workspace.containerId}>
                <code>{workspace.containerId.slice(0, 12)}</code>
              </dd>
            </div>
          ) : null}
        </dl>
      </PageHeader>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      <div
        aria-label="Workspace tools"
        className="tabs"
        onKeyDown={moveTab}
        role="tablist"
      >
        {tabs.map((tab) => (
          <button
            aria-controls="workspace-tool"
            aria-selected={activeTab === tab}
            id={`tab-${tab}`}
            key={tab}
            onClick={() => selectTab(tab)}
            role="tab"
            tabIndex={activeTab === tab ? 0 : -1}
            type="button"
          >
            {tabLabels[tab]}
          </button>
        ))}
      </div>

      <div aria-labelledby={`tab-${activeTab}`} id="workspace-tool" role="tabpanel">
        {isRunning && opened.terminal ? (
          <div hidden={activeTab !== "terminal"}>
            <TerminalPanel workspaceId={workspace.id} />
          </div>
        ) : null}
        {opened.files ? (
          <div hidden={activeTab !== "files" || !isRunning}>
            <FilesPanel
              active={activeTab === "files" && isRunning}
              workspaceId={workspace.id}
            />
          </div>
        ) : null}
        {activeTab === "activity" ? (
          <ActivityPanel workspaceId={workspace.id} />
        ) : isRunning ? (
          <WorkspaceTool tab={activeTab} workspaceId={workspace.id} />
        ) : (
          <div className="empty">
            <h2>{workspace.containerId ? "This workspace is stopped" : "No container"}</h2>
            <p>
              {workspace.containerId
                ? "Start it to use the terminal, files, Git and previews. Your files are kept while it is stopped."
                : "The container was not created. Delete this workspace and create it again."}
            </p>
            {startButton}
          </div>
        )}
      </div>
    </>
  );
}

function WorkspaceTool({
  tab,
  workspaceId
}: {
  tab: WorkspaceTab;
  workspaceId: string;
}) {
  switch (tab) {
    case "agent":
      return <AgentPanel workspaceId={workspaceId} />;
    case "git":
      return <GitPanel workspaceId={workspaceId} />;
    case "preview":
      return <PreviewPanel workspaceId={workspaceId} />;
    default:
      return null;
  }
}
