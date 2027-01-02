import type { AuditEventCard } from "@sandpilot/shared";

export type AuditEventMetadataEntry = {
  label: string;
  value: string;
};

export type AuditEventView = {
  metadataEntries: AuditEventMetadataEntry[];
  subject: string;
  title: string;
};

export type AuditEventDay = {
  day: string;
  events: AuditEventCard[];
};

/** The events come newest first, and so do the days. */
export const groupByDay = (
  events: AuditEventCard[],
  dayOf: (createdAt: string) => string
): AuditEventDay[] => {
  const days: AuditEventDay[] = [];

  for (const event of events) {
    const day = dayOf(event.createdAt);
    const latest = days.at(-1);

    if (latest?.day === day) {
      latest.events.push(event);
    } else {
      days.push({ day, events: [event] });
    }
  }

  return days;
};

const actionTitles: Record<string, string> = {
  "provider.connect_started": "Provider connection started",
  "provider.connected": "Provider connected",
  "provider.disconnected": "Provider disconnected",
  "workspace.created": "Workspace created",
  "workspace.deleted": "Workspace deleted",
  "workspace.file_saved": "File saved",
  "workspace.git_branch_created": "Git branch created",
  "workspace.git_branch_switched": "Git branch switched",
  "workspace.git_committed": "Git commit created",
  "workspace.git_pull_request_opened": "Pull request opened",
  "workspace.git_pushed": "Git branch pushed",
  "workspace.git_staged": "Git paths staged",
  "workspace.git_unstaged": "Git paths unstaged",
  "workspace.git_worktree_removed": "Agent folder removed",
  "workspace.network_changed": "Allowed hosts changed",
  "workspace.preview_exposed": "Preview port exposed",
  "workspace.preview_removed": "Preview port removed",
  "workspace.started": "Workspace started",
  "workspace.stopped": "Workspace stopped"
};

const metadataLabels: Record<string, string> = {
  allowedHosts: "Allowed hosts",
  authMode: "Auth mode",
  branch: "Branch",
  folder: "Folder",
  internalPort: "Internal port",
  messageLength: "Message length",
  path: "Path",
  pathCount: "Path count",
  provider: "Provider",
  pullRequest: "Pull request",
  remote: "Remote",
  repoUrl: "Repository",
  size: "Size"
};

const safeMetadataKeys = new Set(Object.keys(metadataLabels));

const humanize = (value: string) =>
  value
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (match) => match.toUpperCase());

const humanizeTitle = (value: string) => {
  const text = value.replace(/[_-]+/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
};

const titleForAction = (action: string) => {
  const knownTitle = actionTitles[action];

  if (knownTitle) {
    return knownTitle;
  }

  return humanizeTitle(action.replace(/\./g, " "));
};

const formatMetadataValue = (value: unknown) => {
  if (typeof value === "string") {
    return value;
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return value.toString();
  }

  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }

  return null;
};

const metadataEntriesFor = (
  metadata: AuditEventCard["metadata"]
): AuditEventMetadataEntry[] => {
  if (!metadata) {
    return [];
  }

  return Object.entries(metadata).flatMap(([key, value]) => {
    if (!safeMetadataKeys.has(key)) {
      return [];
    }

    const formattedValue = formatMetadataValue(value);

    if (!formattedValue) {
      return [];
    }

    return [
      {
        label: metadataLabels[key] ?? humanize(key),
        value: formattedValue
      }
    ];
  });
};

const subjectFor = (event: AuditEventCard) => {
  if (!event.subjectId) {
    return event.subjectType;
  }

  return `${event.subjectType}: ${event.subjectId}`;
};

export const buildAuditEventView = (event: AuditEventCard): AuditEventView => ({
  metadataEntries: metadataEntriesFor(event.metadata),
  subject: subjectFor(event),
  title: titleForAction(event.action)
});
