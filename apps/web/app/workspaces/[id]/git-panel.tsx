"use client";

import { useEffect, useMemo, useState } from "react";
import type {
  GitChangedFile,
  WorkspaceGitDiffResponse,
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
  const [selectedPath, setSelectedPath] = useState<string | null>(null);

  const diffLines = useMemo(() => diff?.diff.split(/\r?\n/) ?? [], [diff]);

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
              <button
                className={
                  selectedPath === file.path ? "git-file-row active" : "git-file-row"
                }
                key={file.path}
                onClick={() => loadDiff(file.path)}
                type="button"
              >
                <span>{file.path}</span>
                <small>{statusLabel(file)}</small>
              </button>
            ))
          )}
        </div>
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
