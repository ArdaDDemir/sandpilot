"use client";

import dynamic from "next/dynamic";
import { useEffect, useState, type KeyboardEvent } from "react";
import type { WorkspaceCard } from "@sandpilot/shared";
import { Icon } from "../../icons";
import { PageHeader } from "../../page-header";
import { canStart, runLifecycleAction } from "../lifecycle";
import { WorkspaceStatusLabel } from "../status";
import { ActivityPanel } from "./activity-panel";
import { reviewPromptFor, type DiffComment } from "./diff-model";
import { DeleteWorkspaceButton } from "./delete-workspace-button";
import { FilesPanel } from "./files-panel";
import { GitPanel } from "./git-panel";
import { emptySessionForm, newSessionDraft, type ChangeDraft } from "./new-session-form";
import { NetworkPanel } from "./network-panel";
import { PreviewPanel } from "./preview-panel";
import { firstSession, sessionIn } from "./session-model";
import { TerminalPanel } from "./terminal-panel";
import { useAgentSessions } from "./use-agent-sessions";
import { hashFor, locationFrom, tabs, type WorkspaceTab } from "./workspace-location";

const AgentPanel = dynamic(() => import("./agent-panel").then((module) => module.AgentPanel), {
  loading: () => <p role="status">Loading sessions...</p>
});

const tabLabels: Record<WorkspaceTab, string> = {
  activity: "Activity",
  agent: "Agent",
  files: "Files",
  git: "Git",
  network: "Network",
  preview: "Preview",
  terminal: "Terminal"
};

const projectFolder = "";

export function WorkspaceView({
  initialWorkspace
}: {
  initialWorkspace: WorkspaceCard;
}) {
  const [workspace, setWorkspace] = useState(initialWorkspace);
  /** Null until the address or the user chooses one. */
  const [chosenTab, setChosenTab] = useState<WorkspaceTab | null>(null);
  const activeTab = chosenTab ?? "terminal";
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isRunning = workspace.status === "RUNNING";
  const agents = useAgentSessions(workspace.id, isRunning);
  const { folders, refreshFolders, sessions } = agents;
  // What is typed stays when another tab opens or the workspace stops.
  const [comments, setComments] = useState<Record<string, DiffComment[]>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [form, setForm] = useState(emptySessionForm);
  const [linkedSession, setLinkedSession] = useState<string | null>(null);
  /** The folder of an agent, or null for the project folder. */
  const [wantedFolder, setFolder] = useState<string | null>(null);
  /** Null for a new session, and undefined until one is chosen. */
  const [wantedSession, setSession] = useState<string | null | undefined>();
  // These panels hold a live shell or unsaved edits, so they stay mounted once opened.
  const [opened, setOpened] = useState({ agent: false, files: false, terminal: true });

  const folder = folders?.worktrees.some(({ name }) => name === wantedFolder)
    ? wantedFolder
    : null;
  const folderComments = comments[folder ?? projectFolder] ?? [];
  const questions = isRunning
    ? (sessions?.filter(({ activity }) => activity === "ASKING").length ?? 0)
    : 0;
  const sessionId = !sessions
    ? undefined
    : wantedSession === null || sessions.some(({ id }) => id === wantedSession)
      ? wantedSession
      : (firstSession(sessions)?.id ?? null);

  useEffect(() => {
    const open = (hash: unknown) => {
      const location = locationFrom(hash);

      if (!location) {
        return;
      }

      selectTab(location.tab);

      if (location.sessionId) {
        setLinkedSession(location.sessionId);
        setSession(location.sessionId);
        // It may have started on another device.
        void agents.refresh();
      }
    };

    if (locationFrom(window.location.hash)) {
      setOpened({ agent: false, files: false, terminal: false });
      open(window.location.hash);
    }

    // The service worker asks what is open, and opens the session of a notification.
    const answerServiceWorker = (event: MessageEvent) => {
      const { hash, type } = (event.data ?? {}) as { hash?: unknown; type?: unknown };

      if (type === "watching") {
        event.ports[0]?.postMessage(window.location.hash === hash);
        return;
      }

      if (type === "open") {
        open(hash);
      }
    };

    // The address of a session can also be pasted into the open page.
    const openAddress = () => open(window.location.hash);

    navigator.serviceWorker?.addEventListener("message", answerServiceWorker);
    window.addEventListener("hashchange", openAddress);

    return () => {
      navigator.serviceWorker?.removeEventListener("message", answerServiceWorker);
      window.removeEventListener("hashchange", openAddress);
    };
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

  // A session that starts on another device must not replace the one on the screen.
  useEffect(() => {
    if (sessionId !== undefined && wantedSession === undefined) {
      setSession(sessionId);
    }
  }, [sessionId, wantedSession]);

  useEffect(() => {
    if (chosenTab) {
      const hash = hashFor(chosenTab, sessionId ?? wantedSession);
      window.history.replaceState(window.history.state, "", hash);
    }
  }, [chosenTab, sessionId, wantedSession]);

  // Agents and the terminal can add folders and branches.
  useEffect(() => {
    if (isRunning && ["agent", "files", "git", "preview"].includes(activeTab)) {
      void refreshFolders();
    }
  }, [activeTab, isRunning, refreshFolders]);

  const changeDraft: ChangeDraft = (key, change) =>
    setDrafts((current) => ({ ...current, [key]: change(current[key] ?? "") }));

  const changeComments = (next: DiffComment[]) =>
    setComments((current) => ({ ...current, [folder ?? projectFolder]: next }));

  /** The prompt goes to the agent that works in the folder, or to a new one there. */
  const sendPrompt = (prompt: string) => {
    const session = sessionIn(sessions ?? [], folder);

    if (!session) {
      // The task can have the text of an issue already, which keeps its warning.
      setForm((current) => ({
        ...current,
        branch: folders?.worktrees.find(({ name }) => name === folder)?.branch ?? null,
        place: folder ? "branch" : "project"
      }));
    }

    changeDraft(session?.id ?? newSessionDraft, (draft) =>
      [draft.trim(), prompt].filter(Boolean).join("\n\n")
    );
    setSession(session?.id ?? null);
    selectTab("agent");
  };

  const sendComments = () => {
    sendPrompt(reviewPromptFor(folderComments));
    changeComments([]);
  };

  const selectTab = (tab: WorkspaceTab) => {
    setChosenTab(tab);

    if (tab === "agent" || tab === "files" || tab === "terminal") {
      setOpened((current) => ({ ...current, [tab]: true }));
    }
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
                {tab === "agent" && questions > 0 ? (
                  <span
                    aria-label={questions === 1 ? "1 question" : `${questions} questions`}
                    className="tab-count"
                    role="img"
                  >
                    {questions}
                  </span>
                ) : null}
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
        {isRunning && opened.agent ? (
          <div hidden={activeTab !== "agent"}>
            <AgentPanel
              agents={agents}
              drafts={drafts}
              form={form}
              isVisible={activeTab === "agent"}
              linkedId={linkedSession}
              onDraft={changeDraft}
              onForm={setForm}
              onReview={(next) => {
                setFolder(next);
                selectTab("git");
              }}
              onSelect={setSession}
              selectedId={sessionId}
              workspaceId={workspace.id}
            />
          </div>
        ) : null}
        {opened.files ? (
          <div hidden={activeTab !== "files" || !isRunning}>
            <FilesPanel
              active={activeTab === "files" && isRunning}
              folder={folder}
              folders={folders}
              onFolder={setFolder}
              workspaceId={workspace.id}
            />
          </div>
        ) : null}
        {activeTab === "activity" ? (
          <ActivityPanel workspaceId={workspace.id} />
        ) : activeTab === "network" && workspace.containerId ? (
          <NetworkPanel workspaceId={workspace.id} />
        ) : isRunning ? (
          <>
            {activeTab === "git" ? (
              <GitPanel
                comments={folderComments}
                defaultBranch={workspace.defaultBranch}
                folder={folder}
                folders={folders}
                key={folder}
                onCommentsChange={changeComments}
                onFolder={setFolder}
                onSendComments={sendComments}
                onSendPrompt={sendPrompt}
                session={sessionIn(sessions ?? [], folder)}
                workspaceId={workspace.id}
              />
            ) : null}
            {activeTab === "preview" ? (
              <PreviewPanel folders={folders} workspaceId={workspace.id} />
            ) : null}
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
