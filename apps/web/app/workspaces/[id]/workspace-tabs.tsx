"use client";

import { useState } from "react";
import type { WorkspaceCard } from "@sandpilot/shared";
import { ActivityPanel } from "./activity-panel";
import { AgentPanel } from "./agent-panel";
import { CoreLoopPanel, type CoreLoopTab } from "./core-loop-panel";
import { FilesPanel } from "./files-panel";
import { GitPanel } from "./git-panel";
import { PreviewPanel } from "./preview-panel";
import { TerminalPanel } from "./terminal-panel";

type WorkspaceTabsProps = {
  workspace: WorkspaceCard;
};

const tabs = ["Terminal", "Agent", "Files", "Git", "Preview", "Activity"] as const;
type WorkspaceTab = (typeof tabs)[number];

export function WorkspaceTabs({ workspace }: WorkspaceTabsProps) {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("Terminal");

  return (
    <section className="workspace-tabs" aria-label="Workspace tools">
      <CoreLoopPanel
        activeTab={activeTab}
        onSelectTab={(tab: CoreLoopTab) => setActiveTab(tab)}
        workspace={workspace}
      />

      <div className="workspace-tab-list" role="tablist">
        {tabs.map((tab) => (
          <button
            aria-selected={activeTab === tab}
            className={activeTab === tab ? "tab-button active" : "tab-button"}
            key={tab}
            onClick={() => setActiveTab(tab)}
            role="tab"
            type="button"
          >
            {tab}
          </button>
        ))}
      </div>

      {activeTab === "Terminal" ? (
        workspace.containerId ? (
          <TerminalPanel workspaceId={workspace.id} />
        ) : (
          <Placeholder title="Terminal" text="Container pending" />
        )
      ) : null}

      {activeTab === "Agent" ? (
        workspace.containerId ? (
          <AgentPanel workspaceId={workspace.id} />
        ) : (
          <Placeholder title="Agent" text="Container pending" />
        )
      ) : null}

      {activeTab === "Files" ? <FilesPanel workspaceId={workspace.id} /> : null}
      {activeTab === "Git" ? <GitPanel workspaceId={workspace.id} /> : null}
      {activeTab === "Preview" ? (
        <PreviewPanel workspaceId={workspace.id} />
      ) : null}
      {activeTab === "Activity" ? <ActivityPanel workspaceId={workspace.id} /> : null}
    </section>
  );
}

function Placeholder({ text, title }: { text: string; title: string }) {
  return (
    <section className="terminal-panel" aria-label={title}>
      <div className="terminal-toolbar">
        <div>
          <h2>{title}</h2>
          <p>{text}</p>
        </div>
      </div>
    </section>
  );
}
