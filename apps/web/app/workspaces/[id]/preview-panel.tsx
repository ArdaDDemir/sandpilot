"use client";

import { useEffect, useState } from "react";
import type {
  PreviewPortCard,
  PreviewPortResponse,
  PreviewPortsResponse
} from "@sandpilot/shared";

type PreviewPanelProps = {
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

export function PreviewPanel({ workspaceId }: PreviewPanelProps) {
  const [error, setError] = useState<string | null>(null);
  const [internalPort, setInternalPort] = useState("3000");
  const [loading, setLoading] = useState(true);
  const [previewPorts, setPreviewPorts] = useState<PreviewPortCard[]>([]);
  const [selectedPreviewId, setSelectedPreviewId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const selectedPreview =
    previewPorts.find((previewPort) => previewPort.id === selectedPreviewId) ??
    previewPorts[0] ??
    null;

  const loadPreviewPorts = async () => {
    setError(null);
    setLoading(true);

    try {
      const response = await fetch(
        `${apiUrl}/workspaces/${workspaceId}/preview-ports`,
        {
          credentials: "include"
        }
      );
      const body = (await response.json()) as
        | PreviewPortsResponse
        | { error?: string | { message?: string } };

      if (!response.ok) {
        setError(errorMessageFrom(body, "Failed to load previews"));
        return;
      }

      const next = body as PreviewPortsResponse;
      setPreviewPorts(next.previewPorts);

      if (
        selectedPreviewId &&
        !next.previewPorts.some((previewPort) => previewPort.id === selectedPreviewId)
      ) {
        setSelectedPreviewId(null);
      }
    } catch {
      setError("Failed to load previews");
    } finally {
      setLoading(false);
    }
  };

  const exposePort = async () => {
    setError(null);
    setSubmitting(true);

    try {
      const response = await fetch(
        `${apiUrl}/workspaces/${workspaceId}/preview-ports`,
        {
          body: JSON.stringify({
            internalPort: Number.parseInt(internalPort, 10)
          }),
          credentials: "include",
          headers: {
            "Content-Type": "application/json"
          },
          method: "POST"
        }
      );
      const body = (await response.json()) as
        | PreviewPortResponse
        | { error?: string | { message?: string } };

      if (!response.ok) {
        setError(errorMessageFrom(body, "Failed to expose preview port"));
        return;
      }

      const created = (body as PreviewPortResponse).previewPort;
      setSelectedPreviewId(created.id);
      await loadPreviewPorts();
    } catch {
      setError("Failed to expose preview port");
    } finally {
      setSubmitting(false);
    }
  };

  const removePreview = async (previewPortId: string) => {
    setError(null);

    try {
      const response = await fetch(
        `${apiUrl}/workspaces/${workspaceId}/preview-ports/${previewPortId}`,
        {
          credentials: "include",
          method: "DELETE"
        }
      );

      if (!response.ok) {
        const body = (await response.json()) as {
          error?: string | { message?: string };
        };
        setError(errorMessageFrom(body, "Failed to remove preview"));
        return;
      }

      setSelectedPreviewId(null);
      await loadPreviewPorts();
    } catch {
      setError("Failed to remove preview");
    }
  };

  useEffect(() => {
    void loadPreviewPorts();
  }, [workspaceId]);

  return (
    <section className="preview-panel" aria-label="Workspace previews">
      <div className="preview-controls">
        <div className="files-toolbar">
          <div>
            <h2>Preview</h2>
            <p>Expose a server already running inside this workspace.</p>
          </div>
          <button
            className="secondary-button"
            disabled={loading}
            onClick={() => loadPreviewPorts()}
            type="button"
          >
            Refresh
          </button>
        </div>

        <label className="preview-port-field">
          Internal port
          <input
            inputMode="numeric"
            max={65535}
            min={1}
            onChange={(event) => setInternalPort(event.target.value)}
            placeholder="3000"
            type="number"
            value={internalPort}
          />
        </label>

        <button disabled={submitting} onClick={exposePort} type="button">
          {submitting ? "Exposing" : "Expose Port"}
        </button>

        {error ? <p className="form-error">{error}</p> : null}

        <div className="preview-list" aria-busy={loading}>
          {previewPorts.length === 0 ? (
            <p className="file-empty">
              {loading ? "Loading previews..." : "No preview ports exposed."}
            </p>
          ) : (
            previewPorts.map((previewPort) => (
              <button
                className={
                  selectedPreview?.id === previewPort.id
                    ? "preview-row active"
                    : "preview-row"
                }
                key={previewPort.id}
                onClick={() => setSelectedPreviewId(previewPort.id)}
                type="button"
              >
                <span>:{previewPort.internalPort}</span>
                <small>{previewPort.status.toLowerCase()}</small>
              </button>
            ))
          )}
        </div>
      </div>

      <div className="preview-frame-panel">
        {selectedPreview ? (
          <>
            <div className="files-toolbar">
              <div>
                <h2>Port {selectedPreview.internalPort}</h2>
                <p>{selectedPreview.previewUrl}</p>
              </div>
              <div className="preview-actions">
                <a
                  className="text-button"
                  href={selectedPreview.previewUrl}
                  rel="noreferrer"
                  target="_blank"
                >
                  Open
                </a>
                <button
                  className="secondary-button"
                  onClick={() => removePreview(selectedPreview.id)}
                  type="button"
                >
                  Remove
                </button>
              </div>
            </div>

            {selectedPreview.status === "RUNNING" ? (
              <iframe
                className="preview-frame"
                src={selectedPreview.previewUrl}
                title={`Workspace preview port ${selectedPreview.internalPort}`}
              />
            ) : (
              <div className="file-placeholder">
                <h2>Preview not reachable</h2>
                <p>Start a dev server on this port, then refresh or expose it again.</p>
              </div>
            )}
          </>
        ) : (
          <div className="file-placeholder">
            <h2>No preview selected</h2>
            <p>Run a dev server with host 0.0.0.0, then expose its port.</p>
          </div>
        )}
      </div>
    </section>
  );
}
