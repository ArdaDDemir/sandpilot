"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  AgentSessionCard,
  GitChangedFile,
  WorkspaceGitCommandResult,
  WorkspaceGitDiffResponse,
  WorkspaceGitPushResponse,
  WorkspaceGitStatusResponse,
  WorkspaceWorktreesResponse
} from "@sandpilot/shared";
import { apiUrl, errorMessageFrom } from "../../api";
import { BranchForms } from "./branch-forms";
import type { DiffComment } from "./diff-model";
import { DiffViewer } from "./diff-viewer";
import { FolderSelect } from "./folder-select";
import { PullRequestPanel } from "./pull-request-panel";

type GitPanelProps = {
  comments: DiffComment[];
  defaultBranch: string | null;
  /** The folder of an agent, or null for the project folder. */
  folder: string | null;
  folders: WorkspaceWorktreesResponse | null;
  onCommentsChange: (comments: DiffComment[]) => void;
  onFolder: (folder: string | null) => void;
  onSendComments: () => void;
  /** Hands a prompt to the agent that works in the folder. */
  onSendPrompt: (prompt: string) => void;
  /** The session that works in the folder. */
  session: AgentSessionCard | null;
  workspaceId: string;
};

const statusLabel = (file: GitChangedFile) => {
  if (file.staged && file.unstaged) {
    return `${file.status} staged + unstaged`;
  }

  if (file.staged) {
    return `${file.status} staged`;
  }

  return `${file.status} unstaged`;
};

export function GitPanel({
  comments,
  defaultBranch,
  folder,
  folders,
  onCommentsChange,
  onFolder,
  onSendComments,
  onSendPrompt,
  session,
  workspaceId
}: GitPanelProps) {
  const [diff, setDiff] = useState<WorkspaceGitDiffResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [files, setFiles] = useState<GitChangedFile[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [commitMessage, setCommitMessage] = useState("");
  const [commandResult, setCommandResult] = useState<string | null>(null);
  const [operation, setOperation] = useState<string | null>(null);
  const [pushBranch, setPushBranch] = useState("");
  const [pushRemote, setPushRemote] = useState("");
  const [revision, setRevision] = useState(0);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const diffRequest = useRef(0);

  const unstagedPaths = useMemo(
    () => files.filter((file) => file.unstaged).map((file) => file.path),
    [files]
  );

  const queryFor = (fields: Record<string, string | null>) =>
    new URLSearchParams(
      Object.entries({ ...fields, worktree: folder }).flatMap(([name, value]) =>
        value === null ? [] : [[name, value]]
      )
    );

  const failLoad = (message: string) => {
    setDiff(null);
    setError(message);
    setLoadFailed(true);
  };

  const loadStatus = async () => {
    setError(null);
    setLoadFailed(false);
    setLoadingStatus(true);

    try {
      const response = await fetch(
        `${apiUrl}/workspaces/${workspaceId}/git/status?${queryFor({})}`,
        {
          credentials: "include"
        }
      );
      const body = (await response.json()) as
        | WorkspaceGitStatusResponse
        | { error?: string | { message?: string } };

      if (!response.ok) {
        failLoad(errorMessageFrom(body, "Failed to load git status"));
        return null;
      }

      const next = body as WorkspaceGitStatusResponse;
      setFiles(next.files);
      return next.files;
    } catch {
      failLoad("Failed to load git status");
      return null;
    } finally {
      setLoadingStatus(false);
    }
  };

  const loadDiff = async (path: string | null) => {
    const request = ++diffRequest.current;
    const isLatest = () => request === diffRequest.current;

    setError(null);
    setLoadFailed(false);
    setLoadingDiff(true);
    setSelectedPath(path);

    try {
      const response = await fetch(
        `${apiUrl}/workspaces/${workspaceId}/git/diff?${queryFor({ path })}`,
        {
          credentials: "include"
        }
      );
      const body = (await response.json()) as
        | WorkspaceGitDiffResponse
        | { error?: string | { message?: string } };

      if (!isLatest()) {
        return;
      }

      if (!response.ok) {
        failLoad(errorMessageFrom(body, "Failed to load git diff"));
        return;
      }

      setDiff(body as WorkspaceGitDiffResponse);
    } catch {
      if (isLatest()) {
        failLoad("Failed to load git diff");
      }
    } finally {
      if (isLatest()) {
        setLoadingDiff(false);
      }
    }
  };

  /** Shows the diff of the file, or of all files when that one has no changes. */
  const loadChanges = async (path: string | null) => {
    const changed = await loadStatus();

    if (changed?.length) {
      await loadDiff(changed.some((file) => file.path === path) ? path : null);
    } else if (changed) {
      diffRequest.current += 1;
      setDiff(null);
      setLoadingDiff(false);
      setSelectedPath(null);
    }
  };

  const reload = async () => {
    setRevision((current) => current + 1);
    await loadChanges(selectedPath);
  };

  const formatCommandResult = (
    body: WorkspaceGitCommandResult | WorkspaceGitPushResponse,
    fallback: string
  ) => {
    const output = [body.stdout, body.stderr].filter(Boolean).join("\n").trim();

    if ("branch" in body) {
      return output || `Pushed ${body.remote}/${body.branch}.`;
    }

    return output || fallback;
  };

  const runGitCommand = async (
    action: "stage" | "unstage" | "commit" | "push",
    payload: Record<string, unknown>,
    successMessage: string
  ) => {
    setError(null);
    setCommandResult(null);
    setOperation(action);

    try {
      const response = await fetch(
        `${apiUrl}/workspaces/${workspaceId}/git/${action}`,
        {
          body: JSON.stringify({ ...payload, worktree: folder }),
          credentials: "include",
          headers: {
            "Content-Type": "application/json"
          },
          method: "POST"
        }
      );
      const body = (await response.json()) as
        | WorkspaceGitCommandResult
        | WorkspaceGitPushResponse
        | { error?: string | { message?: string } };

      if (!response.ok) {
        setError(errorMessageFrom(body, `Git ${action} failed`));
        return;
      }

      setCommandResult(
        formatCommandResult(
          body as WorkspaceGitCommandResult | WorkspaceGitPushResponse,
          successMessage
        )
      );

      if (action === "commit") {
        setCommitMessage("");
      }

      await reload();
    } catch {
      setError(`Git ${action} failed`);
    } finally {
      setOperation(null);
    }
  };

  useEffect(() => {
    void loadChanges(null);
  }, [workspaceId]);

  return (
    <section className="git-panel" aria-label="Workspace Git changes">
      <div className="git-sidebar">
        <div className="files-toolbar">
          <div>
            <h2>Git</h2>
            <p>{files.length === 1 ? "1 changed file" : `${files.length} changed files`}</p>
          </div>
          <button
            className="secondary-button"
            disabled={loadingStatus}
            onClick={() => void reload()}
            type="button"
          >
            Refresh
          </button>
        </div>

        <FolderSelect folder={folder} folders={folders} onChange={onFolder} />

        {error ? <p className="form-error">{error}</p> : null}
        {commandResult ? (
          <pre className="command-result" aria-label="Git command result">
            {commandResult}
          </pre>
        ) : null}

        <div className="git-actions">
          <button
            className="secondary-button"
            disabled={unstagedPaths.length === 0 || operation !== null}
            onClick={() =>
              runGitCommand(
                "stage",
                {
                  paths: unstagedPaths
                },
                "Staged all unstaged changes."
              )
            }
            type="button"
          >
            Stage all
          </button>
        </div>

        <button
          className={selectedPath === null ? "git-file-row active" : "git-file-row"}
          disabled={files.length === 0}
          onClick={() => loadDiff(null)}
          type="button"
        >
          <span>All changes</span>
          <small>{loadingDiff && selectedPath === null ? "loading" : "diff"}</small>
        </button>

        <div className="git-file-list" aria-busy={loadingStatus}>
          {files.length === 0 ? (
            error && !loadingStatus ? null : (
              <p className="file-empty">
                {loadingStatus ? "Loading changes..." : "No changes. The working tree is clean."}
              </p>
            )
          ) : (
            files.map((file) => (
              <div
                className={
                  selectedPath === file.path ? "git-file-row active" : "git-file-row"
                }
                key={file.path}
              >
                <button
                  className="git-file-pick"
                  onClick={() => loadDiff(file.path)}
                  type="button"
                >
                  <span>{file.path}</span>
                  <small>{statusLabel(file)}</small>
                </button>
                <div className="git-file-actions">
                  {file.unstaged ? (
                    <button
                      className="tiny-button"
                      disabled={operation !== null}
                      onClick={() =>
                        runGitCommand(
                          "stage",
                          {
                            paths: [file.path]
                          },
                          `Staged ${file.path}.`
                        )
                      }
                      type="button"
                    >
                      Stage
                    </button>
                  ) : null}
                  {file.staged ? (
                    <button
                      className="tiny-button"
                      disabled={operation !== null}
                      onClick={() =>
                        runGitCommand(
                          "unstage",
                          {
                            // A rename is two staged changes: the new path and the old one.
                            paths: file.originalPath
                              ? [file.path, file.originalPath]
                              : [file.path]
                          },
                          `Unstaged ${file.path}.`
                        )
                      }
                      type="button"
                    >
                      Unstage
                    </button>
                  ) : null}
                </div>
              </div>
            ))
          )}
        </div>

        <BranchForms
          defaultBranch={defaultBranch}
          disabled={operation !== null}
          folder={folder}
          folders={folders}
          onChanged={() => void reload()}
          onError={setError}
          revision={revision}
          session={session}
          workspaceId={workspaceId}
        >
          <form
            className="git-command-form"
            onSubmit={(event) => {
              event.preventDefault();
              void runGitCommand(
                "commit",
                {
                  message: commitMessage
                },
                "Committed staged changes."
              );
            }}
          >
            <label>
              Commit message
              <textarea
                minLength={1}
                maxLength={500}
                onChange={(event) => setCommitMessage(event.target.value)}
                placeholder="Describe the change"
                required
                rows={3}
                value={commitMessage}
              />
            </label>
            <button
              disabled={!commitMessage.trim() || operation !== null}
              type="submit"
            >
              Commit
            </button>
            <p className="helper-text">
              Set Git user.name and user.email in the terminal before your first
              commit.
            </p>
          </form>
        </BranchForms>

        <form
          className="git-command-form"
          onSubmit={(event) => {
            event.preventDefault();
            void runGitCommand(
              "push",
              {
                branch: pushBranch || undefined,
                remote: pushRemote || undefined
              },
              "Pushed current branch."
            );
          }}
        >
          <label>
            Remote
            <input
              onChange={(event) => setPushRemote(event.target.value)}
              placeholder="origin"
              value={pushRemote}
            />
          </label>
          <label>
            Branch
            <input
              onChange={(event) => setPushBranch(event.target.value)}
              placeholder="current branch"
              value={pushBranch}
            />
          </label>
          <button
            className="secondary-button"
            disabled={operation !== null}
            type="submit"
          >
            Push
          </button>
        </form>
      </div>

      <div className="git-diff-panel">
        <PullRequestPanel
          folder={folder}
          onSend={onSendPrompt}
          revision={revision}
          workspaceId={workspaceId}
        />
        <div className="files-toolbar">
          <div>
            <h2>{selectedPath ?? "All changes"}</h2>
            <p>
              {loadingDiff || loadingStatus
                ? "Loading diff..."
                : diff?.path
                  ? "Selected file"
                  : diff
                    ? files.some((file) => file.status === "untracked")
                      ? "Choose a new file in the list to see it"
                      : "Every changed file"
                    : loadFailed
                      ? "Not loaded"
                      : "Nothing to review"}
            </p>
          </div>
          {comments.length > 0 ? (
            <div className="provider-actions">
              <button
                className="secondary-button"
                onClick={() => onCommentsChange([])}
                type="button"
              >
                Discard
              </button>
              <button onClick={onSendComments} type="button">
                {comments.length === 1
                  ? "Send 1 comment to the agent"
                  : `Send ${comments.length} comments to the agent`}
              </button>
            </div>
          ) : diff?.diff.trim() ? (
            <p>Select a line number to comment.</p>
          ) : null}
        </div>

        {diff ? (
          diff.diff.trim().length > 0 ? (
            <DiffViewer
              comments={comments}
              diff={diff.diff}
              fileNamed={diff.path !== null}
              key={diff.path}
              onChange={onCommentsChange}
            />
          ) : (
            <div className="file-placeholder">
              <h2>No diff output</h2>
              <p>New files are not part of this diff. Choose one in the list to see it.</p>
            </div>
          )
        ) : (
          <div className="file-placeholder">
            <h2>
              {loadingDiff || loadingStatus
                ? "Loading changes"
                : loadFailed
                  ? "The changes did not load"
                  : "No changes"}
            </h2>
            <p>
              {loadFailed
                ? "Choose Refresh to try again."
                : "What you or an agent change in this workspace appears here."}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
