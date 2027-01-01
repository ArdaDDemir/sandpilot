"use client";

import { useEffect, useState } from "react";
import type { AuditEventCard, AuditEventsResponse } from "@sandpilot/shared";
import { buildAuditEventView, groupByDay } from "./audit-activity-model";
import { apiUrl, errorMessageFrom } from "../../api";

type ActivityPanelProps = {
  workspaceId: string;
};

const formatDay = (createdAt: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "long" }).format(new Date(createdAt));

const formatTime = (createdAt: string) =>
  new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(new Date(createdAt));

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
          groupByDay(auditEvents, formatDay).map(({ day, events }) => (
            <section className="activity-day" key={day}>
              <h3>{day}</h3>
              <ol>
                {events.map((event) => {
                  const view = buildAuditEventView(event);

                  return (
                    <li className="activity-event" key={event.id} title={view.subject}>
                      <time dateTime={event.createdAt}>{formatTime(event.createdAt)}</time>
                      <strong>{view.title}</strong>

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
                    </li>
                  );
                })}
              </ol>
            </section>
          ))
        )}
      </div>
    </section>
  );
}
