"use client";

import { useEffect, useMemo, useState } from "react";
import type {
  GitChangedFile,
  WorkspaceGitCommandResult,
  WorkspaceGitDiffResponse,
  WorkspaceGitPushResponse,
  WorkspaceGitStatusResponse
} from "@sandpilot/shared";

type GitPanelProps = {
  workspaceId: string;
};

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

const errorMessageFrom = (body: unknown, fallback: string) => {
  if (!body || typeof body !== "object") {
    return fallback;
  }

  const error = (body as { error?: string | { message?: string } }).error;

  if (typeof error === "string") {
    return error;
  }

  return error?.message ?? fallback;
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

const diffLineClass = (line: string) => {
  if (line.startsWith("@@")) {
    return "diff-line diff-hunk";
  }

  if (line.startsWith("+") && !line.startsWith("+++")) {
    return "diff-line diff-added";
  }

  if (line.startsWith("-") && !line.startsWith("---")) {
    return "diff-line diff-removed";
  }

  return "diff-line";
};

export function GitPanel({ workspaceId }: GitPanelProps) {
  const [diff, setDiff] = useState<WorkspaceGitDiffResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [files, setFiles] = useState<GitChangedFile[]>([]);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [commitMessage, setCommitMessage] = useState("");
  const [commandResult, setCommandResult] = useState<string | null>(null);
  const [operation, setOperation] = useState<string | null>(null);
  const [pushBranch, setPushBranch] = useState("");
  const [pushRemote, setPushRemote] = useState("");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);

  const diffLines = useMemo(() => diff?.diff.split(/\r?\n/) ?? [], [diff]);
  const unstagedPaths = useMemo(
    () => files.filter((file) => file.unstaged).map((file) => file.path),
    [files]
  );

  const loadStatus = async () => {
    setError(null);
    setLoadingStatus(true);

    try {
      const response = await fetch(`${apiUrl}/workspaces/${workspaceId}/git/status`, {
        credentials: "include"
      });
      const body = (await response.json()) as
        | WorkspaceGitStatusResponse
        | { error?: string | { message?: string } };

      if (!response.ok) {
        setError(errorMessageFrom(body, "Failed to load git status"));
        return;
      }

      const next = body as WorkspaceGitStatusResponse;
      setFiles(next.files);

      if (next.files.length === 0) {
        setDiff(null);
        setSelectedPath(null);
        return;
      }

      if (selectedPath && !next.files.some((file) => file.path === selectedPath)) {
        setSelectedPath(null);
        setDiff(null);
      }
    } catch {
      setError("Failed to load git status");
    } finally {
      setLoadingStatus(false);
    }
  };

  const loadDiff = async (path: string | null) => {
    setError(null);
    setLoadingDiff(true);
    setSelectedPath(path);

    const query = path ? `?path=${encodeURIComponent(path)}` : "";

    try {
      const response = await fetch(
        `${apiUrl}/workspaces/${workspaceId}/git/diff${query}`,
        {
          credentials: "include"
        }
      );
      const body = (await response.json()) as
        | WorkspaceGitDiffResponse
        | { error?: string | { message?: string } };

      if (!response.ok) {
        setError(errorMessageFrom(body, "Failed to load git diff"));
        return;
      }

      setDiff(body as WorkspaceGitDiffResponse);
    } catch {
      setError("Failed to load git diff");
    } finally {
      setLoadingDiff(false);
    }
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
          body: JSON.stringify(payload),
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

      await loadStatus();

      if (selectedPath) {
        await loadDiff(selectedPath);
      } else if (diff) {
        await loadDiff(null);
      }
    } catch {
      setError(`Git ${action} failed`);
    } finally {
      setOperation(null);
    }
  };

  useEffect(() => {
    void loadStatus();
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
            onClick={() => loadStatus()}
            type="button"
          >
            Refresh
          </button>
        </div>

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
            <p className="file-empty">
              {loadingStatus ? "Loading changes..." : "No Git changes found."}
            </p>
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
                            paths: [file.path]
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
            className="primary-button"
            disabled={!commitMessage.trim() || operation !== null}
            type="submit"
          >
            Commit
          </button>
          <p className="helper-text">
            Commits require Git user.name and user.email to be configured inside
            the workspace.
          </p>
        </form>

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
        <div className="files-toolbar">
          <div>
            <h2>{selectedPath ?? "Diff"}</h2>
            <p>
              {loadingDiff
                ? "Loading diff..."
                : diff?.path
                  ? "Selected file"
                  : diff
                    ? "All tracked changes"
                    : "Select a changed file"}
            </p>
          </div>
        </div>

        {diff ? (
          diff.diff.trim().length > 0 ? (
            <pre className="diff-viewer" aria-label="Unified diff">
              {diffLines.map((line, index) => (
                <span className={diffLineClass(line)} key={`${index}:${line}`}>
                  {line || " "}
                </span>
              ))}
            </pre>
          ) : (
            <div className="file-placeholder">
              <h2>No diff output</h2>
              <p>Git did not return a tracked diff for this selection.</p>
            </div>
          )
        ) : (
          <div className="file-placeholder">
            <h2>Review changes</h2>
            <p>Choose a file to inspect its unified diff.</p>
          </div>
        )}
      </div>
    </section>
  );
}
