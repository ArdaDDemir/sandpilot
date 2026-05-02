"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import { javascript } from "@codemirror/lang-javascript";
import type {
  WorkspaceFileEntry,
  WorkspaceFileReadResponse,
  WorkspaceFilesListResponse,
  WorkspaceFileWriteResponse
} from "@sandpilot/shared";

const CodeMirror = dynamic(() => import("@uiw/react-codemirror"), {
  ssr: false
});

type FilesPanelProps = {
  workspaceId: string;
};

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

const parentPathOf = (path: string) => {
  const parts = path.split("/").filter(Boolean);
  parts.pop();
  return parts.join("/");
};

const displayPath = (path: string) => {
  return path ? `/${path}` : "/workspace";
};

const fileLanguageExtensions = (path: string) => {
  if (/\.(js|jsx|ts|tsx|json|mjs|cjs)$/i.test(path)) {
    return [javascript({ jsx: true, typescript: /\.(ts|tsx)$/i.test(path) })];
  }

  return [];
};

export function FilesPanel({ workspaceId }: FilesPanelProps) {
  const [content, setContent] = useState("");
  const [currentPath, setCurrentPath] = useState("");
  const [dirty, setDirty] = useState(false);
  const [entries, setEntries] = useState<WorkspaceFileEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [openFile, setOpenFile] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("Select a file to preview or edit.");

  const extensions = useMemo(
    () => (openFile ? fileLanguageExtensions(openFile) : []),
    [openFile]
  );

  const loadDirectory = async (path: string) => {
    setError(null);
    setLoading(true);

    try {
      const response = await fetch(
        `${apiUrl}/workspaces/${workspaceId}/files?path=${encodeURIComponent(path)}`,
        {
          credentials: "include"
        }
      );
      const body = (await response.json()) as
        | WorkspaceFilesListResponse
        | { error?: string | { message?: string } };

      if (!response.ok) {
        const errorBody = body as { error?: string | { message?: string } };
        setError(
          typeof errorBody.error === "string"
            ? errorBody.error
            : errorBody.error?.message ?? "Failed to load files"
        );
        return;
      }

      const next = body as WorkspaceFilesListResponse;
      setCurrentPath(next.path);
      setEntries(next.entries);
    } finally {
      setLoading(false);
    }
  };

  const openTextFile = async (path: string) => {
    setError(null);
    setStatus("Opening file...");

    try {
      const response = await fetch(
        `${apiUrl}/workspaces/${workspaceId}/files/read?path=${encodeURIComponent(path)}`,
        {
          credentials: "include"
        }
      );
      const body = (await response.json()) as
        | WorkspaceFileReadResponse
        | { error?: string | { message?: string } };

      if (!response.ok) {
        const errorBody = body as { error?: string | { message?: string } };
        setError(
          typeof errorBody.error === "string"
            ? errorBody.error
            : errorBody.error?.message ?? "Failed to open file"
        );
        setStatus("Open failed");
        return;
      }

      const next = body as WorkspaceFileReadResponse;
      setContent(next.content);
      setDirty(false);
      setOpenFile(next.path);
      setStatus(`${next.size} bytes`);
    } catch {
      setError("Failed to open file");
      setStatus("Open failed");
    }
  };

  const saveFile = async () => {
    if (!openFile) {
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const response = await fetch(
        `${apiUrl}/workspaces/${workspaceId}/files/write`,
        {
          body: JSON.stringify({
            content,
            path: openFile
          }),
          credentials: "include",
          headers: {
            "Content-Type": "application/json"
          },
          method: "PUT"
        }
      );
      const body = (await response.json()) as
        | WorkspaceFileWriteResponse
        | { error?: string | { message?: string } };

      if (!response.ok) {
        const errorBody = body as { error?: string | { message?: string } };
        setError(
          typeof errorBody.error === "string"
            ? errorBody.error
            : errorBody.error?.message ?? "Failed to save file"
        );
        return;
      }

      const saved = body as WorkspaceFileWriteResponse;
      setDirty(false);
      setStatus(`Saved ${saved.size} bytes`);
      await loadDirectory(currentPath);
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    void loadDirectory("");
  }, [workspaceId]);

  return (
    <section className="files-panel" aria-label="Workspace files">
      <div className="files-sidebar">
        <div className="files-toolbar">
          <div>
            <h2>Files</h2>
            <p>{displayPath(currentPath)}</p>
          </div>
          <button
            className="secondary-button"
            disabled={loading}
            onClick={() => loadDirectory(currentPath)}
            type="button"
          >
            Refresh
          </button>
        </div>

        {currentPath ? (
          <button
            className="file-row file-directory"
            onClick={() => loadDirectory(parentPathOf(currentPath))}
            type="button"
          >
            ..
          </button>
        ) : null}

        <div className="file-list" aria-busy={loading}>
          {entries.length === 0 ? (
            <p className="file-empty">{loading ? "Loading..." : "No files found."}</p>
          ) : (
            entries.map((entry) => (
              <button
                className={
                  entry.type === "directory"
                    ? "file-row file-directory"
                    : "file-row file-document"
                }
                key={`${entry.type}:${entry.path}`}
                onClick={() => {
                  if (entry.type === "directory") {
                    void loadDirectory(entry.path);
                    return;
                  }

                  void openTextFile(entry.path);
                }}
                type="button"
              >
                <span>{entry.name}</span>
                <small>
                  {entry.type === "directory"
                    ? "folder"
                    : `${entry.size ?? 0} bytes`}
                </small>
              </button>
            ))
          )}
        </div>
      </div>

      <div className="file-editor-panel">
        <div className="files-toolbar">
          <div>
            <h2>{openFile ? displayPath(openFile) : "Editor"}</h2>
            <p>{dirty ? "Unsaved changes" : status}</p>
          </div>
          <button disabled={!openFile || !dirty || saving} onClick={saveFile} type="button">
            {saving ? "Saving" : "Save"}
          </button>
        </div>

        {error ? <p className="form-error">{error}</p> : null}

        {openFile ? (
          <div className="code-editor-shell">
            <CodeMirror
              basicSetup
              extensions={extensions}
              height="520px"
              onChange={(value) => {
                setContent(value);
                setDirty(true);
              }}
              theme="light"
              value={content}
            />
          </div>
        ) : (
          <div className="file-placeholder">
            <h2>No file selected</h2>
            <p>Choose a text file from the explorer.</p>
          </div>
        )}
      </div>
    </section>
  );
}
