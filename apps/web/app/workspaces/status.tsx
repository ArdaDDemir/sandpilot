import type { WorkspaceCard } from "@sandpilot/shared";

const labels: Record<WorkspaceCard["status"], string> = {
  CREATING: "Creating",
  ERROR: "Error",
  RUNNING: "Running",
  STOPPED: "Stopped"
};

export function WorkspaceStatusLabel({ status }: { status: WorkspaceCard["status"] }) {
  return (
    <span className={`status status-${status.toLowerCase()}`}>
      {labels[status] ?? status}
    </span>
  );
}
