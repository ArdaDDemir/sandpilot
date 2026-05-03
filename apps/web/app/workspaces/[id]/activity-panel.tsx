"use client";

import { useEffect, useState } from "react";
import type { AuditEventCard, AuditEventsResponse } from "@sandpilot/shared";
import { buildAuditEventView } from "./audit-activity-model";

type ActivityPanelProps = {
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

const formatEventTime = (createdAt: string) =>
  new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(createdAt));

export function ActivityPanel({ workspaceId }: ActivityPanelProps) {
  const [auditEvents, setAuditEvents] = useState<AuditEventCard[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadAuditEvents = async () => {
    setError(null);
    setLoading(true);

    try {
      const response = await fetch(`${apiUrl}/workspaces/${workspaceId}/audit-events`, {
        credentials: "include"
      });
      const body = (await response.json()) as
        | AuditEventsResponse
        | { error?: string | { message?: string } };

      if (!response.ok) {
        setError(errorMessageFrom(body, "Failed to load activity"));
        return;
      }

      setAuditEvents((body as AuditEventsResponse).auditEvents);
    } catch {
      setError("Failed to load activity");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAuditEvents();
  }, [workspaceId]);

  return (
    <section className="activity-panel" aria-label="Workspace activity">
      <div className="files-toolbar">
        <div>
          <h2>Activity</h2>
          <p>{auditEvents.length === 1 ? "1 event" : `${auditEvents.length} events`}</p>
        </div>
        <button
          className="secondary-button"
          disabled={loading}
          onClick={() => loadAuditEvents()}
          type="button"
        >
          Refresh
        </button>
      </div>

      {error ? <p className="form-error">{error}</p> : null}

      <div className="activity-list" aria-busy={loading}>
        {auditEvents.length === 0 ? (
          <div className="file-placeholder">
            <h2>{loading ? "Loading activity" : "No activity yet"}</h2>
            <p>
              {loading
                ? "Fetching the latest workspace events."
                : "Workspace actions will appear here after changes are made."}
            </p>
          </div>
        ) : (
          auditEvents.map((event) => {
            const view = buildAuditEventView(event);

            return (
              <article className="activity-event" key={event.id}>
                <div className="activity-event-main">
                  <span className="activity-dot" aria-hidden="true" />
                  <div>
                    <h3>{view.title}</h3>
                    <p>{view.subject}</p>
                  </div>
                </div>
                <time dateTime={event.createdAt}>{formatEventTime(event.createdAt)}</time>

                {view.metadataEntries.length > 0 ? (
                  <dl className="activity-metadata">
                    {view.metadataEntries.map((entry) => (
                      <div key={entry.label}>
                        <dt>{entry.label}</dt>
                        <dd>{entry.value}</dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
