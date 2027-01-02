"use client";

import { useEffect, useRef, useState } from "react";
import type {
  ListeningPort,
  ListeningPortsResponse,
  PreviewPortCard,
  PreviewPortResponse,
  PreviewPortsResponse,
  WorkspaceWorktreesResponse
} from "@sandpilot/shared";
import { callApi } from "../../api";
import { createPoller } from "./poller";
import { previewRowsFrom } from "./preview-model";

const refreshMs = 4_000;

type PreviewPanelProps = {
  folders: WorkspaceWorktreesResponse | null;
  workspaceId: string;
};

export function PreviewPanel({ folders, workspaceId }: PreviewPanelProps) {
  const [error, setError] = useState<string | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [openingPort, setOpeningPort] = useState<number | null>(null);
  const [otherPort, setOtherPort] = useState("");
  /** Null when the workspace cannot list them. */
  const [ports, setPorts] = useState<ListeningPort[] | null>(null);
  const [previews, setPreviews] = useState<PreviewPortCard[]>([]);
  const [selectedPort, setSelectedPort] = useState<number | null>(null);
  const poller = useRef<ReturnType<typeof createPoller> | null>(null);

  const path = `/workspaces/${workspaceId}/preview-ports`;
  const rows = previewRowsFrom(ports, previews);
  const opened = rows.filter(({ preview }) => preview);
  const selected =
    opened.find(({ port }) => port === selectedPort) ??
    opened.find(({ isRunning }) => isRunning) ??
    opened[0];

  const loadPreviews = async () => {
    const result = await callApi<PreviewPortsResponse>(path, "The previews could not be loaded");

    if (result.ok) {
      setPreviews(result.value.previewPorts);
    } else {
      setError(result.message);
    }
  };

  // A server that starts or stops in the workspace shows up by itself.
  useEffect(() => {
    let isCurrent = true;
    const created = createPoller(async () => {
      if (!document.hidden) {
        const result = await callApi<ListeningPortsResponse>(
          `/workspaces/${workspaceId}/listening-ports`,
          "The running servers could not be loaded"
        );

        if (isCurrent) {
          // A failed request says nothing about the servers, so the last list stays.
          if (result.ok) {
            setPorts(result.value.ports);
          }

          setIsLoaded(true);
        }
      }

      return refreshMs;
    });

    poller.current = created;
    created.poke();
    void loadPreviews();

    return () => {
      isCurrent = false;
      created.stop();
    };
  }, [workspaceId]);

  const open = async (port: number) => {
    setError(null);
    setOpeningPort(port);
    const result = await callApi<PreviewPortResponse>(path, `Port ${port} could not be opened`, {
      body: { internalPort: port }
    });
    setOpeningPort(null);

    if (!result.ok) {
      setError(result.message);
      return;
    }

    const { previewPort } = result.value;
    setOtherPort("");
    setPreviews((current) => [
      ...current.filter(({ id }) => id !== previewPort.id),
      previewPort
    ]);
    setSelectedPort(port);
    poller.current?.poke();
  };

  const remove = async (previewId: string) => {
    setError(null);
    const result = await callApi(`${path}/${previewId}`, "The preview could not be removed", {
      method: "DELETE"
    });

    if (!result.ok) {
      setError(result.message);
      return;
    }

    setSelectedPort(null);
    await loadPreviews();
  };

  const placeOf = (worktree: string | null) =>
    worktree === null
      ? null
      : (folders?.worktrees.find(({ name }) => name === worktree)?.branch ?? worktree);

  return (
    <section className="preview-panel" aria-label="Workspace previews">
      <div className="preview-controls">
        <div>
          <h2>Preview</h2>
          <p>Servers that run in this workspace.</p>
        </div>

        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="preview-list" aria-busy={!isLoaded}>
          {rows.length === 0 ? (
            <p className="file-empty">
              {!isLoaded
                ? "Looking for servers..."
                : ports
                  ? "No server is running. Start one in the terminal, or ask an agent to. It appears here by itself."
                  : "This workspace cannot list its servers. Enter the port below."}
            </p>
          ) : (
            rows.map(({ isRunning, port, preview, program, worktree }) => (
              <button
                aria-current={selected?.port === port ? "true" : undefined}
                className={selected?.port === port ? "preview-row active" : "preview-row"}
                disabled={openingPort !== null}
                key={port}
                onClick={() => (preview ? setSelectedPort(port) : void open(port))}
                type="button"
              >
                <span>
                  {port}
                  {program || worktree ? (
                    <small>
                      {[program, placeOf(worktree)].filter(Boolean).join(" in ")}
                    </small>
                  ) : null}
                </span>
                <small>
                  {openingPort === port
                    ? "Opening..."
                    : !isRunning
                      ? "Stopped"
                      : preview
                        ? "Opened"
                        : "Open"}
                </small>
              </button>
            ))
          )}
        </div>

        <form
          className="git-command-form"
          onSubmit={(event) => {
            event.preventDefault();
            void open(Number.parseInt(otherPort, 10));
          }}
        >
          <label className="preview-port-field">
            Another port
            <input
              inputMode="numeric"
              max={65535}
              min={1}
              onChange={(event) => setOtherPort(event.target.value)}
              placeholder="3000"
              required
              type="number"
              value={otherPort}
            />
          </label>
          <button
            className="secondary-button"
            disabled={!otherPort || openingPort !== null}
            type="submit"
          >
            Open port
          </button>
        </form>
      </div>

      <div className="preview-frame-panel">
        {selected?.preview ? (
          <>
            <div className="files-toolbar">
              <div>
                <h2>Port {selected.port}</h2>
                <p>{selected.preview.previewUrl}</p>
              </div>
              <div className="preview-actions">
                <a
                  className="text-button"
                  href={selected.preview.openUrl}
                  rel="noreferrer"
                  target="_blank"
                >
                  Open in a new tab
                </a>
                <button
                  className="secondary-button"
                  onClick={() => void remove(selected.preview?.id ?? "")}
                  type="button"
                >
                  Remove
                </button>
              </div>
            </div>

            {selected.isRunning ? (
              <iframe
                className="preview-frame"
                sandbox="allow-downloads allow-forms allow-modals allow-popups allow-same-origin allow-scripts"
                key={selected.preview.id}
                src={selected.preview.openUrl}
                title={`Workspace preview port ${selected.port}`}
              />
            ) : (
              <div className="file-placeholder">
                <h2>The server has stopped</h2>
                <p>Start it again on port {selected.port}. The preview then comes back by itself.</p>
              </div>
            )}
          </>
        ) : (
          <div className="file-placeholder">
            <h2>No preview is open</h2>
            <p>Choose a running server in the list.</p>
          </div>
        )}
      </div>
    </section>
  );
}
