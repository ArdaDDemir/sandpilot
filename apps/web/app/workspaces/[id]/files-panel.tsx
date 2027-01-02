"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useState, useRef } from "react";
import { javascript } from "@codemirror/lang-javascript";
import {
  worktreeRoot,
  type WorkspaceFileEntry,
  type WorkspaceFileReadResponse,
  type WorkspaceFilesListResponse,
  type WorkspaceFileWriteResponse,
  type WorkspaceWorktreesResponse
} from "@sandpilot/shared";
import { apiUrl } from "../../api";
import { FolderSelect } from "./folder-select";

const CodeMirror = dynamic(() => import("@uiw/react-codemirror"), {
  ssr: false
});

type FilesPanelProps = {
  active: boolean;
  /** The folder of an agent, or null for the project folder. */
  folder: string | null;
  folders: WorkspaceWorktreesResponse | null;
  onFolder: (folder: string | null) => void;
  workspaceId: string;
};

const emptyStatus = "Select a file to preview or edit.";

const rootOf = (folder: string | null) =>
  folder ? `${worktreeRoot.replace("/workspace/", "")}/${folder}` : "";

const parentPathOf = (path: string) => {
  const parts = path.split("/").filter(Boolean);
  parts.pop();
  return parts.join("/");
};

const displayPath = (path: string) => {
  return path ? `/workspace/${path}` : "/workspace";
};

const formatBytes = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1_048_576
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1_048_576).toFixed(1)} MB`;

const fileLanguageExtensions = (path: string) => {
  if (/\.(js|jsx|ts|tsx|json|mjs|cjs)$/i.test(path)) {
    return [javascript({ jsx: true, typescript: /\.(ts|tsx)$/i.test(path) })];
  }

  return [];
};

export function FilesPanel({
  active,
  folder,
  folders,
  onFolder,
  workspaceId
}: FilesPanelProps) {
  const root = rootOf(folder);
  const [content, setContent] = useState("");
  const [currentPath, setCurrentPath] = useState(root);
  const [dirty, setDirty] = useState(false);
  const [entries, setEntries] = useState<WorkspaceFileEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [openFile, setOpenFile] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(emptyStatus);

  // Always current, unlike the value captured by a running save.
  const contentRef = useRef("");
  const directoryRequest = useRef(0);
  const fileRequest = useRef(0);
  const shownRoot = useRef(root);
  const [prefersDark, setPrefersDark] = useState(false);

  const extensions = useMemo(
    () => (openFile ? fileLanguageExtensions(openFile) : []),
    [openFile]
  );

  const discardMessage = `Discard unsaved changes to ${openFile ?? "this file"}?`;

  const loadDirectory = async (path: string) => {
    const request = ++directoryRequest.current;
    const isLatest = () => request === directoryRequest.current;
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

      if (!isLatest()) {
        return;
      }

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
    } catch {
      if (isLatest()) {
        setError("Failed to load files");
      }
    } finally {
      if (isLatest()) {
        setLoading(false);
      }
    }
  };

  const closeFile = () => {
    fileRequest.current += 1;
    contentRef.current = "";
    setContent("");
    setDirty(false);
    setOpenFile(null);
    setStatus(emptyStatus);
  };

  const changeFolder = (next: string | null) => {
    if (!dirty || window.confirm(discardMessage)) {
      closeFile();
      onFolder(next);
    }
  };

  const openTextFile = async (path: string) => {
    if (dirty && !window.confirm(discardMessage)) {
      return;
    }

    const request = ++fileRequest.current;
    const contentBefore = contentRef.current;
    // Another file can be chosen and typing goes on while this request runs.
    const isLatest = () =>
      request === fileRequest.current && contentRef.current === contentBefore;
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

      if (!isLatest()) {
        return;
      }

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
      contentRef.current = next.content;
      setContent(next.content);
      setDirty(false);
      setOpenFile(next.path);
      setStatus(formatBytes(next.size));
    } catch {
      if (isLatest()) {
        setError("Failed to open file");
        setStatus("Open failed");
      }
    }
  };

  const saveFile = async () => {
    if (!openFile) {
      return;
    }

    const savedContent = contentRef.current;
    setSaving(true);
    setError(null);

    try {
      const response = await fetch(
        `${apiUrl}/workspaces/${workspaceId}/files/write`,
        {
          body: JSON.stringify({
            content: savedContent,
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
      // Typing continues while the request runs.
      setDirty(contentRef.current !== savedContent);
      setStatus(`Saved ${formatBytes(saved.size)}`);
      await loadDirectory(currentPath);
    } catch {
      setError("Failed to save file");
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setPrefersDark(query.matches);

    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  // Git, the terminal or an agent may have changed files while another tab was open.
  useEffect(() => {
    if (!active) {
      return;
    }

    const isSameRoot = shownRoot.current === root;
    shownRoot.current = root;
    void loadDirectory(isSameRoot ? currentPath : root);

    if (openFile && !dirty) {
      // The Git tab and a removed folder change the folder as well.
      if (isSameRoot) {
        void openTextFile(openFile);
      } else {
        closeFile();
      }
    }
  }, [active, root, workspaceId]);

  useEffect(() => {
    if (!dirty) {
      return;
    }

    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    // Links inside the dashboard do not unload the page.
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element && event.target.closest("a[href]");

      if (link && !link.hasAttribute("target") && !window.confirm(discardMessage)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);

    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty, discardMessage]);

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

        <FolderSelect folder={folder} folders={folders} onChange={changeFolder} />

        {currentPath && currentPath !== root ? (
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
                    : formatBytes(entry.size ?? 0)}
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
            {saving ? "Saving..." : "Save"}
          </button>
        </div>

        {error ? <p className="form-error">{error}</p> : null}

        {openFile ? (
          <div className="code-editor-shell">
            <CodeMirror
              basicSetup
              extensions={extensions}
              height="100%"
              onChange={(value) => {
                contentRef.current = value;
                setContent(value);
                setDirty(true);
              }}
              theme={prefersDark ? "dark" : "light"}
              value={content}
            />
          </div>
        ) : (
          <div className="file-placeholder">
            <h2>No file selected</h2>
            <p>Choose a file to view or edit it.</p>
          </div>
        )}
      </div>
    </section>
  );
}
