"use client";

import { useEffect, useState, type KeyboardEvent } from "react";
import type { WorkspaceCard } from "@sandpilot/shared";
import { Icon } from "../../icons";
import { PageHeader } from "../../page-header";
import { canStart, runLifecycleAction } from "../lifecycle";
import { WorkspaceStatusLabel } from "../status";
import { ActivityPanel } from "./activity-panel";
import { AgentPanel } from "./agent-panel";
import { reviewPromptFor, type DiffComment } from "./diff-model";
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
  // Kept here, because the Git and agent panels are removed when another tab opens.
  const [comments, setComments] = useState<DiffComment[]>([]);
  const [prompt, setPrompt] = useState("");
  const isRunning = workspace.status === "RUNNING";
  // These panels hold a live shell and unsaved edits, so they stay mounted once opened.
  const [opened, setOpened] = useState({ files: false, terminal: true });

  useEffect(() => {
    const fromHash = window.location.hash.slice(1);

    if (isTab(fromHash)) {
      setActiveTab(fromHash);
      setOpened({ files: fromHash === "files", terminal: fromHash === "terminal" });
    }

    // The service worker asks which tab is open, and opens the one of a notification.
    const answerServiceWorker = (event: MessageEvent) => {
      const { hash, type } = (event.data ?? {}) as { hash?: unknown; type?: unknown };

      if (type === "watching") {
        event.ports[0]?.postMessage(window.location.hash === hash);
        return;
      }

      const tab = typeof hash === "string" ? hash.slice(1) : "";

      if (type === "open" && isTab(tab)) {
        selectTab(tab);
      }
    };

    navigator.serviceWorker?.addEventListener("message", answerServiceWorker);

    return () =>
      navigator.serviceWorker?.removeEventListener("message", answerServiceWorker);
  }, []);

  // On a narrow screen the open tab can be outside the row.
  useEffect(() => {
    const tab = document.getElementById(`tab-${activeTab}`);
    const row = tab?.parentElement;

    if (tab && row) {
      const { left, right } = tab.getBoundingClientRect();
      const visible = row.getBoundingClientRect();
      row.scrollLeft += Math.max(0, right - visible.right) + Math.min(0, left - visible.left);
    }
  }, [activeTab]);

  const sendComments = () => {
    setPrompt((current) =>
      [current.trim(), reviewPromptFor(comments)].filter(Boolean).join("\n\n")
    );
    setComments([]);
    selectTab("agent");
  };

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
        tabs={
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
                <Icon name={tab} />
                {tabLabels[tab]}
              </button>
            ))}
          </div>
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
              <dt>Default branch</dt>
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
          <>
            {activeTab === "agent" ? (
              <AgentPanel
                onPromptChange={setPrompt}
                prompt={prompt}
                workspaceId={workspace.id}
              />
            ) : null}
            {activeTab === "git" ? (
              <GitPanel
                comments={comments}
                defaultBranch={workspace.defaultBranch}
                onCommentsChange={setComments}
                onSendComments={sendComments}
                workspaceId={workspace.id}
              />
            ) : null}
            {activeTab === "preview" ? <PreviewPanel workspaceId={workspace.id} /> : null}
          </>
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
